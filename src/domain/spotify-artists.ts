export type SpotifyArtist = Readonly<{ id: string; name: string }>;

export const SPOTIFY_ARTIST_LIMIT = 20;
export const SPOTIFY_CLIENT_ID = /^[a-f0-9]{32}$/i;
export const SPOTIFY_CALLBACK_PATH = '/v1/mobile/spotify/callback';
export const SPOTIFY_NATIVE_CALLBACK_PATH = '/native/spotify/callback';
export const SPOTIFY_NATIVE_CLIENT_ID = '44e607a0e50c43ee88c0a0d53117ecc9';
export const SPOTIFY_SCOPE = 'user-top-read';
export const SPOTIFY_FLOW_ID = /^[A-Za-z0-9_-]{43}$/;
export const SPOTIFY_ACCESS_TOKEN = /^[!-~]{1,4096}$/;
export const SPOTIFY_IMPORT_LIFETIME_MS = 10 * 60_000;
export const SPOTIFY_LIST_LIFETIME_MS = 96 * 60 * 60_000;

export type SpotifySavedList = { artists: SpotifyArtist[]; expiresAt: number };

export function parseSpotifySavedList(value: unknown): SpotifySavedList | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const { artists, expiresAt } = value as Record<string, unknown>;
  const parsed = parseSpotifyArtists(artists);
  if (!parsed || !Number.isSafeInteger(expiresAt) || (expiresAt as number) <= 0) return null;
  return { artists: parsed, expiresAt: expiresAt as number };
}

export function parseSpotifyArtists(value: unknown): SpotifyArtist[] | null {
  if (!Array.isArray(value) || value.length > SPOTIFY_ARTIST_LIMIT) return null;
  const artists: SpotifyArtist[] = [], seen = new Set<string>();
  for (const item of value) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return null;
    const { id, name } = item as Record<string, unknown>;
    if (typeof id !== 'string' || !/^[A-Za-z0-9]{22}$/.test(id) || seen.has(id) ||
        typeof name !== 'string' || !name.trim() || [...name].length > 200 || /[\x00-\x1f\x7f]/.test(name)) return null;
    artists.push({ id, name });
    seen.add(id);
  }
  return artists;
}
