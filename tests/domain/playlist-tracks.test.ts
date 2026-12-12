import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createInitialState, visibleVersions, type Version } from '../../src/domain';
import type { HistoryEntry } from '../../src/domain/collections';
import { playlistTracks } from '../../src/domain/playlist-tracks';
import { DEFAULT_SOURCE_VISIBILITY } from '../../src/domain/settings';
import { compileSongBlacklist } from '../../src/domain/song-blacklist';

const version = (id: string, extra: Partial<Version> = {}): Version => ({
  id, title: id + ' title', artist: id + ' artist', rating: 'clean', ...extra,
});
const item = (versionId: string) => ({ playlistId: 'p1', versionId });
const performed = (id: string, title: string, at: string): HistoryEntry => ({
  generationId: at, singerId: null, singer: '', versionId: id, title, artist: 'Historic Artist', outcome: 'completed', at,
});

test('playlist entries retain exact recording identity, order, and recoverable metadata when unavailable', () => {
  const show = createInitialState('show', 'epoch');
  show.versions = [version('current'), version('removed', { removedFromLibrary: true }), version('missing'),
    version('offline'), version('same-title', { title: 'removed title', artist: 'removed artist' })];
  const availableVersions = visibleVersions(show).filter(song => song.id !== 'offline');
  const tracks = playlistTracks(['current', 'removed', 'missing', 'offline', 'legacy', 'forgotten'].map(item), [
    performed('legacy', 'Newest title', '2026-12-05T00:00:00Z'),
    performed('legacy', 'Older title', '2026-12-01T00:00:00Z'),
  ], { show, availableVersions, missingMedia: new Set(['missing']),
    blacklist: compileSongBlacklist({ artistBlacklist: [], songBlacklist: [] }), sourceVisibility: DEFAULT_SOURCE_VISIBILITY });
  assert.deepEqual(tracks.map(({ id, status }) => [id, status]), [
    ['current', 'available'], ['removed', 'removed'], ['missing', 'missing-file'], ['offline', 'source-unavailable'],
    ['legacy', 'missing-recording'], ['forgotten', 'missing-recording'],
  ]);
  assert.equal(tracks[1].title, 'removed title');
  assert.equal(tracks[1].artist, 'removed artist');
  assert.equal(tracks[4].title, 'Newest title');
  assert.equal(tracks[4].artist, 'Historic Artist');
  assert.equal(tracks[5].title, undefined);
});

test('playlist statuses conceal restricted metadata while retaining the saved removal target', () => {
  const show = createInitialState('show', 'epoch');
  show.versions = [
    version('explicit', { rating: 'explicit', removedFromLibrary: true }),
    version('blocked-artist'),
    version('blocked-song', { removedFromLibrary: true }),
    version('excluded'),
    version('not-included'),
    version('hidden-source', { source: { provider: 'youtube', videoId: 'testvideo01' } }),
  ];
  show.policy = { ageRestricted: true,
    includeVersionIds: ['explicit', 'blocked-artist', 'blocked-song', 'excluded', 'hidden-source', 'legacy'],
    excludeVersionIds: ['excluded'] };
  const refs = [...show.versions.map(song => song.id), 'legacy'];
  const tracks = playlistTracks(refs.map(item), [performed('legacy', 'Hidden title', '2026-12-05T00:00:00Z')], {
    show, availableVersions: visibleVersions(show), missingMedia: new Set(),
    blacklist: compileSongBlacklist({ artistBlacklist: ['blocked-artist artist'],
      songBlacklist: [{ artist: 'blocked-song artist', title: 'blocked-song title' }] }),
    sourceVisibility: { ...DEFAULT_SOURCE_VISIBILITY, youtube: false },
  });
  assert.deepEqual(tracks, refs.map(id => ({ id, status: 'hidden' })));
});
