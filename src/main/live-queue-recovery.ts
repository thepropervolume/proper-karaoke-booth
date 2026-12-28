/** Device-local restart intent. Never included in a show or configuration export. */
import { randomUUID } from 'node:crypto';
import { closeSync, constants, fstatSync, fsyncSync, lstatSync, openSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import type { Stats } from 'node:fs';
import { dirname, isAbsolute, join } from 'node:path';
import { INTERNET_QUEUE_ORIGIN, validateSessionSlug } from '../remote/internet-session-control';

export const LIVE_QUEUE_RECOVERY_MS = 15 * 60_000;
const secret = /^[A-Za-z0-9_-]{43}$/;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const exact = (value: Record<string, unknown>, keys: string[]) => Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
export type SavedRoom = { roomId: string; generation: string; slug: string; publicUrl: string; expiresAt: number; pollAfterMs: number };
export type LiveQueueCheckpoint = {
  room: SavedRoom; scopeId: string; roomEpoch: string; secret: string; attachment: string; recoverUntil: number;
  pending?: { operationId: string; attachment: string };
};
export type LiveQueueSavedState = {
  version: 1; baseUrl: typeof INTERNET_QUEUE_ORIGIN; showId: string; deviceHash: string;
  active: boolean; admissionsOpen: boolean; slug: string; checkpoint?: LiveQueueCheckpoint; cleanup?: LiveQueueCheckpoint; reservation?: SavedRoom;
};
function validRoom(value: unknown): value is SavedRoom {
  return object(value) && exact(value, ['roomId', 'generation', 'slug', 'publicUrl', 'expiresAt', 'pollAfterMs']) &&
    typeof value.roomId === 'string' && uuid.test(value.roomId) && typeof value.generation === 'string' && uuid.test(value.generation) &&
    typeof value.slug === 'string' && !validateSessionSlug(value.slug) && value.publicUrl === INTERNET_QUEUE_ORIGIN + '/' + value.slug &&
    Number.isSafeInteger(value.expiresAt) && Number(value.expiresAt) > 0 && Number.isSafeInteger(value.pollAfterMs) && Number(value.pollAfterMs) >= 0 && Number(value.pollAfterMs) <= 20_000;
}
export function parseLiveQueueSavedState(value: unknown): LiveQueueSavedState {
  if (!object(value) || Object.keys(value).some(key => !['version', 'baseUrl', 'showId', 'deviceHash', 'active', 'admissionsOpen', 'slug', 'checkpoint', 'cleanup', 'reservation'].includes(key)) ||
      value.version !== 1 || value.baseUrl !== INTERNET_QUEUE_ORIGIN || typeof value.showId !== 'string' || !value.showId || value.showId.length > 200 ||
      /[\x00-\x1f\x7f]/.test(value.showId) || typeof value.deviceHash !== 'string' || !/^[a-f0-9]{64}$/.test(value.deviceHash) ||
      typeof value.active !== 'boolean' || typeof value.admissionsOpen !== 'boolean' || typeof value.slug !== 'string' || validateSessionSlug(value.slug)) throw new Error('Invalid private Live Queue recovery state.');
  if (value.reservation !== undefined && !validRoom(value.reservation)) throw new Error('Invalid private Live Queue reservation.');
  for (const key of ['checkpoint', 'cleanup'] as const) if (value[key] !== undefined) {
    const c = value[key];
    if (key === 'checkpoint' && !value.active || !object(c) || Object.keys(c).some(key => !['room', 'scopeId', 'roomEpoch', 'secret', 'attachment', 'recoverUntil', 'pending'].includes(key)) ||
        !validRoom(c.room) || c.room.slug !== value.slug || typeof c.scopeId !== 'string' || !/^relay-[0-9a-f-]{36}$/i.test(c.scopeId) ||
        typeof c.roomEpoch !== 'string' || !c.roomEpoch || c.roomEpoch.length > 200 || /[\x00-\x1f\x7f]/.test(c.roomEpoch) ||
        typeof c.secret !== 'string' || !secret.test(c.secret) || typeof c.attachment !== 'string' || !secret.test(c.attachment) ||
        !Number.isSafeInteger(c.recoverUntil) || Number(c.recoverUntil) <= 0 || Number(c.recoverUntil) > c.room.expiresAt ||
        c.pending !== undefined && (!object(c.pending) || !exact(c.pending, ['operationId', 'attachment']) ||
          typeof c.pending.operationId !== 'string' || !uuid.test(c.pending.operationId) || typeof c.pending.attachment !== 'string' || !secret.test(c.pending.attachment)))
      throw new Error('Invalid private Live Queue checkpoint.');
  }
  return value as LiveQueueSavedState;
}
function privateOwned(info: Stats): boolean {
  return process.platform === 'win32' || typeof process.getuid === 'function' && info.uid === process.getuid() && (info.mode & 0o077) === 0;
}
/** Atomic, flushed, bounded writes; a failed terminal write must stop cleanup, not resurrect intent. */
export class LiveQueueRecoveryFile {
  constructor(private readonly file: string) { if (!isAbsolute(file)) throw new Error('Recovery storage needs an absolute private path.'); }
  remove(): void {
    try {
      const target = lstatSync(this.file);
      if (!target.isFile() || !privateOwned(target)) throw new Error('Recovery storage must be private.');
      unlinkSync(this.file);
      if (process.platform !== 'win32') { const fd = openSync(dirname(this.file), constants.O_RDONLY); try { fsyncSync(fd); } finally { closeSync(fd); } }
    } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
  }
  read(): LiveQueueSavedState | undefined {
    let named: Stats;
    try { named = lstatSync(this.file); } catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined; throw error; }
    if (!named.isFile() || !privateOwned(named) || named.size < 1 || named.size > 4096) throw new Error('Live Queue recovery storage must be private.');
    const fd = openSync(this.file, process.platform === 'win32' ? constants.O_RDONLY : constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const opened = fstatSync(fd);
      if (!opened.isFile() || !privateOwned(opened) || opened.dev !== named.dev || opened.ino !== named.ino || opened.size !== named.size ||
          opened.mtimeMs !== named.mtimeMs || opened.ctimeMs !== named.ctimeMs) throw new Error('Recovery storage changed.');
      const data = readFileSync(fd), after = fstatSync(fd), current = lstatSync(this.file);
      if (data.length !== named.size || data.length > 4096 || after.mtimeMs !== opened.mtimeMs || after.ctimeMs !== opened.ctimeMs ||
          current.dev !== opened.dev || current.ino !== opened.ino || current.mtimeMs !== opened.mtimeMs || current.ctimeMs !== opened.ctimeMs ||
          !current.isFile() || !privateOwned(current)) throw new Error('Recovery storage changed.');
      return parseLiveQueueSavedState(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(data)));
    } finally { closeSync(fd); }
  }
  write(state: LiveQueueSavedState): void {
    const data = JSON.stringify(parseLiveQueueSavedState(state));
    if (Buffer.byteLength(data) > 4096) throw new Error('Recovery storage exceeds its limit.');
    const directory = dirname(this.file), parent = lstatSync(directory);
    if (!parent.isDirectory() || parent.isSymbolicLink() || process.platform !== 'win32' &&
        (parent.uid !== process.getuid?.() || (parent.mode & 0o022) !== 0)) throw new Error('Recovery storage directory is not protected.');
    try { const target = lstatSync(this.file); if (!target.isFile() || !privateOwned(target)) throw new Error('Recovery storage must be private.'); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
    const temporary = join(directory, '.live-queue-recovery-' + randomUUID());
    try {
      writeFileSync(temporary, data, { flag: 'wx', mode: 0o600, flush: true });
      renameSync(temporary, this.file);
      if (process.platform !== 'win32') { const fd = openSync(directory, constants.O_RDONLY); try { fsyncSync(fd); } finally { closeSync(fd); } }
    } finally { try { unlinkSync(temporary); } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; } }
  }
}
