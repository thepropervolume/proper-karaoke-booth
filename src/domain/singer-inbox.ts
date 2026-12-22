/** A host must negotiate this field and project only the authenticated singer's inbox. */
import { isProfileSlug } from './room-profile-links';
export const SINGER_INBOX_HEADER = 'x-tpv-singer-inbox';
export const SINGER_INBOX_HOST_HEADER = 'x-tpv-singer-inbox-host';
export const MAX_SINGER_INBOX_EVENTS = 60;
export const SINGER_INBOX_ID = /^[a-f0-9]{64}$/;

const HOST_KINDS = ['offer-received', 'offer-accepted', 'offer-declined', 'dj-alert', 'system'] as const;
export type SingerInboxHostKind = typeof HOST_KINDS[number];
export type SingerInboxKind = SingerInboxHostKind | 'my-turn' | 'favorite-room' | 'nearby-room' | 'request-ready' | 'playback-deferral' | 'request-update';
export type SingerInboxActor = { name: string; profileSlug: string; message: string };
export type SingerInboxEvent = { id: string; kind: SingerInboxHostKind; body: string; createdAt: number; actor?: SingerInboxActor };
export type DjDirectAlert = { commandId: string; target: string | null; body: string };
export type DjAlertRecipient = { singerId: string; name: string; roomLabel: string };
export type DjDirectAlertContext = { contextId: string; recipients: DjAlertRecipient[] };
export type DjDirectAlertDispatch = DjDirectAlert & { contextId: string };
export type DjDirectAlertRoomReceipt = { roomLabel: string; status: 'persisted'; recipients: number } |
  { roomLabel: string; status: 'failed'; message: string; retryable: boolean };
export type DjDirectAlertReceipt = { rooms: DjDirectAlertRoomReceipt[] };

export const isSingerInboxHostKind = (value: unknown): value is SingerInboxHostKind =>
  HOST_KINDS.some(kind => kind === value);
export const isSingerInboxKind = (value: unknown): value is SingerInboxKind =>
  isSingerInboxHostKind(value) || ['my-turn', 'favorite-room', 'nearby-room', 'request-ready', 'playback-deferral', 'request-update'].some(kind => kind === value);
export const isSingerInboxText = (value: unknown, limit = 300): value is string =>
  typeof value === 'string' && value.length <= limit && !!value.trim() && !/[\u0000-\u001f\u007f\ufffd]/u.test(value);
export const isSingerInboxTimestamp = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= 8_640_000_000_000_000;
export const isSingerOfferNotice = (kind: unknown): boolean =>
  kind === 'offer-received' || kind === 'offer-accepted' || kind === 'offer-declined';
export function parseSingerInboxActor(value: unknown): SingerInboxActor | null {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      Object.keys(value).sort().join(',') !== 'message,name,profileSlug') return null;
  const actor = value as Record<string, unknown>;
  if (!isSingerInboxText(actor.name, 100) || !isProfileSlug(actor.profileSlug) || !isSingerInboxText(actor.message)) return null;
  return { name: actor.name, profileSlug: actor.profileSlug, message: actor.message };
}

export function parseDjDirectAlert(input: unknown): DjDirectAlert | null {
  if (!input || typeof input !== 'object' || Array.isArray(input) ||
      Object.keys(input).sort().join(',') !== 'body,commandId,target') return null;
  const value = input as Record<string, unknown>;
  const id = (item: unknown): item is string => typeof item === 'string' && /^[A-Za-z0-9_-]{8,128}$/.test(item);
  if (!id(value.commandId) || (value.target !== null && !id(value.target)) || !isSingerInboxText(value.body)) return null;
  return { commandId: value.commandId, target: value.target, body: value.body.trim() };
}

/** Strict allowlist. IDs are opaque event digests, never account or singer IDs. */
export function parseSingerInboxEvents(value: unknown, includePublicActor = true): SingerInboxEvent[] | null {
  if (!Array.isArray(value) || value.length > MAX_SINGER_INBOX_EVENTS) return null;
  const events: SingerInboxEvent[] = [], ids = new Set<string>();
  for (const item of value) {
    if (!item || typeof item !== 'object' || Array.isArray(item) ||
        Object.keys(item).sort().join(',') !== (includePublicActor && Object.hasOwn(item, 'actor') ? 'actor,body,createdAt,id,kind' : 'body,createdAt,id,kind') ||
        typeof item.id !== 'string' || !SINGER_INBOX_ID.test(item.id) || ids.has(item.id) ||
        !isSingerInboxHostKind(item.kind) || !isSingerInboxText(item.body) || !isSingerInboxTimestamp(item.createdAt)) return null;
    const actor = item.actor === undefined ? undefined : isSingerOfferNotice(item.kind) && parseSingerInboxActor(item.actor);
    if (actor === null || actor === false) return null;
    ids.add(item.id);
    events.push({ id: item.id, kind: item.kind, body: item.body, createdAt: item.createdAt, ...(actor && { actor }) });
  }
  return events;
}

export function singerInboxTitle(kind: SingerInboxKind): string {
  switch (kind) {
    case 'offer-received': return 'Song Request Received';
    case 'offer-accepted': return 'Song Request Accepted';
    case 'offer-declined': return 'Song Request Declined';
    case 'dj-alert': return 'DJ Direct Alert';
    case 'system': return 'KaraBooth Notice';
    case 'my-turn': return 'Your Turn Is Coming Up';
    case 'favorite-room': return 'Favorite Room Open';
    case 'nearby-room': return 'Karaoke Room Nearby';
    case 'request-ready': return 'Song Request Available';
    case 'playback-deferral': return 'Song Moved Later';
    case 'request-update': return 'Song Request Update';
  }
}
