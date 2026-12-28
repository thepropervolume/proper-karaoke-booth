import { isBoothName, type PrivateProfilePerformer, type RoomProfileMetadata } from '../domain/room-profile-links';
import { generationParticipant, requestPushEvent } from '../relay/push-identifiers';
import type { BackgroundInboxEvent, BackgroundTurn } from '../domain/background-alerts';
import { performerIds, partnerIds } from '../domain/performers';
import { catalogQueryMatcher, normalizeGuestCatalogQuery, orderGuestCatalog, validCatalogQuery, type GuestCatalogOrder } from '../domain/guest-catalog-search';
import { isGuestSource, type SubscribedCatalogSource } from '../domain/guest-sources';
/** Transport-independent, single-authority guest boundary. It opens no listener. */
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { DatabaseSync, type StatementSync } from 'node:sqlite';
import { applyCommand, isVersionAllowed, orderedFuture, visibleVersions, type Command, type Outcome, type ShowState, type SongRequest, type Version } from '../domain';
import { normalizeMissingRequest } from '../domain/missing-request';
import { isVersionSuperseded, supersededRecordingIds, type RecordingFilenames, type RecordingSelection } from '../domain/preferred-recordings';
import type { Settings, SourceId } from '../domain/settings';
import { compileSongBlacklist } from '../domain/song-blacklist';
import { applyPointsEvent, newPointsLedger } from '../domain/points';
import { recordQueuedSongs, songSeenBefore } from './song-history';
import { validPhotoDataUrl } from '../domain/photo';
import { isManagedLibrarySource } from '../domain/managed-library';
import { guestSourceForVersion, sourceIsVisible } from '../domain/source-visibility';
import { recordingKeyFor } from '../domain/song-rating';
import { capturedMetadataValue } from '../domain/metadata';
import { songSearchIdentity } from '../domain/song-identity';
import { allSongOffers, invitationMatchesRequest, isSongInvitationMode, parseSongOfferInput, validSongOfferLabel, type SongOfferBoard, type SongInvitationMode } from '../domain/song-offers';
import { guestCatalogDateAdded, guestCatalogIdentity, guestCatalogSong, guestCatalogText, RemoteCatalog, type GuestCatalogCandidate } from './remote-catalog';
import type { GuestSnapshot, Song } from '../remote/client';
import { GUEST_APPLAUSE_WINDOW_MS, guestPerformerLabel, guestStageText, MAX_GUEST_FULFILLMENTS, MAX_GUEST_PLAYBACK_DEFERRALS, MAX_GUEST_ROTATION, projectGuestStage, type GuestSongFulfillment } from '../domain/guest-stage';
import type { PlaybackTimelineState } from '../domain/playback-timeline';
import { isSingerRequestAdjustments, type SingerRequestAdjustments } from '../shared/track-adjustments';
import { isCoHostAccountKey, parseCoHostCommand, type CoHostReply, type CoHostShow, type CoHostTurn } from '../domain/cohost';
import { cleanRemoteSingerName, remoteSingerNameKey, type RemoteSingerIdentity } from '../domain/remote-singer-identity';
import { isNumberedSingerNameFor } from '../domain/singer-names';
import { MAX_MODERATION_MEMBERS, parseRoomModerationCommand, type RoomModerationMember, type RoomModerationReply,
  type RoomModerationReport, type RoomReportTarget } from '../domain/room-moderation';
import { RemoteModerationStore } from './remote-moderation-store';
import { ROOM_RULES_VERSION, type GuestRoomRules } from '../domain/room-rules';
import { parseDjDirectAlert, type SingerInboxHostKind } from '../domain/singer-inbox';
import { RemoteSingerInbox } from './remote-singer-inbox';

type Guest = { id: string; singerId: string; showId: string };
type SingerIdentityHashes = { deviceHash: string | null; accountHash: string | null };
type Receipt = { fingerprint: string; outcome: string };
type RequestInput = { commandId: string; showId: string; hostEpoch: string; expectedRevision: number; versionId: string; adjustments?: SingerRequestAdjustments };
export type RemoteQueueSettings = Pick<Settings, 'autoApprove' | 'rotationMode' | 'pauseIntervalSeconds'> &
  Partial<Pick<Settings, 'maxFutureRequestsPerSinger' | 'songBlacklist' | 'artistBlacklist' | 'applauseEnabled' | 'pointsEnabled' | 'sourceVisibility' | 'boothName' | 'allowEveryoneQueueManagement'>> &
  { versionAvailable?: (version: Version) => boolean; photoReviewRequired?: boolean; requestAdjustmentsAllSources?: true } & RecordingSelection;
export type RemoteApplause = (singerId: string, eventId: string, showId: string, hostEpoch: string, expectedRevision: number,
  stillAuthorized: () => boolean) => Promise<Outcome>;
export type RemotePhoto = (singerId: string, eventId: string, showId: string, hostEpoch: string, expectedRevision: number,
  dataUrl: string, stillAuthorized: () => boolean, onDisplayed: () => void, live?: true) => Promise<Outcome>;
export type RemoteStageTelemetry = () => { timeline: PlaybackTimelineState; preparingVersionIds: ReadonlySet<string>; applause?: { id: string; atMs: number; generation: string } };
/** Host lookup returns a saved local version only for a verified recording match. */
export type RemoteQueueLocalRecording = (remote: Version, state: ShowState) => string | undefined;
const secret = () => randomBytes(32).toString('base64url');
const digest = (value: string) => createHash('sha256').update(value, 'utf8').digest('hex');
const validSecret = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9_-]{43}$/.test(value);
const validId = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9_-]{8,128}$/.test(value);
// Host request IDs allow up to 500 characters; remote IDs include a guest UUID and command ID.
const validRequestId = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0 && value.length <= 500;
const denied = () => new Error('Guest access denied.');
const MAX_ROOM_GUESTS = 200;
// Existing singer apps refresh at most every 15 seconds while visible.
export const SINGER_CONNECTION_TIMEOUT_MS = 45_000;
const MAX_TRACKED_CONNECTIONS = MAX_ROOM_GUESTS * 4;
// Invitation boards refresh every 25 seconds on live clients. Allow a delayed
// refresh without treating indefinite offline or legacy recipients as eligible.
const INVITATION_CLIENT_TIMEOUT_MS = 90_000;
const MAX_SNAPSHOT_REQUESTS = 50;
const MAX_SEARCH_CONTINUATIONS = 40;
const SEARCH_CONTINUATION_MS = 10 * 60_000;
const SEARCH_PAGE_DEADLINE_MS = 7500;
const MAX_PROVIDER_PAGES_PER_REQUEST = 20;

type CatalogRow = { versionId: string } | { candidate: GuestCatalogCandidate };
type YouTubeFallback = { row: CatalogRow; keys: string[] };
type RoomCatalogPage = { revision: number; items: Song[]; nextOffset: number | null };
type SavedLibraryOrder = { key: string; version: string; order: GuestCatalogOrder; ids: string[];
  versions: Version[]; dateRevision: number | undefined };
type GuestLibrary = { state: ShowState; blacklist: string; filenames?: RecordingFilenames;
  visible: Map<string, Version>; searchable: Version[] };
type SearchContinuation = {
  scope: string; revision: number; expires: number; nextOffset: number | null;
  cursor: string | null | undefined; buffered: CatalogRow[]; fallback: YouTubeFallback[];
  lastPage?: { offset: number; limit: number; page: RoomCatalogPage };
};

/** Registration definitely did not commit; admission can be refreshed and retried. */
export class JoinRevisionConflict extends Error {
  constructor() { super('The show changed before registration.'); this.name = 'JoinRevisionConflict'; }
}

export class RemoteSingerNameConflict extends Error {
  constructor(readonly code: 'NAME_TAKEN' | 'SINGER_PERFORMING') {
    super(code === 'NAME_TAKEN' ? 'That name belongs to another singer.' : 'A singer with that name is performing.');
    this.name = 'RemoteSingerNameConflict';
  }
}

/** The client must generate its resume secret with a cryptographic RNG and keep it private. */
export class RemoteQueue {
  private readonly runId = randomUUID();
  private lanModerationGeneration = randomUUID();
  private relayScopesInitialized = false;
  private authorityFault = false;
  private readonly guestFulfillments?: StatementSync;
  private readonly moderation: RemoteModerationStore;
  private readonly singerInbox: RemoteSingerInbox;
  private readonly photoSubmissions = new Map<string, { fingerprint: string; work: Promise<Outcome> }>();
  private readonly catalogContinuations = new Map<string, SearchContinuation>();
  private readonly selectState: StatementSync;
  private readSnapshot?: { value: string; state: ShowState };
  private guestLibrary?: GuestLibrary;
  private readonly savedLibraryOrders = new Map<SourceId | undefined, SavedLibraryOrder>();
  private readonly recentGuests = new Map<string, { showId: string; scope: string; seenAt: number }>();
  private readonly invitationClients = new Map<string, { showId: string; hostEpoch: string; scope: string; seenAt: number }>();
  private readonly lateInboxBindings = new Map<string, Map<string, number>>();
  constructor(private readonly db: DatabaseSync, private readonly settings: () => RemoteQueueSettings,
    private readonly onCommitted: (state: ShowState) => void, private readonly now: () => number = Date.now,
    private readonly assertAuthority: (cleanup?: boolean) => void = () => {},
    private readonly onUncertainCommit: () => void = () => {},
    private readonly onApplause?: RemoteApplause, private readonly onPhoto?: RemotePhoto, private readonly remoteCatalog?: RemoteCatalog,
    private readonly stageTelemetry?: RemoteStageTelemetry, private readonly localRecordingFor?: RemoteQueueLocalRecording) {
    db.exec(`CREATE TABLE IF NOT EXISTS remote_invitations (token_hash TEXT PRIMARY KEY, show_id TEXT NOT NULL, expires INTEGER NOT NULL, revoked INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS remote_guests (id TEXT PRIMARY KEY, singer_id TEXT NOT NULL, show_id TEXT NOT NULL, resume_hash TEXT NOT NULL UNIQUE, resume_expires INTEGER NOT NULL, join_id TEXT NOT NULL UNIQUE, join_name TEXT NOT NULL, join_revision INTEGER NOT NULL, revoked INTEGER NOT NULL DEFAULT 0);
      CREATE INDEX IF NOT EXISTS remote_guests_show_singer ON remote_guests (show_id, singer_id);
      CREATE TABLE IF NOT EXISTS remote_invitation_scopes (token_hash TEXT PRIMARY KEY, scope_id TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS remote_guest_scopes (guest_id TEXT PRIMARY KEY, scope_id TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS remote_guest_room_rules (guest_id TEXT PRIMARY KEY, version TEXT NOT NULL, accepted_at INTEGER NOT NULL,
        FOREIGN KEY (guest_id) REFERENCES remote_guests(id) ON DELETE CASCADE);
      CREATE TABLE IF NOT EXISTS remote_sessions (token_hash TEXT PRIMARY KEY, guest_id TEXT NOT NULL, run_id TEXT NOT NULL, expires INTEGER NOT NULL, revoked INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS remote_singer_identities (show_id TEXT NOT NULL, singer_id TEXT NOT NULL, device_hash TEXT, account_hash TEXT, PRIMARY KEY (show_id, singer_id));
      CREATE TABLE IF NOT EXISTS remote_receipts (guest_id TEXT NOT NULL, command_id TEXT NOT NULL, fingerprint TEXT NOT NULL, outcome TEXT NOT NULL, PRIMARY KEY (guest_id, command_id));
      CREATE TABLE IF NOT EXISTS missing_song_requests (id TEXT PRIMARY KEY, singer TEXT NOT NULL, title TEXT NOT NULL, artist TEXT NOT NULL, created_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS remote_missing_song_owners (request_id TEXT PRIMARY KEY, guest_id TEXT NOT NULL, singer_id TEXT NOT NULL, show_id TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS song_queue_history (identity TEXT PRIMARY KEY NOT NULL);`);
    this.moderation = new RemoteModerationStore(db);
    this.singerInbox = new RemoteSingerInbox(db, this.now());
    this.selectState = db.prepare('SELECT value FROM show_state WHERE id = 1');
    if (db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='missing_song_request_reviews'").get()) {
      // Return only authenticated ownership matches, even when two singers use
      // the same display name. Notice payloads need no notes or guest IDs.
      this.guestFulfillments = db.prepare(`SELECT request.id, request.title FROM remote_missing_song_owners owner
        JOIN missing_song_requests request ON request.id=owner.request_id
        JOIN missing_song_request_reviews review ON review.request_id=owner.request_id
        WHERE owner.guest_id=? AND owner.singer_id=? AND owner.show_id=? AND review.status='fulfilled'
        ORDER BY review.updated_at DESC, request.id LIMIT ?`);
    }
  }
  private requireAuthority(cleanup = false): void {
    if (this.authorityFault) throw new Error('Show authority needs recovery. Restart the application before making further changes.');
    this.assertAuthority(cleanup);
  }
  private state(cleanup = false, readOnly = false): ShowState {
    this.requireAuthority(cleanup);
    const row = this.selectState.get() as { value: string } | undefined;
    if (!row) throw new Error('Show is unavailable.');
    // Read the database every time. Only immutable projections reuse the parsed
    // content, so a rolled-back write cannot mutate an authorized snapshot.
    if (readOnly && this.readSnapshot?.value === row.value) return this.readSnapshot.state;
    const state = JSON.parse(row.value) as ShowState;
    if (readOnly) this.readSnapshot = { value: row.value, state };
    return state;
  }
  private transaction<T>(operation: () => T): T {
    if (this.authorityFault) throw new Error('Show authority needs recovery. Restart the application before making further changes.');
    this.db.exec('BEGIN IMMEDIATE');
    try { const result = operation(); this.db.exec('COMMIT'); return result; }
    catch (error) {
      try { this.db.exec('ROLLBACK'); }
      catch {
        // A failed rollback means the transaction may already have committed.
        // Block every authority before notifying the host; otherwise an older
        // in-memory show can overwrite an acknowledged guest request.
        this.authorityFault = true;
        try {
          const result: unknown = this.onUncertainCommit();
          if (result && typeof result === 'object' && 'then' in result) void Promise.resolve(result).catch(() => {});
        } catch { /* The recovery latch remains set. */ }
        throw new Error('Show authority needs recovery. Restart the application before making further changes.');
      }
      throw error;
    }
  }
  private save(state: ShowState): void {
    this.db.prepare('UPDATE show_state SET value = ? WHERE id = 1').run(JSON.stringify(state));
  }
  private invitationScope(hash: string): string {
    return (this.db.prepare('SELECT scope_id AS scopeId FROM remote_invitation_scopes WHERE token_hash = ?').get(hash) as { scopeId: string } | undefined)?.scopeId ?? '';
  }
  private guestScope(id: string): string {
    return (this.db.prepare('SELECT scope_id AS scopeId FROM remote_guest_scopes WHERE guest_id = ?').get(id) as { scopeId: string } | undefined)?.scopeId ?? '';
  }
  private closeUnansweredOffers(match: (scope: string) => boolean): ShowState | undefined {
    const state = this.state(true);
    let changed = false;
    for (const offer of allSongOffers(state)) {
      if (match(offer.scope) && (offer.status === 'offered' || offer.status === 'open')) {
        offer.status = 'closed';
        changed = true;
      }
    }
    if (!changed) return;
    state.revision++;
    this.save(state);
    return state;
  }
  /** Called by trusted host code before the first relay scope of this process is made available. */
  beginRelayScope(): string {
    const showId = this.state().showId;
    if (!this.relayScopesInitialized) {
      const closed = this.transaction(() => {
        this.db.prepare('UPDATE remote_invitations SET revoked = 1 WHERE show_id = ? AND token_hash IN (SELECT token_hash FROM remote_invitation_scopes)').run(showId);
        this.db.prepare('UPDATE remote_guests SET revoked = 1 WHERE show_id = ? AND id IN (SELECT guest_id FROM remote_guest_scopes)').run(showId);
        this.db.prepare('UPDATE remote_sessions SET revoked = 1 WHERE guest_id IN (SELECT id FROM remote_guests WHERE show_id = ? AND id IN (SELECT guest_id FROM remote_guest_scopes))').run(showId);
        return this.closeUnansweredOffers(scope => scope.startsWith('relay-'));
      });
      this.relayScopesInitialized = true;
      if (closed) this.onCommitted(closed);
    }
    return `relay-${randomUUID()}`;
  }
  /** Host-only API: this reusable secret admits guests until it expires or is revoked. */
  createInvitation(ttlMs: number, scope = ''): string {
    if (!Number.isSafeInteger(ttlMs) || ttlMs < 1000 || ttlMs > 3600000) throw new Error('Invalid invitation lifetime.');
    const token = secret(), state = this.state();
    this.transaction(() => {
      this.db.prepare("UPDATE remote_invitations SET revoked = 1 WHERE show_id = ? AND COALESCE((SELECT scope_id FROM remote_invitation_scopes WHERE token_hash = remote_invitations.token_hash), '') = ?").run(state.showId, scope);
      const hash = digest(token);
      this.db.prepare('INSERT INTO remote_invitations (token_hash, show_id, expires) VALUES (?, ?, ?)').run(hash, state.showId, this.now() + ttlMs);
      if (scope) this.db.prepare('INSERT INTO remote_invitation_scopes (token_hash, scope_id) VALUES (?, ?)').run(hash, scope);
    });
    return token;
  }
  private issueSession(guestId: string): string {
    const token = secret();
    this.db.prepare('INSERT INTO remote_sessions (token_hash, guest_id, run_id, expires) VALUES (?, ?, ?, ?)').run(digest(token), guestId, this.runId, this.now() + 8 * 3600000);
    return token;
  }
  /** A valid invitation grants only the information required to join the live show. */
  admissionInfo(invitation: unknown, scope = ''): { showId: string; hostEpoch: string; revision: number } {
    if (!validSecret(invitation)) throw denied();
    const state = this.state();
    const invite = this.db.prepare('SELECT show_id AS showId, expires, revoked FROM remote_invitations WHERE token_hash = ?').get(digest(invitation)) as { showId: string; expires: number; revoked: number } | undefined;
    if (!invite || invite.revoked || invite.expires <= this.now() || invite.showId !== state.showId || this.invitationScope(digest(invitation)) !== scope) throw denied();
    return { showId: state.showId, hostEpoch: state.hostEpoch, revision: state.revision };
  }
  private singerIdentity(showId: string, singerId: string): SingerIdentityHashes | undefined {
    return this.db.prepare('SELECT device_hash AS deviceHash, account_hash AS accountHash FROM remote_singer_identities WHERE show_id = ? AND singer_id = ?')
      .get(showId, singerId) as SingerIdentityHashes | undefined;
  }
  private updateSingerIdentity(showId: string, singerId: string, identity: SingerIdentityHashes): void {
    this.db.prepare(`INSERT INTO remote_singer_identities (show_id, singer_id, device_hash, account_hash) VALUES (?, ?, ?, ?)
      ON CONFLICT (show_id, singer_id) DO UPDATE SET
      device_hash = COALESCE(excluded.device_hash, device_hash), account_hash = COALESCE(excluded.account_hash, account_hash)`)
      .run(showId, singerId, identity.deviceHash, identity.accountHash);
  }
  private revokeSingerSessions(showId: string, singerIds: readonly string[]): void {
    const ids = JSON.stringify(singerIds);
    this.db.prepare('UPDATE remote_guests SET revoked = 1 WHERE show_id = ? AND revoked = 0 AND singer_id IN (SELECT value FROM json_each(?))').run(showId, ids);
    this.db.prepare(`UPDATE remote_sessions SET revoked = 1 WHERE revoked = 0 AND guest_id IN (
      SELECT id FROM remote_guests WHERE show_id = ? AND singer_id IN (SELECT value FROM json_each(?)))`).run(showId, ids);
  }
  private applyRegistration(state: ShowState, commandId: string, command: Command): ShowState {
    const applied = applyCommand(state, { commandId, showId: state.showId, hostEpoch: state.hostEpoch,
      expectedRevision: state.revision, actor: { role: 'host', id: 'remote-registration' }, command }, this.settings(), this.now());
    if (!applied.outcome.ok) throw new Error(applied.outcome.code);
    return applied.state;
  }
  private activeNameMatches(state: ShowState, name: string, identity: SingerIdentityHashes) {
    const key = remoteSingerNameKey(name);
    const active = state.singers.filter(singer => !singer.archived);
    const remoteGuest = this.db.prepare('SELECT 1 FROM remote_guests WHERE show_id = ? AND singer_id = ? LIMIT 1');
    const identify = (singer: ShowState['singers'][number], joinedRemotely: boolean) =>
      ({ singer, proof: this.singerIdentity(state.showId, singer.id), joinedRemotely });
    const matches = active.filter(singer => remoteSingerNameKey(singer.name) === key)
      .map(singer => identify(singer, !!remoteGuest.get(state.showId, singer.id)));
    // An archived name can force a guest to carry a number. Check their join
    // name to distinguish that seat from someone who chose a numbered name.
    const numbered = [];
    if (!matches.length || identity.deviceHash || identity.accountHash) {
      const joinNames = this.db.prepare('SELECT DISTINCT join_name AS name FROM remote_guests WHERE show_id = ? AND singer_id = ?');
      for (const singer of active) {
        if (!isNumberedSingerNameFor(singer.name, name)) continue;
        const names = joinNames.all(state.showId, singer.id) as { name: string }[];
        if (names.some(entry => remoteSingerNameKey(entry.name) === key)) numbered.push(identify(singer, true));
      }
    }
    if (!matches.length && numbered.length > 1) throw new RemoteSingerNameConflict('NAME_TAKEN');
    const matchesProof = ({ singer, proof }: { singer: ShowState['singers'][number]; proof: SingerIdentityHashes | undefined }) => proof?.accountHash
      ? proof.accountHash === identity.accountHash
      : !singer.accountLinked && !!identity.deviceHash && proof?.deviceHash === identity.deviceHash;
    const verified = [...matches, ...numbered].filter(matchesProof);
    const retained = verified[0];
    if (verified.length > 1) throw new RemoteSingerNameConflict('NAME_TAKEN');
    if (retained && numbered.includes(retained)) return { retained: retained.singer, retiring: [] };
    const retiring = (matches.length ? matches : numbered).filter(match => match !== retained);
    if (retiring.some(({ singer, proof, joinedRemotely }) => !joinedRemotely || singer.accountLinked || proof?.accountHash))
      throw new RemoteSingerNameConflict('NAME_TAKEN');
    return { retained: retained?.singer, retiring: retiring.map(match => match.singer.id) };
  }
  private retireRemoteSingers(original: ShowState, retiring: readonly string[], registrationId: string): ShowState {
    const ids = new Set(retiring);
    const occupied = (request: SongRequest) => performerIds(request).some(id => ids.has(id));
    if (original.requests.some(request => request.status === 'playing' && occupied(request)))
      throw new RemoteSingerNameConflict('SINGER_PERFORMING');
    let state = original;
    for (const request of original.requests.filter(request => ['pending', 'accepted', 'staged'].includes(request.status) && occupied(request))) {
      state = this.applyRegistration(state, `${registrationId}-remove-${state.revision}`, { type: 'removeRequest', requestId: request.id });
    }
    for (const singerId of retiring) {
      state = this.applyRegistration(state, `${registrationId}-retire-${state.revision}`, { type: 'removeSinger', singerId });
      state.singers.find(singer => singer.id === singerId)!.remoteReplaced = true;
    }
    for (const offer of allSongOffers(state)) {
      if ((offer.status === 'offered' || offer.status === 'open') && (ids.has(offer.requesterId) || ids.has(offer.targetId)))
        offer.status = 'closed';
    }
    this.db.prepare('DELETE FROM remote_singer_identities WHERE show_id = ? AND singer_id IN (SELECT value FROM json_each(?))')
      .run(state.showId, JSON.stringify(retiring));
    return state;
  }
  /** A repeat join with the same join ID and resume secret recovers a lost join response. */
  join(invitation: unknown, joinId: unknown, resumeSecret: unknown, name: unknown, expectedRevision: unknown, scope = '',
    identity?: RemoteSingerIdentity): { session: string; singerId: string } {
    if (!validSecret(invitation) || !validId(joinId) || !validSecret(resumeSecret) || typeof name !== 'string' ||
        /[\x00-\x1f\x7f\ufffd]/u.test(name) || !Number.isSafeInteger(expectedRevision) || (expectedRevision as number) < 0) throw denied();
    const displayName = cleanRemoteSingerName(name);
    if (!displayName || displayName.length > 100 ||
        identity?.deviceProof !== undefined && !validSecret(identity.deviceProof) ||
        identity?.accountKey !== undefined && !isCoHostAccountKey(identity.accountKey)) throw denied();
    const proof = {
      deviceHash: identity?.deviceProof ? digest('remote-singer-device:' + identity.deviceProof) : null,
      accountHash: identity?.accountKey ? digest('remote-singer-account:' + identity.accountKey) : null,
    };
    let committed: ShowState | undefined;
    let superseded: string[] = [];
    let boundSinger: string | undefined;
    const result = this.transaction(() => {
      let state = this.state();
      const hash = digest(resumeSecret);
      const prior = this.db.prepare('SELECT id, singer_id AS singerId, show_id AS showId, resume_hash AS resumeHash, resume_expires AS resumeExpires, join_name AS joinName, join_revision AS joinRevision, revoked FROM remote_guests WHERE join_id = ?').get(joinId) as { id: string; singerId: string; showId: string; resumeHash: string; resumeExpires: number; joinName: string; joinRevision: number; revoked: number } | undefined;
      if (prior) {
        if (prior.revoked || prior.resumeExpires <= this.now() || prior.resumeHash !== hash || cleanRemoteSingerName(prior.joinName) !== displayName || prior.joinRevision !== expectedRevision || prior.showId !== state.showId || !state.singers.some(s => s.id === prior.singerId && !s.archived) || this.guestScope(prior.id) !== scope) throw denied();
        if (identity?.roomRulesVersion === ROOM_RULES_VERSION) this.recordRoomRules(prior.id);
        return { session: this.issueSession(prior.id), singerId: prior.singerId };
      }
      const invite = this.db.prepare('SELECT show_id AS showId, expires, revoked FROM remote_invitations WHERE token_hash = ?').get(digest(invitation)) as { showId: string; expires: number; revoked: number } | undefined;
      if (!invite || invite.revoked || invite.expires <= this.now() || invite.showId !== state.showId || this.invitationScope(digest(invitation)) !== scope) throw denied();
      if (expectedRevision !== state.revision) throw new JoinRevisionConflict();
      const { retained, retiring } = this.activeNameMatches(state, displayName, proof);
      const guestId = randomUUID(), registrationId = `remote-join-${guestId}`;
      superseded = retained ? [...retiring, retained.id] : retiring;
      if (retiring.length) state = this.retireRemoteSingers(state, retiring, registrationId);
      if (superseded.length) this.revokeSingerSessions(state.showId, superseded);
      const archivedIds = JSON.stringify(state.singers.filter(singer => singer.archived).map(singer => singer.id));
      const count = this.db.prepare("SELECT COUNT(*) AS count FROM remote_guests WHERE show_id = ? AND revoked = 0 AND resume_expires > ? AND COALESCE((SELECT scope_id FROM remote_guest_scopes WHERE guest_id = remote_guests.id), '') = ? AND singer_id NOT IN (SELECT value FROM json_each(?))").get(state.showId, this.now(), scope, archivedIds) as { count: number };
      if (count.count >= MAX_ROOM_GUESTS) throw new Error('Guest limit reached.');
      const singerId = retained?.id ?? randomUUID();
      // The invite authorizes only this tightly scoped internal registration operation.
      if (!retained) {
        state = this.applyRegistration(state, registrationId, { type: 'addSinger',
          singer: { id: singerId, name: displayName, ...(proof.accountHash ? { accountLinked: true } : {}) } });
      } else if (proof.accountHash && !retained.accountLinked) {
        this.moderation.linkAccount(state.showId, singerId, this.moderationKeys(state.showId, singerId)[0], 'account:' + proof.accountHash);
        state.singers.find(singer => singer.id === singerId)!.accountLinked = true;
        boundSinger = singerId;
        state.revision++;
      }
      if (proof.deviceHash || proof.accountHash) this.updateSingerIdentity(state.showId, singerId, proof);
      this.save(state);
      this.db.prepare('INSERT INTO remote_guests (id, singer_id, show_id, resume_hash, resume_expires, join_id, join_name, join_revision) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(guestId, singerId, state.showId, hash, this.now() + 24 * 3600000, joinId, displayName, expectedRevision as number);
      if (scope) this.db.prepare('INSERT INTO remote_guest_scopes (guest_id, scope_id) VALUES (?, ?)').run(guestId, scope);
      if (identity?.roomRulesVersion === ROOM_RULES_VERSION) this.recordRoomRules(guestId);
      const session = this.issueSession(guestId);
      committed = state;
      return { session, singerId };
    });
    for (const singerId of superseded) {
      this.recentGuests.delete(singerId);
      this.invitationClients.delete(singerId);
    }
    this.invitationClients.delete(result.singerId);
    if (boundSinger) this.recordLateInboxBinding(scope, boundSinger);
    if (committed) this.onCommitted(committed);
    return result;
  }
  resume(resumeSecret: unknown, scope = ''): { session: string; singerId: string } {
    if (!validSecret(resumeSecret)) throw denied();
    const result = this.transaction(() => {
      const guest = this.db.prepare('SELECT id, singer_id AS singerId, show_id AS showId, resume_expires AS resumeExpires, revoked FROM remote_guests WHERE resume_hash = ?').get(digest(resumeSecret)) as (Guest & { revoked: number; resumeExpires: number }) | undefined;
      if (!guest || guest.revoked || guest.resumeExpires <= this.now() || guest.showId !== this.state().showId || !this.state().singers.some(s => s.id === guest.singerId && !s.archived) || this.guestScope(guest.id) !== scope) throw denied();
      return { session: this.issueSession(guest.id), singerId: guest.singerId };
    });
    this.invitationClients.delete(result.singerId);
    return result;
  }
  private authenticate(token: unknown, scope = ''): Guest {
    return this.authorizedState(token, scope).guest;
  }
  private authorizedState(token: unknown, scope: string): { guest: Guest; state: ShowState } {
    if (!validSecret(token)) throw denied();
    const row = this.db.prepare(`SELECT g.id, g.singer_id AS singerId, g.show_id AS showId FROM remote_sessions s
      JOIN remote_guests g ON g.id = s.guest_id WHERE s.token_hash = ? AND s.run_id = ? AND s.expires > ? AND s.revoked = 0 AND g.revoked = 0 AND g.resume_expires > ?`).get(digest(token), this.runId, this.now(), this.now()) as Guest | undefined;
    if (!row) throw denied();
    const state = this.state(false, true);
    if (row.showId !== state.showId || !state.singers.some(s => s.id === row.singerId && !s.archived) || this.guestScope(row.id) !== scope) throw denied();
    return { guest: row, state };
  }
  private recordRoomRules(guestId: string): void {
    this.db.prepare(`DELETE FROM remote_guest_room_rules WHERE guest_id IN (
      SELECT id FROM remote_guests WHERE revoked = 1 OR resume_expires <= ?)`).run(this.now());
    this.db.prepare(`INSERT INTO remote_guest_room_rules (guest_id, version, accepted_at) VALUES (?, ?, ?)
      ON CONFLICT(guest_id) DO UPDATE SET version = excluded.version, accepted_at = excluded.accepted_at
      WHERE version <> excluded.version`).run(guestId, ROOM_RULES_VERSION, this.now());
  }
  private roomRulesReceipt(guest: Guest): GuestRoomRules {
    const receipt = this.db.prepare('SELECT accepted_at AS acceptedAt FROM remote_guest_room_rules WHERE guest_id = ? AND version = ?')
      .get(guest.id, ROOM_RULES_VERSION) as { acceptedAt: number } | undefined;
    return { version: ROOM_RULES_VERSION, acceptedAt: receipt?.acceptedAt ?? null };
  }
  /** Caller supplies the version only after a deliberate agreement from this guest. */
  guestRoomRules(token: unknown, scope = '', acceptedVersion?: string): GuestRoomRules {
    const guest = this.authenticate(token, scope);
    if (acceptedVersion === ROOM_RULES_VERSION && this.roomRulesReceipt(guest).acceptedAt === null)
      this.transaction(() => this.recordRoomRules(guest.id));
    return this.roomRulesReceipt(guest);
  }
  requireRoomRules(token: unknown, scope = ''): Outcome | undefined {
    if (this.guestRoomRules(token, scope).acceptedAt !== null) return;
    return { ok: false, code: 'ROOM_RULES_REQUIRED', message: 'Accept the current room rules to share in this room.', revision: this.state().revision };
  }
  coHostSinger(token: string, scope: string): string { return this.authenticate(token, scope).singerId; }
  private recordLateInboxBinding(scope: string, singerId: string): void {
    if (!scope) return;
    const cutoffs = this.lateInboxBindings.get(scope) ?? new Map<string, number>();
    const now = this.now();
    for (const [id, cutoff] of cutoffs) if (cutoff <= now - 120_000) cutoffs.delete(id);
    // No pre-bind anonymous event may alert the newly linked account.
    cutoffs.set(singerId, now);
    this.lateInboxBindings.set(scope, cutoffs);
  }
  /** Only the authenticated relay supplies this account key. A room token alone cannot assert it. */
  bindVerifiedAccount(token: string, scope: string, accountKey: string): boolean {
    if (!isCoHostAccountKey(accountKey)) throw denied();
    const accountHash = digest('remote-singer-account:' + accountKey);
    let boundSinger: string | undefined;
    const changed = this.transaction(() => {
      const guest = this.authenticate(token, scope), state = this.state();
      const singer = state.singers.find(item => item.id === guest.singerId)!;
      const identity = this.singerIdentity(guest.showId, guest.singerId);
      if (identity?.accountHash ? identity.accountHash !== accountHash : singer.accountLinked) throw denied();
      if (singer.accountLinked) return;
      this.moderation.linkAccount(guest.showId, guest.singerId, this.moderationKeys(guest.showId, guest.singerId)[0], 'account:' + accountHash);
      this.updateSingerIdentity(guest.showId, guest.singerId, { deviceHash: null, accountHash });
      singer.accountLinked = true;
      boundSinger = guest.singerId;
      state.revision++;
      this.save(state);
      return state;
    });
    if (changed && boundSinger) this.recordLateInboxBinding(scope, boundSinger);
    if (changed) this.onCommitted(changed);
    return !!changed;
  }
  /** Host-only bounded list. Guest access expires with the private resume credential. */
  listGuests(scope = ''): { singerId: string; name: string }[] {
    this.requireAuthority();
    const state = this.state(), archivedIds = JSON.stringify(state.singers.filter(singer => singer.archived).map(singer => singer.id));
    const rows = this.db.prepare("SELECT singer_id AS singerId, join_name AS name FROM remote_guests WHERE show_id = ? AND revoked = 0 AND resume_expires > ? AND COALESCE((SELECT scope_id FROM remote_guest_scopes WHERE guest_id = remote_guests.id), '') = ? AND singer_id NOT IN (SELECT value FROM json_each(?)) ORDER BY rowid LIMIT ?")
      .all(state.showId, this.now(), scope, archivedIds, MAX_ROOM_GUESTS + 1) as { singerId: string; name: string }[];
    if (rows.length > MAX_ROOM_GUESTS) throw new Error('Remote guest list needs recovery.');
    const names = new Map(state.singers.map(singer => [singer.id, singer.name]));
    return rows.map(({ singerId, name }) => ({ singerId, name: names.get(singerId) ?? name }));
  }
  /** Reads are authenticated with the same bearer and room scope as the rest of a guest snapshot. */
  notifications(token: unknown, scope = '') {
    const { guest, state } = this.authorizedState(token, scope);
    return this.singerInbox.forSinger(this.moderationRoom(state, scope), guest.singerId, this.now());
  }
  private guestQueueShow(state: ShowState, guest: Guest, scope: string, settings: RemoteQueueSettings): CoHostShow {
    const { visible } = this.library(state, settings);
    const blocked = this.blockedOfferContacts(state, guest.singerId, scope);
    const sources = this.remoteCatalog?.sources();
    const describe = (request: SongRequest): CoHostTurn[] => {
      const version = visible.get(request.versionId), singerIds = performerIds(request);
      if (!version || !this.catalogSourceAvailable(version, settings, sources) || singerIds.some(blocked) ||
          !guestStageText(request.id, 500) || !guestStageText(request.versionId, 500)) return [];
      return [{ id: request.id, versionId: request.versionId, singerIds,
        ...(request.status === 'staged' && { locked: true as const }),
        title: guestCatalogText(version.title, 500, 'Unknown song'), artist: guestCatalogText(version.artist, 500) }];
    };
    const upcoming = orderedFuture(state, settings.rotationMode, this.now()).flatMap(describe).slice(0, 200);
    const pending = state.requests.filter(value => value.status === 'pending').flatMap(describe).slice(0, 200);
    const performerSet = new Set([...upcoming, ...pending].flatMap(value => value.singerIds));
    const singers = state.singers.filter(singer => performerSet.has(singer.id)).slice(0, 1024)
      .map(singer => ({ id: singer.id, name: guestCatalogText(singer.name, 100, 'Singer') }));
    return { showId: state.showId, hostEpoch: state.hostEpoch, revision: state.revision,
      liveQueue: true, volume: 0, singers, upcoming, pending, playback: null };
  }
  manageGuestQueue(token: unknown, input?: unknown, scope = ''): CoHostReply {
    const { state, guest } = this.authorizedState(token, scope);
    const settings = this.settings();
    if (!settings.allowEveryoneQueueManagement || this.roomRulesReceipt(guest).acceptedAt === null) return { role: 'guest' };
    const show = this.guestQueueShow(state, guest, scope, settings);
    if (input === undefined) return { role: 'queue', show };
    const command = parseCoHostCommand(input);
    if (!command) throw denied();
    if (command.action !== 'move' && command.action !== 'remove' && command.action !== 'approve' && command.action !== 'decline')
      return { role: 'queue', show, outcome: 'unavailable' };
    if (command.showId !== show.showId || command.hostEpoch !== show.hostEpoch) return { role: 'queue', show, outcome: 'conflict' };
    const receiptId = 'queue-management:' + command.id;
    const fingerprint = digest(JSON.stringify(command));
    let committed: ShowState | undefined;
    const outcome = this.transaction(() => {
      const prior = this.db.prepare('SELECT fingerprint, outcome FROM remote_receipts WHERE guest_id = ? AND command_id = ?')
        .get(guest.id, receiptId) as Receipt | undefined;
      if (prior) return prior.fingerprint === fingerprint && (JSON.parse(prior.outcome) as Outcome).ok ? 'applied' : 'unavailable';
      if (command.revision !== show.revision) return 'conflict';
      const upcoming = show.upcoming.some(item => item.id === command.requestId);
      const pending = show.pending.some(item => item.id === command.requestId);
      let action: Command;
      switch (command.action) {
        case 'move':
          if (!show.upcoming.some(item => item.id === command.requestId && !item.locked) ||
              command.beforeRequestId !== null && !show.upcoming.some(item => item.id === command.beforeRequestId && !item.locked))
            return 'unavailable';
          action = { type: 'moveRequest', requestId: command.requestId, beforeRequestId: command.beforeRequestId };
          break;
        case 'remove':
          if (!upcoming && !pending) return 'unavailable';
          action = { type: 'removeRequest', requestId: command.requestId };
          break;
        case 'approve': case 'decline':
          if (!pending) return 'unavailable';
          action = { type: command.action === 'approve' ? 'accept' : 'rejectRequest', requestId: command.requestId };
          break;
      }
      const now = this.now();
      const applied = applyCommand(state, { commandId: `remote-${guest.id}-${receiptId}`, showId: show.showId,
        hostEpoch: show.hostEpoch, expectedRevision: show.revision, actor: { role: 'host', id: guest.singerId }, command: action }, settings, now);
      if (!applied.outcome.ok) return 'unavailable';
      this.save(applied.state);
      recordQueuedSongs(this.db, state, applied.state);
      this.db.prepare('INSERT INTO remote_receipts (guest_id, command_id, fingerprint, outcome) VALUES (?, ?, ?, ?)')
        .run(guest.id, receiptId, fingerprint, JSON.stringify(applied.outcome));
      committed = applied.state;
      return 'applied';
    });
    if (committed) this.onCommitted(committed);
    return { role: 'queue', show: committed ? this.guestQueueShow(committed, guest, scope, settings) : show, outcome };
  }
  backgroundInboxParticipants(generation: string, scope: string): string[] {
    const state = this.state();
    return [...new Set(this.listGuests(scope).flatMap(guest => {
      const accountHash = this.singerIdentity(state.showId, guest.singerId)?.accountHash;
      return accountHash ? [generationParticipant(accountHash, generation)] : [];
    }))].sort();
  }
  backgroundInbox(generation: string, scope: string): BackgroundInboxEvent[] {
    const state = this.state(), admitted = new Set(this.listGuests(scope).map(guest => guest.singerId));
    const grouped = new Map<string, BackgroundInboxEvent>();
    const cutoffs = this.lateInboxBindings.get(scope);
    for (const row of this.singerInbox.recent(this.moderationRoom(state, scope), this.now())) {
      if (!admitted.has(row.singerId)) continue;
      if (row.createdAt <= (cutoffs?.get(row.singerId) ?? -1)) continue;
      const accountHash = this.singerIdentity(state.showId, row.singerId)?.accountHash;
      if (!accountHash) continue;
      const participant = generationParticipant(accountHash, generation);
      let event = grouped.get(row.id);
      if (!event) {
        if (grouped.size >= 50) continue;
        event = { eventKey: row.id, kind: row.kind, participants: [] };
        grouped.set(row.id, event);
      }
      if (!event.participants.includes(participant)) event.participants.push(participant);
    }
    return [...grouped.values()];
  }
  /** Host-only IPC entry. Recipients are resolved from active room admissions, never client display names. */
  sendDjAlert(input: unknown, scope = ''): number {
    const alert = parseDjDirectAlert(input);
    if (!alert) throw new Error('Enter a valid DJ message of up to 300 characters.');
    return this.transaction(() => {
      const state = this.state();
      const recipients = [...new Set(this.listGuests(scope).filter(guest => !alert.target || guest.singerId === alert.target)
        .map(guest => guest.singerId))];
      return this.singerInbox.directAlert(this.moderationRoom(state, scope), alert.commandId, alert.body, alert.target, recipients, this.now());
    });
  }
  /** Host-only notice after a failed request's removal or skip has committed. */
  notifyFailedRequest(showId: string, hostEpoch: string, requestId: string): void {
    this.transaction(() => {
      const state = this.state();
      if (state.showId !== showId || state.hostEpoch !== hostEpoch) return;
      const request = state.requests.find(value => value.id === requestId);
      if (!request?.singerId || request.status !== 'removed' && request.status !== 'skipped' ||
          !state.singers.some(singer => singer.id === request.singerId && !singer.archived)) return;
      const now = this.now();
      const scopes = this.db.prepare(`SELECT DISTINCT COALESCE(scopes.scope_id, '') AS scope
        FROM remote_guests guests LEFT JOIN remote_guest_scopes scopes ON scopes.guest_id = guests.id
        WHERE guests.show_id = ? AND guests.singer_id = ? AND guests.revoked = 0 AND guests.resume_expires > ?`)
        .all(showId, request.singerId, now) as { scope: string }[];
      const title = state.versions.find(version => version.id === request.versionId)?.title;
      const safeTitle = title?.replace(/[\u0000-\u001f\u007f\ufffd]/gu, ' ').trim();
      const song = safeTitle ? '“' + [...safeTitle].slice(0, 100).join('') + '”' : 'Your song';
      for (const { scope } of scopes) {
        this.singerInbox.record(this.moderationRoom(state, scope), request.singerId, 'system',
          song + ' couldn’t play and was taken out of the queue. You can request another song.', 'failed-request:' + requestId, now);
      }
    });
  }
  private offerNotice(state: ShowState, scope: string, recipient: string, kind: SingerInboxHostKind, seed: string,
    actorId: string, actorName: string, message: string) {
    // Keep the private message bounded without breaking a surrogate pair.
    const safe = (value: string) => [...value.replace(/[\x00-\x1f\x7f\ufffd]/gu, ' ')].slice(0, 150).join('').trim();
    const action = safe(message), body = safe(actorName + ' ' + action);
    const accountHash = this.singerIdentity(state.showId, actorId)?.accountHash;
    if (body) this.singerInbox.record(this.moderationRoom(state, scope), recipient, kind, body, seed, this.now(),
      { singerId: actorId, ...(accountHash && validSongOfferLabel(actorName, 100) && action && { accountHash, name: actorName, message: action }) });
  }
  /** Private, generation-scoped next-turn digests for negotiated background delivery. */
  backgroundTurn(generation: string, scope: string): BackgroundTurn | null {
    this.requireAuthority();
    const state = this.state(), settings = this.settings(), now = this.now();
    const { visible } = this.library(state, settings);
    const request = orderedFuture(state, settings.rotationMode, now).find(candidate => {
      const version = visible.get(candidate.versionId);
      return !!version && this.sourceAvailable(version, settings) &&
        guestStageText(version.title, 500) && guestStageText(version.artist, 500, true);
    });
    if (!request) return null;
    const performers = performerIds(request);
    if (!performers.length || performers.some(id => !state.singers.some(singer => singer.id === id && !singer.archived &&
      (singer.unavailableUntilMs ?? 0) <= now))) return null;
    const admitted = new Set(this.listGuests(scope).map(guest => guest.singerId));
    const participants = [...new Set(performers.flatMap(id => {
      const accountHash = admitted.has(id) ? this.singerIdentity(state.showId, id)?.accountHash : null;
      return accountHash ? [generationParticipant(accountHash, generation)] : [];
    }))];
    return participants.length && participants.length <= 6 ? { event: requestPushEvent(state.hostEpoch, request.id, generation), participants } : null;
  }
  /** Host-only, process-local evidence from successful authenticated refreshes. */
  connectedSingers(): { singerId: string; seenAt: number }[] {
    const show = this.state(), now = this.now();
    const currentSingers = new Set(show.singers.filter(singer => !singer.archived).map(singer => singer.id));
    for (const [singerId, guest] of this.recentGuests) {
      const age = now - guest.seenAt;
      if (guest.showId !== show.showId || !currentSingers.has(singerId) || age < 0 || age >= SINGER_CONNECTION_TIMEOUT_MS) {
        this.recentGuests.delete(singerId);
      }
    }
    return [...this.recentGuests].map(([singerId, { seenAt }]) => ({ singerId, seenAt }));
  }
  /** Host-only, revokes both active and future resumed sessions. */
  revokeGuest(singerId: string, scope = ''): void {
    this.requireAuthority();
    if (!validId(singerId)) throw new Error('Invalid singer ID.');
    const closed = this.transaction(() => {
      const state = this.state();
      this.db.prepare("UPDATE remote_guests SET revoked = 1 WHERE singer_id = ? AND show_id = ? AND COALESCE((SELECT scope_id FROM remote_guest_scopes WHERE guest_id = remote_guests.id), '') = ?").run(singerId, state.showId, scope);
      let changed = false;
      for (const invitation of state.songInvitations ?? []) {
        if (invitation.scope !== (scope || 'lan') || invitation.status !== 'offered' ||
            invitation.requesterId !== singerId && invitation.targetId !== singerId) continue;
        invitation.status = 'closed';
        changed = true;
      }
      if (!changed) return undefined;
      state.revision++;
      this.save(state);
      return state;
    });
    if (this.recentGuests.get(singerId)?.scope === scope) this.recentGuests.delete(singerId);
    if (this.invitationClients.get(singerId)?.scope === scope) this.invitationClients.delete(singerId);
    if (closed) this.onCommitted(closed);
  }
  revokeInvitations(scope = ''): void { this.db.prepare("UPDATE remote_invitations SET revoked = 1 WHERE show_id = ? AND COALESCE((SELECT scope_id FROM remote_invitation_scopes WHERE token_hash = remote_invitations.token_hash), '') = ?").run(this.state().showId, scope); }
  /** Host-only: permanently close this room and all guest/resume credentials. */
  closeRoom(scope = ''): void {
    this.lateInboxBindings.delete(scope);
    const showId = this.state(true).showId;
    for (const [singerId, guest] of this.recentGuests) {
      if (guest.showId === showId && guest.scope === scope) this.recentGuests.delete(singerId);
    }
    for (const [singerId, guest] of this.invitationClients) {
      if (guest.showId === showId && guest.scope === scope) this.invitationClients.delete(singerId);
    }
    const closed = this.transaction(() => {
      this.db.prepare("UPDATE remote_invitations SET revoked = 1 WHERE show_id = ? AND COALESCE((SELECT scope_id FROM remote_invitation_scopes WHERE token_hash = remote_invitations.token_hash), '') = ?").run(showId, scope);
      this.db.prepare("UPDATE remote_guests SET revoked = 1 WHERE show_id = ? AND COALESCE((SELECT scope_id FROM remote_guest_scopes WHERE guest_id = remote_guests.id), '') = ?").run(showId, scope);
      this.db.prepare("UPDATE remote_sessions SET revoked = 1 WHERE guest_id IN (SELECT id FROM remote_guests WHERE show_id = ? AND COALESCE((SELECT scope_id FROM remote_guest_scopes WHERE guest_id = remote_guests.id), '') = ?)").run(showId, scope);
      return this.closeUnansweredOffers(key => key === (scope || 'lan'));
    });
    // LAN uses an empty transport scope across room openings, so it needs a
    // separate safety generation when the host intentionally closes the room.
    if (!scope) this.lanModerationGeneration = randomUUID();
    if (closed) {
      try { this.onCommitted(closed); } catch { /* Closing may run during host shutdown. */ }
    }
  }
  private profileProjection(state: ShowState, guest: Guest, scope: string, generation: string | undefined) {
    if (!generation || !scope) return undefined;
    let members: Set<string>;
    try { members = new Set(this.listGuests(scope).map(item => item.singerId)); } catch { return undefined; }
    const participant = (id: string) => {
      const account = members.has(id) && this.singerIdentity(state.showId, id)?.accountHash;
      return account ? generationParticipant(account, generation) : undefined;
    };
    const viewer = participant(guest.singerId);
    const metadata: RoomProfileMetadata = { ...(viewer && { viewer, own: viewer }) };
    return { participant, metadata };
  }

  coHostProfileMetadata(token: string, scope: string, generation: string, singers: readonly { id: string }[]): RoomProfileMetadata | undefined {
    try {
      const { guest, state } = this.authorizedState(token, scope);
      const profiles = this.profileProjection(state, guest, scope, generation);
      if (!profiles) return undefined;
      profiles.metadata.roster = singers.flatMap(({ id }) => {
        const participant = profiles.participant(id);
        return participant ? [{ id, participant }] : [];
      }).slice(0, 200);
      return profiles.metadata;
    } catch { return undefined; }
  }

  snapshot(token: unknown, scope = '', profileGeneration?: string, includeInbox = false, includeRoomBrand = false) {
    const { guest, state } = this.authorizedState(token, scope);
    const preferences = this.settings();
    const sources = this.remoteCatalog?.sources();
    const subscribedSources = sources?.filter((source): source is SubscribedCatalogSource => source === 'karafun' || source === 'partytyme');
    const { visible, searchable } = this.library(state, preferences);
    const catalog = this.browseCatalog(searchable.filter(version => this.catalogSourceAvailable(version, preferences, sources)), 0, 50, true, visible);
    const singerName = guestCatalogText(state.singers.find(singer => singer.id === guest.singerId)?.name ?? '', 100, 'Singer');
    // Preserve active requests even when they are older than recent completed or
    // removed requests. The bound also applies to malformed/legacy state with
    // more active requests than fit in one bounded snapshot (including unlimited mode).
    const active: { index: number; request: ShowState['requests'][number] }[] = [];
    const recent: typeof active = [];
    let visibleCount = 0;
    for (let index = state.requests.length - 1; index >= 0; index--) {
      const request = state.requests[index];
      const duetPartner = state.songInvitations?.some(offer =>
        offer.mode === 'duet' && offer.requesterId === guest.singerId && offer.claim?.requestId === request.id &&
        invitationMatchesRequest(offer, request));
      if (request.singerId !== guest.singerId && !duetPartner || !visible.has(request.versionId) || !validId(request.versionId)) continue;
      visibleCount++;
      const target = ['pending', 'accepted', 'staged', 'playing'].includes(request.status) ? active : recent;
      if (target.length < MAX_SNAPSHOT_REQUESTS) target.push({ index, request });
    }
    const selected = [...active, ...recent.slice(0, MAX_SNAPSHOT_REQUESTS - active.length)].sort((a, b) => a.index - b.index);
    const account = state.points?.accounts.find(item => item.singerId === guest.singerId);
    const profiles = this.profileProjection(state, guest, scope, profileGeneration);
    if (profiles && includeInbox) {
      const blocked = this.blockedOfferContacts(state, guest.singerId, scope);
      profiles.metadata.inboxActors = this.singerInbox.actorsForSinger(this.moderationRoom(state, scope), guest.singerId, this.now()).flatMap(actor => {
        if (blocked(actor.singerId) || this.singerIdentity(state.showId, actor.singerId)?.accountHash !== actor.accountHash) return [];
        const participant = profiles.participant(actor.singerId);
        return participant ? [{ eventId: actor.eventId, name: actor.name, message: actor.message, participant }] : [];
      });
    }
    const brand = preferences.boothName?.trim();
    if (profiles && isBoothName(brand)) profiles.metadata.boothName = brand;
    const stage = this.stageTelemetry ? this.guestStage(state, preferences, visible, guest, profiles) : null;
    const photoCapability: Pick<GuestSnapshot, 'photoEnabled' | 'photoReviewRequired' | 'photoLive'> = this.onPhoto
      ? { photoEnabled: true, ...(preferences.photoReviewRequired === false ? { photoLive: true } : { photoReviewRequired: true }) }
      : {};
    const now = this.now();
    this.recentGuests.delete(guest.singerId);
    this.recentGuests.set(guest.singerId, { showId: state.showId, scope, seenAt: now });
    if (this.recentGuests.size > MAX_TRACKED_CONNECTIONS) this.recentGuests.delete(this.recentGuests.keys().next().value!);
    return { showId: state.showId, hostEpoch: state.hostEpoch, revision: state.revision, singerId: guest.singerId, singerName,
      ...(includeRoomBrand && isBoothName(brand) ? { roomBrand: brand } : {}),
      ...(stage ? { stage } : {}), ...(profiles ? { profileLinks: profiles.metadata } : {}),
      unavailableUntilMs: state.singers.find(s => s.id === guest.singerId)?.unavailableUntilMs ?? 0, serverNowMs: now,
      catalog: catalog.items, catalogNextOffset: catalog.nextOffset, catalogOrder: catalog.order, catalogVersion: catalog.version, requestAdjustments: true as const,
      ...(preferences.requestAdjustmentsAllSources === true ? { requestAdjustmentsAllSources: true as const } : {}),
      ...(sources ? { sources, subscribedSources, catalogSourceFilter: true as const } : {}),
      requests: selected.map(({ request }) => {
        const version = visible.get(request.versionId);
        const metadata = this.remoteCatalog && version && !!version.title.trim() && version.title.length <= 500 && version.artist.length <= 500 &&
          !/[\x00-\x1f\x7f\ufffd]/u.test(version.title + version.artist);
        return { id: request.id, versionId: request.versionId, status: request.status,
          ...(metadata ? { title: version.title, artist: version.artist } : {}) };
      }),
      requestsTruncated: visibleCount > selected.length,
      ...photoCapability,
      ...(this.onApplause ? { applauseEnabled: preferences.applauseEnabled !== false, applauseCredits: account?.credits ?? 3,
        ...(preferences.pointsEnabled !== false ? { points: account?.points ?? 0 } : {}) } : {}) };
  }
  private guestStage(state: ShowState, settings: RemoteQueueSettings, visible: Map<string, Version>, guest: Guest, profiles?: ReturnType<RemoteQueue['profileProjection']>) {
    const telemetry = this.stageTelemetry?.();
    const names = new Map(state.singers.map(singer => [singer.id, singer.name]));
    const describe = (request: SongRequest) => {
      const version = visible.get(request.versionId);
      if (!version || !this.sourceAvailable(version, settings) ||
          !guestStageText(version.title, 500) || !guestStageText(version.artist, 500, true)) return null;
      const singers = performerIds(request);
      const singer = guestPerformerLabel(singers.flatMap(id => names.get(id) ?? []));
      const performers: PrivateProfilePerformer[] = profiles ? singers.flatMap(id => {
        const name = names.get(id);
        if (!guestStageText(name, 100)) return [];
        const participant = profiles.participant(id);
        return [{ name: name!, ...(participant && { participant }) }];
      }).slice(0, 6) : [];
      return { version, title: version.title, artist: version.artist, singer, performers };
    };
    const all = orderedFuture(state, settings.rotationMode, this.now()).flatMap(request => {
      const song = describe(request);
      return song ? [{ title: song.title, artist: song.artist, singer: song.singer, version: song.version, performers: song.performers,
        tempo: request.adjustments?.tempo,
        status: telemetry?.preparingVersionIds.has(request.versionId) ? 'preparing' : 'queued',
        ...(request.singerId === guest.singerId && guestStageText(request.id, 500) ? { ownRequestId: request.id } : {}),
        ...(partnerIds(request).includes(guest.singerId) ? { participating: true } : {}) }] : [];
    });
    const request = state.requests.find(row => row.id === state.playback?.requestId);
    const current = request && describe(request);
    const timeline = telemetry?.timeline;
    const playing = current && state.playback && /^[A-Za-z0-9_-]{8,128}$/.test(current.version.id) ? {
      title: current.title, artist: current.artist, singer: current.singer, versionId: current.version.id, status: state.playback.status,
      ...(current.version.source?.provider !== 'singa' ? { source: guestSourceForVersion(current.version) } : {}),
      recordingId: recordingKeyFor(current.version.source) ?? undefined,
      ...(timeline && timeline.generation === state.playback.generationId && !timeline.seeking && timeline.duration > 0 && timeline.duration <= 86400 ? {
        timing: { position: timeline.position, duration: timeline.duration }
      } : {})
    } : null;
    const fulfilledSuggestions = this.guestFulfillments?.all(guest.id, guest.singerId, guest.showId, MAX_GUEST_FULFILLMENTS)
      .filter((row): row is GuestSongFulfillment => guestStageText(row.id, 100) && guestStageText(row.title, 200));
    // These are private to a performer in the affected request. A failed
    // source may hide the song from public rotation without hiding its notice.
    const playbackDeferrals = state.requests.flatMap(request => {
      const at = 'playbackDeferredAt' in request ? request.playbackDeferredAt : undefined;
      return (request.status === 'accepted' || request.status === 'staged') && visible.has(request.versionId) &&
        typeof at === 'number' && Number.isSafeInteger(at) && at > 0 && at <= state.revision &&
        guestStageText(request.id, 500) && performerIds(request).includes(guest.singerId)
        ? [{ requestId: request.id, revision: at }] : [];
    }).sort((left, right) => right.revision - left.revision).slice(0, MAX_GUEST_PLAYBACK_DEFERRALS);
    const pulse = telemetry?.applause;
    const age = pulse ? this.now() - pulse.atMs : Infinity;
    const applause = playing && pulse?.generation === state.playback?.generationId && age >= 0 && age < GUEST_APPLAUSE_WINDOW_MS ? pulse : undefined;
    if (profiles) {
      profiles.metadata.queue = all.slice(0, MAX_GUEST_ROTATION).map(row => row.performers);
      if (playing && current) profiles.metadata.playing = current.performers;
    }
    return projectGuestStage({ nowPlaying: playing, ...(applause ? { applause } : {}), ...(fulfilledSuggestions ? { fulfilledSuggestions } : {}),
      ...(playbackDeferrals.length ? { playbackDeferrals } : {}),
      queue: all.slice(0, MAX_GUEST_ROTATION).map(({ version, tempo, performers: _performers, ...row }, index) => {
        const duration = (this.remoteCatalog?.savedSong(version) ?? guestCatalogSong(version)).metadata?.durationSeconds;
        const durationSeconds = duration ? duration * 100 / (tempo || 100) : undefined;
        return { ...row, position: index + 1, ...(durationSeconds ? { durationSeconds } : {}) };
      }),
      queueTruncated: all.length > MAX_GUEST_ROTATION });
  }
  private sourceAvailable(version: Version, settings: RemoteQueueSettings): boolean {
    return sourceIsVisible(version, settings.sourceVisibility) &&
      (settings.versionAvailable?.(version) ?? (version.source?.provider !== 'dropbox' && !isManagedLibrarySource(version.source)));
  }
  private catalogSourceAvailable(version: Version, settings: RemoteQueueSettings, sources: SourceId[] | undefined): boolean {
    const source = guestSourceForVersion(version);
    if (!isGuestSource(source)) return false;
    return this.sourceAvailable(version, settings) && (sources?.includes(source) ?? (source !== 'karafun' && source !== 'partytyme'));
  }
  private library(state: ShowState, settings: RemoteQueueSettings): GuestLibrary {
    const blacklist = JSON.stringify([settings.songBlacklist, settings.artistBlacklist]);
    const filenames = settings.recordingFilenames?.();
    const previous = this.guestLibrary;
    // Store supplies an immutable, stable filename snapshot. Other authorities
    // can supply mutable maps, whose entries must be read each time.
    if (previous?.state === state && previous.blacklist === blacklist &&
        previous.filenames === filenames && (filenames === undefined || Object.isFrozen(filenames))) return previous;
    const songs = visibleVersions(state, settings);
    const superseded = supersededRecordingIds(state.versions, filenames);
    return this.guestLibrary = { state, blacklist, filenames, visible: new Map(songs.map(version => [version.id, version])),
      searchable: songs.filter(version => validId(version.id) && !superseded.has(version.id)) };
  }
  private catalogVersions(state: ShowState, query: string, settings: RemoteQueueSettings,
    sources = this.remoteCatalog?.sources(), source?: SourceId) {
    const matches = catalogQueryMatcher(query);
    return this.library(state, settings).searchable.filter(version => this.catalogSourceAvailable(version, settings, sources) &&
      (source === undefined || guestSourceForVersion(version) === source) && matches(version));
  }
  private catalogSong(version: ShowState['versions'][number]): Song {
    return this.remoteCatalog ? this.remoteCatalog.savedSong(version) : guestCatalogIdentity(version);
  }
  private browseCatalog(versions: Version[], offset: number, limit: number, savedLibrary: boolean, visible: ReadonlyMap<string, Version>,
    source?: SourceId) {
    const addedDate = (version: Version) => this.remoteCatalog?.savedDateAdded(version) ?? guestCatalogDateAdded(version);
    if (!savedLibrary) {
      const ordered = orderGuestCatalog(versions, addedDate);
      return { ...this.catalogPage(ordered.songs, offset, limit), order: ordered.order, version: undefined };
    }
    // Eligibility is evaluated before reuse. Only changes to the visible identities,
    // sort fields or cached legacy addition dates invalidate this ordering.
    const dateRevision = this.remoteCatalog?.addedDateRevision();
    let saved = this.savedLibraryOrders.get(source);
    if (!saved || saved.dateRevision !== dateRevision || saved.versions.length !== versions.length ||
        !versions.every((version, index) => version === saved!.versions[index])) {
      const key = JSON.stringify([dateRevision, versions.map(version =>
        [version.id, version.title, version.artist, !!version.source, version.localAddedDate,
          capturedMetadataValue(version.metadataFields, 'date added')])]);
      if (saved?.key === key) saved.versions = versions;
      else {
        const ordered = orderGuestCatalog(versions, addedDate);
        saved = { key, version: randomBytes(32).toString('hex'), order: ordered.order,
          ids: ordered.songs.map(version => version.id), versions, dateRevision };
        this.savedLibraryOrders.set(source, saved);
      }
    }
    const { order, ids, version } = saved;
    const items = ids.slice(offset, offset + limit).map(id => this.catalogSong(visible.get(id)!));
    return { items, nextOffset: offset + limit < ids.length ? offset + limit : null, order, version };
  }
  private catalogPage(versions: Version[], offset: number, limit: number) {
    const items = versions.slice(offset, offset + limit).map(version => this.catalogSong(version));
    return { items, nextOffset: offset + limit < versions.length ? offset + limit : null };
  }
  catalog(token: unknown, offset = 0, limit = 50, query = '', scope = '', source?: SourceId) {
    const { state } = this.authorizedState(token, scope);
    if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(limit) || limit < 1 || limit > 100 ||
      !validCatalogQuery(query) || source !== undefined && !isGuestSource(source)) throw denied();
    const settings = this.settings();
    const versions = this.catalogVersions(state, query, settings, undefined, source);
    const { items, nextOffset, version } = this.browseCatalog(versions, offset, limit,
      !normalizeGuestCatalogQuery(query), this.library(state, settings).visible, source);
    return { revision: state.revision, items, nextOffset, ...(version ? { catalogVersion: version } : {}) };
  }
  async searchCatalog(token: unknown, offset = 0, limit = 50, query = '', scope = '', source?: SourceId) {
    if (!validCatalogQuery(query) || source !== undefined && !isGuestSource(source)) throw denied();
    const text = normalizeGuestCatalogQuery(query);
    if (!this.remoteCatalog || text.length < 2) return this.catalog(token, offset, limit, text, scope, source);
    const { guest, state: current } = this.authorizedState(token, scope);
    if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(limit) || limit < 1 || limit > 100) throw denied();
    const key = JSON.stringify([guest.id, scope, text, source]);
    if (this.remoteCatalog.pagesKaraokeNerds(current, source) || offset > 0 && this.catalogContinuations.has(key))
      return this.paginatedCatalog(token, offset, limit, text, scope, key, current, source);
    const candidates = await this.remoteCatalog.search(text, current, source);
    const { state } = this.authorizedState(token, scope);
    const { primary, fallback } = this.catalogRows(state, this.settings(), text, candidates, source);
    const results = [...primary, ...fallback.map(entry => entry.row)];
    return this.projectCatalogPage(guest.id, state, offset, limit, results.slice(offset, offset + limit), offset + limit < results.length);
  }

  private catalogRows(state: ShowState, settings: RemoteQueueSettings, query: string, candidates: GuestCatalogCandidate[], source?: SourceId) {
    const catalog = this.remoteCatalog!;
    const local = orderGuestCatalog(this.catalogVersions(state, query, settings, catalog.sources(), source), version => catalog.savedDateAdded(version)).songs;
    const seen = new Set(local.map(version => recordingKeyFor(version.source)));
    const visible = catalog.visible(state, candidates, settings)
      .filter(candidate => {
        if (source !== undefined && candidate.source !== source) return false;
        const key = recordingKeyFor(candidate.track.source);
        if (seen.has(key)) return false;
        seen.add(key); return true;
      });
    const saved = local.map(version => ({ source: guestSourceForVersion(version), row: { versionId: version.id } as CatalogRow, track: version }));
    const discovered = visible.map(candidate => ({ source: candidate.source, track: candidate.track, row: { candidate } as CatalogRow }));
    // Explicit source searches retain every eligible alternate recording from
    // that source. The generic YouTube fallback applies to the combined view.
    if (source !== undefined) return { primary: [...saved, ...discovered].map(entry => entry.row), fallback: [] };
    const otherVersions = new Set([...saved, ...discovered].filter(row => row.source !== 'youtube')
      .map(({ track }) => songSearchIdentity(track.artist, track.title)).filter(key => key !== null));
    const savedYouTube = saved.filter(({ source, track }) => source === 'youtube' && !otherVersions.has(songSearchIdentity(track.artist, track.title) ?? ''));
    const existingYouTube = new Set(savedYouTube.map(({ track }) => songSearchIdentity(track.artist, track.title)).filter(key => key !== null));
    const externalYouTube = discovered.filter(row => row.source === 'youtube').flatMap(({ row, track }) => {
      const identity = songSearchIdentity(track.artist, track.title);
      const reverse = track.reverseTitleGuess ? songSearchIdentity(track.title, track.artist) : null;
      const keys = [identity, reverse].filter(key => key !== null);
      return keys.some(key => otherVersions.has(key) || existingYouTube.has(key)) ? [] : [{ row, keys }];
    });
    return {
      primary: [...saved, ...discovered].filter(row => row.source !== 'youtube').map(entry => entry.row),
      fallback: [...savedYouTube.map(({ row, track }) => ({ row,
        keys: [songSearchIdentity(track.artist, track.title)].filter(key => key !== null) })), ...externalYouTube],
    };
  }

  private projectCatalogPage(guestId: string, state: ShowState, offset: number, limit: number, rows: CatalogRow[], hasMore: boolean): RoomCatalogPage {
    const saved = new Set(rows.flatMap(row => 'versionId' in row ? [row.versionId] : []));
    const versions = new Map(state.versions.filter(version => saved.has(version.id)).map(version => [version.id, version]));
    const items = rows.map(row => 'candidate' in row ? this.remoteCatalog!.issue(guestId, row.candidate) : this.catalogSong(versions.get(row.versionId)!));
    return { revision: state.revision, items, nextOffset: hasMore ? offset + limit : null };
  }

  private catalogScope(state: ShowState): string {
    const settings = this.settings();
    return digest(JSON.stringify([state.showId, state.hostEpoch, state.revision, state.policy, this.remoteCatalog!.scope(),
      settings.songBlacklist, settings.artistBlacklist, settings.sourceVisibility]));
  }

  private saveCatalogContinuation(key: string, continuation: SearchContinuation) {
    this.catalogContinuations.delete(key);
    this.catalogContinuations.set(key, { ...continuation, expires: this.now() + SEARCH_CONTINUATION_MS });
    while (this.catalogContinuations.size > MAX_SEARCH_CONTINUATIONS) this.catalogContinuations.delete(this.catalogContinuations.keys().next().value!);
  }

  /** Only the next authorized offset is accepted, so an arbitrary high offset
   * cannot make Booth walk the provider catalog. The provider cursor stays here. */
  private async paginatedCatalog(token: unknown, offset: number, limit: number, query: string, scope: string, key: string,
    initial: ShowState, source?: SourceId): Promise<RoomCatalogPage> {
    const catalog = this.remoteCatalog!, guest = this.authenticate(token, scope);
    const initialScope = this.catalogScope(initial);
    const previous = this.catalogContinuations.get(key);
    const changed = (current: ShowState) => ({ revision: current.revision, items: [], nextOffset: null });
    const settings = this.settings(), signal = AbortSignal.timeout(SEARCH_PAGE_DEADLINE_MS);
    let next: SearchContinuation;
    if (offset > 0 || previous?.nextOffset === 0 && previous.expires > this.now() && previous.scope === initialScope) {
      if (previous && previous.revision !== initial.revision) return changed(initial);
      if (!previous || previous.expires <= this.now() || previous.scope !== initialScope) throw denied();
      if (previous.lastPage?.offset === offset && previous.lastPage.limit === limit) return previous.lastPage.page;
      if (previous.nextOffset !== offset) throw denied();
      next = { ...previous };
    } else {
      const candidates = await catalog.search(query, initial, source);
      const { primary, fallback } = this.catalogRows(initial, settings, query, candidates, source);
      next = { scope: initialScope, revision: initial.revision, expires: 0, nextOffset: 0, cursor: undefined, buffered: primary, fallback };
    }
    this.authenticate(token, scope);
    let current = this.state();
    if (initial.revision !== current.revision) return changed(current);
    if (initialScope !== this.catalogScope(current)) throw denied();

    const buffered = [...next.buffered];
    const localKeys = new Set(this.catalogVersions(initial, query, settings, undefined, source).map(version => recordingKeyFor(version.source)));
    let fetched = 0;
    try {
      while (buffered.length < limit && next.cursor !== null) {
        if (++fetched > MAX_PROVIDER_PAGES_PER_REQUEST) throw new Error('Karaoke Nerds search is still filtering rows. Retry to continue.');
        const chunk = await catalog.karaokeNerdsPage(query, next.cursor ?? null, signal);
        this.authenticate(token, scope);
        current = this.state();
        if (initial.revision !== current.revision) return changed(current);
        if (initialScope !== this.catalogScope(current)) throw denied();
        const eligible = catalog.visible(current, chunk.candidates, settings).filter(candidate =>
          !localKeys.has(recordingKeyFor(candidate.track.source)));
        const identities = new Set(eligible.map(({ track }) => songSearchIdentity(track.artist, track.title)));
        buffered.push(...eligible.map(candidate => ({ candidate })));
        next.fallback = next.fallback.filter(entry => !entry.keys.some(identity => identities.has(identity)));
        next.cursor = chunk.nextCursor;
      }
    } catch (error) {
      this.authenticate(token, scope);
      current = this.state();
      if (initial.revision !== current.revision) return changed(current);
      if (initialScope !== this.catalogScope(current)) throw denied();
      // A provider failure must not hide already available library songs or
      // other providers from the combined search. End this degraded result
      // set; a fresh search can restore the failing catalog. Explicit Karaoke
      // Nerds searches keep their existing continuation/retry behavior.
      if (source === undefined && (buffered.length || next.fallback.length)) next.cursor = null;
      else {
        // A retry of the same offset can finish scanning filtered rows without
        // refetching already checked provider pages or skipping visible rows.
        if (this.catalogContinuations.get(key) === previous) this.saveCatalogContinuation(key, { ...next, buffered });
        throw error;
      }
    }
    if (next.cursor === null && next.fallback.length) {
      buffered.push(...next.fallback.map(entry => entry.row));
      next.fallback = [];
    }
    const rows = buffered.slice(0, limit);
    const page = this.projectCatalogPage(guest.id, current, offset, limit, rows, buffered.length > limit || next.cursor !== null);
    next = { ...next, buffered: buffered.slice(limit), nextOffset: page.nextOffset, expires: this.now() + SEARCH_CONTINUATION_MS,
      lastPage: { offset, limit, page } };
    this.saveCatalogContinuation(key, next);
    return page;
  }
  catalogItem(token: unknown, versionId: string, scope = '') {
    const state = this.state(); this.authenticate(token, scope);
    const settings = this.settings(), version = state.versions.find(v => v.id === versionId);
    if (!version || !validId(versionId) || !isVersionAllowed(state, versionId, settings) || isVersionSuperseded(state.versions, versionId, settings) ||
      !this.catalogSourceAvailable(version, settings, this.remoteCatalog?.sources())) return null;
    return this.catalogSong(version);
  }
  /** Original outcome lookup is independent of host epoch but still requires the same guest. */
  outcome(token: unknown, commandId: unknown, scope = ''): Outcome | null {
    const guest = this.authenticate(token, scope);
    if (!validId(commandId)) throw denied();
    const row = this.db.prepare('SELECT outcome FROM remote_receipts WHERE guest_id = ? AND command_id = ?').get(guest.id, commandId) as { outcome: string } | undefined;
    return row ? JSON.parse(row.outcome) as Outcome : null;
  }
  /** The host owns mixing and scoring; bind the singer to the authenticated guest. */
  async applaud(token: unknown, input: unknown, scope = ''): Promise<Outcome> {
    const guest = this.authenticate(token, scope);
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw denied();
    const value = input as Record<string, unknown>;
    if (Object.keys(value).length !== 4 || Object.keys(value).some(k => !['commandId', 'showId', 'hostEpoch', 'expectedRevision'].includes(k)) ||
        !validId(value.commandId) || !validId(value.showId) || !validId(value.hostEpoch) ||
        !Number.isSafeInteger(value.expectedRevision) || (value.expectedRevision as number) < 0) throw denied();
    const command = value as { commandId: string; showId: string; hostEpoch: string; expectedRevision: number };
    const fingerprint = digest(JSON.stringify(['applause', command.showId, command.hostEpoch, command.expectedRevision]));
    const existing = this.db.prepare('SELECT fingerprint, outcome FROM remote_receipts WHERE guest_id = ? AND command_id = ?').get(guest.id, command.commandId) as Receipt | undefined;
    if (existing) return existing.fingerprint === fingerprint ? JSON.parse(existing.outcome) as Outcome :
      { ok: false, code: 'COMMAND_ID_REUSED', message: 'Command ID was reused with different content', revision: this.state().revision };
    if (!this.onApplause) return { ok: false, code: 'UNAVAILABLE', message: 'Applause is unavailable.', revision: this.state().revision };
    const stillAuthorized = () => {
      try { return this.authenticate(token, scope).id === guest.id; }
      catch { return false; }
    };
    const result = await this.onApplause(guest.singerId, `remote-${guest.id}-${command.commandId}`, command.showId, command.hostEpoch, command.expectedRevision, stillAuthorized);
    return this.transaction(() => {
      const prior = this.db.prepare('SELECT fingerprint, outcome FROM remote_receipts WHERE guest_id = ? AND command_id = ?').get(guest.id, command.commandId) as Receipt | undefined;
      if (prior) return prior.fingerprint === fingerprint ? JSON.parse(prior.outcome) as Outcome :
        { ok: false, code: 'COMMAND_ID_REUSED', message: 'Command ID was reused with different content', revision: this.state().revision };
      this.db.prepare('INSERT INTO remote_receipts (guest_id, command_id, fingerprint, outcome) VALUES (?, ?, ?, ?)')
        .run(guest.id, command.commandId, fingerprint, JSON.stringify(result));
      return result;
    });
  }
  /** A receipt acknowledges a review submission or an explicitly requested, acknowledged live cast. */
  async submitPhoto(token: unknown, input: unknown, scope = ''): Promise<Outcome> {
    const guest = this.authenticate(token, scope);
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw denied();
    const value = input as Record<string, unknown>;
    if (Object.keys(value).some(k => !['commandId', 'showId', 'hostEpoch', 'expectedRevision', 'dataUrl', 'live'].includes(k)) ||
        (Object.hasOwn(value, 'live') && value.live !== true) ||
        !validId(value.commandId) || !validId(value.showId) || !validId(value.hostEpoch) ||
        !Number.isSafeInteger(value.expectedRevision) || (value.expectedRevision as number) < 0 || !validPhotoDataUrl(value.dataUrl)) throw denied();
    const { commandId, showId, hostEpoch, expectedRevision, dataUrl, live } = value as {
      commandId: string; showId: string; hostEpoch: string; expectedRevision: number; dataUrl: string; live?: true;
    };
    const eventId = `remote-photo-${guest.id}-${commandId}`;
    const fingerprint = digest(JSON.stringify([live ? 'photo-live' : 'photo', showId, hostEpoch, expectedRevision, digest(dataUrl)]));
    const findReceipt = this.db.prepare('SELECT fingerprint, outcome FROM remote_receipts WHERE guest_id = ? AND command_id = ?');
    const reused = (): Outcome => ({ ok: false, code: 'COMMAND_ID_REUSED',
      message: 'Command ID was reused with different content', revision: this.state().revision });
    const existing = findReceipt.get(guest.id, commandId) as Receipt | undefined;
    if (existing) return existing.fingerprint === fingerprint ? JSON.parse(existing.outcome) as Outcome : reused();
    const pending = this.photoSubmissions.get(eventId);
    if (pending) return pending.fingerprint === fingerprint ? pending.work : reused();
    const onPhoto = this.onPhoto;
    if (!onPhoto) return { ok: false, code: 'UNAVAILABLE', message: 'Photo sharing is unavailable.', revision: this.state().revision };
    const room = this.moderationRoom(this.state(), scope);
    let accepted: boolean | undefined;
    let displayed = false;
    let recorded = false;
    const stillAuthorized = () => {
      if (accepted === false) return false;
      try {
        if (this.authenticate(token, scope).id !== guest.id) return false;
        const state = this.state();
        return state.showId === showId && state.hostEpoch === hostEpoch && this.moderationRoom(state, scope) === room;
      }
      catch { return false; }
    };
    const recordDisplayed = () => {
      if (!accepted || recorded || !stillAuthorized()) return;
      this.transaction(() => {
        const state = this.state();
        const singer = state.singers.find(item => item.id === guest.singerId);
        if (singer && validSongOfferLabel(singer.name, 100)) {
          this.moderation.recordPhoto(room, randomUUID(), singer.id, singer.name, this.now());
        }
      });
      recorded = true;
    };
    const onDisplayed = () => {
      displayed = true;
      recordDisplayed();
    };
    const work = Promise.resolve().then(async () => {
      try {
        const result: Outcome = live && this.settings().photoReviewRequired !== false
          ? { ok: false, code: 'PHOTO', message: 'The host switched on photo review. Send your photo for review.', revision: this.state().revision }
          : await onPhoto(guest.singerId, eventId, showId, hostEpoch, expectedRevision, dataUrl, stillAuthorized, onDisplayed, live);
        const saved = this.transaction(() => {
          const prior = findReceipt.get(guest.id, commandId) as Receipt | undefined;
          if (prior) return prior.fingerprint === fingerprint ? JSON.parse(prior.outcome) as Outcome : reused();
          this.db.prepare('INSERT INTO remote_receipts (guest_id, command_id, fingerprint, outcome) VALUES (?, ?, ?, ?)')
            .run(guest.id, commandId, fingerprint, JSON.stringify(result));
          return result;
        });
        accepted = saved.ok;
        if (displayed) {
          try { recordDisplayed(); } catch { /* Playback and the guest receipt have already committed. */ }
        }
        return saved;
      } finally {
        accepted ??= false;
        this.photoSubmissions.delete(eventId);
      }
    });
    this.photoSubmissions.set(eventId, { fingerprint, work });
    return work;
  }
  /** A guest can ask for a missing song only under their authenticated singer name. */
  submitMissing(token: unknown, input: unknown, scope = ''): Outcome {
    const guest = this.authenticate(token, scope);
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw denied();
    const value = input as Record<string, unknown>;
    if (Object.keys(value).some(k => !['commandId', 'title', 'artist'].includes(k)) || !validId(value.commandId) || typeof value.title !== 'string' || typeof value.artist !== 'string') throw denied();
    const { commandId, title, artist } = value as { commandId: string; title: string; artist: string };
    const fingerprint = digest(JSON.stringify(['missing-song', title, artist]));
    let committed: ShowState | undefined;
    const result = this.transaction(() => {
      const state = this.state();
      const prior = this.db.prepare('SELECT fingerprint, outcome FROM remote_receipts WHERE guest_id = ? AND command_id = ?').get(guest.id, commandId) as Receipt | undefined;
      if (prior) return prior.fingerprint === fingerprint ? JSON.parse(prior.outcome) as Outcome : { ok: false, code: 'COMMAND_ID_REUSED', message: 'Command ID was reused with different content', revision: state.revision };
      const singer = state.singers.find(item => item.id === guest.singerId);
      const request = normalizeMissingRequest({ singer: singer?.name, title, artist });
      if (!request) throw denied();
      const settings = this.settings(), blocked = compileSongBlacklist({ songBlacklist: settings.songBlacklist ?? [], artistBlacklist: settings.artistBlacklist ?? [] }).isBlocked(request);
      let outcome: Outcome = blocked ? { ok: false, code: 'NOT_AVAILABLE', message: 'Song is not available', revision: state.revision } : { ok: true, revision: state.revision };
      if (!blocked) {
        const requestId = randomUUID();
        this.db.prepare('INSERT INTO missing_song_requests (id, singer, title, artist, created_at) VALUES (?, ?, ?, ?, ?)')
          .run(requestId, request.singer, request.title, request.artist, new Date(this.now()).toISOString());
        this.db.prepare('INSERT INTO remote_missing_song_owners (request_id, guest_id, singer_id, show_id) VALUES (?, ?, ?, ?)')
          .run(requestId, guest.id, guest.singerId, guest.showId);
        const points = applyPointsEvent(state.points ?? newPointsLedger(state.showId), {
          type: 'suggestion', eventId: `remote-missing-${guest.id}-${commandId}`, singerId: guest.singerId,
        }, { pointsEnabled: settings.pointsEnabled !== false, applauseEnabled: settings.applauseEnabled !== false });
        if (points.applied) {
          state.points = points.ledger;
          state.revision++;
          this.save(state);
          committed = state;
          outcome = { ok: true, revision: state.revision };
        }
      }
      this.db.prepare('INSERT INTO remote_receipts (guest_id, command_id, fingerprint, outcome) VALUES (?, ?, ?, ?)')
        .run(guest.id, commandId, fingerprint, JSON.stringify(outcome));
      return outcome;
    });
    if (committed) this.onCommitted(committed);
    return result;
  }
  /** Withdraw only an authenticated singer's pending or queued request. */
  withdraw(token: unknown, input: unknown, scope = ''): Outcome {
    const guest = this.authenticate(token, scope);
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw denied();
    const value = input as Record<string, unknown>;
    if (Object.keys(value).some(k => !['commandId', 'showId', 'hostEpoch', 'expectedRevision', 'requestId'].includes(k)) ||
        !validId(value.commandId) || !validId(value.showId) || !validId(value.hostEpoch) || !validRequestId(value.requestId) ||
        !Number.isSafeInteger(value.expectedRevision) || (value.expectedRevision as number) < 0) throw denied();
    const command = value as { commandId: string; showId: string; hostEpoch: string; expectedRevision: number; requestId: string };
    const fingerprint = digest(JSON.stringify(['withdraw', command.showId, command.hostEpoch, command.expectedRevision, command.requestId]));
    let committed: ShowState | undefined;
    const outcome = this.transaction(() => {
      const prior = this.db.prepare('SELECT fingerprint, outcome FROM remote_receipts WHERE guest_id = ? AND command_id = ?').get(guest.id, command.commandId) as Receipt | undefined;
      if (prior) return prior.fingerprint === fingerprint ? JSON.parse(prior.outcome) as Outcome : { ok: false as const, code: 'COMMAND_ID_REUSED', message: 'Command ID was reused with different content', revision: this.state().revision };
      const applied = applyCommand(this.state(), { commandId: `remote-${guest.id}-${command.commandId}`, showId: command.showId, hostEpoch: command.hostEpoch,
        expectedRevision: command.expectedRevision, actor: { role: 'singer', id: guest.singerId }, command: { type: 'withdrawRequest', requestId: command.requestId } }, this.settings(), this.now());
      this.save(applied.state);
      this.db.prepare('INSERT INTO remote_receipts (guest_id, command_id, fingerprint, outcome) VALUES (?, ?, ?, ?)').run(guest.id, command.commandId, fingerprint, JSON.stringify(applied.outcome));
      committed = applied.state;
      return applied.outcome;
    });
    if (committed) this.onCommitted(committed);
    return outcome;
  }
  /** Only the authenticated singer may mark their own future availability. */
  setAvailability(token: unknown, input: unknown, scope = ''): Outcome {
    const guest = this.authenticate(token, scope);
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw denied();
    const value = input as Record<string, unknown>;
    if (Object.keys(value).some(k => !['commandId', 'showId', 'hostEpoch', 'expectedRevision', 'minutes'].includes(k)) ||
        !validId(value.commandId) || !validId(value.showId) || !validId(value.hostEpoch) ||
        !Number.isSafeInteger(value.expectedRevision) || (value.expectedRevision as number) < 0 ||
        !Number.isInteger(value.minutes) || (value.minutes as number) < 0 || (value.minutes as number) > 60) throw denied();
    const command = value as { commandId: string; showId: string; hostEpoch: string; expectedRevision: number; minutes: number };
    const fingerprint = digest(JSON.stringify(['availability', command.showId, command.hostEpoch, command.expectedRevision, command.minutes]));
    let committed: ShowState | undefined;
    const outcome = this.transaction(() => {
      const prior = this.db.prepare('SELECT fingerprint, outcome FROM remote_receipts WHERE guest_id = ? AND command_id = ?').get(guest.id, command.commandId) as Receipt | undefined;
      if (prior) return prior.fingerprint === fingerprint ? JSON.parse(prior.outcome) as Outcome : { ok: false as const, code: 'COMMAND_ID_REUSED', message: 'Command ID was reused with different content', revision: this.state().revision };
      const applied = applyCommand(this.state(), { commandId: `remote-${guest.id}-${command.commandId}`, showId: command.showId, hostEpoch: command.hostEpoch,
        expectedRevision: command.expectedRevision, actor: { role: 'singer', id: guest.singerId }, command: { type: 'setSingerAvailability', singerId: guest.singerId, minutes: command.minutes } }, this.settings(), this.now());
      this.save(applied.state);
      this.db.prepare('INSERT INTO remote_receipts (guest_id, command_id, fingerprint, outcome) VALUES (?, ?, ?, ?)').run(guest.id, command.commandId, fingerprint, JSON.stringify(applied.outcome));
      committed = applied.state;
      return applied.outcome;
    });
    if (committed) this.onCommitted(committed);
    return outcome;
  }
  private moderationRoom(state: ShowState, scope: string): string {
    return digest(JSON.stringify([state.showId, state.hostEpoch, scope || this.lanModerationGeneration]));
  }

  private moderationKeys(showId: string, singerId: string): string[] {
    const identity = this.singerIdentity(showId, singerId);
    const keys: string[] = [];
    if (identity?.accountHash) keys.push('account:' + identity.accountHash);
    else if (identity?.deviceHash) keys.push('device:' + identity.deviceHash);
    keys.push('singer:' + singerId);
    return keys;
  }

  private blockedOfferContacts(state: ShowState, singerId: string, scope: string): (otherId: string) => boolean {
    const keys = new Set(this.moderationKeys(state.showId, singerId));
    const blocks = this.moderation.blocks(this.moderationRoom(state, scope), [...keys]);
    const peers = new Set(blocks.flatMap(block => [
      ...(keys.has(block.actor) ? [block.subject] : []),
      ...(keys.has(block.subject) ? [block.actor] : []),
    ]));
    return otherId => peers.size > 0 && this.moderationKeys(state.showId, otherId).some(key => peers.has(key));
  }

  private reportSubject(guest: Guest, state: ShowState, scope: string, target: RoomReportTarget,
    members: RoomModerationMember[], now: number): RoomModerationMember | undefined {
    if (target.kind === 'singer') return members.find(member => member.id === target.id);
    if (target.kind === 'photo') {
      const photo = this.moderation.photos(this.moderationRoom(state, scope), now).find(item => item.id === target.id);
      return photo && { id: photo.singerId, name: photo.name };
    }
    const offer = allSongOffers(state).find(item => item.id === target.id && item.scope === (scope || 'lan'));
    if (!offer || offer.requesterId === guest.singerId) return undefined;
    // A direct recipient may report an offer they already declined. Other
    // guests must be able to see the open offer in their own board.
    if (offer.targetId !== guest.singerId && !this.projectSongOfferBoard(guest, state, scope, false).offers.some(item => item.id === offer.id)) return undefined;
    const name = state.singers.find(singer => singer.id === offer.requesterId)?.name;
    return name && validSongOfferLabel(name, 100) ? { id: offer.requesterId, name } : undefined;
  }

  roomModeration(token: unknown, input: unknown = undefined, scope = '', profileGeneration?: string): RoomModerationReply & { profileLinks?: RoomProfileMetadata } {
    let committed: ShowState | undefined;
    const run = (): RoomModerationReply => {
      const guest = this.authenticate(token, scope), state = this.state(), now = this.now();
      const room = this.moderationRoom(state, scope);
      const identities = new Map<string, string[]>();
      const memberKeys = (id: string): string[] => {
        let keys = identities.get(id);
        if (!keys) { keys = this.moderationKeys(state.showId, id); identities.set(id, keys); }
        return keys;
      };
      const actors = memberKeys(guest.singerId);
      const own = (id: string) => memberKeys(id).some(key => actors.includes(key));
      const members = this.listGuests(scope).filter(singer => !own(singer.singerId) && validSongOfferLabel(singer.name, 100))
        .map(singer => ({ id: singer.singerId, name: singer.name }));
      const outgoing = () => this.moderation.blocks(room, actors).filter(block => actors.includes(block.actor));
      const view = () => {
        const blocks = outgoing();
        const subjects = new Set(blocks.map(block => block.subject));
        const active = members.filter(member => memberKeys(member.id).some(key => subjects.has(key)));
        const activeKeys = new Set(active.flatMap(member => memberKeys(member.id)));
        const inactive = blocks.filter(block => !activeKeys.has(block.subject))
          .map(block => ({ id: block.singerId, name: block.name }));
        return {
          members,
          blocked: [...new Map([...active, ...inactive].map(member => [member.id, member])).values()].slice(0, MAX_MODERATION_MEMBERS),
          photos: this.moderation.photos(room, now).filter(photo => !own(photo.singerId))
            .map(({ id, name, displayedAt }) => ({ id, name, displayedAt })),
        };
      };
      if (input === undefined) return { view: view() };
      const command = parseRoomModerationCommand(input);
      if (!command || command.showId !== state.showId || command.hostEpoch !== state.hostEpoch) throw denied();
      const fingerprint = digest(JSON.stringify(command));
      const previous = this.moderation.receipt(room, actors, command.commandId);
      if (previous) {
        if (previous.fingerprint !== fingerprint) throw denied();
        return { view: view(), receipt: { id: previous.id } };
      }
      const id = randomUUID();
      this.moderation.saveReceipt(room, state.showId, guest.singerId, actors, command.commandId, fingerprint, id, command.action, now);
      if (command.action === 'report') {
        const subject = this.reportSubject(guest, state, scope, command.target, members, now);
        const reporter = state.singers.find(singer => singer.id === guest.singerId);
        if (!subject || own(subject.id) || !reporter || !validSongOfferLabel(reporter.name, 100)) throw denied();
        this.moderation.report(state.showId, id, now, command.target, command.reason, reporter.name, subject.name);
      } else {
        const peers = outgoing();
        const keys = memberKeys(command.singerId);
        const existing = peers.filter(block => block.singerId === command.singerId || keys.includes(block.subject));
        let changed = false;
        if (command.action === 'unblock') {
          for (const block of existing) this.moderation.unblock(room, block.actor, block.subject);
          changed = existing.length > 0;
        } else {
          const member = members.find(item => item.id === command.singerId);
          if (!member) throw denied();
          if (!existing.length) {
            if (peers.length >= MAX_MODERATION_MEMBERS) throw denied();
            changed = this.moderation.block(room, state.showId, actors[0], guest.singerId, keys[0], member.id, member.name, now);
            const isSubject = (value: string) => memberKeys(value).some(key => keys.includes(key));
            // An unanswered direct offer never comes back after unblocking.
            // Public offers and requests already in the rotation are retained.
            for (const offer of allSongOffers(state)) {
              if (offer.scope === (scope || 'lan') && offer.status === 'offered' &&
                  (own(offer.requesterId) && isSubject(offer.targetId) || own(offer.targetId) && isSubject(offer.requesterId)))
                offer.status = 'closed';
            }
          }
        }
        if (changed) { state.revision++; this.save(state); committed = state; }
      }
      return { view: view(), receipt: { id } };
    };
    const reply = input === undefined ? run() : this.transaction(run);
    if (committed) this.onCommitted(committed);
    if (profileGeneration) {
      const { guest, state } = this.authorizedState(token, scope);
      const profiles = this.profileProjection(state, guest, scope, profileGeneration);
      if (profiles) {
        profiles.metadata.members = reply.view.members.map(member => profiles.participant(member.id) ?? null);
        return { ...reply, profileLinks: profiles.metadata };
      }
    }
    return reply;
  }

  listModerationReports(): RoomModerationReport[] {
    return this.moderation.reports(this.state().showId);
  }

  resolveModerationReport(reportId: unknown): void {
    if (!validId(reportId)) throw new Error('Choose a valid report.');
    this.transaction(() => {
      if (!this.moderation.resolve(this.state().showId, reportId, this.now())) throw new Error('This report is unavailable.');
    });
  }

  private invitationEligible(state: ShowState, singerId: string, scope: string): boolean {
    const proof = this.invitationClients.get(singerId);
    if (!proof) return false;
    const age = this.now() - proof.seenAt;
    return proof.showId === state.showId && proof.hostEpoch === state.hostEpoch && proof.scope === scope &&
      age >= 0 && age < INVITATION_CLIENT_TIMEOUT_MS;
  }

  songOffers(token: unknown, scope = '', includeInvitations = false, profileGeneration?: string): SongOfferBoard & { profileLinks?: RoomProfileMetadata } {
    const { guest, state } = this.authorizedState(token, scope);
    const board = this.projectSongOfferBoard(guest, state, scope, includeInvitations);
    // Only an actual authenticated board request proves that a recipient's
    // app is able to render and answer mode-specific invitations. A legacy
    // board read withdraws an earlier proof without affecting existing turns.
    this.invitationClients.delete(guest.singerId);
    if (includeInvitations) {
      this.invitationClients.set(guest.singerId, { showId: state.showId, hostEpoch: state.hostEpoch, scope, seenAt: this.now() });
      if (this.invitationClients.size > MAX_TRACKED_CONNECTIONS)
        this.invitationClients.delete(this.invitationClients.keys().next().value!);
    }
    const profiles = this.profileProjection(state, guest, scope, profileGeneration);
    if (!profiles) return board;
    const byId = new Map(allSongOffers(state).map(offer => [offer.id, offer]));
    profiles.metadata.singers = board.singers.map(singer => profiles.participant(singer.id) ?? null);
    profiles.metadata.offers = board.offers.map(row => {
      const offer = byId.get(row.id);
      const requester = offer && profiles.participant(offer.requesterId);
      const target = row.target && offer && profiles.participant(offer.targetId);
      return { ...(requester && { requester }), ...(target && { target }) };
    });
    return { ...board, profileLinks: profiles.metadata };
  }

  private projectSongOfferBoard(guest: Guest, state: ShowState, scope: string, includeInvitations: boolean): SongOfferBoard {
    const settings = this.settings();
    const members = new Set(this.listGuests(scope).map(singer => singer.singerId));
    const names = new Map(state.singers.filter(singer => validSongOfferLabel(singer.name, 100)).map(singer => [singer.id, singer.name]));
    const blocked = this.blockedOfferContacts(state, guest.singerId, scope);
    const singers: SongOfferBoard['singers'] = [...members].filter(id => id !== guest.singerId && names.has(id) && !blocked(id))
      .map(id => ({ id, name: names.get(id)!, ...(includeInvitations && this.invitationEligible(state, id, scope)
        ? { invitationEligible: true } : {}) }));
    const versions = new Map(this.catalogVersions(state, '', settings).map(version => [version.id, version]));
    const offers: SongOfferBoard['offers'] = [];
    for (const offer of includeInvitations ? allSongOffers(state) : state.songOffers ?? []) {
      if (offer.scope !== (scope || 'lan')) continue;
      const mine = offer.requesterId === guest.singerId;
      if (blocked(mine ? offer.targetId : offer.requesterId)) continue;
      if (!mine && !(offer.status === 'offered' && offer.targetId === guest.singerId) && offer.status !== 'open') continue;
      const version = versions.get(offer.versionId);
      const requester = names.get(offer.requesterId);
      if (!version && !mine || !requester || version &&
          (!validSongOfferLabel(version.title, 500) || !validSongOfferLabel(version.artist, 500, true))) continue;
      const target = mine ? names.get(offer.targetId) : undefined;
      offers.push({ id: offer.id, title: version?.title ?? 'Unavailable song', artist: version?.artist ?? '', requester,
        status: !version && ['offered', 'open'].includes(offer.status) ? 'closed' : offer.status,
        direction: mine ? 'sent' : offer.status === 'offered' ? 'incoming' : 'open', ...(target ? { target } : {}),
        ...('mode' in offer && isSongInvitationMode(offer.mode) && { mode: offer.mode }) });
    }
    return { revision: state.revision, pointsEnabled: settings.pointsEnabled !== false, singers, offers };
  }

  songInvitations(token: unknown, scope = '', profileGeneration?: string) { return this.songOffers(token, scope, true, profileGeneration); }
  changeSongInvitation(token: unknown, input: unknown, scope = ''): Outcome { return this.changeSongOffer(token, input, scope, true); }

  changeSongOffer(token: unknown, input: unknown, scope = '', invitations = false): Outcome {
    const change = parseSongOfferInput(input, invitations);
    if (!change) throw denied();
    if (change.action === 'offer') {
      const { versionId, targetId, commandId, showId, hostEpoch, expectedRevision } = change;
      return this.submit(token, { versionId, commandId, showId, hostEpoch, expectedRevision }, scope, targetId, change.mode);
    }
    const guest = this.authenticate(token, scope);
    const fingerprint = digest(JSON.stringify(invitations ? ['invitation', change] : change));
    let committed: ShowState | undefined;
    const outcome = this.transaction(() => {
      const state = this.state(), settings = this.settings();
      const prior = this.db.prepare('SELECT fingerprint, outcome FROM remote_receipts WHERE guest_id = ? AND command_id = ?').get(guest.id, change.commandId) as Receipt | undefined;
      if (prior) return prior.fingerprint === fingerprint ? JSON.parse(prior.outcome) as Outcome :
        { ok: false as const, code: 'COMMAND_ID_REUSED', message: 'Command ID was reused with different content', revision: state.revision };
      const offer = (invitations ? state.songInvitations : state.songOffers)?.find(item => item.id === change.offerId && item.scope === (scope || 'lan') &&
        item.requesterId !== guest.singerId && (item.status === 'open' && change.action === 'claim' ||
          item.status === 'offered' && item.targetId === guest.singerId && change.action !== 'claim'));
      const version = state.versions.find(item => item.id === offer?.versionId);
      const commandId = 'remote-' + guest.id + '-' + change.commandId;
      const blocked = offer && this.blockedOfferContacts(state, guest.singerId, scope)(offer.requesterId);
      const unavailableInviter = invitations && change.action !== 'decline' && offer &&
        !this.listGuests(scope).some(singer => singer.singerId === offer.requesterId);
      const applied = blocked || unavailableInviter
        ? { state, outcome: { ok: false as const, code: 'NOT_AVAILABLE', message: 'This song offer is unavailable.', revision: state.revision } }
        : change.action !== 'decline' && version && !this.catalogSourceAvailable(version, settings, this.remoteCatalog?.sources())
        ? { state, outcome: { ok: false as const, code: 'NOT_AVAILABLE', message: 'This source is unavailable in the host’s room.', revision: state.revision } }
        : applyCommand(state, { commandId, showId: change.showId, hostEpoch: change.hostEpoch, expectedRevision: change.expectedRevision,
          actor: { role: 'singer', id: guest.singerId }, command: { type: 'respondToSongOffer', offerId: change.offerId,
            scope: scope || 'lan', response: change.action, requestId: commandId, ...(invitations && { invitation: true }) } }, settings, this.now(),
          { songSeenBefore: version => songSeenBefore(this.db, version) });
      if (applied.outcome.ok && offer && change.action !== 'claim') {
        const responder = state.singers.find(item => item.id === guest.singerId)?.name ?? 'A singer';
        const title = version?.title ?? 'your song';
        this.offerNotice(state, scope, offer.requesterId, change.action === 'accept' ? 'offer-accepted' : 'offer-declined',
          change.offerId, guest.singerId, responder, (change.action === 'accept' ? 'accepted your request for ' : 'declined your request for ') + title + '.');
      }
      recordQueuedSongs(this.db, state, applied.state);
      this.save(applied.state);
      this.db.prepare('INSERT INTO remote_receipts (guest_id, command_id, fingerprint, outcome) VALUES (?, ?, ?, ?)').run(guest.id, change.commandId, fingerprint, JSON.stringify(applied.outcome));
      committed = applied.state;
      return applied.outcome;
    });
    if (committed) this.onCommitted(committed);
    return outcome;
  }

  submit(token: unknown, input: unknown, scope = '', offerTo?: string, offerMode?: SongInvitationMode): Outcome {
    const guest = this.authenticate(token, scope);
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw denied();
    const value = input as Record<string, unknown>;
    if (Object.keys(value).some(k => !['commandId', 'showId', 'hostEpoch', 'expectedRevision', 'versionId', 'adjustments'].includes(k)) ||
        !validId(value.commandId) || !validId(value.showId) || !validId(value.hostEpoch) || !validId(value.versionId) ||
        !Number.isSafeInteger(value.expectedRevision) || (value.expectedRevision as number) < 0 ||
        Object.hasOwn(value, 'adjustments') && (offerTo || !isSingerRequestAdjustments(value.adjustments))) throw denied();
    const request = value as RequestInput;
    const fingerprint = digest(JSON.stringify([request.showId, request.hostEpoch, request.expectedRevision, request.versionId, ...(offerTo ? [offerTo] : []),
      ...(offerMode ? [offerMode] : []),
      ...(request.adjustments ? [request.adjustments.key ?? null, request.adjustments.tempo ?? null] : [])]));
    let committed: ShowState | undefined;
    const outcome = this.transaction(() => {
      const prior = this.db.prepare('SELECT fingerprint, outcome FROM remote_receipts WHERE guest_id = ? AND command_id = ?').get(guest.id, request.commandId) as Receipt | undefined;
      if (prior) return prior.fingerprint === fingerprint ? JSON.parse(prior.outcome) as Outcome : { ok: false as const, code: 'COMMAND_ID_REUSED', message: 'Command ID was reused with different content', revision: this.state().revision };
      const state = this.state(), preferences = this.settings(), version = state.versions.find(item => item.id === request.versionId);
      const reject = (refused: Outcome) => {
        this.db.prepare('INSERT INTO remote_receipts (guest_id, command_id, fingerprint, outcome) VALUES (?, ?, ?, ?)').run(guest.id, request.commandId, fingerprint, JSON.stringify(refused));
        return refused;
      };
      const sameState = request.showId === state.showId && request.hostEpoch === state.hostEpoch && request.expectedRevision === state.revision;
      if (version && sameState && !this.catalogSourceAvailable(version, preferences, this.remoteCatalog?.sources())) {
        return reject({ ok: false, code: 'NOT_AVAILABLE', message: 'This source is unavailable in the host’s room.', revision: state.revision });
      }
      if (offerTo && sameState && (!this.listGuests(scope).some(singer => singer.singerId === offerTo) ||
          this.blockedOfferContacts(state, guest.singerId, scope)(offerTo)))
        return reject({ ok: false, code: 'NOT_AVAILABLE', message: 'Choose a singer who has joined this room.', revision: state.revision });
      if (offerTo && offerMode && sameState && !this.invitationEligible(state, offerTo, scope))
        return reject({ ok: false, code: 'NOT_AVAILABLE', message: 'Choose a singer using an available, compatible KaraBooth app.', revision: state.revision });
      const online = !version && sameState ? this.remoteCatalog?.resolve(request.versionId, guest.id, state, preferences) : null;
      const commandId = `remote-${guest.id}-${request.commandId}`;
      let staged = state;
      if (online && !online.existing) {
        // The authenticated search supplied this version. Persist it only if
        // the same singer request also passes the queue and show policy.
        const addition = applyCommand(state, { commandId: `remote-catalog-${guest.id}-${request.commandId}`, showId: state.showId, hostEpoch: state.hostEpoch,
          expectedRevision: state.revision, actor: { role: 'host', id: 'remote-catalog' },
          command: { type: 'addVersion', version: online.version } }, preferences, this.now());
        if (!addition.outcome.ok) return reject(addition.outcome);
        staged = addition.state;
      }
      const selected = online?.version ?? version;
      const localId = sameState && selected?.source && this.localRecordingFor && isVersionAllowed(staged, selected.id, preferences)
        ? this.localRecordingFor(selected, staged) : undefined;
      const local = localId ? staged.versions.find(item => item.id === localId) : undefined;
      const versionId = local && !local.source && sourceIsVisible(local, preferences.sourceVisibility) &&
        (!this.remoteCatalog || this.remoteCatalog.sources().includes('local')) && isVersionAllowed(staged, local.id, preferences) &&
        !isVersionSuperseded(staged.versions, local.id, preferences)
        ? local.id : selected?.id ?? request.versionId;
      const applied = applyCommand(staged, { commandId, showId: request.showId, hostEpoch: request.hostEpoch,
        expectedRevision: online ? staged.revision : request.expectedRevision, actor: { role: 'singer', id: guest.singerId },
        command: offerTo ? { type: 'offerSong', offerId: 'offer-' + digest(JSON.stringify([scope, guest.id, request.commandId])),
          targetId: offerTo, scope: scope || 'lan', versionId, ...(offerMode && { mode: offerMode }) }
          : { type: 'request', requestId: commandId, singerId: guest.singerId, versionId,
            ...(request.adjustments ? { adjustments: request.adjustments } : {}) } }, preferences, this.now(),
        { songSeenBefore: version => songSeenBefore(this.db, version) });
      if (staged !== state && !applied.outcome.ok) return reject({ ...applied.outcome, revision: state.revision });
      if (applied.outcome.ok && offerTo) {
        const requester = state.singers.find(item => item.id === guest.singerId)?.name ?? 'A singer';
        const title = applied.state.versions.find(item => item.id === versionId)?.title ?? 'a song';
        this.offerNotice(state, scope, offerTo, 'offer-received',
          'offer-' + digest(JSON.stringify([scope, guest.id, request.commandId])), guest.singerId, requester, 'requested ' + title + ' for you.');
      }
      recordQueuedSongs(this.db, state, applied.state);
      this.save(applied.state);
      this.db.prepare('INSERT INTO remote_receipts (guest_id, command_id, fingerprint, outcome) VALUES (?, ?, ?, ?)').run(guest.id, request.commandId, fingerprint, JSON.stringify(applied.outcome));
      committed = applied.state;
      return applied.outcome;
    });
    if (committed) this.onCommitted(committed);
    return outcome;
  }
}
