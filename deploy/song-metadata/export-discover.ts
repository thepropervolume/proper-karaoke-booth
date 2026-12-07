import { createPool, type Pool, type RowDataPacket } from 'mysql2/promise';
import { writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { isCatalogRequestTrack, type CatalogRequestTrack } from '../../src/domain/catalog-request';
import { DISCOVER_MAX_BYTES, parseDiscoverSnapshot, type DiscoverSnapshot, type DiscoverSong } from '../../src/domain/discover';
import { readMetadataTargetConfiguration } from './metadata-config';

type Binding = {
  youtubeId: string; title: string; artist: string; brandCode: string;
  kind: 'work' | 'original_recording'; objectId: string; namespace: string; externalId: string;
};
type Fact = { objectId: string; field: string; value: string };
type Popularity = { objectId: string; listens: string; listeners: string; observedAt: string };
type Identity = Pick<Binding, 'objectId' | 'namespace' | 'externalId'>;
const clauses = [
  "r.decision = 'confirmed'", "r.reuse_scope = 'publishable'",
  "r.relation IN ('performance_of', 'based_on_recording')", "r.subject_kind = 'karaoke_version'",
].join(' AND ');

function single<T>(values: Iterable<T>): T | undefined {
  const items = new Set(values);
  return items.size === 1 ? items.values().next().value : undefined;
}
function nameValues(values: unknown[]) {
  return [...new Set(values.flatMap(value => typeof value === 'string' ? [value] :
    value && typeof value === 'object' && 'label' in value && typeof value.label === 'string' ? [value.label] : []))]
    .filter(value => !!value.trim() && value.length <= 160).sort((a, b) => a.localeCompare(b));
}
export function discoverProjection(revision: string, bindings: readonly Binding[], facts: readonly Fact[], popularity: readonly Popularity[]): DiscoverSnapshot {
  const byVideo = new Map<string, Binding[]>();
  for (const binding of bindings) {
    const rows = byVideo.get(binding.youtubeId) ?? [];
    rows.push(binding);
    byVideo.set(binding.youtubeId, rows);
  }
  const bySong = new Map<string, { primary: Identity; recordings: CatalogRequestTrack[]; originals: Set<string> }>();
  for (const rows of byVideo.values()) {
    const [first] = rows;
    const work = single(rows.filter(row => row.kind === 'work').map(row => row.objectId));
    const original = single(rows.filter(row => row.kind === 'original_recording').map(row => row.objectId));
    const primary = rows.find(row => row.objectId === (work ?? original));
    if (!primary || !work && rows.some(row => row.kind === 'work')) continue;
    const track = { youtubeId: first.youtubeId, title: first.title, artist: first.artist,
      ...(/^[A-Za-z0-9][A-Za-z0-9_-]{0,19}$/.test(first.brandCode) ? { brandCode: first.brandCode } : {}) };
    if (!isCatalogRequestTrack(track)) continue;
    const group = bySong.get(primary.objectId) ?? { primary, recordings: [], originals: new Set<string>() };
    group.recordings.push(track);
    // Conflicting original recordings are distinct from missing measurements.
    for (const row of rows) if (row.kind === 'original_recording') group.originals.add(row.objectId);
    bySong.set(primary.objectId, group);
  }
  const factIndex = new Map<string, Map<string, unknown[]>>();
  for (const row of facts) {
    const fields = factIndex.get(row.objectId) ?? new Map<string, unknown[]>();
    const values = fields.get(row.field) ?? [];
    values.push(JSON.parse(row.value));
    fields.set(row.field, values);
    factIndex.set(row.objectId, fields);
  }
  const metrics = new Map(popularity.map(row => [row.objectId, row]));
  const songs: DiscoverSong[] = [];
  for (const { primary, recordings, originals } of bySong.values()) {
    const original = single(originals);
    const data = (field: string) => [...factIndex.get(primary.objectId)?.get(field) ?? [],
      ...(original && original !== primary.objectId ? factIndex.get(original)?.get(field) ?? [] : [])];
    const metadata = original ? factIndex.get(original) : undefined;
    const releases = data('release_date').flatMap(value => value && typeof value === 'object' && 'year' in value &&
      typeof value.year === 'number' && Number.isInteger(value.year) ? [value.year] : []);
    const originalBpm = single((metadata?.get('bpm') ?? []).filter((value): value is number => typeof value === 'number'));
    const keyLists = (metadata?.get('keys') ?? []).flatMap(value => Array.isArray(value) ?
      [value.flatMap(key => typeof key?.tonic === 'string' && /^[A-G][#b]?$/.test(key.tonic) && ['major', 'minor'].includes(key.mode) ?
        [key.tonic + ' ' + key.mode] : [])] : []);
    const keys = single(keyLists.map(value => JSON.stringify(value)));
    const metric = original ? metrics.get(original) : undefined;
    const first = recordings[0];
    songs.push({ id: primary.namespace + ':' + primary.externalId,
      title: single(nameValues(data('title'))) ?? first.title, artist: single(nameValues(data('artist_credit'))) ?? first.artist,
      genres: nameValues(data('genre')), styles: nameValues(data('style')), moods: nameValues(data('mood')),
      recordings, releaseYear: single(releases), originalBpm, originalKeys: keys ? JSON.parse(keys) : undefined,
      ...(metric ? { popularity: { listens: Number(metric.listens), listeners: Number(metric.listeners), observedAt: metric.observedAt } } : {}) });
  }
  const snapshot = parseDiscoverSnapshot({ version: 1, catalogRevision: revision, songs });
  if (!snapshot) throw new Error('Reviewed Discover projection exceeds its format or contains invalid metadata.');
  return snapshot;
}

export async function readDiscoverProjection(pool: Pool) {
  const connection = await pool.getConnection();
  try {
    await connection.query('START TRANSACTION READ ONLY');
    const [runs] = await connection.query<RowDataPacket[]>(
      "SELECT CAST(source_revision AS CHAR) AS revision, run_id FROM tpv_sm_seed_run WHERE source_key = 'karaoke-nerds' ORDER BY source_revision DESC LIMIT 1");
    if (!runs[0]) throw new Error('The current Karaoke Nerds seed is unavailable.');
    const [bindings] = await connection.execute<(Binding & RowDataPacket)[]>(
      'SELECT e.identity_value AS youtubeId, k.title, k.artist_credit AS artist, k.brand_code AS brandCode, ' +
      'r.object_kind AS kind, CAST(r.object_id AS CHAR) AS objectId, o.identity_namespace AS namespace, o.identity_value AS externalId ' +
      'FROM tpv_sm_karaoke_nerds k JOIN tpv_sm_entity e USING (entity_id) JOIN tpv_sm_relationship r ON r.subject_id = k.entity_id ' +
      "JOIN tpv_sm_entity o ON o.entity_id = r.object_id WHERE k.last_seen_run = ? AND e.identity_namespace = 'youtube' AND " +
      clauses + ' ORDER BY e.identity_value, r.object_id', [runs[0].run_id]);
    const [facts] = await connection.execute<(Fact & RowDataPacket)[]>(
      'SELECT CAST(a.entity_id AS CHAR) AS objectId, a.field_name AS field, CAST(a.value_json AS CHAR CHARACTER SET utf8mb4) AS value ' +
      "FROM tpv_sm_assertion a WHERE a.decision = 'accepted' AND a.reuse_scope = 'publishable' " +
      "AND a.field_name IN ('title','artist_credit','genre','style','mood','release_date','bpm','keys') " +
      'AND (a.rights_until IS NULL OR a.rights_until > UTC_TIMESTAMP(3)) AND EXISTS (' +
      'SELECT 1 FROM tpv_sm_relationship r JOIN tpv_sm_karaoke_nerds k ON k.entity_id = r.subject_id WHERE r.object_id = a.entity_id AND k.last_seen_run = ? AND ' +
      clauses + ')', [runs[0].run_id]);
    const [metrics] = await connection.execute<(Popularity & RowDataPacket)[]>(
      "SELECT CAST(p.entity_id AS CHAR) AS objectId, CAST(p.listens AS CHAR) AS listens, CAST(p.listeners AS CHAR) AS listeners, " +
      "CONCAT(LEFT(DATE_FORMAT(p.observed_at, '%Y-%m-%dT%H:%i:%s.%f'), 23), 'Z') AS observedAt " +
      'FROM tpv_sm_recording_popularity p WHERE p.observed_at = (SELECT MAX(p2.observed_at) FROM tpv_sm_recording_popularity p2 ' +
      "WHERE p2.entity_id = p.entity_id AND p2.source_key = 'listenbrainz') AND p.source_key = 'listenbrainz'");
    return discoverProjection(runs[0].revision, bindings, facts, metrics);
  } finally {
    try { await connection.rollback(); }
    catch { connection.destroy(); }
    finally { connection.release(); }
  }
}

async function main() {
  const [output] = process.argv.slice(2);
  if (!output || process.argv.length !== 3) throw new Error('Provide a new Discover snapshot output filename.');
  const pool = createPool(readMetadataTargetConfiguration(process.env.TPV_SONG_METADATA_CONFIG));
  try {
    const snapshot = await readDiscoverProjection(pool);
    const data = Buffer.from(JSON.stringify(snapshot) + '\n');
    if (data.length > DISCOVER_MAX_BYTES) throw new Error('Discover snapshot exceeds the supported byte limit.');
    await writeFile(output, data, { flag: 'wx', mode: 0o600 });
    console.log(JSON.stringify({ catalogRevision: snapshot.catalogRevision, songs: snapshot.songs.length,
      recordings: snapshot.songs.reduce((count, song) => count + song.recordings.length, 0) }));
  } finally { await pool.end(); }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url)
  main().catch(error => { console.error(error instanceof Error && !('sql' in error) ? error.message :
    'Discover export failed. Check the private metadata configuration and schema.'); process.exitCode = 1; });
