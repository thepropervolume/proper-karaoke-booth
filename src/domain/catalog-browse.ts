/** These filters select the artist or creator field independently of title text. */
export type CatalogBrowseFilter = { artist: string } | { brand: string };

export function browseKey(value: string): string {
  return value.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().trim().replace(/\s+/gu, ' ');
}

export function parseCatalogBrowseFilter(value: unknown): CatalogBrowseFilter | undefined {
  if (!value || typeof value !== 'object' || Object.keys(value).length !== 1) return;
  const fields = value as Record<string, unknown>;
  if (typeof fields.artist === 'string' && fields.artist.trim() && fields.artist.length <= 200 && !/[\x00-\x1f\x7f]/u.test(fields.artist))
    return { artist: fields.artist.trim() };
  if (typeof fields.brand === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]{0,199}$/.test(fields.brand))
    return { brand: fields.brand };
}
