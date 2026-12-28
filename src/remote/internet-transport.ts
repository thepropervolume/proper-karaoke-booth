import { ROOM_PROFILE_LINKS_HEADER } from '../domain/room-profile-links';
import { boundedGuestRequest } from './request-timeout';
import { GuestSessionRejected, JoinIdentityRejected, JoinRevisionConflict, type GuestJoinIdentity, type GuestTransport } from './client';
import { ROOM_RULES_ACCEPTED_HEADER, ROOM_RULES_CLIENT_HEADER } from '../domain/room-rules';
import { PHOTO_LIVE_HEADER, PHOTO_REVIEW_HEADER } from '../domain/photo';
import { GUEST_CATALOG_HEADER, GUEST_CATALOG_WITH_SOURCES, GUEST_ROTATION_HEADER, GUEST_SUBSCRIBED_CATALOG_HEADER } from '../domain/guest-sources';
import { GUEST_SONG_METADATA_HEADER } from '../domain/guest-song-metadata';
import { GUEST_CATALOG_ORDER_HEADER, GUEST_CATALOG_SOURCE_FILTER_HEADER, prepareGuestCatalogQuery } from '../domain/guest-catalog-search';
import { parseSongOfferBoard, SONG_OFFERS_HEADER, SONG_INVITATIONS_HEADER } from '../domain/song-offers';
import { parseRoomModerationReply } from '../domain/room-moderation';
import { MAX_PHOTO_BODY_BYTES } from '../domain/photo';
import { INTERNET_QUEUE_ORIGIN, validateSessionSlug } from './internet-session-control';
import { parseGuestAdmission, parseGuestCatalog, parseGuestJoin, parseGuestJoinConflict, parseGuestOutcome, parseGuestOutcomeLookup, parseGuestSnapshot } from './guest-response';
import { GUEST_REQUEST_ADJUSTMENTS_ALL_SOURCES_HEADER, GUEST_REQUEST_ADJUSTMENTS_HEADER } from '../shared/track-adjustments';
import { GUEST_QUEUE_MANAGEMENT_HEADER, projectCoHostReply } from '../domain/cohost';
import { REMOTE_SINGER_DEVICE_HEADER, REMOTE_SINGER_IDENTITY_HEADER } from '../domain/remote-singer-identity';
import { SINGER_INBOX_HEADER } from '../domain/singer-inbox';

export type InternetSingerRoom = { roomId: string; generation: string; slug: string; expiresAt: number; online: boolean };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
type Fetcher = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
export const SHOW_UNAVAILABLE_MESSAGE = 'This show is no longer available.';
export class InternetSessionEnded extends Error {
  constructor() { super(SHOW_UNAVAILABLE_MESSAGE); }
}

async function json(response: Response, maxBytes: number): Promise<unknown> {
  if (!response.body || !/^application\/json(?:\s*;|$)/i.test(response.headers.get('content-type') ?? '') || Number(response.headers.get('content-length') ?? 0) > maxBytes) throw new Error('Invalid session response.');
  const reader = response.body.getReader(), chunks: Uint8Array[] = []; let size = 0;
  try {
    for (;;) { const item = await reader.read(); if (item.done) break; size += item.value.byteLength; if (size > maxBytes) throw new Error('Invalid session response.'); chunks.push(item.value); }
  } finally { void reader.cancel().catch(() => {}); reader.releaseLock(); }
  const data = new Uint8Array(size); let offset = 0;
  for (const chunk of chunks) { data.set(chunk, offset); offset += chunk.byteLength; }
  return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(data)) as unknown;
}

export async function lookupInternetSingerRoom(slug: string, fetcher: Fetcher = fetch): Promise<InternetSingerRoom> {
  if (validateSessionSlug(slug)) throw new Error('Invalid session address.');
  return await boundedGuestRequest(async signal => {
    const response = await fetcher(`${INTERNET_QUEUE_ORIGIN}/v1/relay/lookup/${slug}`, {
      method: 'GET', credentials: 'omit', mode: 'same-origin', cache: 'no-store', redirect: 'error', referrerPolicy: 'no-referrer', signal,
    });
    if (!response.ok) {
      void response.body?.cancel().catch(() => {});
      if (response.status === 404 || response.status === 410) throw new InternetSessionEnded();
      if (response.status === 429) throw new Error('Too many attempts. Wait a moment, then try again.');
      throw new Error('Couldn’t check this room. Check your internet connection and try again.');
    }
    const value = await json(response, 8192);
    if (!record(value) || typeof value.roomId !== 'string' || !UUID.test(value.roomId) || typeof value.generation !== 'string' || !UUID.test(value.generation) ||
        value.slug !== slug || !Number.isSafeInteger(value.expiresAt) || typeof value.online !== 'boolean') throw new Error('This session is unavailable.');
    if ((value.expiresAt as number) <= Date.now()) throw new InternetSessionEnded();
    return { roomId: value.roomId, generation: value.generation, slug, expiresAt: value.expiresAt as number, online: value.online };
  }, 10000);
}

/** This adapter is permanently scoped to one room and generation, never to a reusable slug. */
export function internetGuestTransport(room: InternetSingerRoom, options: { fetch?: Fetcher; onEnded?: () => void; catalogSources?: boolean; rotation?: boolean } = {}): GuestTransport {
  if (!UUID.test(room.roomId) || !UUID.test(room.generation) || validateSessionSlug(room.slug)) throw new Error('Invalid session.');
  const base = `${INTERNET_QUEUE_ORIGIN}/v1/relay/rooms/${room.roomId}/${room.generation}/guest/`;
  let ended = false;
  const endSession = () => {
    if (!ended) { ended = true; options.onEnded?.(); }
    return new InternetSessionEnded();
  };
  const post = async <T,>(operation: string, payload: unknown, parse: (value: unknown) => T, session?: string, accountToken?: string,
    identity?: GuestJoinIdentity, roomRulesVersion?: string): Promise<T> => {
    if (ended || room.expiresAt <= Date.now()) throw endSession();
    if (identity?.accountToken && !/^[A-Za-z0-9_-]{43}$/.test(identity.accountToken)) throw new JoinIdentityRejected('SIGN_IN_REQUIRED');
    const body = JSON.stringify(payload);
    if (new TextEncoder().encode(body).byteLength > (operation === 'photo' ? MAX_PHOTO_BODY_BYTES : 8192) || session !== undefined && !/^[A-Za-z0-9_-]{43}$/.test(session)) throw new Error('Invalid singer request.');
    return await boundedGuestRequest(async signal => {
      const headers: Record<string, string> = { 'Content-Type': 'application/json', Accept: 'application/json' };
      if (session) headers.Authorization = `Bearer ${session}`;
      if ((operation === 'cohost' || operation === 'account-contact') && accountToken && /^[A-Za-z0-9_-]{43}$/.test(accountToken)) headers['X-TPV-CoHost-Account'] = accountToken;
      if (operation === 'cohost') headers[GUEST_QUEUE_MANAGEMENT_HEADER] = '1';
      if (operation === 'admission' || identity) headers[REMOTE_SINGER_IDENTITY_HEADER] = '1';
      if (identity?.deviceProof) headers[REMOTE_SINGER_DEVICE_HEADER] = identity.deviceProof;
      if (identity?.accountToken) headers['X-TPV-CoHost-Account'] = identity.accountToken;
      if (roomRulesVersion) headers[ROOM_RULES_ACCEPTED_HEADER] = roomRulesVersion;
      if (options.catalogSources !== false && (operation === 'snapshot' || operation === 'catalog')) {
        headers[GUEST_CATALOG_HEADER] = GUEST_CATALOG_WITH_SOURCES;
        headers[GUEST_SONG_METADATA_HEADER] = '1';
      }
      if (operation === 'snapshot' || operation === 'catalog') {
        headers[GUEST_CATALOG_ORDER_HEADER] = '1';
        headers[GUEST_CATALOG_SOURCE_FILTER_HEADER] = '1';
      }
      if (operation === 'snapshot') {
        headers[SINGER_INBOX_HEADER] = '1';
        headers[ROOM_RULES_CLIENT_HEADER] = '1';
        headers[PHOTO_REVIEW_HEADER] = '1';
        headers[PHOTO_LIVE_HEADER] = '1';
        if (options.catalogSources !== false) headers[GUEST_SUBSCRIBED_CATALOG_HEADER] = '1';
        if (options.rotation) headers[GUEST_ROTATION_HEADER] = '1';
        headers[SONG_OFFERS_HEADER] = '1';
        headers[GUEST_REQUEST_ADJUSTMENTS_HEADER] = '1';
        headers[GUEST_REQUEST_ADJUSTMENTS_ALL_SOURCES_HEADER] = '1';
      }
      if (operation === 'snapshot' || operation === 'song-invitations') headers[SONG_INVITATIONS_HEADER] = '1';
      if (['snapshot','song-offers','song-invitations','moderation','cohost'].includes(operation)) headers[ROOM_PROFILE_LINKS_HEADER] = '1';
      // WebKit sends Origin: null for no-referrer POSTs. Origin-only referrers preserve the relay's same-origin checks without sending the room page URL.
      const response = await (options.fetch ?? fetch)(base + operation, { method: 'POST', headers, body, credentials: 'omit', mode: 'same-origin',
        cache: 'no-store', redirect: 'error', referrerPolicy: 'strict-origin', signal });
      if (response.status === 410) {
        void response.body?.cancel().catch(() => {}); throw endSession();
      }
      if (!response.ok) {
        if (operation === 'cohost' && response.status === 404) {
          void response.body?.cancel().catch(() => {});
          return parse({ role: 'guest' });
        }
        if (operation === 'join' && response.status === 409) {
          const conflict = parseGuestJoinConflict(await json(response, 8192));
          if (conflict === 'REVISION_CONFLICT') throw new JoinRevisionConflict();
          if (identity && conflict) throw new JoinIdentityRejected(conflict);
        } else void response.body?.cancel().catch(() => {});
        if (identity?.accountToken && response.status === 401) throw new JoinIdentityRejected('SIGN_IN_REQUIRED');
        if (operation === 'snapshot' && (response.status === 400 || response.status === 401)) throw new GuestSessionRejected();
        throw new Error('The show could not confirm this request.');
      }
      return parse(await json(response, 2 * 1024 * 1024));
    }, 20000);
  };
  return {
    admission: () => post('admission', {}, parseGuestAdmission),
    join: (_invitation, joinId, resumeSecret, name, expectedRevision, identity, roomRulesVersion) =>
      post('join', { joinId, resumeSecret, name, expectedRevision }, parseGuestJoin, undefined, undefined, identity, roomRulesVersion),
    resume: resumeSecret => post('resume', { resumeSecret }, parseGuestJoin),
    snapshot: (session, roomRulesVersion) => post('snapshot', {}, parseGuestSnapshot, session, undefined, undefined, roomRulesVersion),
    roomEmail: (session, accountToken, action) => post('account-contact', { action }, value => {
      if (!record(value) || typeof value.shared !== 'boolean') throw new Error('Email sharing is unavailable in this room.');
      return value.shared;
    }, session, accountToken),
    coHost: (session, accountToken, command) => post('cohost', command ? { command } : {}, value => {
      const reply = projectCoHostReply(value);
      if (!reply) throw new Error('Invalid co-host response.');
      return reply;
    }, session, accountToken),
    catalog: (session, offset, limit, query, source) => {
      const text = prepareGuestCatalogQuery(query ?? '');
      return post('catalog', { offset, limit, ...(text ? { query: text } : {}), ...(source ? { source } : {}) }, value => parseGuestCatalog(value, offset, limit), session);
    },
    songOffers: session => post('song-offers', {}, value => {
      const board = parseSongOfferBoard(value);
      if (!board) throw new Error('Invalid song offer response.');
      return board;
    }, session),
    changeSongOffer: (session, command) => post('song-offers', { command }, parseGuestOutcome, session),
    songInvitations: session => post('song-invitations', {}, value => {
      const board = parseSongOfferBoard(value, true);
      if (!board) throw new Error('Invalid song invitation response.');
      return board;
    }, session),
    changeSongInvitation: (session, command) => post('song-invitations', { command }, parseGuestOutcome, session),
    roomModeration: (session, command) => post('moderation', command ? { command } : {}, parseRoomModerationReply, session),
    submit: (session, command) => post('request', { command }, parseGuestOutcome, session),
    withdraw: (session, command) => post('withdraw', { command }, parseGuestOutcome, session),
    setAvailability: (session, command) => post('availability', { command }, parseGuestOutcome, session),
    applaud: (session, command) => post('applause', { command }, parseGuestOutcome, session),
    submitPhoto: (session, command) => post('photo', { command }, parseGuestOutcome, session),
    submitMissing: (session, command) => post('missing-request', { command }, parseGuestOutcome, session),
    outcome: (session, commandId) => post('outcome', { commandId }, parseGuestOutcomeLookup, session),
  };
}
