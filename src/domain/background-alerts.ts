export const BACKGROUND_ALERTS_HEADER = 'x-tpv-background-alerts';
export const BACKGROUND_TURN_HEADER = 'x-tpv-background-turn';
export const BACKGROUND_INBOX_HEADER = 'x-tpv-background-inbox';
export const BACKGROUND_INBOX_MEMBERSHIP_HEADER = 'x-tpv-background-inbox-membership';
export const BACKGROUND_ALERT_TTL_SECONDS = 45;
export const PUSH_INSTALLATION = /^[A-Za-z0-9_-]{43}$/;
const DIGEST = /^[a-f0-9]{64}$/;

export type PushPlatform = 'ios' | 'android';
export type InboxPushKind = 'offer-received' | 'offer-accepted' | 'offer-declined' | 'dj-alert' | 'system';
export type PushAlertKind = 'favorite-room' | 'my-turn' | InboxPushKind;
export type PushChoices = { favoriteRooms: boolean; myTurn: boolean; songRequests?: boolean; djAlerts?: boolean };
export const hasPushChoices = (value: PushChoices) => !!(value.favoriteRooms || value.myTurn || value.songRequests || value.djAlerts);
export type PushRegistration = PushChoices & { installationId: string; ownerKey: string; platform: PushPlatform; deviceToken: string };
export type BackgroundTurn = { event: string; participants: string[] };
export type PushDelivery = { platform: PushPlatform; deviceToken: string; kind: PushAlertKind; eventKey: string; ownerKey?: string };
export type BackgroundInboxEvent = { eventKey: string; kind: InboxPushKind; participants: string[] };
export type BackgroundInboxMembership = { sequence: number; participants: string[] };

const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
export const isPushPlatform = (value: unknown): value is PushPlatform => value === 'ios' || value === 'android';
export const isInboxPushKind = (value: unknown): value is InboxPushKind => ['offer-received','offer-accepted','offer-declined','dj-alert','system'].some(kind => kind === value);
export const isPushKind = (value: unknown): value is PushAlertKind => value === 'favorite-room' || value === 'my-turn' || isInboxPushKind(value);
export function isPushDeviceToken(platform: PushPlatform, token: unknown): token is string {
  return typeof token === 'string' && (platform === 'ios' ? /^(?:[a-f0-9]{2}){16,128}$/i.test(token)
    : /^[A-Za-z0-9_:.~-]{16,512}$/.test(token));
}
export function parsePushRegistration(value: unknown): PushRegistration | null {
  if (!record(value) || Object.keys(value).some(key => !['deviceToken','favoriteRooms','installationId','myTurn','ownerKey','platform','songRequests','djAlerts'].includes(key)) ||
      typeof value.installationId !== 'string' || !PUSH_INSTALLATION.test(value.installationId) ||
      typeof value.ownerKey !== 'string' || !DIGEST.test(value.ownerKey) ||
      !isPushPlatform(value.platform) || !isPushDeviceToken(value.platform, value.deviceToken) ||
      typeof value.favoriteRooms !== 'boolean' || typeof value.myTurn !== 'boolean' ||
      (value.songRequests !== undefined && typeof value.songRequests !== 'boolean') ||
      (value.djAlerts !== undefined && typeof value.djAlerts !== 'boolean') ||
      !value.favoriteRooms && !value.myTurn && value.songRequests !== true && value.djAlerts !== true) return null;
  return { installationId: value.installationId, ownerKey: value.ownerKey, platform: value.platform,
    deviceToken: value.platform === 'ios' ? value.deviceToken.toLowerCase() : value.deviceToken,
    favoriteRooms: value.favoriteRooms, myTurn: value.myTurn,
    ...(value.songRequests === undefined ? {} : { songRequests: value.songRequests }),
    ...(value.djAlerts === undefined ? {} : { djAlerts: value.djAlerts }) };
}

/** Authenticated owner message contains only event digests and generation-bound participant digests. */
export function parseBackgroundInboxEvents(value: unknown): BackgroundInboxEvent[] | null {
  if (!Array.isArray(value) || value.length > 50) return null;
  const output: BackgroundInboxEvent[] = [], ids = new Set<string>();
  let recipients = 0;
  for (const item of value) {
    if (!record(item) || Object.keys(item).sort().join(',') !== 'eventKey,kind,participants' ||
        typeof item.eventKey !== 'string' || !DIGEST.test(item.eventKey) || ids.has(item.eventKey) ||
        !isInboxPushKind(item.kind) || !Array.isArray(item.participants) || !item.participants.length || item.participants.length > 200 ||
        item.participants.some(participant => typeof participant !== 'string' || !DIGEST.test(participant)) ||
        new Set(item.participants).size !== item.participants.length) return null;
    recipients += item.participants.length;
    if (recipients > 500) return null;
    ids.add(item.eventKey);
    output.push({ eventKey: item.eventKey, kind: item.kind, participants: item.participants });
  }
  return output;
}

export function parseBackgroundInboxMembership(value: unknown): BackgroundInboxMembership | null {
  if (!record(value) || Object.keys(value).sort().join(',') !== 'participants,sequence' ||
      !Number.isSafeInteger(value.sequence) || (value.sequence as number) < 1 ||
      !Array.isArray(value.participants) || value.participants.length > 200 ||
      value.participants.some(participant => typeof participant !== 'string' || !DIGEST.test(participant)) ||
      new Set(value.participants).size !== value.participants.length) return null;
  return { sequence: value.sequence as number, participants: value.participants };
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
  if (!record(value) || !['deviceToken,eventKey,kind,platform', 'deviceToken,eventKey,kind,ownerKey,platform'].includes(Object.keys(value).sort().join(',')) ||
      !isPushPlatform(value.platform) || !isPushDeviceToken(value.platform, value.deviceToken) ||
      !isPushKind(value.kind) || typeof value.eventKey !== 'string' || !DIGEST.test(value.eventKey) ||
      value.ownerKey !== undefined && (typeof value.ownerKey !== 'string' || !DIGEST.test(value.ownerKey))) return null;
  return { platform: value.platform, deviceToken: value.deviceToken, kind: value.kind, eventKey: value.eventKey,
    ...(value.ownerKey ? { ownerKey: value.ownerKey } : {}) };
}

export function pushAlertMessage(kind: PushAlertKind): { title: string; body: string } {
  if (kind === 'offer-received') return { title: 'New song request', body: 'Open KaraBooth to see the request.' };
  if (kind === 'offer-accepted') return { title: 'Song request accepted', body: 'Open KaraBooth to see the update.' };
  if (kind === 'offer-declined') return { title: 'Song request declined', body: 'Open KaraBooth to see the update.' };
  if (kind === 'dj-alert') return { title: 'DJ Direct Alert', body: 'Open KaraBooth to read the DJ’s message.' };
  if (kind === 'system') return { title: 'KaraBooth Notice', body: 'Open KaraBooth to see the notice.' };
  return kind === 'favorite-room'
    ? { title: 'A favorite room is open', body: 'Open KaraBooth to see your favorite rooms.' }
    : { title: 'Your karaoke turn is coming up', body: 'Open KaraBooth to check the current queue.' };
}
