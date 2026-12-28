import { validateSessionSlug, validSessionLink, type InternetSessionStatus } from '../remote/internet-session-control';
import { ControlError } from './protocol';

export const CONTROL_ROOM_ACTIONS = ['start', 'stop', 'toggle', 'resume'] as const;
export type ControlRoomAction = { action: 'start'; slug?: string } | { action: 'stop' | 'toggle' | 'resume' };
export type ControlRoomStatus = ReturnType<typeof projectControlRoom>;

/** No guests, device identifiers or authenticated screen URLs cross this API. */
export function projectControlRoom(status: InternetSessionStatus) {
  return {
    available: status.available,
    state: status.state,
    suggestedSlug: status.suggestedSlug,
    slug: status.slug,
    joinUrl: validSessionLink(status.joinUrl, status.slug) ? status.joinUrl : null,
    message: status.message,
    recoveryAvailable: status.recoveryAvailable === true,
    recoveryExpiresAt: typeof status.recoveryExpiresAt === 'number' && Number.isSafeInteger(status.recoveryExpiresAt) &&
      status.recoveryExpiresAt > 0 ? status.recoveryExpiresAt : null,
  };
}

export function parseControlRoomAction(value: unknown): ControlRoomAction {
  if (value && typeof value === 'object' && !Array.isArray(value) && 'action' in value) {
    const keys = Object.keys(value);
    if (value.action === 'start' && keys.length === 1) return { action: 'start' };
    if (value.action === 'start' && keys.length === 2 && 'slug' in value && typeof value.slug === 'string' && !validateSessionSlug(value.slug))
      return { action: 'start', slug: value.slug };
    if ((value.action === 'stop' || value.action === 'toggle' || value.action === 'resume') && keys.length === 1) return { action: value.action };
  }
  throw new ControlError('invalid-request', 'Choose start with an optional room code, stop, toggle or resume.');
}
