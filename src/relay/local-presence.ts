/** Expiring local-show presence only. No show contents or durable records. */
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { isRelayUuid } from './protocol';
import { RelayError } from './store';

export const LOCAL_PRESENCE_TTL_MS = 75_000;
const CAPACITY = 200;
const EXPORT_LIMIT = 100;
const MAX_TIMESTAMP = Date.UTC(10000, 0, 1) - 1 - LOCAL_PRESENCE_TTL_MS;
const SECRET = /^[A-Za-z0-9_-]{43}$/;
type Options = { now?: () => number };
type Entry = { ownerId: string; tokenHash: Buffer; id: string; expiresAt: number; lastContactAt: number | null };
export type LocalShowSession = { id: string; mode: 'local'; lastContactAt: string; expiresAt: string };
export type LocalShowSnapshot = { onlineCount: number; sessions: LocalShowSession[]; truncated: boolean };

/** Matches the existing device-proof owner mapping without issuing host access. */
export function deriveDeviceProofOwner(proof: string): string {
  if (typeof proof !== 'string' || !SECRET.test(proof)) throw new RelayError(400, 'invalid-device-proof');
  const digest = createHash('sha256').update('karabooth-room-device-v1\0').update(proof).digest('hex');
  return `f17e0001-${digest.slice(0, 4)}-4${digest.slice(4, 7)}-8${digest.slice(7, 10)}-${digest.slice(10, 22)}`;
}

export class LocalShowPresence {
  private readonly entries = new Map<string, Entry>();
  private readonly now: () => number;
  private lastMutationAt = -1;

  constructor(options: Options = {}) {
    this.now = options.now ?? Date.now;
  }

  private clock(value = this.now()): number {
    if (!Number.isSafeInteger(value) || value < 0 || value > MAX_TIMESTAMP || value < this.lastMutationAt)
      throw new RelayError(503, 'clock-unavailable');
    return value;
  }

  private authenticate(writer: string, now: number): Entry {
    if (typeof writer !== 'string' || !SECRET.test(writer)) throw new RelayError(401, 'presence-unauthorized');
    const digest = createHash('sha256').update(writer).digest();
    let match: Entry | undefined;
    for (const entry of this.entries.values()) if (timingSafeEqual(digest, entry.tokenHash)) match = entry;
    if (!match) throw new RelayError(401, 'presence-unauthorized');
    if (match.expiresAt <= now) {
      this.entries.delete(match.ownerId);
      this.lastMutationAt = now;
      throw new RelayError(401, 'presence-unauthorized');
    }
    return match;
  }

  /** Enrollment replaces the previous writer but is invisible until a heartbeat. */
  enroll(ownerId: string): { token: string; expiresAt: number } {
    if (!isRelayUuid(ownerId)) throw new RelayError(400, 'invalid-presence-owner');
    const now = this.clock();
    for (const [owner, entry] of this.entries) if (entry.expiresAt <= now) this.entries.delete(owner);
    if (this.entries.size >= CAPACITY && !this.entries.has(ownerId)) throw new RelayError(503, 'presence-capacity');
    const token = randomBytes(32).toString('base64url');
    const entry: Entry = { ownerId, tokenHash: createHash('sha256').update(token).digest(),
      id: randomBytes(18).toString('base64url'), expiresAt: now + LOCAL_PRESENCE_TTL_MS, lastContactAt: null };
    this.entries.set(ownerId, entry);
    this.lastMutationAt = now;
    return { token, expiresAt: entry.expiresAt };
  }

  heartbeat(writer: string): { ok: true; expiresAt: number } {
    const now = this.clock(), entry = this.authenticate(writer, now);
    entry.lastContactAt = now;
    entry.expiresAt = now + LOCAL_PRESENCE_TTL_MS;
    this.lastMutationAt = now;
    return { ok: true, expiresAt: entry.expiresAt };
  }

  close(writer: string): { ok: true } {
    const now = this.clock(), entry = this.authenticate(writer, now);
    this.entries.delete(entry.ownerId);
    this.lastMutationAt = now;
    return { ok: true };
  }

  /** Pure projection: reads neither renew nor remove entries, including expired ones. */
  snapshot(suppressedOwnerIds: ReadonlySet<string>, observedAt?: number): LocalShowSnapshot {
    const now = this.clock(observedAt);
    const sessions: LocalShowSession[] = [];
    let onlineCount = 0;
    for (const entry of this.entries.values()) {
      if (entry.lastContactAt === null || entry.lastContactAt > now || entry.expiresAt <= now || suppressedOwnerIds.has(entry.ownerId)) continue;
      onlineCount++;
      if (sessions.length < EXPORT_LIMIT) sessions.push({ id: entry.id, mode: 'local',
        lastContactAt: new Date(entry.lastContactAt).toISOString(), expiresAt: new Date(entry.expiresAt).toISOString() });
    }
    return { onlineCount, sessions, truncated: onlineCount > sessions.length };
  }
}
