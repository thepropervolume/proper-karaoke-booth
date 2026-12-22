import type { BackgroundInboxEvent, BackgroundTurn, PushAlertKind, PushDelivery, PushRegistration } from '../domain/background-alerts';
import { BACKGROUND_ALERT_TTL_SECONDS } from '../domain/background-alerts';
import { favoritePushEvent, generationParticipant, sha256 } from './push-identifiers';

export type PushRoom = { roomId: string; generation: string; slug: string; expiresAt: number };
export type PushEvent = { room: PushRoom; kind: PushAlertKind; eventKey: string; participants: string[] };
export type PushRecipient = PushDelivery & { installationHash: string; tokenHash: string };
export interface BackgroundPushStore {
  register(sessionHash: string, registration: PushRegistration, now: number): Promise<boolean>;
  unregister(sessionHash: string, installationId: string): Promise<void>;
  recipients(event: PushEvent, after: string, now: number): Promise<string[]>;
  claim(installationHash: string, event: PushEvent, now: number): Promise<PushRecipient | null>;
  stillEligible(installationHash: string, tokenHash: string, event: PushEvent, now: number): Promise<boolean>;
  discard(installationHash: string, tokenHash: string): Promise<void>;
}
export type PushProvider = (delivery: PushDelivery) => Promise<'sent' | 'gone'>;
type Observed = { room: PushRoom; deadline: number; turn: string | null; admitted: Set<string>; inbox: Map<string, Set<string>> };
type Pending = { event: PushEvent; deadline: number };
const MAX_ROOMS = 250, MAX_PENDING = 500, PAGE = 128;

/** Host heartbeats publish only event digests. Provider work never blocks host polls or guest commands. */
export class BackgroundAlerts {
  private readonly rooms = new Map<string, Observed>();
  private readonly pending: Pending[] = [];
  private running = 0;
  private stopped = false;

  constructor(readonly store: BackgroundPushStore, private readonly provider: PushProvider,
    private readonly verify: (room: PushRoom) => Promise<boolean>, private readonly now = Date.now) {}

  observe(room: PushRoom, turn: BackgroundTurn | null | undefined): void {
    if (this.stopped || room.expiresAt <= this.now()) return;
    const now = this.now(), key = room.roomId + ':' + room.generation;
    for (const [id, observed] of this.rooms) if (observed.room.expiresAt <= now) this.rooms.delete(id);
    if (!this.rooms.has(key) && this.rooms.size >= MAX_ROOMS) return;
    const prior = this.rooms.get(key), deadline = Math.min(now + BACKGROUND_ALERT_TTL_SECONDS * 1000, room.expiresAt);
    const admitted = prior?.admitted ?? new Set<string>();
    const participants = turn?.participants.filter(participant => admitted.has(participant)).sort() ?? [];
    const scopedEvent = turn ? sha256('tpv-push-event-v1:' + key + ':' + turn.event) : null;
    const turnKey = scopedEvent && participants.length ? [scopedEvent, ...participants].join(',') : null;
    this.rooms.set(key, { room, deadline, turn: turnKey, admitted, inbox: prior?.inbox ?? new Map() });
    if (!prior) this.enqueue({ event: { room, kind: 'favorite-room', eventKey: favoritePushEvent(room.roomId, room.generation), participants: [] }, deadline });
    if (scopedEvent && turnKey && prior?.turn !== turnKey) this.enqueue({ event: { room, kind: 'my-turn', eventKey: scopedEvent, participants }, deadline });
  }
  observeInbox(room: PushRoom, events: readonly BackgroundInboxEvent[]): void {
    const seen = this.rooms.get(room.roomId + ':' + room.generation), now = this.now();
    if (this.stopped || !seen || now >= seen.deadline || room.expiresAt <= now) return;
    for (const event of events) {
      if (this.pending.length >= MAX_PENDING) break;
      const prior = seen.inbox.get(event.eventKey) ?? new Set<string>();
      const participants = event.participants.filter(participant => seen.admitted.has(participant) && !prior.has(participant));
      if (!participants.length) continue;
      participants.forEach(participant => prior.add(participant));
      seen.inbox.set(event.eventKey, prior);
      while (seen.inbox.size > 1000) seen.inbox.delete(seen.inbox.keys().next().value!);
      this.enqueue({ event: { ...event, room, participants }, deadline: Math.min(seen.deadline, room.expiresAt) });
    }
  }

  // Only the relay's successful authenticated guest join can authorize this target.
  admit(room: { roomId: string; generation: string }, accountKey: string): void {
    const seen = this.rooms.get(room.roomId + ':' + room.generation);
    if (seen && seen.admitted.size < 200 && seen.room.expiresAt > this.now())
      seen.admitted.add(generationParticipant(sha256('remote-singer-account:' + accountKey), room.generation));
  }

  pause(room: { roomId: string; generation: string }): void {
    const seen = this.rooms.get(room.roomId + ':' + room.generation);
    if (seen) { seen.deadline = this.now(); seen.turn = null; }
  }
  close(room: { roomId: string; generation: string }): void {
    this.rooms.delete(room.roomId + ':' + room.generation);
  }
  stop(): void {
    this.stopped = true;
    this.pending.length = 0;
    this.rooms.clear();
  }

  private current(item: Pending): boolean {
    const { event, deadline } = item, seen = this.rooms.get(event.room.roomId + ':' + event.room.generation);
    const now = this.now();
    return !this.stopped && !!seen && now < Math.min(deadline, seen.deadline) &&
      (event.kind !== 'my-turn' || seen.turn === [event.eventKey, ...event.participants].join(','));
  }

  private enqueue(item: Pending): void {
    if (this.pending.length >= MAX_PENDING) return;
    this.pending.push(item);
    this.pump();
  }
  private pump(): void {
    while (!this.stopped && this.running < 2 && this.pending.length) {
      const item = this.pending.shift()!;
      this.running++;
      void this.deliver(item).catch(() => {}).finally(() => { this.running--; this.pump(); });
    }
  }
  private async deliver(item: Pending): Promise<void> {
    if (!this.current(item) || !await this.verify(item.event.room)) return;
    let after = '';
    while (this.current(item)) {
      const ids = await this.store.recipients(item.event, after, this.now());
      for (let cursor = 0; cursor < ids.length && this.current(item); cursor += 4) {
        await Promise.all(ids.slice(cursor, cursor + 4).map(async installation => {
          if (!this.current(item) || !await this.verify(item.event.room).catch(() => false)) return;
          // The claim repeats membership, session and opt-in checks atomically. A lost send
          // receipt is deliberately not retried to avoid a second notification.
          const recipient = await this.store.claim(installation, item.event, this.now());
          if (!recipient || !this.current(item) || !await this.verify(item.event.room).catch(() => false) ||
              !await this.store.stillEligible(installation, recipient.tokenHash, item.event, this.now()) || !this.current(item)) return;
          const { platform, deviceToken, kind, eventKey, ownerKey } = recipient;
          try {
            if (await this.provider({ platform, deviceToken, kind, eventKey, ...(ownerKey ? { ownerKey } : {}) }) === 'gone')
              await this.store.discard(installation, recipient.tokenHash);
          } catch { /* Provider delivery is best effort and independent of live karaoke. */ }
        }));
      }
      if (!ids.length || ids.length < PAGE || ids.at(-1)! <= after) return;
      after = ids.at(-1)!;
    }
  }
}
