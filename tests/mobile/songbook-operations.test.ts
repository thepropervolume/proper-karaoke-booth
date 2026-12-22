import assert from 'node:assert/strict';
import { test } from 'node:test';
import { EMPTY_SONGBOOK, parseSingerSongbook, type SongbookReceipt } from '../../src/domain/singer-songbook';
import { applySongbookOperation, coalescePreferences, devicePlaylists, emptySongbookCache, differentSongbookOwner, findSongPreference, materializeSongbook, mergeSongbookReceipt, missingDevicePlaylists, offlinePlaylistView, requiresPendingReview, type PendingSongbookOperation } from '../../src/mobile/songbook-operations';
import { recommendRoomSongs, songbookStats } from '../../src/mobile/songbook-insights';
import { scrubSongbookCache } from '../../src/mobile/songbook-cache-storage';

const recording = { title: 'Good Luck, Babe!', artist: 'Chappell Roan', source: 'karaokenerds' as const, recordingKey: 'youtube:Abc12345678' as const };
const apply = (data: typeof EMPTY_SONGBOOK, operation: Parameters<typeof applySongbookOperation>[1]) => applySongbookOperation(data, operation, 'Test Singer');
const receipt = (revision: number, data = structuredClone(EMPTY_SONGBOOK), floor = 0): SongbookReceipt => ({ revision, data, publicSlug: null, publicPlaylists: [], receiptHistoryStartRevision: floor });

test('cloud playlist actions merge private device imports and preserve removal after a concurrent device change', () => {
  const initial = structuredClone(EMPTY_SONGBOOK);
  const first = apply(initial, { type: 'playlist', action: { type: 'create-playlist', playlistId: 'my-playlist', name: 'Weekend', recording } });
  const imported = apply(first, { type: 'import', playlists: [{ id: 'my-playlist', name: 'Old device name', recordings: [recording] }] });
  assert.equal(imported.playlists[0].name, 'Weekend');
  assert.equal(imported.playlists[0].recordings.length, 1);
  const removed = apply(imported, { type: 'playlist', action: { type: 'remove-playlist', playlistId: 'my-playlist' } });
  assert.deepEqual(apply(removed, { type: 'playlist', action: { type: 'rename-playlist', playlistId: 'my-playlist', name: 'Late rename' } }), removed);
  assert.deepEqual(initial, EMPTY_SONGBOOK);
});

test('remembered key and speed use the exact recording and can be removed', () => {
  const changed = apply(EMPTY_SONGBOOK, { type: 'preference', recording, key: 2, tempo: 95 });
  assert.equal(findSongPreference(changed, recording)?.key, 2);
  assert.equal(findSongPreference(changed, { ...recording, recordingKey: 'youtube:Another0001' }), undefined);
  assert.equal(findSongPreference(apply(changed, { type: 'preference', recording }), recording), undefined);
});

test('offline device and pending account lists remain available, and acknowledged imports merge starred songs once', () => {
  const local = devicePlaylists({ format: 1, displayName: 'Example', email: '', playlists: [
    { id: 'legacy-stars', name: "Example's Starred Songs", recordings: [recording] },
    { id: 'device-playlist', name: 'Device Favorites', recordings: [recording] },
  ] });
  const nextRecording = { ...recording, recordingKey: 'youtube:Another0001' as const };
  const remote = apply(EMPTY_SONGBOOK, { type: 'playlist', action: { type: 'set-starred', recording: nextRecording, selected: true, newPlaylistId: 'account-stars' } });
  assert.equal(local[0].kind, 'starred');
  const offline = offlinePlaylistView(local, remote.playlists);
  assert.equal(offline.length, 3);
  assert.deepEqual(offline.filter(item => item.kind === 'starred').map(item => item.id), ['account-stars']);
  assert.ok(offline.find(item => item.id === 'legacy-stars')?.name.endsWith('(On this device)'));
  assert.equal(missingDevicePlaylists(local, remote.playlists), 2);
  const signature = 'a'.repeat(64);
  const operation = { id: 'import', operation: { type: 'import' as const, playlists: local, deviceSignature: signature } };
  const cache = { ...emptySongbookCache(), receipt: receipt(1, remote), pending: [operation] };
  const imported = materializeSongbook(cache, 'Example');
  assert.equal(imported.playlists.length, 2);
  assert.equal(imported.playlists[0].recordings.length, 2);
  assert.equal(missingDevicePlaylists(local, imported.playlists), 0);
  assert.deepEqual(apply(imported, operation.operation), imported);
  assert.equal('deviceImportSignature' in cache, false);
  const ack = mergeSongbookReceipt(cache, receipt(2, imported), operation.id);
  assert.equal(ack.deviceImportSignature, signature);
  assert.deepEqual(ack.pending, []);
});

test('rapid preference edits coalesce only unattempted operations with the exact recording', () => {
  const first: PendingSongbookOperation = { id: 'first', operation: { type: 'preference', recording, key: 1 }, firstAttempt: 0 };
  const second: PendingSongbookOperation = { id: 'second', operation: { type: 'preference', recording, key: 2 } };
  const another: PendingSongbookOperation = { id: 'other', operation: { type: 'preference', recording: { ...recording, recordingKey: 'youtube:Another0001' }, key: 1 } };
  const favorite: PendingSongbookOperation = { id: 'favorite', operation: { type: 'artist', name: 'Example', selected: true } };
  const next = { type: 'preference' as const, recording, key: 3, tempo: 105 };
  const pending = coalescePreferences([first, second, another, favorite], next);
  assert.deepEqual(pending.map(item => item.id), ['first', 'other', 'favorite']);
  const data = materializeSongbook({ ...emptySongbookCache(), pending: [...pending, { id: 'final', operation: next }] }, 'Example');
  assert.equal(findSongPreference(data, recording)?.key, 3);
  assert.equal(findSongPreference(data, recording)?.tempo, 105);
});

test('pending operations rebase on fresh cloud documents and are fenced beyond retained server receipts', () => {
  const pending = { id: 'pending-1', operation: { type: 'artist' as const, name: 'Chappell Roan', selected: true }, firstAttempt: 10 };
  const cache = { ...emptySongbookCache(), receipt: receipt(10), pending: [pending] };
  const data = apply(EMPTY_SONGBOOK, { type: 'artist', name: 'Fleetwood Mac', selected: true });
  const rebased = mergeSongbookReceipt(cache, receipt(11, data));
  assert.deepEqual(materializeSongbook(rebased, 'Singer').favoriteArtists, ['Fleetwood Mac', 'Chappell Roan']);
  assert.deepEqual(mergeSongbookReceipt(rebased, receipt(10), pending.id).receipt, rebased.receipt);
  assert.equal(requiresPendingReview(pending, receipt(139, data, 11)), true);
  assert.equal(requiresPendingReview(pending, receipt(138, data, 10)), false);
});

test('statistics and suggestions use manually chosen artists and confirmed karaoke history only', () => {
  const observedAt = new Date(2026, 2, 5).getTime();
  const data = structuredClone(EMPTY_SONGBOOK);
  data.favoriteArtists = ['Chappell Roan'];
  data.spotifyArtists = [{ id: 'a'.repeat(22), name: 'Spotify Only Artist' }];
  data.history = [{ key: 'show:req1', title: recording.title, artist: recording.artist, observedAt },
    { key: 'show:req2', title: recording.title, artist: recording.artist, observedAt }];
  assert.deepEqual(parseSingerSongbook(data)?.spotifyArtists, []);
  assert.deepEqual(songbookStats(data.history, 2026), { performances: 2, uniqueSongs: 1,
    topArtist: { name: 'Chappell Roan', count: 2 }, topSong: { name: recording.title, count: 2 } });
  const songs = [{ ...recording, id: 'known' }, { id: 'recommend', title: 'Pink Pony Club', artist: 'Chappell Roan' },
    { id: 'private-import', title: 'Track', artist: 'Spotify Only Artist' }];
  assert.deepEqual(recommendRoomSongs(data, songs).map(song => song.id), ['recommend']);
});

test('legacy cached Spotify imports and attempted operations are scrubbed without losing unrelated work', () => {
  const artists = [{ id: 'a'.repeat(22), name: 'Legacy imported name' }];
  const data = { ...structuredClone(EMPTY_SONGBOOK), spotifyArtists: artists, favoriteArtists: ['Manual artist'] };
  const unrelated: PendingSongbookOperation = { id: 'manual', operation: { type: 'artist', name: 'Other favorite', selected: true }, firstAttempt: 2 };
  const legacy: PendingSongbookOperation = { id: 'provider', operation: { type: 'spotify-artists', artists }, firstAttempt: 1 };
  const original = { ...emptySongbookCache(), receipt: receipt(4, data), pending: [legacy, unrelated],
    deviceImportSignature: 'b'.repeat(64), tokenProof: 'a'.repeat(64) };
  const cleaned = { ...original, receipt: receipt(4, { ...data, spotifyArtists: [] }), pending: [unrelated] };
  assert.deepEqual(scrubSongbookCache(original), cleaned);
  assert.equal(scrubSongbookCache(cleaned), cleaned);
  assert.deepEqual(materializeSongbook(original, 'Singer').spotifyArtists, []);
  assert.deepEqual(apply(data, legacy.operation).spotifyArtists, []);
  assert.deepEqual(mergeSongbookReceipt(original, original.receipt), cleaned);
  const unreadable = { unrecognized: true, receipt: { data: { spotifyArtists: ['malformed'], unknown: 'keep' } }, pending: [legacy, null] };
  assert.deepEqual(scrubSongbookCache(unreadable), { unrecognized: true,
    receipt: { data: { spotifyArtists: [], unknown: 'keep' } }, pending: [null] });
});

test('a recreated account cannot replay a previous account generation’s device cache', () => {
  const saved = { ...emptySongbookCache(), receipt: { ...receipt(5), ownerKey: 'a'.repeat(64) } };
  assert.equal(differentSongbookOwner(saved, { ...receipt(5), ownerKey: 'b'.repeat(64) }), true);
  assert.equal(differentSongbookOwner(saved, { ...receipt(0), ownerKey: 'a'.repeat(64) }), true);
  assert.equal(differentSongbookOwner(saved, { ...receipt(6), ownerKey: 'a'.repeat(64) }), false);
});
