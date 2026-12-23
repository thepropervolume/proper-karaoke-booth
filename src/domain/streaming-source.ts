import { isDropboxId } from './dropbox-cloud';
import { isManagedLibrarySource, MANAGED_LIBRARY_LABELS, type ManagedLibrarySource } from './managed-library';

export type YouTubeSource = { provider: 'youtube'; videoId: string; brandSlug?: string };
export type KaraFunSource = { provider: 'karafun'; catalog: 'catalog' | 'community'; songId: string };
export type PartyTymeSource = { provider: 'partytyme'; catalog: 'consumer'; videoId: string };
export type SingaSource = { provider: 'singa'; songUrl: string };
export type DropboxSource = { provider: 'dropbox'; fileId: string; folderId: string; accountScope: string };
export type StreamingSource = YouTubeSource | KaraFunSource | PartyTymeSource | SingaSource | DropboxSource | ManagedLibrarySource;

/**
 * The host supplies an ordinary Singa song share link. Retain the exact public
 * song-page path and discard tracking parameters and fragments. The raw path
 * is checked before URL parsing can normalize dot segments or backslashes.
 */
export function normalizeSingaSongUrl(input: unknown): string | null {
  if (typeof input !== 'string' || input.length > 2048) return null;
  const text = input.trim();
  if (/[\s\x00-\x1f\x7f\\]/u.test(text)) return null;
  const match = /^https:\/\/singa\.com(\/(?:[a-z]{2}(?:-[A-Za-z]{2})?\/)?artists\/([^/?#]+)\/([^/?#]+)\/([A-Za-z0-9_-]{1,64})\/?)(?:[?#].*)?$/u.exec(text);
  if (!match) return null;
  try {
    for (const segment of [match[2], match[3]]) {
      const decoded = decodeURIComponent(segment);
      if (decoded === '.' || decoded === '..' || !/^[\p{L}\p{M}\p{N}_.~'&-]{1,200}$/u.test(decoded)) return null;
    }
    const url = new URL(text);
    return 'https://singa.com' + url.pathname.replace(/\/?$/, '/');
  } catch { return null; }
}

/** Only canonical, token-free host links may enter a saved show. */
export function isSingaSource(value: unknown): value is SingaSource {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const source = value as Record<string, unknown>;
  return source.provider === 'singa' && Object.hasOwn(source, 'provider') && Object.hasOwn(source, 'songUrl') &&
    Object.keys(source).length === 2 && typeof source.songUrl === 'string' && normalizeSingaSongUrl(source.songUrl) === source.songUrl;
}

export function validStreamingSource(value: unknown): value is StreamingSource {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const source = value as Record<string, unknown>;
  if (isManagedLibrarySource(source)) return true;
  if (source.provider === 'singa') return isSingaSource(source);
  if (source.provider === 'dropbox') return Object.keys(source).every(key => ['provider', 'fileId', 'folderId', 'accountScope'].includes(key)) &&
    isDropboxId(source.fileId) && isDropboxId(source.folderId) && typeof source.accountScope === 'string' && /^[a-f0-9]{64}$/.test(source.accountScope);
  if (source.provider === 'partytyme') return Object.keys(source).every(key => ['provider', 'catalog', 'videoId'].includes(key)) &&
    source.catalog === 'consumer' && typeof source.videoId === 'string' && /^[1-9]\d{0,11}$/.test(source.videoId);
  if (source.provider === 'karafun') return Object.keys(source).every(key => ['provider', 'catalog', 'songId'].includes(key)) &&
    (source.catalog === 'catalog' || source.catalog === 'community') && typeof source.songId === 'string' && /^[1-9]\d{0,11}$/.test(source.songId);
  return Object.keys(source).every(key => ['provider', 'videoId', 'brandSlug'].includes(key)) && source.provider === 'youtube' &&
    typeof source.videoId === 'string' && /^[A-Za-z0-9_-]{11}$/.test(source.videoId) &&
    (source.brandSlug === undefined || (typeof source.brandSlug === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]{0,199}$/.test(source.brandSlug)));
}

export function streamingSourceLabel(source?: StreamingSource): string {
  if (isManagedLibrarySource(source)) return MANAGED_LIBRARY_LABELS[source.provider];
  if (source?.provider === 'dropbox') return 'Dropbox';
  if (source?.provider === 'singa') return 'Singa';
  return source?.provider === 'karafun' ? 'KaraFun' : source?.provider === 'partytyme' ? 'Party Tyme' : source?.provider === 'youtube' ? 'YouTube' : 'Local';
}

/** Accept only an exact video identity or normal HTTPS YouTube watch/short links. */
export function youtubeIdentity(input: unknown): string | null {
  if (typeof input !== 'string' || input.length > 2048) return null;
  const text = input.trim();
  if (/^[A-Za-z0-9_-]{11}$/.test(text)) return text;
  try {
    const url = new URL(text);
    if (url.protocol !== 'https:' || url.username || url.password || url.port) return null;
    let id: string | null = null;
    if (url.hostname === 'youtu.be') id = url.pathname.slice(1);
    else if (['youtube.com', 'www.youtube.com', 'm.youtube.com'].includes(url.hostname)) {
      if (url.pathname === '/watch') id = url.searchParams.getAll('v').length === 1 ? url.searchParams.get('v') : null;
      else if (/^\/(shorts|embed)\//.test(url.pathname)) id = url.pathname.split('/')[2] ?? null;
    }
    return id && /^[A-Za-z0-9_-]{11}$/.test(id) ? id : null;
  } catch { return null; }
}
