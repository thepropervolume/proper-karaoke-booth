import type { SourceId } from '../domain/settings';
import { isSubscribedCatalogSource, type SubscribedCatalogSource } from '../domain/guest-sources';

export type CohostRoomIdentity = Readonly<{ id: string; slug: string; generation: string }>;

export type CohostSong = Readonly<{ id: string; title: string; artist: string; source?: SourceId }>;
export type CohostSinger = Readonly<{ id: string; name: string; profileSlug?: string }>;
export type CohostQueueEntry = Readonly<{
  id: string;
  song: CohostSong;
  leadSingerId: string | null;
  partnerIds: readonly string[];
  singers: readonly CohostSinger[];
  status: 'accepted' | 'staged';
  canMove: boolean;
  canEdit: boolean;
  canRemove: boolean;
}>;

export type CohostTrack = Readonly<{
  requestId: string;
  title: string;
  artist: string;
  source?: SourceId;
  singers: readonly string[];
  performers?: readonly CohostSinger[];
  status: 'playing' | 'paused';
  positionSeconds: number | null;
  durationSeconds: number | null;
  stems: readonly Readonly<{ id: string; label: string; volume: number }>[];
}>;

export type CohostSnapshot = Readonly<{
  revision: number;
  queueOnly?: true;
  pending?: readonly CohostQueueEntry[];
  playback: CohostTrack | null;
  volume: number;
  canPlayNext: boolean;
  liveQueueEnabled: boolean;
  queue: readonly CohostQueueEntry[];
  singers: readonly CohostSinger[];
  subscribedSources?: readonly SubscribedCatalogSource[];
}>;

/** A legacy untagged result could be a paid recording. Keep it out of the replacement picker. */
export function canSelectCohostReplacement(song: CohostSong, sources: CohostSnapshot['subscribedSources'], live: boolean): boolean {
  return !!song.source && sources !== undefined &&
    (!isSubscribedCatalogSource(song.source) || live && sources.includes(song.source));
}

export type CohostAction =
  | { type: 'play' }
  | { type: 'pause' | 'resume' | 'skip'; requestId: string }
  | { type: 'seek'; requestId: string; seconds: number }
  | { type: 'volume'; volume: number }
  | { type: 'stem-volume'; requestId: string; stemId: string; volume: number }
  | { type: 'move-request'; requestId: string; anchorId: string; position: 'before' | 'after' }
  | { type: 'remove-request'; requestId: string }
  | { type: 'approve-request' | 'decline-request'; requestId: string }
  | { type: 'edit-request'; requestId: string; versionId: string; partnerIds: readonly string[] }
  | { type: 'rename-singer'; singerId: string; name: string }
  | { type: 'live-queue'; enabled: boolean };

export type CohostState =
  | Readonly<{ kind: 'unavailable' }>
  | Readonly<{ kind: 'ready' | 'stale'; snapshot: CohostSnapshot }>;

// The desktop authority owns permission, revision checks and the command outcome.
// An adapter keeps a stable snapshot until it publishes an update and drops it on revocation.
export interface CohostConnection {
  getState(): CohostState;
  subscribe(listener: () => void): () => void;
  command(action: CohostAction, expectedRevision: number): Promise<void>;
  searchSongs(query: string, signal: AbortSignal): Promise<readonly CohostSong[]>;
}

export type ConnectCohost = (room: CohostRoomIdentity) => CohostConnection | undefined;

export const cohostUnavailable: CohostState = { kind: 'unavailable' };
