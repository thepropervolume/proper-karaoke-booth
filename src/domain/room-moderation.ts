import { isProfileSlug } from './room-profile-links';

export const ROOM_REPORT_REASONS = {
  harassment: 'Harassment or bullying',
  threats: 'Threats or hate',
  inappropriate: 'Inappropriate content',
  spam: 'Spam',
  other: 'Other',
} as const;

export const MAX_MODERATION_MEMBERS = 200;
export const MAX_MODERATION_PHOTOS = 12;
/** Authenticated host polls opt in before the relay can forward moderation. */
export const ROOM_MODERATION_HOST_HEADER = 'x-tpv-room-moderation';

export type RoomReportReason = keyof typeof ROOM_REPORT_REASONS;
export type RoomReportTarget = { kind: 'singer' | 'offer' | 'photo'; id: string };
export type RoomModerationMember = { id: string; name: string; profileSlug?: string };
export type RoomModerationPhoto = RoomModerationMember & { displayedAt: number };
export type RoomModerationView = {
  members: RoomModerationMember[];
  blocked: RoomModerationMember[];
  photos: RoomModerationPhoto[];
};

type CommandIdentity = { commandId: string; showId: string; hostEpoch: string };
export type RoomModerationCommand = CommandIdentity & (
  | { action: 'report'; target: RoomReportTarget; reason: RoomReportReason }
  | { action: 'block' | 'unblock'; singerId: string }
);
export type RoomModerationReply = { view: RoomModerationView; receipt?: { id: string } };

/** Private host projection. Never use it as a response to a singer. */
export type RoomModerationReport = {
  id: string;
  createdAt: number;
  target: RoomReportTarget;
  reason: RoomReportReason;
  reporterName: string;
  subjectName: string;
  status: 'open' | 'resolved';
  resolvedAt?: number;
};

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function exact(value: Record<string, unknown>, fields: string[]): boolean {
  return Object.keys(value).length === fields.length && fields.every(field => Object.hasOwn(value, field));
}

function id(value: unknown, max = 128): value is string {
  return typeof value === 'string' && value.length >= 8 && value.length <= max && /^[a-z0-9_-]+$/i.test(value);
}

export function isRoomReportReason(value: unknown): value is RoomReportReason {
  return typeof value === 'string' && Object.hasOwn(ROOM_REPORT_REASONS, value);
}

export function parseRoomModerationCommand(value: unknown): RoomModerationCommand | null {
  if (!record(value) || !id(value.commandId) || !id(value.showId) || !id(value.hostEpoch)) return null;
  const fields = ['commandId', 'showId', 'hostEpoch', 'action'];
  const identity = { commandId: value.commandId, showId: value.showId, hostEpoch: value.hostEpoch };
  if ((value.action === 'block' || value.action === 'unblock') && exact(value, [...fields, 'singerId']) && id(value.singerId)) {
    return { ...identity, action: value.action, singerId: value.singerId };
  }
  if (value.action !== 'report' || !exact(value, [...fields, 'target', 'reason']) || !isRoomReportReason(value.reason) ||
      !record(value.target) || !exact(value.target, ['kind', 'id'])) return null;
  const { kind, id: targetId } = value.target;
  if ((kind !== 'singer' && kind !== 'offer' && kind !== 'photo') || !id(targetId, kind === 'singer' ? 128 : 300)) return null;
  return { ...identity, action: 'report', target: { kind, id: targetId }, reason: value.reason };
}

function validName(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 100 && !!value.trim() && !/[\x00-\x1f\x7f\ufffd]/u.test(value);
}

function parseMembers(value: unknown, includeProfileLinks = false): RoomModerationMember[] | null {
  if (!Array.isArray(value) || value.length > MAX_MODERATION_MEMBERS) return null;
  const rows: RoomModerationMember[] = [];
  const seen = new Set<string>();
  for (const item of value) {
    if (!record(item) || !exact(item, ['id', 'name', ...(Object.hasOwn(item, 'profileSlug') ? ['profileSlug'] : [])]) || !id(item.id) || seen.has(item.id) || !validName(item.name) || includeProfileLinks && item.profileSlug !== undefined && !isProfileSlug(item.profileSlug)) return null;
    seen.add(item.id);
    rows.push({ id: item.id, name: item.name, ...(includeProfileLinks && isProfileSlug(item.profileSlug) && { profileSlug: item.profileSlug }) });
  }
  return rows;
}

function parsePhotos(value: unknown): RoomModerationPhoto[] | null {
  if (!Array.isArray(value) || value.length > MAX_MODERATION_PHOTOS) return null;
  const photos: RoomModerationPhoto[] = [];
  const seen = new Set<string>();
  for (const photo of value) {
    if (!record(photo) || !exact(photo, ['id', 'name', 'displayedAt']) || !id(photo.id, 300) || seen.has(photo.id) ||
        !validName(photo.name) || typeof photo.displayedAt !== 'number' || !Number.isSafeInteger(photo.displayedAt) ||
        photo.displayedAt < 0 || photo.displayedAt > 8.64e15) return null;
    seen.add(photo.id);
    photos.push({ id: photo.id, name: photo.name, displayedAt: photo.displayedAt });
  }
  return photos;
}

export function parseRoomModerationReply(value: unknown, includeProfileLinks = true): RoomModerationReply | null {
  if (!record(value) || !record(value.view) || !exact(value.view, ['members', 'blocked', 'photos'])) return null;
  const hasReceipt = Object.hasOwn(value, 'receipt');
  if (!exact(value, hasReceipt ? ['view', 'receipt'] : ['view'])) return null;
  const members = parseMembers(value.view.members, includeProfileLinks);
  const blocked = parseMembers(value.view.blocked);
  const photos = parsePhotos(value.view.photos);
  if (!members || !blocked || !photos) return null;
  const view = { members, blocked, photos };
  if (!hasReceipt) return { view };
  const { receipt } = value;
  return record(receipt) && exact(receipt, ['id']) && id(receipt.id) ? { view, receipt: { id: receipt.id } } : null;
}
