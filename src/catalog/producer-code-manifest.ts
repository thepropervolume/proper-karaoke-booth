import type { CommunityCatalog } from './karaokenerds';
import { youtubeVideoId } from './karaokenerds-brand-map';
import { fullProducerCatalogNumber, parseProducerCatalogNumber } from './producer-track-code';

type CodeSource = 'host-confirmed' | 'creator-catalog';
type ReviewedCode = {
  youtubeId: string; feedId: number; upstreamBrand: string; brandSlug: string;
  catalogNumber: string; source: CodeSource; evidenceSha256: string;
};
type Manifest = { version: 1; revision: string; rows: ReviewedCode[] };
type SavedCode = { youtubeId: string; brandSlug: string; producerTrackCode: string | null; codeSource: string | null };
type Basis = {
  revision: string; catalog: CommunityCatalog;
  brandMappings: readonly { slug: string; upstreamBrand: string }[];
  videoMetadata: readonly SavedCode[];
};
type ProducerCodeWrite = { youtubeId: string; brandSlug: string; catalogNumber: string; source: CodeSource; createMapping: boolean };
export type ProducerCodeBatchResult = {
  status: 'dry-run' | 'applied' | 'already-applied';
  revision: string; rows: number; added: number; unchanged: number; newVideoMappings: number;
};

const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
const REVISION = /^(?:0|[1-9][0-9]{0,19})$/;
const SHA_256 = /^[a-f0-9]{64}$/;
const UNSAFE_TEXT = /[<>\x00-\x1f\x7f\ufffd]/u;
const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const text = (value: unknown): value is string => typeof value === 'string' && value.length > 0 &&
  value.length <= 200 && value === value.trim() && !UNSAFE_TEXT.test(value);
const validSlug = (value: unknown): value is string => text(value) && /^[A-Za-z0-9][A-Za-z0-9_-]{0,199}$/.test(value);

export function parseProducerCodeManifest(value: unknown): Manifest {
  const invalid = () => new Error('Invalid reviewed producer code manifest.');
  if (!record(value) || Object.keys(value).sort().join(',') !== 'revision,rows,version' || value.version !== 1 ||
      typeof value.revision !== 'string' || !REVISION.test(value.revision) || BigInt(value.revision) > 18_446_744_073_709_551_615n ||
      !Array.isArray(value.rows) || !value.rows.length || value.rows.length > 250) throw invalid();
  const videos = new Set<string>(), codes = new Set<string>();
  const rows = value.rows.map((row: unknown): ReviewedCode => {
    if (!record(row) || Object.keys(row).sort().join(',') !== 'brandSlug,catalogNumber,evidenceSha256,feedId,source,upstreamBrand,youtubeId' ||
        typeof row.youtubeId !== 'string' || !VIDEO_ID.test(row.youtubeId) || typeof row.feedId !== 'number' || !Number.isSafeInteger(row.feedId) || row.feedId < 0 ||
        !text(row.upstreamBrand) || !validSlug(row.brandSlug) ||
        typeof row.catalogNumber !== 'string' || parseProducerCatalogNumber(row.catalogNumber, row.upstreamBrand) !== row.catalogNumber ||
        (row.source !== 'host-confirmed' && row.source !== 'creator-catalog') ||
        typeof row.evidenceSha256 !== 'string' || !SHA_256.test(row.evidenceSha256) ||
        videos.has(row.youtubeId) || codes.has(row.catalogNumber)) throw invalid();
    videos.add(row.youtubeId); codes.add(row.catalogNumber);
    return { youtubeId: row.youtubeId, feedId: row.feedId, upstreamBrand: row.upstreamBrand, brandSlug: row.brandSlug,
      catalogNumber: row.catalogNumber, source: row.source, evidenceSha256: row.evidenceSha256 };
  });
  return { version: 1, revision: value.revision, rows };
}

/** Plan against one coherent server snapshot. Never include evidence references in writes or output. */
export function planProducerCodes(manifest: Manifest, basis: Basis): {
  summary: ProducerCodeBatchResult; writes: ProducerCodeWrite[];
} {
  const conflict = () => new Error('Reviewed producer code conflicts with the existing catalog.');
  const wanted = new Set(manifest.rows.map(row => row.youtubeId));
  const feed = new Map<string, CommunityCatalog['Items'][number] | null>();
  for (const item of basis.catalog.Items) {
    const id = youtubeVideoId(item.Watch);
    if (id && wanted.has(id)) feed.set(id, feed.has(id) ? null : item);
  }
  const brands = new Map(basis.brandMappings.map(brand => [brand.slug, brand.upstreamBrand]));
  const metadata = new Map<string, SavedCode>();
  const codeOwners = new Map<string, string | null>();
  const requestedCodes = new Set(manifest.rows.map(row => row.catalogNumber));
  for (const item of basis.videoMetadata) {
    if (wanted.has(item.youtubeId)) metadata.set(item.youtubeId, item);
    const number = fullProducerCatalogNumber(item.producerTrackCode);
    if (number && requestedCodes.has(number)) codeOwners.set(number, codeOwners.has(number) ? null : item.youtubeId);
  }
  const writes: ProducerCodeWrite[] = [];
  let newVideoMappings = 0;
  for (const row of manifest.rows) {
    const item = feed.get(row.youtubeId), previous = metadata.get(row.youtubeId);
    const owner = codeOwners.get(row.catalogNumber);
    if (!item || item.Id !== row.feedId || item.Brand !== row.upstreamBrand ||
        brands.get(row.brandSlug) !== row.upstreamBrand || owner !== undefined && owner !== row.youtubeId ||
        previous && previous.brandSlug !== row.brandSlug) throw conflict();
    if (previous?.producerTrackCode != null || previous?.codeSource != null) {
      if (previous.producerTrackCode !== row.catalogNumber || previous.codeSource !== row.source) throw conflict();
      continue;
    }
    const createMapping = !previous;
    if (createMapping) newVideoMappings++;
    writes.push({ youtubeId: row.youtubeId, brandSlug: row.brandSlug, catalogNumber: row.catalogNumber,
      source: row.source, createMapping });
  }
  if (writes.length && manifest.revision !== basis.revision) throw new Error('Catalog changed; review a new producer code manifest.');
  return { summary: { status: writes.length ? 'dry-run' : 'already-applied', revision: basis.revision,
    rows: manifest.rows.length, added: writes.length, unchanged: manifest.rows.length - writes.length, newVideoMappings }, writes };
}
