import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { createPool, type RowDataPacket } from 'mysql2/promise';
import { DIVEBAR_IDENTITY_NAMESPACE, divebarPathIdentity, parseDivebarCsv } from './divebar-csv';
import { importDivebar } from './import-divebar';
import { readMetadataTargetConfiguration } from './seed';

const header = 'brand,dj_code,artist,track_name,date_modified,source_path,review';
const snapshot = (...rows: string[]) => parseDivebarCsv(Buffer.from([header, ...rows].join('\n') + '\n'));
const track = (path: string, title = 'Synthetic Track') =>
  `Demo Brand,DB-042,Demo Artist,${title},2024-02-29,${path},`;
const unassignedTrack = 'Demo Brand,,,,,Folder/Unsorted.mp4,Check titles';
const fixtureConfig = process.env.TPV_DIVEBAR_TEST_CONFIG;

test('isolated MySQL diveBar import preserves source identities and refuses conflicting batches', { skip: !fixtureConfig }, async () => {
  const options = readMetadataTargetConfiguration(fixtureConfig);
  assert.match(options.database ?? '', /^tpv_sm_test_[a-z0-9_]+$/);
  const target = createPool({ ...options, connectionLimit: 2 });
  const deploy = createPool({ ...options, multipleStatements: true });
  try {
    const [existingTables] = await deploy.query<RowDataPacket[]>('SHOW TABLES');
    assert.equal(existingTables.length, 0, 'Use an empty disposable database.');
    for (const path of ['./schema.sql', './divebar-schema.sql', './divebar-schema.sql']) {
      await deploy.query(readFileSync(new URL(path, import.meta.url), 'utf8'));
    }

    const state = async () => {
      const [counts] = await target.query<RowDataPacket[]>(`
        SELECT (SELECT COUNT(*) FROM tpv_sm_entity) AS entities,
               (SELECT COUNT(*) FROM tpv_sm_divebar_batch) AS batches,
               (SELECT COUNT(*) FROM tpv_sm_divebar_observation) AS observations,
               (SELECT COUNT(*) FROM tpv_sm_source WHERE source_key='divebar-karaoke-videos') AS sources
      `);
      return [counts[0].entities, counts[0].batches, counts[0].observations, counts[0].sources].map(Number);
    };
    const observations = async () => {
      const [rows] = await target.query<RowDataPacket[]>(`
        SELECT CAST(e.entity_id AS CHAR) AS entityId, e.identity_namespace AS namespace,
          o.source_path AS path, o.track_name AS title, o.dj_code AS code, o.artist,
          DATE_FORMAT(o.date_modified,'%Y-%m-%d') AS day, o.review, LOWER(HEX(o.last_seen_sha256)) AS hash
        FROM tpv_sm_divebar_observation o JOIN tpv_sm_entity e USING (entity_id) ORDER BY e.entity_id
      `);
      return rows;
    };

    const pathA = 'Folder/First Take.mp4';
    const pathB = 'Folder/Second Take.mp4';
    const first = snapshot(track(pathA), track(pathB), unassignedTrack);
    const initialCounts = { rows: 3, inserted: 3, updated: 0, unchanged: 0 };
    assert.deepEqual(await importDivebar(target, first), {
      status: 'dry-run', sha256: first.sha256, counts: initialCounts, conflictRows: [],
    });
    assert.deepEqual(await state(), [0, 0, 0, 0]);

    const replay = await Promise.all([importDivebar(target, first, true), importDivebar(target, first, true)]);
    assert.deepEqual(replay.map(result => result.status).sort(), ['already-imported', 'imported']);
    assert.deepEqual(replay.map(result => result.counts), [initialCounts, initialCounts]);
    assert.deepEqual(await state(), [3, 1, 3, 1]);
    const previous = await observations();
    const oldA = previous.find(row => row.path === pathA)!;
    const oldB = previous.find(row => row.path === pathB)!;
    const unassigned = previous.find(row => row.path === 'Folder/Unsorted.mp4')!;
    assert.notEqual(oldA.entityId, oldB.entityId, 'The same DJ code must not merge different takes.');
    assert.equal(oldA.namespace, DIVEBAR_IDENTITY_NAMESPACE);
    assert.deepEqual([unassigned.code, unassigned.artist, unassigned.title, unassigned.day, unassigned.review],
      [null, null, null, null, 'Check titles']);

    // Simulate an accepted assertion maintained separately from the raw source metadata.
    await target.execute(`
      INSERT INTO tpv_sm_assertion
        (entity_id, source_key, field_name, assertion_key, value_json, evidence_ref, confidence, decision, observed_at)
      VALUES (?, 'karaoke-nerds', 'title', 'fixture-manual', ?, 'synthetic test evidence', 100, 'accepted', UTC_TIMESTAMP(3))
    `, [oldA.entityId, JSON.stringify('Manual title')]);

    const renamedPath = 'FOLDER/First Take.mp4';
    const second = snapshot(track(renamedPath, 'Synthetic Track '), unassignedTrack);
    const updatedCounts = { rows: 2, inserted: 0, updated: 1, unchanged: 1 };
    assert.deepEqual(await importDivebar(target, second), {
      status: 'dry-run', sha256: second.sha256, counts: updatedCounts, conflictRows: [],
    });
    assert.deepEqual(await observations(), previous);
    assert.deepEqual(await importDivebar(target, second, true), {
      status: 'imported', sha256: second.sha256, counts: updatedCounts, conflictRows: [],
    });
    const current = await observations();
    const currentA = current.find(row => row.path === renamedPath)!;
    assert.deepEqual([currentA.entityId, currentA.title, currentA.day, currentA.hash],
      [oldA.entityId, 'Synthetic Track ', '2024-02-29', second.sha256]);
    assert.deepEqual(current.find(row => row.path === pathB), oldB);
    assert.equal(current.find(row => row.entityId === unassigned.entityId)?.hash, second.sha256);
    assert.equal((await importDivebar(target, first, true)).status, 'already-imported');
    assert.deepEqual(await observations(), current, 'Replaying an older batch must not rewind later observations.');

    const conflictingPath = 'Folder/Unowned.mp4';
    await target.execute(`
      INSERT INTO tpv_sm_entity (entity_kind,identity_namespace,identity_value)
      VALUES ('karaoke_version',?,?)
    `, [DIVEBAR_IDENTITY_NAMESPACE, divebarPathIdentity(conflictingPath)]);
    const conflict = snapshot(track(renamedPath, 'Conflicting Update'), track('Folder/New.mp4'), track(conflictingPath));
    const countsBeforeConflict = await state();
    const rejected = await importDivebar(target, conflict, true);
    assert.equal(rejected.status, 'conflict');
    assert.deepEqual(rejected.conflictRows, [4]);
    assert.deepEqual(rejected.counts, { rows: 3, inserted: 1, updated: 1, unchanged: 0 });
    assert.deepEqual(await state(), countsBeforeConflict);
    assert.deepEqual(await observations(), current);

    const [assertions] = await target.query<RowDataPacket[]>(`
      SELECT JSON_UNQUOTE(value_json) AS title, decision FROM tpv_sm_assertion
      WHERE assertion_key='fixture-manual'
    `);
    assert.deepEqual(assertions.map(row => [row.title, row.decision]), [['Manual title', 'accepted']]);
  } finally {
    await Promise.all([target.end(), deploy.end()]);
  }
});
