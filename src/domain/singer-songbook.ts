import { isGuestRecordingId, isGuestSource } from './guest-sources';
import { parseSingerProfileDetails } from './singer-profile-details';
import { canonicalAccountUsername } from './account-username';
import type { SourceId } from './settings';
import { isRecordingKey, type RecordingKey } from './song-rating';
import { isTrackAdjustmentValue } from '../shared/track-adjustments';
import { validateSessionSlug } from '../remote/internet-session-control';

export const MAX_SONGBOOK_BODY_BYTES = 1024 * 1024;
export const MAX_SONGBOOK_REVISION = 0xffff_ffff;
export const SONGBOOK_RECEIPT_LIMIT = 128;
const MAX_PLAYLISTS = 50;
const MAX_RECORDINGS = 300;
const MAX_HISTORY = 200;
const MAX_FAVORITE_ARTISTS = 100;
const MAX_SPOTIFY_ARTISTS = 50;
const MAX_FAVORITE_ROOMS = 50;
const BAD_TEXT = /[\x00-\x1f\x7f]/u;

export type SongbookRecording = {
  title: string; artist: string; source?: SourceId; recordingKey?: RecordingKey; roomId?: string; id?: string;
};
export type SongbookPlaylist = { id: string; name: string; recordings: SongbookRecording[]; kind?: 'starred'; customName?: true };
export type SongbookPerformance = {
  key: string; title: string; artist: string; observedAt: number;
  source?: SourceId; recordingId?: RecordingKey; roomId?: string; id?: string;
};
export type SongbookPreference = { recording: SongbookRecording; key?: number; tempo?: number };
export type SongbookSpotifyArtist = { id: string; name: string };
export type SongbookRoom = { slug: string; name: string };
export type SongbookVisibility = { publicProfile: boolean; artists: boolean; history: boolean; playlists: string[]; avatar?: true };
export type SingerSongbook = {
  format: 1;
  playlists: SongbookPlaylist[];
  history: SongbookPerformance[];
  preferences: SongbookPreference[];
  favoriteArtists: string[];
  spotifyArtists: SongbookSpotifyArtist[];
  favoriteRooms: SongbookRoom[];
  visibility: SongbookVisibility;
};
export const EMPTY_SONGBOOK: SingerSongbook = {
  format: 1, playlists: [], history: [], preferences: [], favoriteArtists: [], spotifyArtists: [], favoriteRooms: [],
  visibility: { publicProfile: false, artists: false, history: false, playlists: [] },
};
/** Keep the legacy wire field, while provider-derived artists live outside Songbook storage. */
export function withoutSpotifyArtists(data: SingerSongbook): SingerSongbook {
  return data.spotifyArtists.length ? { ...data, spotifyArtists: [] } : data;
}
export type SongbookReceipt = {
  revision: number;
  data: SingerSongbook;
  publicSlug: string | null;
  publicPlaylists: { playlistId: string; publicId: string }[];
  receiptHistoryStartRevision: number;
  ownerKey?: string; // Authenticated, opaque account-generation fence for device caches.
};
export type SongbookSaveResult = { kind: 'saved' | 'conflict'; songbook: SongbookReceipt } | { kind: 'unauthorized' };
export type SongbookMutation = { operationId: string; expectedRevision: number; data: SingerSongbook };
export type PublicSongbookTrack = { title: string; artist: string };
export type PublicSingerProfile = {
  slug: string; name: string; bio: string; favoriteArtists: string[]; avatar?: string; username?: string;
  history: PublicSongbookTrack[];
  playlists: { id: string; name: string; tracks: PublicSongbookTrack[] }[];
};

const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
/** Target storage cleanup independently of unrelated malformed document fields. */
export function scrubLegacySpotifyField(value: unknown): unknown {
  return record(value) && Object.hasOwn(value, 'spotifyArtists') &&
    !(Array.isArray(value.spotifyArtists) && value.spotifyArtists.length === 0)
    ? { ...value, spotifyArtists: [] } : value;
}
const keysOnly = (value: Record<string, unknown>, keys: string[]) => Object.keys(value).every(key => keys.includes(key));
const id = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(value);
const text = (value: unknown, max: number, empty = false): value is string => typeof value === 'string' &&
  value.length <= max && (empty || !!value.trim()) && !BAD_TEXT.test(value);
export const isSongbookPublicId = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9_-]{43}$/.test(value);
export const isSongbookOperationId = (value: unknown): value is string => typeof value === 'string' &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value);
export const isSongbookRevision = (value: unknown): value is number => typeof value === 'number' &&
  Number.isInteger(value) && value >= 0 && value <= MAX_SONGBOOK_REVISION;

function uniqueArray<T>(value: unknown, max: number, parse: (item: unknown) => T | null, key: (item: T) => string): T[] | null {
  if (!Array.isArray(value) || value.length > max) return null;
  const result: T[] = [], seen = new Set<string>();
  for (const entry of value) {
    const item = parse(entry);
    if (!item) return null;
    const identity = key(item);
    if (seen.has(identity)) return null;
    seen.add(identity);
    result.push(item);
  }
  return result;
}

export function songbookRecordingIdentity(recording: SongbookRecording): string | null {
  if (isRecordingKey(recording.recordingKey)) return recording.recordingKey;
  return id(recording.roomId) && id(recording.id) ? `room:${recording.roomId}:${recording.id}` : null;
}

export function parseSongbookRecording(value: unknown): SongbookRecording | null {
  if (!record(value) || !keysOnly(value, ['title', 'artist', 'source', 'recordingKey', 'roomId', 'id']) ||
      !text(value.title, 500) || !text(value.artist, 500, true) ||
      (value.source !== undefined && !isGuestSource(value.source)) ||
      (value.recordingKey !== undefined && !isRecordingKey(value.recordingKey))) return null;
  const shared = { title: value.title.trim(), artist: value.artist.trim(),
    ...(isGuestSource(value.source) ? { source: value.source } : {}) };
  if (isRecordingKey(value.recordingKey)) return { ...shared, recordingKey: value.recordingKey };
  return id(value.roomId) && id(value.id) ? { ...shared, roomId: value.roomId, id: value.id } : null;
}

function parsePlaylist(value: unknown): SongbookPlaylist | null {
  if (!record(value) || !keysOnly(value, ['id', 'name', 'recordings', 'kind', 'customName']) ||
      !id(value.id) || !text(value.name, 100) || (value.kind !== undefined && value.kind !== 'starred') ||
      (value.customName !== undefined && (value.kind !== 'starred' || value.customName !== true))) return null;
  const recordings = uniqueArray(value.recordings, MAX_RECORDINGS, parseSongbookRecording, item => songbookRecordingIdentity(item)!);
  return recordings ? { id: value.id, name: value.name.trim(), recordings,
    ...(value.kind === 'starred' && { kind: 'starred', ...(value.customName === true && { customName: true }) }) } : null;
}

function parsePerformance(value: unknown): SongbookPerformance | null {
  if (!record(value) || !keysOnly(value, ['key', 'title', 'artist', 'observedAt', 'source', 'recordingId', 'roomId', 'id']) ||
      !text(value.key, 300) || !text(value.title, 500) || !text(value.artist, 500, true) ||
      typeof value.observedAt !== 'number' || !Number.isSafeInteger(value.observedAt) || value.observedAt < 0 ||
      (value.source !== undefined && !isGuestSource(value.source)) ||
      (value.recordingId !== undefined && !isGuestRecordingId(value.recordingId, value.source))) return null;
  return { key: value.key, title: value.title.trim(), artist: value.artist.trim(), observedAt: value.observedAt,
    ...(isGuestSource(value.source) ? { source: value.source } : {}),
    ...(isGuestRecordingId(value.recordingId, value.source) ? { recordingId: value.recordingId } :
      id(value.roomId) && id(value.id) ? { roomId: value.roomId, id: value.id } : {}) };
}

function parsePreference(value: unknown): SongbookPreference | null {
  if (!record(value) || !keysOnly(value, ['recording', 'key', 'tempo']) ||
      (value.key === undefined && value.tempo === undefined) ||
      (value.key !== undefined && !isTrackAdjustmentValue('key', value.key)) ||
      (value.tempo !== undefined && !isTrackAdjustmentValue('tempo', value.tempo))) return null;
  const recording = parseSongbookRecording(value.recording);
  return recording ? { recording, ...(isTrackAdjustmentValue('key', value.key) && { key: value.key }),
    ...(isTrackAdjustmentValue('tempo', value.tempo) && { tempo: value.tempo }) } : null;
}

const artistName = (value: unknown) => text(value, 200) ? value.trim() : null;
function parseSpotifyArtist(value: unknown): SongbookSpotifyArtist | null {
  return record(value) && keysOnly(value, ['id', 'name']) && typeof value.id === 'string' && /^[A-Za-z0-9]{22}$/.test(value.id) &&
    text(value.name, 200) ? { id: value.id, name: value.name.trim() } : null;
}
function parseRoom(value: unknown): SongbookRoom | null {
  return record(value) && keysOnly(value, ['slug', 'name']) && typeof value.slug === 'string' &&
    !validateSessionSlug(value.slug) && text(value.name, 100) ? { slug: value.slug, name: value.name.trim() } : null;
}

export function parseSingerSongbook(value: unknown): SingerSongbook | null {
  if (!record(value) || !keysOnly(value, ['format', 'playlists', 'history', 'preferences', 'favoriteArtists', 'spotifyArtists', 'favoriteRooms', 'visibility']) ||
      value.format !== 1) return null;
  const playlists = uniqueArray(value.playlists, MAX_PLAYLISTS, parsePlaylist, item => item.id);
  const history = uniqueArray(value.history, MAX_HISTORY, parsePerformance, item => item.key);
  const preferences = uniqueArray(value.preferences, MAX_RECORDINGS * 5, parsePreference, item => songbookRecordingIdentity(item.recording)!);
  const favoriteArtists = uniqueArray(value.favoriteArtists, MAX_FAVORITE_ARTISTS, artistName, item => item.toLowerCase());
  const spotifyArtists = uniqueArray(value.spotifyArtists, MAX_SPOTIFY_ARTISTS, parseSpotifyArtist, item => item.id);
  const favoriteRooms = uniqueArray(value.favoriteRooms, MAX_FAVORITE_ROOMS, parseRoom, item => item.slug);
  if (!playlists || playlists.filter(item => item.kind === 'starred').length > 1 || !history || !preferences ||
      !favoriteArtists || !spotifyArtists || !favoriteRooms) return null;
  const visible = value.visibility;
  if (!record(visible) || !keysOnly(visible, ['publicProfile', 'artists', 'history', 'playlists', 'avatar']) ||
      typeof visible.publicProfile !== 'boolean' || typeof visible.artists !== 'boolean' || typeof visible.history !== 'boolean' || (visible.avatar !== undefined && visible.avatar !== true)) return null;
  const visiblePlaylists = uniqueArray(visible.playlists, MAX_PLAYLISTS, item => id(item) ? item : null, item => item);
  if (!visiblePlaylists) return null;
  const result: SingerSongbook = { format: 1, playlists, history, preferences, favoriteArtists, spotifyArtists: [], favoriteRooms,
    visibility: { publicProfile: visible.publicProfile, artists: visible.artists, history: visible.history, ...(visible.avatar === true && { avatar: true as const }),
      playlists: visiblePlaylists.filter(playlistId => playlists.some(playlist => playlist.id === playlistId)) } };
  // Keep normalized stored data and its full owner receipt under the mobile wire budget.
  return new TextEncoder().encode(JSON.stringify(result)).length <= MAX_SONGBOOK_BODY_BYTES - 1024 ? result : null;
}

export function parseSongbookMutation(value: unknown): SongbookMutation | null {
  if (!record(value) || !keysOnly(value, ['operationId', 'expectedRevision', 'data']) ||
      !isSongbookOperationId(value.operationId) || !isSongbookRevision(value.expectedRevision)) return null;
  const data = parseSingerSongbook(value.data);
  return data ? { operationId: value.operationId, expectedRevision: value.expectedRevision, data } : null;
}

export function parseSongbookReceipt(value: unknown): SongbookReceipt | null {
  if (!record(value) || !keysOnly(value, ['revision', 'data', 'publicSlug', 'publicPlaylists', 'receiptHistoryStartRevision', 'ownerKey']) ||
      !isSongbookRevision(value.revision) || !isSongbookRevision(value.receiptHistoryStartRevision) ||
      value.receiptHistoryStartRevision > value.revision || !(value.publicSlug === null || isSongbookPublicId(value.publicSlug)) ||
      (value.ownerKey !== undefined && (typeof value.ownerKey !== 'string' || !/^[a-f0-9]{64}$/.test(value.ownerKey)))) return null;
  const data = parseSingerSongbook(value.data);
  const publicPlaylists = uniqueArray(value.publicPlaylists, MAX_PLAYLISTS, item =>
    record(item) && keysOnly(item, ['playlistId', 'publicId']) && id(item.playlistId) && isSongbookPublicId(item.publicId)
      ? { playlistId: item.playlistId, publicId: item.publicId } : null, item => item.playlistId);
  if (!data || data.visibility.publicProfile !== !!value.publicSlug || !publicPlaylists ||
      publicPlaylists.length !== (value.publicSlug ? data.visibility.playlists.length : 0) ||
      publicPlaylists.some(item => !data.visibility.playlists.includes(item.playlistId)) ||
      new Set(publicPlaylists.map(item => item.publicId)).size !== publicPlaylists.length) return null;
  return { revision: value.revision, data, publicSlug: value.publicSlug, publicPlaylists, receiptHistoryStartRevision: value.receiptHistoryStartRevision,
    ...(typeof value.ownerKey === 'string' && { ownerKey: value.ownerKey }) };
}

const publicTrack = (value: unknown): PublicSongbookTrack | null => record(value) && keysOnly(value, ['title', 'artist']) &&
  text(value.title, 500) && text(value.artist, 500, true) ? { title: value.title.trim(), artist: value.artist.trim() } : null;
function parsePublicPlaylist(value: unknown): PublicSingerProfile['playlists'][number] | null {
  if (!record(value) || !keysOnly(value, ['id', 'name', 'tracks']) || !isSongbookPublicId(value.id) ||
      !text(value.name, 100) || !Array.isArray(value.tracks) || value.tracks.length > MAX_RECORDINGS) return null;
  const tracks = value.tracks.map(publicTrack);
  return tracks.every(track => track !== null) ? { id: value.id, name: value.name.trim(), tracks } : null;
}
export function parsePublicSingerProfile(value: unknown): PublicSingerProfile | null {
  if (!record(value) || !keysOnly(value, ['slug', 'name', 'bio', 'favoriteArtists', 'history', 'playlists', 'avatar', 'username']) ||
      !isSongbookPublicId(value.slug) || !text(value.name, 120) || !text(value.bio, 320, true) ||
      (value.username !== undefined && canonicalAccountUsername(value.username) !== value.username) ||
      !Array.isArray(value.history) || value.history.length > MAX_HISTORY ||
      (value.avatar !== undefined && (typeof value.avatar !== 'string' || !parseSingerProfileDetails({ pronouns: '', bio: '', avatar: value.avatar })))) return null;
  const favoriteArtists = uniqueArray(value.favoriteArtists, MAX_FAVORITE_ARTISTS, artistName, item => item.toLowerCase());
  const playlists = uniqueArray(value.playlists, MAX_PLAYLISTS, parsePublicPlaylist, item => item.id);
  const history = value.history.map(publicTrack);
  return favoriteArtists && playlists && history.every(track => track !== null)
    ? { slug: value.slug, name: value.name.trim(), bio: value.bio.trim(), favoriteArtists, playlists, history,
      ...(typeof value.avatar === 'string' && { avatar: value.avatar }), ...(typeof value.username === 'string' && { username: value.username }) } : null;
}
