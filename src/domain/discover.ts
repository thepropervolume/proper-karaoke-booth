import { isCatalogRequestTrack, type CatalogRequestTrack } from './catalog-request';

export type DiscoverRecording = CatalogRequestTrack & {
  catalogNumber?: string;
  durationSeconds?: number;
  arrangementBpm?: number;
  arrangementKeys?: string[];
};
export type DiscoverSong = {
  id: string;
  title: string;
  artist: string;
  recordings: DiscoverRecording[];
  genres: string[];
  styles: string[];
  moods: string[];
  releaseYear?: number;
  originalBpm?: number;
  originalKeys?: string[];
  popularity?: { listens: number; listeners: number; observedAt: string };
};
export type DiscoverSnapshot = { version: 1; catalogRevision: string; songs: DiscoverSong[] };
export type DiscoverResult = { status: 'ready'; snapshot: DiscoverSnapshot } | { status: 'disabled' | 'unavailable' };
export type DiscoverFilters = { genres: readonly string[]; styles: readonly string[]; moods: readonly string[]; unclassified: boolean };
export const DISCOVER_MAX_BYTES = 12 * 1024 * 1024;
const fields = ['genres', 'styles', 'moods'] as const;
const text = (value: unknown, max = 500): value is string => typeof value === 'string' && !!value.trim() &&
  value.length <= max && !/[\p{Cc}\p{Cs}\ufffd]/u.test(value);
const list = (value: unknown, limit: number, maxLength: number): value is string[] =>
  Array.isArray(value) && value.length <= limit && value.every(item => text(item, maxLength)) && new Set(value).size === value.length;
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
function int(value: unknown, minimum: number, maximum = Number.MAX_SAFE_INTEGER): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= minimum && value <= maximum;
}
const bpm = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 1 && value <= 500;

export function discoverRequestTrack(recording: DiscoverRecording): CatalogRequestTrack {
  const { catalogNumber, durationSeconds, arrangementBpm, arrangementKeys, ...track } = recording;
  return track;
}

function parseRecording(value: unknown): DiscoverRecording | null {
  if (!object(value)) return null;
  const { catalogNumber, durationSeconds, arrangementBpm, arrangementKeys, ...track } = value;
  if (!isCatalogRequestTrack(track) || catalogNumber !== undefined && !text(catalogNumber, 96) ||
      durationSeconds !== undefined && !int(durationSeconds, 1, 21600) ||
      arrangementBpm !== undefined && !bpm(arrangementBpm) ||
      arrangementKeys !== undefined && !list(arrangementKeys, 12, 20)) return null;
  return { ...track, catalogNumber, durationSeconds, arrangementBpm, arrangementKeys };
}

function parseSong(value: unknown): DiscoverSong | null {
  if (!object(value) || !text(value.id, 120) || !text(value.title) || !text(value.artist) ||
      !list(value.genres, 40, 160) || !list(value.styles, 40, 160) || !list(value.moods, 40, 160) ||
      !Array.isArray(value.recordings) || !value.recordings.length || value.recordings.length > 100 ||
      value.releaseYear !== undefined && !int(value.releaseYear, 1000, 2100) ||
      value.originalBpm !== undefined && !bpm(value.originalBpm) ||
      value.originalKeys !== undefined && !list(value.originalKeys, 12, 20)) return null;
  const recordings: DiscoverRecording[] = [];
  const videoIds = new Set<string>();
  for (const row of value.recordings) {
    const recording = parseRecording(row);
    if (!recording || videoIds.has(recording.youtubeId)) return null;
    videoIds.add(recording.youtubeId);
    recordings.push(recording);
  }
  const { id, title, artist, genres, styles, moods, releaseYear, originalBpm, originalKeys } = value;
  const song: DiscoverSong = { id, title, artist, recordings, genres, styles, moods, releaseYear, originalBpm, originalKeys };
  if (value.popularity !== undefined) {
    const data = value.popularity;
    if (!object(data) || !int(data.listens, 0) || !int(data.listeners, 0, data.listens) ||
        typeof data.observedAt !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d\d:\d\d:\d\d\.\d{3}Z$/.test(data.observedAt) ||
        !Number.isFinite(Date.parse(data.observedAt))) return null;
    song.popularity = { listens: data.listens, listeners: data.listeners, observedAt: data.observedAt };
  }
  return song;
}

export function parseDiscoverSnapshot(input: unknown): DiscoverSnapshot | null {
  if (!object(input) || input.version !== 1 || typeof input.catalogRevision !== 'string' ||
      !/^[1-9]\d{0,18}$/.test(input.catalogRevision) || !Array.isArray(input.songs) || input.songs.length > 50000) return null;
  const songs: DiscoverSong[] = [];
  const ids = new Set<string>();
  const videos = new Set<string>();
  for (const entry of input.songs) {
    const song = parseSong(entry);
    if (!song || ids.has(song.id) || song.recordings.some(track => videos.has(track.youtubeId))) return null;
    ids.add(song.id);
    for (const track of song.recordings) videos.add(track.youtubeId);
    songs.push(song);
  }
  return { version: 1, catalogRevision: input.catalogRevision, songs };
}

export function filterDiscover(songs: readonly DiscoverSong[], filters: DiscoverFilters) {
  return songs.filter(song => filters.unclassified ? fields.every(field => !song[field].length) :
    fields.every(field => !filters[field].length || filters[field].some(term => song[field].includes(term))));
}
