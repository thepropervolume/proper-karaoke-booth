import { boundedGuestRequest } from './request-timeout';
import { parseSongOfferBoard, SONG_INVITATIONS_HEADER, SONG_OFFERS_HEADER } from '../domain/song-offers';
import { parseRoomModerationReply } from '../domain/room-moderation';
import { parseGuestAdmission, parseGuestJoinConflict, parseGuestOutcome } from './guest-response';
import { GuestSessionRejected, JoinIdentityRejected, JoinRevisionConflict, type GuestJoinIdentity, type GuestTransport } from './client';
import { GUEST_REQUEST_ADJUSTMENTS_ALL_SOURCES_HEADER, GUEST_REQUEST_ADJUSTMENTS_HEADER } from '../shared/track-adjustments';
import { GUEST_SUBSCRIBED_CATALOG_HEADER } from '../domain/guest-sources';
import { GUEST_CATALOG_ORDER_HEADER, GUEST_CATALOG_SOURCE_FILTER_HEADER, prepareGuestCatalogQuery } from '../domain/guest-catalog-search';
import { REMOTE_SINGER_DEVICE_HEADER, REMOTE_SINGER_IDENTITY_HEADER } from '../domain/remote-singer-identity';
import { ROOM_RULES_ACCEPTED_HEADER, ROOM_RULES_CLIENT_HEADER } from '../domain/room-rules';
import { PHOTO_LIVE_HEADER, PHOTO_REVIEW_HEADER } from '../domain/photo';
import { SINGER_INBOX_HEADER } from '../domain/singer-inbox';
import { ROOM_PROFILE_LINKS_HEADER } from '../domain/room-profile-links';
import { projectCoHostReply } from '../domain/cohost';

/** Same-origin HTTPS only. This adapter exposes no host operations. */
export function httpsGuestTransport(origin: string, fetcher: typeof fetch = fetch): GuestTransport {
  const base = new URL(origin);
  if (base.protocol !== 'https:' || base.origin !== origin) throw new Error('Singer access requires an HTTPS origin.');
  async function post<T>(path: string, body: unknown, session?: string, identity?: GuestJoinIdentity, roomRulesVersion?: string): Promise<T> {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (session) headers.Authorization = `Bearer ${session}`;
    if (path === '/api/v1/admission' || identity) headers[REMOTE_SINGER_IDENTITY_HEADER] = '1';
    if (identity?.deviceProof) headers[REMOTE_SINGER_DEVICE_HEADER] = identity.deviceProof;
    if (roomRulesVersion) headers[ROOM_RULES_ACCEPTED_HEADER] = roomRulesVersion;
    if (path === '/api/v1/snapshot' || path === '/api/v1/catalog') {
      headers[GUEST_CATALOG_ORDER_HEADER] = '1';
      headers[GUEST_CATALOG_SOURCE_FILTER_HEADER] = '1';
    }
    if (path === '/api/v1/snapshot') {
      headers[SINGER_INBOX_HEADER] = '1';
      headers[ROOM_PROFILE_LINKS_HEADER] = '1';
      headers[ROOM_RULES_CLIENT_HEADER] = '1';
      headers[PHOTO_REVIEW_HEADER] = '1';
      headers[PHOTO_LIVE_HEADER] = '1';
      headers[SONG_OFFERS_HEADER] = '1';
      headers[GUEST_REQUEST_ADJUSTMENTS_HEADER] = '1';
      headers[GUEST_REQUEST_ADJUSTMENTS_ALL_SOURCES_HEADER] = '1';
      headers[GUEST_SUBSCRIBED_CATALOG_HEADER] = '1';
    }
    if (path === '/api/v1/snapshot' || path === '/api/v1/song-invitations') headers[SONG_INVITATIONS_HEADER] = '1';
    return await boundedGuestRequest(async signal => {
      const response = await fetcher(new URL(path, base), { method: 'POST', headers, body: JSON.stringify(body), credentials: 'omit',
        mode: 'same-origin', cache: 'no-store', redirect: 'error', referrerPolicy: 'strict-origin', signal });
      if (!response.ok) {
        if (path === '/api/v1/queue-management' && response.status === 404) return { role: 'guest' } as T;
        if (path === '/api/v1/join' && response.status === 409) {
          const conflict = parseGuestJoinConflict(await response.json().catch(() => null));
          if (conflict === 'REVISION_CONFLICT') throw new JoinRevisionConflict();
          if (identity && conflict) throw new JoinIdentityRejected(conflict);
        }
        if (path === '/api/v1/snapshot' && (response.status === 400 || response.status === 401)) throw new GuestSessionRejected();
        throw new Error('Connection or authorization failed.');
      }
      return await response.json() as T;
    }, 20_000);
  }
  return {
    admission: async invitation => parseGuestAdmission(await post('/api/v1/admission', { invitation })),
    join: (invitation, joinId, resumeSecret, name, expectedRevision, identity, roomRulesVersion) =>
      post('/api/v1/join', { invitation, joinId, resumeSecret, name, expectedRevision }, undefined, identity, roomRulesVersion),
    resume: resumeSecret => post('/api/v1/resume', { resumeSecret }),
    snapshot: (session, roomRulesVersion) => post('/api/v1/snapshot', {}, session, undefined, roomRulesVersion),
    coHost: async (session, _accountToken, command) => {
      const reply = projectCoHostReply(await post('/api/v1/queue-management', command ? { command } : {}, session));
      if (!reply || reply.role !== 'guest' && reply.role !== 'queue') throw new Error('Invalid queue management response.');
      return reply;
    },
    catalog: (session, offset, limit, query, source) => {
      const text = prepareGuestCatalogQuery(query ?? '');
      return post('/api/v1/catalog', { offset, limit, ...(text ? { query: text } : {}), ...(source ? { source } : {}) }, session);
    },
    songOffers: async session => parseSongOfferBoard(await post('/api/v1/song-offers', {}, session)),
    changeSongOffer: async (session, command) => parseGuestOutcome(await post('/api/v1/song-offers', { command }, session)),
    songInvitations: async session => parseSongOfferBoard(await post('/api/v1/song-invitations', {}, session), true),
    changeSongInvitation: async (session, command) => parseGuestOutcome(await post('/api/v1/song-invitations', { command }, session)),
    roomModeration: async (session, command) => parseRoomModerationReply(await post('/api/v1/moderation', command ? { command } : {}, session)),
    submit: (session, command) => post('/api/v1/request', { command }, session),
    setAvailability: (session, command) => post('/api/v1/availability', { command }, session),
    applaud: (session, command) => post('/api/v1/applause', { command }, session),
    submitPhoto: (session, command) => post('/api/v1/photo', { command }, session),
    withdraw: (session, command) => post('/api/v1/withdraw', { command }, session),
    submitMissing: (session, command) => post('/api/v1/missing-request', { command }, session),
    outcome: (session, commandId) => post('/api/v1/outcome', { commandId }, session),
  };
}
