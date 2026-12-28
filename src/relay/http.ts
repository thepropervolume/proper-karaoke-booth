import { isRoomEmailAction } from '../domain/cohost';
import { ROOM_PROFILE_LINKS_HEADER, ROOM_PROFILE_LINKS_HOST_HEADER } from '../domain/room-profile-links';
import { RoomProfileDirectory } from './room-profile-directory';
import { SONG_OFFERS_HEADER, SONG_INVITATIONS_HEADER, SONG_INVITATIONS_HOST_HEADER } from '../domain/song-offers';
import { ROOM_MODERATION_HOST_HEADER } from '../domain/room-moderation';
import { isRoomRulesVersion, ROOM_RULES_ACCEPTED_HEADER, ROOM_RULES_CLIENT_HEADER, ROOM_RULES_HOST_HEADER } from '../domain/room-rules';
/** Exact-origin, guest-only relay boundary. The desktop remains the show authority. */
import { createHash, timingSafeEqual } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { isIP } from 'node:net';
import { performance } from 'node:perf_hooks';
import type { SingerStaticHandler } from '../main/remote-static';
import { RelayBroker } from './broker';
import { COHOST_EMAIL_GRANTS_HEADER, coHostEmailProof, parseCoHostEmailGrants } from './cohost-email-proof';
import { RelayError } from './store';
import { HOST_ATTACHMENT_HEADER, isRelaySecret, isRelaySlug, isRelayUuid, MAX_HOST_REPLY_BYTES, parseGuestRequest, parseHostOpen, parseHostRecover, parseHostRelease, parseRoomIdentity, projectGuestResponse } from './protocol';
import { GUEST_CATALOG_HEADER, GUEST_CATALOG_WITH_SOURCES, GUEST_ROTATION_HEADER, GUEST_SUBSCRIBED_CATALOG_HEADER } from '../domain/guest-sources';
import { GUEST_SONG_METADATA_HEADER } from '../domain/guest-song-metadata';
import { GUEST_CATALOG_ORDER_HEADER, GUEST_CATALOG_SOURCE_FILTER_HEADER, GUEST_CATALOG_SOURCE_FILTER_HOST_HEADER } from '../domain/guest-catalog-search';
import { GUEST_REQUEST_ADJUSTMENTS_HEADER } from '../shared/track-adjustments';
import { MobileHostAccess, NearbyRooms } from './mobile-access';
import { MAX_PHOTO_BODY_BYTES, PHOTO_LIVE_HEADER, PHOTO_LIVE_HOST_HEADER, PHOTO_REVIEW_HEADER } from '../domain/photo';
import { MAX_PROFILE_DETAILS_BODY } from '../domain/singer-profile-details';
import { MAX_SONGBOOK_BODY_BYTES } from '../domain/singer-songbook';
import { searchMobileCatalog } from './mobile-catalog';
import { version as appVersion } from '../../package.json';
import { InternetSingerScreens, SCREEN_FRAME_BYTES } from './singer-screen';
import type { MobileAccounts } from './mobile-accounts';
import { SPOTIFY_ACCESS_TOKEN, SPOTIFY_CALLBACK_PATH, SPOTIFY_FLOW_ID, SPOTIFY_NATIVE_CALLBACK_PATH } from '../domain/spotify-artists';
import { spotifyFlowBinding, type SpotifyArtistImports } from './spotify-artists';
import { BACKGROUND_ALERTS_HEADER, BACKGROUND_INBOX_HEADER, BACKGROUND_INBOX_MEMBERSHIP_HEADER, BACKGROUND_TURN_HEADER,
  parseBackgroundInboxEvents, parseBackgroundInboxMembership, parseBackgroundTurn, parsePushRegistration, PUSH_INSTALLATION, type PushPlatform } from '../domain/background-alerts';
import { SINGER_INBOX_HEADER, SINGER_INBOX_HOST_HEADER } from '../domain/singer-inbox';
import type { BackgroundAlerts } from './background-alerts';
import { pushConsentOwner, sha256 } from './push-identifiers';
import { REMOTE_SINGER_DEVICE_HEADER, REMOTE_SINGER_IDENTITY_HEADER } from '../domain/remote-singer-identity';
import { startRelayAdminActivityService, type RelayAdminActivityConfig } from './admin-activity';
import type { LocalShowPresence } from './local-presence';
import { mobileRoomInvitePath } from '../remote/internet-session-control';
import { INCIDENT_BODY_BYTES, INCIDENT_ROUTE, IncidentRateLimits, parseIncidentJson, type IncidentRecorder } from './incident-reporting';

export type RelayOwner = { id: string; tokenSha256: string };
type Options = { publicOrigin: string; screenOrigin?: string; owners: readonly RelayOwner[]; broker: RelayBroker; staticHandler: SingerStaticHandler;
  trustProxy?: boolean; rateNow?: () => number; bodyTimeoutMs?: number; onFailure?: () => void; isReady?: () => boolean;
  mobileEnabled?: boolean; mobileCatalog?: typeof searchMobileCatalog; mobileAccounts?: MobileAccounts; localPresence?: LocalShowPresence; spotifyArtists?: SpotifyArtistImports;
  spotifyNativeAuth?: boolean; backgroundAlerts?: BackgroundAlerts; backgroundAlertPlatforms?: readonly PushPlatform[];
  incidents?: IncidentRecorder };
const POLICY = "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";
const HOST_ROUTE = /^\/v1\/relay\/host\/(open|poll|reply|close|screen|inbox|recover|detach|release)$/;
const PRESENCE_ROUTE = /^\/v1\/presence\/(enroll|heartbeat|close)$/;
const GUEST_ROUTE = /^\/v1\/relay\/rooms\/([^/]+)\/([^/]+)\/guest\/([a-z-]+)$/;
const LOOKUP_ROUTE = /^\/v1\/relay\/lookup\/([a-z0-9-]+)$/;
const MOBILE_ACCOUNT_ROUTE = /^\/v1\/mobile\/account\/(status|lookup|register|login|session|logout|profile|name|username|delete|songbook|public-safety|public\/[A-Za-z0-9_-]{43}|public-name\/[a-z0-9._-]{3,30}|link|link\/redeem|site\/(?:lookup|redeem)|device\/(?:remember|challenge|restore|forget)|password\/(?:lookup|login|register))$/;
const PUSH_ACCOUNT_ROUTE = /^\/v1\/mobile\/account\/push\/(status|register|unregister)$/;
const SPOTIFY_ACCOUNT_ROUTE = /^\/v1\/mobile\/account\/spotify\/(?:(status|start|result|cancel)|v2\/(status|start|result|cancel|save|disconnect|native-result))$/;
const NATIVE_ACCOUNT_ORIGINS = new Set(['capacitor://localhost', 'https://localhost']);
const SCREEN_ROUTE = /^\/([a-z0-9-]+)\/screen(?:\/(frame))?$/;
const SCREEN_PAGE = '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Singer display</title><style>html,body{margin:0;height:100%;background:#000;color:white;font:18px system-ui}img{width:100%;height:100%;object-fit:contain}p{position:fixed;inset:40% 1rem auto;text-align:center}</style><img alt="Live singer display" hidden><p>Waiting for the singer display. Audio plays at the venue.</p><script src="/v1/screen-viewer.js" defer></script></html>';
const SCREEN_JS = `(()=>{const img=document.querySelector('img'),notice=document.querySelector('p'),key='tpv-screen:'+location.pathname;let secret=location.hash.slice(1);history.replaceState(null,'',location.pathname);try{if(secret)sessionStorage.setItem(key,secret);else secret=sessionStorage.getItem(key)||''}catch{}if(!/^[A-Za-z0-9_-]{43}$/.test(secret)){notice.textContent='Use the complete singer-screen link from your host.';return}const viewer=crypto.randomUUID();let old='';async function update(){try{const r=await fetch(location.pathname+'/frame',{headers:{Authorization:'Bearer '+secret,'X-TPV-Screen-Viewer':viewer},cache:'no-store',credentials:'omit',mode:'same-origin',redirect:'error',referrerPolicy:'no-referrer',signal:AbortSignal.timeout(3000)});if(!r.ok)throw Error();const blob=await r.blob();if(blob.type!=='image/jpeg')throw Error();const next=URL.createObjectURL(blob);img.src=next;img.hidden=false;notice.hidden=true;if(old)URL.revokeObjectURL(old);old=next}catch{img.hidden=true;notice.hidden=false;if(old){URL.revokeObjectURL(old);old=''}}finally{setTimeout(update,1000)}}update()})();`;
class HttpError extends Error { constructor(readonly status: number, readonly code: string) { super(code); } }

function headerCount(request: IncomingMessage, name: string): number {
  let count = 0;
  for (let i = 0; i < request.rawHeaders.length; i += 2) if (request.rawHeaders[i].toLowerCase() === name) count++;
  return count;
}
function respond(response: ServerResponse, status: number, value: unknown, html = false): void {
  if (response.destroyed || response.writableEnded) return;
  const bytes = Buffer.from(html ? String(value) : JSON.stringify(value));
  response.writeHead(status, { ...(status === 204 ? {} : { 'Content-Type': html ? 'text/html; charset=utf-8' : 'application/json; charset=utf-8',
    'Content-Length': bytes.length }), 'Cache-Control': 'no-store', 'Content-Security-Policy': POLICY,
    'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'X-Frame-Options': 'DENY',
    'Cross-Origin-Resource-Policy': 'same-origin', 'Cross-Origin-Opener-Policy': 'same-origin',
    ...(status === 401 ? { 'WWW-Authenticate': 'Bearer' } : {}), ...(status === 429 ? { 'Retry-After': '60' } : {}) });
  response.end(status === 204 ? undefined : bytes);
}
function bearer(request: IncomingMessage): string | undefined {
  const count = headerCount(request, 'authorization');
  if (count === 0) return undefined;
  const value = request.headers.authorization;
  if (count !== 1 || typeof value !== 'string' || !/^Bearer [A-Za-z0-9_-]{43}$/.test(value)) throw new HttpError(401, 'UNAUTHORIZED');
  return value.slice(7);
}
function readJson(request: IncomingMessage, max: number, timeoutMs: number, parse: (text: string) => unknown = JSON.parse): Promise<unknown> {
  if (!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(request.headers['content-type'] ?? '') || request.headers['content-encoding'])
    throw new HttpError(415, 'JSON_REQUIRED');
  const length = request.headers['content-length'];
  if (length !== undefined && (!/^\d+$/.test(length) || Number(length) > max)) throw new HttpError(413, 'BODY_TOO_LARGE');
  return new Promise((resolve, reject) => {
    let size = 0, done = false; const chunks: Buffer[] = [];
    const timer = setTimeout(() => finish(new HttpError(408, 'BODY_TIMEOUT')), timeoutMs); timer.unref();
    const finish = (error?: Error, value?: unknown) => {
      if (done) return; done = true; clearTimeout(timer);
      request.once('error', () => {});
      request.removeListener('data', data); request.removeListener('end', end); request.removeListener('error', failed); request.removeListener('aborted', aborted);
      if (error) { request.resume(); reject(error); } else resolve(value);
    };
    const data = (chunk: Buffer) => { size += chunk.length; if (size > max) finish(new HttpError(413, 'BODY_TOO_LARGE')); else chunks.push(chunk); };
    const failed = () => finish(new HttpError(400, 'INVALID_BODY'));
    const aborted = () => finish(new HttpError(400, 'INVALID_BODY'));
    const end = () => {
      try { finish(undefined, parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks, size)))); }
      catch { finish(new HttpError(400, 'INVALID_JSON')); }
    };
    request.on('data', data); request.once('end', end); request.once('error', failed); request.once('aborted', aborted);
  });
}

/** Fixed-window buckets have a hard cardinality cap and use a monotonic clock. */
export class RelayRateLimits {
  private readonly entries = new Map<string, { count: number; until: number }>();
  constructor(private readonly now: () => number = () => performance.now()) {}
  take(key: string, limit: number, period = 60_000): boolean {
    const now = this.now();
    if (!Number.isFinite(now) || now < 0) return false;
    const current = this.entries.get(key);
    if (current && now < current.until) return ++current.count <= limit;
    if (this.entries.size >= 10_000) for (const [name, item] of this.entries) if (item.until <= now) this.entries.delete(name);
    if (!current && this.entries.size >= 10_000) return false;
    this.entries.set(key, { count: 1, until: now + period }); return true;
  }
}

export function createQueueRelayHandler(options: Options, getLocalPresence = () => options.localPresence) {
  const profileDirectory = new RoomProfileDirectory((owner, viewer) =>
    options.mobileAccounts?.publicProfileReference(owner, viewer) ?? Promise.resolve(undefined));
  const origin = new URL(options.publicOrigin);
  if (origin.protocol !== 'https:' || origin.origin !== options.publicOrigin || origin.username || origin.password || origin.port ||
      !Array.isArray(options.owners) || options.owners.length < 1 || options.owners.length > 100) throw new Error('Invalid relay configuration.');
  const screenOrigin = options.screenOrigin === undefined ? null : new URL(options.screenOrigin);
  if (screenOrigin && (screenOrigin.protocol !== 'https:' || screenOrigin.origin !== options.screenOrigin || screenOrigin.username ||
      screenOrigin.password || screenOrigin.port || screenOrigin.host === origin.host)) throw new Error('Invalid screen origin.');
  const ids = new Set<string>(), hashes = new Set<string>();
  const owners = options.owners.map(owner => {
    if (!owner || !isRelayUuid(owner.id) || !/^[a-f0-9]{64}$/.test(owner.tokenSha256) || ids.has(owner.id) || hashes.has(owner.tokenSha256)) throw new Error('Invalid relay owner configuration.');
    ids.add(owner.id); hashes.add(owner.tokenSha256); return { id: owner.id, hash: Buffer.from(owner.tokenSha256, 'hex') };
  });
  const limits = new RelayRateLimits(options.rateNow);
  const presenceLimits = new RelayRateLimits(options.rateNow);
  const incidentLimits = new IncidentRateLimits(options.rateNow);
  const screens = new InternetSingerScreens();
  const mobile = new MobileHostAccess(), nearby = new NearbyRooms();
  const bodyTimeout = options.bodyTimeoutMs ?? 5_000;
  let photoReaders = 0;
  let songbookWriters = 0;
  if (!Number.isSafeInteger(bodyTimeout) || bodyTimeout < 1 || bodyTimeout > 10_000) throw new Error('Invalid relay configuration.');
  return async (request: IncomingMessage, response: ServerResponse): Promise<void> => {
    const controller = new AbortController();
    const disconnected = () => { if (!response.writableEnded) controller.abort(); };
    response.once('close', disconnected);
    try {
      const requestHost = request.headers.host?.toLowerCase();
      const viewerHost = !!screenOrigin && requestHost === screenOrigin.host;
      const spotifyCallback = !viewerHost && !!request.url &&
        (request.url === SPOTIFY_CALLBACK_PATH || request.url.startsWith(SPOTIFY_CALLBACK_PATH + '?'));
      const spotifyNativeCallback = !viewerHost && !!request.url &&
        (request.url === SPOTIFY_NATIVE_CALLBACK_PATH || request.url.startsWith(SPOTIFY_NATIVE_CALLBACK_PATH + '?'));
      if (headerCount(request, 'host') !== 1 || requestHost !== origin.host && !viewerHost || !request.url ||
          request.url.length > 2048 || !request.url.startsWith('/') || request.url.startsWith('//') ||
          (spotifyCallback || spotifyNativeCallback ? /[#\\\x00-\x20\x7f]/ : /[?#%\\\x00-\x20\x7f]/).test(request.url)) throw new HttpError(400, 'INVALID_REQUEST');
      const spotifyRoute = !viewerHost && SPOTIFY_ACCOUNT_ROUTE.exec(request.url);
      const accountRoute = !viewerHost && MOBILE_ACCOUNT_ROUTE.exec(request.url);
      const pushRoute = !viewerHost && PUSH_ACCOUNT_ROUTE.exec(request.url);
      const sourceOrigin = request.headers.origin;
      const nativeAccount = !!((accountRoute || spotifyRoute || pushRoute) && sourceOrigin && NATIVE_ACCOUNT_ORIGINS.has(sourceOrigin));
      if (headerCount(request, 'origin') > 1 || sourceOrigin !== undefined && !nativeAccount && sourceOrigin !== (viewerHost ? screenOrigin!.origin : origin.origin))
        throw new HttpError(403, 'ORIGIN_DENIED');
      if (viewerHost && (request.method !== 'GET' || request.url !== '/v1/screen-viewer.js' && !SCREEN_ROUTE.test(request.url))) throw new HttpError(404, 'NOT_FOUND');
      let client = request.socket.remoteAddress ?? 'unknown';
      if (options.trustProxy) {
        if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(client) || headerCount(request, 'x-tpv-client-ip') !== 1 ||
            typeof request.headers['x-tpv-client-ip'] !== 'string' || !isIP(request.headers['x-tpv-client-ip'])) throw new HttpError(400, 'PROXY_IDENTITY_REQUIRED');
        client = request.headers['x-tpv-client-ip'];
      }
      const path = request.url;
      if (path === INCIDENT_ROUTE) {
        if (!options.incidents) throw new HttpError(404, 'NOT_FOUND');
        if (request.method !== 'POST') throw new HttpError(405, 'METHOD_NOT_ALLOWED');
        if (!incidentLimits.take(client)) throw new HttpError(429, 'RATE_LIMITED');
        // This counter is deliberately independent of room/account authority.
        if (['authorization', 'cookie', 'x-tpv-cohost-account', HOST_ATTACHMENT_HEADER, REMOTE_SINGER_DEVICE_HEADER,
          REMOTE_SINGER_IDENTITY_HEADER].some(name => headerCount(request, name) > 0)) throw new HttpError(400, 'CREDENTIALS_NOT_ACCEPTED');
        const incident = await readJson(request, INCIDENT_BODY_BYTES, Math.min(bodyTimeout, 2000), parseIncidentJson);
        if (!incident) throw new HttpError(400, 'INVALID_INCIDENT');
        if (controller.signal.aborted) return;
        if (!await options.incidents.record(incident as NonNullable<ReturnType<typeof parseIncidentJson>>)) throw new HttpError(503, 'UNAVAILABLE');
        respond(response, 204, null); return;
      }
      const presence = PRESENCE_ROUTE.exec(path);
      if (presence) {
        const localPresence = getLocalPresence();
        if (!localPresence) throw new HttpError(404, 'NOT_FOUND');
        if (sourceOrigin !== undefined) throw new HttpError(403, 'ORIGIN_DENIED');
        if (request.method !== 'POST') throw new HttpError(405, 'METHOD_NOT_ALLOWED');
        const action = presence[1];
        if (!presenceLimits.take('global', 2400) || !presenceLimits.take('ip:' + client, 600) ||
            action === 'enroll' && !presenceLimits.take('enroll:' + client, 12)) throw new HttpError(429, 'RATE_LIMITED');
        const token = bearer(request);
        if (!token) throw new HttpError(401, 'UNAUTHORIZED');
        // Only an operator-provisioned owner may mint a local writer. Temporary
        // host access and a caller-chosen device proof do not grant that scope.
        let ownerId: string | undefined;
        if (action === 'enroll') {
          const digest = createHash('sha256').update(token).digest();
          for (const owner of owners) if (timingSafeEqual(digest, owner.hash)) ownerId = owner.id;
          if (!ownerId) throw new HttpError(401, 'UNAUTHORIZED');
        }
        const input = await readJson(request, 1024, bodyTimeout);
        if (controller.signal.aborted) return;
        if (getLocalPresence() !== localPresence) throw new HttpError(404, 'NOT_FOUND');
        if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).length !== 0) throw new HttpError(400, 'INVALID_REQUEST');
        if (ownerId) { respond(response, 200, localPresence.enroll(ownerId)); return; }
        if (!presenceLimits.take('writer:' + createHash('sha256').update(token).digest('hex'), 12)) throw new HttpError(429, 'RATE_LIMITED');
        respond(response, 200, action === 'heartbeat' ? localPresence.heartbeat(token) : localPresence.close(token)); return;
      }
      if (!limits.take('global', 12_000) || !limits.take('ip:' + client, 6_000)) throw new HttpError(429, 'RATE_LIMITED');
      if (spotifyNativeCallback) {
        if (!options.spotifyNativeAuth || !options.spotifyArtists || !options.mobileAccounts) throw new HttpError(404, 'NOT_FOUND');
        if (request.method !== 'GET') throw new HttpError(405, 'METHOD_NOT_ALLOWED');
        if (!limits.take('spotify-callback:' + client, 30)) throw new HttpError(429, 'RATE_LIMITED');
        // Only the signed app's own PKCE flow can process this callback. When a browser
        // cannot hand off to the app, discard the query without accepting any code.
        if (path !== SPOTIFY_NATIVE_CALLBACK_PATH) {
          response.writeHead(303, { Location: SPOTIFY_NATIVE_CALLBACK_PATH, 'Cache-Control': 'no-store',
            'Content-Security-Policy': POLICY, 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' }).end();
          return;
        }
        respond(response, 200, '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Return to KaraBooth</title><main><h1>Return to KaraBooth</h1><p>If the app could not finish authorization, cancel the import and choose the browser option.</p></main></html>', true);
        return;
      }
      if (spotifyCallback) {
        if (!options.spotifyArtists || !options.mobileAccounts) throw new HttpError(404, 'NOT_FOUND');
        if (request.method !== 'GET') throw new HttpError(405, 'METHOD_NOT_ALLOWED');
        if (!limits.take('spotify-callback:' + client, 30)) throw new HttpError(429, 'RATE_LIMITED');
        if (request.url !== SPOTIFY_CALLBACK_PATH) {
          const accepted = options.spotifyArtists.acceptCallback(new URLSearchParams(request.url.slice(SPOTIFY_CALLBACK_PATH.length + 1)));
          if (!accepted) throw new HttpError(400, 'INVALID_SPOTIFY_CALLBACK');
          response.writeHead(303, { Location: SPOTIFY_CALLBACK_PATH, 'Cache-Control': 'no-store',
            'Content-Security-Policy': POLICY, 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' }).end();
          return;
        }
        respond(response, 200, '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Return to KaraBooth</title><main><h1>Return to KaraBooth</h1><p>Close this tab or use Done in your browser. KaraBooth will show the import result.</p></main></html>', true);
        return;
      }
      if (pushRoute) {
        const action = pushRoute[1];
        if (nativeAccount) {
          response.setHeader('Access-Control-Allow-Origin', sourceOrigin!);
          response.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
          response.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
          response.setHeader('Vary', 'Origin');
        }
        if (request.method === 'OPTIONS' && nativeAccount) {
          response.writeHead(204, { 'Cache-Control': 'no-store' }).end(); return;
        }
        const platforms = options.backgroundAlerts && options.mobileAccounts ? options.backgroundAlertPlatforms ?? [] : [];
        if (action === 'status' && request.method === 'GET') {
          const token = bearer(request);
          const accountKey = token && options.mobileAccounts ? await options.mobileAccounts.coHostAccountKey(token) : undefined;
          if (token && !accountKey) throw new HttpError(401, 'UNAUTHORIZED');
          respond(response, 200, { enabled: !!platforms.length, platforms,
            ...(platforms.length ? { inboxEvents: true } : {}), ...(accountKey ? { ownerKey: pushConsentOwner(accountKey) } : {}) }); return;
        }
        if (action === 'status' || request.method !== 'POST') throw new HttpError(405, 'METHOD_NOT_ALLOWED');
        if (!platforms.length || !options.backgroundAlerts || !options.mobileAccounts) throw new HttpError(503, 'PUSH_UNAVAILABLE');
        if (!nativeAccount && sourceOrigin !== origin.origin) throw new HttpError(403, 'ORIGIN_REQUIRED');
        const token = bearer(request);
        if (!token) throw new HttpError(401, 'UNAUTHORIZED');
        if (!limits.take('push:' + client, 120)) throw new HttpError(429, 'RATE_LIMITED');
        const accountKey = await options.mobileAccounts.coHostAccountKey(token);
        if (!accountKey) throw new HttpError(401, 'UNAUTHORIZED');
        if (!limits.take('push-account:' + accountKey, 30)) throw new HttpError(429, 'RATE_LIMITED');
        const input = await readJson(request, 2048, bodyTimeout);
        if (controller.signal.aborted) return;
        if (action === 'register') {
          const registration = parsePushRegistration(input);
          if (!registration || !platforms.includes(registration.platform) || registration.ownerKey !== pushConsentOwner(accountKey)) throw new HttpError(400, 'INVALID_REQUEST');
          if (!await options.backgroundAlerts.store.register(sha256(token), registration, Date.now()))
            throw new HttpError(409, 'PUSH_REGISTRATION_UNAVAILABLE');
        } else {
          if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).length !== 1 ||
            !('installationId' in input) || typeof input.installationId !== 'string' || !PUSH_INSTALLATION.test(input.installationId))
            throw new HttpError(400, 'INVALID_REQUEST');
          await options.backgroundAlerts.store.unregister(sha256(token), input.installationId);
        }
        respond(response, 200, { ok: true }); return;
      }
      if (spotifyRoute) {
        const legacy = spotifyRoute[1];
        const action = spotifyRoute[2];
        if (nativeAccount) {
          response.setHeader('Access-Control-Allow-Origin', sourceOrigin!);
          response.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
          response.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
          response.setHeader('Vary', 'Origin');
        }
        if (request.method === 'OPTIONS' && nativeAccount) {
          response.writeHead(204, { 'Cache-Control': 'no-store' }).end();
          return;
        }
        // Old apps would put Spotify data into the general offline Songbook.
        if (legacy === 'status' && request.method === 'GET') {
          respond(response, 200, { enabled: false });
          return;
        }
        if (legacy) throw new HttpError(503, 'SPOTIFY_UNAVAILABLE');
        if (request.method !== (action === 'status' ? 'GET' : 'POST')) throw new HttpError(405, 'METHOD_NOT_ALLOWED');
        if (!options.mobileAccounts) throw new HttpError(503, 'SPOTIFY_UNAVAILABLE');
        if (request.method === 'POST' && !nativeAccount && sourceOrigin !== origin.origin) throw new HttpError(403, 'ORIGIN_REQUIRED');
        const token = bearer(request);
        if (!token) throw new HttpError(401, 'UNAUTHORIZED');
        if (!limits.take((action === 'disconnect' ? 'spotify-disconnect-ip:' : 'spotify:') + client, 180))
          throw new HttpError(429, 'RATE_LIMITED');
        const accountKey = await options.mobileAccounts.coHostAccountKey(token);
        if (!accountKey) throw new HttpError(401, 'UNAUTHORIZED');
        const owner = spotifyFlowBinding(accountKey, token);
        const imports = options.spotifyArtists;
        if (action === 'status') {
          const importEpoch = imports?.epoch(accountKey);
          respond(response, 200, { enabled: !!importEpoch,
            ...(importEpoch ? { importEpoch } : {}),
            ...(importEpoch && imports?.nativeAvailable && options.spotifyNativeAuth ? { nativeAuth: true } : {}),
            // Disablement or a process restart necessarily drops all volatile lists.
            saved: imports?.list(accountKey) ?? null });
          return;
        }
        if (!imports && action !== 'disconnect') throw new HttpError(503, 'SPOTIFY_UNAVAILABLE');
        if (!limits.take((action === 'disconnect' ? 'spotify-disconnect-account:' : 'spotify-account:') + accountKey, 120) ||
            action === 'start' && !limits.take('spotify-start:' + accountKey, 5, 60 * 60_000)) throw new HttpError(429, 'RATE_LIMITED');
        const input = await readJson(request, action === 'native-result' ? 8192 : 512, bodyTimeout);
        if (controller.signal.aborted) return;
        if (!input || typeof input !== 'object' || Array.isArray(input)) throw new HttpError(400, 'INVALID_REQUEST');
        if (await options.mobileAccounts.coHostAccountKey(token) !== accountKey) throw new HttpError(401, 'UNAUTHORIZED');
        if (controller.signal.aborted) return;
        const fields = Object.keys(input).sort().join(',');
        if (action === 'disconnect') {
          if (fields) throw new HttpError(400, 'INVALID_REQUEST');
          imports?.disconnect(accountKey);
          respond(response, 200, { ok: true });
          return;
        }
        if (action === 'start') {
          const { kind, importEpoch } = input as { kind?: unknown; importEpoch?: unknown };
          if (fields !== 'importEpoch,kind' || kind !== 'browser' && kind !== 'native' ||
              typeof importEpoch !== 'string' || !SPOTIFY_FLOW_ID.test(importEpoch)) throw new HttpError(400, 'INVALID_REQUEST');
          if (kind === 'native' && (!options.spotifyNativeAuth || !imports?.nativeAvailable)) throw new HttpError(503, 'SPOTIFY_UNAVAILABLE');
          if (!imports!.permitsStart(accountKey, importEpoch)) throw new HttpError(409, 'SPOTIFY_IMPORT_EXPIRED');
          const started = imports!.start(owner, accountKey, kind);
          if (!started) throw new HttpError(429, 'RATE_LIMITED');
          respond(response, 200, started);
          return;
        }
        const { flowId, accessToken } = input as { flowId?: unknown; accessToken?: unknown };
        if (typeof flowId !== 'string' || !SPOTIFY_FLOW_ID.test(flowId) ||
            fields !== (action === 'native-result' ? 'accessToken,flowId' : 'flowId'))
          throw new HttpError(400, 'INVALID_REQUEST');
        if (action === 'cancel') {
          imports!.cancel(owner, flowId);
          respond(response, 200, { ok: true });
          return;
        }
        if (action === 'save') {
          const saved = imports!.save(accountKey, owner, flowId);
          if (!saved) throw new HttpError(409, 'SPOTIFY_IMPORT_EXPIRED');
          respond(response, 200, saved);
          return;
        }
        if (action === 'native-result' && (!options.spotifyNativeAuth || !imports!.nativeAvailable ||
            typeof accessToken !== 'string' || !SPOTIFY_ACCESS_TOKEN.test(accessToken))) throw new HttpError(400, 'INVALID_REQUEST');
        const result = action === 'native-result'
          ? await imports!.nativeResult(owner, flowId, accessToken as string)
          : await imports!.result(owner, flowId, accountKey);
        if (controller.signal.aborted) return;
        if (!result) throw new HttpError(404, 'SPOTIFY_IMPORT_EXPIRED');
        if (await options.mobileAccounts.coHostAccountKey(token) !== accountKey) {
          imports!.cancelSession(accountKey, owner);
          throw new HttpError(401, 'UNAUTHORIZED');
        }
        // A disconnect may occur during the account check above. Fetch the
        // current status again without reusing a late provider result.
        const current = imports!.peek(owner, flowId, accountKey);
        if (!current) throw new HttpError(404, 'SPOTIFY_IMPORT_EXPIRED');
        respond(response, 200, action === 'native-result' && current.status === 'ready' ? { status: 'ready' } : current);
        return;
      }
      if (accountRoute) {
        const action = accountRoute[1];
          if (action === 'site/lookup' && sourceOrigin !== undefined) throw new HttpError(403, 'ORIGIN_DENIED');
        if (nativeAccount) {
          response.setHeader('Access-Control-Allow-Origin', sourceOrigin!);
          response.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
          response.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
          response.setHeader('Vary', 'Origin');
        }
        if (request.method === 'OPTIONS' && nativeAccount) {
          response.writeHead(204, { 'Cache-Control': 'no-store' }).end();
          return;
        }
        if (action === 'status' && request.method === 'GET') {
          const enabled = !!options.mobileAccounts;
          respond(response, 200, { enabled, capabilities: { deleteAccount: enabled,
            ...(options.mobileAccounts?.songbookAvailable && { songbook: true }),
            ...(options.mobileAccounts?.publicProfilesAvailable && { publicProfiles: true }),
            ...(options.mobileAccounts?.usernamesAvailable && { usernames: true }) } });
          return;
        }
        if (!options.mobileAccounts) throw new HttpError(503, 'ACCOUNT_UNAVAILABLE');
        if (request.method === 'POST' && action !== 'site/lookup' && !nativeAccount && sourceOrigin !== origin.origin) throw new HttpError(403, 'ORIGIN_REQUIRED');
        const method = request.method ?? '';
        const token = bearer(request);
        if ((action === 'profile' || action === 'username' || action === 'songbook' || action === 'public-safety' || action === 'delete' && method === 'POST') && !token)
          throw new HttpError(401, 'UNAUTHORIZED');
        const songbookWrite = action === 'songbook' && method === 'POST';
        if ((action.startsWith('public/') || action.startsWith('public-name/')) && method !== 'GET') throw new HttpError(405, 'METHOD_NOT_ALLOWED');
        if (songbookWrite) {
          if (!options.mobileAccounts.songbookAvailable) throw new HttpError(503, 'SONGBOOK_UNAVAILABLE');
          if (songbookWriters >= 4 || !limits.take('songbook-body:' + client, 120)) throw new HttpError(429, 'RATE_LIMITED');
          songbookWriters++;
        }
        try {
          const bodyLimit = action === 'profile' ? MAX_PROFILE_DETAILS_BODY : songbookWrite ? MAX_SONGBOOK_BODY_BYTES :
            action === 'public-safety' ? 8192 : 4096;
          const input = method === 'POST' ? await readJson(request, bodyLimit, bodyTimeout) : undefined;
          if (controller.signal.aborted) return;
          const spotifyAccount = options.spotifyArtists && token && method === 'POST' && (action === 'delete' || action === 'logout')
            ? await options.mobileAccounts.coHostAccountKey(token) : undefined;
          const result = await options.mobileAccounts.handle(action, method, input, token, client, (key, limit, period) => limits.take(key, limit, period));
          if (spotifyAccount && token && result.status === 200) {
            if (action === 'delete') options.spotifyArtists!.disconnect(spotifyAccount);
            else options.spotifyArtists!.cancelSession(spotifyAccount, spotifyFlowBinding(spotifyAccount, token));
          }
          if (method === 'POST' && result.status === 200 && ['username','profile','name','songbook','public-safety','delete'].includes(action))
            profileDirectory.invalidate();
          respond(response, result.status, result.body);
        } finally { if (songbookWrite) songbookWriters--; }
        return;
      }
      if (request.method === 'GET') {
        if (path === '/v1/screen-viewer.js') {
          const bytes = Buffer.from(SCREEN_JS);
          response.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Content-Length': bytes.length, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }); response.end(bytes); return;
        }
        const screen = SCREEN_ROUTE.exec(path);
        if (screen) {
          if (!isRelaySlug(screen[1]) || !limits.take((screen[2] ? 'screen-frame:' : 'screen-page:') + client, screen[2] ? 2400 : 120)) throw new HttpError(429, 'RATE_LIMITED');
          if (!screen[2]) {
            const bytes = Buffer.from(SCREEN_PAGE);
            response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Length': bytes.length, 'Cache-Control': 'no-store',
              'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; img-src blob:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
              'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff' }); response.end(bytes); return;
          }
          const token = bearer(request);
          if (!token) throw new HttpError(401, 'UNAUTHORIZED');
          const viewer = request.headers['x-tpv-screen-viewer'];
          if (headerCount(request, 'x-tpv-screen-viewer') !== 1 || !isRelayUuid(viewer)) throw new HttpError(400, 'INVALID_VIEWER');
          const room = await options.broker.lookup(screen[1]);
          if (!room?.online) throw new HttpError(404, 'SCREEN_UNAVAILABLE');
          const frame = screens.frame(screen[1], room, client + ':' + viewer, token);
          if (!frame) throw new HttpError(404, 'SCREEN_UNAVAILABLE');
          response.writeHead(200, { 'Content-Type': 'image/jpeg', 'Content-Length': frame.length, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' }); response.end(frame); return;
        }
        if (path === '/v1/mobile/nearby' && options.mobileEnabled) {
          if (!limits.take('nearby:' + client, 60)) throw new HttpError(429, 'RATE_LIMITED');
          respond(response, 200, { rooms: await nearby.discover(client, slug => options.broker.lookup(slug)), method: 'same-egress' }); return;
        }
        if (path === '/healthz') {
          const ready = options.isReady?.() ?? true;
          respond(response, ready ? 200 : 503, { status: ready ? 'ok' : 'unavailable', version: appVersion }); return;
        }
        const lookup = LOOKUP_ROUTE.exec(path);
        if (lookup) {
          if (!isRelaySlug(lookup[1])) throw new HttpError(400, 'INVALID_SLUG');
          if (!limits.take('lookup:' + client, 600)) throw new HttpError(429, 'RATE_LIMITED');
          const room = await options.broker.lookup(lookup[1]);
          if (!room) throw new HttpError(404, 'ROOM_UNAVAILABLE');
          respond(response, 200, room); return;
        }
        if (path === '/') {
          if (options.mobileEnabled) {
            response.writeHead(302, { Location: '/app/?rooms=1', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' }).end();
            return;
          }
          respond(response, 200, '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>The Proper Volume Karaoke Queue</title><main><h1>The Proper Volume Karaoke Queue</h1><p>Open the session link shared by your karaoke host to choose a song and join the queue.</p><p>Hosts create a session in The Proper Volume Karaoke Booth application.</p></main></html>', true); return;
        }
        const invitedRoom = mobileRoomInvitePath(path);
        if (invitedRoom) {
          const destination = options.mobileEnabled ? '/app/?room=' + invitedRoom : '/' + invitedRoom;
          response.writeHead(302, { Location: destination, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' }).end();
          return;
        }
        if (/^\/assets\/[A-Za-z0-9_.-]+\.(?:js|css|woff2?)$/.test(path)) {
          if (await options.staticHandler(request, response)) return;
        } else if (isRelaySlug(path.replace(/^\//, '').replace(/\/$/, ''))) {
          const slug = path.slice(1).replace(/\/$/, '');
          if (options.mobileEnabled && await options.broker.hasMobileCoHosts(slug)) {
            response.writeHead(302, { Location: '/app/?room=' + slug, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' }).end();
            return;
          }
          request.url = '/singer/';
          try { if (await options.staticHandler(request, response)) return; }
          finally { request.url = path; }
        }
        throw new HttpError(404, 'NOT_FOUND');
      }
      if (request.method !== 'POST') throw new HttpError(405, 'METHOD_NOT_ALLOWED');
      if ((path === '/v1/mobile/hosts' || path === '/v1/mobile/catalog') && options.mobileEnabled) {
        if (request.headers.origin !== origin.origin) throw new HttpError(403, 'ORIGIN_REQUIRED');
        if (!limits.take(path + ':' + client, path.endsWith('/hosts') ? 5 : 60, path.endsWith('/hosts') ? 60 * 60_000 : 60_000) ||
            !limits.take(path, path.endsWith('/hosts') ? 200 : 600)) throw new HttpError(429, 'RATE_LIMITED');
        const input = await readJson(request, 2048, bodyTimeout);
        if (!input || typeof input !== 'object' || Array.isArray(input)) throw new HttpError(400, 'INVALID_REQUEST');
        if (path.endsWith('/hosts')) {
          const keys = Object.keys(input);
          if (!keys.length) { respond(response, 200, mobile.issue()); return; }
          if (keys.length !== 1 || !('deviceProof' in input) || typeof input.deviceProof !== 'string' ||
              !/^[A-Za-z0-9_-]{43}$/.test(input.deviceProof)) throw new HttpError(400, 'INVALID_REQUEST');
          respond(response, 200, mobile.issue(input.deviceProof)); return;
        }
        const order = 'order' in input ? input.order : undefined;
        if (Object.keys(input).some(key => !['query', 'source', 'cursor', 'order'].includes(key)) || !('query' in input) ||
          typeof input.query !== 'string' || input.query.length > 200 || /[\x00-\x1f\x7f]/.test(input.query) ||
          (order !== undefined && order !== 'recent') ||
          (input.query.trim().length < 2 && !(input.query === '' && order === 'recent'))) throw new HttpError(400, 'INVALID_QUERY');
        const source = 'source' in input ? input.source : 'karaokenerds';
        const cursor = 'cursor' in input ? input.cursor : null;
        if (!(source === 'karaokenerds' || source === 'karafun' || source === 'partytyme') ||
          (order !== undefined && source !== 'karaokenerds') ||
          (cursor !== null && (source !== 'karaokenerds' || typeof cursor !== 'string' || !/^[A-Za-z0-9_-]{1,512}$/.test(cursor)))) throw new HttpError(400, 'INVALID_QUERY');
        // Older mobile clients may still send a saved public provider preference.
        if (source !== 'karaokenerds') { respond(response, 200, { items: [], nextCursor: null }); return; }
        respond(response, 200, await (options.mobileCatalog ?? searchMobileCatalog)(input.query.trim(), controller.signal, undefined, cursor, order === 'recent')); return;
      }
      const host = HOST_ROUTE.exec(path);
      if (host) {
        const token = bearer(request);
        const digest = createHash('sha256').update(token ?? '').digest();
        let ownerId: string | undefined;
        for (const owner of owners) if (timingSafeEqual(digest, owner.hash)) ownerId = owner.id;
        if (!ownerId && token && options.mobileEnabled) ownerId = mobile.authenticate(token);
        if (!token || !ownerId) { if (!limits.take('failed-host:' + client, 30)) throw new HttpError(429, 'RATE_LIMITED'); throw new HttpError(401, 'UNAUTHORIZED'); }
        const attachment = request.headers[HOST_ATTACHMENT_HEADER];
        if (attachment !== undefined && (headerCount(request, HOST_ATTACHMENT_HEADER) !== 1 || !isRelaySecret(attachment)))
          throw new HttpError(400, 'INVALID_HOST_ATTACHMENT');
        if (!limits.take('owner:' + ownerId, 3_000) || host[1] === 'open' && !limits.take('open:' + ownerId, 120, 3_600_000)) throw new HttpError(429, 'RATE_LIMITED');
        const input = await readJson(request, host[1] === 'reply' ? MAX_HOST_REPLY_BYTES : host[1] === 'screen' ? Math.ceil(SCREEN_FRAME_BYTES * 4 / 3) + 2048 :
          host[1] === 'inbox' ? 64 * 1024 : 8192, bodyTimeout);
        if (controller.signal.aborted) return;
        if (host[1] === 'recover') {
          const value = parseHostRecover(input); if (!value) throw new HttpError(400, 'INVALID_RECOVERY');
          respond(response, 200, await options.broker.recover(ownerId, value, () => {
            screens.clear(value); options.backgroundAlerts?.reattach(value);
          })); return;
        }
        if (host[1] === 'release') {
          const value = parseHostRelease(input); if (!value) throw new HttpError(400, 'INVALID_RELEASE');
          respond(response, 200, await options.broker.release(ownerId, value)); return;
        }
        if (host[1] === 'inbox') {
          if (!options.backgroundAlerts) throw new HttpError(404, 'NOT_FOUND');
          if (!input || typeof input !== 'object' || Array.isArray(input) ||
              !['events,generation,roomId', 'events,generation,membership,roomId'].includes(Object.keys(input).sort().join(',')))
            throw new HttpError(400, 'INVALID_INBOX_EVENTS');
          const value = input as Record<string, unknown>;
          const identity = parseRoomIdentity({ roomId: value.roomId, generation: value.generation });
          const events = parseBackgroundInboxEvents(value.events);
          const membership = Object.hasOwn(value, 'membership') ? parseBackgroundInboxMembership(value.membership) : undefined;
          if (!identity || !events || membership === null) throw new HttpError(400, 'INVALID_INBOX_EVENTS');
          const lease = await options.broker.screenLease(ownerId, identity, attachment);
          if (controller.signal.aborted) return;
          options.backgroundAlerts.observeInbox(lease, events, membership);
          respond(response, 200, { ok: true }); return;
        }
        if (host[1] === 'screen') {
          if (!input || typeof input !== 'object' || Array.isArray(input)) throw new HttpError(400, 'INVALID_SCREEN');
          const value = input as Record<string, unknown>;
          if (!isRelayUuid(value.roomId) || !isRelayUuid(value.generation) || !isRelayUuid(value.streamId) ||
              !['start', 'stop', 'frame'].includes(String(value.action))) throw new HttpError(400, 'INVALID_SCREEN');
          const keys = Object.keys(value).sort().join(',');
          if (keys !== (value.action === 'frame' ? 'action,frame,generation,roomId,sequence,streamId' : value.action === 'start' ? 'action,generation,roomId,streamId,viewerDigest' : 'action,generation,roomId,streamId')) throw new HttpError(400, 'INVALID_SCREEN');
          const identity = { roomId: value.roomId, generation: value.generation };
          const lease = await options.broker.screenLease(ownerId, identity, attachment);
          if (controller.signal.aborted) return;
          if (value.action === 'start') { if (typeof value.viewerDigest !== 'string') throw new HttpError(400, 'INVALID_SCREEN'); screens.start(lease, value.streamId, value.viewerDigest); }
          else if (value.action === 'stop') screens.clear(identity, value.streamId);
          else {
            if (!limits.take('screen-upload:' + ownerId, 120) || !limits.take('screen-upload-global', 6000)) throw new HttpError(429, 'RATE_LIMITED');
            if (typeof value.frame !== 'string' || value.frame.length > Math.ceil(SCREEN_FRAME_BYTES * 4 / 3) || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value.frame) || !Number.isSafeInteger(value.sequence)) throw new HttpError(400, 'INVALID_SCREEN');
            screens.publish(lease, value.streamId, value.sequence as number, Buffer.from(value.frame, 'base64'));
          }
          respond(response, 200, { ok: true, ...(value.action === 'start' && screenOrigin ? { viewerOrigin: screenOrigin.origin } : {}) }); return;
        }
        if (host[1] === 'open') {
          const value = parseHostOpen(input); if (!value) throw new HttpError(400, 'INVALID_OPEN');
          const room = await options.broker.open(ownerId, value);
          nearby.record(room, client, request.headers['x-tpv-room-discovery'] === 'yes');
          respond(response, 200, room); return;
        }
        if (host[1] === 'reply') { respond(response, 200, await options.broker.reply(ownerId, input, attachment)); return; }
        const identity = parseRoomIdentity(input); if (!identity) throw new HttpError(400, 'INVALID_ROOM');
        if (host[1] === 'close') { const result = await options.broker.close(ownerId, identity, attachment); screens.clear(identity); profileDirectory.close(identity); options.backgroundAlerts?.close(identity); respond(response, 200, result); nearby.forget(identity.roomId); return; }
        if (host[1] === 'detach') {
          const result = await options.broker.detach(ownerId, identity, attachment);
          screens.clear(identity); options.backgroundAlerts?.pause(identity); nearby.forget(identity.roomId);
          respond(response, 200, result); return;
        }
        const mode = request.headers['x-tpv-cohost-mode'];
        if (mode !== undefined && (headerCount(request, 'x-tpv-cohost-mode') !== 1 || mode !== 'open' && mode !== 'closed'))
          throw new HttpError(400, 'INVALID_COHOST_MODE');
        const coHostMode = mode === 'open' || mode === 'closed' ? mode : undefined;
        const roomModeration = request.headers[ROOM_MODERATION_HOST_HEADER];
        if (roomModeration !== undefined && (headerCount(request, ROOM_MODERATION_HOST_HEADER) !== 1 || roomModeration !== '1'))
          throw new HttpError(400, 'INVALID_ROOM_MODERATION_CAPABILITY');
        const roomRules = request.headers[ROOM_RULES_HOST_HEADER];
        if (roomRules !== undefined && (headerCount(request, ROOM_RULES_HOST_HEADER) !== 1 || roomRules !== '1'))
          throw new HttpError(400, 'INVALID_ROOM_RULES_CAPABILITY');
        const livePhoto = request.headers[PHOTO_LIVE_HOST_HEADER];
        if (livePhoto !== undefined && (headerCount(request, PHOTO_LIVE_HOST_HEADER) !== 1 || livePhoto !== '1'))
          throw new HttpError(400, 'INVALID_LIVE_PHOTO_CAPABILITY');
        const catalogSourceFilter = request.headers[GUEST_CATALOG_SOURCE_FILTER_HOST_HEADER];
        if (catalogSourceFilter !== undefined &&
          (headerCount(request, GUEST_CATALOG_SOURCE_FILTER_HOST_HEADER) !== 1 || catalogSourceFilter !== '1'))
          throw new HttpError(400, 'INVALID_CATALOG_SOURCE_FILTER_CAPABILITY');
        const songInvitations = request.headers[SONG_INVITATIONS_HOST_HEADER];
        if (songInvitations !== undefined && (headerCount(request, SONG_INVITATIONS_HOST_HEADER) !== 1 || songInvitations !== '1'))
          throw new HttpError(400, 'INVALID_SONG_INVITATIONS_CAPABILITY');
        const singerInbox = request.headers[SINGER_INBOX_HOST_HEADER];
        if (singerInbox !== undefined && (headerCount(request, SINGER_INBOX_HOST_HEADER) !== 1 || singerInbox !== '1'))
          throw new HttpError(400, 'INVALID_SINGER_INBOX_CAPABILITY');
        const profileLinks = request.headers[ROOM_PROFILE_LINKS_HOST_HEADER];
        if (profileLinks !== undefined && (headerCount(request, ROOM_PROFILE_LINKS_HOST_HEADER) !== 1 || profileLinks !== '1'))
          throw new HttpError(400, 'INVALID_PROFILE_LINKS_CAPABILITY');
        const emailHeader = request.headers[COHOST_EMAIL_GRANTS_HEADER];
        const emailProofs = emailHeader === undefined ? [] : parseCoHostEmailGrants(emailHeader);
        if (!emailProofs || emailHeader !== undefined && (!coHostMode || headerCount(request, COHOST_EMAIL_GRANTS_HEADER) !== 1))
          throw new HttpError(400, 'INVALID_COHOST_EMAIL_GRANTS');
        const turn = headerCount(request, BACKGROUND_TURN_HEADER) === 1 ? parseBackgroundTurn(request.headers[BACKGROUND_TURN_HEADER]) : undefined;
        const result = await options.broker.poll(ownerId, identity, controller.signal, coHostMode, roomModeration === '1',
          roomRules === '1', emailProofs, livePhoto === '1', catalogSourceFilter === '1', songInvitations === '1', options.backgroundAlerts ? lease => {
            if (coHostMode === 'closed') options.backgroundAlerts?.pause(identity);
            else options.backgroundAlerts?.observe(lease, turn);
          } : undefined, singerInbox === '1', profileLinks === '1', attachment);
        if (options.backgroundAlerts) {
          response.setHeader(BACKGROUND_ALERTS_HEADER, '1');
          response.setHeader(BACKGROUND_INBOX_HEADER, '1');
          response.setHeader(BACKGROUND_INBOX_MEMBERSHIP_HEADER, '1');
        }
        nearby.refresh(identity, client, coHostMode !== 'closed' && request.headers['x-tpv-room-discovery'] === 'yes');
        respond(response, 200, { ...identity, ...result }); return;
      }
      const guest = GUEST_ROUTE.exec(path);
      if (!guest || !isRelayUuid(guest[1]) || !isRelayUuid(guest[2])) throw new HttpError(404, 'NOT_FOUND');
      if (request.headers.origin !== origin.origin) throw new HttpError(403, 'ORIGIN_REQUIRED');
      const token = bearer(request);
      if (guest[3] === 'photo' && !token) throw new HttpError(401, 'UNAUTHORIZED');
      if (!limits.take('guest-ip:' + client, 3_000)) throw new HttpError(429, 'RATE_LIMITED');
      const anonymous = ['admission', 'join', 'resume'].includes(guest[3]);
      const scope = token ? createHash('sha256').update(token).digest('hex') : client;
      if (!limits.take((anonymous ? 'admission:' : 'session:') + guest[1] + ':' + scope, anonymous ? 300 : 120)) throw new HttpError(429, 'RATE_LIMITED');
      const photo = guest[3] === 'photo';
      if (photo && (!limits.take('photo:' + client, 10) || photoReaders >= 16)) throw new HttpError(429, 'RATE_LIMITED');
      if (photo) photoReaders++;
      let input: unknown;
      try { input = await readJson(request, photo ? MAX_PHOTO_BODY_BYTES : 8192, bodyTimeout); }
      finally { if (photo) photoReaders--; }
      const roomIdentity = { roomId: guest[1], generation: guest[2] };
      let verifiedEmailProof: string | undefined;
      let profileOwner: number | undefined;
      if (guest[3] === 'cohost') {
        if (!token || !input || typeof input !== 'object' || Array.isArray(input) ||
            Object.keys(input).some(key => key !== 'command')) throw new HttpError(400, 'INVALID_GUEST_REQUEST');
        const proof = request.headers['x-tpv-cohost-account'];
        const account = options.mobileEnabled && isRelaySecret(proof) && headerCount(request, 'x-tpv-cohost-account') === 1
          ? await options.mobileAccounts?.roomAccount(proof) : undefined;
        if (account) { input = { ...input, accountKey: account.accountKey }; profileOwner = account.accountId; }
        if (account?.verifiedEmail) verifiedEmailProof = coHostEmailProof(roomIdentity, account.verifiedEmail);
      } else if (guest[3] === 'account-contact') {
        if (!token || !input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).length !== 1 ||
            !Object.hasOwn(input, 'action') || !('action' in input) || !isRoomEmailAction(input.action)) throw new HttpError(400, 'INVALID_GUEST_REQUEST');
        const proof = request.headers['x-tpv-cohost-account'];
        const account = options.mobileEnabled && isRelaySecret(proof) ? await options.mobileAccounts?.roomAccount(proof) : undefined;
        if (!account || (input.action === 'share' && !account.email)) throw new HttpError(401, 'UNAUTHORIZED');
        input = { action: input.action, accountKey: account.accountKey, ...(input.action === 'share' ? { email: account.email } : {}) };
      }
      const parsed = parseGuestRequest(guest[3], input, token);
      if (!parsed) throw new HttpError(400, 'INVALID_GUEST_REQUEST');
      const includeSongInvitations = request.headers[SONG_INVITATIONS_HEADER] === '1' && headerCount(request, SONG_INVITATIONS_HEADER) === 1;
      const includeSingerInbox = parsed.operation === 'snapshot' && request.headers[SINGER_INBOX_HEADER] === '1' &&
        headerCount(request, SINGER_INBOX_HEADER) === 1;
      if (includeSingerInbox) parsed.payload.singerInbox = true;
      if (parsed.operation === 'song-invitations' && !includeSongInvitations) throw new HttpError(404, 'song-invitations-unavailable');
      const includeRoomRules = parsed.operation === 'snapshot' && request.headers[ROOM_RULES_CLIENT_HEADER] === '1' &&
        headerCount(request, ROOM_RULES_CLIENT_HEADER) === 1;
      if (includeRoomRules) parsed.payload.roomRules = true;
      if (parsed.operation === 'join' || includeRoomRules) {
        const version = request.headers[ROOM_RULES_ACCEPTED_HEADER];
        if (version !== undefined) {
          if (!isRoomRulesVersion(version) || headerCount(request, ROOM_RULES_ACCEPTED_HEADER) !== 1)
            throw new HttpError(400, 'INVALID_ROOM_RULES_VERSION');
          parsed.payload.roomRulesVersion = version;
        }
      }
      const singerIdentity = request.headers[REMOTE_SINGER_IDENTITY_HEADER] === '1';
      if (parsed.operation === 'join' && singerIdentity) {
        parsed.payload.singerIdentity = true;
        const deviceProof = request.headers[REMOTE_SINGER_DEVICE_HEADER];
        if (deviceProof !== undefined) {
          if (headerCount(request, REMOTE_SINGER_DEVICE_HEADER) !== 1 || !isRelaySecret(deviceProof))
            throw new HttpError(400, 'INVALID_GUEST_REQUEST');
          parsed.payload.deviceProof = deviceProof;
        }
        const proof = request.headers['x-tpv-cohost-account'];
        if (proof !== undefined) {
          if (headerCount(request, 'x-tpv-cohost-account') !== 1 || !isRelaySecret(proof))
            throw new HttpError(401, 'UNAUTHORIZED');
          const account = options.mobileEnabled ? await options.mobileAccounts?.roomAccount(proof) : undefined;
          if (!account) throw new HttpError(401, 'UNAUTHORIZED');
          parsed.payload.accountKey = account.accountKey;
          profileOwner = account.accountId;
        }
      }
      if (controller.signal.aborted) return;
      const includeProfileLinks = request.headers[ROOM_PROFILE_LINKS_HEADER] === '1' && headerCount(request, ROOM_PROFILE_LINKS_HEADER) === 1;
      const result = await options.broker.invoke(roomIdentity, parsed, controller.signal, verifiedEmailProof, includeProfileLinks);
      if (result.status === 200 && profileOwner !== undefined) profileDirectory.admit(roomIdentity, profileOwner);
      const withProfileLinks = (body: typeof result.body) => body && includeProfileLinks && result.privateProfileLinks
        ? profileDirectory.project(roomIdentity, parsed.operation, body, result.privateProfileLinks) : body;
      if (result.status === 200 && (parsed.operation === 'join' || parsed.operation === 'cohost') && typeof parsed.payload.accountKey === 'string')
        options.backgroundAlerts?.admit(roomIdentity, parsed.payload.accountKey, parsed.operation === 'cohost');
      // Earlier native apps strictly validate the fields they negotiated.
      const includeSources = request.headers[GUEST_CATALOG_HEADER] === GUEST_CATALOG_WITH_SOURCES;
      const includeRotation = request.headers[GUEST_ROTATION_HEADER] === '1';
      const includeSongOffers = request.headers[SONG_OFFERS_HEADER] === '1';
      const includeMetadata = request.headers[GUEST_SONG_METADATA_HEADER] === '1';
      const includeCatalogOrder = request.headers[GUEST_CATALOG_ORDER_HEADER] === '1';
      const includeCatalogSourceFilter = request.headers[GUEST_CATALOG_SOURCE_FILTER_HEADER] === '1';
      const includeAdjustments = request.headers[GUEST_REQUEST_ADJUSTMENTS_HEADER] === '1';
      const includeSubscribedSources = request.headers[GUEST_SUBSCRIBED_CATALOG_HEADER] === '1';
      const includePhotoReview = request.headers[PHOTO_REVIEW_HEADER] === '1' && headerCount(request, PHOTO_REVIEW_HEADER) === 1;
      const includePhotoLive = request.headers[PHOTO_LIVE_HEADER] === '1' && headerCount(request, PHOTO_LIVE_HEADER) === 1;
      const legacyIdentity = !singerIdentity &&
        (parsed.operation === 'admission' && result.status === 200 || parsed.operation === 'join' && result.status === 409);
      const legacyRoomData = result.status === 200 && (parsed.operation === 'snapshot' || parsed.operation === 'catalog') &&
        (!includeSources || !includeRotation || !includeSongOffers || !includeMetadata || !includeCatalogOrder ||
          parsed.operation === 'snapshot' && (!includeAdjustments || !includeSubscribedSources ||
            !includeCatalogSourceFilter && result.body?.catalogSourceFilter === true ||
            !includeSongInvitations && result.body?.songInvitationsEnabled === true ||
            !includeSingerInbox && result.body?.singerInbox !== undefined ||
            !includeRoomRules && result.body?.roomRules !== undefined || !includePhotoReview && result.body?.photoReviewRequired === true ||
            !includePhotoLive && result.body?.photoLive === true));
      if (legacyIdentity || legacyRoomData) {
        const legacy = projectGuestResponse(parsed.operation, result.status, result.body, includeSources, includeRotation, includeSongOffers, includeMetadata,
          includeAdjustments, includeSubscribedSources, singerIdentity, includeCatalogOrder, includeRoomRules, includePhotoReview, includePhotoLive,
          includeCatalogSourceFilter, includeSongInvitations, includeSingerInbox);
        if (!legacy) throw new HttpError(503, 'UNAVAILABLE');
        respond(response, legacy.status, await withProfileLinks(legacy.body)); return;
      }
      respond(response, result.status, await withProfileLinks(result.body));
    } catch (error) {
      const status = error instanceof HttpError || error instanceof RelayError ? error.status : 503;
      const code = error instanceof HttpError || error instanceof RelayError ? error.code : 'UNAVAILABLE';
      if (status === 413 || status === 408 || !request.complete) { response.setHeader('Connection', 'close'); request.resume(); }
      respond(response, status, { error: code });
    } finally { response.removeListener('close', disconnected); }
  };
}

export async function startQueueRelayService(options: Options & { port: number; adminActivity?: RelayAdminActivityConfig;
  closeDependencies: () => void | Promise<void>; onAdminActivityFailure?: () => void }) {
  if (!Number.isSafeInteger(options.port) || options.port < 0 || options.port > 65535) throw new Error('Invalid relay port.');
  let stopping: Promise<void> | undefined;
  let activity: Awaited<ReturnType<typeof startRelayAdminActivityService>> | undefined;
  let activityFailed = false;
  const failActivity = () => {
    if (activityFailed) return;
    activityFailed = true;
    try { options.onAdminActivityFailure?.(); } catch { /* An optional diagnostic must not stop the relay. */ }
  };
  // Only accept activity while its private observer is available.
  const handler = createQueueRelayHandler(options, () =>
    activity && !activityFailed && !stopping && (options.isReady?.() ?? true) ? options.localPresence : undefined);
  const server = createServer((request, response) => { void handler(request, response).catch(() => response.destroy()); });
  server.maxConnections = 256; server.headersTimeout = 10_000; server.requestTimeout = 30_000; server.keepAliveTimeout = 2_000;
  await new Promise<void>((resolve, reject) => {
    const failed = (error: Error) => { server.removeListener('listening', ready); reject(error); };
    const ready = () => { server.removeListener('error', failed); resolve(); };
    server.once('error', failed); server.once('listening', ready); server.listen(options.port, '127.0.0.1');
  });
  const address = server.address();
  if (!address || typeof address === 'string' || address.address !== '127.0.0.1') { server.close(); throw new Error('Invalid relay listener.'); }
  const stop = () => stopping ??= (async () => {
    const activityStop = activity?.stop().catch(failActivity);
    let fenceFailed = false;
    try { await options.broker.stop(); } catch { fenceFailed = true; }
    try { await new Promise<void>((resolve, reject) => {
      const force = setTimeout(() => server.closeAllConnections(), 5_000); force.unref();
      server.close(error => { clearTimeout(force); error ? reject(error) : resolve(); }); server.closeIdleConnections();
    }); } finally { await Promise.all([activityStop, options.closeDependencies()]); }
    if (fenceFailed) throw new Error('Relay shutdown failed.');
  })();
  server.on('error', () => { try { options.onFailure?.(); } catch {} void stop().catch(() => {}); });
  if (options.adminActivity) {
    try {
      activity = await startRelayAdminActivityService({ ...options.adminActivity, broker: options.broker,
        localPresence: options.localPresence, isReady: options.isReady, onFailure: failActivity });
    } catch { failActivity(); }
    if (stopping) {
      await activity?.stop().catch(failActivity);
      await stopping;
      throw new Error('Relay stopped during startup.');
    }
  }
  return { port: address.port, adminActivityPort: activity?.port, stop };
}
