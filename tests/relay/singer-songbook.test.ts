import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { EMPTY_SONGBOOK, MAX_SONGBOOK_BODY_BYTES, parsePublicSingerProfile, parseSingerSongbook, parseSongbookMutation,
  parseSongbookReceipt, SONGBOOK_RECEIPT_LIMIT, type SingerSongbook } from '../../src/domain/singer-songbook';
import { advanceSongbook, publicSongbookProfile, readStoredSongbook, songbookReceipt } from '../../src/relay/songbook';

const fixture = (): SingerSongbook => ({
  format: 1,
  playlists: [
    { id: 'hidden-list', name: 'Private Playlist', recordings: [{ title: 'Secret Song', artist: 'Secret Artist', recordingKey: 'youtube:ABCDEFGHIJK' }] },
    { id: 'public-list', name: 'Shared Playlist', recordings: [{ title: 'Visible Song', artist: 'Visible Artist', id: 'song-local', roomId: 'room-private' }] },
  ],
  history: [{ key: 'show-private:request-private', title: 'Completed Song', artist: 'Completed Artist',
    observedAt: 1771711711711, source: 'karafun', recordingId: 'karafun:catalog:1234' }],
  preferences: [{ recording: { title: 'Saved Song', artist: 'Saved Artist', recordingKey: 'partytyme:consumer:12' }, key: 2, tempo: 108 }],
  favoriteArtists: ['Manual Artist'],
  spotifyArtists: [{ id: 'ABCDEFGHIJK0123456789L', name: 'Imported Spotify Artist' }],
  favoriteRooms: [{ slug: 'private-room', name: 'Private Venue' }],
  visibility: { publicProfile: true, artists: true, history: true, playlists: ['public-list'] },
});

test('songbook round trips bounded existing recording identities and discards legacy provider artists', () => {
  const data = fixture(), operationId = randomUUID();
  const sanitized = { ...data, spotifyArtists: [] };
  assert.deepEqual(parseSingerSongbook(data), sanitized);
  assert.deepEqual(parseSongbookMutation({ operationId, expectedRevision: 0, data }), { operationId, expectedRevision: 0, data: sanitized });
  assert.equal(parseSongbookMutation({ operationId, expectedRevision: -1, data }), null);
  assert.equal(parseSongbookMutation({ operationId: 'sender-selected-name', expectedRevision: 0, data }), null);
  assert.equal(parseSongbookMutation({ operationId, expectedRevision: 0, accountId: 100, data }), null);
  assert.equal(parseSingerSongbook({ ...data, email: 'private@example.test' }), null);
  assert.equal(parseSingerSongbook({ ...data, favoriteArtists: ['Manual Artist', 'MANUAL ARTIST'] }), null);
  assert.equal(parseSingerSongbook({ ...data, spotifyArtists: [{ id: 'https://arbitrary.test', name: 'Bad' }] }), null);
  assert.equal(parseSingerSongbook({ ...data, favoriteRooms: [{ slug: 'settings', name: 'Bad room' }] }), null);
  assert.equal(parseSingerSongbook({ ...data, preferences: [{ ...data.preferences[0], tempo: 1000 }] }), null);
  assert.equal(parseSingerSongbook({ ...data, history: [{ ...data.history[0], observedAt: -1 }] }), null);
  assert.equal(parseSingerSongbook({ ...data, playlists: [data.playlists[0], { ...data.playlists[1], recordings: [
    { title: 'Track', artist: 'Artist', path: 'C:/private/song.mp4' },
  ] }] }), null);
  assert.ok(parseSingerSongbook({ ...data, visibility: { ...data.visibility, playlists: ['removed-list'] } }));
  const large = { ...data, playlists: Array.from({ length: 50 }, (_, playlist) => ({
    id: 'p-' + playlist, name: 'Playlist ' + playlist,
    recordings: Array.from({ length: 300 }, (_, song) => ({
      id: 's-' + song, roomId: 'room-1', title: 'x'.repeat(500), artist: 'y'.repeat(500),
    })),
  })) };
  assert.ok(new TextEncoder().encode(JSON.stringify(large)).length > MAX_SONGBOOK_BODY_BYTES);
  assert.equal(parseSingerSongbook(large), null);
});

test('publication exposes only opted-in descriptive fields and rotates a revoked share link', () => {
  const initial = readStoredSongbook();
  assert.deepEqual(parseSongbookReceipt(songbookReceipt(initial)), songbookReceipt(initial));
  assert.equal(initial.publicSlug, null);
  const first = advanceSongbook(initial, fixture(), randomUUID());
  const owner = songbookReceipt(first);
  assert.ok(owner.publicSlug);
  assert.deepEqual(parseSongbookReceipt(owner), owner);
  assert.deepEqual(owner.data.spotifyArtists, []);
  const legacyState = { ...first, data: fixture() };
  assert.deepEqual(songbookReceipt(legacyState), owner, 'A historical owner receipt never returns imported provider artists.');
  assert.deepEqual(readStoredSongbook({ revision: first.revision, dataJson: JSON.stringify(legacyState.data),
    publicSlug: first.publicSlug, operationsJson: JSON.stringify(first.operations) }), first);
  const shared = publicSongbookProfile(first, 'Singer', 'Public bio');
  assert.ok(shared);
  assert.deepEqual(parsePublicSingerProfile(shared), shared);
  const avatar = 'data:image/jpeg;base64,/9j/2Q==';
  assert.equal(publicSongbookProfile(first, 'Singer', 'Public bio', avatar)?.avatar, undefined);
  const imageShared = advanceSongbook(first, { ...first.data, visibility: { ...first.data.visibility, avatar: true } }, randomUUID());
  assert.equal(parsePublicSingerProfile(publicSongbookProfile(imageShared, 'Singer', 'Public bio', avatar))?.avatar, avatar);
  assert.equal(publicSongbookProfile(imageShared, 'Singer', 'Public bio', 'invalid')?.avatar, undefined);
  assert.deepEqual(shared.favoriteArtists, ['Manual Artist']);
  assert.deepEqual(shared.history, [{ title: 'Completed Song', artist: 'Completed Artist' }]);
  assert.deepEqual(shared.playlists, [{
    id: owner.publicPlaylists[0].publicId, name: 'Shared Playlist', tracks: [{ title: 'Visible Song', artist: 'Visible Artist' }],
  }]);
  const serialized = JSON.stringify(shared);
  assert.doesNotMatch(serialized, /private|secret|spotify|show-private|room-private|request-private|177171|karafun:|youtube:|partytyme:|public-list/i);
  const hidden = advanceSongbook(first, { ...first.data, visibility: { ...first.data.visibility, publicProfile: false } }, randomUUID());
  assert.equal(hidden.publicSlug, null);
  assert.equal(publicSongbookProfile(hidden, 'Singer', 'Public bio'), null);
  const republished = advanceSongbook(hidden, first.data, randomUUID());
  assert.notEqual(republished.publicSlug, first.publicSlug);
  assert.notEqual(songbookReceipt(republished).publicPlaylists[0].publicId, owner.publicPlaylists[0].publicId);
  const noSharing = advanceSongbook(first, { ...first.data, visibility: { publicProfile: true, artists: false, history: false, playlists: [] } }, randomUUID());
  assert.deepEqual(publicSongbookProfile(noSharing, 'Singer', 'Public bio'), {
    slug: first.publicSlug, name: 'Singer', bio: 'Public bio', favoriteArtists: [], history: [], playlists: [],
  });
});

test('songbook stores a bounded receipt ledger and rejects damaged persisted rows without creating a new empty string', () => {
  const initial = readStoredSongbook();
  let state = initial;
  for (let count = 0; count < SONGBOOK_RECEIPT_LIMIT + 2; count++)
    state = advanceSongbook(state, EMPTY_SONGBOOK, randomUUID());
  assert.equal(state.operations.length, SONGBOOK_RECEIPT_LIMIT);
  assert.equal(songbookReceipt(state).receiptHistoryStartRevision, 2);
  assert.deepEqual(readStoredSongbook({ revision: state.revision, dataJson: JSON.stringify(state.data),
    publicSlug: state.publicSlug, operationsJson: JSON.stringify(state.operations) }), state);
  assert.throws(() => readStoredSongbook({ revision: 1, dataJson: '{}', publicSlug: null, operationsJson: '[]' }), /invalid/);
});
