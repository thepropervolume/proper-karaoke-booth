export const BACKGROUND_ALERTS_HEADER = 'x-tpv-background-alerts';
export const BACKGROUND_TURN_HEADER = 'x-tpv-background-turn';
export const BACKGROUND_ALERT_TTL_SECONDS = 45;
export const PUSH_INSTALLATION = /^[A-Za-z0-9_-]{43}$/;
const DIGEST = /^[a-f0-9]{64}$/;

export type PushPlatform = 'ios' | 'android';
export type PushAlertKind = 'favorite-room' | 'my-turn';
export type PushChoices = { favoriteRooms: boolean; myTurn: boolean };
export type PushRegistration = PushChoices & { installationId: string; ownerKey: string; platform: PushPlatform; deviceToken: string };
export type BackgroundTurn = { event: string; participants: string[] };
export type PushDelivery = { platform: PushPlatform; deviceToken: string; kind: PushAlertKind; eventKey: string };

const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
export const isPushPlatform = (value: unknown): value is PushPlatform => value === 'ios' || value === 'android';
export const isPushKind = (value: unknown): value is PushAlertKind => value === 'favorite-room' || value === 'my-turn';
export function isPushDeviceToken(platform: PushPlatform, token: unknown): token is string {
  return typeof token === 'string' && (platform === 'ios' ? /^(?:[a-f0-9]{2}){16,128}$/i.test(token)
    : /^[A-Za-z0-9_:.~-]{16,512}$/.test(token));
}
export function parsePushRegistration(value: unknown): PushRegistration | null {
  if (!record(value) || Object.keys(value).sort().join(',') !== 'deviceToken,favoriteRooms,installationId,myTurn,ownerKey,platform' ||
      typeof value.installationId !== 'string' || !PUSH_INSTALLATION.test(value.installationId) ||
      typeof value.ownerKey !== 'string' || !DIGEST.test(value.ownerKey) ||
      !isPushPlatform(value.platform) || !isPushDeviceToken(value.platform, value.deviceToken) ||
      typeof value.favoriteRooms !== 'boolean' || typeof value.myTurn !== 'boolean' ||
      !value.favoriteRooms && !value.myTurn) return null;
  return { installationId: value.installationId, ownerKey: value.ownerKey, platform: value.platform,
    deviceToken: value.platform === 'ios' ? value.deviceToken.toLowerCase() : value.deviceToken,
    favoriteRooms: value.favoriteRooms, myTurn: value.myTurn };
}

/** Only a host's negotiated heartbeat can describe the next request; no titles, ids or names travel here. */
export function encodeBackgroundTurn(value: BackgroundTurn | null): string {
  return value ? [value.event, ...value.participants].join(',') : 'none';
}
export function parseBackgroundTurn(value: unknown): BackgroundTurn | null | undefined {
  if (value === 'none') return null;
  if (typeof value !== 'string' || value.length > 7 * 65) return undefined;
  const [event, ...participants] = value.split(',');
  if (!DIGEST.test(event) || !participants.length || participants.length > 6 ||
      participants.some(item => !DIGEST.test(item)) || new Set(participants).size !== participants.length) return undefined;
  return { event, participants };
}
export function parsePushDelivery(value: unknown): PushDelivery | null {
  if (!record(value) || Object.keys(value).sort().join(',') !== 'deviceToken,eventKey,kind,platform' ||
      !isPushPlatform(value.platform) || !isPushDeviceToken(value.platform, value.deviceToken) ||
      !isPushKind(value.kind) || typeof value.eventKey !== 'string' || !DIGEST.test(value.eventKey)) return null;
  return { platform: value.platform, deviceToken: value.deviceToken, kind: value.kind, eventKey: value.eventKey };
}

export function pushAlertMessage(kind: PushAlertKind): { title: string; body: string } {
  return kind === 'favorite-room'
    ? { title: 'A favorite room is open', body: 'Open KaraBooth to see your favorite rooms.' }
    : { title: 'Your karaoke turn is coming up', body: 'Open KaraBooth to check the current queue.' };
}
