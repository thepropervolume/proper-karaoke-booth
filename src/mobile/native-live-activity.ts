import { Capacitor, registerPlugin } from '@capacitor/core';
import type { GuestNowPlaying, GuestRotationEntry } from '../domain/guest-stage';

export type NativeLiveActivityStatus = 'available' | 'blocked' | 'unsupported';

type ActivityUpdate = {
  room: string;
  title: string;
  artist: string;
  singer: string;
  paused: boolean;
  progress?: number;
  hasPlaying: boolean;
  nextTitle?: string;
  nextPosition?: number;
  nextWaitMinutes?: number;
  nextPreparing?: boolean;
};

interface LiveActivityPlugin {
  status(): Promise<{ status: NativeLiveActivityStatus }>;
  update(update: ActivityUpdate): Promise<{ status: NativeLiveActivityStatus }>;
  clear(): Promise<void>;
  haptic(options: { kind: 'success' | 'turn' }): Promise<void>;
}

const pluginName = 'TPVLiveActivity';
const plugin = registerPlugin<LiveActivityPlugin>(pluginName);
export const nativeLiveActivityAvailable = () => Capacitor.isNativePlatform() && Capacitor.isPluginAvailable(pluginName);
const refreshMs = 20_000;
let latest = 0;
let operations = Promise.resolve();
let published: { signature: string; updatedAt: number } | undefined;

export async function getNativeLiveActivityStatus(): Promise<NativeLiveActivityStatus> {
  if (!nativeLiveActivityAvailable()) return 'unsupported';
  try {
    const result = await plugin.status();
    return result.status;
  } catch { return 'unsupported'; }
}

function shortText(value: string, limit: number): string {
  return Array.from(value.replace(/[\u0000-\u001f\u007f]/gu, ' ').trim()).slice(0, limit).join('');
}

/** Serialize handoffs so a late update cannot revive a card after leaving a room. */
function schedule(task: () => Promise<void>): Promise<void> {
  const sequence = ++latest;
  operations = operations.then(async () => {
    if (sequence !== latest) return;
    await task();
  }).catch(() => { published = undefined; });
  return operations;
}

export function clearNativeLiveActivity(): Promise<void> {
  if (!nativeLiveActivityAvailable()) return Promise.resolve();
  return schedule(async () => {
    published = undefined;
    await plugin.clear();
  });
}

/** Keep the last native snapshot until its OS-managed expiration. A subsequent
 * confirmed foreground read must refresh even if its payload is identical. */
export function holdNativeLiveActivity(): Promise<void> {
  if (!nativeLiveActivityAvailable()) return Promise.resolve();
  return schedule(async () => { published = undefined; });
}

export function pulseNativeHaptic(kind: 'success' | 'turn'): Promise<void> {
  return nativeLiveActivityAvailable() ? plugin.haptic({ kind }).catch(() => {}) : Promise.resolve();
}

export function updateNativeLiveActivity(room: string, playing: GuestNowPlaying | null, turn?: GuestRotationEntry, minutes?: number): Promise<void> {
  if (!nativeLiveActivityAvailable()) return Promise.resolve();
  if (!playing && !turn) return clearNativeLiveActivity();

  const progress = playing?.timing && Number.isFinite(playing.timing.position) &&
    Number.isFinite(playing.timing.duration) && playing.timing.duration > 0
    ? Math.floor(Math.min(100, Math.max(0, 100 * playing.timing.position / playing.timing.duration))) : undefined;
  const update: ActivityUpdate = {
    room: shortText(room, 80), title: playing ? shortText(playing.title, 110) : 'Between songs',
    artist: shortText(playing?.artist ?? '', 85), singer: shortText(playing?.singer ?? '', 85),
    paused: playing?.status === 'paused', hasPlaying: !!playing,
    ...(turn && { nextTitle: shortText(turn.title, 110), nextPosition: turn.position, nextPreparing: turn.status === 'preparing',
      ...(minutes !== undefined && { nextWaitMinutes: Math.min(1440, Math.max(0, Math.ceil(minutes))) }) }),
    ...(progress === undefined ? {} : { progress }),
  };
  if (!update.title) return clearNativeLiveActivity();
  const signature = JSON.stringify(update);
  return schedule(async () => {
    if (published?.signature === signature && performance.now() - published.updatedAt < refreshMs) return;
    const result = await plugin.update(update);
    published = result.status === 'available' ? { signature, updatedAt: performance.now() } : undefined;
  });
}
