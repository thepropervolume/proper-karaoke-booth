import { createHash } from 'node:crypto';

export const enrichmentSources = ['musicbrainz', 'wikidata', 'acousticbrainz', 'listenbrainz'] as const;
export type EnrichmentSource = typeof enrichmentSources[number];
export type CatalogSong = { videoId: string; title: string; artist: string };
type Vocabulary = { id: string; label: string };
export type EnrichmentRecord = {
  id: string;
  title: string;
  artist: string;
  releaseYear?: number;
  genres?: Vocabulary[];
  styles?: Vocabulary[];
  moods?: { label: string; probability: number }[];
  bpm?: number;
  keys?: { tonic: string; mode: 'major' | 'minor' }[];
  listens?: number;
  listeners?: number;
};
export type Manifest = { version: 1; revision: string; source: EnrichmentSource; dataset: string; observedAt: string; records: EnrichmentRecord[] };
export const mbid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
export const qid = /^Q[1-9][0-9]{0,14}$/;
export const validRevision = /^[1-9][0-9]{0,18}$/;

function normalizeCredit(value: string): string {
  return value.normalize('NFC').replace(/[\u2018\u2019]/g, "'").replace(/[\u201C\u201D]/g, '"')
    .replace(/\s+/gu, ' ').trim().toLowerCase();
}

export function songCreditKey(song: Pick<CatalogSong, 'title' | 'artist'>): string {
  return JSON.stringify([normalizeCredit(song.title), normalizeCredit(song.artist)]);
}

function safeText(value: unknown, max: number): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= max && value.trim() === value && !/[\p{Cc}\p{Cs}]/u.test(value);
}

function onlyKeys(value: unknown, keys: readonly string[]): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).every(key => keys.includes(key));
}

function finite(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;
}

function validVocabulary(value: unknown): boolean {
  return Array.isArray(value) && value.length <= 40 && value.every(term => onlyKeys(term, ['id', 'label']) &&
    typeof term.id === 'string' && qid.test(term.id) && safeText(term.label, 160)) &&
    new Set(value.map(term => term.id)).size === value.length;
}

const sourceFields = {
  musicbrainz: ['releaseYear'],
  wikidata: ['releaseYear', 'genres', 'styles', 'bpm', 'keys'],
  acousticbrainz: ['moods', 'bpm', 'keys'],
  listenbrainz: ['listens', 'listeners'],
} as const;

function validRecord(value: unknown, source: EnrichmentSource): value is EnrichmentRecord {
  if (!onlyKeys(value, ['id', 'artist', 'title', ...sourceFields[source]]) ||
      typeof value.id !== 'string' || !(source === 'wikidata' ? qid : mbid).test(value.id) ||
      !safeText(value.title, 500) || !safeText(value.artist, 500)) return false;
  if (value.releaseYear !== undefined && !(finite(value.releaseYear, 1000, 2100) && Number.isInteger(value.releaseYear))) return false;
  if (value.bpm !== undefined && !finite(value.bpm, 1, 500)) return false;
  if (value.keys !== undefined && (!Array.isArray(value.keys) || value.keys.length > 12 ||
    !value.keys.every(key => onlyKeys(key, ['tonic', 'mode']) && typeof key.tonic === 'string' &&
      /^[A-G][#b]?$/.test(key.tonic) && (key.mode === 'major' || key.mode === 'minor')))) return false;
  if (value.genres !== undefined && !validVocabulary(value.genres) || value.styles !== undefined && !validVocabulary(value.styles)) return false;
  if (value.moods !== undefined && (!Array.isArray(value.moods) || value.moods.length > 16 ||
    !value.moods.every(mood => onlyKeys(mood, ['label', 'probability']) && safeText(mood.label, 80) &&
      finite(mood.probability, 0, 1)) || new Set(value.moods.map(mood => mood.label)).size !== value.moods.length)) return false;
  if (source === 'listenbrainz') return finite(value.listens, 0, Number.MAX_SAFE_INTEGER) && Number.isInteger(value.listens) &&
    finite(value.listeners, 0, value.listens) && Number.isInteger(value.listeners);
  return true;
}

export function parseManifest(data: Buffer): { manifest: Manifest; sha256: string } {
  if (data.length < 1 || data.length > 128 * 1024 * 1024) throw new Error('Enrichment manifest exceeds the supported size.');
  const value: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(data));
  if (!onlyKeys(value, ['version', 'revision', 'source', 'dataset', 'observedAt', 'records']) || value.version !== 1 ||
      typeof value.revision !== 'string' || !validRevision.test(value.revision) ||
      typeof value.source !== 'string' || !(enrichmentSources as readonly string[]).includes(value.source) ||
      !safeText(value.dataset, 100) || !/^[a-zA-Z0-9._-]+$/.test(value.dataset) ||
      typeof value.observedAt !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(value.observedAt) ||
      !Number.isFinite(Date.parse(value.observedAt)) || new Date(value.observedAt).toISOString() !== value.observedAt ||
      !Array.isArray(value.records) || !value.records.length || value.records.length > 250000)
    throw new Error('Invalid enrichment manifest header.');
  const source = value.source as EnrichmentSource;
  const ids = new Set<string>();
  for (const record of value.records) {
    if (!validRecord(record, source) || ids.has(record.id)) throw new Error('Invalid or duplicate enrichment recording.');
    ids.add(record.id);
  }
  return { manifest: value as Manifest, sha256: createHash('sha256').update(data).digest('hex') };
}

export function pairEnrichment(catalog: readonly CatalogSong[], records: readonly EnrichmentRecord[]) {
  const candidates = new Map<string, EnrichmentRecord[]>();
  for (const row of records) {
    const key = songCreditKey(row);
    const existing = candidates.get(key);
    if (existing) existing.push(row);
    else candidates.set(key, [row]);
  }
  const pairs: { videoId: string; record: EnrichmentRecord }[] = [];
  let ambiguous = 0;
  for (const song of catalog) {
    const matches = candidates.get(songCreditKey(song));
    if (matches?.length === 1) pairs.push({ videoId: song.videoId, record: matches[0] });
    else if (matches?.length) ambiguous++;
  }
  return { pairs, ambiguous, unmatched: catalog.length - pairs.length - ambiguous };
}
