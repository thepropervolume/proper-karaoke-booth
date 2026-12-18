import type { LibraryResultMetadata } from './library-result-fields';
import type { KaraFunSource } from './streaming-source';

export function karaFunCatalogSongId(value: string): string | undefined {
  return /^KV-([1-9]\d{0,11})$/i.exec(value.trim())?.[1];
}

export function karaFunCatalogNumber(source: KaraFunSource): string | undefined {
  return source.catalog === 'catalog' ? `KV-${source.songId}` : undefined;
}

/** Public account/search DTOs never contain account identity, sessions or media URLs. */
export type KaraFunAccountStatus = {
  state: 'disconnected' | 'connecting' | 'connected' | 'expired';
  revision: number;
  message?: string;
  retrySavedSignIn?: boolean;
  reauthenticationRequired?: boolean;
  playbackReconnectAvailable?: boolean;
  persistence: 'memory-only' | 'os-protected';
};
/** A session can still be valid for catalog access after a playback route
 * denies authorization. Until reconnect, it cannot serve new recordings. */
export function karaFunAccountReady(status: KaraFunAccountStatus | undefined): boolean {
  return status?.state === 'connected' && !status.reauthenticationRequired;
}
export type KaraFunSong = LibraryResultMetadata & {
  songId: string; catalog: 'catalog' | 'community'; title: string; artist: string;
  durationSeconds: number | null; explicit: boolean | null; isDuet?: boolean;
};
export type KaraFunSearchReply = { status: 'ok' | 'disconnected' | 'unavailable'; searchId?: string; songs: KaraFunSong[]; message?: string };
export type KaraFunPreparation = { versionId: string; phase: 'authorizing' | 'downloading' | 'checking' | 'ready' | 'failed'; received: number; total: number | null; message?: string };
export type KaraFunBridge = {
  status(): Promise<KaraFunAccountStatus>;
  signIn(): Promise<KaraFunAccountStatus>;
  signInWithCredentials(): Promise<KaraFunAccountStatus>;
  retrySavedSignIn(): Promise<KaraFunAccountStatus>;
  signOut(): Promise<KaraFunAccountStatus>;
  search(query: string): Promise<KaraFunSearchReply>;
  request(input: { searchId: string; songId: string; catalog: 'catalog' | 'community'; singerId: string | null; coSingerId?: string; additionalSingerIds?: readonly string[]; requestId: string }): Promise<{ ok: boolean; versionId?: string; error?: string; notice?: string }>;
  preparations(): Promise<KaraFunPreparation[]>;
  retry(versionId: string): Promise<void>;
  subscribe(callback: (value: KaraFunAccountStatus) => void): () => void;
};
