export type SingaRecording = {
  id: string;
  songId: number;
  variantId: number;
  title: string;
  artist: string;
  year: number | null;
  genres: string[];
  catalogCode: string | null;
  durationSeconds: number | null;
  isDuet: boolean | null;
  isExplicit: boolean | null;
  markets: string[];
};

const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);
const positiveInteger = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
const text = (value: unknown, limit: number): string | null =>
  typeof value === 'string' && value.length <= limit && !/[\x00-\x1f\x7f]/u.test(value) ? value.trim() || null : null;
const flag = (value: unknown): boolean | null => typeof value === 'boolean' ? value : null;

function names(value: unknown): string[] {
  if (!Array.isArray(value) || value.length > 50) return [];
  return [...new Set(value.flatMap(item => {
    const name = record(item) && text(item.name, 200);
    return name ? [name] : [];
  }))];
}

/** Project recording metadata from a saved Singa search page for integration tests.
 * Full-song locators, lyrics, session data and user-specific fields stay out of the DTO. */
export function parseSingaSearchPage(value: unknown): SingaRecording[] {
  if (!record(value) || !record(value.songs) || !Array.isArray(value.songs.items) || value.songs.items.length > 100)
    throw new Error('Expected a Singa search response containing up to 100 songs.');

  const recordings = new Map<string, SingaRecording>();
  for (const song of value.songs.items) {
    if (!record(song) || !positiveInteger(song.id) || !Array.isArray(song.variants) || song.variants.length > 100) continue;
    const title = text(song.name, 300);
    const artist = names(song.artists).join(', ');
    if (!title || !artist) continue;
    const year = positiveInteger(song.year) && song.year >= 1800 && song.year <= 2200 ? song.year : null;
    const genres = names(song.genres);
    for (const variant of song.variants) {
      if (!record(variant) || !positiveInteger(variant.id)) continue;
      const id = `singa:${song.id}:${variant.id}`;
      if (recordings.has(id)) continue;
      const durationSeconds = positiveInteger(variant.duration) && variant.duration <= 86400 ? variant.duration : null;
      const markets = Array.isArray(variant.available_markets) && variant.available_markets.length <= 256
        ? [...new Set(variant.available_markets.filter((code): code is string => typeof code === 'string' && /^[A-Z]{2}$/.test(code)))] : [];
      recordings.set(id, { id, songId: song.id, variantId: variant.id, title, artist, year, genres, markets,
        catalogCode: text(variant.catalog_code, 64), durationSeconds, isDuet: flag(variant.is_duet), isExplicit: flag(variant.is_explicit) });
    }
  }
  return [...recordings.values()];
}
