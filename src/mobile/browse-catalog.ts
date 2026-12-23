import type { Song } from '../remote/client';
import type { SourceId } from '../domain/settings';
import { prepareGuestCatalogQuery, type GuestCatalogOrder } from '../domain/guest-catalog-search';
import { projectSongMetadata } from '../domain/guest-song-metadata';
import { karaokeBrand } from '../domain/karaoke-brand';
import { mobileJson, MobileHttpError } from './api';

export const BROWSE_SOURCES = ['karaokenerds'] as const;
export type BrowseSource = typeof BROWSE_SOURCES[number];
export const BROWSE_LABELS: Record<BrowseSource, string> = {
  karaokenerds: 'Karaoke Nerds',
};
export const SINGER_SOURCE_LABELS: Record<SourceId, string> = {
  ...BROWSE_LABELS, local: 'Host Library', dropbox: 'Dropbox', 'google-drive': 'Google Drive', ftp: 'FTP / SFTP', youtube: 'YouTube', sunfly: 'Sunfly', stingray: 'Stingray',
  karafun: 'KaraFun', partytyme: 'Party Tyme Karaoke', singa: 'Singa',
};
export const CATALOG_CURSOR = /^[A-Za-z0-9_-]{1,512}$/;
export type BrowseSong = Song & { source: BrowseSource; brand?: string };
export type BrowsePage = { items: BrowseSong[]; nextCursor: string | null; order?: GuestCatalogOrder };

export function chooseBrowseSources(values: readonly unknown[]): BrowseSource[] {
  return BROWSE_SOURCES.filter(value => values.includes(value));
}

export function parseBrowsePage(value: unknown, source: BrowseSource): BrowsePage {
  if (!value || typeof value !== 'object' || !('items' in value) || !Array.isArray(value.items) || value.items.length > 50) throw new Error('Invalid catalog response.');
  const nextCursor = 'nextCursor' in value ? value.nextCursor : null;
  if (nextCursor !== null && (typeof nextCursor !== 'string' || !CATALOG_CURSOR.test(nextCursor))) throw new Error('Invalid catalog response.');
  const items = value.items.map((item: unknown): BrowseSong => {
    if (!item || typeof item !== 'object' || !('id' in item) || !('title' in item) || !('artist' in item) ||
      typeof item.id !== 'string' || !item.id || item.id.length > 200 || typeof item.title !== 'string' || !item.title.trim() || item.title.length > 512 ||
      typeof item.artist !== 'string' || item.artist.length > 512 || /[\x00-\x1f\x7f]/.test(item.id + item.title + item.artist)) throw new Error('Invalid catalog song.');
    if (!/^youtube_[A-Za-z0-9_-]{11}$/.test(item.id)) throw new Error('Invalid catalog song.');
    const details = projectSongMetadata('metadata' in item ? item.metadata : undefined);
    const brand = projectSongMetadata({ brand: 'brand' in item ? item.brand : undefined })?.brand;
    const knownBrand = karaokeBrand(brand);
    const metadata = projectSongMetadata({ brand: knownBrand?.name ?? brand, djCode: knownBrand?.code, ...details });
    return { id: item.id, title: item.title, artist: item.artist, source, recordingId: `youtube:${item.id.slice(8)}`,
      ...(brand && { brand }), ...(metadata && { metadata }) };
  });
  const order = 'order' in value ? value.order : undefined;
  return { items, nextCursor, ...(order === 'recent' || order === 'title' ? { order } : {}) };
}

export async function browseCatalog(source: BrowseSource, query: string, cursor: string | null, signal: AbortSignal,
  browsing = false, previousOrder?: GuestCatalogOrder): Promise<BrowsePage> {
  const text = prepareGuestCatalogQuery(query);
  if (text.length < 2 && !browsing) return { items: [], nextCursor: null };
  const request = { query: text, ...(cursor && { cursor }) };
  const read = async (recent: boolean) => parseBrowsePage(await mobileJson('/v1/mobile/catalog',
    { ...request, ...(recent ? { order: 'recent' } : {}) }, { signal }), source);
  try {
    return await read(browsing || cursor === null || previousOrder !== undefined);
  } catch (error) {
    // Pre-browse relays still support nonempty catalog searches.
    if (!browsing && cursor === null && error instanceof MobileHttpError && error.status === 400 && error.code === 'INVALID_QUERY') return read(false);
    throw error;
  }
}
