import { createHash } from 'node:crypto';
import type { Pool, RowDataPacket } from 'mysql2/promise';
import { karaokeBrand } from '../../src/domain/karaoke-brand';
import { normalizeBlacklistIdentity as normalizeLabel } from '../../src/domain/song-blacklist';

const MAX_SOURCE_BRANDS = 2_000;
const REVISION = /^(?:0|[1-9][0-9]{0,19})$/;
type Mapping = { displayName: string; upstreamBrand: string };
export type VerifiedBrandSnapshot = { revision: string; sha256: string; mappings: readonly Mapping[] };
type Brand = { key: string; code: string };

function validText(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 200 && !!normalizeLabel(value) && !/[\u0000-\u001f\u007f]/u.test(value);
}

function registryBrand(value: string): Brand | undefined {
  const known = karaokeBrand(value);
  return known && { key: 'registry:' + known.code, code: known.code };
}

export function makeVerifiedBrandSnapshot(revision: string, mappings: readonly Mapping[]): VerifiedBrandSnapshot {
  if (!REVISION.test(revision) || mappings.length > MAX_SOURCE_BRANDS ||
      mappings.some(row => !validText(row?.displayName) || !validText(row?.upstreamBrand)))
    throw new Error('Invalid verified brand evidence.');
  const observations = mappings.map(row => JSON.stringify([row.upstreamBrand, row.displayName])).sort();
  const hash = createHash('sha256').update(JSON.stringify(['karaoke-nerds-brand-names-v1', revision]) + '\n');
  for (const observation of observations) hash.update(observation + '\n');
  return { revision, sha256: hash.digest('hex'), mappings };
}

export function resolveCrosswalkBrands(snapshot?: VerifiedBrandSnapshot) {
  const verifiedCodes = new Map<string, Brand>();
  const verifiedNames = new Map<string, { source: string; brand: Brand } | null>();
  for (const { displayName, upstreamBrand } of snapshot?.mappings ?? []) {
    const brand = registryBrand(upstreamBrand) ?? { key: 'verified:' + upstreamBrand, code: upstreamBrand };
    verifiedCodes.set(upstreamBrand, brand);
    for (const label of [displayName, displayName + ' - ' + upstreamBrand]) {
      const display = normalizeLabel(label);
      const existing = verifiedNames.get(display), registry = registryBrand(label);
      if (existing === null || existing && existing.source !== upstreamBrand || registry && registry.key !== brand.key) {
        verifiedNames.set(display, null);
      } else {
        verifiedNames.set(display, { source: upstreamBrand, brand });
      }
    }
  }

  return {
    local: (value: string) => {
      const display = normalizeLabel(value);
      return verifiedNames.has(display) ? verifiedNames.get(display)?.brand : registryBrand(value);
    },
    remote: (value: string) => registryBrand(value) ?? verifiedCodes.get(value),
  };
}

/** Bind operator-verified display labels to the exact source revision used by the metadata seed. */
export async function loadVerifiedBrandSnapshot(source: Pool, revision: string): Promise<VerifiedBrandSnapshot> {
  if (!REVISION.test(revision)) throw new Error('Invalid verified brand source revision.');
  const connection = await source.getConnection();
  try {
    await connection.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');
    await connection.query('START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY');
    const [sourceState] = await connection.query<(RowDataPacket & { revision: string })[]>(
      'SELECT CAST(revision AS CHAR) AS revision FROM tpv_kn_state WHERE id=1 AND snapshot IS NOT NULL');
    if (sourceState.length !== 1 || sourceState[0].revision !== revision) throw new Error('Verified brand mapping revision differs from the imported seed.');
    const [rows] = await connection.query<(RowDataPacket & Mapping)[]>(`
      SELECT display_name AS displayName, upstream_brand AS upstreamBrand
      FROM tpv_kn_brands ORDER BY upstream_brand, display_name LIMIT ${MAX_SOURCE_BRANDS + 1}
    `);
    return makeVerifiedBrandSnapshot(revision, rows);
  } finally {
    try { await connection.rollback(); }
    finally { connection.release(); }
  }
}
