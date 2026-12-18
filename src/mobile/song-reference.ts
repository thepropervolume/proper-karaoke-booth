import type { Song } from '../remote/client';
import type { SingerPlaylistRecording } from './singer-profile';

/** Saved and stage references are descriptive until the joined host grants a catalog result. */
export function exactReferenceSong(reference: SingerPlaylistRecording, songs: readonly Song[], roomId: string): Song | undefined {
  if (reference.recordingKey) {
    const exact = songs.filter(song => song.recordingId === reference.recordingKey);
    return exact.find(song => song.source === reference.source) ?? exact[0];
  }
  if (reference.id && reference.roomId === roomId) return songs.find(song => song.id === reference.id);
  return undefined;
}

const normalized = (text: string) => text.normalize('NFKC').trim().replace(/\s+/gu, ' ').toLocaleLowerCase();

/** Explicit choices are limited to matching song titles, including alternate arrangements. */
export function referenceSongChoices(reference: SingerPlaylistRecording, songs: readonly Song[]): Song[] {
  const title = normalized(reference.title), artist = normalized(reference.artist);
  return songs.filter(song => normalized(song.title) === title && (!artist || normalized(song.artist) === artist));
}
