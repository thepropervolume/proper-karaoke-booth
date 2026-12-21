import type { SongbookPreference, SongbookRecording, SongbookPerformance, SingerSongbook, SongbookReceipt } from '../domain/singer-songbook';
import { EMPTY_SONGBOOK, parseSingerSongbook, songbookRecordingIdentity } from '../domain/singer-songbook';
import { updateSingerProfile, type SingerProfileAction } from './singer-profile';

export type FavoriteRoom = { slug: string; name: string };
export type SpotifyArtist = { id: string; name: string };
export type SongbookOperation =
  | { type: 'playlist'; action: Exclude<SingerProfileAction, { type: 'identity' }> }
  | { type: 'import'; playlists: SingerSongbook['playlists'] }
  | { type: 'history'; entries: SongbookPerformance[] }
  | { type: 'preference'; recording: SongbookRecording; key?: number; tempo?: number }
  | { type: 'artist'; name: string; selected: boolean }
  | { type: 'spotify-artists'; artists: SpotifyArtist[] }
  | { type: 'room'; room: FavoriteRoom; selected: boolean }
  | { type: 'visibility'; field: 'publicProfile' | 'artists' | 'history' | 'avatar'; value: boolean }
  | { type: 'share-playlist'; playlistId: string; selected: boolean };

export type PendingSongbookOperation = { id: string; operation: SongbookOperation; firstAttempt?: number };
export type SongbookCache = { format: 1; receipt: SongbookReceipt | null; pending: PendingSongbookOperation[]; tokenProof?: string };
export const emptySongbookCache = (): SongbookCache => ({ format: 1, receipt: null, pending: [] });

function normalized(value: string): string { return value.normalize('NFKC').trim().toLocaleLowerCase(); }

export function applySongbookOperation(data: SingerSongbook, operation: SongbookOperation, displayName: string): SingerSongbook {
  const next = structuredClone(data);
  switch (operation.type) {
    case 'playlist': {
      const action = operation.action;
      // A deleted playlist or a track removed on another device must not be recreated.
      if ('playlistId' in action && action.type !== 'create-playlist' && !next.playlists.some(item => item.id === action.playlistId)) break;
      if (action.type === 'create-playlist' && next.playlists.some(item => item.id === action.playlistId)) break;
      if (action.type === 'move-recording') {
        const playlist = next.playlists.find(item => item.id === action.playlistId);
        const keys = new Set(playlist?.recordings.map(songbookRecordingIdentity));
        if (!keys.has(action.key) || !keys.has(action.anchorKey)) break;
      }
      next.playlists = updateSingerProfile({ format: 1, displayName, email: '', playlists: next.playlists }, action).playlists;
      next.visibility.playlists = next.visibility.playlists.filter(id => next.playlists.some(item => item.id === id));
      break;
    }
    case 'import': {
      // Device data remains separate until the singer explicitly chooses to import it.
      for (const source of operation.playlists) {
        const destination = next.playlists.find(item => item.id === source.id || source.kind === 'starred' && item.kind === 'starred');
        if (destination) {
          const known = new Set(destination.recordings.map(songbookRecordingIdentity));
          for (const recording of source.recordings) {
            const identity = songbookRecordingIdentity(recording);
            if (identity && !known.has(identity)) { destination.recordings.push(recording); known.add(identity); }
          }
        } else next.playlists.push(structuredClone(source));
      }
      break;
    }
    case 'history': {
      const unique = new Map(next.history.map(item => [item.key, item]));
      for (const entry of operation.entries) if (!unique.has(entry.key)) unique.set(entry.key, entry);
      next.history = [...unique.values()].sort((a, b) => b.observedAt - a.observedAt).slice(0, 200);
      break;
    }
    case 'preference': {
      const identity = songbookRecordingIdentity(operation.recording);
      if (!identity) throw new Error('This recording has no saved identity.');
      next.preferences = next.preferences.filter(item => songbookRecordingIdentity(item.recording) !== identity);
      if (operation.key !== undefined || operation.tempo !== undefined) {
        const preference: SongbookPreference = { recording: operation.recording,
          ...(operation.key !== undefined ? { key: operation.key } : {}), ...(operation.tempo !== undefined ? { tempo: operation.tempo } : {}) };
        next.preferences.push(preference);
      }
      break;
    }
    case 'artist': {
      const name = operation.name.trim();
      if (!name) throw new Error('Enter an artist name.');
      const key = normalized(name);
      next.favoriteArtists = next.favoriteArtists.filter(artist => normalized(artist) !== key);
      if (operation.selected) next.favoriteArtists.push(name);
      break;
    }
    case 'spotify-artists': next.spotifyArtists = operation.artists; break;
    case 'room':
      next.favoriteRooms = next.favoriteRooms.filter(room => room.slug !== operation.room.slug);
      if (operation.selected) next.favoriteRooms.push(operation.room);
      break;
    case 'visibility':
      if (operation.field === 'avatar') { if (operation.value) next.visibility.avatar = true; else delete next.visibility.avatar; }
      else next.visibility[operation.field] = operation.value;
      break;
    case 'share-playlist':
      next.visibility.playlists = next.visibility.playlists.filter(id => id !== operation.playlistId);
      if (operation.selected && next.playlists.some(playlist => playlist.id === operation.playlistId)) next.visibility.playlists.push(operation.playlistId);
      break;
  }
  // Validate the complete bounded document after an operation; never silently drop old saves.
  const parsed = parseSingerSongbook(next);
  if (!parsed) throw new Error('This change exceeds the Songbook limits or contains invalid data.');
  return parsed;
}

export function materializeSongbook(cache: SongbookCache, name: string): SingerSongbook {
  return cache.pending.reduce((data, pending) => applySongbookOperation(data, pending.operation, name),
    cache.receipt?.data ?? structuredClone(EMPTY_SONGBOOK));
}

export function findSongPreference(data: SingerSongbook, recording: SongbookRecording): SongbookPreference | undefined {
  const identity = songbookRecordingIdentity(recording);
  return identity ? data.preferences.find(item => songbookRecordingIdentity(item.recording) === identity) : undefined;
}

export function mergeSongbookReceipt(cache: SongbookCache, receipt: SongbookReceipt, acknowledged?: string): SongbookCache {
  return { ...cache, format: 1, receipt: !cache.receipt || receipt.revision >= cache.receipt.revision ? receipt : cache.receipt,
    pending: acknowledged ? cache.pending.filter(operation => operation.id !== acknowledged) : cache.pending };
}

export function requiresPendingReview(pending: PendingSongbookOperation, receipt: SongbookReceipt): boolean {
  return pending.firstAttempt !== undefined && receipt.receiptHistoryStartRevision > pending.firstAttempt;
}

export function differentSongbookOwner(cache: SongbookCache, receipt: SongbookReceipt): boolean {
  const previous = cache.receipt;
  return !!previous && (previous.revision > receipt.revision ||
    !!previous.ownerKey && !!receipt.ownerKey && previous.ownerKey !== receipt.ownerKey);
}
