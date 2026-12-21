import assert from 'node:assert/strict';
import { test } from 'node:test';
import { EMPTY_SONGBOOK, parseSingerSongbook, type SongbookReceipt } from '../../src/domain/singer-songbook';
import { applySongbookOperation, emptySongbookCache, differentSongbookOwner, findSongPreference, materializeSongbook, mergeSongbookReceipt, requiresPendingReview } from '../../src/mobile/songbook-operations';
import { recommendRoomSongs, songbookStats } from '../../src/mobile/songbook-insights';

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
  assert.ok(parseSingerSongbook(data));
  assert.deepEqual(songbookStats(data.history, 2026), { performances: 2, uniqueSongs: 1,
    topArtist: { name: 'Chappell Roan', count: 2 }, topSong: { name: recording.title, count: 2 } });
  const songs = [{ ...recording, id: 'known' }, { id: 'recommend', title: 'Pink Pony Club', artist: 'Chappell Roan' },
    { id: 'private-import', title: 'Track', artist: 'Spotify Only Artist' }];
  assert.deepEqual(recommendRoomSongs(data, songs).map(song => song.id), ['recommend']);
});

test('a recreated account cannot replay a previous account generation’s device cache', () => {
  const saved = { ...emptySongbookCache(), receipt: { ...receipt(5), ownerKey: 'a'.repeat(64) } };
  assert.equal(differentSongbookOwner(saved, { ...receipt(5), ownerKey: 'b'.repeat(64) }), true);
  assert.equal(differentSongbookOwner(saved, { ...receipt(0), ownerKey: 'a'.repeat(64) }), true);
  assert.equal(differentSongbookOwner(saved, { ...receipt(6), ownerKey: 'a'.repeat(64) }), false);
});
