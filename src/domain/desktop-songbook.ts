import type { CatalogRequestTrack } from './catalog-request';
import type { SourceId } from './settings';

export type DesktopSongbookTrack = {
  title: string;
  artist: string;
  source?: SourceId;
  versionId?: string;
  catalogTrack?: CatalogRequestTrack;
};
export type DesktopSongbookPlaylist = {
  id: string;
  name: string;
  starred: boolean;
  shared?: true;
  tracks: DesktopSongbookTrack[];
};

export type DesktopSongbookView =
  | { state: 'signed-out'; message?: string }
  | { state: 'ready' | 'offline'; name: string; playlists: DesktopSongbookPlaylist[]; refreshedAt?: number; remembered: boolean; message?: string; accountKey?: string };

export type DesktopSongbookLogin = { identifier: string; password: string; remember: boolean };
export type DesktopSongbookBridge = {
  desktopSongbookRefresh(): Promise<DesktopSongbookView>;
  desktopSongbookSignIn(input: DesktopSongbookLogin): Promise<DesktopSongbookView>;
  desktopSongbookSignOut(): Promise<DesktopSongbookView>;
};
