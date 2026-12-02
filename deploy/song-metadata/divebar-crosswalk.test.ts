import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { createPool, type Pool, type RowDataPacket } from 'mysql2/promise';
import { loadVerifiedBrandSnapshot, makeVerifiedBrandSnapshot } from './divebar-verified-brands';
import { CROSSWALK_FLAG, createDivebarCrosswalk, planDivebarCrosswalk, type DivebarObservation, type KaraokeNerdsObservation } from './divebar-crosswalk';
import { parseDivebarCsv } from './divebar-csv';
import { importDivebar } from './import-divebar';
import { readMetadataTargetConfiguration } from './seed';

const pins = { divebarSha256: '2'.repeat(64), karaokeNerdsRevision: '12' };
const local = (entityId: string, title: string, producerCode: string | null, fields: Partial<DivebarObservation> = {}): DivebarObservation =>
  ({ entityId, brand: 'The Proper Volume', artist: 'Example Artist', title, producerCode, needsReview: false, ...fields });
const remote = (entityId: string, title: string, fields: Partial<KaraokeNerdsObservation> = {}): KaraokeNerdsObservation =>
  ({ entityId, brand: 'PVOL', artist: 'Example Artist', title, ...fields });

test('exact brand and song evidence becomes a candidate, with ambiguous editions and codes retained separately', () => {
  const locals = [
    local('1', 'Example', 'PVOL-0086'),
    local('2', 'Example', 'PVOL-0303'),
    local('3', 'Example (Instrumental)', 'PVOL-0567'),
    local('4', 'Separate Song', 'PVOL-0303'),
    local('5', 'Bad Brand Prefix', 'KV-1234'),
    local('6', 'Needs Review', null, { needsReview: true }),
    local('7', 'Loose', null, { brand: 'Unreviewed Publisher' }),
    local('8', 'Loose', 'PVOL-0413', { artist: null }),
    local('9', 'Simple Match', null),
  ];
  const remotes = [remote('11', 'EXAMPLE'), remote('12', 'Example'), remote('13', 'Example (Backing Vocals)'),
    remote('14', 'Separate Song'), remote('15', 'Bad Brand Prefix'), remote('16', 'Needs Review'),
    remote('17', 'Loose'), remote('18', 'Simple Match', { brand: 'Stingray Karaoke' }),
    remote('19', ' Simple Match ', { brand: 'TheProperVolume', artist: 'example artist' })];
  const plan = planDivebarCrosswalk(pins, locals, remotes);
  const { divebarEdition, karaokeNerdsEdition, divebarCodeReused, brandCodeConflict, sourceReview } = CROSSWALK_FLAG;
  assert.deepEqual(plan.counts, { divebar: 9, karaokeNerds: 9, eligibleDivebar: 7, unmatchedDivebar: 1, candidates: 8, ambiguous: 7 });
  assert.deepEqual(plan.candidates.map(row => [row.divebarId, row.karaokeNerdsId, row.flags]), [
    ['1', '11', divebarEdition | karaokeNerdsEdition], ['1', '12', divebarEdition | karaokeNerdsEdition],
    ['2', '11', divebarEdition | karaokeNerdsEdition | divebarCodeReused], ['2', '12', divebarEdition | karaokeNerdsEdition | divebarCodeReused],
    ['4', '14', divebarCodeReused], ['5', '15', brandCodeConflict], ['6', '16', sourceReview], ['9', '19', 0],
  ]);
  assert.deepEqual(planDivebarCrosswalk(pins, [...locals].reverse(), [...remotes].reverse()), plan);
  assert.notEqual(planDivebarCrosswalk({ ...pins, karaokeNerdsRevision: '13' }, locals, remotes).planSha256, plan.planSha256);
  assert.notEqual(planDivebarCrosswalk({ ...pins, divebarSha256: '3'.repeat(64) }, locals, remotes).planSha256, plan.planSha256);
  assert.doesNotMatch(JSON.stringify(plan), /Example Artist|Example \(Instrumental\)|PVOL-0086|PVOL-0303/);
});

test('optional verified names resolve exact labels, preserve aliases, and omit collisions', () => {
  const mappings = [
    { displayName: 'Cloud Eleven Karaoke', upstreamBrand: 'C11K' },
    { displayName: 'Another Brand', upstreamBrand: 'AB' },
    { displayName: ' another   brand ', upstreamBrand: 'ZZ' },
    { displayName: 'The Proper Volume', upstreamBrand: 'WRONG' },
    { displayName: 'Collision Label', upstreamBrand: 'FIRST' },
    { displayName: 'Collision Label - FIRST', upstreamBrand: 'SECOND' },
  ];
  const snapshot = makeVerifiedBrandSnapshot('12', mappings);
  const locals = [
    local('1', 'Solo', 'C11K-012', { brand: ' cloud eleven   karaoke - c11k ' }),
    local('2', 'Same Song', 'PVOL-002', { brand: 'TheProperVolume' }),
    local('3', 'Same Song', 'WRONG-002', { brand: 'The Proper Volume' }),
    local('4', 'Solo', 'AB-012', { brand: 'Another Brand' }),
    local('5', 'Solo', 'FIRST-012', { brand: 'Collision Label - FIRST' }),
    local('6', 'Solo', 'C11K-012', { brand: 'CloudEleven Karaoke' }),
    local('7', 'Another Song', 'C11K-022', { brand: 'Cloud Eleven Karaoke' }),
    local('8', 'Unrelated', 'C11K-123', { brand: 'Cloud Eleven Karaoke' }),
  ];
  const remotes = [
    remote('11', 'Solo', { brand: 'C11K' }), remote('12', 'Same Song'), remote('13', 'Same Song', { brand: 'WRONG' }),
    remote('14', 'Solo', { brand: 'AB' }), remote('15', 'Solo', { brand: 'FIRST' }), remote('16', 'Solo', { brand: 'SECOND' }),
    remote('17', 'Another Song', { brand: 'C11K' }), remote('18', 'Unrelated', { brand: 'c11k' }),
  ];
  assert.deepEqual(planDivebarCrosswalk(pins, locals, remotes).candidates.map(row => row.divebarId), ['2', '3']);
  const verified = planDivebarCrosswalk(pins, locals, remotes, snapshot);
  assert.deepEqual(verified.candidates, [
    { divebarId: '1', karaokeNerdsId: '11', flags: 0 },
    { divebarId: '2', karaokeNerdsId: '12', flags: 0 },
    { divebarId: '7', karaokeNerdsId: '17', flags: 0 },
  ]);
  assert.deepEqual(verified.verifiedBrandMapping, { sha256: snapshot.sha256, rows: 6 });
  assert.equal(makeVerifiedBrandSnapshot('12', [...mappings].reverse()).sha256, snapshot.sha256);
  const changed = makeVerifiedBrandSnapshot('12', [...mappings, { displayName: 'Unused', upstreamBrand: 'UNUSED' }]);
  const replan = planDivebarCrosswalk(pins, locals, remotes, changed);
  assert.deepEqual(replan.candidates, verified.candidates);
  assert.notEqual(replan.planSha256, verified.planSha256);
  assert.throws(() => planDivebarCrosswalk(pins, locals, remotes, makeVerifiedBrandSnapshot('13', mappings)), /revision differs/);
});

test('a very large ambiguous edition group fails instead of silently truncating a reviewed plan', () => {
  const rows = Array.from({ length: 225 }, (_, index) => local(String(index + 1), 'Example', 'PVOL-0303'));
  const videos = Array.from({ length: 225 }, (_, index) => remote(String(1000 + index), 'Example'));
  assert.throws(() => planDivebarCrosswalk(pins, rows, videos), /candidate limit/);
});

test('apply requires the reviewed plan and rolls back if source evidence has changed', async () => {
  const queries: string[] = [];
  let committed = 0, rolledBack = 0, released = 0;
  const connection = {
    async beginTransaction() {},
    async commit() { committed++; },
    async rollback() { rolledBack++; },
    release() { released++; },
    async query(sql: string) {
      queries.push(sql);
      if (sql.includes('tpv_sm_version')) return [[{ version: 1 }]];
      if (sql.includes('MAX(imported_at)')) return [[{ sha256: pins.divebarSha256, input_count: 1 }]];
      throw new Error('Unexpected test query.');
    },
    async execute(sql: string) {
      queries.push(sql);
      if (sql.includes('FROM tpv_sm_divebar_crosswalk_batch b')) return [[]];
      if (sql.includes('FROM tpv_sm_seed_run WHERE')) return [[{ runId: '30', revision: pins.karaokeNerdsRevision, seeded_count: 1 }]];
      if (sql.includes('FROM tpv_sm_divebar_observation o')) return [[{ ...local('1', 'Simple Match', null), needsReview: 0 }]];
      if (sql.includes('FROM tpv_sm_karaoke_nerds k')) return [[remote('2', 'Simple Match')]];
      throw new Error('Unexpected test statement.');
    },
  };
  const pool = { getConnection: async () => connection } as unknown as Pool;
  const preview = await createDivebarCrosswalk(pool, pins);
  assert.equal(preview.status, 'dry-run');
  assert.equal(preview.counts.candidates, 1);
  await assert.rejects(createDivebarCrosswalk(pool, pins, '9'.repeat(64)), /differs from the reviewed plan/);
  await assert.rejects(createDivebarCrosswalk(pool, { ...pins, karaokeNerdsRevision: '11' }), /Pin both current imported source snapshots/);
  assert.equal(queries.some(sql => /\bINSERT\b|\bUPDATE\b/.test(sql.replaceAll('FOR UPDATE', ''))), false);
  assert.equal(committed, 0);
  assert.equal(rolledBack, 3);
  assert.equal(released, 3);
});

const fixtureConfig = process.env.TPV_DIVEBAR_CROSSWALK_TEST_CONFIG;
test('isolated MySQL candidate receipts preserve separate imported identities and replay safely', { skip: !fixtureConfig }, async () => {
  const configuration = readMetadataTargetConfiguration(fixtureConfig);
  assert.match(configuration.database ?? '', /^tpv_sm_test_[a-z0-9_]+$/);
  const target = createPool({ ...configuration, connectionLimit: 2 });
  const deploy = createPool({ ...configuration, multipleStatements: true });
  try {
    assert.equal((await deploy.query<RowDataPacket[]>('SHOW TABLES'))[0].length, 0, 'Use an empty disposable database.');
    for (const path of ['./schema.sql', './divebar-schema.sql', './divebar-crosswalk-schema.sql', './divebar-crosswalk-schema.sql']) {
      await deploy.query(readFileSync(new URL(path, import.meta.url), 'utf8'));
    }
    const csv = parseDivebarCsv(Buffer.from(
      'brand,dj_code,artist,track_name,date_modified,source_path,review\n' +
      'The Proper Volume,PVOL-0303,Example Artist,Example,2024-05-03,Synthetic/One.mp4,\n' +
      'The Proper Volume,PVOL-0086,Example Artist,Example,2024-01-01,Synthetic/Two.mp4,\n'));
    assert.equal((await importDivebar(target, csv, true)).status, 'imported');
    await target.execute(`INSERT INTO tpv_sm_seed_run
      (run_id,source_key,source_revision,source_record_count,seeded_count,content_sha256)
      VALUES (1,'karaoke-nerds',11,1,1,UNHEX(?)), (2,'karaoke-nerds',12,1,1,UNHEX(?))`,
    ['a'.repeat(64), 'b'.repeat(64)]);
    await target.execute(`INSERT INTO tpv_sm_entity (entity_id,entity_kind,identity_namespace,identity_value)
      VALUES (51,'karaoke_version','youtube','SampleFirst'), (52,'karaoke_version','youtube','SampleRec02')`);
    await target.execute(`INSERT INTO tpv_sm_karaoke_nerds
      (entity_id,last_seen_run,karaoke_nerds_id,title,artist_credit,brand_code)
      VALUES (51,1,101,'Example','Example Artist','PVOL'), (52,2,102,'Example','Example Artist','PVOL')`);
    const selectedPins = { ...pins, divebarSha256: csv.sha256 };
    const preview = await createDivebarCrosswalk(target, selectedPins);
    assert.equal(preview.status, 'dry-run');
    assert.deepEqual(preview.counts, { divebar: 2, karaokeNerds: 1, eligibleDivebar: 2, unmatchedDivebar: 0, candidates: 2, ambiguous: 2 });
    const readReview = async (hash = preview.planSha256) => (await target.execute<RowDataPacket[]>(`SELECT CAST(divebar_entity_id AS CHAR) AS divebar,
      CAST(karaoke_nerds_entity_id AS CHAR) AS remote, state, ambiguity_flags AS flags
      FROM tpv_sm_divebar_crosswalk WHERE plan_sha256=UNHEX(?) ORDER BY divebar_entity_id`, [hash]))[0];
    assert.deepEqual(await readReview(), []);
    const concurrent = await Promise.all([
      createDivebarCrosswalk(target, selectedPins, preview.planSha256), createDivebarCrosswalk(target, selectedPins, preview.planSha256),
    ]);
    assert.deepEqual(concurrent.map(value => value.status).sort(), ['already-saved', 'saved']);
    const saved = await readReview();
    assert.deepEqual(saved.map(row => [row.remote, row.state, row.flags]), [['52', 'ambiguous', CROSSWALK_FLAG.divebarEdition],
      ['52', 'ambiguous', CROSSWALK_FLAG.divebarEdition]]);
    assert.notEqual(saved[0].divebar, saved[1].divebar);
    assert.equal(Number((await target.query<RowDataPacket[]>('SELECT COUNT(*) AS total FROM tpv_sm_assertion'))[0][0].total), 0);

    // Use a separate pool for the source reader. The disposable fixture keeps both schemas
    // on the same isolated server; the real CLI requires distinct source and target databases.
    await deploy.query(`
      CREATE TABLE tpv_kn_state (id TINYINT PRIMARY KEY, revision BIGINT UNSIGNED, snapshot JSON);
      CREATE TABLE tpv_kn_brands (display_name VARCHAR(200), upstream_brand VARCHAR(200));
      INSERT INTO tpv_kn_state VALUES (1,12,JSON_OBJECT());
      INSERT INTO tpv_kn_brands VALUES ('The Proper Volume', 'PVOL');
    `);
    const verified = await loadVerifiedBrandSnapshot(deploy, '12');
    await assert.rejects(loadVerifiedBrandSnapshot(deploy, '11'), /revision differs/);
    const previewVerified = await createDivebarCrosswalk(target, selectedPins, undefined, () => loadVerifiedBrandSnapshot(deploy, '12'));
    assert.notEqual(previewVerified.planSha256, preview.planSha256);
    assert.deepEqual(previewVerified.verifiedBrandMapping, { sha256: verified.sha256, rows: 1 });
    const savedVerified = await createDivebarCrosswalk(target, selectedPins, previewVerified.planSha256, () => loadVerifiedBrandSnapshot(deploy, '12'));
    assert.equal(savedVerified.status, 'saved');
    assert.deepEqual(await readReview(previewVerified.planSha256), saved);
    await assert.rejects(createDivebarCrosswalk(target, selectedPins, previewVerified.planSha256), /differs from the reviewed plan/);
    await deploy.execute('UPDATE tpv_kn_state SET revision=13');
    const replayVerified = await createDivebarCrosswalk(target, selectedPins, previewVerified.planSha256, () => loadVerifiedBrandSnapshot(deploy, '12'));
    assert.equal(replayVerified.status, 'already-saved');
    assert.deepEqual(replayVerified.verifiedBrandMapping, savedVerified.verifiedBrandMapping);

    // An incomplete newer seed must neither change an old receipt nor become a valid plan.
    await target.execute(`INSERT INTO tpv_sm_seed_run (run_id,source_key,source_revision,source_record_count,seeded_count,content_sha256)
      VALUES (3,'karaoke-nerds',13,1,1,UNHEX(?))`, ['c'.repeat(64)]);
    assert.equal((await createDivebarCrosswalk(target, selectedPins, preview.planSha256)).status, 'already-saved');
    await assert.rejects(createDivebarCrosswalk(target, selectedPins), /Pin both current imported source snapshots/);
    await assert.rejects(createDivebarCrosswalk(target, { ...selectedPins, karaokeNerdsRevision: '13' }), /A source has changed/);
    assert.deepEqual(await readReview(), saved);
  } finally {
    await Promise.all([target.end(), deploy.end()]);
  }
});
