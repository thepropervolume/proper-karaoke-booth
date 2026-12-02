import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { createPool, type Pool, type RowDataPacket } from 'mysql2/promise';
import { fullProducerCatalogNumber, parseProducerCatalogNumber } from '../../src/catalog/producer-track-code';
import { songIdentity } from '../../src/domain/song-identity';
import { DIVEBAR_IDENTITY_NAMESPACE } from './divebar-csv';
import { readMetadataTargetConfiguration, readSeedConfiguration } from './metadata-config';
import { loadVerifiedBrandSnapshot, resolveCrosswalkBrands, type VerifiedBrandSnapshot } from './divebar-verified-brands';

const PLANNER_VERSION = 2;
const MAX_PAIRS = 50_000;
const WRITE_BATCH = 200;
const SHA256 = /^[a-f0-9]{64}$/;
const REVISION = /^(?:0|[1-9][0-9]{0,19})$/;
const SOURCE = 'karaoke-nerds';

export const CROSSWALK_FLAG = {
  divebarEdition: 1,
  karaokeNerdsEdition: 2,
  divebarCodeReused: 4,
  brandCodeConflict: 8,
  sourceReview: 16,
} as const;

export type DivebarObservation = {
  entityId: string; brand: string; artist: string | null; title: string | null;
  producerCode: string | null; needsReview: boolean;
};
export type KaraokeNerdsObservation = { entityId: string; brand: string; artist: string; title: string };
type Candidate = { divebarId: string; karaokeNerdsId: string; flags: number };
type Inputs = { divebarSha256: string; karaokeNerdsRevision: string };
type Counts = { divebar: number; karaokeNerds: number; eligibleDivebar: number; unmatchedDivebar: number; candidates: number; ambiguous: number };
type BrandEvidence = { sha256: string; rows: number };
type Result = { status: 'dry-run' | 'saved' | 'already-saved'; planSha256: string; counts: Counts; verifiedBrandMapping: BrandEvidence | null };

function addToGroup<T>(groups: Map<string, T[]>, key: string, row: T) {
  const group = groups.get(key);
  if (group) group.push(row);
  else groups.set(key, [row]);
}

function reviewKey(brand: string | undefined, artist: string | null, title: string | null): string | null {
  const identity = songIdentity({ artist: artist ?? '', title: title ?? '' });
  return brand && identity ? JSON.stringify([brand, identity]) : null;
}

function compareId(a: string, b: string): number {
  return a.length - b.length || (a < b ? -1 : a > b ? 1 : 0);
}

export function planDivebarCrosswalk(inputs: Inputs, divebar: readonly DivebarObservation[], karaokeNerds: readonly KaraokeNerdsObservation[],
  brandSnapshot?: VerifiedBrandSnapshot) {
  if (brandSnapshot && brandSnapshot.revision !== inputs.karaokeNerdsRevision) throw new Error('Verified brand mapping revision differs from the imported seed.');
  const brands = resolveCrosswalkBrands(brandSnapshot);
  const verifiedBrandMapping = brandSnapshot ? { sha256: brandSnapshot.sha256, rows: brandSnapshot.mappings.length } : null;
  const localGroups = new Map<string, (DivebarObservation & { brandCode: string; brandKey: string; completeCode?: string })[]>();
  const remoteGroups = new Map<string, KaraokeNerdsObservation[]>();
  const codeCounts = new Map<string, number>();
  for (const row of divebar) {
    const brand = brands.local(row.brand);
    if (!brand) continue;
    const completeCode = fullProducerCatalogNumber(row.producerCode);
    const agreedCode = completeCode && parseProducerCatalogNumber(completeCode, brand.code);
    if (agreedCode) {
      // Alias spellings of the same verified brand share the collision group.
      const key = JSON.stringify([brand.key, agreedCode.slice(agreedCode.lastIndexOf('-') + 1)]);
      codeCounts.set(key, (codeCounts.get(key) ?? 0) + 1);
    }
    const key = reviewKey(brand.key, row.artist, row.title);
    if (key) addToGroup(localGroups, key, { ...row, brandCode: brand.code, brandKey: brand.key, completeCode });
  }
  for (const row of karaokeNerds) {
    const key = reviewKey(brands.remote(row.brand)?.key, row.artist, row.title);
    if (key && localGroups.has(key)) addToGroup(remoteGroups, key, row);
  }

  const candidates: Candidate[] = [];
  const counts: Counts = { divebar: divebar.length, karaokeNerds: karaokeNerds.length, eligibleDivebar: 0,
    unmatchedDivebar: 0, candidates: 0, ambiguous: 0 };
  for (const [key, local] of localGroups) {
    counts.eligibleDivebar += local.length;
    const remote = remoteGroups.get(key);
    if (!remote?.length) {
      counts.unmatchedDivebar += local.length;
      continue;
    }
    if (candidates.length + local.length * remote.length > MAX_PAIRS) throw new Error('Crosswalk candidate limit exceeded.');
    for (const row of local) {
      const agrees = row.completeCode && parseProducerCatalogNumber(row.completeCode, row.brandCode);
      const codeKey = agrees && JSON.stringify([row.brandKey, agrees.slice(agrees.lastIndexOf('-') + 1)]);
      const flags =
        (local.length > 1 ? CROSSWALK_FLAG.divebarEdition : 0) |
        (remote.length > 1 ? CROSSWALK_FLAG.karaokeNerdsEdition : 0) |
        (codeKey && (codeCounts.get(codeKey) ?? 0) > 1 ? CROSSWALK_FLAG.divebarCodeReused : 0) |
        (row.completeCode && !agrees ? CROSSWALK_FLAG.brandCodeConflict : 0) |
        (row.needsReview ? CROSSWALK_FLAG.sourceReview : 0);
      for (const other of remote) {
        candidates.push({ divebarId: row.entityId, karaokeNerdsId: other.entityId, flags });
        if (flags) counts.ambiguous++;
      }
    }
  }
  candidates.sort((a, b) => compareId(a.divebarId, b.divebarId) || compareId(a.karaokeNerdsId, b.karaokeNerdsId));
  counts.candidates = candidates.length;
  const hash = createHash('sha256').update(JSON.stringify([PLANNER_VERSION, inputs.divebarSha256, inputs.karaokeNerdsRevision, verifiedBrandMapping, counts]) + '\n');
  for (const { divebarId, karaokeNerdsId, flags } of candidates) hash.update(JSON.stringify([divebarId, karaokeNerdsId, flags]) + '\n');
  return { planSha256: hash.digest('hex'), counts, candidates, verifiedBrandMapping };
}

type StoredCounts = RowDataPacket & {
  divebar: number; karaokeNerds: number; eligibleDivebar: number; unmatchedDivebar: number; candidates: number; ambiguous: number;
  brandSha256: string | null; brandRows: number | null;
};

export async function createDivebarCrosswalk(pool: Pool, inputs: Inputs, reviewedPlan?: string,
  readVerifiedBrands?: () => Promise<VerifiedBrandSnapshot>): Promise<Result> {
  if (!SHA256.test(inputs.divebarSha256) || !REVISION.test(inputs.karaokeNerdsRevision) || reviewedPlan !== undefined && !SHA256.test(reviewedPlan))
    throw new Error('Invalid crosswalk input provenance.');
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    // The source importers share this lock. Do not plan against a partially updated source.
    const [markers] = await connection.query<Array<RowDataPacket & { version: number }>>('SELECT version FROM tpv_sm_version WHERE id=1 FOR UPDATE');
    if (markers.length !== 1 || markers[0]?.version !== 1) throw new Error('Expected the shared metadata schema marker.');
    if (reviewedPlan) {
      const [previous] = await connection.execute<StoredCounts[]>(`
        SELECT b.divebar_rows AS divebar, b.karaoke_nerds_rows AS karaokeNerds, b.eligible_divebar AS eligibleDivebar,
          b.unmatched_divebar AS unmatchedDivebar, b.candidate_count AS candidates, b.ambiguous_count AS ambiguous,
          LOWER(HEX(b.verified_brand_sha256)) AS brandSha256, b.verified_brand_rows AS brandRows
        FROM tpv_sm_divebar_crosswalk_batch b JOIN tpv_sm_seed_run r ON r.run_id=b.karaoke_nerds_run_id
        WHERE b.plan_sha256=UNHEX(?) AND b.divebar_sha256=UNHEX(?) AND r.source_key=? AND r.source_revision=?
          AND (b.verified_brand_sha256 IS NOT NULL)=?
      `, [reviewedPlan, inputs.divebarSha256, SOURCE, inputs.karaokeNerdsRevision, readVerifiedBrands ? 1 : 0]);
      if (previous.length) {
        await connection.rollback();
        const { divebar, karaokeNerds, eligibleDivebar, unmatchedDivebar, candidates, ambiguous, brandSha256, brandRows } = previous[0];
        return { status: 'already-saved', planSha256: reviewedPlan, counts: { divebar, karaokeNerds, eligibleDivebar, unmatchedDivebar, candidates, ambiguous },
          verifiedBrandMapping: brandSha256 && brandRows !== null ? { sha256: brandSha256, rows: brandRows } : null };
      }
    }
    const [batches] = await connection.query<(RowDataPacket & { sha256: string; input_count: number })[]>(`
      SELECT LOWER(HEX(content_sha256)) AS sha256, input_count FROM tpv_sm_divebar_batch
      WHERE imported_at=(SELECT MAX(imported_at) FROM tpv_sm_divebar_batch)
    `);
    const [runs] = await connection.execute<(RowDataPacket & { runId: string; revision: string; seeded_count: number })[]>(`
      SELECT CAST(run_id AS CHAR) AS runId, CAST(source_revision AS CHAR) AS revision, seeded_count
      FROM tpv_sm_seed_run WHERE source_key=? ORDER BY source_revision DESC LIMIT 1
    `, [SOURCE]);
    if (batches.length !== 1 || batches[0].sha256 !== inputs.divebarSha256 || runs[0]?.revision !== inputs.karaokeNerdsRevision)
      throw new Error('Pin both current imported source snapshots before crosswalk planning.');
    if (batches[0].input_count > 100_000 || runs[0].seeded_count > 500_000)
      throw new Error('Crosswalk source limit exceeded.');
    const [divebar] = await connection.execute<(RowDataPacket & Omit<DivebarObservation, 'needsReview'> & { needsReview: number })[]>(`
      SELECT CAST(o.entity_id AS CHAR) AS entityId, o.brand, o.artist, o.track_name AS title, o.dj_code AS producerCode,
        (o.review IS NOT NULL) AS needsReview
      FROM tpv_sm_divebar_observation o JOIN tpv_sm_entity e ON e.entity_id=o.entity_id
      WHERE o.last_seen_sha256=UNHEX(?) AND e.identity_namespace=? AND e.entity_kind='karaoke_version'
        AND REGEXP_LIKE(e.identity_value, '^[a-f0-9]{64}$', 'c')
    `, [inputs.divebarSha256, DIVEBAR_IDENTITY_NAMESPACE]);
    const [karaokeNerds] = await connection.execute<(RowDataPacket & KaraokeNerdsObservation)[]>(`
      SELECT CAST(k.entity_id AS CHAR) AS entityId, k.brand_code AS brand, k.artist_credit AS artist, k.title
      FROM tpv_sm_karaoke_nerds k JOIN tpv_sm_entity e ON e.entity_id=k.entity_id
      WHERE k.last_seen_run=? AND e.identity_namespace='youtube' AND e.entity_kind='karaoke_version'
        AND REGEXP_LIKE(e.identity_value, '^[A-Za-z0-9_-]{11}$', 'c')
    `, [runs[0].runId]);
    if (divebar.length !== batches[0].input_count || karaokeNerds.length !== runs[0].seeded_count)
      throw new Error('A source has changed. Plan against a fully retained snapshot.');
    const { planSha256, counts, candidates, verifiedBrandMapping } = planDivebarCrosswalk(inputs,
      divebar.map(row => ({ ...row, needsReview: row.needsReview === 1 })), karaokeNerds, await readVerifiedBrands?.());
    if (!reviewedPlan) {
      await connection.rollback();
      return { status: 'dry-run', planSha256, counts, verifiedBrandMapping };
    }
    if (reviewedPlan !== planSha256) throw new Error('The current plan differs from the reviewed plan. Run a new preview.');
    await connection.execute(`
      INSERT INTO tpv_sm_divebar_crosswalk_batch
        (plan_sha256,divebar_sha256,karaoke_nerds_run_id,planner_version,divebar_rows,karaoke_nerds_rows,
         eligible_divebar,unmatched_divebar,candidate_count,ambiguous_count,verified_brand_sha256,verified_brand_rows,created_at)
      VALUES (UNHEX(?),UNHEX(?),?,?,?,?,?,?,?,?,UNHEX(?),?,UTC_TIMESTAMP(3))
    `, [planSha256, inputs.divebarSha256, runs[0].runId, PLANNER_VERSION, counts.divebar, counts.karaokeNerds,
      counts.eligibleDivebar, counts.unmatchedDivebar, counts.candidates, counts.ambiguous,
      verifiedBrandMapping?.sha256 ?? null, verifiedBrandMapping?.rows ?? null]);
    for (let start = 0; start < candidates.length; start += WRITE_BATCH) {
      const batch = candidates.slice(start, start + WRITE_BATCH);
      await connection.execute(`
        INSERT INTO tpv_sm_divebar_crosswalk (plan_sha256,divebar_entity_id,karaoke_nerds_entity_id,state,ambiguity_flags)
        VALUES ${batch.map(() => '(UNHEX(?),?,?,?,?)').join(', ')}
      `, batch.flatMap(({ divebarId, karaokeNerdsId, flags }) => [planSha256, divebarId, karaokeNerdsId, flags ? 'ambiguous' : 'candidate', flags]));
    }
    const [written] = await connection.execute<Array<RowDataPacket & { matched: string | number; ambiguous: string | number | null }>>(
      "SELECT COUNT(*) AS matched, SUM(state='ambiguous') AS ambiguous FROM tpv_sm_divebar_crosswalk WHERE plan_sha256=UNHEX(?)", [planSha256]);
    if (Number(written[0]?.matched) !== counts.candidates || Number(written[0]?.ambiguous ?? 0) !== counts.ambiguous)
      throw new Error('Crosswalk reconciliation failed.');
    await connection.commit();
    return { status: 'saved', planSha256, counts, verifiedBrandMapping };
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally { connection.release(); }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  async function run() {
    const args = process.argv.slice(2);
    const verifiedMapping = args.at(-1) === '--verified-brand-mappings';
    if (verifiedMapping) args.pop();
    const [mode, divebarSha256, karaokeNerdsRevision, reviewedPlan, ...extra] = args;
    if ((mode !== '--dry-run' && mode !== '--apply') || !divebarSha256 || !karaokeNerdsRevision ||
        (mode === '--apply' ? !reviewedPlan : reviewedPlan !== undefined) || extra.length) throw new Error('Invalid operation.');
    const configFile = process.env.TPV_SONG_METADATA_CONFIG;
    const config = verifiedMapping ? readSeedConfiguration(configFile) : { target: readMetadataTargetConfiguration(configFile) };
    if (config.target.database !== 'tpv_song_metadata' && !/^tpv_sm_test_[A-Za-z0-9_]+$/.test(config.target.database ?? ''))
      throw new Error('Use a dedicated song metadata database.');
    const pool = createPool(config.target);
    const source = 'source' in config && config.source ? createPool(config.source) : undefined;
    try {
      const readBrands = source ? () => loadVerifiedBrandSnapshot(source, karaokeNerdsRevision) : undefined;
      console.log(JSON.stringify(await createDivebarCrosswalk(pool, { divebarSha256, karaokeNerdsRevision }, reviewedPlan, readBrands)));
    } finally { await Promise.all([pool.end(), source?.end()]); }
  }
  run().catch(error => {
    const code = error && typeof error.code === 'string' && /^ER_[A-Z0-9_]+$/.test(error.code) ? ` (${error.code})` : '';
    console.error(`Candidate crosswalk failed${code}. Check source provenance, the dedicated metadata schema and the reviewed plan hash.`);
    process.exitCode = 1;
  });
}
