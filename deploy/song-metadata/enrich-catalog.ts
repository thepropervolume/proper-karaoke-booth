import { createPool, type Pool, type PoolConnection, type RowDataPacket } from 'mysql2/promise';
import { lstat, readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { readMetadataTargetConfiguration } from './metadata-config';
import { pairEnrichment, parseManifest, type EnrichmentRecord, type EnrichmentSource } from './enrichment-model';

const sourceNames = {
  musicbrainz: 'MusicBrainz core',
  wikidata: 'Wikidata',
  acousticbrainz: 'AcousticBrainz estimates',
  listenbrainz: 'ListenBrainz recording popularity',
} satisfies Record<EnrichmentSource, string>;
const rights = {
  musicbrainz: 'https://musicbrainz.org/doc/About/Data_License',
  wikidata: 'https://www.wikidata.org/wiki/Wikidata:Licensing',
  acousticbrainz: 'https://acousticbrainz.org/download',
};
const CHUNK = 240;
const SEED_SOURCE = 'karaoke-nerds';
const placeholders = (size: number) => Array(size).fill('?').join(', ');

type SeedRow = RowDataPacket & { videoId: string; entityId: string; title: string; artist: string };
type MetricRow = RowDataPacket & { id: string; entityId: string };

async function currentSeed(connection: PoolConnection, revision: string): Promise<SeedRow[]> {
  const [runs] = await connection.execute<RowDataPacket[]>(
    'SELECT run_id, source_revision, seeded_count FROM tpv_sm_seed_run WHERE source_key = ? ORDER BY source_revision DESC LIMIT 1',
    [SEED_SOURCE]);
  if (!runs[0] || String(runs[0].source_revision) !== revision) throw new Error('Manifest does not match the current Karaoke Nerds seed revision.');
  const [rows] = await connection.execute<SeedRow[]>(
    'SELECT e.identity_value AS videoId, e.entity_id AS entityId, k.title, k.artist_credit AS artist ' +
    'FROM tpv_sm_karaoke_nerds k JOIN tpv_sm_entity e USING (entity_id) ' +
    "WHERE k.last_seen_run = ? AND e.identity_namespace = 'youtube'", [runs[0].run_id]);
  if (rows.length !== Number(runs[0].seeded_count)) throw new Error('The current Karaoke Nerds seed is incomplete.');
  return rows;
}

function recordingUrl(source: EnrichmentSource, id: string): string {
  if (source === 'wikidata') return 'https://www.wikidata.org/wiki/' + id;
  if (source === 'acousticbrainz') return 'https://acousticbrainz.org/' + id;
  return 'https://musicbrainz.org/recording/' + id;
}

function assertionValues(record: EnrichmentRecord, source: Exclude<EnrichmentSource, 'listenbrainz'>) {
  const fields = source === 'acousticbrainz' ? [] : [
    { field: 'title', key: 'title', value: record.title },
    { field: 'artist_credit', key: 'artist', value: record.artist },
  ] as { field: string; key: string; value: unknown; genre?: string }[];
  if (record.releaseYear !== undefined)
    fields.push({ field: 'release_date', key: 'release-year', value: { year: record.releaseYear, precision: 'year' } });
  if (record.bpm !== undefined) fields.push({ field: 'bpm', key: 'bpm', value: record.bpm });
  if (record.keys?.length) fields.push({ field: 'keys', key: 'tonality', value: record.keys });
  for (const genre of record.genres ?? [])
    fields.push({ field: 'genre', key: genre.id, value: genre.label, genre: genre.id.toLowerCase() });
  for (const style of record.styles ?? []) fields.push({ field: 'style', key: style.id, value: style.label });
  for (const mood of record.moods ?? [])
    fields.push({ field: 'mood', key: mood.label, value: { label: mood.label, probability: mood.probability } });
  return fields;
}

async function resolveEntities(connection: PoolConnection, kind: 'work' | 'original_recording', namespace: string, ids: string[], insert: boolean) {
  const entities = new Map<string, string>();
  for (let offset = 0; offset < ids.length; offset += CHUNK) {
    const batch = ids.slice(offset, offset + CHUNK);
    if (insert) await connection.execute(
      'INSERT INTO tpv_sm_entity (entity_kind, identity_namespace, identity_value) VALUES ' +
      batch.map(() => '(?, ?, ?)').join(', ') +
      ' ON DUPLICATE KEY UPDATE entity_id = tpv_sm_entity.entity_id', batch.flatMap(id => [kind, namespace, id]));
    const [rows] = await connection.execute<MetricRow[]>(
      'SELECT entity_id AS entityId, identity_value AS id FROM tpv_sm_entity WHERE entity_kind = ? ' +
      'AND identity_namespace = ? AND identity_value IN (' + placeholders(batch.length) + ')', [kind, namespace, ...batch]);
    for (const row of rows) entities.set(row.id, row.entityId);
  }
  return entities;
}

async function batchInsert(connection: PoolConnection, table: 'tpv_sm_relationship' | 'tpv_sm_assertion', columns: string,
  pattern: string, key: string, rows: unknown[][]) {
  for (let offset = 0; offset < rows.length; offset += CHUNK) {
    const batch = rows.slice(offset, offset + CHUNK);
    await connection.query('INSERT INTO ' + table + ' (' + columns + ') VALUES ' +
      batch.map(() => pattern).join(', ') + ' ON DUPLICATE KEY UPDATE ' + key + ' = ' + table + '.' + key, batch.flat());
  }
}

function reportTotals(coveredVersions: number, candidateVersions: number, ambiguousVersions: number, recordingCount: number) {
  return { coveredVersions, candidateVersions, ambiguousVersions,
    unmatchedVersions: coveredVersions - candidateVersions - ambiguousVersions, recordingCount };
}

export async function ingestEnrichment(pool: Pool, { manifest, sha256 }: ReturnType<typeof parseManifest>, apply: boolean) {
  const connection = await pool.getConnection();
  const { source, revision, dataset, records } = manifest;
  const observedAt = manifest.observedAt.replace('T', ' ').slice(0, -1);
  const baseSource = source === 'wikidata' || source === 'musicbrainz';
  const namespace = source === 'wikidata' ? 'wikidata' : 'musicbrainz';
  const kind = source === 'wikidata' ? 'work' : 'original_recording';
  const report = (totals: ReturnType<typeof reportTotals>) => baseSource ? totals : {
    catalogVersions: totals.coveredVersions,
    recordingCount: totals.recordingCount,
    unknownRecordingIds: records.length - totals.recordingCount,
  };
  try {
    if (apply) {
      await connection.beginTransaction();
      const [schema] = await connection.query<RowDataPacket[]>('SELECT version FROM tpv_sm_version WHERE id = 1 FOR UPDATE');
      if (schema[0]?.version !== 1) throw new Error('The target metadata schema is unavailable or incompatible.');
    } else await connection.query('START TRANSACTION READ ONLY');
    const [receipt] = await connection.execute<RowDataPacket[]>(
      'SELECT covered_versions, candidate_versions, ambiguous_versions, recording_count FROM tpv_sm_enrichment_batch WHERE content_sha256 = UNHEX(?)', [sha256]);
    if (receipt[0]) {
      const { covered_versions, candidate_versions, ambiguous_versions, recording_count } = receipt[0];
      await connection.commit();
      return { mode: 'unchanged', source, revision, sha256,
        ...report(reportTotals(covered_versions, candidate_versions, ambiguous_versions, recording_count)) };
    }

    const catalog = await currentSeed(connection, revision);
    const { pairs, ambiguous } = baseSource ? pairEnrichment(catalog, records) : { pairs: [], ambiguous: 0 };
    const eligibleRecords = baseSource ? [...new Map(pairs.map(({ record }) => [record.id, record])).values()] : records;
    const entities = await resolveEntities(connection, kind, namespace, eligibleRecords.map(({ id }) => id), apply && baseSource);
    const imported = baseSource ? eligibleRecords : eligibleRecords.filter(row => entities.has(row.id));
    const totals = reportTotals(catalog.length, pairs.length, ambiguous, imported.length);
    const summary = { source, revision, sha256, ...report(totals) };
    if (!apply) {
      await connection.rollback();
      return { mode: 'preview', ...summary };
    }
    if (!imported.length || baseSource && entities.size !== imported.length) throw new Error('No eligible or complete recording identities to import.');
    await connection.execute(
      'INSERT INTO tpv_sm_source (source_key, display_name) VALUES (?, ?) ON DUPLICATE KEY UPDATE source_key = tpv_sm_source.source_key',
      [source, sourceNames[source]]);

    if (baseSource) {
      const videos = new Map(catalog.map(row => [row.videoId, row.entityId]));
      const relation = kind === 'work' ? 'performance_of' : 'based_on_recording';
      await batchInsert(connection, 'tpv_sm_relationship',
        'subject_id, subject_kind, relation, object_id, object_kind, source_key, evidence_ref, confidence, decision, observed_at, reuse_scope',
        "(?, 'karaoke_version', ?, ?, ?, ?, ?, 60, 'candidate', ?, 'internal')",
        'subject_id', pairs.map(({ videoId, record }) =>
          [videos.get(videoId)!, relation, entities.get(record.id)!, kind, source, recordingUrl(source, record.id), observedAt]));
    }

    if (source === 'listenbrainz') {
      for (let offset = 0; offset < imported.length; offset += CHUNK) {
        const batch = imported.slice(offset, offset + CHUNK);
        await connection.query(
          'INSERT INTO tpv_sm_recording_popularity (entity_id, source_key, observed_at, listens, listeners) VALUES ' +
          batch.map(() => "(?, 'listenbrainz', ?, ?, ?)").join(', ') +
          ' ON DUPLICATE KEY UPDATE entity_id = tpv_sm_recording_popularity.entity_id',
          batch.flatMap(row => [entities.get(row.id)!, observedAt, row.listens!, row.listeners!]));
      }
    } else {
      await batchInsert(connection, 'tpv_sm_assertion',
        'entity_id, source_key, field_name, assertion_key, value_json, normalized_genre, evidence_ref, confidence, decision, observed_at, reuse_scope, rights_ref',
        "(?, ?, ?, ?, ?, ?, ?, ?, 'observed', ?, 'internal', ?)", 'entity_id',
        imported.flatMap(record => assertionValues(record, source).map(({ field, key, value, genre }) => [
          entities.get(record.id)!, source, field, key, JSON.stringify(value), genre ?? null, recordingUrl(source, record.id),
          source === 'acousticbrainz' ? 60 : 90, observedAt, rights[source],
        ])));
    }
    await connection.execute(
      'INSERT INTO tpv_sm_enrichment_batch (content_sha256, source_key, source_revision, dataset, observed_at, covered_versions, ' +
      'candidate_versions, ambiguous_versions, recording_count) VALUES (UNHEX(?), ?, ?, ?, ?, ?, ?, ?, ?)',
      [sha256, source, revision, dataset, observedAt, totals.coveredVersions, totals.candidateVersions,
        totals.ambiguousVersions, totals.recordingCount]);
    await connection.commit();
    return { mode: 'applied', ...summary };
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

export async function enrichmentCommand(args: string[]) {
  const [mode, file, pin] = args;
  if (mode !== '--dry-run' && mode !== '--apply' || !file || args.length !== (mode === '--apply' ? 3 : 2))
    throw new Error('Use --dry-run MANIFEST.json or --apply MANIFEST.json SHA256.');
  const info = await lstat(file);
  if (!info.isFile() || info.size > 128 * 1024 * 1024) throw new Error('Choose a regular enrichment manifest.');
  const input = parseManifest(await readFile(file));
  if (mode === '--apply' && pin !== input.sha256) throw new Error('Manifest SHA-256 does not match the reviewed preview.');
  const options = readMetadataTargetConfiguration(process.env.TPV_SONG_METADATA_CONFIG);
  if (!/^tpv_song_metadata$|^tpv_sm_test_[a-z0-9_]+$/.test(options.database ?? '')) throw new Error('This operator requires the dedicated metadata database.');
  const pool = createPool(options);
  try { return await ingestEnrichment(pool, input, mode === '--apply'); }
  finally { await pool.end(); }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  enrichmentCommand(process.argv.slice(2)).then(result => console.log(JSON.stringify(result))).catch((error: unknown) => {
    console.error(error instanceof Error && !('sql' in error) ? error.message : 'Enrichment failed. Check the private database configuration and schema.');
    process.exitCode = 1;
  });
}
