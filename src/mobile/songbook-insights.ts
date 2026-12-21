import type { SingerSongbook } from '../domain/singer-songbook';
import type { Song } from '../remote/client';

const folded = (text: string) => text.normalize('NFKC').trim().toLowerCase();
export function countNames(values: readonly string[]) {
  const counts = new Map<string, { name: string; count: number }>();
  for (const name of values) {
    if (!name.trim()) continue;
    const key = folded(name), previous = counts.get(key);
    counts.set(key, { name: previous?.name ?? name, count: (previous?.count ?? 0) + 1 });
  }
  return [...counts.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

export function songbookStats(history: SingerSongbook['history'], year: number) {
  const performances = history.filter(item => new Date(item.observedAt).getFullYear() === year);
  const unique = new Set(performances.map(item => folded(item.title) + '\u0001' + folded(item.artist)));
  return { performances: performances.length, uniqueSongs: unique.size,
    topArtist: countNames(performances.map(item => item.artist))[0],
    topSong: countNames(performances.map(item => item.title))[0] };
}

export function recommendRoomSongs(data: SingerSongbook, candidates: readonly Song[]): Song[] {
  const preferred = new Set(data.favoriteArtists.map(folded));
  const sung = new Set(data.history.map(item => folded(item.title) + '\u0001' + folded(item.artist)));
  const artists = new Map(countNames(data.history.map(item => item.artist)).map(item => [folded(item.name), item.count]));
  // User-entered favorites and confirmed karaoke performances only. Spotify imports stay private and are not analysed.
  return candidates.map(song => ({ song, score: (preferred.has(folded(song.artist)) ? 100 : 0) + (artists.get(folded(song.artist)) ?? 0),
      alreadySung: sung.has(folded(song.title) + '\u0001' + folded(song.artist)) }))
    .filter(item => item.score > 0 && !item.alreadySung).sort((a, b) => b.score - a.score || a.song.title.localeCompare(b.song.title))
    .map(item => item.song).filter((song, index, all) => all.findIndex(item => folded(item.title) === folded(song.title) && folded(item.artist) === folded(song.artist)) === index).slice(0, 6);
}

