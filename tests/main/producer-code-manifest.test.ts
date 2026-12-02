import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MySqlCommunityCatalogStore } from '../../src/catalog/karaokenerds-mysql';
import { parseProducerCodeManifest, planProducerCodes } from '../../src/catalog/producer-code-manifest';
import type { Pool } from 'mysql2/promise';

const first = { youtubeId: 'abcdefghij1', feedId: 0, upstreamBrand: 'PVOL', brandSlug: 'TheProperVolume',
  catalogNumber: 'PVOL-0031', source: 'creator-catalog', evidenceSha256: 'a'.repeat(64) };
const second = { ...first, youtubeId: 'abcdefghij2', feedId: 22, catalogNumber: 'PVOL-00031', source: 'host-confirmed', evidenceSha256: 'b'.repeat(64) };
const manifest = (rows = [first, second], revision = '91') => ({ version: 1, revision, rows });
const track = (row: typeof first) => ({ Id: row.feedId, Artist: 'Fixture Artist', Title: 'Fixture Title',
  Brand: row.upstreamBrand, Watch: 'https://youtu.be/' + row.youtubeId, Created: null });
const emptyVideo = { youtubeId: second.youtubeId, brandSlug: second.brandSlug, producerTrackCode: null, codeSource: null };
const basis = () => ({ catalog: { Items: [track(first), track(second)] }, revision: '91',
  brandMappings: [{ slug: first.brandSlug, upstreamBrand: first.upstreamBrand }],
  videoMetadata: [emptyVideo] as Array<{ youtubeId: string; brandSlug: string; producerTrackCode: string | null; codeSource: string | null }> });

test('producer manifests require full branded numbers and a digest for each reviewed item', () => {
  assert.deepEqual(parseProducerCodeManifest(manifest()), manifest());
  for (const row of [
    { ...first, source: 'title-guess' }, { ...first, evidenceSha256: '' }, { ...first, evidence: 'private-path' },
    { ...first, feedId: 1.5 }, { ...first, feedId: -1 }, { ...first, youtubeId: 'not-an-id' }, { ...first, brandSlug: '../invalid' },
    { ...first, catalogNumber: 'PVOL' }, { ...first, catalogNumber: 'KV-0031' }, { ...first, catalogNumber: 'pvol-0031' },
  ]) assert.throws(() => parseProducerCodeManifest(manifest([row])), /Invalid reviewed/);
  for (const content of [manifest([]), manifest([first, { ...second, catalogNumber: first.catalogNumber }]),
    manifest([first, { ...second, youtubeId: first.youtubeId }]), manifest([first], '091'), manifest([first], '18446744073709551616')])
    assert.throws(() => parseProducerCodeManifest(content), /Invalid reviewed/);
});

test('plans exact feed IDs, saved brands and unique code ownership without retaining evidence references', () => {
  const input = parseProducerCodeManifest(manifest());
  const current = basis();
  const plan = planProducerCodes(input, current);
  assert.deepEqual(plan.summary, { status: 'dry-run', revision: '91', rows: 2, added: 2, unchanged: 0, newVideoMappings: 1 });
  assert.deepEqual(plan.writes.map(row => [row.youtubeId, row.catalogNumber, row.createMapping]), [
    [first.youtubeId, 'PVOL-0031', true], [second.youtubeId, 'PVOL-00031', false],
  ]);
  assert.ok(plan.writes.every(row => !Object.hasOwn(row, 'evidenceSha256')));
  for (const changed of [
    { ...current, catalog: { Items: [track(first), { ...track(second), Id: 23 }] } },
    { ...current, catalog: { Items: [track(first), { ...track(second), Brand: 'WRONG' }] } },
    { ...current, catalog: { Items: [track(first), track(second), track(second)] } },
    { ...current, brandMappings: [{ slug: 'Different', upstreamBrand: 'PVOL' }] },
    { ...current, videoMetadata: [{ ...emptyVideo, brandSlug: 'Different' }] },
    { ...current, videoMetadata: [{ ...emptyVideo, producerTrackCode: first.catalogNumber, codeSource: first.source }] },
    { ...current, videoMetadata: [{ ...emptyVideo, producerTrackCode: second.catalogNumber, codeSource: first.source }] },
  ]) assert.throws(() => planProducerCodes(input, changed), /conflicts/);
});

test('changed revisions reject pending writes and allow only fully matched no-op replays', () => {
  const input = parseProducerCodeManifest(manifest());
  const newer = { ...basis(), revision: '92' };
  assert.throws(() => planProducerCodes(input, newer), /Catalog changed/);
  newer.videoMetadata = [first, second].map(row => ({ youtubeId: row.youtubeId, brandSlug: row.brandSlug,
    producerTrackCode: row.catalogNumber, codeSource: row.source }));
  assert.deepEqual(planProducerCodes(input, newer), { summary: {
    status: 'already-applied', revision: '92', rows: 2, added: 0, unchanged: 2, newVideoMappings: 0,
  }, writes: [] });
  newer.catalog.Items.pop();
  assert.throws(() => planProducerCodes(input, newer), /conflicts/);
});

function writerFixture({ attempt = null as string | null, failSecondWrite = false } = {}) {
  const log: string[] = [];
  const saves: unknown[][] = [];
  const current = basis();
  const connection = {
    beginTransaction: async () => log.push('begin'),
    query: async (sql: string) => {
      if (sql.startsWith('SELECT snapshot')) {
        assert.match(sql, /FOR UPDATE$/);
        log.push('state lock');
        return [[{ snapshot: current.catalog, attempt_token: attempt, revision: current.revision }]];
      }
      if (sql.includes('FROM tpv_kn_brands')) return [current.brandMappings];
      if (sql.includes('FROM tpv_kn_videos')) return [current.videoMetadata];
      assert.match(sql, /SET revision = revision \+ 1/);
      log.push('revision');
      return [{ affectedRows: 1 }];
    },
    execute: async (sql: string, args: unknown[]) => {
      const insert = sql.startsWith('INSERT INTO tpv_kn_videos');
      assert.ok(insert || sql.includes('AND producer_track_code IS NULL AND code_source IS NULL'));
      log.push(insert ? 'insert' : 'update');
      saves.push(args);
      return [{ affectedRows: failSecondWrite && !insert ? 0 : 1 }];
    },
    commit: async () => log.push('commit'),
    rollback: async () => log.push('rollback'),
    release: () => log.push('release'),
  };
  const store = new MySqlCommunityCatalogStore({ getConnection: async () => connection } as unknown as Pool);
  return { store, current, log, saves };
}

test('writer sends only identity and vetted code under one state lock, and bumps the revision once', async () => {
  const { store, log, saves } = writerFixture();
  const result = await store.reviewedProducerCodes(manifest(), true);
  assert.deepEqual(result, { status: 'applied', revision: '92', rows: 2, added: 2, unchanged: 0, newVideoMappings: 1 });
  assert.deepEqual(log, ['begin', 'state lock', 'insert', 'update', 'revision', 'commit', 'release']);
  assert.deepEqual(saves, [[first.youtubeId, first.brandSlug, first.catalogNumber, first.source],
    [second.catalogNumber, second.source, second.youtubeId, second.brandSlug]]);
});

test('writer validates before inserting, rolls back write failures and never bumps revision on replay', async () => {
  const conflicting = writerFixture();
  await assert.rejects(conflicting.store.reviewedProducerCodes(manifest([first, { ...second, feedId: 73 }]), true), /conflicts/);
  assert.deepEqual(conflicting.log, ['begin', 'state lock', 'rollback', 'release']);
  const failing = writerFixture({ failSecondWrite: true });
  await assert.rejects(failing.store.reviewedProducerCodes(manifest(), true), /ownership changed/);
  assert.deepEqual(failing.log, ['begin', 'state lock', 'insert', 'update', 'rollback', 'release']);
  const refreshing = writerFixture({ attempt: 'fake reservation' });
  await assert.rejects(refreshing.store.reviewedProducerCodes(manifest(), true), /refresh/);
  assert.deepEqual(refreshing.log, ['begin', 'state lock', 'rollback', 'release']);
  const replay = writerFixture();
  replay.current.videoMetadata = [first, second].map(row => ({ youtubeId: row.youtubeId, brandSlug: row.brandSlug,
    producerTrackCode: row.catalogNumber, codeSource: row.source }));
  assert.equal((await replay.store.reviewedProducerCodes(manifest([first, second], '90'), true)).status, 'already-applied');
  assert.deepEqual(replay.log, ['begin', 'state lock', 'commit', 'release']);
});
