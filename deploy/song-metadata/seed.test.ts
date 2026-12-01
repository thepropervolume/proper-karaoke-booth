import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { createPool, type RowDataPacket } from 'mysql2/promise';
import type { CommunityItem } from '../../src/catalog/karaokenerds';
import { initializeMySqlCatalog, MySqlCommunityCatalogStore } from '../../src/catalog/karaokenerds-mysql';
import type { CatalogReadSnapshot } from '../../src/catalog/karaokenerds-mysql-reader';
import { planSeed, readSeedConfiguration, seedMetadata } from './seed';

const track = (Id: number, video: string, Title = 'Fictional Title', Artist = 'Demo Artist'): CommunityItem => ({
  Id, Artist, Title, Brand: 'Demo', Watch: `https://www.youtube.com/watch?v=${video}`, Created: null,
});
const rowA = track(47, 'Abcdefghijk', "Say It's Real", 'Example & Friends');
const rowB = track(78, 'abcdefghijk', "Say It's Real", 'Example & Friends');
const snapshot = (Items: CommunityItem[]): CatalogReadSnapshot => ({
  catalog: { Items }, brandMappings: [], videoMetadata: [], videoDates: [], revision: '9', lastAttempt: null, lastSuccess: null,
});

test('the seed preserves exact case-sensitive IDs and excludes non-searchable identities', async () => {
  const duplicate = track(99, '1bcdefghijk');
  const unmappable = { ...track(100, '2bcdefghijk'), Watch: 'https://example.test/watch?v=2bcdefghijk' };
  const items = [rowB, duplicate, rowA, { ...duplicate, Id: 101 }, unmappable, track(102, '3bcdefghijk', '<invalid>')];
  const plan = await planSeed(snapshot(items));
  assert.equal(plan.recordCount, items.length);
  assert.equal(plan.revision, '9');
  assert.deepEqual(plan.rows.map(row => [row.youtubeId, row.karaokeNerdsId, row.title, row.artist]), [
    ['Abcdefghijk', 47, "Say It's Real", 'Example & Friends'],
    ['abcdefghijk', 78, "Say It's Real", 'Example & Friends'],
  ]);
  assert.deepEqual((await planSeed(snapshot([...items].reverse()))).digest, plan.digest);
  await assert.rejects(planSeed(snapshot([unmappable])), /No searchable recordings/);
  await assert.rejects(planSeed({ ...snapshot([rowA]), revision: 'unknown' }), /Invalid catalog revision/);
});

test('the seed imports every page from one snapshot', async () => {
  const items = Array.from({ length: 251 }, (_, index) => track(index, index.toString().padStart(11, '0')));
  const plan = await planSeed(snapshot(items));
  assert.equal(plan.rows.length, items.length);
  assert.equal(plan.rows.at(-1)?.karaokeNerdsId, 250);
});

const fixtureConfig = process.env.TPV_SM_TEST_CONFIG;
test('isolated MySQL seed, replay, provenance and stale catalog', { skip: !fixtureConfig }, async () => {
  const options = readSeedConfiguration(fixtureConfig);
  for (const role of [options.source, options.target]) assert.match(role.database ?? '', /^tpv_sm_test_[a-z0-9_]+$/);
  const source = createPool(options.source);
  const target = createPool({ ...options.target, connectionLimit: 2 });
  const deploy = createPool({ ...options.target, multipleStatements: true });
  try {
    await initializeMySqlCatalog(source);
    await deploy.query(readFileSync(new URL('./schema.sql', import.meta.url), 'utf8'));
    await deploy.query(readFileSync(new URL('./schema.sql', import.meta.url), 'utf8'));
    const store = new MySqlCommunityCatalogStore(source);
    await assert.rejects(seedMetadata(source, target), /Catalog is not initialized/);
    await store.seedReadOnlyCatalog({ Items: [rowA, rowB] });
    const repeated = await Promise.all([seedMetadata(source, target), seedMetadata(source, target)]);
    assert.deepEqual(repeated.map(result => result.status).sort(), ['seeded', 'unchanged']);
    const firstRevision = repeated[0].revision;
    const [entities] = await target.query<RowDataPacket[]>(`
      SELECT identity_value, tpv_sm_entity.entity_kind, karaoke_nerds_id, title, artist_credit
      FROM tpv_sm_entity JOIN tpv_sm_karaoke_nerds USING (entity_id)
      ORDER BY identity_value COLLATE utf8mb4_0900_bin`);
    assert.deepEqual(entities.map(row => [row.identity_value, row.entity_kind, String(row.karaoke_nerds_id), row.title, row.artist_credit]), [
      ['Abcdefghijk', 'karaoke_version', '47', "Say It's Real", 'Example & Friends'],
      ['abcdefghijk', 'karaoke_version', '78', "Say It's Real", 'Example & Friends'],
    ]);
    const [emptyLinks] = await target.query<RowDataPacket[]>('SELECT COUNT(*) AS total FROM tpv_sm_relationship');
    assert.equal(Number(emptyLinks[0].total), 0);
    const [targetIds] = await target.query<RowDataPacket[]>('SELECT entity_id FROM tpv_sm_entity ORDER BY identity_value');
    const insertAssertion = (field: string, value: string, scope: string, rights: string | null) => target.execute(
      `INSERT INTO tpv_sm_assertion
         (entity_id, source_key, field_name, assertion_key, value_json, evidence_ref, confidence, observed_at, reuse_scope, rights_ref)
       VALUES (?, 'karaoke-nerds', ?, 'fixture', ?, 'synthetic evidence', 85, UTC_TIMESTAMP(3), ?, ?)`,
      [targetIds[0].entity_id, field, value, scope, rights]);
    await assert.rejects(insertAssertion('maturity', '6', 'internal', null), /Check constraint/);
    await assert.rejects(insertAssertion('explicit_status', 'false', 'internal', null), /Check constraint/);
    await assert.rejects(insertAssertion('genre', '"demo-genre"', 'publishable', null), /Check constraint/);
    await insertAssertion('maturity', '3', 'internal', null);
    await insertAssertion('explicit_status', '"unknown"', 'internal', null);

    const updateFixture = (Items: CommunityItem[], revision: string) =>
      source.execute('UPDATE tpv_kn_state SET snapshot = ?, revision = ? WHERE id = 1', [JSON.stringify({ Items }), revision]);
    const newer = String(BigInt(firstRevision) + 2n);
    const updated = { ...rowA, Title: 'Revised title' };
    await updateFixture([updated], newer);
    assert.equal((await seedMetadata(source, target)).status, 'seeded');
    await updateFixture([rowB], String(BigInt(firstRevision) + 1n));
    await assert.rejects(seedMetadata(source, target), /predates/);
    await updateFixture([rowB], newer);
    await assert.rejects(seedMetadata(source, target), /conflicts/);

    const [proof] = await target.query<RowDataPacket[]>(`
      SELECT o.title, r.source_revision,
        (SELECT COUNT(*) FROM tpv_sm_seed_run) AS runs,
        (SELECT COUNT(*) FROM tpv_sm_karaoke_nerds) AS observations,
        (SELECT COUNT(*) FROM tpv_sm_assertion) AS assertions
      FROM tpv_sm_karaoke_nerds o JOIN tpv_sm_seed_run r ON r.run_id = o.last_seen_run
      ORDER BY r.source_revision DESC LIMIT 1`);
    assert.deepEqual([proof[0].title, String(proof[0].source_revision), Number(proof[0].runs),
      Number(proof[0].observations), Number(proof[0].assertions)], ['Revised title', newer, 2, 2, 2]);
    const saveGenre = (entity: RowDataPacket, key: string, scope: string, genre = 'demo-pop', expired = false) => target.execute(
      `INSERT INTO tpv_sm_assertion
         (entity_id, source_key, field_name, assertion_key, value_json, normalized_genre, evidence_ref,
          confidence, decision, observed_at, reuse_scope, rights_ref, rights_until)
       VALUES (?, 'karaoke-nerds', 'genre', ?, '"Demo Pop"', ?, 'fixture', 95, 'accepted', UTC_TIMESTAMP(3),
         ?, 'synthetic permission', IF(?, '2000-01-01 00:00:00', NULL))`,
      [entity.entity_id, key, genre, scope, expired]);
    await saveGenre(targetIds[0], 'rights-cleared', 'publishable');
    await saveGenre(targetIds[0], 'duplicate-evidence', 'publishable');
    await saveGenre(targetIds[0], 'expired', 'publishable', 'demo-rock', true);
    await saveGenre(targetIds[0], 'internal-only', 'internal', 'demo-jazz');
    await saveGenre(targetIds[1], 'stale-recording', 'publishable');
    await assert.rejects(saveGenre(targetIds[0], 'malformed-slug', 'publishable', 'Demo pop'), /Check constraint/);
    const [genres] = await target.query<RowDataPacket[]>(readFileSync(new URL('./report-genres.sql', import.meta.url), 'utf8'));
    assert.deepEqual(genres.map(row => [row.entity_kind, row.normalized_genre, Number(row.entity_count)]),
      [['karaoke_version', 'demo-pop', 1]]);
    await target.query(`CREATE TRIGGER tpv_sm_test_fail_later BEFORE INSERT ON tpv_sm_karaoke_nerds
      FOR EACH ROW BEGIN
        IF NEW.title = 'fixture-failure' THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'synthetic seed failure'; END IF;
      END`);
    const manyTracks = Array.from({ length: 250 }, (_, index) => track(index, index.toString().padStart(11, '0')));
    await updateFixture([...manyTracks, track(1234, 'zzzzzzzzzzz', 'fixture-failure')], String(BigInt(newer) + 1n));
    await assert.rejects(seedMetadata(source, target), /synthetic seed failure/);
    const [afterFailure] = await target.query<RowDataPacket[]>(`
      SELECT (SELECT COUNT(*) FROM tpv_sm_seed_run) AS runs,
             (SELECT COUNT(*) FROM tpv_sm_entity) AS entities,
             (SELECT COUNT(*) FROM tpv_sm_karaoke_nerds) AS observations`);
    assert.deepEqual([afterFailure[0].runs, afterFailure[0].entities, afterFailure[0].observations].map(Number), [2, 2, 2]);
    await updateFixture([updated], newer);
    const [sourceTables] = await source.query<RowDataPacket[]>('SHOW TABLES');
    assert.equal(sourceTables.length, 5);
  } finally {
    await Promise.all([source.end(), target.end(), deploy.end()]);
  }
});
