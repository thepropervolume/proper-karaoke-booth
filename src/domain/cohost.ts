import { isProfileSlug } from './room-profile-links';
import { isGuestSource, isSubscribedCatalogSourceList, SUBSCRIBED_CATALOG_SOURCES, type SubscribedCatalogSource } from './guest-sources';
import { canonicalAccountEmail } from './account-email';
import type { SourceId } from './settings';

export type CoHostScope = 'session' | 'permanent';
export const GUEST_QUEUE_MANAGEMENT_HEADER = 'x-tpv-guest-queue-management';
export const GUEST_QUEUE_MANAGEMENT_HOST_HEADER = 'x-tpv-guest-queue-management-host';
export type CoHostSong = { id: string; title: string; artist: string; source?: SourceId };
export type CoHostTurn = CoHostSong & { versionId: string; singerIds: string[]; locked?: true };
export type CoHostShow = {
  showId: string; hostEpoch: string; revision: number; liveQueue: boolean; volume: number;
  subscribedSources?: SubscribedCatalogSource[];
  singers: { id: string; name: string; profileSlug?: string }[];
  upcoming: CoHostTurn[]; pending: CoHostTurn[];
  playback: (CoHostTurn & { generation: string; status: 'playing' | 'paused'; position: number; duration: number | null;
    stems: { id: string; label: string; volume: number }[] }) | null;
};
export type CoHostReply = { role: 'guest' } | {
  role: CoHostScope | 'queue'; show: CoHostShow; outcome?: 'applied' | 'conflict' | 'unavailable'; songs?: CoHostSong[];
};
type Action =
  | { action: 'play' }
  | { action: 'pause' | 'resume' | 'skip'; generation: string }
  | { action: 'seek'; generation: string; position: number }
  | { action: 'volume'; volume: number }
  | { action: 'stem'; generation: string; stemId: string; volume: number }
  | { action: 'move'; requestId: string; beforeRequestId: string | null }
  | { action: 'remove' | 'approve' | 'decline'; requestId: string }
  | { action: 'rename'; singerId: string; name: string }
  | { action: 'edit'; requestId: string; versionId: string; singerIds: string[] }
  | { action: 'search'; query: string }
  | { action: 'live-queue'; enabled: boolean };
export type CoHostCommand = Action & { id: string; showId: string; hostEpoch: string; revision: number };
export type CoHostAccess = {
  singers: { singerId: string; canMakePermanent: boolean; email?: string; scope?: CoHostScope }[];
  permanent: { key: string; name: string }[];
  emailGrants?: { email: string; linked: boolean }[];
};
export type RoomEmailAction = 'read' | 'share' | 'clear';
export function isRoomEmailAction(value: unknown): value is RoomEmailAction {
  return value === 'read' || value === 'share' || value === 'clear';
}
export type CoHostChange = { singerId: string; action: 'promote' | 'permanent' | 'revoke' } |
  { key: string; action: 'remove-permanent' } |
  { email: string; action: 'grant-email' | 'remove-email' };

const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const safe = (v: unknown, max: number, empty = false): v is string => typeof v === 'string' && v.length <= max &&
  (empty || !!v.trim()) && !/[\x00-\x1f\x7f]/u.test(v);
const id = (v: unknown): v is string => safe(v, 500);
const revision = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
const time = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 86400;
const gain = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1;
export const isCoHostAccountKey = (v: unknown): v is string => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v);
export function parseCoHostChange(value: unknown): CoHostChange | null {
  if (!record(value) || Object.keys(value).length !== 2) return null;
  const { action } = value;
  if (action === 'grant-email' || action === 'remove-email') {
    const email = canonicalAccountEmail(value.email);
    return email ? { action, email } : null;
  }
  if (action === 'remove-permanent' && isCoHostAccountKey(value.key)) return { action, key: value.key };
  if ((action === 'promote' || action === 'permanent' || action === 'revoke') && id(value.singerId))
    return { action, singerId: value.singerId };
  return null;
}
const singers = (v: unknown): v is string[] => Array.isArray(v) && v.length <= 6 && v.every(id) && new Set(v).size === v.length;

export function parseCoHostCommand(v: unknown): CoHostCommand | null {
  if (!record(v) || !id(v.showId) || !id(v.hostEpoch) || !revision(v.revision) ||
      typeof v.id !== 'string' || !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(v.id)) return null;
  const { id: commandId, showId, hostEpoch, revision: expected, action, generation, position, volume, stemId, requestId,
    beforeRequestId, singerId, name, versionId, singerIds, query, enabled } = v;
  const base = { id: commandId, showId, hostEpoch, revision: expected };
  const shape = (...keys: string[]) => Object.keys(v).length === keys.length + 5 && keys.every(key => Object.hasOwn(v, key));
  switch (action) {
    case 'play': return shape() ? { ...base, action } : null;
    case 'pause': case 'resume': case 'skip':
      return shape('generation') && id(generation) ? { ...base, action, generation } : null;
    case 'seek': return shape('generation', 'position') && id(generation) && time(position) ? { ...base, action, generation, position } : null;
    case 'volume': return shape('volume') && gain(volume) ? { ...base, action, volume } : null;
    case 'stem': return shape('generation', 'stemId', 'volume') && id(generation) && id(stemId) && gain(volume) ? { ...base, action, generation, stemId, volume } : null;
    case 'move':
      return shape('requestId', 'beforeRequestId') && id(requestId) && (beforeRequestId === null || id(beforeRequestId)) ? { ...base, action, requestId, beforeRequestId } : null;
    case 'approve': case 'decline': case 'remove': return shape('requestId') && id(requestId) ? { ...base, action, requestId } : null;
    case 'rename': return shape('singerId', 'name') && id(singerId) && safe(name, 100) ? { ...base, action, singerId, name: name.trim() } : null;
    case 'edit': return shape('requestId', 'versionId', 'singerIds') && id(requestId) && id(versionId) && singers(singerIds) ? { ...base, action, requestId, versionId, singerIds: [...singerIds] } : null;
    case 'search': return shape('query') && safe(query, 200) ? { ...base, action, query: query.trim() } : null;
    case 'live-queue': return shape('enabled') && typeof enabled === 'boolean' ? { ...base, action, enabled } : null;
    default: return null;
  }
}

function song(v: unknown): CoHostSong | null {
  if (!record(v) || !id(v.id) || !safe(v.title, 500) || !safe(v.artist, 500, true)) return null;
  const source = v.source;
  if (source !== undefined && !isGuestSource(source)) return null;
  return { id: v.id, title: v.title, artist: v.artist, ...(source !== undefined ? { source } : {}) };
}
function turn(v: unknown): CoHostTurn | null {
  const item = song(v);
  return item && record(v) && id(v.versionId) && singers(v.singerIds) && (v.locked === undefined || v.locked === true)
    ? { ...item, versionId: v.versionId, singerIds: v.singerIds, ...(v.locked === true && { locked: true as const }) } : null;
}
function list<T>(v: unknown, max: number, parse: (value: unknown) => T | null): T[] | null {
  if (!Array.isArray(v) || v.length > max) return null;
  const result: T[] = [];
  for (const value of v) {
    const projected = parse(value);
    if (!projected) return null;
    result.push(projected);
  }
  return result;
}
function show(v: unknown, includeProfileLinks: boolean): CoHostShow | null {
  if (!record(v) || !id(v.showId) || !id(v.hostEpoch) || !revision(v.revision) || typeof v.liveQueue !== 'boolean' || !gain(v.volume)) return null;
  const subscribedSources = v.subscribedSources;
  if (subscribedSources !== undefined && !isSubscribedCatalogSourceList(subscribedSources, SUBSCRIBED_CATALOG_SOURCES)) return null;
  const active = list(v.singers, 1024, x => record(x) && id(x.id) && safe(x.name, 100) &&
    (!includeProfileLinks || x.profileSlug === undefined || isProfileSlug(x.profileSlug)) ?
    { id: x.id, name: x.name, ...(includeProfileLinks && isProfileSlug(x.profileSlug) && { profileSlug: x.profileSlug }) } : null);
  const upcoming = list(v.upcoming, 1024, turn), pending = list(v.pending, 1024, turn);
  if (!active || !upcoming || !pending) return null;
  let playback: CoHostShow['playback'] = null;
  if (v.playback !== null) {
    const p = v.playback, t = turn(p);
    if (!t || !record(p) || !id(p.generation) || (p.status !== 'playing' && p.status !== 'paused') ||
        !time(p.position) || (p.duration !== null && !time(p.duration))) return null;
    const stems = list(p.stems, 40, x => record(x) && id(x.id) && safe(x.label, 100) && gain(x.volume)
      ? { id: x.id, label: x.label, volume: x.volume } : null);
    if (!stems) return null;
    playback = { ...t, generation: p.generation, status: p.status, position: p.position, duration: p.duration, stems };
  }
  return { showId: v.showId, hostEpoch: v.hostEpoch, revision: v.revision, liveQueue: v.liveQueue, volume: v.volume, singers: active, upcoming, pending, playback,
    ...(subscribedSources !== undefined ? { subscribedSources } : {}) };
}
export function projectCoHostReply(v: unknown, includeProfileLinks = true): CoHostReply | null {
  if (!record(v)) return null;
  if (v.role === 'guest') return { role: 'guest' };
  if (v.role !== 'session' && v.role !== 'permanent' && v.role !== 'queue') return null;
  const snapshot = show(v.show, includeProfileLinks), outcome = v.outcome;
  if (!snapshot || (outcome !== undefined && outcome !== 'applied' && outcome !== 'conflict' && outcome !== 'unavailable')) return null;
  const songs = v.songs === undefined ? undefined : list(v.songs, 50, song);
  if (songs === null) return null;
  const publicShow = v.role === 'queue' ? { ...snapshot, playback: null, volume: 0, subscribedSources: undefined } : snapshot;
  return { role: v.role, show: publicShow, ...(outcome ? { outcome } : {}), ...(songs && v.role !== 'queue' ? { songs } : {}) };
}
