/** Bounded relay DTOs. File paths and provider credentials never travel on this wire. */
import { isCoHostAccountKey, isRoomEmailAction, parseCoHostCommand, projectCoHostReply } from '../domain/cohost';
import { isGuestRecordingId, isGuestSource, isGuestSourceList, isSubscribedCatalogSourceList } from '../domain/guest-sources';
import { MAX_PHOTO_BODY_BYTES, MAX_PHOTO_DATA_URL, validPhotoDataUrl } from '../domain/photo';
import { parseSongOfferBoard, parseSongOfferInput } from '../domain/song-offers';
import { parseRoomModerationCommand, parseRoomModerationReply } from '../domain/room-moderation';
import { projectGuestStage } from '../domain/guest-stage';
import { projectSongMetadata } from '../domain/guest-song-metadata';
import { isGuestCatalogVersion, parseGuestCatalogRequest } from '../domain/guest-catalog-search';
import type { Song } from '../remote/client';
import { isSingerRequestAdjustments } from '../shared/track-adjustments';
import { isRoomRulesVersion, parseGuestRoomRules } from '../domain/room-rules';
import { parseSingerInboxEvents } from '../domain/singer-inbox';
export const RELAY_OPERATIONS = ['admission', 'join', 'resume', 'snapshot', 'catalog', 'outcome', 'request', 'withdraw', 'availability', 'missing-request', 'applause', 'photo', 'song-offers', 'song-invitations', 'cohost', 'account-contact', 'moderation'] as const;
export type RelayOperation = typeof RELAY_OPERATIONS[number];
export const RESERVED_SLUGS = ['api', 'v1', 'assets', 'singer', 'healthz', 'admin', 'host', 'login', 'logout', 'account', 'settings', 'status', 'help', 'support', 'robots', 'favicon', 'app', 'mobile'] as const;
export const MAX_GUEST_BODY_BYTES = 8192;
export const MAX_GUEST_RESPONSE_BYTES = 2 * 1024 * 1024;
export const MAX_HOST_REPLY_BYTES = 2 * 1024 * 1024;
export const MAX_REPLY_BATCH = 8;
export const REQUEST_STATUSES = ['pending', 'accepted', 'staged', 'playing', 'completed', 'skipped', 'removed', 'rejected', 'withdrawn'] as const;
export const HOST_ATTACHMENT_HEADER = 'x-tpv-host-attachment';
export const HOST_RECOVERY_GRACE_MS = 15 * 60 * 1000;
export type HostRecoveryOpen = { version: 1; secret: string; attachment: string };
export type HostOpen = { slug: string; openId: string; recovery?: HostRecoveryOpen };
export type RoomIdentity = { roomId: string; generation: string };
export type HostRecover = RoomIdentity & { secret: string; attachment: string; previousAttachment: string; operationId: string };
export type HostRelease = RoomIdentity & { slug: string };
export type GuestRequest = { operation: RelayOperation; payload: Record<string, unknown>; session?: string };
export type GuestResponse = { status: 200 | 400 | 409; body: Record<string, unknown> | null;
  privateProfileLinks?: import('../domain/room-profile-links').RoomProfileMetadata };
export type HostReply = RoomIdentity & { responses: { requestId: string; status: 200 | 400 | 409; body: unknown }[] };

const BAD_TEXT = /[\x00-\x1f\x7f\ufffd]/u;
const record = (value: unknown): value is Record<string, unknown> => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
};
const exact = (value: Record<string, unknown>, fields: readonly string[]) => Object.keys(value).length === fields.length &&
  fields.every(field => Object.prototype.hasOwnProperty.call(value, field));
const integer = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0;
const text = (value: unknown, max: number, empty = false): value is string => typeof value === 'string' && value.length <= max &&
  (empty || value.trim().length > 0) && !BAD_TEXT.test(value);
const domainId = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9_-]{8,128}$/.test(value);
const requestId = (value: unknown): value is string => text(value, 500);
export const isRelaySecret = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9_-]{43}$/.test(value);
export const isRelayUuid = (value: unknown): value is string => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
export const isRelaySlug = (value: unknown): value is string => typeof value === 'string' &&
  /^[a-z0-9][a-z0-9-]{1,46}[a-z0-9]$/.test(value) && !(RESERVED_SLUGS as readonly string[]).includes(value);
const operation = (value: unknown): value is RelayOperation => typeof value === 'string' && (RELAY_OPERATIONS as readonly string[]).includes(value);

/** Validate structure before serializing, including direct callers outside HTTP JSON parsing. */
function boundedJson(value: unknown, maxBytes: number, maxString = 65_536): boolean {
  const seen = new Set<object>(); let nodes = 0;
  function visit(item: unknown, depth: number): boolean {
    if (++nodes > 20_000 || depth > 8) return false;
    if (item === null || typeof item === 'boolean') return true;
    if (typeof item === 'number') return Number.isFinite(item);
    if (typeof item === 'string') return item.length <= maxString;
    if (typeof item !== 'object' || seen.has(item)) return false;
    seen.add(item);
    if (Array.isArray(item)) return item.length <= 1024 && item.every(part => visit(part, depth + 1));
    if (!record(item)) return false;
    const keys = Object.keys(item);
    return keys.length <= 128 && keys.every(key => key.length <= 128 && !BAD_TEXT.test(key) && visit(item[key], depth + 1));
  }
  try { return visit(value, 0) && Buffer.byteLength(JSON.stringify(value), 'utf8') <= maxBytes; }
  catch { return false; }
}

export function parseHostOpen(input: unknown): HostOpen | null {
  try {
    if (!record(input) || !exact(input, Object.hasOwn(input, 'recovery') ? ['slug', 'openId', 'recovery'] : ['slug', 'openId']) ||
        !isRelaySlug(input.slug) || !isRelayUuid(input.openId)) return null;
    if (!Object.hasOwn(input, 'recovery')) return { slug: input.slug, openId: input.openId };
    const recovery = input.recovery;
    return record(recovery) && exact(recovery, ['version', 'secret', 'attachment']) && recovery.version === 1 &&
      isRelaySecret(recovery.secret) && isRelaySecret(recovery.attachment) && recovery.secret !== recovery.attachment
      ? { slug: input.slug, openId: input.openId, recovery: { version: 1, secret: recovery.secret, attachment: recovery.attachment } } : null;
  } catch { return null; }
}
export function parseHostRecover(input: unknown): HostRecover | null {
  try {
    if (!record(input) || !exact(input, ['roomId', 'generation', 'secret', 'attachment', 'previousAttachment', 'operationId']) ||
        !isRelayUuid(input.roomId) || !isRelayUuid(input.generation) || !isRelayUuid(input.operationId) ||
        !isRelaySecret(input.secret) || !isRelaySecret(input.attachment) || !isRelaySecret(input.previousAttachment) ||
        input.secret === input.attachment || input.secret === input.previousAttachment || input.attachment === input.previousAttachment) return null;
    return { roomId: input.roomId, generation: input.generation, secret: input.secret, attachment: input.attachment,
      previousAttachment: input.previousAttachment, operationId: input.operationId };
  } catch { return null; }
}
export function parseHostRelease(input: unknown): HostRelease | null {
  try {
    return record(input) && exact(input, ['roomId', 'generation', 'slug']) && isRelayUuid(input.roomId) &&
      isRelayUuid(input.generation) && isRelaySlug(input.slug)
      ? { roomId: input.roomId, generation: input.generation, slug: input.slug } : null;
  } catch { return null; }
}
export function parseRoomIdentity(input: unknown): RoomIdentity | null {
  try {
    return record(input) && exact(input, ['roomId', 'generation']) && isRelayUuid(input.roomId) && isRelayUuid(input.generation)
      ? { roomId: input.roomId, generation: input.generation } : null;
  } catch { return null; }
}

/** Mirrors the desktop guest API, with admission scoped by the public relay room. */
export function parseGuestRequest(op: unknown, input: unknown, session?: unknown, trustedGuestMetadata = false): GuestRequest | null {
  try {
    if (!operation(op) || !record(input) || !boundedJson(input, op === 'photo' ? MAX_PHOTO_BODY_BYTES : MAX_GUEST_BODY_BYTES,
      op === 'photo' ? MAX_PHOTO_DATA_URL : 65_536)) return null;
    const anonymous = op === 'admission' || op === 'join' || op === 'resume';
    if (anonymous ? session !== undefined && session !== null : !isRelaySecret(session)) return null;
    let payload: Record<string, unknown>;
    switch (op) {
      case 'cohost': {
        if (Object.keys(input).some(key => key !== 'accountKey' && key !== 'command' && key !== 'emailProof') ||
            (Object.hasOwn(input, 'accountKey') && !isCoHostAccountKey(input.accountKey)) ||
            (Object.hasOwn(input, 'emailProof') &&
              (!trustedGuestMetadata || !isCoHostAccountKey(input.accountKey) || !isCoHostAccountKey(input.emailProof)))) return null;
        const command = Object.hasOwn(input, 'command') ? parseCoHostCommand(input.command) : undefined;
        if (command === null) return null;
        payload = { ...(input.accountKey ? { accountKey: input.accountKey } : {}), ...(command ? { command } : {}),
          ...(typeof input.emailProof === 'string' ? { emailProof: input.emailProof } : {}) };
        break;
      }
      case 'account-contact': {
        const { action, accountKey } = input;
        if (!isRoomEmailAction(action) || !isCoHostAccountKey(accountKey)) return null;
        if (action === 'share') {
          if (!exact(input, ['action', 'accountKey', 'email']) || !text(input.email, 254)) return null;
          payload = { action, accountKey, email: input.email };
        } else {
          if (!exact(input, ['action', 'accountKey'])) return null;
          payload = { action, accountKey };
        }
        break;
      }
      case 'admission':
        if (!exact(input, [])) return null;
        payload = {}; break;
      case 'snapshot': {
        const rules = trustedGuestMetadata && input.roomRules === true;
        const accepted = rules && Object.hasOwn(input, 'roomRulesVersion');
        const inbox = trustedGuestMetadata && input.singerInbox === true;
        const fields = [...(rules ? ['roomRules'] : []), ...(accepted ? ['roomRulesVersion'] : []), ...(inbox ? ['singerInbox'] : [])];
        if (!exact(input, fields) || accepted && !isRoomRulesVersion(input.roomRulesVersion)) return null;
        payload = { ...(rules ? { roomRules: true } : {}), ...(accepted ? { roomRulesVersion: input.roomRulesVersion } : {}),
          ...(inbox ? { singerInbox: true } : {}) };
        break;
      }
      case 'join': {
        const fields = ['joinId', 'resumeSecret', 'name', 'expectedRevision'];
        const singerIdentity = trustedGuestMetadata && input.singerIdentity === true;
        const hasDevice = singerIdentity && Object.hasOwn(input, 'deviceProof');
        const hasAccount = singerIdentity && Object.hasOwn(input, 'accountKey');
        const hasRules = trustedGuestMetadata && Object.hasOwn(input, 'roomRulesVersion');
        if (singerIdentity) fields.push('singerIdentity');
        if (hasDevice) fields.push('deviceProof');
        if (hasAccount) fields.push('accountKey');
        if (hasRules) fields.push('roomRulesVersion');
        if (!exact(input, fields) || hasDevice && !isRelaySecret(input.deviceProof) ||
            hasAccount && !isCoHostAccountKey(input.accountKey) || hasRules && !isRoomRulesVersion(input.roomRulesVersion) || !domainId(input.joinId) ||
            !isRelaySecret(input.resumeSecret) || !text(input.name, 100) || !integer(input.expectedRevision)) return null;
        payload = { joinId: input.joinId, resumeSecret: input.resumeSecret, name: input.name, expectedRevision: input.expectedRevision,
          ...(singerIdentity ? { singerIdentity: true } : {}),
          ...(hasRules ? { roomRulesVersion: input.roomRulesVersion } : {}),
          ...(hasDevice ? { deviceProof: input.deviceProof } : {}), ...(hasAccount ? { accountKey: input.accountKey } : {}) };
        break;
      }
      case 'resume':
        if (!exact(input, ['resumeSecret']) || !isRelaySecret(input.resumeSecret)) return null;
        payload = { resumeSecret: input.resumeSecret }; break;
      case 'catalog': {
        const catalog = parseGuestCatalogRequest(input);
        if (!catalog) return null;
        payload = catalog; break;
      }
      case 'song-offers': case 'song-invitations': {
        if (exact(input, [])) { payload = {}; break; }
        const command = exact(input, ['command']) ? parseSongOfferInput(input.command, op === 'song-invitations') : null;
        if (!command) return null;
        payload = { command }; break;
      }
      case 'moderation': {
        if (exact(input, [])) { payload = {}; break; }
        const command = exact(input, ['command']) ? parseRoomModerationCommand(input.command) : null;
        if (!command) return null;
        payload = { command }; break;
      }
      case 'outcome':
        if (!exact(input, ['commandId']) || !domainId(input.commandId)) return null;
        payload = { commandId: input.commandId }; break;
      default: {
        if (!exact(input, ['command']) || !record(input.command)) return null;
        const command = input.command;
        if (op === 'missing-request') {
          if (!exact(command, ['commandId', 'title', 'artist']) || !domainId(command.commandId) || !text(command.title, 200) || !text(command.artist, 200, true)) return null;
          payload = { command: { commandId: command.commandId, title: command.title, artist: command.artist } }; break;
        }
        if (op === 'applause') {
          if (!exact(command, ['commandId', 'showId', 'hostEpoch', 'expectedRevision']) || !domainId(command.commandId) ||
              !domainId(command.showId) || !domainId(command.hostEpoch) || !integer(command.expectedRevision)) return null;
          payload = { command: { commandId: command.commandId, showId: command.showId, hostEpoch: command.hostEpoch,
            expectedRevision: command.expectedRevision } }; break;
        }
        if (op === 'photo') {
          const live = Object.hasOwn(command, 'live');
          if (!exact(command, ['commandId', 'showId', 'hostEpoch', 'expectedRevision', 'dataUrl', ...(live ? ['live'] : [])]) ||
              live && command.live !== true || !domainId(command.commandId) ||
              !domainId(command.showId) || !domainId(command.hostEpoch) || !integer(command.expectedRevision) || !validPhotoDataUrl(command.dataUrl)) return null;
          payload = { command: { commandId: command.commandId, showId: command.showId, hostEpoch: command.hostEpoch,
            expectedRevision: command.expectedRevision, dataUrl: command.dataUrl, ...(live ? { live: true } : {}) } }; break;
        }
        const field = op === 'request' ? 'versionId' : op === 'withdraw' ? 'requestId' : 'minutes';
        const adjustments = op === 'request' && Object.hasOwn(command, 'adjustments');
        if (!exact(command, ['commandId', 'showId', 'hostEpoch', 'expectedRevision', field, ...(adjustments ? ['adjustments'] : [])]) ||
            adjustments && !isSingerRequestAdjustments(command.adjustments) || !domainId(command.commandId) ||
            !domainId(command.showId) || !domainId(command.hostEpoch) || !integer(command.expectedRevision)) return null;
        if (op === 'request' ? !domainId(command.versionId) : op === 'withdraw' ? !requestId(command.requestId) :
            !integer(command.minutes) || command.minutes > 60) return null;
        payload = { command: { commandId: command.commandId, showId: command.showId, hostEpoch: command.hostEpoch,
          expectedRevision: command.expectedRevision, [field]: command[field], ...(adjustments ? { adjustments: command.adjustments } : {}) } };
      }
    }
    return { operation: op, payload, ...(anonymous ? {} : { session: session as string }) };
  } catch { return null; }
}

function songs(input: unknown, includeSources: boolean, includeMetadata: boolean): Song[] | null {
  if (!Array.isArray(input) || input.length > 100) return null;
  const output: Song[] = [], ids = new Set<string>();
  for (const song of input) {
    if (!record(song) || !domainId(song.id) || ids.has(song.id) || !text(song.title, 500) || !text(song.artist, 500, true)) return null;
    const source = song.source, recordingId = song.recordingId;
    if (source !== undefined && !isGuestSource(source) || recordingId !== undefined && !isGuestRecordingId(recordingId, source)) return null;
    ids.add(song.id);
    const metadata = includeMetadata ? projectSongMetadata(song.metadata) : undefined;
    output.push({ id: song.id, title: song.title, artist: song.artist,
      ...(includeSources && source !== undefined ? { source } : {}),
      ...(includeSources && recordingId !== undefined ? { recordingId } : {}), ...(metadata ? { metadata } : {}) });
  }
  return output;
}
function outcome(input: unknown): Record<string, unknown> | null {
  if (!record(input) || !integer(input.revision)) return null;
  if (input.ok === true) return { ok: true, revision: input.revision };
  if (input.ok !== false || typeof input.code !== 'string' || !/^[A-Z][A-Z0-9_]{0,63}$/.test(input.code) || !text(input.message, 500)) return null;
  return { ok: false, code: input.code, message: input.message, revision: input.revision };
}

/** Strip all unapproved fields. Exceptions are generic and never forward raw Error messages. */
export function projectGuestResponse(op: unknown, status: unknown, input: unknown, includeSources = true, includeRotation = true,
  includeSongOffers = true, includeMetadata = true, includeAdjustments = true, includeSubscribedSources = true,
  includeSingerIdentity = true, includeCatalogOrder = true, includeRoomRules = true, includePhotoReview = true, includePhotoLive = true,
  includeCatalogSourceFilter = true, includeSongInvitations = true, includeSingerInbox = true): GuestResponse | null {
  try {
    if (!operation(op) || !boundedJson(input, MAX_GUEST_RESPONSE_BYTES)) return null;
    if (status === 400) return { status: 400, body: { error: 'Request could not be completed.' } };
    if (status === 409) {
      if (op !== 'join' || !record(input)) return null;
      if (input.error === 'REVISION_CONFLICT' || input.error === 'NAME_TAKEN' || input.error === 'SINGER_PERFORMING')
        return { status: 409, body: { error: includeSingerIdentity ? input.error : 'REVISION_CONFLICT' } };
      return null;
    }
    if (status !== 200) return null;
    if (op === 'outcome' && input === null) return { status: 200, body: null };
    if (!record(input)) return null;
    let body: Record<string, unknown> | null;
    switch (op) {
      case 'account-contact':
        if (typeof input.shared !== 'boolean') return null;
        body = { shared: input.shared };
        break;
      case 'cohost':
        body = projectCoHostReply(input, false); if (!body) return null;
        break;
      case 'admission':
        if (!domainId(input.showId) || !domainId(input.hostEpoch) || !integer(input.revision)) return null;
        body = { showId: input.showId, hostEpoch: input.hostEpoch, revision: input.revision,
          ...(includeSingerIdentity && input.singerIdentity === true ? { singerIdentity: true } : {}) };
        break;
      case 'join':
      case 'resume':
        if (!isRelaySecret(input.session) || !domainId(input.singerId)) return null;
        body = { session: input.session, singerId: input.singerId }; break;
      case 'catalog': {
        const items = songs(input.items, includeSources, includeMetadata);
        if (!items || !integer(input.revision) || !(input.nextOffset === null || integer(input.nextOffset))) return null;
        body = { revision: input.revision, items, nextOffset: input.nextOffset,
          ...(includeCatalogOrder && isGuestCatalogVersion(input.catalogVersion) ? { catalogVersion: input.catalogVersion } : {}) }; break;
      }
      case 'song-offers': case 'song-invitations':
        body = Object.hasOwn(input, 'ok') ? outcome(input) : parseSongOfferBoard(input, op === 'song-invitations', false);
        if (!body) return null;
        break;
      case 'moderation':
        body = parseRoomModerationReply(input, false); if (!body) return null;
        break;
      case 'snapshot': {
        const catalog = songs(input.catalog, includeSources, includeMetadata);
        if (!catalog || !domainId(input.showId) || !domainId(input.hostEpoch) || !integer(input.revision) || !domainId(input.singerId) ||
            !text(input.singerName, 100, true) || !(input.catalogNextOffset === null || integer(input.catalogNextOffset)) ||
            !Array.isArray(input.requests) || input.requests.length > 50 ||
            (input.unavailableUntilMs !== undefined && !integer(input.unavailableUntilMs)) || (input.serverNowMs !== undefined && !integer(input.serverNowMs)) ||
            (input.requestsTruncated !== undefined && typeof input.requestsTruncated !== 'boolean') ||
            (input.applauseEnabled !== undefined && typeof input.applauseEnabled !== 'boolean') ||
            (input.photoEnabled !== undefined && typeof input.photoEnabled !== 'boolean') ||
            (input.photoReviewRequired !== undefined && (input.photoReviewRequired !== true || input.photoEnabled !== true)) ||
            (input.photoLive !== undefined && (input.photoLive !== true || input.photoEnabled !== true || input.photoReviewRequired !== undefined)) ||
            (input.sources !== undefined && !isGuestSourceList(input.sources)) ||
            (input.subscribedSources !== undefined && !isSubscribedCatalogSourceList(input.subscribedSources, input.sources)) ||
            (input.catalogSourceFilter !== undefined && input.catalogSourceFilter !== true) ||
            (input.songInvitationsEnabled !== undefined && input.songInvitationsEnabled !== true) ||
            (input.applauseCredits !== undefined && (!integer(input.applauseCredits) || input.applauseCredits > 5)) ||
            (input.points !== undefined && !integer(input.points))) return null;
        const requests: Record<string, unknown>[] = [], ids = new Set<string>();
        for (const request of input.requests) {
          if (!record(request) || !requestId(request.id) || ids.has(request.id) || !domainId(request.versionId) ||
              typeof request.status !== 'string' || !(REQUEST_STATUSES as readonly string[]).includes(request.status)) return null;
          const metadata = request.title !== undefined || request.artist !== undefined;
          if (metadata && (!text(request.title, 500) || !text(request.artist, 500, true))) return null;
          ids.add(request.id); requests.push({ id: request.id, versionId: request.versionId, status: request.status,
            ...(includeSources && metadata ? { title: request.title, artist: request.artist } : {}) });
        }
        const stage = includeRotation && input.stage !== undefined ? projectGuestStage(input.stage, false) : undefined;
        if (stage === null) return null;
        const roomRules = includeRoomRules && input.roomRules !== undefined ? parseGuestRoomRules(input.roomRules) : undefined;
        if (roomRules === null) return null;
        const singerInbox = includeSingerInbox && input.singerInbox !== undefined ? parseSingerInboxEvents(input.singerInbox, false) : undefined;
        if (singerInbox === null) return null;
        body = { showId: input.showId, hostEpoch: input.hostEpoch, revision: input.revision, singerId: input.singerId, singerName: input.singerName,
          catalog, catalogNextOffset: input.catalogNextOffset, requests, ...(stage ? { stage } : {}),
          ...(roomRules ? { roomRules } : {}),
          ...(singerInbox ? { singerInbox } : {}),
          ...(includeCatalogOrder && (input.catalogOrder === 'recent' || input.catalogOrder === 'title') ? { catalogOrder: input.catalogOrder } : {}),
          ...(includeCatalogOrder && isGuestCatalogVersion(input.catalogVersion) ? { catalogVersion: input.catalogVersion } : {}),
          ...(includeCatalogSourceFilter && input.catalogSourceFilter === true ? { catalogSourceFilter: true } : {}),
          ...(includeSongOffers && input.songOffersEnabled === true ? { songOffersEnabled: true } : {}),
          ...(includeSongInvitations && includeSongOffers && input.songOffersEnabled === true && input.songInvitationsEnabled === true
            ? { songInvitationsEnabled: true } : {}),
          ...(includeAdjustments && input.requestAdjustments === true ? { requestAdjustments: true } : {}),
          ...(input.unavailableUntilMs === undefined ? {} : { unavailableUntilMs: input.unavailableUntilMs }),
          ...(input.serverNowMs === undefined ? {} : { serverNowMs: input.serverNowMs }),
          ...(input.requestsTruncated === undefined ? {} : { requestsTruncated: input.requestsTruncated }),
          ...(input.applauseEnabled === undefined ? {} : { applauseEnabled: input.applauseEnabled }),
          ...(input.photoEnabled === undefined ? {} : { photoEnabled: input.photoEnabled }),
          ...(includePhotoReview && (input.photoReviewRequired === true || input.photoLive === true && !includePhotoLive)
            ? { photoReviewRequired: true } : {}),
          ...(includePhotoLive && input.photoLive === true ? { photoLive: true } : {}),
          ...(includeSources && input.sources !== undefined ? { sources: input.sources } : {}),
          ...(includeSources && includeSubscribedSources && input.subscribedSources !== undefined ? { subscribedSources: input.subscribedSources } : {}),
          ...(input.applauseCredits === undefined ? {} : { applauseCredits: input.applauseCredits }),
          ...(input.points === undefined ? {} : { points: input.points }) }; break;
      }
      default: body = outcome(input); if (!body) return null;
    }
    return { status: 200, body };
  } catch { return null; }
}

/** Envelope validation only; the broker must project each body using its stored pending operation. */
export function parseHostReplyEnvelope(input: unknown): HostReply | null {
  try {
    if (!record(input) || !exact(input, ['roomId', 'generation', 'responses']) || !isRelayUuid(input.roomId) || !isRelayUuid(input.generation) ||
        !Array.isArray(input.responses) || input.responses.length < 1 || input.responses.length > MAX_REPLY_BATCH || !boundedJson(input, MAX_HOST_REPLY_BYTES)) return null;
    const responses: HostReply['responses'] = [], ids = new Set<string>();
    for (const reply of input.responses) {
      if (!record(reply) || !exact(reply, ['requestId', 'status', 'body']) || !isRelayUuid(reply.requestId) || ids.has(reply.requestId) ||
          (reply.status !== 200 && reply.status !== 400 && reply.status !== 409)) return null;
      ids.add(reply.requestId); responses.push({ requestId: reply.requestId, status: reply.status, body: reply.body });
    }
    return { roomId: input.roomId, generation: input.generation, responses };
  } catch { return null; }
}
