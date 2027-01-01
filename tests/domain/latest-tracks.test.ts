import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { compareLatestTracks, knownTracks, recentTrackDay, recentTrackRange } from '../../src/domain/latest-tracks';
import { parseSettings } from '../../src/domain/settings';

test('Latest puts filesystem batches first, newest file first, with deterministic legacy date fallback', () => {
  const local = (id: string, localImportTime?: number, localFileTime?: number, date = '') => ({
    song: { id, title: id, resultProvider: 'local', localImportTime, localFileTime }, date,
  });
  const rows = [
    { song: { id: 'online', title: 'Song', resultProvider: 'karaokenerds' }, date: '2026-12-31' },
    local('legacy', undefined, undefined, '2026-11-01'), local('first', 10, 30), local('newer', 10, 40),
    local('next batch', 20, 5), local('legacy 2', undefined, undefined, '2026-11-20'),
  ];
  assert.deepEqual(rows.sort(compareLatestTracks).map(row => row.song.id),
    ['next batch', 'newer', 'first', 'legacy 2', 'legacy', 'online']);
});

const today = Date.parse('2026-12-03T13:00:00Z');

test('the 30-day window includes today and the preceding 29 days', () => {
  assert.equal(parseSettings({}).latestTrackDays, 30);
  assert.deepEqual(recentTrackRange(30, today), { from: '2026-11-04', through: '2026-12-03' });
  assert.equal(recentTrackDay({ releaseDate: '2026-11-04' }, undefined, 30, today), '2026-11-04');
  assert.equal(recentTrackDay({ releaseDate: '2026-11-03' }, undefined, 30, today), undefined);
  assert.equal(recentTrackDay({ releaseDate: '2026-12-04' }, undefined, 30, today), undefined);
  assert.equal(recentTrackDay({ releaseDate: '2026-12-03' }, undefined, 0, today), undefined);
  assert.throws(() => parseSettings({ latestTrackDays: 30.5 }));
  assert.throws(() => parseSettings({ latestTrackDays: 366 }));
});

test('known releases take precedence over copied file timestamps and missing dates stay unknown', () => {
  const file = { localAddedDate: '2026-12-03' };
  const publication = { source: { provider: 'youtube' as const, videoId: 'abcdefghijk' }, dateAdded: '2026-11-20' };
  assert.equal(recentTrackDay({ ...file, releaseDate: '2021-09-20' }, undefined, 30, today), undefined);
  assert.equal(recentTrackDay(file, '2021-09-20', 30, today), '2026-12-03');
  assert.equal(recentTrackDay({}, '2026-11-27', 30, today), '2026-11-27');
  assert.equal(recentTrackDay(publication, undefined, 30, today), '2026-11-20');
  assert.equal(recentTrackDay({ source: publication.source }, '2026-12-03', 30, today), undefined);
});

test('completed performances and intentional playlists suppress NEW, while skipped performances and automatic import lists do not', () => {
  const history = { singerId: 's', singer: 'QA', title: 'Track', artist: '', at: '2026-11-20' };
  const result = knownTracks({ items: [{ playlistId: 'p', versionId: 'saved' }], everPlaylistedVersionIds: ['removed'],
    playlists: [], imported: { playlists: [], items: [{ playlistId: 'imported-other', versionId: 'new-import' }] },
    history: [{ ...history, generationId: 'c', versionId: 'sung', outcome: 'completed' },
      { ...history, generationId: 's', versionId: 'skipped', outcome: 'skipped' }] }, []);
  assert.deepEqual([...result].sort(), ['removed', 'saved', 'sung']);
});
