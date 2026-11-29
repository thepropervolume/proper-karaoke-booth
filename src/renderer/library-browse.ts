import { browseKey, parseCatalogBrowseFilter, type CatalogBrowseFilter } from '../domain/catalog-browse';
import type { LibraryResultMetadata } from '../domain/library-result-fields';
import { brandForLibraryResult, djCodeForLibraryResult } from './library-song-code';
import type { SongResult } from './unified-song-results';

export type LibraryBrowse = { kind: 'artist'; label: string } |
  { kind: 'brand'; label: string; brand?: string; selectedId: string };

export function brandBrowse(row: SongResult, metadata?: LibraryResultMetadata): Extract<LibraryBrowse, { kind: 'brand' }> | null {
  const code = djCodeForLibraryResult(row, metadata);
  const slug = row.resultProvider === 'karaokenerds' && row.source?.provider === 'youtube' ? row.source.brandSlug : undefined;
  const label = brandForLibraryResult(row, metadata) || code || slug;
  return label ? { kind: 'brand', label, brand: code || slug, selectedId: row.id } : null;
}

export function catalogBrowseFilter(browse: LibraryBrowse | null): CatalogBrowseFilter | undefined {
  if (!browse) return;
  return parseCatalogBrowseFilter(browse.kind === 'artist' ? { artist: browse.label } : { brand: browse.brand });
}

export function matchesLibraryBrowse(browse: LibraryBrowse, row: SongResult, metadata?: LibraryResultMetadata): boolean {
  if (browse.kind === 'artist') return browseKey(row.artist) === browseKey(browse.label);
  const brand = brandBrowse(row, metadata);
  return row.id === browse.selectedId ||
    !!brand && (browseKey(brand.label) === browseKey(browse.label) ||
      !!brand.brand && !!browse.brand && browseKey(brand.brand) === browseKey(browse.brand));
}
