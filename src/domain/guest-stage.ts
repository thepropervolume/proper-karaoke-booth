import { parseProfilePerformers, type ProfilePerformer } from './room-profile-links';
import type { SourceId } from './settings';
import type { RecordingKey } from './song-rating';
import { isGuestRecordingId, isGuestSource } from './guest-sources';

const MAX_GUEST_SINGER_LABEL = 203;
export const MAX_GUEST_ROTATION = 30;
export const MAX_GUEST_FULFILLMENTS = 20;
export const MAX_GUEST_PLAYBACK_DEFERRALS = 20;

export type GuestRotationEntry = {
  title: string;
  artist: string;
  singer: string;
  performers?: ProfilePerformer[];
  position: number;
  status: 'queued' | 'preparing';
  ownRequestId?: string;
  durationSeconds?: number;
  participating?: true;
};
export type GuestNowPlaying = {
  title: string;
  artist: string;
  singer: string;
  performers?: ProfilePerformer[];
  versionId: string;
  status: 'playing' | 'paused';
  source?: SourceId;
  recordingId?: RecordingKey;
  timing?: { position: number; duration: number };
};
export type GuestSongFulfillment = { id: string; title: string };
export type GuestPlaybackDeferral = { requestId: string; revision: number };
export type GuestApplause = { id: string; atMs: number };
export const GUEST_APPLAUSE_WINDOW_MS = 6500;
export type GuestStage = { applause?: GuestApplause; nowPlaying: GuestNowPlaying | null; queue: GuestRotationEntry[]; queueTruncated: boolean;
  fulfilledSuggestions?: GuestSongFulfillment[]; playbackDeferrals?: GuestPlaybackDeferral[] };

const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
export const guestStageText = (value: unknown, max: number, empty = false): value is string =>
  typeof value === 'string' && value.length <= max && (empty || !!value.trim()) && !/[\u0000-\u001f\u007f\ufffd]/u.test(value);
/** Fit older room clients' label limit without splitting an individual name. */
export function guestPerformerLabel(names: readonly string[]): string {
  const valid = names.filter(name => guestStageText(name, 100));
  for (let shown = valid.length; shown > 0; shown--) {
    const suffix = shown === valid.length ? '' : ' +' + (valid.length - shown) + ' more';
    const label = valid.slice(0, shown).join(' & ') + suffix;
    if (label.length <= MAX_GUEST_SINGER_LABEL) return label;
  }
  return '';
}
const core = (value: Record<string, unknown>) => guestStageText(value.title, 500) &&
  guestStageText(value.artist, 500, true) && guestStageText(value.singer, MAX_GUEST_SINGER_LABEL, true)
  ? { title: value.title, artist: value.artist, singer: value.singer } : null;
const timing = (value: unknown): value is NonNullable<GuestNowPlaying['timing']> => object(value) &&
  typeof value.duration === 'number' && Number.isFinite(value.duration) && value.duration > 0 && value.duration <= 86400 &&
  typeof value.position === 'number' && Number.isFinite(value.position) && value.position >= 0 && value.position <= value.duration;

/** Project only the bounded song, display-name and timing fields allowed in a joined room. */
export function projectGuestStage(value: unknown, includeProfileLinks = true): GuestStage | null {
  if (!object(value) || !Array.isArray(value.queue) || value.queue.length > MAX_GUEST_ROTATION || typeof value.queueTruncated !== 'boolean') return null;
  let nowPlaying: GuestNowPlaying | null = null;
  if (value.nowPlaying !== null) {
    const current = value.nowPlaying;
    if (!object(current)) return null;
    const details = core(current);
    if (!details || typeof current.versionId !== 'string' || !/^[A-Za-z0-9_-]{8,128}$/.test(current.versionId) ||
        (current.status !== 'playing' && current.status !== 'paused') ||
        (current.source !== undefined && !isGuestSource(current.source)) ||
        (current.recordingId !== undefined && !isGuestRecordingId(current.recordingId, current.source)) ||
        (current.timing !== undefined && !timing(current.timing))) return null;
    const performers = includeProfileLinks && current.performers !== undefined ? parseProfilePerformers(current.performers) : undefined;
    if (performers === null || performers && guestPerformerLabel(performers.map(row => row.name)) !== details.singer) return null;
    nowPlaying = { ...details, ...(performers && { performers }), versionId: current.versionId, status: current.status,
      ...(current.source === undefined ? {} : { source: current.source }),
      ...(current.recordingId === undefined ? {} : { recordingId: current.recordingId }),
      ...(current.timing === undefined ? {} : { timing: { position: current.timing.position, duration: current.timing.duration } }) };
  }
  const queue: GuestRotationEntry[] = [];
  for (const row of value.queue) {
    if (!object(row)) return null;
    const details = core(row);
    if (!details || row.position !== queue.length + 1 || (row.status !== 'queued' && row.status !== 'preparing') ||
        (row.ownRequestId !== undefined && !guestStageText(row.ownRequestId, 500)) ||
        (row.participating !== undefined && row.participating !== true)) return null;
    const performers = includeProfileLinks && row.performers !== undefined ? parseProfilePerformers(row.performers) : undefined;
    if (performers === null || performers && guestPerformerLabel(performers.map(item => item.name)) !== details.singer) return null;
    queue.push({ ...details, ...(performers && { performers }), position: row.position, status: row.status,
      ...(typeof row.durationSeconds === 'number' && Number.isFinite(row.durationSeconds) && row.durationSeconds > 0 && row.durationSeconds <= 86400
        ? { durationSeconds: row.durationSeconds } : {}),
      ...(row.ownRequestId === undefined ? {} : { ownRequestId: row.ownRequestId }),
      ...(row.participating === true ? { participating: true } : {}) });
  }
  let fulfilledSuggestions: GuestSongFulfillment[] | undefined;
  if (value.fulfilledSuggestions !== undefined) {
    if (!Array.isArray(value.fulfilledSuggestions) || value.fulfilledSuggestions.length > MAX_GUEST_FULFILLMENTS) return null;
    const seen = new Set<string>();
    fulfilledSuggestions = [];
    for (const suggestion of value.fulfilledSuggestions) {
      if (!object(suggestion) || !guestStageText(suggestion.id, 100) || seen.has(suggestion.id) ||
          !guestStageText(suggestion.title, 200)) return null;
      seen.add(suggestion.id);
      fulfilledSuggestions.push({ id: suggestion.id, title: suggestion.title });
    }
  }
  const pulse = value.applause;
  const applause = object(pulse) && typeof pulse.id === 'string' && /^[a-f0-9-]{36}$/.test(pulse.id) &&
    typeof pulse.atMs === 'number' && Number.isSafeInteger(pulse.atMs) && pulse.atMs > 0
    ? { id: pulse.id, atMs: pulse.atMs } : undefined;
  let playbackDeferrals: GuestPlaybackDeferral[] | undefined;
  if (value.playbackDeferrals !== undefined) {
    if (!Array.isArray(value.playbackDeferrals) || value.playbackDeferrals.length > MAX_GUEST_PLAYBACK_DEFERRALS) return null;
    const seen = new Set<string>();
    playbackDeferrals = [];
    for (const deferral of value.playbackDeferrals) {
      if (!object(deferral) || !guestStageText(deferral.requestId, 500) || seen.has(deferral.requestId) ||
          typeof deferral.revision !== 'number' || !Number.isSafeInteger(deferral.revision) || deferral.revision < 1) return null;
      seen.add(deferral.requestId);
      playbackDeferrals.push({ requestId: deferral.requestId, revision: deferral.revision });
    }
  }
  return { nowPlaying, queue, queueTruncated: value.queueTruncated, ...(applause ? { applause } : {}),
    ...(fulfilledSuggestions ? { fulfilledSuggestions } : {}), ...(playbackDeferrals?.length ? { playbackDeferrals } : {}) };
}
