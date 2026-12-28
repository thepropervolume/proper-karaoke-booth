import { SONG_OFFERS_HEADER, SONG_INVITATIONS_HEADER } from '../domain/song-offers';
import { parseRoomModerationCommand } from '../domain/room-moderation';
import { GUEST_SUBSCRIBED_CATALOG_HEADER } from '../domain/guest-sources';
import { GUEST_CATALOG_ORDER_HEADER, GUEST_CATALOG_SOURCE_FILTER_HEADER, parseGuestCatalogRequest } from '../domain/guest-catalog-search';
/** Guest-only API parser. The owning server must enforce exact Host and Origin before calling it. */
import type { IncomingMessage, ServerResponse } from 'node:http';
import { JoinRevisionConflict, RemoteSingerNameConflict, type RemoteQueue } from './remote-queue';
import { MAX_PHOTO_BODY_BYTES, PHOTO_LIVE_HEADER, PHOTO_REVIEW_HEADER } from '../domain/photo';
import { GUEST_REQUEST_ADJUSTMENTS_ALL_SOURCES_HEADER, GUEST_REQUEST_ADJUSTMENTS_HEADER } from '../shared/track-adjustments';
import { REMOTE_SINGER_DEVICE_HEADER, REMOTE_SINGER_IDENTITY_HEADER } from '../domain/remote-singer-identity';
import { isRelaySecret } from '../relay/protocol';
import { isRoomRulesVersion, ROOM_RULES_ACCEPTED_HEADER, ROOM_RULES_CLIENT_HEADER } from '../domain/room-rules';
import type { GuestSnapshot } from '../remote/client';
import { SINGER_INBOX_HEADER } from '../domain/singer-inbox';
import { ROOM_PROFILE_LINKS_HEADER } from '../domain/room-profile-links';

export type GuestAuthority = Pick<RemoteQueue, 'admissionInfo' | 'join' | 'resume' | 'snapshot' | 'catalog' | 'outcome' | 'submit' | 'submitMissing' | 'withdraw'> &
  Partial<Pick<RemoteQueue, 'setAvailability' | 'applaud' | 'submitPhoto' | 'searchCatalog' | 'songOffers' | 'changeSongOffer' |
    'songInvitations' | 'changeSongInvitation' | 'roomModeration' | 'guestRoomRules' | 'notifications' | 'manageGuestQueue'>> &
  {
    coHost?(session: string, input: Record<string, unknown>, profiles?: string): Promise<import('../domain/cohost').CoHostReply>;
    accountContact?(session: string, input: Record<string, unknown>): { shared: boolean };
  };
const MAX_BODY = 8192, MAX_RESPONSE = 2 * 1024 * 1024;
function object(value: unknown): value is Record<string, unknown> { return !!value && typeof value === 'object' && !Array.isArray(value); }
function exact(value: Record<string, unknown>, fields: string[]): boolean { return Object.keys(value).every(key => fields.includes(key)) && fields.every(key => key in value); }
function reply(response: ServerResponse, status: number, value: unknown): void {
  if (response.writableEnded || response.destroyed) return;
  const body = JSON.stringify(value);
  if (Buffer.byteLength(body) > MAX_RESPONSE) { reply(response, 503, { error: 'Response is unavailable.' }); return; }
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(body), 'Cache-Control': 'no-store',
    'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'", 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'X-Frame-Options': 'DENY' });
  response.end(body);
}
function fail(response: ServerResponse, status: number): void { reply(response, status, { error: 'Request could not be completed.' }); }
class BodyLimitError extends Error {}
function refuseLarge(request: IncomingMessage, response: ServerResponse): void {
  response.setHeader('Connection', 'close'); response.once('finish', () => request.socket.destroy()); fail(response, 413); request.resume();
}
function body(request: IncomingMessage, maximum: number): Promise<unknown> {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > maximum) { reject(new BodyLimitError()); request.resume(); return; }
      chunks.push(chunk);
    });
    request.on('end', () => { try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch { reject(new Error('invalid JSON')); } });
    request.on('error', reject); request.on('aborted', () => reject(new Error('aborted')));
  });
}

export function createGuestApiHandler(authority: GuestAuthority) {
  let photoReading = false;
  return async (request: IncomingMessage, response: ServerResponse): Promise<boolean> => {
    if (request.method !== 'POST' || !/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(request.headers['content-type'] ?? '') ||
        !request.url || request.url.includes('?') || request.url.includes('#')) { fail(response, 400); return true; }
    const photo = request.url === '/api/v1/photo';
    const bearer = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(request.headers.authorization ?? '')?.[1];
    if (photo) {
      if (!bearer || !authority.submitPhoto) { request.resume(); fail(response, 400); return true; }
      try { authority.snapshot(bearer); } catch { request.resume(); fail(response, 400); return true; }
      if (photoReading) { request.resume(); fail(response, 429); return true; }
      photoReading = true;
    }
    const maximum = photo ? MAX_PHOTO_BODY_BYTES : MAX_BODY;
    const length = request.headers['content-length'];
    if (length !== undefined && (!/^\d+$/.test(length) || Number(length) > maximum)) { if (photo) photoReading = false; refuseLarge(request, response); return true; }
    let payload: unknown;
    try { payload = await body(request, maximum); } catch (error) { if (error instanceof BodyLimitError) refuseLarge(request, response); else fail(response, 400); return true; }
    finally { if (photo) photoReading = false; }
    if (!object(payload)) { fail(response, 400); return true; }
    const singerIdentity = request.headers[REMOTE_SINGER_IDENTITY_HEADER] === '1';
    try {
      let result: unknown;
      switch (request.url) {
        case '/api/v1/admission':
          if (!exact(payload, ['invitation']) || bearer) throw new Error();
          result = { ...authority.admissionInfo(payload.invitation), ...(singerIdentity ? { singerIdentity: true } : {}) }; break;
        case '/api/v1/join': {
          if (!exact(payload, ['invitation', 'joinId', 'resumeSecret', 'name', 'expectedRevision']) || bearer) throw new Error();
          const deviceProof = singerIdentity ? request.headers[REMOTE_SINGER_DEVICE_HEADER] : undefined;
          if (deviceProof !== undefined && !isRelaySecret(deviceProof)) throw new Error();
          const roomRulesVersion = request.headers[ROOM_RULES_ACCEPTED_HEADER];
          if (roomRulesVersion !== undefined && !isRoomRulesVersion(roomRulesVersion)) throw new Error();
          result = authority.join(payload.invitation, payload.joinId, payload.resumeSecret, payload.name, payload.expectedRevision,
            undefined, deviceProof || roomRulesVersion ? { deviceProof, roomRulesVersion } : undefined);
          break;
        }
        case '/api/v1/resume':
          if (!exact(payload, ['resumeSecret']) || bearer) throw new Error();
          result = authority.resume(payload.resumeSecret); break;
        case '/api/v1/snapshot': {
          if (!exact(payload, []) || !bearer) throw new Error();
          const roomRulesVersion = request.headers[ROOM_RULES_ACCEPTED_HEADER];
          if (roomRulesVersion !== undefined && !isRoomRulesVersion(roomRulesVersion)) throw new Error();
          const roomRules = request.headers[ROOM_RULES_CLIENT_HEADER] === '1'
            ? authority.guestRoomRules?.(bearer, undefined, roomRulesVersion) : undefined;
          const hostSnapshot: GuestSnapshot = authority.snapshot(bearer, undefined, undefined, false, request.headers[ROOM_PROFILE_LINKS_HEADER] === '1');
          const { requestAdjustments, requestAdjustmentsAllSources, subscribedSources, catalogOrder, catalogVersion, catalogSourceFilter, photoReviewRequired, photoLive, roomBrand,
            songInvitationsEnabled: _invitationCapability, ...snapshot } = hostSnapshot;
          const livePhotos = photoLive && request.headers[PHOTO_LIVE_HEADER] === '1';
          const includeAdjustments = requestAdjustments && request.headers[GUEST_REQUEST_ADJUSTMENTS_HEADER] === '1';
          result = { ...snapshot,
            ...(roomBrand && request.headers[ROOM_PROFILE_LINKS_HEADER] === '1' ? { roomBrand } : {}),
            ...(authority.notifications && request.headers[SINGER_INBOX_HEADER] === '1' ? { singerInbox: authority.notifications(bearer) } : {}),
            ...(roomRules ? { roomRules } : {}),
            ...(catalogOrder && request.headers[GUEST_CATALOG_ORDER_HEADER] === '1' ? { catalogOrder, catalogVersion } : {}),
            ...(catalogSourceFilter && request.headers[GUEST_CATALOG_SOURCE_FILTER_HEADER] === '1' ? { catalogSourceFilter: true as const } : {}),
            ...(subscribedSources && request.headers[GUEST_SUBSCRIBED_CATALOG_HEADER] === '1' ? { subscribedSources } : {}),
            ...(authority.songOffers && request.headers[SONG_OFFERS_HEADER] === '1' ? { songOffersEnabled: true } : {}),
            ...(authority.songInvitations && authority.changeSongInvitation && request.headers[SONG_OFFERS_HEADER] === '1' &&
              request.headers[SONG_INVITATIONS_HEADER] === '1' ? { songInvitationsEnabled: true } : {}),
            ...(livePhotos ? { photoLive: true as const } :
              (photoReviewRequired || photoLive) && request.headers[PHOTO_REVIEW_HEADER] === '1' ? { photoReviewRequired: true as const } : {}),
            ...(includeAdjustments ? { requestAdjustments } : {}),
            ...(includeAdjustments && requestAdjustmentsAllSources === true && request.headers[GUEST_REQUEST_ADJUSTMENTS_ALL_SOURCES_HEADER] === '1'
              ? { requestAdjustmentsAllSources } : {}) };
          break;
        }
        case '/api/v1/catalog': {
          const catalog = parseGuestCatalogRequest(payload);
          if (!catalog || !bearer) throw new Error();
          const { offset, limit, query, source } = catalog;
          const page = authority.searchCatalog && query
            ? await authority.searchCatalog(bearer, offset, limit, query, undefined, source)
            : authority.catalog(bearer, offset, limit, query, undefined, source);
          if (request.headers[GUEST_CATALOG_ORDER_HEADER] === '1') result = page;
          else result = { revision: page.revision, items: page.items, nextOffset: page.nextOffset };
          break;
        }
        case '/api/v1/moderation': {
          if (!bearer || !authority.roomModeration) throw new Error();
          const command = exact(payload, ['command']) ? parseRoomModerationCommand(payload.command) : null;
          if (!command && !exact(payload, [])) throw new Error();
          result = authority.roomModeration(bearer, command ?? undefined); break;
        }
        case '/api/v1/queue-management':
          if (!authority.manageGuestQueue) { fail(response, 404); return true; }
          if (!bearer || !exact(payload, []) && !exact(payload, ['command'])) throw new Error();
          result = authority.manageGuestQueue(bearer, payload.command); break;
        case '/api/v1/song-offers':
          if (!bearer) throw new Error();
          if (exact(payload, []) && authority.songOffers) result = authority.songOffers(bearer);
          else if (exact(payload, ['command']) && authority.changeSongOffer) result = authority.changeSongOffer(bearer, payload.command);
          else throw new Error();
          break;
        case '/api/v1/song-invitations':
          if (!bearer || request.headers[SONG_INVITATIONS_HEADER] !== '1') throw new Error();
          if (exact(payload, []) && authority.songInvitations) result = authority.songInvitations(bearer);
          else if (exact(payload, ['command']) && authority.changeSongInvitation) result = authority.changeSongInvitation(bearer, payload.command);
          else throw new Error();
          break;
        case '/api/v1/outcome':
          if (!exact(payload, ['commandId']) || !bearer) throw new Error();
          result = authority.outcome(bearer, payload.commandId); break;
        case '/api/v1/request':
          if (!exact(payload, ['command']) || !bearer) throw new Error();
          result = authority.submit(bearer, payload.command); break;
        case '/api/v1/withdraw':
          if (!exact(payload, ['command']) || !bearer) throw new Error();
          result = authority.withdraw(bearer, payload.command); break;
        case '/api/v1/availability':
          if (!exact(payload, ['command']) || !bearer || !authority.setAvailability) throw new Error();
          result = authority.setAvailability(bearer, payload.command); break;
        case '/api/v1/applause':
          if (!exact(payload, ['command']) || !bearer || !authority.applaud) throw new Error();
          result = await authority.applaud(bearer, payload.command); break;
        case '/api/v1/photo':
          if (!exact(payload, ['command']) || !bearer || !authority.submitPhoto) throw new Error();
          result = await authority.submitPhoto(bearer, payload.command); break;
        case '/api/v1/missing-request':
          if (!exact(payload, ['command']) || !bearer) throw new Error();
          result = authority.submitMissing(bearer, payload.command); break;
        default: fail(response, 404); return true;
      }
      reply(response, 200, result);
    } catch (error) {
      if (request.url === '/api/v1/join' && error instanceof JoinRevisionConflict) reply(response, 409, { error: 'REVISION_CONFLICT' });
      else if (request.url === '/api/v1/join' && error instanceof RemoteSingerNameConflict)
        reply(response, 409, { error: singerIdentity ? error.code : 'REVISION_CONFLICT' });
      else fail(response, 400);
    }
    return true;
  };
}
