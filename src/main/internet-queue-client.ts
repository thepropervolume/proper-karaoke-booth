import { BACKGROUND_ALERTS_HEADER, BACKGROUND_INBOX_HEADER, BACKGROUND_INBOX_MEMBERSHIP_HEADER, BACKGROUND_TURN_HEADER, encodeBackgroundTurn } from '../domain/background-alerts';
import { SINGER_INBOX_HOST_HEADER } from '../domain/singer-inbox';
/** Outbound, host-authenticated relay client. It never opens a listener or proxies URLs. */
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { constants, type Stats } from 'node:fs';
import { lstat, open, rename, unlink, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join } from 'node:path';
import { INTERNET_QUEUE_ORIGIN, validateSessionSlug, type InternetSessionStatus } from '../remote/internet-session-control';
import { RemoteAuthorityCoordinator } from './remote-authority-coordinator';
import { JoinRevisionConflict, RemoteSingerNameConflict } from './remote-queue';
import { RemoteRelayScope } from './remote-relay-scope';
import { ROOM_PROFILE_LINKS_HOST_HEADER } from '../domain/room-profile-links';
import type { GuestAuthority } from './remote-guest-api';
import { parseGuestRequest, RELAY_OPERATIONS } from '../relay/protocol';
import { GUEST_CATALOG_SOURCE_FILTER_HOST_HEADER, parseGuestCatalogRequest } from '../domain/guest-catalog-search';
import { COHOST_EMAIL_GRANTS_HEADER } from '../relay/cohost-email-proof';
import type { CoHostAuthority, PermanentCoHosts } from './cohost-access';
import type { LocalPresenceIdentity } from './local-show-presence-http';
import { MAX_PHOTO_BODY_BYTES, PHOTO_LIVE_HOST_HEADER } from '../domain/photo';
import { isCoHostAccountKey } from '../domain/cohost';
import { ROOM_MODERATION_HOST_HEADER } from '../domain/room-moderation';
import { SONG_INVITATIONS_HOST_HEADER } from '../domain/song-offers';
import { isRoomRulesVersion, ROOM_RULES_HOST_HEADER } from '../domain/room-rules';
import { LIVE_QUEUE_RECOVERY_MS, LiveQueueRecoveryFile, type LiveQueueSavedState, type LiveQueueCheckpoint, type SavedRoom } from './live-queue-recovery';

type Fetcher = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
type Connection = { baseUrl: typeof INTERNET_QUEUE_ORIGIN; ownerToken: string; attachment?: string };
type Room = { roomId: string; generation: string; slug: string; publicUrl: string; expiresAt: number; pollAfterMs: number };
export type InternetGuestCall = { requestId: string; operation: string; payload: unknown; session?: string; profileLinks?: true };
export type InternetGuestReply = { requestId: string; status: 200 | 400 | 409; body: unknown };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SECRET = /^[A-Za-z0-9_-]{43}$/;
const OWNER = /^[A-Za-z0-9._~-]{32,256}$/;
const OPERATIONS = new Set<string>(RELAY_OPERATIONS);
const MAX_PAYLOAD = 8192, MAX_REPLY = 2 * 1024 * 1024, MAX_POLL = 512 * 1024;
// The relay allows sixteen outstanding guest requests per room. Keep the same
// bound locally even after a guest times out and the relay frees its slot.
const MAX_PENDING_REPLIES = 16;
// The broker has a 15-second guest RPC deadline. Do not start a mutation
// that has already spent most of that time waiting behind another operation.
// A mutation that has started is allowed to finish and save its real outcome.
const MAX_MUTATION_WAIT_MS = 10_000;
const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const exact = (value: Record<string, unknown>, keys: string[]) => Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
const bytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value));
// POSIX ownership/mode can be checked here. On Windows the installer/operator
// must provision a protected current-user + SYSTEM ACL; Node mode bits do not prove it.
const privateFile = (info: { mode: number; uid: number; isFile(): boolean }) => info.isFile() && (process.platform === 'win32' ||
  (typeof process.getuid === 'function' && info.uid === process.getuid() && (info.mode & 0o077) === 0));

/** Reuses the guest authority's allowlisted methods; no HTTP request can select a host operation. */
export function dispatchInternetGuestCall(authority: GuestAuthority, call: InternetGuestCall, invitation: () => string): InternetGuestReply {
  const denied = (): InternetGuestReply => ({ requestId: call.requestId, status: 400, body: { error: 'Request could not be completed.' } });
  try {
    if (!record(call) || typeof call.requestId !== 'string' || !UUID.test(call.requestId) ||
        Object.keys(call).some(key => !['requestId', 'operation', 'payload', 'session', 'profileLinks'].includes(key)) ||
        call.profileLinks !== undefined && call.profileLinks !== true || !record(call.payload) || bytes(call.payload) > MAX_PAYLOAD || !OPERATIONS.has(call.operation)) return denied();
    const payload = call.payload, session = call.session, profiles = call.profileLinks === true ? 'requested' : undefined;
    const guest = () => { if (typeof session !== 'string' || !SECRET.test(session)) throw new Error(); return session; };
    let body: unknown;
    switch (call.operation) {
      case 'admission':
        if (!exact(payload, []) || session !== undefined) return denied();
        body = { ...authority.admissionInfo(invitation()), singerIdentity: true }; break;
      case 'join': {
        if (session !== undefined) return denied();
        const parsed = parseGuestRequest('join', payload, session, true);
        if (!parsed) return denied();
        const { joinId, resumeSecret, name, expectedRevision, deviceProof, accountKey, roomRulesVersion } = parsed.payload;
        body = authority.join(invitation(), joinId, resumeSecret, name, expectedRevision, undefined, {
          ...(typeof deviceProof === 'string' ? { deviceProof } : {}),
          ...(isCoHostAccountKey(accountKey) ? { accountKey } : {}),
          ...(isRoomRulesVersion(roomRulesVersion) ? { roomRulesVersion } : {}),
        });
        break;
      }
      case 'resume':
        if (!exact(payload, ['resumeSecret']) || session !== undefined) return denied();
        body = authority.resume(payload.resumeSecret); break;
      case 'snapshot': {
        const token = guest(), parsed = parseGuestRequest('snapshot', payload, token, true);
        if (!parsed || parsed.payload.roomRules && !authority.guestRoomRules) return denied();
        const version = parsed.payload.roomRulesVersion;
        const roomRules = parsed.payload.roomRules
          ? authority.guestRoomRules?.(token, undefined, isRoomRulesVersion(version) ? version : undefined) : undefined;
        body = { ...authority.snapshot(token, undefined, profiles, parsed.payload.singerInbox === true), ...(roomRules ? { roomRules } : {}),
          ...(parsed.payload.singerInbox && authority.notifications ? { singerInbox: authority.notifications(token) } : {}) };
        break;
      }
      case 'catalog': {
        const catalog = parseGuestCatalogRequest(payload);
        if (!catalog) return denied();
        body = authority.catalog(guest(), catalog.offset, catalog.limit, catalog.query, undefined, catalog.source); break;
      }
      case 'song-offers':
        if (exact(payload, []) && authority.songOffers) body = authority.songOffers(guest(), undefined, false, profiles);
        else if (exact(payload, ['command']) && authority.changeSongOffer) body = authority.changeSongOffer(guest(), payload.command);
        else return denied();
        break;
      case 'song-invitations':
        if (exact(payload, []) && authority.songInvitations) body = authority.songInvitations(guest(), undefined, profiles);
        else if (exact(payload, ['command']) && authority.changeSongInvitation) body = authority.changeSongInvitation(guest(), payload.command);
        else return denied();
        break;
      case 'moderation': {
        const parsed = parseGuestRequest('moderation', payload, guest());
        if (!parsed || !authority.roomModeration) return denied();
        body = authority.roomModeration(parsed.session, parsed.payload.command, undefined, profiles); break;
      }
      case 'outcome':
        if (!exact(payload, ['commandId'])) return denied();
        body = authority.outcome(guest(), payload.commandId); break;
      case 'request':
        if (!exact(payload, ['command'])) return denied();
        body = authority.submit(guest(), payload.command); break;
      case 'withdraw':
        if (!exact(payload, ['command'])) return denied();
        body = authority.withdraw(guest(), payload.command); break;
      case 'availability':
        if (!exact(payload, ['command']) || !authority.setAvailability) return denied();
        body = authority.setAvailability(guest(), payload.command); break;
      case 'missing-request':
        if (!exact(payload, ['command'])) return denied();
        body = authority.submitMissing(guest(), payload.command); break;
      default: return denied();
    }
    if (bytes(body) > MAX_REPLY - 1024) return denied();
    return { requestId: call.requestId, status: 200, body };
  } catch (error) {
    if (call.operation === 'join' && error instanceof JoinRevisionConflict) return { requestId: call.requestId, status: 409, body: { error: 'REVISION_CONFLICT' } };
    if (call.operation === 'join' && error instanceof RemoteSingerNameConflict)
      return { requestId: call.requestId, status: 409, body: { error: record(call.payload) && call.payload.singerIdentity === true ? error.code : 'REVISION_CONFLICT' } };
    return denied();
  }
}

/** Catalog lookup, applause and photos can wait for an external authority. */
export async function dispatchInternetGuestCallAsync(authority: GuestAuthority, call: InternetGuestCall, invitation: () => string): Promise<InternetGuestReply> {
  if (call.operation === 'account-contact') {
    try {
      const request = parseGuestRequest('account-contact', call.payload, call.session);
      if (!UUID.test(call.requestId) || !request?.session || !authority.accountContact) throw new Error();
      const body = authority.accountContact(request.session, request.payload);
      return { requestId: call.requestId, status: 200, body };
    } catch { return { requestId: call.requestId, status: 400, body: { error: 'Request could not be completed.' } }; }
  }
  if (call.operation === 'cohost') {
    try {
      const request = parseGuestRequest('cohost', call.payload, call.session, true);
      if (!UUID.test(call.requestId) || !request?.session || !authority.coHost) throw new Error();
      const body = await authority.coHost(request.session, request.payload, call.profileLinks === true ? 'requested' : undefined);
      if (bytes(body) > MAX_REPLY - 1024) throw new Error();
      return { requestId: call.requestId, status: 200, body };
    } catch { return { requestId: call.requestId, status: 400, body: { error: 'Co-host request could not be completed.' } }; }
  }
  if (call.operation === 'catalog' && authority.searchCatalog && record(call.payload) && call.payload.query) {
    const denied: InternetGuestReply = { requestId: call.requestId, status: 400, body: { error: 'Request could not be completed.' } };
    const payload = call.payload;
    try {
      const catalog = parseGuestCatalogRequest(payload);
      if (typeof call.requestId !== 'string' || !UUID.test(call.requestId) ||
        Object.keys(call).some(key => !['requestId', 'operation', 'payload', 'session', 'profileLinks'].includes(key)) ||
        !catalog || bytes(payload) > MAX_PAYLOAD || typeof call.session !== 'string' || !SECRET.test(call.session)) return denied;
      const body = await authority.searchCatalog(call.session, catalog.offset, catalog.limit, catalog.query, undefined, catalog.source);
      return bytes(body) > MAX_REPLY - 1024 ? denied : { requestId: call.requestId, status: 200, body };
    } catch { return denied; }
  }
  if (call.operation !== 'applause' && call.operation !== 'photo') return dispatchInternetGuestCall(authority, call, invitation);
  const denied = (): InternetGuestReply => ({ requestId: call.requestId, status: 400, body: { error: 'Request could not be completed.' } });
  try {
    if (!record(call) || typeof call.requestId !== 'string' || !UUID.test(call.requestId) ||
        Object.keys(call).some(key => !['requestId', 'operation', 'payload', 'session', 'profileLinks'].includes(key)) ||
        !record(call.payload) || !exact(call.payload, ['command']) || bytes(call.payload) > (call.operation === 'photo' ? MAX_PHOTO_BODY_BYTES : MAX_PAYLOAD) ||
        typeof call.session !== 'string' || !SECRET.test(call.session)) return denied();
    if (call.operation === 'photo' ? !authority.submitPhoto : !authority.applaud) return denied();
    const body = call.operation === 'photo'
      ? await authority.submitPhoto!(call.session, call.payload.command)
      : await authority.applaud!(call.session, call.payload.command);
    if (bytes(body) > MAX_REPLY - 1024) return denied();
    return { requestId: call.requestId, status: 200, body };
  } catch { return denied(); }
}

class ConnectionFileError extends Error {
  constructor(message: string, readonly missing = false) { super(message); }
}
class ShowRecoveryError extends Error {}

async function readConnection(file: string, requirePrivate = true): Promise<Connection> {
  const validFile = (info: Stats) => requirePrivate ? privateFile(info) : info.isFile();
  try {
    if (!isAbsolute(file)) throw new Error();
    const before = await lstat(file);
    if (!before.isFile() || before.size < 1 || before.size > 8192) throw new Error();
    if (!validFile(before)) throw new ConnectionFileError('The connection file must belong to your user account and be private. Use Choose Connection File to install it again.');
    const handle = await open(file, process.platform === 'win32' ? 'r' : constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    let data: Buffer;
    try {
      const stat = await handle.stat();
      if (!validFile(stat) || stat.dev !== before.dev || stat.ino !== before.ino || stat.size !== before.size || stat.mtimeMs !== before.mtimeMs || stat.ctimeMs !== before.ctimeMs) throw new Error();
      const bounded = Buffer.alloc(8193);
      const { bytesRead } = await handle.read(bounded, 0, bounded.length, 0);
      if (bytesRead !== stat.size) throw new Error();
      data = bounded.subarray(0, bytesRead);
      const after = await handle.stat(), named = await lstat(file);
      if (!validFile(after) || !validFile(named) || data.length > 8192 || after.size !== stat.size || after.mtimeMs !== stat.mtimeMs || after.ctimeMs !== stat.ctimeMs ||
          named.isSymbolicLink() || named.dev !== stat.dev || named.ino !== stat.ino || named.size !== stat.size || named.mtimeMs !== stat.mtimeMs || named.ctimeMs !== stat.ctimeMs) throw new Error();
    } finally { await handle.close(); }
    const parsed: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(data));
    if (!record(parsed) || !exact(parsed, ['baseUrl', 'ownerToken']) || parsed.baseUrl !== INTERNET_QUEUE_ORIGIN || typeof parsed.ownerToken !== 'string' || !OWNER.test(parsed.ownerToken)) throw new Error();
    return { baseUrl: INTERNET_QUEUE_ORIGIN, ownerToken: parsed.ownerToken };
  } catch (error) {
    if (error instanceof ConnectionFileError) throw error;
    if (requirePrivate && (error as NodeJS.ErrnoException)?.code === 'ENOENT') throw new ConnectionFileError(process.platform === 'win32'
      ? 'This computer needs a private internet-session connection file. Ask the room administrator to provision this device.'
      : 'This computer needs its own internet-session connection file. Ask the room administrator for one, then choose it here.', true);
    throw new ConnectionFileError('The connection file could not be read or is invalid. Ask the room administrator for a valid file for this computer.');
  }
}

/** Share only the existing first-party ownership proof, without rotating a Live Queue token. */
export async function localPresenceIdentity(file: string, deviceProof: () => Promise<string>): Promise<LocalPresenceIdentity> {
  try { return { ownerToken: (await readConnection(file)).ownerToken }; }
  catch (error) {
    if (!(error instanceof ConnectionFileError) || !error.missing) throw error;
    return { deviceProof: await deviceProof() };
  }
}

class RelayFailure extends Error {
  constructor(readonly retryable: boolean, readonly code = 0) { super('The internet session connection is unavailable.'); }
}

/** Bounded JSON on a single trusted HTTPS origin. Redirects and arbitrary proxy targets are forbidden. */
async function post(fetcher: Fetcher, config: Connection | null, operation: 'open' | 'poll' | 'reply' | 'close' | 'screen' | 'access' | 'inbox' | 'recover' | 'detach' | 'release', payload: unknown,
  signal: AbortSignal, timeoutMs: number, maxResponse = MAX_POLL, coHostMode?: 'open' | 'closed',
  roomModerationEnabled = false, emailProofs: readonly string[] = [], backgroundTurn?: string,
  negotiatedBackgroundAlerts?: (enabled: boolean, inbox: boolean, membership: boolean) => void): Promise<unknown> {
  const controller = new AbortController();
  let rejectAbort!: (reason: Error) => void;
  const cancelled = new Promise<never>((_, reject) => { rejectAbort = reject; });
  const abort = () => { controller.abort(); rejectAbort(new RelayFailure(true)); };
  signal.addEventListener('abort', abort, { once: true });
  if (signal.aborted) abort();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => { timer = setTimeout(() => { controller.abort(); reject(new RelayFailure(true)); }, timeoutMs); });
  const work = (async () => {
    try {
      if (!config && operation !== 'access') throw new RelayFailure(false);
      const path = operation === 'access' ? '/v1/mobile/hosts' : `/v1/relay/host/${operation}`;
      const response = await fetcher(INTERNET_QUEUE_ORIGIN + path, {
        method: 'POST', headers: { ...(config ? { Authorization: `Bearer ${config.ownerToken}` } : { Origin: INTERNET_QUEUE_ORIGIN }),
          'Content-Type': 'application/json', Accept: 'application/json', ...(coHostMode ? { 'X-TPV-CoHost-Mode': coHostMode } : {}),
          ...(config?.attachment && !['open', 'recover', 'release', 'access'].includes(operation) ? { 'X-TPV-Host-Attachment': config.attachment } : {}),
          ...(operation === 'poll' ? { [ROOM_RULES_HOST_HEADER]: '1', [PHOTO_LIVE_HOST_HEADER]: '1', [GUEST_CATALOG_SOURCE_FILTER_HOST_HEADER]: '1',
            [SONG_INVITATIONS_HOST_HEADER]: '1', [SINGER_INBOX_HOST_HEADER]: '1', [ROOM_PROFILE_LINKS_HOST_HEADER]: '1' } : {}),
          ...(emailProofs.length ? { [COHOST_EMAIL_GRANTS_HEADER]: emailProofs.join(',') } : {}),
          ...(roomModerationEnabled ? { [ROOM_MODERATION_HOST_HEADER]: '1' } : {}),
          ...(operation === 'poll' && backgroundTurn !== undefined ? { [BACKGROUND_TURN_HEADER]: backgroundTurn } : {}) },
        body: JSON.stringify(payload), signal: controller.signal, redirect: 'error', credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer',
      });
      if (controller.signal.aborted) { void response.body?.cancel().catch(() => {}); throw new RelayFailure(true); }
      if (!response.ok) { void response.body?.cancel().catch(() => {}); throw new RelayFailure(response.status === 429 || response.status >= 500, response.status); }
      if (operation === 'poll') negotiatedBackgroundAlerts?.(response.headers.get(BACKGROUND_ALERTS_HEADER) === '1',
        response.headers.get(BACKGROUND_INBOX_HEADER) === '1', response.headers.get(BACKGROUND_INBOX_MEMBERSHIP_HEADER) === '1');
      if (response.status === 204) return null;
      if (!response.body || !/^application\/json(?:\s*;|$)/i.test(response.headers.get('content-type') ?? '') || Number(response.headers.get('content-length') ?? 0) > maxResponse) throw new RelayFailure(false);
      const reader = response.body.getReader(), parts: Uint8Array[] = []; let size = 0;
      const cancel = () => { void reader.cancel().catch(() => {}); };
      controller.signal.addEventListener('abort', cancel, { once: true });
      try {
        for (;;) {
          const part = await reader.read(); if (part.done) break;
          size += part.value.byteLength; if (size > maxResponse || controller.signal.aborted) throw new RelayFailure(false);
          parts.push(part.value);
        }
      } finally { controller.signal.removeEventListener('abort', cancel); void reader.cancel().catch(() => {}); reader.releaseLock(); }
      if (controller.signal.aborted) throw new RelayFailure(true);
      return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(parts, size))) as unknown;
    } catch (error) { throw error instanceof RelayFailure ? error : new RelayFailure(true); }
  })();
  try { return await Promise.race([work, timeout, cancelled]); }
  finally { if (timer) clearTimeout(timer); signal.removeEventListener('abort', abort); }
}

function room(value: unknown, slug: string): Room {
  if (!record(value) || typeof value.roomId !== 'string' || !UUID.test(value.roomId) || typeof value.generation !== 'string' || !UUID.test(value.generation) ||
      value.slug !== slug || value.publicUrl !== `${INTERNET_QUEUE_ORIGIN}/${slug}` || !Number.isSafeInteger(value.expiresAt) || (value.expiresAt as number) <= Date.now() ||
      !Number.isSafeInteger(value.pollAfterMs) || (value.pollAfterMs as number) < 0 || (value.pollAfterMs as number) > 20000) throw new RelayFailure(false);
  return { roomId: value.roomId, generation: value.generation, slug, publicUrl: value.publicUrl as string,
    expiresAt: value.expiresAt as number, pollAfterMs: value.pollAfterMs as number };
}
function recoveryDeadline(value: unknown, current: Room): number {
  if (!record(value) || !exact(value, ['version', 'recoverUntil']) || value.version !== 1 || !Number.isSafeInteger(value.recoverUntil) ||
      Number(value.recoverUntil) <= Date.now() || Number(value.recoverUntil) > Math.min(current.expiresAt, Date.now() + LIVE_QUEUE_RECOVERY_MS + 2000)) throw new RelayFailure(false);
  return Number(value.recoverUntil);
}
function calls(value: unknown, current: Room, recovery = false): InternetGuestCall[] {
  if (!record(value) || !exact(value, recovery ? ['roomId', 'generation', 'requests', 'recovery'] : ['roomId', 'generation', 'requests']) || value.roomId !== current.roomId || value.generation !== current.generation || !Array.isArray(value.requests) || value.requests.length > 8) throw new RelayFailure(false);
  const ids = new Set<string>();
  for (const item of value.requests) {
    if (!record(item) || Object.keys(item).some(key => !['requestId', 'operation', 'payload', 'session', 'profileLinks'].includes(key)) || typeof item.requestId !== 'string' || !UUID.test(item.requestId) || ids.has(item.requestId) ||
        item.profileLinks !== undefined && item.profileLinks !== true || typeof item.operation !== 'string' || !OPERATIONS.has(item.operation) || !record(item.payload) ||
        bytes(item.payload) > (item.operation === 'photo' ? MAX_PHOTO_BODY_BYTES : MAX_PAYLOAD) ||
        item.session !== undefined && (typeof item.session !== 'string' || !SECRET.test(item.session))) throw new RelayFailure(false);
    ids.add(item.requestId);
  }
  return value.requests as InternetGuestCall[];
}
async function sleep(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return;
  await new Promise<void>(resolve => {
    const done = () => { clearTimeout(timer); signal.removeEventListener('abort', done); resolve(); };
    const timer = setTimeout(done, ms); signal.addEventListener('abort', done, { once: true });
  });
}

export type InternetQueueClientOptions = {
  coordinator: RemoteAuthorityCoordinator;
  configurationFile: string;
  deviceProof?: () => Promise<string>;
  publish?: (value: InternetSessionStatus) => void;
  suggestedSlug?: () => string;
  onMissingRequest?: () => void;
  writeClipboard?: (value: string) => void | Promise<void>;
  fetch?: Fetcher;
  /** Deterministic bounded delays for integration tests; normal operation uses 1–15 seconds. */
  reconnectDelayMs?: number;
  /** A bounded JPEG from the singer display only, never the host desktop. */
  screenFrame?: () => Buffer | null;
  coHost?: { permanent: PermanentCoHosts; operate: CoHostAuthority };
  recovery?: { file: string; showIdentity: () => string;
    preferences: () => { autoEnableLiveQueue: boolean; smartLiveQueueRecovery: boolean } };
};

export class InternetQueueClient {
  private state: InternetSessionStatus['state'] = 'stopped';
  private slug: string | null = null;
  private message = 'Start a session to invite singers.';
  private config: Connection | undefined;
  private automatic: { connection: Connection; expiresAt: number; deviceProof?: string } | undefined;
  private currentRoom: Room | undefined;
  private scope: RemoteRelayScope | undefined;
  private publishBackgroundInbox?: () => void;
  private admissionEnabled = true;
  private invitation = '';
  private invitationCreated = 0;
  private controller: AbortController | undefined;
  private opening: Promise<string | undefined> | undefined;
  private polling: Promise<void> | undefined;
  private stopping: Promise<void> | undefined;
  private configuring = false;
  private pendingOpen: { slug: string; openId: string; recovery?: { version: 1; secret: string; attachment: string } } | undefined;
  private disposed = false;
  private epoch = 0;
  private scopeRecoveryContext?: { scopeId: string; roomEpoch: string };
  private readonly recoveryFile?: LiveQueueRecoveryFile;
  private saved?: LiveQueueSavedState;
  private identity?: { showId: string; deviceHash: string };
  private recoveryLoaded = false;
  private recoveryBlocked = false;
  private recoveryVersion = 0;
  private screen: { id: string; secret: string; controller: AbortController; sequence: number; viewerOrigin: string; ready: boolean } | undefined;
  constructor(private readonly options: InternetQueueClientOptions) {
    if (!isAbsolute(options.configurationFile) || options.reconnectDelayMs !== undefined && (!Number.isInteger(options.reconnectDelayMs) || options.reconnectDelayMs < 0 || options.reconnectDelayMs > 15000)) throw new Error('Invalid internet-session options.');
    if (options.recovery) this.recoveryFile = new LiveQueueRecoveryFile(options.recovery.file);
    options.coordinator.onFailure(() => {
      this.controller?.abort(); this.closeScope(); this.state = 'failed'; this.message = 'The show needs recovery. Restart the app before opening another session.'; this.changed();
    });
  }
  private preferences() { return this.options.recovery?.preferences() ?? { autoEnableLiveQueue: false, smartLiveQueueRecovery: false }; }
  private async loadRecovery(): Promise<void> {
    if (!this.options.recovery || this.recoveryLoaded) return;
    const version = this.recoveryVersion;
    let proof: string;
    try {
      proof = 'owner:' + (await readConnection(this.options.configurationFile)).ownerToken;
      if (this.options.deviceProof) {
        const device = await this.options.deviceProof();
        if (!SECRET.test(device)) throw new Error('Private room identity is unavailable.');
        proof += ':device:' + device;
      }
    }
    catch (error) {
      if (!(error instanceof ConnectionFileError) || !error.missing || !this.options.deviceProof) throw error;
      const value = await this.options.deviceProof();
      if (!SECRET.test(value)) throw new Error('Private room identity is unavailable.');
      proof = 'device:' + value;
    }
    this.identity = { showId: this.options.recovery.showIdentity(), deviceHash: createHash('sha256').update(proof).digest('hex') };
    const saved = this.recoveryFile?.read();
    if (version !== this.recoveryVersion) return;
    this.recoveryLoaded = true;
    if (saved && saved.showId === this.identity.showId && saved.deviceHash === this.identity.deviceHash) this.saved = saved;
    else if (saved) { this.saved = undefined; this.recoveryFile?.remove(); }
  }
  private writeSaved(value: LiveQueueSavedState): void {
    this.recoveryFile?.write(value);
    this.saved = value;
  }
  private rememberActive(checkpoint?: LiveQueueCheckpoint): void {
    if (!this.identity || !this.recoveryFile || !this.slug) return;
    const active = this.preferences().autoEnableLiveQueue || this.preferences().smartLiveQueueRecovery;
    this.writeSaved({ version: 1, baseUrl: INTERNET_QUEUE_ORIGIN, ...this.identity, active, admissionsOpen: this.admissionEnabled, slug: this.slug,
      ...(active && checkpoint ? { checkpoint } : this.saved?.cleanup ? { cleanup: this.saved.cleanup } : {}),
      ...(this.currentRoom && { reservation: this.currentRoom }) });
  }
  private recoverable(): LiveQueueCheckpoint | undefined {
    const c = this.saved?.active && this.saved.checkpoint;
    return !this.recoveryBlocked && this.preferences().smartLiveQueueRecovery && c && c.recoverUntil > Date.now() && c.room.expiresAt > Date.now() ? c : undefined;
  }
  /** Terminal local intent is persisted before any network close, including when no client is running. */
  invalidateRecovery(): void {
    ++this.recoveryVersion; this.recoveryBlocked = true;
    const saved = this.saved ?? this.recoveryFile?.read();
    if (saved) this.writeSaved({ version: 1, baseUrl: INTERNET_QUEUE_ORIGIN, showId: saved.showId, deviceHash: saved.deviceHash,
      active: false, admissionsOpen: false, slug: saved.slug,
      ...((saved.checkpoint ?? saved.cleanup) && { cleanup: saved.checkpoint ?? saved.cleanup }), ...(saved.reservation && { reservation: saved.reservation }) });
    else this.recoveryFile?.remove();
    this.changed();
  }
  preferencesChanged(): void {
    if (!this.preferences().smartLiveQueueRecovery && !this.preferences().autoEnableLiveQueue) {
      const blocked = this.recoveryBlocked; this.invalidateRecovery(); this.recoveryBlocked = blocked; return;
    }
    if (!this.preferences().smartLiveQueueRecovery && this.saved?.checkpoint) {
      const { checkpoint: _checkpoint, ...saved } = this.saved;
      this.writeSaved({ ...saved, cleanup: _checkpoint });
    }
    if (!this.recoveryBlocked && this.currentRoom && ['online', 'reconnecting'].includes(this.state)) this.rememberActive(this.saved?.checkpoint);
    this.changed();
  }
  /** Called once after the show is restored paused and all host services are ready. */
  async startup(): Promise<void> {
    try {
      await this.loadRecovery();
      if (this.disposed || this.recoveryBlocked || this.state !== 'stopped') return;
      const saved = this.saved;
      if (saved?.cleanup) {
        this.state = 'failed'; this.message = 'The previous End Session was not confirmed. Choose End Session to finish its cleanup before opening another room.';
        this.changed(); return;
      }
      if (this.preferences().autoEnableLiveQueue && saved?.active && saved.admissionsOpen) {
        if (this.recoverable()) await this.resume();
        else { await this.stop(); await this.start({ slug: saved.slug }); }
      } else this.changed();
    } catch {
      this.message = 'Live Queue was not restarted. Check its status and start or resume it when ready.'; this.changed();
    }
  }
  async resume(): Promise<string | undefined> {
    if (this.disposed || this.opening || this.polling || this.stopping || this.currentRoom || this.scope || this.pendingOpen || this.configuring || !['stopped', 'failed'].includes(this.state))
      throw new Error('End the current session before resuming another.');
    await this.loadRecovery();
    if (this.disposed || this.opening || this.polling || this.stopping || this.currentRoom || this.scope || this.pendingOpen || this.configuring || !['stopped', 'failed'].includes(this.state))
      throw new Error('Wait for the current Live Queue action to finish.');
    const checkpoint = this.recoverable(), saved = this.saved;
    if (!checkpoint || !saved) throw new Error('This Live Queue recovery has expired or is unavailable. Start a new session.');
    const controller = new AbortController(), epoch = ++this.epoch;
    this.controller = controller; this.slug = saved.slug; this.state = 'starting'; this.message = 'Recovering your Live Queue…'; this.changed();
    const work = (async () => {
      try {
        const config = await this.roomConnection(controller.signal);
        if (!this.live(controller, epoch) || this.recoveryBlocked) return;
        const pending = checkpoint.pending ?? { operationId: randomUUID(), attachment: randomBytes(32).toString('base64url') };
        const next = { ...checkpoint, pending };
        this.writeSaved({ ...saved, checkpoint: next });
        const value = await post(this.options.fetch ?? fetch, config, 'recover', { roomId: checkpoint.room.roomId,
          generation: checkpoint.room.generation, secret: checkpoint.secret, previousAttachment: checkpoint.attachment, ...pending }, controller.signal, 10000);
        const recovered = room(value, saved.slug);
        if (recovered.roomId !== checkpoint.room.roomId || recovered.generation !== checkpoint.room.generation) throw new RelayFailure(false);
        const recoverUntil = recoveryDeadline(record(value) ? value.recovery : undefined, recovered);
        if (!this.live(controller, epoch) || this.recoveryBlocked) return;
        config.attachment = pending.attachment; this.config = config; this.currentRoom = recovered;
        this.scope = new RemoteRelayScope(this.options.coordinator.getAuthority(), { guests: () => { this.changed(); this.publishBackgroundInbox?.(); },
          missing: this.options.onMissingRequest }, this.options.coHost, () => this.currentRoom,
          { scopeId: checkpoint.scopeId, showId: saved.showId, roomEpoch: checkpoint.roomEpoch });
        this.admissionEnabled = saved.admissionsOpen;
        this.rememberActive({ ...checkpoint, room: recovered, attachment: pending.attachment, recoverUntil, pending: undefined });
        this.state = 'online'; this.message = 'Live Queue recovered. Singers can reconnect to their saved requests.'; this.changed();
        const polling = this.poll(controller, epoch); this.polling = polling;
        void polling.finally(() => { if (this.polling === polling) this.polling = undefined; }).catch(() => {});
        return saved.slug;
      } catch (error) {
        if (controller.signal.aborted) return;
        this.scope?.detach(); this.scope = undefined; this.currentRoom = undefined; this.config = undefined;
        // Never replace an uncertain recovery with a fresh open. Its persisted
        // operation and next attachment are reused by an explicit Resume.
        if (error instanceof RelayFailure && !error.retryable && [401, 403, 404, 409, 410].includes(error.code)) this.invalidateRecovery();
        this.state = 'failed'; this.message = 'Live Queue recovery was not confirmed. Resume the same attempt, or choose End Session before starting again.'; this.changed();
        throw new Error(this.message);
      }
    })();
    this.opening = work;
    try { return await work; } finally { if (this.opening === work) this.opening = undefined; }
  }
  status(): InternetSessionStatus {
    let guests: InternetSessionStatus['guests'] = [];
    if (this.scope && this.state === 'online') { try { guests = this.scope.guests().map(({ singerId, name }) => ({ singerId, name })); } catch {} }
    return { available: !this.disposed, state: this.state, suggestedSlug: this.options.suggestedSlug?.() ?? '', slug: this.slug,
      joinUrl: this.state === 'online' && this.admissionEnabled ? this.currentRoom?.publicUrl ?? null : null, guests,
      message: this.state === 'online' && !this.admissionEnabled ? 'Live Queue is off. Connected co-hosts can still control playback.' : this.message,
      ...(this.options.coHost ? { admissionsOpen: this.admissionEnabled,
        coHosts: { singers: this.state === 'online' ? this.scope?.coHosts?.list() ?? [] : [], permanent: this.options.coHost.permanent.list(),
          emailGrants: this.options.coHost.permanent.listEmails() } } : {}),
      canImportConnection: !this.disposed && process.platform !== 'win32' && this.state === 'stopped',
      ...(this.options.recovery && { recoveryAvailable: !this.disposed && !this.currentRoom && !!this.recoverable(), recoveryExpiresAt: this.recoverable()?.recoverUntil ?? null }),
      screenActive: !!this.screen, screenUrl: this.screen?.ready && this.state === 'online' && this.currentRoom ? `${this.screen.viewerOrigin}/${this.currentRoom.slug}/screen#${this.screen.secret}` : null };
  }
  get screenSharing(): boolean { return !!this.screen; }
  setAdmissions(enabled: boolean): void {
    if (!this.options.coHost || !this.scope || this.state !== 'online') throw new Error('The room is unavailable.');
    this.admissionEnabled = enabled;
    this.rememberActive(this.saved?.checkpoint);
    this.changed();
    this.publishBackgroundInbox?.();
  }
  changeCoHost(input: import('../domain/cohost').CoHostChange): void {
    if ('email' in input) {
      const permanent = this.options.coHost?.permanent;
      if (!permanent) throw new Error('Co-hosts are unavailable.');
      if (input.action === 'grant-email') permanent.addEmail(input.email);
      else permanent.removeEmail(input.email);
      this.changed();
      return;
    }
    if (input.action === 'remove-permanent') {
      if (!this.options.coHost) throw new Error('Co-hosts are unavailable.');
      this.options.coHost.permanent.remove(input.key);
      this.changed();
      return;
    }
    const hosts = this.scope?.coHosts;
    if (!hosts || this.state !== 'online') throw new Error('Start Live Queue to manage this room’s co-hosts.');
    if (input.action === 'revoke') hosts.revoke(input.singerId);
    else hosts.promote(input.singerId, input.action === 'permanent' ? 'permanent' : 'session');
  }
  forgetSinger(singerId: string): void {
    this.scope?.coHosts?.forgetSinger(singerId);
    this.changed();
  }
  async startScreen(): Promise<void> {
    if (this.screen || this.state !== 'online' || !this.currentRoom || !this.config || !this.options.screenFrame) throw new Error('Start an internet session before sharing the singer screen.');
    const room = this.currentRoom, config = this.config, controller = new AbortController();
    const screen = { id: randomUUID(), secret: randomBytes(32).toString('base64url'), controller, sequence: 0, viewerOrigin: INTERNET_QUEUE_ORIGIN as string, ready: false }; this.screen = screen; this.changed();
    try {
      const ack = await post(this.options.fetch ?? fetch, config, 'screen', { roomId: room.roomId, generation: room.generation, streamId: screen.id, action: 'start', viewerDigest: createHash('sha256').update(screen.secret).digest('hex') }, controller.signal, 5000);
      if (!record(ack) || ack.ok !== true || !(exact(ack, ['ok']) || exact(ack, ['ok', 'viewerOrigin']) && ack.viewerOrigin === 'https://booth.thepropervolume.com')) throw new Error('Invalid screen-sharing response.');
      if (this.screen !== screen || this.state !== 'online') throw new Error();
      if (ack.viewerOrigin) screen.viewerOrigin = ack.viewerOrigin as string;
      screen.ready = true; this.changed();
      void this.publishScreen(screen, room, config);
    } catch {
      if (this.screen === screen) { this.screen = undefined; this.changed(); }
      controller.abort(); throw new Error('Internet screen sharing is unavailable. The relay may need an update, or the connection may be down.');
    }
  }
  private async publishScreen(screen: NonNullable<InternetQueueClient['screen']>, room: Room, config: Connection): Promise<void> {
    let missingSince = Date.now();
    while (this.screen === screen && !screen.controller.signal.aborted && this.state === 'online') {
      try {
        const frame = this.options.screenFrame?.();
        if (frame && frame.length <= 256 * 1024) { await post(this.options.fetch ?? fetch, config, 'screen', { roomId: room.roomId, generation: room.generation,
          streamId: screen.id, action: 'frame', sequence: ++screen.sequence, frame: frame.toString('base64') }, screen.controller.signal, 5000); missingSince = Date.now(); }
        else if (Date.now() - missingSince >= 3000) throw new Error('Singer-screen capture is unavailable.');
        await sleep(1000, screen.controller.signal);
      } catch { break; }
    }
    if (this.screen === screen) { this.screen = undefined; screen.controller.abort(); this.message = 'Internet screen stopped because its connection or capture was lost. Try sharing again.'; this.changed(); }
  }
  async stopScreen(): Promise<void> {
    const screen = this.screen, room = this.currentRoom, config = this.config;
    if (!screen) return;
    this.screen = undefined; screen.controller.abort(); this.changed();
    if (!room || !config) return;
    const payload = { roomId: room.roomId, generation: room.generation, streamId: screen.id, action: 'stop' };
    for (let attempt = 0; ; attempt++) {
      try { await post(this.options.fetch ?? fetch, config, 'screen', payload, new AbortController().signal, 3000); break; }
      catch (error) { if (attempt) throw error; }
    }
  }
  copyScreenLink(): void | Promise<void> {
    const link = this.status().screenUrl;
    if (!link || !this.options.writeClipboard) throw new Error('The singer-screen link is unavailable.');
    return this.options.writeClipboard(link);
  }
  private changed(): void { try { this.options.publish?.(this.status()); } catch {} }
  private closeScope(): boolean {
    if (!this.scope) return true;
    try { this.scope.close(); this.scope = undefined; this.invitation = ''; return true; } catch { return false; }
  }
  private live(controller: AbortController, epoch: number): boolean { return !controller.signal.aborted && !this.disposed && this.epoch === epoch; }
  private async roomConnection(signal: AbortSignal): Promise<Connection> {
    try { return await readConnection(this.options.configurationFile); }
    catch (error) {
      if (!(error instanceof ConnectionFileError) || !error.missing || !this.options.deviceProof) throw error;
    }
    if (this.automatic && this.automatic.expiresAt > Date.now() + 30_000) return this.automatic.connection;
    let deviceProof: string;
    try { deviceProof = await this.options.deviceProof!(); }
    catch { throw new ConnectionFileError('Could not open private room storage on this device. Check that your KaraBooth profile is writable.'); }
    if (!SECRET.test(deviceProof)) throw new ConnectionFileError('Could not verify private room storage on this device.');
    return this.issueAutomaticConnection(deviceProof, signal, true);
  }
  private async issueAutomaticConnection(deviceProof: string, signal: AbortSignal, acceptLegacy = false): Promise<Connection> {
    const fetcher = this.options.fetch ?? fetch;
    let stableProof: string | undefined = deviceProof;
    let result: unknown;
    try { result = await post(fetcher, null, 'access', { deviceProof }, signal, 5000, 512); }
    catch (error) {
      // Older relays accept only the zero-field mobile registration. A legacy
      // token can reopen the same room while this app process is running.
      if (!acceptLegacy || !(error instanceof RelayFailure) || error.code !== 400 || signal.aborted) throw error;
      result = await post(fetcher, null, 'access', {}, signal, 5000, 512);
      stableProof = undefined;
    }
    if (!record(result) || !exact(result, ['token', 'expiresAt']) || typeof result.token !== 'string' || !SECRET.test(result.token) ||
        typeof result.expiresAt !== 'number' || !Number.isSafeInteger(result.expiresAt) || result.expiresAt <= Date.now())
      throw new RelayFailure(false);
    const connection = { baseUrl: INTERNET_QUEUE_ORIGIN, ownerToken: result.token } as const;
    this.automatic = { connection, expiresAt: result.expiresAt, ...(stableProof ? { deviceProof: stableProof } : {}) };
    return connection;
  }
  async importConnection(file: string): Promise<void> {
    if (process.platform === 'win32' || this.disposed || this.configuring || this.state !== 'stopped' || this.opening || this.stopping)
      throw new Error('End the internet session before choosing a connection file.');
    await this.loadRecovery();
    if (this.disposed || this.configuring || this.state !== 'stopped' || this.opening || this.stopping)
      throw new Error('End the internet session before choosing a connection file.');
    if (this.saved?.checkpoint || this.saved?.cleanup) throw new Error('End the previous Live Queue before replacing its connection file.');
    this.configuring = true;
    const target = this.options.configurationFile, directory = dirname(target);
    const temporary = join(directory, `.internet-connection-${randomUUID()}.tmp`);
    try {
      const config = await readConnection(file, false);
      const parent = await lstat(directory);
      // App data can be readable, but other users must be unable to replace the file.
      if (!parent.isDirectory() || parent.uid !== process.getuid?.() || (parent.mode & 0o022) !== 0 || this.disposed || this.status().state !== 'stopped')
        throw new Error('The app data folder must belong to your user account and be writable only by you.');
      await writeFile(temporary, JSON.stringify(config), { flag: 'wx', mode: 0o600 });
      this.invalidateRecovery();
      await rename(temporary, target);
      this.recoveryFile?.remove(); this.saved = undefined; this.identity = undefined; this.recoveryLoaded = false;
      this.recoveryBlocked = false; ++this.recoveryVersion;
      this.message = 'Connection file installed. Start a session to invite singers.';
      this.changed();
    } catch (error) {
      if (error instanceof ConnectionFileError) throw error;
      throw new Error('Could not install the connection file. Check that your app data folder is private and writable.');
    } finally {
      await unlink(temporary).catch(() => {});
      this.configuring = false;
    }
  }
  private async connect(controller: AbortController, epoch: number): Promise<void> {
    if (!this.config || !this.pendingOpen || !this.live(controller, epoch)) throw new RelayFailure(false);
    if (!this.closeScope()) throw new RelayFailure(false);
    try {
      this.admissionEnabled = true;
      this.scope = new RemoteRelayScope(this.options.coordinator.getAuthority(), { guests: () => {
        this.changed();
        this.publishBackgroundInbox?.();
      }, missing: this.options.onMissingRequest },
        this.options.coHost, () => this.currentRoom);
      this.scopeRecoveryContext = { scopeId: this.scope.recoveryScopeId, roomEpoch: this.scope.recoveryRoomEpoch };
    } catch { throw new ShowRecoveryError(); }
    let value: unknown;
    try { value = await post(this.options.fetch ?? fetch, this.config, 'open', this.pendingOpen, controller.signal, 10000); }
    catch (error) {
      // A legacy relay rejects the additive opt-in before opening anything.
      // Keep the same operation ID; never guess after a lost response.
      if (!this.pendingOpen.recovery || !(error instanceof RelayFailure) || error.code !== 400 || controller.signal.aborted) throw error;
      this.pendingOpen = { slug: this.pendingOpen.slug, openId: this.pendingOpen.openId };
      value = await post(this.options.fetch ?? fetch, this.config, 'open', this.pendingOpen, controller.signal, 10000);
    }
    const opened = room(value, this.pendingOpen.slug);
    const recovery = this.pendingOpen.recovery;
    if (recovery && record(value) && value.recovery !== undefined) this.config.attachment = recovery.attachment;
    this.currentRoom = opened; this.pendingOpen = undefined;
    if (!this.live(controller, epoch)) throw new RelayFailure(false);
    if (recovery && record(value) && value.recovery !== undefined) {
      const recoverUntil = recoveryDeadline(value.recovery, opened);
      this.config.attachment = recovery.attachment;
      this.rememberActive({ room: opened, scopeId: this.scope.recoveryScopeId, roomEpoch: this.scope.recoveryRoomEpoch, secret: recovery.secret, attachment: recovery.attachment, recoverUntil });
    } else this.rememberActive();
    this.state = 'online'; this.message = 'Session online. Share the singer link to invite your guests.'; this.changed();
  }
  async start(input: unknown): Promise<string | undefined> {
    if (this.disposed || this.configuring || this.opening || this.polling || this.stopping || !['stopped', 'failed'].includes(this.state) || this.scope || this.currentRoom || this.pendingOpen) throw new Error('End the previous session before starting another.');
    if (!record(input) || !exact(input, ['slug']) || validateSessionSlug(input.slug)) throw new Error('Choose a valid session name.');
    const slug = input.slug as string, controller = new AbortController(), epoch = ++this.epoch;
    this.controller = controller; this.slug = slug; this.state = 'starting'; this.message = 'Starting your internet session…'; this.changed();
    const work = (async () => {
      try {
        await this.loadRecovery();
        if (!this.live(controller, epoch)) return;
        if (this.recoverable() || this.saved?.cleanup) throw new ConnectionFileError('Resume the previous Live Queue or choose End Session before starting a new one.');
        this.invalidateRecovery(); this.recoveryBlocked = false;
        this.config = undefined;
        this.config = await this.roomConnection(controller.signal);
        delete this.config.attachment;
        if (!this.live(controller, epoch)) return;
        this.pendingOpen = { slug, openId: randomUUID(), ...(this.options.recovery && this.preferences().smartLiveQueueRecovery ? {
          recovery: { version: 1 as const, secret: randomBytes(32).toString('base64url'), attachment: randomBytes(32).toString('base64url') } } : {}) };
        await this.connect(controller, epoch);
        if (!this.live(controller, epoch)) return;
        const polling = this.poll(controller, epoch); this.polling = polling;
        void polling.finally(() => { if (this.polling === polling) this.polling = undefined; }).catch(() => {});
        return slug;
      } catch (error) {
        this.closeScope();
        if (controller.signal.aborted) return;
        const rejected = error instanceof RelayFailure && !error.retryable && error.code >= 400 && error.code < 500;
        if (rejected || error instanceof ShowRecoveryError) this.pendingOpen = undefined;
        this.state = error instanceof ShowRecoveryError || this.pendingOpen || this.scope ? 'failed' : 'stopped';
        if (error instanceof ConnectionFileError) this.message = error.message;
        else if (error instanceof ShowRecoveryError) this.message = 'The show needs recovery. Restart Booth before opening another session.';
        else if (error instanceof RelayFailure && error.code === 409) this.message = 'That session name is already in use. Choose another name.';
        else if (error instanceof RelayFailure && error.code === 429 && !this.pendingOpen)
          this.message = 'Room access is temporarily limited. Wait a moment and try again.';
        else if (error instanceof RelayFailure && (error.code === 401 || error.code === 403)) {
          if (this.options.deviceProof && (!this.config || this.config === this.automatic?.connection)) {
            this.automatic = undefined;
            this.message = 'The room access expired. Start again to reconnect this device.';
          } else this.message = 'The relay rejected this device’s connection file. Ask the room administrator for a replacement.';
        }
        else this.message = this.pendingOpen ? 'The relay could not confirm the room opened. End this attempt and try again once you are online.'
          : 'The relay could not open a room. Check your network connection and try again.';
        this.changed(); throw new Error(this.message);
      }
    })();
    this.opening = work;
    try { return await work; } finally { if (this.opening === work) this.opening = undefined; }
  }
  private privateInvitation(): string {
    if (!this.scope) throw new Error('Session is closed.');
    if (!this.invitation || Date.now() - this.invitationCreated >= 30 * 60 * 1000) {
      this.invitation = this.scope.createInvitation(3600000); this.invitationCreated = Date.now();
    }
    return this.invitation;
  }
  private failPoll(controller: AbortController, epoch: number, error: unknown): void {
    if (!this.live(controller, epoch)) return;
    this.closeScope(); controller.abort(); this.state = 'failed';
    this.message = error instanceof RelayFailure && error.code === 410 ? 'This session has ended. Choose End Session before starting again.' : 'The session needs to be ended before it can reconnect.';
    this.changed();
  }
  private async reply(current: Room, config: Connection, responses: InternetGuestReply[], controller: AbortController, epoch: number): Promise<void> {
    const chunks: InternetGuestReply[][] = []; let chunk: InternetGuestReply[] = [];
    for (const response of responses) {
      if (bytes({ roomId: current.roomId, generation: current.generation, responses: [...chunk, response] }) > MAX_REPLY) {
        if (!chunk.length) throw new RelayFailure(false);
        chunks.push(chunk); chunk = [];
      }
      chunk.push(response);
    }
    if (chunk.length) chunks.push(chunk);
    for (const responses of chunks) {
      const payload = { roomId: current.roomId, generation: current.generation, responses };
      // Reuse exactly the same batch after a lost acknowledgement. The relay's
      // digest receipt prevents an acknowledged reply from being applied twice.
      for (let attempt = 0; ; attempt++) {
        if (!this.live(controller, epoch)) return;
        try {
          const ack = await post(this.options.fetch ?? fetch, config, 'reply', payload, controller.signal, 10000);
          if (!record(ack) || !exact(ack, ['ok']) || ack.ok !== true) throw new RelayFailure(false);
          break;
        } catch (error) {
          if (error instanceof RelayFailure && error.code === 409) {
            // The broker rejects a whole batch when one RPC is no longer
            // pending. Isolate the expired receipt without dropping siblings.
            if (responses.length > 1) {
              for (const response of responses) await this.reply(current, config, [response], controller, epoch);
            }
            break;
          }
          if (error instanceof RelayFailure && error.code === 400) {
            // A reply batch is validated atomically. Isolate a malformed
            // guest success DTO, preserving the others and their receipts.
            if (responses.length > 1) {
              for (const response of responses) await this.reply(current, config, [response], controller, epoch);
              break;
            }
            if (responses[0].status !== 400) {
              await this.reply(current, config, [{ requestId: responses[0].requestId, status: 400,
                body: { error: 'Request could not be completed.' } }], controller, epoch);
              break;
            }
            // Even a generic denial was rejected: retain the original
            // fail-closed behavior. Do not substitute a room or credential.
          }
          if (!this.live(controller, epoch) || !(error instanceof RelayFailure) || !error.retryable || attempt >= 2) throw error;
          await sleep(250, controller.signal);
        }
      }
    }
  }
  private async poll(controller: AbortController, epoch: number): Promise<void> {
    const catalogReplies = new Set<Promise<void>>();
    const guestReplies = new Set<Promise<void>>();
    const mutationReplies = new Set<Promise<void>>();
    let mutationTail = Promise.resolve();
    let queuedMutations = 0;
    const background = (tasks: Set<Promise<void>>, work: Promise<void>) => {
      const task = work.catch(error => {
        // The next authenticated poll determines connectivity. A lost reply
        // must not revoke the room or abandon other guests' pending calls.
        if (!(error instanceof RelayFailure) || !error.retryable) this.failPoll(controller, epoch, error);
      }).finally(() => { tasks.delete(task); });
      tasks.add(task);
    };
    let retry = 0, backgroundAlerts = false, backgroundInbox = false, inboxMembership = false;
    let inboxPublishing = false, inboxDirty = false, membershipSequence = 0;
    const publishInbox = () => {
      if (!this.live(controller, epoch) || !backgroundInbox || !this.currentRoom || !this.config || !this.scope) return;
      inboxDirty = true;
      if (inboxPublishing) return;
      const current = this.currentRoom, scope = this.scope, config = this.config;
      inboxDirty = false;
      try {
        const events = this.admissionEnabled ? scope.backgroundInbox(current.generation) : [];
        if (!inboxMembership && !events.length) return;
        const membership = inboxMembership ? { sequence: ++membershipSequence,
          participants: this.admissionEnabled ? scope.backgroundInboxParticipants(current.generation) : [] } : undefined;
        inboxPublishing = true;
        void post(this.options.fetch ?? fetch, config, 'inbox', {
          roomId: current.roomId, generation: current.generation, events, ...(membership && { membership }),
        }, controller.signal, 8000).catch(() => {}).finally(() => {
          inboxPublishing = false;
          if (inboxDirty) publishInbox();
        });
      } catch { /* Alert publication is independent of the live room. */ }
    };
    this.publishBackgroundInbox = publishInbox;
    while (this.live(controller, epoch)) {
      try {
        if (!this.currentRoom || !this.scope || !this.config || this.currentRoom.expiresAt <= Date.now()) throw new RelayFailure(false);
        const current = this.currentRoom, config = this.config, scope = this.scope;
        let backgroundTurn: string | undefined;
        if (backgroundAlerts) {
          try { backgroundTurn = encodeBackgroundTurn(this.admissionEnabled ? scope.backgroundTurn(current.generation) : null); }
          catch { backgroundTurn = 'none'; }
        }
        publishInbox();
        const value = await post(this.options.fetch ?? fetch, config, 'poll', { roomId: current.roomId, generation: current.generation }, controller.signal, 25000,
          MAX_POLL, this.options.coHost ? (this.admissionEnabled ? 'open' : 'closed') : undefined, !!this.scope.authority.roomModeration,
          this.options.coHost?.permanent.emailProofs(current), backgroundTurn, (enabled, inbox, membership) => {
            backgroundAlerts = enabled; backgroundInbox = enabled && inbox;
            inboxMembership = membership;
          });
        if (!this.live(controller, epoch)) return;
        const checkpoint = this.saved?.checkpoint;
        const batch = calls(value, current, !!config.attachment), responses: InternetGuestReply[] = [];
        if (config.attachment) {
          const deadline = recoveryDeadline(record(value) ? value.recovery : undefined, current);
          if (checkpoint && this.preferences().smartLiveQueueRecovery && !this.recoveryBlocked)
            this.rememberActive({ ...checkpoint, recoverUntil: deadline });
        }
        if (this.state === 'reconnecting') { this.state = 'online'; this.message = 'Session online. Singers can reconnect and check their saved requests.'; this.changed(); }
        const sameRoom = () => this.live(controller, epoch) && this.scope === scope && this.currentRoom === current;
        const denied = (call: InternetGuestCall, error = 'Request could not be completed.'): InternetGuestReply =>
          ({ requestId: call.requestId, status: 400, body: { error } });
        const dispatch = (call: InternetGuestCall): Promise<InternetGuestReply> => {
          const canWithdrawContact = call.operation === 'account-contact' && record(call.payload) && call.payload.action !== 'share';
          return this.admissionEnabled || call.operation === 'cohost' || call.operation === 'resume' || canWithdrawContact
            ? dispatchInternetGuestCallAsync(scope.authority, call, () => this.privateInvitation())
            : Promise.resolve(denied(call, 'Live Queue is off.'));
        };
        for (const call of batch) {
          if (!sameRoom() || this.state !== 'online') return;
          // Catalog lookup is a read that may wait for external providers. Send
          // its reply independently so neither snapshots nor the next host poll
          // have to wait for it. The scope and epoch fence late results on End.
          if (call.operation === 'catalog') {
            if (catalogReplies.size >= MAX_PENDING_REPLIES) responses.push(denied(call));
            else background(catalogReplies, dispatch(call).then(result =>
              this.reply(current, config, [result], controller, epoch)));
            continue;
          }
          // Co-host playback, photos and applause can await disk, media or a
          // renderer for longer than the relay's heartbeat window. Preserve
          // mutation order, including joins and room-rules acceptance, while
          // letting other guests read the latest committed show state.
          const readOnly = call.operation === 'admission' || call.operation === 'outcome' ||
            call.operation === 'snapshot' && record(call.payload) && !Object.hasOwn(call.payload, 'roomRulesVersion') ||
            (call.operation === 'song-offers' || call.operation === 'song-invitations' || call.operation === 'moderation') &&
              record(call.payload) && exact(call.payload, []);
          const mayWait = call.operation === 'cohost' || call.operation === 'photo' || call.operation === 'applause';
          if (!readOnly && (mayWait || queuedMutations)) {
            if (mutationReplies.size >= MAX_PENDING_REPLIES) { responses.push(denied(call)); continue; }
            const receivedAt = performance.now();
            queuedMutations++;
            const execution = mutationTail.then(async () => {
              if (!sameRoom()) return;
              if (this.state !== 'online' || performance.now() - receivedAt >= MAX_MUTATION_WAIT_MS) return denied(call);
              return dispatch(call);
            }).finally(() => { queuedMutations--; });
            mutationTail = execution.then(() => {}, () => {});
            background(mutationReplies, execution.then(result => {
              if (result && sameRoom()) return this.reply(current, config, [result], controller, epoch);
            }));
            continue;
          }
          // A saturated reply lane may reflect a prolonged network outage.
          // Leave new calls unexecuted so they retain no unexpected side effect.
          if (guestReplies.size < MAX_PENDING_REPLIES) responses.push(await dispatch(call));
        }
        if (!sameRoom()) return;
        if (responses.length && guestReplies.size < MAX_PENDING_REPLIES)
          background(guestReplies, this.reply(current, config, responses, controller, epoch));
        else if (!batch.length) await sleep(Math.max(100, current.pollAfterMs), controller.signal);
        retry = 0;
      } catch (error) {
        if (!this.live(controller, epoch)) return;
        // A temporary outage must preserve the authority scope and generation so
        // singers can recover their original receipts. No dispatch occurs until a
        // successful bounded poll restores the online state.
        if (!(error instanceof RelayFailure) || !error.retryable && error.code !== 409) {
          this.failPoll(controller, epoch, error); return;
        }
        this.state = 'reconnecting'; this.message = 'Connection lost. Reconnecting… Your requests remain saved.'; this.changed();
        await sleep(this.options.reconnectDelayMs ?? Math.min(15000, 1000 * 2 ** Math.min(retry++, 4)), controller.signal);
      }
    }
  }
  copyLink(): void | Promise<void> {
    if (this.state !== 'online' || !this.currentRoom || !this.options.writeClipboard) throw new Error('The singer link is unavailable.');
    return this.options.writeClipboard(this.currentRoom.publicUrl);
  }
  revokeGuest(singerId: unknown): void {
    if (this.state !== 'online' || !this.scope || typeof singerId !== 'string' || !UUID.test(singerId)) throw new Error('Singer access is unavailable.');
    this.scope.revokeGuest(singerId); this.changed();
  }
  sendDjAlert(input: unknown): number {
    if (this.state !== 'online' || !this.admissionEnabled || !this.scope) throw new Error('Live Queue is unavailable.');
    return this.scope.sendDjAlert(input);
  }
  djAlertRoomKey(): string | null {
    return this.currentRoom ? 'internet:' + this.currentRoom.roomId + ':' + this.currentRoom.generation : null;
  }
  private async closeKnownRoom(room: Room, connection: Connection): Promise<void> {
    const signal = AbortSignal.timeout(5000);
    const payload = { roomId: room.roomId, generation: room.generation };
    const close = async (config: Connection) => {
      try { await post(this.options.fetch ?? fetch, config, 'close', payload, signal, 5000); }
      catch (error) {
        if (!(error instanceof RelayFailure) || ![404, 410].includes(error.code)) throw error;
      }
    };
    try { await close(connection); }
    catch (error) {
      const automatic = this.automatic;
      // A 401 can also mean revocation. Refresh an expired device-bound grant
      // only, and use it solely to close the exact room we already identified.
      if (!(error instanceof RelayFailure) || error.code !== 401 || automatic?.connection !== connection ||
          !automatic.deviceProof || automatic.expiresAt > Date.now()) throw error;
      const renewed = await this.issueAutomaticConnection(automatic.deviceProof, signal);
      renewed.attachment = connection.attachment;
      this.config = renewed;
      await close(renewed);
    }
  }
  stop(preserveIntent = false): Promise<void> {
    if (this.stopping) return this.stopping;
    const checkpointState = this.saved ?? this.recoveryFile?.read();
    const reopenOnLaunch = preserveIntent && this.saved?.active && this.saved.admissionsOpen && this.preferences().autoEnableLiveQueue;
    this.state = 'stopping'; this.message = 'Ending your internet session…';
    this.controller?.abort(); ++this.epoch;
    // Invalidate even a pending/manual recovery while stopped. A crash during
    // close must never turn an explicit End into automatic recovery.
    try {
      this.invalidateRecovery();
      if (reopenOnLaunch && this.saved) this.writeSaved({ ...this.saved, active: true, admissionsOpen: true });
    }
    catch {
      this.scope?.detach(); this.state = 'failed'; this.message = 'Singer access is blocked, but recovery intent could not be cleared. Check private profile storage and choose End Session again.';
      this.changed(); return Promise.reject(new Error(this.message));
    }
    const revoked = this.closeScope(); this.changed();
    const work = (async () => {
      try {
        await this.loadRecovery();
        const checkpoint = checkpointState?.showId === this.identity?.showId && checkpointState?.deviceHash === this.identity?.deviceHash
          ? checkpointState?.checkpoint ?? checkpointState?.cleanup : undefined;
        await this.stopScreen().catch(() => {});
        await this.opening?.catch(() => {}); await this.polling?.catch(() => {});
        if (!revoked && !this.closeScope()) throw new Error();
        if (!this.currentRoom && checkpoint) {
          this.currentRoom = checkpoint.room;
          const config = this.config ?? await this.roomConnection(new AbortController().signal);
          config.attachment = checkpoint.pending?.attachment ?? checkpoint.attachment; this.config = config;
          if (checkpoint.pending) {
            // The recover acknowledgement may have been lost. Resolve only the
            // same persisted operation, solely to identify and close its room.
            try {
              const value = await post(this.options.fetch ?? fetch, config, 'recover', { roomId: checkpoint.room.roomId,
                generation: checkpoint.room.generation, secret: checkpoint.secret, previousAttachment: checkpoint.attachment, ...checkpoint.pending }, new AbortController().signal, 5000);
              const recovered = room(value, checkpoint.room.slug);
              if (recovered.roomId !== checkpoint.room.roomId || recovered.generation !== checkpoint.room.generation) throw new Error();
            } catch (error) { if (!(error instanceof RelayFailure) || error.code !== 410) throw error; }
          }
          // No network authorization is inferred from the file: this only
          // revokes local resumes; closing still needs the owner and attachment.
          this.options.coordinator.revokeRecoveryScope(checkpoint.scopeId, checkpointState!.showId);
        }
        if (this.pendingOpen && this.config) {
          // Recover a lost open response using the same operation ID, solely to close it.
          try {
            const value = await post(this.options.fetch ?? fetch, this.config, 'open', this.pendingOpen, new AbortController().signal, 5000);
            this.currentRoom = room(value, this.pendingOpen.slug);
            if (this.pendingOpen.recovery && record(value) && value.recovery !== undefined) {
              this.config.attachment = this.pendingOpen.recovery.attachment;
              if (this.identity && this.scopeRecoveryContext) this.writeSaved({ version: 1, baseUrl: INTERNET_QUEUE_ORIGIN,
                ...this.identity, active: false, admissionsOpen: false, slug: this.currentRoom.slug, reservation: this.currentRoom,
                cleanup: { room: this.currentRoom, ...this.scopeRecoveryContext, secret: this.pendingOpen.recovery.secret,
                  attachment: this.pendingOpen.recovery.attachment, recoverUntil: recoveryDeadline(value.recovery, this.currentRoom) } });
            }
          } catch (error) { if (!(error instanceof RelayFailure) || ![404, 410].includes(error.code)) throw error; }
          this.pendingOpen = undefined;
        }
        if (this.currentRoom && this.config) await this.closeKnownRoom(this.currentRoom, this.config);
        if (this.saved?.cleanup) { const { cleanup: _cleanup, ...saved } = this.saved; this.writeSaved(saved); }
        this.currentRoom = undefined; this.pendingOpen = undefined; this.config = undefined;
        this.state = 'stopped'; this.message = 'Session ended. Internet singers no longer have access.';
      } catch {
        this.state = 'failed'; this.message = 'Singer access is blocked locally, but the server could not confirm the session ended. Try End Session again.';
        throw new Error('Session cleanup is incomplete.');
      } finally { this.changed(); }
    })();
    this.stopping = work;
    void work.finally(() => { if (this.stopping === work) this.stopping = undefined; }).catch(() => {});
    return work;
  }
  needsShutdownWait(): boolean {
    let privateWork = !!this.saved?.checkpoint || !!this.saved?.cleanup;
    if (!this.recoveryLoaded && this.recoveryFile) {
      try { const disk = this.recoveryFile.read(); privateWork ||= !!disk?.checkpoint || !!disk?.cleanup; }
      catch { privateWork = true; }
    }
    return privateWork || !!this.opening || !!this.polling || !!this.scope || !!this.currentRoom || !!this.pendingOpen || !!this.stopping;
  }
  private async suspend(): Promise<void> {
    const checkpoint = this.saved?.checkpoint, current = this.currentRoom, config = this.config;
    if (checkpoint && !current && !this.scope && !this.opening && !this.pendingOpen && checkpoint.recoverUntil > Date.now()) return;
    if (!checkpoint || !current || !config || checkpoint.recoverUntil <= Date.now()) { await this.stop(); return; }
    this.state = 'stopping'; this.message = 'Keeping Live Queue ready for recovery…';
    this.controller?.abort(); ++this.epoch; this.scope?.detach(); this.changed();
    await this.stopScreen().catch(() => {});
    await this.opening?.catch(() => {}); await this.polling?.catch(() => {});
    const value = await post(this.options.fetch ?? fetch, config, 'detach', { roomId: current.roomId, generation: current.generation }, new AbortController().signal, 4000);
    if (!record(value) || !exact(value, ['ok', 'recovery']) || value.ok !== true) throw new RelayFailure(false);
    const recoverUntil = recoveryDeadline(value.recovery, current);
    this.rememberActive({ ...checkpoint, recoverUntil });
    this.scope = undefined; this.currentRoom = undefined; this.config = undefined; this.invitation = '';
  }
  /** An exact known inactive reservation may be released after a deliberate name edit. */
  async releaseUnusedReservation(slug: string): Promise<boolean> {
    if (validateSessionSlug(slug) || this.disposed || this.opening || this.polling || this.stopping || this.currentRoom || this.recoverable()) return false;
    await this.loadRecovery();
    if (this.disposed || this.opening || this.polling || this.stopping || this.currentRoom || this.recoverable()) return false;
    const known = this.saved?.reservation;
    if (!known || known.slug !== slug) return false;
    try {
      const config = await this.roomConnection(new AbortController().signal);
      const result = await post(this.options.fetch ?? fetch, config, 'release', { roomId: known.roomId, generation: known.generation, slug }, new AbortController().signal, 5000);
      if (!record(result) || !exact(result, ['ok']) || result.ok !== true) return false;
      if (this.saved) { const { reservation: _reservation, ...saved } = this.saved; this.writeSaved(saved); }
      return true;
    } catch { return false; }
  }
  async shutdown(timeoutMs = 5000, options: { preserveRecovery?: boolean } = {}): Promise<boolean> {
    this.disposed = true;
    // Fence dispatch immediately, but do not destroy a disk checkpoint merely
    // because startup's bounded identity read has not completed yet.
    const task = (async () => {
      await this.loadRecovery();
      const keep = options.preserveRecovery !== false && !this.recoveryBlocked && this.preferences().smartLiveQueueRecovery && !!this.saved?.checkpoint;
      await (keep ? this.suspend() : this.stop(options.preserveRecovery !== false));
    })().then(() => true, () => false);
    let timer: ReturnType<typeof setTimeout> | undefined;
    try { return await Promise.race([task, new Promise<boolean>(resolve => { timer = setTimeout(() => resolve(false), Math.max(0, Math.min(10000, timeoutMs))); })]); }
    finally { if (timer) clearTimeout(timer); }
  }
}
