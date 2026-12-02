import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { Version } from '../../src/domain';
import { ShowReports } from '../../src/main/show-reports';

const start = Date.UTC(2026, 11, 1, 12);
const song: Version = { id: 'version-1', title: 'Synthetic Song', artist: 'Synthetic Artist', rating: 'unrated',
  source: { provider: 'karafun', catalog: 'catalog', songId: '12543' } };
const track = { generation: 'one', version: song, singerIds: ['one', 'two'] };
const gap = 90 * 60_000;

test('show reports count confirmed activity only and retain totals and recording IDs across restart', t => {
  const dir = mkdtempSync(join(tmpdir(), 'tpv-show-reports-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const db = join(dir, 'reports.sqlite');
  let reports = new ShowReports(db);
  const observe = (position: number, delta: number) => reports.observe('s1', track, position, start + delta);
  observe(0, 0);
  observe(0, 1000); // The player is still stalled.
  observe(40, 2000); // A position jump is not playback.
  assert.equal(reports.page('all', 0, start + 2000).totals.shows, 0);
  reports.engagement('s1', 'photo', 'too-early', start + 2000);
  observe(41, 3000);
  observe(42, 4000);
  observe(42, 5000); // Would otherwise overstate duration on pause.
  reports.resetObservation();
  reports.engagement('s1', 'photo', 'photo-one', start + 5500);
  reports.engagement('s1', 'photo', 'photo-one', start + 5500);
  reports.engagement('s1', 'applause', 'clap-one', start + 6000);
  reports.engagement('s2', 'applause', 'other-show', start + 6000);
  const initial = reports.page('all', 0, start + 6000);
  assert.deepEqual(initial.totals, { shows: 1, tracks: 1, durationMs: 2000 });
  const row = initial.rows[0]!;
  assert.deepEqual([row.singers, row.photos, row.applause], [2, 1, 1]);
  assert.equal(reports.details(row.id, 99).tracks[0]?.songId, 'KV-12543');
  reports.close();

  reports = new ShowReports(db);
  observe(42, 7000);
  observe(43, 8000);
  reports.resetObservation();
  assert.deepEqual(reports.page('all', 0, start + 8000).totals, { shows: 1, tracks: 1, durationMs: 6000 });
  reports.finish(start + 8000);
  observe(43, 9000);
  observe(44, 10_000);
  assert.equal(reports.page('all', 0, start + 10_000).active, false);
  reports.close();
});

test('show boundaries and reporting periods aggregate separate shows', () => {
  const reports = new ShowReports(':memory:');
  try {
    const play = (generation: string, at: number, showId = 's') => {
      reports.observe(showId, { ...track, generation, singerIds: ['one'], version: { ...song, source: undefined } }, 0, at);
      reports.observe(showId, { ...track, generation, singerIds: ['one'], version: { ...song, source: undefined } }, 1, at + 1000);
      reports.resetObservation();
    };
    play('one', start);
    play('two', start + 60_000);
    play('three', start + gap + 120_000);
    play('four', start + gap + 180_000, 'different-session');
    const all = reports.page('all', 0, start + gap + 185_000);
    assert.equal(all.totals.shows, 3);
    assert.equal(all.totals.tracks, 4);
    assert.equal(all.totals.durationMs, 63_000);
    assert.equal(all.rows.filter(row => row.active).length, 1);
    assert.equal(all.rows[2]?.singers, 1);
    assert.deepEqual(reports.details(all.rows[2]!.id, 0).tracks.map(track => track.songId), [song.id, song.id]);
    assert.equal(reports.page('30', 0, start + 31 * 86_400_000).totals.shows, 0);
    assert.equal(reports.page('90', 0, start + 31 * 86_400_000).totals.shows, 3);
  } finally { reports.close(); }
});
