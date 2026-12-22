import { createHash, randomBytes } from 'node:crypto';
import { parseSingerProfileDetails } from '../domain/singer-profile-details';
import {
  EMPTY_SONGBOOK, isSongbookOperationId, isSongbookPublicId, isSongbookRevision, parseSingerSongbook,
  MAX_SONGBOOK_REVISION, SONGBOOK_RECEIPT_LIMIT, withoutSpotifyArtists, type PublicSingerProfile, type SingerSongbook, type SongbookReceipt,
} from '../domain/singer-songbook';

type StoredSongbook = {
  revision: number; data: SingerSongbook; publicSlug: string | null; operations: string[];
};
export type StoredSongbookRow = {
  revision: number; dataJson: string; publicSlug: string | null; operationsJson: string;
};

function empty(): StoredSongbook {
  return { revision: 0, data: structuredClone(EMPTY_SONGBOOK), publicSlug: null, operations: [] };
}

/** Reject unexpected database contents without replacing the singer's saved data. */
export function readStoredSongbook(row?: StoredSongbookRow): StoredSongbook {
  if (!row) return empty();
  const data = parseSingerSongbook(JSON.parse(row.dataJson));
  const operations: unknown = JSON.parse(row.operationsJson);
  if (!data || !isSongbookRevision(row.revision) || row.revision === 0 ||
      !(row.publicSlug === null || isSongbookPublicId(row.publicSlug)) ||
      !!row.publicSlug !== data.visibility.publicProfile || !Array.isArray(operations) ||
      operations.length !== Math.min(SONGBOOK_RECEIPT_LIMIT, row.revision) ||
      operations.some(operation => !isSongbookOperationId(operation)) || new Set(operations).size !== operations.length)
    throw new Error('Stored songbook is invalid.');
  return { revision: row.revision, data, publicSlug: row.publicSlug, operations };
}

function publicPlaylistId(slug: string, playlistId: string): string {
  return createHash('sha256').update('tpv-songbook-public-playlist-v1:').update(slug).update(':').update(playlistId).digest('base64url');
}

export function songbookReceipt(state: StoredSongbook): SongbookReceipt {
  return { revision: state.revision, data: withoutSpotifyArtists(state.data), publicSlug: state.publicSlug,
    publicPlaylists: state.publicSlug ? state.data.visibility.playlists.map(playlistId =>
      ({ playlistId, publicId: publicPlaylistId(state.publicSlug!, playlistId) })) : [],
    // Earliest expectedRevision for which a committed operation can still be recognized.
    receiptHistoryStartRevision: state.revision - state.operations.length };
}

export function advanceSongbook(state: StoredSongbook, data: SingerSongbook, operationId: string): StoredSongbook {
  if (state.revision >= MAX_SONGBOOK_REVISION) throw new Error('Songbook revision limit reached.');
  return { revision: state.revision + 1, data: withoutSpotifyArtists(data),
    publicSlug: data.visibility.publicProfile ? state.publicSlug ?? randomBytes(32).toString('base64url') : null,
    operations: [...state.operations, operationId].slice(-SONGBOOK_RECEIPT_LIMIT) };
}

export function publicSongbookProfile(state: StoredSongbook, name: string, bio: string, avatar?: string | null): PublicSingerProfile | null {
  const { publicSlug: slug, data } = state;
  if (!slug || !data.visibility.publicProfile) return null;
  const track = ({ title, artist }: { title: string; artist: string }) => ({ title, artist });
  const approvedAvatar = data.visibility.avatar && avatar && parseSingerProfileDetails({ pronouns: '', bio: '', avatar }) ? avatar : undefined;
  return { slug, name, bio, ...(approvedAvatar && { avatar: approvedAvatar }),
    favoriteArtists: data.visibility.artists ? [...data.favoriteArtists] : [],
    history: data.visibility.history ? data.history.map(track) : [],
    playlists: data.playlists.filter(playlist => data.visibility.playlists.includes(playlist.id)).map(playlist => ({
      id: publicPlaylistId(slug, playlist.id), name: playlist.name, tracks: playlist.recordings.map(track),
    })) };
}
