import assert from 'node:assert/strict';
import test from 'node:test';
import { exactReferenceSong, referenceSongChoices } from '../../src/mobile/song-reference';
import type { SingerPlaylistRecording } from '../../src/mobile/singer-profile';
import type { Song } from '../../src/remote/client';

const alternate: Song = { id: 'alternate-id', title: 'Same Song', artist: 'Same Artist', source: 'karaokenerds', recordingId: 'youtube:OtherSong01' };
const preferred: Song = { id: 'preferred-id', title: 'Same Song', artist: 'Same Artist', source: 'karaokenerds', recordingId: 'youtube:SavedSong01' };
const otherSource: Song = { ...preferred, id: 'other-source-id', source: 'youtube' };
const local: Song = { id: 'local-file-id', title: 'Same Song', artist: 'Same Artist', source: 'local' };
const otherLocal: Song = { ...local, id: 'other-file-id' };
const songs = [alternate, otherSource, preferred, otherLocal, local];

test('a saved provider identity selects the same recording, independent of a prior catalog handle or room', () => {
  const saved: SingerPlaylistRecording = { title: 'Same Song', artist: 'Same Artist', source: 'karaokenerds',
    recordingKey: 'youtube:SavedSong01', id: 'old-catalog-handle', roomId: 'old-room' };
  assert.equal(exactReferenceSong(saved, songs, 'new-room'), preferred);
  assert.equal(exactReferenceSong(saved, [alternate, otherSource], 'new-room'), otherSource);
  assert.equal(exactReferenceSong(saved, [alternate, local], 'new-room'), undefined);
});

test('an identity scoped to the host room never auto-selects an arrangement in another room', () => {
  const saved: SingerPlaylistRecording = { title: 'Same Song', artist: 'Same Artist', id: local.id, roomId: 'old-room', source: 'local' };
  assert.equal(exactReferenceSong(saved, songs, 'old-room'), local);
  assert.equal(exactReferenceSong(saved, songs, 'new-room'), undefined);
  assert.equal(exactReferenceSong({ ...saved, id: 'unrecognized-id' }, songs, 'old-room'), undefined);
  assert.equal(exactReferenceSong({ ...saved, roomId: undefined }, songs, 'old-room'), undefined);
});

test('history, rotation and offers with title and artist only require explicit matching arrangements', () => {
  const saved: SingerPlaylistRecording = { title: '  Ｓａｍｅ  song ', artist: 'same ARTIST' };
  const similarTitle = { ...preferred, id: 'similar-title', title: 'Same Song Again' };
  const anotherArtist = { ...preferred, id: 'another-artist', artist: 'Another Artist' };
  const candidates = [...songs, similarTitle, anotherArtist];
  assert.equal(exactReferenceSong(saved, candidates, 'room'), undefined);
  assert.equal(exactReferenceSong(saved, [preferred], 'room'), undefined, 'A single metadata match still requires user selection.');
  assert.deepEqual(referenceSongChoices(saved, candidates), songs);
  assert.deepEqual(referenceSongChoices({ ...saved, artist: '' }, candidates), [...songs, anotherArtist]);
});
