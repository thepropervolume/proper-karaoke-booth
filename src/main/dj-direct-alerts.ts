import { createHash, randomUUID } from 'node:crypto';
import { parseDjDirectAlert, type DjAlertRecipient, type DjDirectAlert, type DjDirectAlertContext,
  type DjDirectAlertDispatch, type DjDirectAlertReceipt, type DjDirectAlertRoomReceipt } from '../domain/singer-inbox';

export type DjAlertRoom = {
  key: string;
  label: string;
  available: boolean;
  guests: readonly { singerId: string; name: string }[];
  send(alert: DjDirectAlert): number;
};
type RoomSelection = { key: string; label: string; singerIds: Set<string> };
type DraftContext = { rooms: RoomSelection[]; expires: number };
type Dispatch = { fingerprint: string; intended: RoomSelection[]; receipts: Map<string, DjDirectAlertRoomReceipt>; expires: number };
const CONTEXT_TTL = 30 * 60_000;
const MAX_CONTEXTS = 32;
const MAX_DISPATCHES = 1000;

/** Renderer drafts are bound to the actual room generations seen at open. The host's
 * per-room durable receipt is authoritative, and the dispatcher remembers confirmed
 * scopes even if that room or its recipients subsequently leave. */
export class DjAlertDispatcher {
  private readonly contexts = new Map<string, DraftContext>();
  private readonly dispatches = new Map<string, Dispatch>();

  constructor(private readonly currentRooms: () => readonly DjAlertRoom[], private readonly now = Date.now) {}

  private prune() {
    const at = this.now();
    for (const [id, context] of this.contexts) if (context.expires <= at) this.contexts.delete(id);
    for (const [id, dispatch] of this.dispatches) if (dispatch.expires <= at) this.dispatches.delete(id);
  }

  context(): DjDirectAlertContext {
    this.prune();
    const contextId = randomUUID(), recipients = new Map<string, DjAlertRecipient>(), rooms: RoomSelection[] = [];
    for (const room of this.currentRooms()) {
      if (!room.available || !room.guests.length) continue;
      rooms.push({ key: room.key, label: room.label, singerIds: new Set(room.guests.map(guest => guest.singerId)) });
      for (const guest of room.guests) {
        const previous = recipients.get(guest.singerId);
        recipients.set(guest.singerId, { singerId: guest.singerId, name: guest.name,
          roomLabel: previous ? previous.roomLabel + ' and ' + room.label : room.label });
      }
    }
    while (this.contexts.size >= MAX_CONTEXTS) this.contexts.delete(this.contexts.keys().next().value!);
    this.contexts.set(contextId, { rooms, expires: this.now() + CONTEXT_TTL });
    return { contextId, recipients: [...recipients.values()] };
  }

  send(input: unknown): DjDirectAlertReceipt {
    if (!input || typeof input !== 'object' || Array.isArray(input) ||
        Object.keys(input).sort().join(',') !== 'body,commandId,contextId,target')
      throw new Error('Choose the recipients for this alert again.');
    const value = input as DjDirectAlertDispatch;
    const alert = parseDjDirectAlert({ commandId: value.commandId, target: value.target, body: value.body });
    if (!alert || typeof value.contextId !== 'string') throw new Error('Enter a valid DJ message of up to 300 characters.');
    const fingerprint = createHash('sha256').update(JSON.stringify([value.contextId, alert.target, alert.body])).digest('hex');
    let dispatch = this.dispatches.get(alert.commandId);
    if (dispatch && dispatch.expires <= this.now()) { this.dispatches.delete(alert.commandId); dispatch = undefined; }
    if (dispatch && dispatch.fingerprint !== fingerprint) throw new Error('This alert ID was already used.');
    if (!dispatch) {
      const context = this.contexts.get(value.contextId);
      if (!context || context.expires <= this.now()) throw new Error('The recipient list expired. Close and reopen DJ Direct Alerts.');
      const intended = context.rooms.filter(room => alert.target === null || room.singerIds.has(alert.target));
      if (!intended.length) throw new Error('No matching singers were selected.');
      this.prune();
      while (this.dispatches.size >= MAX_DISPATCHES) this.dispatches.delete(this.dispatches.keys().next().value!);
      dispatch = { fingerprint, intended, receipts: new Map(), expires: this.now() + CONTEXT_TTL };
      this.dispatches.set(alert.commandId, dispatch);
    }
    let rooms: Map<string, DjAlertRoom> | undefined;
    try { rooms = new Map(this.currentRooms().map(room => [room.key, room])); }
    catch { /* A temporary status failure must not hide previously saved receipts. */ }
    for (const intended of dispatch.intended) {
      const previous = dispatch.receipts.get(intended.key);
      if (previous?.status === 'persisted' || (previous?.status === 'failed' && !previous.retryable)) continue;
      if (!rooms) {
        dispatch.receipts.set(intended.key, { roomLabel: intended.label, status: 'failed', retryable: true,
          message: 'The room status could not be confirmed. Try again.' });
        continue;
      }
      const room = rooms.get(intended.key);
      if (!room) {
        dispatch.receipts.set(intended.key, { roomLabel: intended.label, status: 'failed', retryable: false,
          message: 'This room ended or was replaced. Open a new alert to choose the current room.' });
        continue;
      }
      if (!room.available) {
        dispatch.receipts.set(intended.key, { roomLabel: intended.label, status: 'failed', retryable: true,
          message: 'This room is temporarily unavailable. Try again when it reconnects.' });
        continue;
      }
      try {
        // Do not filter by the current recipient list here: a replay must ask the
        // same durable room receipt even when its original recipient has left.
        const recipients = room.send(alert);
        dispatch.receipts.set(intended.key, { roomLabel: intended.label, status: 'persisted', recipients });
      } catch (reason) {
        dispatch.receipts.set(intended.key, { roomLabel: intended.label, status: 'failed', retryable: true,
          message: reason instanceof Error ? reason.message : 'The room could not confirm the alert. Try again.' });
      }
    }
    return { rooms: dispatch.intended.map(room => dispatch!.receipts.get(room.key)!) };
  }
}
