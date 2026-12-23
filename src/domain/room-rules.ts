export const ROOM_RULES_VERSION = '2026-12-14';
export const ROOM_RULES_CLIENT_HEADER = 'x-tpv-room-rules';
export const ROOM_RULES_ACCEPTED_HEADER = 'x-tpv-room-rules-accepted';
export const ROOM_RULES_HOST_HEADER = 'x-tpv-room-rules-host';

export type GuestRoomRules = { version: string; acceptedAt: number | null };

export function isRoomRulesVersion(value: unknown): value is string {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);
}

export function parseGuestRoomRules(value: unknown): GuestRoomRules | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const { version, acceptedAt } = value as Record<string, unknown>;
  if (!isRoomRulesVersion(version) || acceptedAt !== null &&
      (typeof acceptedAt !== 'number' || !Number.isSafeInteger(acceptedAt) || acceptedAt < 0)) return null;
  return { version, acceptedAt };
}
