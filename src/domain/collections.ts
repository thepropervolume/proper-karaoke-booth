import type { CatalogRequestTrack } from './catalog-request';

export type Playlist = { id: string; name: string; singerId: string | null };
export type PlaylistItem = { playlistId: string; versionId: string };
export type ImportedPlaylist = { id: string; name: string };
export type ImportedPlaylistsSnapshot = { playlists: ImportedPlaylist[]; items: PlaylistItem[] };
export type HistoryEntry = { generationId: string; singerId: string | null; singerIds?: readonly string[]; singer: string; versionId: string; title: string; artist: string; outcome: 'completed' | 'skipped'; at: string };
export type CollectionsSnapshot = { playlists: Playlist[]; items: PlaylistItem[]; history: HistoryEntry[]; imported: ImportedPlaylistsSnapshot;
  everPlaylistedVersionIds?: string[] };
export type ImportedPlaylistAction =
  | { type: 'create-imported'; id: string; name: string }
  | { type: 'rename-imported'; playlistId: string; name: string }
  | { type: 'move-imported'; playlistId: string; versionId: string };
export type CollectionsAction =
  | { type: 'create'; id: string; name: string; singerId: string }
  | { type: 'add'; playlistId: string; versionId: string }
  | { type: 'remove'; playlistId: string; versionId: string }
  | ImportedPlaylistAction;
export const KJ_PICKS_ID = 'kj-picks';
export const IMPORTED_OTHER_ID = 'imported-other';
export type KjDiscoverySelection =
  | { kind: 'karafun'; searchId: string; catalog: 'catalog' | 'community'; songId: string }
  | { kind: 'partytyme' | 'youtube'; searchId: string; videoId: string }
  | { kind: 'karaokenerds'; track: CatalogRequestTrack };
