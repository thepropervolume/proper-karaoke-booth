import { createPool, type Pool, type PoolConnection, type RowDataPacket } from 'mysql2/promise';
import { lstatSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { DIVEBAR_IDENTITY_NAMESPACE, divebarPathIdentity, parseDivebarCsv } from './divebar-csv';
import { readMetadataTargetConfiguration } from './metadata-config';

type Snapshot = ReturnType<typeof parseDivebarCsv>;
type Observation = Snapshot['rows'][number];
type Counts = { rows: number; inserted: number; updated: number; unchanged: number };
type ImportResult = {
  status: 'dry-run' | 'imported' | 'already-imported' | 'conflict'; sha256: string;
  counts: Counts; conflictRows: number[];
};
type Existing = RowDataPacket & {
  entityId: string; entityKind: string; identity: string; sourcePath: string | null;
  brand: string | null; djCode: string | null; artist: string | null; trackName: string | null; dateModified: string | null; review: string | null;
};
type Batch = RowDataPacket & { input_count: number; inserted_count: number; updated_count: number; unchanged_count: number };
const BATCH_SIZE = 200;
const SOURCE_KEY = 'divebar-karaoke-videos';
const fields = (row: Pick<Existing, 'brand' | 'djCode' | 'artist' | 'trackName' | 'dateModified' | 'sourcePath' | 'review'>) => [row.brand, row.djCode, row.artist, row.trackName, row.dateModified, row.sourcePath, row.review];

async function readExisting(connection: PoolConnection, identities: readonly string[], existing: Map<string, Existing[]>): Promise<void> {
  for (let start = 0; start < identities.length; start += BATCH_SIZE) {
    const keys = identities.slice(start, start + BATCH_SIZE);
    const [rows] = await connection.execute<Existing[]>(`
      SELECT CAST(e.entity_id AS CHAR) AS entityId, e.entity_kind AS entityKind, e.identity_value AS identity,
        o.source_path AS sourcePath, o.brand, o.dj_code AS djCode, o.artist, o.track_name AS trackName,
        DATE_FORMAT(o.date_modified, '%Y-%m-%d') AS dateModified, o.review
      FROM tpv_sm_entity e LEFT JOIN tpv_sm_divebar_observation o ON o.entity_id=e.entity_id
      WHERE e.identity_namespace=? AND e.identity_value IN (${keys.map(() => '?').join(', ')})
    `, [DIVEBAR_IDENTITY_NAMESPACE, ...keys]);
    for (const row of rows) {
      const known = existing.get(row.identity) ?? [];
      known.push(row);
      existing.set(row.identity, known);
    }
  }
}

function validOwner(row: Observation, existing: Existing): boolean {
  if (existing.entityKind !== 'karaoke_version' || existing.sourcePath === null) return false;
  try { return divebarPathIdentity(existing.sourcePath) === row.identity; }
  catch { return false; }
}

function countsFor(snapshot: Snapshot, existing: Map<string, Existing[]>) {
  const counts = { rows: snapshot.rows.length, inserted: 0, updated: 0, unchanged: 0 };
  const conflictRows: number[] = [];
  const newIdentities: string[] = [];
  for (const [index, row] of snapshot.rows.entries()) {
    const matches = existing.get(row.identity);
    if (!matches) {
      counts.inserted++;
      newIdentities.push(row.identity);
      continue;
    }
    const old = matches[0]!;
    if (matches.length !== 1 || !validOwner(row, old)) { conflictRows.push(index + 2); continue; }
    const previous = fields(old);
    if (fields(row).every((value, column) => value === previous[column])) counts.unchanged++;
    else counts.updated++;
  }
  return { counts, conflictRows, newIdentities };
}

/** Store provenance as internal observations. Shared assertions and other sources are untouched. */
export async function importDivebar(pool: Pool, snapshot: Snapshot, apply = false): Promise<ImportResult> {
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [markers] = await connection.query<Array<RowDataPacket & { version: number }>>(
      'SELECT version FROM tpv_sm_version WHERE id=1 FOR UPDATE');
    if (markers.length !== 1 || markers[0]?.version !== 1) throw new Error('Expected the shared metadata schema marker.');
    const [previous] = await connection.execute<Batch[]>(`
      SELECT input_count, inserted_count, updated_count, unchanged_count
      FROM tpv_sm_divebar_batch WHERE content_sha256=UNHEX(?)
    `, [snapshot.sha256]);
    if (previous.length) {
      const record = previous[0]!;
      if (record.input_count !== snapshot.rows.length) throw new Error('Stored batch count does not match the supplied snapshot.');
      await connection.rollback();
      return { status: 'already-imported', sha256: snapshot.sha256, counts: { rows: record.input_count,
        inserted: record.inserted_count, updated: record.updated_count, unchanged: record.unchanged_count }, conflictRows: [] };
    }
    const existing = new Map<string, Existing[]>();
    await readExisting(connection, snapshot.rows.map(row => row.identity), existing);
    const { counts, conflictRows, newIdentities } = countsFor(snapshot, existing);
    if (!apply || conflictRows.length) {
      await connection.rollback();
      return { status: conflictRows.length ? 'conflict' : 'dry-run', sha256: snapshot.sha256, counts, conflictRows };
    }
    await connection.execute(`
      INSERT INTO tpv_sm_source (source_key, display_name) VALUES (?,?)
      ON DUPLICATE KEY UPDATE source_key=tpv_sm_source.source_key
    `, [SOURCE_KEY, 'diveBar Karaoke video catalog']);
    await connection.execute(`
      INSERT INTO tpv_sm_divebar_batch (content_sha256,input_count,inserted_count,updated_count,unchanged_count,imported_at)
      VALUES (UNHEX(?),?,?,?,?,UTC_TIMESTAMP(3))
    `, [snapshot.sha256, counts.rows, counts.inserted, counts.updated, counts.unchanged]);
    for (let start = 0; start < newIdentities.length; start += BATCH_SIZE) {
      const keys = newIdentities.slice(start, start + BATCH_SIZE);
      await connection.execute(`
        INSERT INTO tpv_sm_entity (entity_kind,identity_namespace,identity_value)
        VALUES ${keys.map(() => "('karaoke_version', ?, ?)").join(', ')}
      `, keys.flatMap(identity => [DIVEBAR_IDENTITY_NAMESPACE, identity]));
    }
    await readExisting(connection, newIdentities, existing);
    const sha = Buffer.from(snapshot.sha256, 'hex');
    for (let start = 0; start < snapshot.rows.length; start += BATCH_SIZE) {
      const values = snapshot.rows.slice(start, start + BATCH_SIZE).map(row => {
        const [match, ...others] = existing.get(row.identity) ?? [];
        if (!match || others.length || match.entityKind !== 'karaoke_version') throw new Error('Could not verify the canonical entity identity.');
        return [match.entityId, ...fields(row), sha];
      });
      await connection.execute(`
        INSERT INTO tpv_sm_divebar_observation (entity_id,brand,dj_code,artist,track_name,date_modified,source_path,review,last_seen_sha256)
        VALUES ${values.map(() => '(?,?,?,?,?,?,?,?,?)').join(', ')} AS incoming
        ON DUPLICATE KEY UPDATE brand=incoming.brand, dj_code=incoming.dj_code, artist=incoming.artist,
          track_name=incoming.track_name, date_modified=incoming.date_modified, source_path=incoming.source_path,
          review=incoming.review, last_seen_sha256=incoming.last_seen_sha256
      `, values.flat());
    }
    const [checks] = await connection.execute<Array<RowDataPacket & { verified: number | string }>>(`
      SELECT COUNT(*) AS verified FROM tpv_sm_divebar_observation o JOIN tpv_sm_entity e ON e.entity_id=o.entity_id
      WHERE o.last_seen_sha256=UNHEX(?) AND e.entity_kind='karaoke_version' AND e.identity_namespace=?
    `, [snapshot.sha256, DIVEBAR_IDENTITY_NAMESPACE]);
    if (Number(checks[0]?.verified) !== counts.rows) throw new Error('Batch reconciliation failed.');
    await connection.commit();
    return { status: 'imported', sha256: snapshot.sha256, counts, conflictRows };
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally { connection.release(); }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const run = async () => {
    const [mode, path, expected, ...rest] = process.argv.slice(2);
    if ((mode !== '--dry-run' && mode !== '--apply') || !path || !expected || !/^[a-f0-9]{64}$/.test(expected) || rest.length)
      throw new Error('Provide --dry-run or --apply, a CSV path and its reviewed lowercase SHA-256.');
    const file = lstatSync(path);
    if (!file.isFile() || file.size < 1 || file.size > 32 * 1024 * 1024) throw new Error('Provide a regular CSV file up to 32 MiB.');
    const snapshot = parseDivebarCsv(readFileSync(path));
    if (snapshot.sha256 !== expected) throw new Error('CSV SHA-256 differs from the reviewed snapshot.');
    const config = readMetadataTargetConfiguration(process.env.TPV_SONG_METADATA_CONFIG);
    if (config.database !== 'tpv_song_metadata' && !/^tpv_sm_test_[A-Za-z0-9_]+$/.test(config.database ?? ''))
      throw new Error('Use the dedicated shared metadata database or a disposable tpv_sm_test_* database.');
    const pool = createPool(config);
    try {
      const result = await importDivebar(pool, snapshot, mode === '--apply');
      console.log(JSON.stringify(result));
      if (result.status === 'conflict') process.exitCode = 2;
    } finally { await pool.end(); }
  };
  run().catch(error => {
    // MySQL exceptions can include source rows or private connection details.
    const code = error && typeof error.code === 'string' && /^ER_[A-Z0-9_]+$/.test(error.code) ? ` (${error.code})` : '';
    console.error(`diveBar import failed${code}. Check the reviewed CSV, private configuration and dedicated metadata schema.`);
    process.exitCode = 1;
  });
}
