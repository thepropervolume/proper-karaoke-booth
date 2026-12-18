/** A bounded literal search shared by every singer catalog authority. */
export function validCatalogQuery(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 200 && !/[\x00-\x1f\x7f\ufffd]/u.test(value);
}

/** Ignore stray periods from pasted searches, while keeping dotted names and decimals literal. */
export function normalizeGuestCatalogQuery(query: string): string {
  const trimmed = query.trim().replace(/^\.+(?=\p{L})/u, '');
  const withoutTerminalPeriods = trimmed.replace(/\.+$/u, '').trimEnd();
  return /(?:^|\s)(?:\p{L}\.)+\p{L}$/u.test(withoutTerminalPeriods) ? trimmed : withoutTerminalPeriods;
}

/** Normalize typed or pasted input before applying the guest wire length limit. */
export function prepareGuestCatalogQuery(query: string): string {
  const normalized = normalizeGuestCatalogQuery(query.replace(/\s+/gu, ' '));
  if (normalized.length <= 200) return normalized;
  // Keep Unicode characters intact when the wire limit falls within a surrogate pair.
  return normalizeGuestCatalogQuery(normalized.slice(0, 200).replace(/[\ud800-\udbff]$/u, ''));
}

export function matchesCatalogQuery(song: { artist: string; title: string }, query: string): boolean {
  return catalogQueryMatcher(query)(song);
}

export function catalogQueryMatcher(query: string): (song: { artist: string; title: string }) => boolean {
  const terms = normalizeGuestCatalogQuery(query).toLocaleLowerCase().split(/\s+/u).filter(Boolean);
  if (!terms.length) return () => true;
  return song => {
    const haystack = `${song.artist} ${song.title}`.toLocaleLowerCase();
    return terms.every(term => haystack.includes(term));
  };
}

export const GUEST_CATALOG_ORDER_HEADER = 'x-tpv-guest-catalog-order';
export const GUEST_CATALOG_SOURCE_FILTER_HEADER = 'x-tpv-guest-catalog-source-filter';
export type GuestCatalogOrder = 'recent' | 'title';
export const isGuestCatalogVersion = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);

type CatalogRecording = { id: string; title: string; artist: string };
const byName = new Intl.Collator('en', { sensitivity: 'base', numeric: true });

/** Dates are canonical YYYY-MM-DD library addition dates. Undated songs follow the dated ones. */
export function orderGuestCatalog<Song extends CatalogRecording>(songs: readonly Song[], addedDate?: (song: Song) => string | undefined) {
  const rows = songs.map(song => ({ song, date: addedDate?.(song) ?? '' }));
  const order: GuestCatalogOrder = rows.some(row => row.date) ? 'recent' : 'title';
  rows.sort((a, b) => b.date.localeCompare(a.date) || byName.compare(a.song.title, b.song.title) ||
    byName.compare(a.song.artist, b.song.artist) || a.song.id.localeCompare(b.song.id));
  return { order, songs: rows.map(row => row.song) };
}
