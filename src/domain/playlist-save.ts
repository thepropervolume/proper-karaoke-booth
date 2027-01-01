import type { CollectionsSnapshot, KjDiscoverySelection } from './collections';

export type LocalPlaylistTarget =
  | { kind: 'playlist' | 'imported'; id: string }
  | { kind: 'favorites'; singerId: string }
  | { kind: 'new'; name: string; singerId: string | null };

export type AccountPlaylistTarget =
  | { kind: 'account'; id: string; accountKey: string }
  | { kind: 'new-account'; name: string; accountKey: string }
  | { kind: 'account-starred'; accountKey: string };

export type PlaylistTarget = LocalPlaylistTarget | AccountPlaylistTarget;
export type PlaylistSave = { target: PlaylistTarget; tracks: (string | KjDiscoverySelection)[] };
export type SavePlaylistBridge = { savePlaylistSongs: (request: PlaylistSave) => Promise<CollectionsSnapshot> };
export const SONGBOOK_CHANGED = 'tpv-songbook-changed';
export const PLAYLIST_SAVE_LIMIT = 1000;
export const isAccountTarget = (target: PlaylistTarget): target is AccountPlaylistTarget =>
  target.kind === 'account' || target.kind === 'new-account' || target.kind === 'account-starred';

const text = (value: unknown, limit = 500): value is string => typeof value === 'string' &&
  !!value.trim() && value.length <= limit && !/[\x00-\x1f\x7f]/.test(value);

export function validPlaylistTarget(target: unknown): target is PlaylistTarget {
  if (!target || typeof target !== 'object' || Array.isArray(target)) return false;
  const t = target as Record<string, unknown>;
  const keys = Object.keys(t).length;
  switch (t.kind) {
    case 'playlist': case 'imported': return keys === 2 && text(t.id);
    case 'favorites': return keys === 2 && text(t.singerId);
    case 'new': return keys === 3 && text(t.name, 100) && (t.singerId === null || text(t.singerId));
    case 'account': case 'new-account': case 'account-starred':
      return typeof t.accountKey === 'string' && /^[0-9a-f]{64}$/.test(t.accountKey) &&
        (t.kind === 'account-starred' ? keys === 2 : keys === 3 && (t.kind === 'new-account' ? text(t.name, 100) : text(t.id, 128)));
    default: return false;
  }
}
