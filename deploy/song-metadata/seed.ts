import { createHash } from 'node:crypto';
import { lstatSync, readFileSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createPool, type Pool, type PoolOptions, type ResultSetHeader, type RowDataPacket } from 'mysql2/promise';
import { MySqlCommunityCatalogStore } from '../../src/catalog/karaokenerds-mysql';
import { createMySqlCatalogReader, type CatalogReadSnapshot } from '../../src/catalog/karaokenerds-mysql-reader';
import { youtubeVideoId } from '../../src/catalog/karaokenerds-brand-map';

const SOURCE = 'karaoke-nerds';
const CHUNK_SIZE = 250;

type SeedRow = {
  youtubeId: string;
  karaokeNerdsId: number;
  title: string;
  artist: string;
  brand: string;
};
type SeedPlan = {
  revision: string;
  lastSuccess: number | null;
  recordCount: number;
  rows: SeedRow[];
  digest: Buffer;
};

export async function planSeed(snapshot: CatalogReadSnapshot): Promise<SeedPlan> {
  // Use the same validated projection as the deployed reader, pinned to one revision.
  const reader = createMySqlCatalogReader({ searchSnapshot: async () => snapshot }, { now: () => 0 });
  const status = await reader.status();
  if (status.searchableCount === 0) throw new Error('No searchable recordings in the source snapshot.');
  const nativeIds = new Map<string, number>();
  for (const item of snapshot.catalog.Items) {
    const youtubeId = youtubeVideoId(item.Watch);
    if (youtubeId) nativeIds.set(youtubeId, item.Id);
  }
  const rows: SeedRow[] = [];
  let cursor: string | null = null;
  do {
    const page = await reader.search({ query: '', artist: '', brandSlug: '', limit: 100, cursor });
    for (const track of page.items) {
      const karaokeNerdsId = nativeIds.get(track.youtubeId);
      if (karaokeNerdsId === undefined || !Number.isSafeInteger(karaokeNerdsId) || !track.brandCode)
        throw new Error('A projected recording has no matching source identity.');
      rows.push({ youtubeId: track.youtubeId, karaokeNerdsId, title: track.title, artist: track.artist, brand: track.brandCode });
    }
    cursor = page.nextCursor;
  } while (cursor !== null);
  if (rows.length !== status.searchableCount) throw new Error('Incomplete catalog projection.');
  rows.sort((a, b) => a.youtubeId < b.youtubeId ? -1 : a.youtubeId > b.youtubeId ? 1 : 0);
  const hash = createHash('sha256');
  for (const row of rows) hash.update(JSON.stringify([row.youtubeId, row.karaokeNerdsId, row.title, row.artist, row.brand]) + '\n');
  return { revision: status.revision, lastSuccess: status.lastSuccess, recordCount: status.recordCount, rows, digest: hash.digest() };
}

export async function seedMetadata(source: Pool, target: Pool) {
  const plan = await planSeed(await new MySqlCommunityCatalogStore(source).searchSnapshot());
  const connection = await target.getConnection();
  try {
    await connection.beginTransaction();
    // The marker row serializes import transactions, including first-time imports.
    const [schema] = await connection.query<(RowDataPacket & { version: number })[]>(
      'SELECT version FROM tpv_sm_version WHERE id = 1 FOR UPDATE');
    if (schema[0]?.version !== 1) throw new Error('The target metadata schema is unavailable or incompatible.');
    const [previous] = await connection.execute<(RowDataPacket & { content_sha256: Buffer; source_record_count: number; seeded_count: number })[]>(
      'SELECT content_sha256, source_record_count, seeded_count FROM tpv_sm_seed_run WHERE source_key = ? AND source_revision = CAST(? AS UNSIGNED)',
      [SOURCE, plan.revision]);
    if (previous.length) {
      const run = previous[0];
      if (!run.content_sha256.equals(plan.digest) || run.source_record_count !== plan.recordCount || run.seeded_count !== plan.rows.length)
        throw new Error('The source revision conflicts with its previously imported content.');
      await connection.commit();
      return { status: 'unchanged', revision: plan.revision, seededCount: plan.rows.length };
    }
    const [latest] = await connection.execute<(RowDataPacket & { revision: string })[]>(
      'SELECT CAST(MAX(source_revision) AS CHAR) AS revision FROM tpv_sm_seed_run WHERE source_key = ?', [SOURCE]);
    if (latest[0]?.revision && BigInt(latest[0].revision) > BigInt(plan.revision))
      throw new Error('The source snapshot predates the latest imported revision.');
    const [inserted] = await connection.execute<ResultSetHeader>(
      `INSERT INTO tpv_sm_seed_run (
         source_key, source_revision, source_record_count, seeded_count, content_sha256, source_last_success_ms, observed_at)
       VALUES (?, ?, ?, ?, ?, ?, UTC_TIMESTAMP(3))`, [SOURCE, plan.revision, plan.recordCount, plan.rows.length, plan.digest, plan.lastSuccess]);

    for (let offset = 0; offset < plan.rows.length; offset += CHUNK_SIZE) {
      const batch = plan.rows.slice(offset, offset + CHUNK_SIZE);
      const identifiers = batch.map(row => row.youtubeId);
      await connection.execute(
        `INSERT INTO tpv_sm_entity (entity_kind, identity_namespace, identity_value)
         VALUES ${batch.map(() => "('karaoke_version', 'youtube', ?)").join(', ')}
         ON DUPLICATE KEY UPDATE entity_id = tpv_sm_entity.entity_id`, identifiers);
      const [entities] = await connection.execute<(RowDataPacket & { entity_id: string; identity_value: string })[]>(
        `SELECT CAST(entity_id AS CHAR) AS entity_id, identity_value FROM tpv_sm_entity
         WHERE entity_kind = 'karaoke_version' AND identity_namespace = 'youtube'
           AND identity_value IN (${batch.map(() => '?').join(', ')})`, identifiers);
      const ids = new Map(entities.map(row => [row.identity_value, row.entity_id]));
      if (ids.size !== batch.length) throw new Error('Could not resolve all exact recording identities.');
      await connection.execute(
        `INSERT INTO tpv_sm_karaoke_nerds (entity_id, last_seen_run, karaoke_nerds_id, title, artist_credit, brand_code)
         VALUES ${batch.map(() => '(?, ?, ?, ?, ?, ?)').join(', ')} AS incoming
         ON DUPLICATE KEY UPDATE last_seen_run = incoming.last_seen_run, karaoke_nerds_id = incoming.karaoke_nerds_id,
           title = incoming.title, artist_credit = incoming.artist_credit, brand_code = incoming.brand_code`,
        batch.flatMap(row => [ids.get(row.youtubeId)!, inserted.insertId, row.karaokeNerdsId, row.title, row.artist, row.brand]));
    }
    await connection.commit();
    return { status: 'seeded', revision: plan.revision, seededCount: plan.rows.length };
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

function connectionOptions(value: unknown): PoolOptions {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid private database configuration.');
  const { database, user, password, socketPath, host = '127.0.0.1', port = 3306 } = value as Record<string, unknown>;
  if (typeof database !== 'string' || !/^[A-Za-z0-9_]{1,64}$/.test(database) ||
      typeof user !== 'string' || !user || (password !== undefined && typeof password !== 'string') ||
      (socketPath !== undefined ? typeof socketPath !== 'string' || !isAbsolute(socketPath) :
        (host !== '127.0.0.1' && host !== '::1' && host !== 'localhost') ||
        typeof port !== 'number' || !Number.isInteger(port) || port < 1 || port > 65535))
    throw new Error('Invalid private database configuration.');
  return { database, user, password, ...(typeof socketPath === 'string' ? { socketPath } : { host: host as string, port: port as number }),
    supportBigNumbers: true, bigNumberStrings: true, multipleStatements: false, connectionLimit: 1, connectTimeout: 10000 };
}

function readMetadataConfiguration(file: string | undefined) {
  if (!file || !isAbsolute(file)) throw new Error('Provide an absolute path to the private database configuration.');
  const info = lstatSync(file);
  if (!info.isFile() || info.isSymbolicLink() || info.size < 1 || info.size > 8192 || (process.platform !== 'win32' && (info.mode & 0o077) !== 0))
    throw new Error('Invalid private database configuration file.');
  return JSON.parse(readFileSync(file, 'utf8')) as { source?: unknown; target?: unknown } | null;
}

export function readMetadataTargetConfiguration(file: string | undefined): PoolOptions {
  return connectionOptions(readMetadataConfiguration(file)?.target);
}

export function readSeedConfiguration(file: string | undefined): { source: PoolOptions; target: PoolOptions } {
  const value = readMetadataConfiguration(file);
  const source = connectionOptions(value?.source);
  const target = connectionOptions(value?.target);
  if (source.database?.toLowerCase() === target.database?.toLowerCase() ||
      target.database?.toLowerCase() === 'tpv_karaoke_catalog')
    throw new Error('The metadata database must be separate from the source catalog.');
  return { source, target };
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const seed = async () => {
    const { source, target } = readSeedConfiguration(process.env.TPV_SONG_METADATA_CONFIG);
    const input = createPool(source), output = createPool(target);
    try { console.log(JSON.stringify(await seedMetadata(input, output))); }
    finally { await Promise.all([input.end(), output.end()]); }
  };
  seed().catch(() => {
    console.error('Metadata seed failed. Check private database configuration, source revision and target schema.');
    process.exitCode = 1;
  });
}
