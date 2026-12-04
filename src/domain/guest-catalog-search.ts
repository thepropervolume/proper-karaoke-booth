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

export function matchesCatalogQuery(song: { artist: string; title: string }, query: string): boolean {
  const terms = normalizeGuestCatalogQuery(query).toLocaleLowerCase().split(/\s+/u).filter(Boolean);
  const haystack = `${song.artist} ${song.title}`.toLocaleLowerCase();
  return terms.every(term => haystack.includes(term));
}
