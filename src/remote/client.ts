import type { RoomEmailAction } from '../domain/cohost';
import type { Outcome, RequestStatus } from '../domain';
import type { SourceId } from '../domain/settings';
import { isSubscribedCatalogSource, type SubscribedCatalogSource } from '../domain/guest-sources';
import { SINGER_ON_HOLD } from '../domain/singer-availability';
import type { RecordingKey } from '../domain/song-rating';
import type { SongInvitationMode, SongOfferBoard, SongOfferInput } from '../domain/song-offers';
import type { RoomModerationCommand, RoomModerationReply } from '../domain/room-moderation';
import type { GuestStage } from '../domain/guest-stage';
import { prepareGuestCatalogQuery, type GuestCatalogOrder } from '../domain/guest-catalog-search';
import { isSingerRequestAdjustments, type SingerRequestAdjustments } from '../shared/track-adjustments';
import { roomSupportsRequestAdjustments } from './request-adjustments';
import type { GuestSongMetadata } from '../domain/guest-song-metadata';
import type { CoHostCommand, CoHostReply } from '../domain/cohost';
import { cleanRemoteSingerName, remoteSingerNameKey } from '../domain/remote-singer-identity';
import { ROOM_RULES_VERSION, type GuestRoomRules } from '../domain/room-rules';
import type { SingerInboxEvent } from '../domain/singer-inbox';

export type Song = { id: string; title: string; artist: string; source?: SourceId; recordingId?: RecordingKey; metadata?: GuestSongMetadata };
export type GuestSnapshot = { showId: string; hostEpoch: string; revision: number; singerId: string; singerName: string; roomBrand?: string; singerProfileSlug?: string;
  unavailableUntilMs?: number; serverNowMs?: number; applauseEnabled?: boolean; applauseCredits?: number; points?: number; photoEnabled?: boolean; sources?: SourceId[]; catalog: Song[]; catalogNextOffset: number | null; requestsTruncated?: boolean;
  stage?: GuestStage; songOffersEnabled?: boolean; songInvitationsEnabled?: true; requestAdjustments?: true; requestAdjustmentsAllSources?: true; subscribedSources?: SubscribedCatalogSource[];
  catalogOrder?: GuestCatalogOrder; catalogVersion?: string; catalogSourceFilter?: true; roomRules?: GuestRoomRules; photoReviewRequired?: true; photoLive?: true;
  singerInbox?: SingerInboxEvent[];
  requests: { id: string; versionId: string; status: RequestStatus; title?: string; artist?: string }[] };
export type GuestAdmission = { showId: string; hostEpoch: string; revision: number; singerIdentity?: true };
export type GuestJoinIdentity = { deviceProof?: string; accountToken?: string };
export type GuestTransport = {
  admission(invitation: string): Promise<GuestAdmission>;
  join(invitation: string, joinId: string, resumeSecret: string, name: string, revision: number,
    identity?: GuestJoinIdentity, roomRulesVersion?: string): Promise<{ session: string; singerId: string }>;
  resume(resumeSecret: string): Promise<{ session: string; singerId: string }>;
  snapshot(session: string, roomRulesVersion?: string): Promise<GuestSnapshot>;
  roomEmail?(session: string, accountToken: string, action: RoomEmailAction): Promise<boolean>;
  coHost?(session: string, accountToken?: string, command?: CoHostCommand): Promise<CoHostReply>;
  catalog(session: string, offset: number, limit: number, query?: string, source?: SourceId): Promise<{ revision: number; items: Song[]; nextOffset: number | null; catalogVersion?: string }>;
  submit(session: string, request: { commandId: string; showId: string; hostEpoch: string; expectedRevision: number; versionId: string; adjustments?: SingerRequestAdjustments }): Promise<Outcome>;
  withdraw(session: string, request: { commandId: string; showId: string; hostEpoch: string; expectedRevision: number; requestId: string }): Promise<Outcome>;
  setAvailability?(session: string, request: { commandId: string; showId: string; hostEpoch: string; expectedRevision: number; minutes: number }): Promise<Outcome>;
  applaud?(session: string, request: { commandId: string; showId: string; hostEpoch: string; expectedRevision: number }): Promise<Outcome>;
  submitPhoto?(session: string, request: { commandId: string; showId: string; hostEpoch: string; expectedRevision: number; dataUrl: string; live?: true }): Promise<Outcome>;
  submitMissing(session: string, request: { commandId: string; title: string; artist: string }): Promise<Outcome>;
  songOffers?(session: string): Promise<SongOfferBoard | null>;
  changeSongOffer?(session: string, command: SongOfferInput): Promise<Outcome>;
  songInvitations?(session: string): Promise<SongOfferBoard | null>;
  changeSongInvitation?(session: string, command: SongOfferInput): Promise<Outcome>;
  roomModeration?(session: string, command?: RoomModerationCommand): Promise<RoomModerationReply | null>;
  outcome(session: string, commandId: string): Promise<Outcome | null>;
};

export type GuestView = { joined: boolean; snapshot: GuestSnapshot | null; songs: Song[]; nextOffset: number | null; busy: boolean;
  songOffers?: SongOfferBoard | null;
  message: string; uncertain: boolean; retryAvailable: boolean; joinUncertain: boolean; searching?: boolean; catalogQuery?: string; catalogSource?: SourceId;
  joinError?: JoinIdentityRejected['reason'];
  confirmedInteraction?: { sequence: number; kind: 'song' | 'applause' | 'song-offer' };
  connection: 'connecting' | 'live' | 'stale'; lastUpdatedAt: number | null; lastReadStartedAt?: number };

export function canSubmitGuestPhoto(snapshot: GuestSnapshot | null | undefined): boolean {
  return snapshot?.photoEnabled === true && (snapshot.photoReviewRequired === true || snapshot.photoLive === true);
}
type CatalogPage = Awaited<ReturnType<GuestTransport['catalog']>>;
const SONGS_PER_PAGE = 50;
// Refresh active provider grants before the host's ten-minute receipt lifetime expires.
const CATALOG_REFRESH_AGE_MS = 8 * 60_000;
const RESUME_COOLDOWN_MS = 60_000;
const SUSPENDED_READ_MS = 20_000;
type PendingJoin = { name: string; id: string; secret: string; revision: number; identity?: GuestJoinIdentity; roomRulesVersion?: string };
type PendingRequest =
  | { kind: 'song'; command: Parameters<GuestTransport['submit']>[1] }
  | { kind: 'withdraw'; command: Parameters<GuestTransport['withdraw']>[1] }
  | { kind: 'availability'; command: Parameters<NonNullable<GuestTransport['setAvailability']>>[1] }
  | { kind: 'applause'; command: Parameters<NonNullable<GuestTransport['applaud']>>[1] }
  | { kind: 'photo'; command: Parameters<NonNullable<GuestTransport['submitPhoto']>>[1] }
  | { kind: 'song-offer'; command: SongOfferInput; invitation?: true }
  | { kind: 'missing'; command: Parameters<GuestTransport['submitMissing']>[1] };
function validOutcome(value: unknown): value is Outcome {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const result = value as Record<string, unknown>;
  return Number.isSafeInteger(result.revision) && (result.revision as number) >= 0 &&
    (result.ok === true || (result.ok === false && typeof result.code === 'string' && !!result.code && typeof result.message === 'string'));
}
/** The host refused a valid snapshot request. It may no longer recognize the bearer. */
export class GuestSessionRejected extends Error {}

/** A specifically identified, rolled-back admission conflict; no guest was created. */
export class JoinRevisionConflict extends Error {}

/** The authority refused the join before creating a session. */
export class JoinIdentityRejected extends Error {
  constructor(readonly reason: 'NAME_TAKEN' | 'SINGER_PERFORMING' | 'SIGN_IN_REQUIRED') { super(reason); }
}

const joinIdentityErrorMessages = {
  NAME_TAKEN: 'That singer name is already in use. Choose a different name to join.',
  SINGER_PERFORMING: 'A singer with that name is performing. Choose a different name or wait until the song ends.',
  SIGN_IN_REQUIRED: 'Your account sign-in has expired. Sign in again, then return to the room.',
} as const;

/** The invitation, room session and account proof remain in memory. */
export class SingerClient {
  private invitation: string;
  private catalogQuery = '';
  private requestedCatalogSource?: SourceId;
  private catalogGeneration = 0;
  private catalogScopeGeneration = 0;
  private referenceGeneration = 0;
  private referenceCatalog?: { session: string; showId: string; hostEpoch: string; query: string; nextOffset: number | null; readAt: number; songs: Song[] };
  private lastOfferCheck = 0;
  private offerSequence = 0;
  private catalogDepth = 1;
  private catalogRevision: number | null = null;
  private catalogReadAt = 0;
  private catalogNeedsRefresh = false;
  private snapshotGeneration = 0;
  private refreshing: { startedAt: number } | null = null;
  private refreshingCatalog: object | undefined;
  private loadingMore: object | undefined;
  private checkingOutcome = false;
  private lastResumeAttempt: number | null = null;
  private freshnessRequired = false;
  private session = '';
  private singerId = '';
  private resumeSecret = '';
  private pendingJoin: PendingJoin | null = null;
  private pendingRequest: PendingRequest | null = null;
  private confirmedInteractionSequence = 0;
  private view: GuestView = { joined: false, snapshot: null, songs: [], nextOffset: null, busy: false, message: '', uncertain: false, retryAvailable: false, joinUncertain: false,
    connection: 'connecting', lastUpdatedAt: null };
  constructor(private transport: GuestTransport, invitation: string, private random: () => string = randomSecret) { this.invitation = invitation; }
  private emit(listener: (view: GuestView) => void, changes: Partial<GuestView>): void {
    this.view = { ...this.view, ...changes }; listener(this.state());
  }
  state(): GuestView { return structuredClone(this.view); }
  async coHost(accountToken?: string, command?: CoHostCommand): Promise<CoHostReply> {
    const session = this.session;
    if (!session || !this.transport.coHost) return { role: 'guest' };
    const reply = await this.transport.coHost(session, accountToken, command);
    return session === this.session ? reply : { role: 'guest' };
  }
  async roomEmail(accountToken: string, action: RoomEmailAction): Promise<boolean> {
    const session = this.session;
    if (!session || !this.transport.roomEmail) throw new Error('Email sharing is unavailable in this room.');
    if (this.freshnessRequired && action === 'share') throw new Error('Reconnect to the room before sharing your email.');
    const shared = await this.transport.roomEmail(session, accountToken, action);
    if (session !== this.session) throw new Error('This room has changed.');
    return shared;
  }
  async roomModeration(command?: RoomModerationCommand, listener?: (view: GuestView) => void): Promise<RoomModerationReply | null> {
    const { session, view: { snapshot, connection }, transport } = this;
    if (!session || !snapshot || connection !== 'live' || !transport.roomModeration ||
        command && (command.showId !== snapshot.showId || command.hostEpoch !== snapshot.hostEpoch)) return null;
    const reply = await transport.roomModeration(session, command).catch(() => null);
    if (session !== this.session || snapshot.hostEpoch !== this.view.snapshot?.hostEpoch) return null;
    if (reply && command && command.action !== 'report' && snapshot.songOffersEnabled && listener)
      void this.refreshSongOffers(session, snapshot, listener);
    return reply;
  }
  /** A lost join response can be retried using the exact same identity and revision. */
  async join(name: string, listener: (view: GuestView) => void, options: {
    accountToken?: string; sharedDevice?: boolean; roomRulesVersion?: string;
  } = {}): Promise<void> {
    if (this.view.busy || this.session) return;
    const cleaned = cleanRemoteSingerName(name);
    if (!cleaned || cleaned.length > 100 || /[\x00-\x1f\x7f]/u.test(cleaned)) { this.emit(listener, { message: 'Enter a name of up to 100 characters.' }); return; }
    const accountToken = options.sharedDevice ? undefined : options.accountToken;
    if (this.pendingJoin?.identity && this.pendingJoin.identity.accountToken !== accountToken) this.pendingJoin = null;
    if (this.pendingJoin && this.pendingJoin.name !== cleaned) { this.emit(listener, { message: 'Retry with the same name to recover your earlier join attempt.' }); return; }
    this.emit(listener, { busy: true, message: '', joinError: undefined });
    try {
      if (!this.pendingJoin) {
        const info = await this.transport.admission(this.invitation);
        let identity: GuestJoinIdentity | undefined;
        if (info.singerIdentity) {
          identity = {};
          if (accountToken) identity.accountToken = accountToken;
          if (!options.sharedDevice) identity.deviceProof = await singerDeviceProof(info.showId, cleaned);
        }
        this.pendingJoin = { name: cleaned, id: this.random(), secret: this.random(), revision: info.revision, identity,
          roomRulesVersion: options.roomRulesVersion === ROOM_RULES_VERSION ? ROOM_RULES_VERSION : undefined };
      }
      const pending = this.pendingJoin;
      const joined = await this.transport.join(this.invitation, pending.id, pending.secret, pending.name, pending.revision,
        pending.identity, pending.roomRulesVersion);
      if (typeof joined.session !== 'string' || !joined.session || typeof joined.singerId !== 'string' || !joined.singerId) throw new Error('Invalid singer identity.');
      this.session = joined.session; this.singerId = joined.singerId; this.resumeSecret = pending.secret;
      this.invitation = ''; this.pendingJoin = null;
      this.emit(listener, { joined: true, joinUncertain: false });
      await this.loadSnapshot(listener);
    } catch (error) {
      if (!this.session && (error instanceof JoinRevisionConflict || error instanceof JoinIdentityRejected)) {
        // Older room connections also use the revision code for a refused name.
        const conflictMessage = this.pendingJoin?.identity
          ? 'The show changed while you joined. Please try again.'
          : 'Could not join under that name. Try again or choose a different name.';
        this.pendingJoin = null;
        const reason = error instanceof JoinIdentityRejected ? error.reason : undefined;
        this.emit(listener, { joinUncertain: false, joinError: reason, message: reason ? joinIdentityErrorMessages[reason] : conflictMessage });
      } else this.emit(listener, { joinUncertain: !!this.pendingJoin, message: this.session ? 'Joined, but the show could not be loaded. Refresh to reconnect.' : this.pendingJoin ? 'Could not confirm joining. Retry with the same name.' : 'Could not reach the room. Check your connection or ask your host to confirm the room is open and share a current link.' });
    } finally { this.emit(listener, { busy: false }); }
  }
  async acceptRoomRules(listener: (view: GuestView) => void): Promise<boolean> {
    const rules = this.view.snapshot?.roomRules;
    if (!this.session || this.view.busy || this.view.connection !== 'live' || rules?.version !== ROOM_RULES_VERSION) return false;
    if (rules.acceptedAt !== null) return true;
    this.emit(listener, { busy: true, message: '' });
    try {
      const confirmed = (await this.fetchSnapshot(listener, ROOM_RULES_VERSION))?.roomRules;
      if (confirmed?.version === ROOM_RULES_VERSION && confirmed.acceptedAt !== null) return true;
    } catch {
      // A fresh snapshot or explicit retry can recover a lost acceptance reply.
    } finally { this.emit(listener, { busy: false }); }
    this.emit(listener, { message: 'Could not confirm acceptance. Check the connection and try again.' });
    return false;
  }
  private async fetchSnapshot(listener: (view: GuestView) => void, roomRulesVersion?: string): Promise<GuestSnapshot | null> {
    const generation = ++this.snapshotGeneration, session = this.session, readStartedAt = Date.now();
    const current = () => generation === this.snapshotGeneration && session === this.session;
    try {
      const snapshot = await this.transport.snapshot(session, roomRulesVersion);
      if (!current()) return null;
      const previous = this.view.snapshot;
      if (!snapshot || snapshot.singerId !== this.singerId || previous && snapshot.showId !== previous.showId) throw new Error('Singer identity changed.');
      const newEpoch = !!previous && previous.hostEpoch !== snapshot.hostEpoch;
      if (previous && !newEpoch && previous.revision > snapshot.revision) return null;
      const catalogChanged = !previous || newEpoch || previous.catalogNextOffset !== snapshot.catalogNextOffset || previous.catalogVersion !== snapshot.catalogVersion ||
        previous.catalogSourceFilter !== snapshot.catalogSourceFilter || JSON.stringify(previous.sources) !== JSON.stringify(snapshot.sources) ||
        JSON.stringify(previous.subscribedSources) !== JSON.stringify(snapshot.subscribedSources) || JSON.stringify(previous.catalog) !== JSON.stringify(snapshot.catalog);
      if (catalogChanged) { this.catalogNeedsRefresh = true; this.catalogScopeGeneration++; }
      if (newEpoch || previous && (JSON.stringify(previous.sources) !== JSON.stringify(snapshot.sources) ||
          JSON.stringify(previous.subscribedSources) !== JSON.stringify(snapshot.subscribedSources))) this.clearReferenceCatalog();
      this.lastResumeAttempt = null;
      this.freshnessRequired = false;
      const changes: Partial<GuestView> = { snapshot, connection: 'live', lastUpdatedAt: Date.now(), lastReadStartedAt: readStartedAt };
      if (this.view.connection === 'stale' && !this.view.uncertain) changes.message = '';
      if (newEpoch || this.view.catalogSource !== this.sourceFor(snapshot)) {
        // Existing selections belong to the old host run. A new snapshot or search supplies new grants.
        this.catalogRevision = null;
        changes.songs = [];
        changes.nextOffset = null;
        changes.catalogSource = this.sourceFor(snapshot);
      } else if (snapshot.sources && catalogChanged) {
        const sources = new Set(snapshot.sources);
        changes.songs = this.view.songs.filter(song => !song.source || sources.has(song.source));
      }
      if (newEpoch || !snapshot.songOffersEnabled || previous?.songInvitationsEnabled !== snapshot.songInvitationsEnabled) {
        this.offerSequence++;
        changes.songOffers = null;
      }
      this.emit(listener, changes);
      if (snapshot.songOffersEnabled && (!previous || newEpoch || previous.revision !== snapshot.revision || !this.view.songOffers || Date.now() - this.lastOfferCheck >= 25_000))
        void this.refreshSongOffers(session, snapshot, listener);
      return snapshot;
    } catch (error) {
      if (!current()) return null;
      this.clearReferenceCatalog();
      this.emit(listener, { connection: 'stale' });
      throw error;
    }
  }
  private async refreshSongOffers(session: string, snapshot: GuestSnapshot, listener: (view: GuestView) => void): Promise<void> {
    if (!this.transport.songOffers) return;
    const sequence = ++this.offerSequence;
    this.lastOfferCheck = Date.now();
    const board = await (snapshot.songInvitationsEnabled && this.transport.songInvitations
      ? this.transport.songInvitations(session) : this.transport.songOffers(session)).catch(() => null);
    const current = this.view.snapshot;
    if (sequence !== this.offerSequence || session !== this.session || !current ||
        current.showId !== snapshot.showId || current.hostEpoch !== snapshot.hostEpoch ||
        current.songInvitationsEnabled !== snapshot.songInvitationsEnabled) return;
    if (board && board.revision < current.revision) return;
    this.emit(listener, { songOffers: board });
  }
  private sourceFor(snapshot: GuestSnapshot): SourceId | undefined {
    const source = this.requestedCatalogSource;
    return snapshot.catalogSourceFilter === true && source && (!snapshot.sources || snapshot.sources.includes(source)) ? source : undefined;
  }
  private currentCatalog(snapshot: GuestSnapshot, generation: number): () => boolean {
    const session = this.session, scope = this.catalogScopeGeneration;
    return () => generation === this.catalogGeneration && session === this.session && scope === this.catalogScopeGeneration &&
      snapshot.hostEpoch === this.view.snapshot?.hostEpoch;
  }
  private async catalogPages(snapshot: GuestSnapshot, depth: number, valid: () => boolean): Promise<CatalogPage | null> {
    const query = this.catalogQuery, source = this.sourceFor(snapshot), remote = !!query || !!source;
    const session = this.session;
    const items = remote ? [] : [...snapshot.catalog];
    let nextOffset = remote ? 0 : snapshot.catalogNextOffset;
    for (let index = remote ? 0 : 1; index < depth && nextOffset !== null; index++) {
      if (!valid()) return null;
      const page = await this.transport.catalog(session, nextOffset, SONGS_PER_PAGE, query, source);
      if (!valid()) return null;
      if (page.revision !== snapshot.revision || (!remote && page.catalogVersion !== snapshot.catalogVersion))
        throw new Error('Catalog changed while loading.');
      items.push(...page.items);
      nextOffset = page.nextOffset;
    }
    return { revision: snapshot.revision, items, nextOffset };
  }
  private publishCatalog(listener: (view: GuestView) => void, page: CatalogPage, depth: number, readAt = Date.now()): void {
    this.catalogDepth = depth;
    this.catalogRevision = page.revision;
    this.catalogReadAt = readAt;
    this.catalogNeedsRefresh = false;
    const snapshot = this.view.snapshot, allowed = snapshot?.sources;
    const songs = allowed ? page.items.filter(song => !song.source || allowed.includes(song.source)) : page.items;
    this.emit(listener, { songs, nextOffset: page.nextOffset, catalogSource: snapshot ? this.sourceFor(snapshot) : undefined, searching: false });
  }
  private async refreshCatalog(snapshot: GuestSnapshot, generation: number, listener: (view: GuestView) => void, force: boolean): Promise<void> {
    if (generation !== this.catalogGeneration || snapshot !== this.view.snapshot || this.view.searching || this.loadingMore || this.refreshingCatalog) return;
    const expired = (!!this.catalogQuery || !!this.sourceFor(snapshot)) && Date.now() - this.catalogReadAt >= CATALOG_REFRESH_AGE_MS;
    if (!this.catalogNeedsRefresh && !force && !expired) return;
    const valid = this.currentCatalog(snapshot, generation), task = {};
    const showLoading = !this.view.songs.length && (!!this.catalogQuery || !!this.sourceFor(snapshot));
    this.refreshingCatalog = task;
    if (showLoading) this.emit(listener, { searching: true, ...(this.view.uncertain ? {} : { message: '' }) });
    try {
      const page = await this.catalogPages(snapshot, this.catalogDepth, valid);
      if (page && valid()) this.publishCatalog(listener, page, this.catalogDepth);
    } catch {
      if (valid()) {
        this.catalogNeedsRefresh = true;
        if (!this.view.uncertain) this.emit(listener, { message: showLoading
          ? 'Could not search songs. Check your connection.' : 'Could not refresh the song list. Try refreshing again.' });
      }
    } finally {
      if (this.refreshingCatalog === task) {
        this.refreshingCatalog = undefined;
        if (showLoading && generation === this.catalogGeneration && this.view.searching) this.emit(listener, { searching: false });
      }
    }
  }
  private async loadSnapshot(listener: (view: GuestView) => void, forceCatalog = false): Promise<void> {
    const generation = this.catalogGeneration;
    const snapshot = await this.fetchSnapshot(listener);
    if (snapshot) await this.refreshCatalog(snapshot, generation, listener, forceCatalog);
  }
  private async resumeSession(current: () => boolean = () => true): Promise<void> {
    const before = this.session;
    const resumed = await this.transport.resume(this.resumeSecret);
    if (!current() || before !== this.session || typeof resumed.session !== 'string' || !resumed.session || resumed.singerId !== this.singerId)
      throw new Error('Singer identity changed.');
    this.session = resumed.session;
    this.clearReferenceCatalog();
    this.catalogScopeGeneration++;
    this.catalogNeedsRefresh = true;
  }
  /** A foreground/network transition needs a new authenticated read before writes. */
  requireFreshSnapshot(listener: (view: GuestView) => void): void {
    if (!this.session) return;
    this.freshnessRequired = true;
    this.clearReferenceCatalog();
    if (this.refreshing) this.lastResumeAttempt = null;
    this.refreshing = null;
    this.refreshingCatalog = undefined;
    this.snapshotGeneration++;
    this.catalogScopeGeneration++;
    this.catalogGeneration++;
    this.catalogNeedsRefresh = true;
    this.offerSequence++;
    this.lastOfferCheck = Number.NEGATIVE_INFINITY;
    const loadingMore = !!this.loadingMore;
    this.loadingMore = undefined;
    this.emit(listener, { connection: 'stale', searching: false, ...(loadingMore ? { busy: false } : {}) });
  }
  async refresh(listener: (view: GuestView) => void, options: { wake?: boolean } = {}): Promise<void> {
    if (!this.session || this.view.busy && !this.loadingMore && !this.checkingOutcome && !options.wake) return;
    const now = Date.now(), previous = this.refreshing;
    if (previous && (!options.wake || now - previous.startedAt < SUSPENDED_READ_MS)) return;
    // A WebView can suspend its original read and timeout in the background.
    // A new foreground snapshot supersedes that read, without resending a write.
    if (previous) this.lastResumeAttempt = null;
    const task = { startedAt: now };
    this.refreshing = task;
    const ownsPoll = () => this.refreshing === task;
    const generation = this.catalogGeneration;
    let snapshot: GuestSnapshot | null = null;
    let completed = false;
    try {
      try { snapshot = await this.fetchSnapshot(listener); }
      catch (error) {
        // A transient connection failure only needs another read. A rejected
        // bearer can be renewed with this singer's existing resume secret.
        if (!ownsPoll() || !(error instanceof GuestSessionRejected) || this.view.busy || !this.resumeSecret ||
            this.lastResumeAttempt !== null && Date.now() - this.lastResumeAttempt < RESUME_COOLDOWN_MS) throw error;
        this.lastResumeAttempt = Date.now();
        await this.resumeSession(ownsPoll);
        snapshot = await this.fetchSnapshot(listener);
      }
    } catch {
      if (ownsPoll() && !this.view.uncertain) this.emit(listener, { message: 'Connection unavailable. Reconnect and refresh to see current status.' });
    } finally {
      if (ownsPoll()) { completed = true; this.refreshing = null; }
    }
    // A slow provider/page rebuild must not hold the snapshot polling lock.
    if (completed && snapshot) {
      const catalog = this.refreshCatalog(snapshot, generation, listener, false);
      if (this.view.uncertain && this.pendingRequest && !this.view.busy)
        await this.checkOutcome(listener);
      await catalog;
    }
  }
  async reconnect(listener: (view: GuestView) => void): Promise<void> {
    if (!this.resumeSecret || this.view.busy) return;
    // An explicit reconnect supersedes a pending poll, including one whose
    // response or automatic resume was suspended by the operating system.
    this.refreshing = null;
    this.snapshotGeneration++;
    this.emit(listener, { busy: true, connection: 'stale' });
    try {
      this.lastResumeAttempt = Date.now();
      await this.resumeSession();
      await this.loadSnapshot(listener, true);
    }
    catch { this.emit(listener, { connection: 'stale', message: 'Could not reconnect. The show may be offline or access may have expired.' }); }
    finally { this.emit(listener, { busy: false }); }
    if (this.view.connection === 'live' && this.view.uncertain && this.pendingRequest)
      await this.checkOutcome(listener);
  }
  /** Clearing search invalidates pending provider work without sending another query. */
  clearSearch(listener: (view: GuestView) => void): void {
    ++this.catalogGeneration;
    this.catalogQuery = '';
    this.requestedCatalogSource = undefined;
    this.catalogDepth = 1;
    this.catalogRevision = null;
    this.catalogNeedsRefresh = true;
    this.emit(listener, { catalogQuery: '', catalogSource: undefined, searching: false });
    const snapshot = this.view.snapshot;
    if (snapshot) this.publishCatalog(listener, { revision: snapshot.revision, items: snapshot.catalog, nextOffset: snapshot.catalogNextOffset }, 1);
    else this.emit(listener, { songs: [], nextOffset: null });
  }
  /** Search is server-side; the generation fences late responses to earlier text or source choices. */
  async search(query: string, listener: (view: GuestView) => void, source?: SourceId): Promise<void> {
    const normalized = prepareGuestCatalogQuery(query);
    const initial = this.view.snapshot, priorSource = initial ? this.sourceFor(initial) : undefined;
    this.requestedCatalogSource = source;
    const effectiveSource = initial ? this.sourceFor(initial) : undefined;
    if (normalized === this.catalogQuery && priorSource === effectiveSource &&
        (this.view.searching || this.catalogRevision !== null && !this.catalogNeedsRefresh)) return;
    if (!normalized && !source) { this.clearSearch(listener); return; }
    const generation = ++this.catalogGeneration;
    const valid = () => generation === this.catalogGeneration;
    this.catalogQuery = normalized;
    this.catalogDepth = 1;
    this.catalogRevision = null;
    this.catalogNeedsRefresh = true;
    this.emit(listener, { catalogQuery: normalized, catalogSource: initial ? this.sourceFor(initial) : undefined,
      songs: [], nextOffset: null, searching: true, ...(this.view.uncertain ? {} : { message: '' }) });
    await new Promise(resolve => setTimeout(resolve, 250));
    if (!valid()) return;
    if (!this.session || !this.view.snapshot) { this.emit(listener, { searching: false }); return; }
    try {
      const snapshot = this.view.snapshot;
      let page: CatalogPage | null;
      let current = this.currentCatalog(snapshot, generation);
      try { page = await this.catalogPages(snapshot, 1, current); }
      catch {
        if (!valid()) return;
        // A host queue change can move the catalog response ahead of the most recent snapshot.
        const fresh = await this.fetchSnapshot(listener);
        if (!fresh || !valid()) return;
        current = this.currentCatalog(fresh, generation);
        page = await this.catalogPages(fresh, 1, current);
      }
      if (page && current()) this.publishCatalog(listener, page, 1);
    } catch {
      if (valid()) {
        this.catalogNeedsRefresh = true;
        if (!this.view.uncertain) this.emit(listener, { message: 'Could not search songs. Check your connection.' });
      }
    } finally {
      if (valid() && this.view.searching) this.emit(listener, { searching: false });
    }
  }
  async more(listener: (view: GuestView) => void): Promise<void> {
    const snapshot = this.view.snapshot, offset = this.view.nextOffset;
    if (!this.session || this.view.busy || this.view.searching || this.view.connection !== 'live' || offset === null || !snapshot) return;
    const generation = ++this.catalogGeneration, depth = this.catalogDepth + 1;
    const valid = () => generation === this.catalogGeneration;
    const task = {};
    this.loadingMore = task;
    this.emit(listener, { busy: true, message: this.view.uncertain ? this.view.message : '' });
    try {
      const source = this.sourceFor(snapshot), remote = !!this.catalogQuery || !!source;
      const current = this.currentCatalog(snapshot, generation);
      if (this.catalogRevision === snapshot.revision && !this.catalogNeedsRefresh) {
        const page = await this.transport.catalog(this.session, offset, SONGS_PER_PAGE, this.catalogQuery, source).catch(() => null);
        if (!valid()) return;
        if (page?.revision === snapshot.revision && current() && this.view.snapshot?.revision === snapshot.revision &&
          (remote || page.catalogVersion === snapshot.catalogVersion && this.view.snapshot.catalogVersion === snapshot.catalogVersion)) {
          this.publishCatalog(listener, { ...page, items: [...this.view.songs, ...page.items] }, depth, this.catalogReadAt);
          return;
        }
      }
      // Older hosts scope the continuation to the show revision. Rebuild the requested depth without blanking the visible list.
      const fresh = await this.fetchSnapshot(listener);
      if (!fresh || !valid()) return;
      const freshCurrent = this.currentCatalog(fresh, generation);
      const page = await this.catalogPages(fresh, depth, freshCurrent);
      if (page && freshCurrent()) this.publishCatalog(listener, page, depth);
    } catch { if (valid() && !this.view.uncertain) this.emit(listener, { message: 'Could not load more songs. Refresh and try again.' }); }
    finally { if (this.loadingMore === task) { this.loadingMore = undefined; this.emit(listener, { busy: false }); } }
  }
  /** A details-screen lookup must not replace the user's normal search or retain old room grants. */
  clearReferenceCatalog(): void {
    this.referenceGeneration++;
    this.referenceCatalog = undefined;
  }
  private referenceSourceAllowed(song: Song, snapshot: GuestSnapshot): boolean {
    return (!song.source || !snapshot.sources || snapshot.sources.includes(song.source)) &&
      (!isSubscribedCatalogSource(song.source) || snapshot.sources?.includes(song.source) === true &&
        snapshot.subscribedSources?.includes(song.source) === true);
  }
  async lookupReferenceSongs(title: string, offset = 0): Promise<{ songs: Song[]; nextOffset: number | null }> {
    const snapshot = this.view.snapshot, session = this.session;
    const query = prepareGuestCatalogQuery(title);
    if (!snapshot || !session || this.freshnessRequired || this.view.connection !== 'live' || !query)
      throw new Error('Reconnect to the room to check available versions.');
    if (offset === 0) this.clearReferenceCatalog();
    const prior = this.referenceCatalog;
    if (offset !== 0 && (!prior || prior.query !== query || prior.nextOffset !== offset || prior.session !== session ||
        prior.showId !== snapshot.showId || prior.hostEpoch !== snapshot.hostEpoch || Date.now() - prior.readAt >= CATALOG_REFRESH_AGE_MS))
      throw new Error('Check available versions again before loading more.');
    const generation = ++this.referenceGeneration;
    const page = await this.transport.catalog(session, offset, SONGS_PER_PAGE, query);
    const current = this.view.snapshot;
    if (generation !== this.referenceGeneration || session !== this.session || !current || this.freshnessRequired ||
        this.view.connection !== 'live' || snapshot.showId !== current.showId || snapshot.hostEpoch !== current.hostEpoch)
      throw new Error('The room changed. Check available versions again.');
    const songs = page.items.filter(song => this.referenceSourceAllowed(song, current));
    const previous = prior?.songs ?? [];
    const all = new Map([...previous, ...songs].map(song => [song.id, song]));
    const nextOffset = page.nextOffset !== null && page.nextOffset > offset && page.nextOffset < 500 ? page.nextOffset : null;
    this.referenceCatalog = { session, showId: current.showId, hostEpoch: current.hostEpoch, query, nextOffset,
      readAt: prior?.readAt ?? Date.now(), songs: [...all.values()] };
    return { songs: [...all.values()], nextOffset };
  }
  private requestableSong(versionId: string): Song | undefined {
    const snapshot = this.view.snapshot, reference = this.referenceCatalog;
    if (!snapshot || this.freshnessRequired || this.view.connection !== 'live') return undefined;
    const current = this.view.songs.find(song => song.id === versionId);
    if (current) return this.referenceSourceAllowed(current, snapshot) ? current : undefined;
    if (!reference || reference.session !== this.session || reference.showId !== snapshot.showId ||
        reference.hostEpoch !== snapshot.hostEpoch || Date.now() - reference.readAt >= CATALOG_REFRESH_AGE_MS) return undefined;
    return reference.songs.find(song => song.id === versionId && this.referenceSourceAllowed(song, snapshot));
  }
  async request(versionId: string, listener: (view: GuestView) => void, adjustments?: SingerRequestAdjustments): Promise<boolean> {
    const snapshot = this.view.snapshot;
    if (!this.session || !snapshot || this.view.busy || this.pendingRequest) return false;
    if (this.view.connection !== 'live') {
      this.emit(listener, { message: 'Reconnect to the room before adding this song.' });
      return false;
    }
    const song = this.requestableSong(versionId);
    if (!song) {
      this.emit(listener, { message: 'This recording is no longer available in this room.' });
      return false;
    }
    if (adjustments !== undefined) {
      if (!roomSupportsRequestAdjustments(snapshot, song.source, song.metadata?.requestAdjustmentsUnavailable)) {
        this.emit(listener, { message: 'Key and tempo changes are unavailable for this recording.' });
        return false;
      }
      if (!isSingerRequestAdjustments(adjustments)) {
        this.emit(listener, { message: 'Choose whole-number key and tempo values within the supported ranges.' });
        return false;
      }
    }
    this.pendingRequest = { kind: 'song', command: { commandId: this.random(), showId: snapshot.showId, hostEpoch: snapshot.hostEpoch,
      expectedRevision: snapshot.revision, versionId, ...(adjustments ? { adjustments: { ...adjustments } } : {}) } };
    return this.sendPending(listener);
  }
  async offerSong(versionId: string, targetId: string, listener: (view: GuestView) => void, mode?: SongInvitationMode): Promise<boolean> {
    const board = this.view.songOffers;
    if (!board?.singers.some(singer => singer.id === targetId) || !this.requestableSong(versionId)) return false;
    return this.sendSongOffer({ action: 'offer', versionId, targetId, ...(mode && { mode }) }, listener, !!mode);
  }
  async respondToSongOffer(offerId: string, action: 'accept' | 'decline' | 'claim', listener: (view: GuestView) => void): Promise<boolean> {
    const row = this.view.songOffers?.offers.find(offer => offer.id === offerId);
    if (!row || row.direction !== (action === 'claim' ? 'open' : 'incoming')) return false;
    return this.sendSongOffer({ action, offerId }, listener, !!row.mode);
  }
  private async sendSongOffer(
    payload: { action: 'offer'; targetId: string; versionId: string; mode?: SongInvitationMode } | { action: 'accept' | 'decline' | 'claim'; offerId: string },
    listener: (view: GuestView) => void,
    invitation = false,
  ): Promise<boolean> {
    const snapshot = this.view.snapshot, board = this.view.songOffers;
    if (!snapshot || !board || !this.session || (invitation
      ? !snapshot.songInvitationsEnabled || !this.transport.changeSongInvitation : !this.transport.changeSongOffer) || this.view.connection !== 'live' ||
        this.view.busy || this.pendingRequest || !snapshot.singerName.trim()) return false;
    this.pendingRequest = { kind: 'song-offer', ...(invitation && { invitation: true }), command: { ...payload, commandId: this.random(), showId: snapshot.showId,
      hostEpoch: snapshot.hostEpoch, expectedRevision: Math.max(snapshot.revision, board.revision) } };
    return this.sendPending(listener);
  }
  async withdraw(requestId: string, listener: (view: GuestView) => void): Promise<void> {
    const snapshot = this.view.snapshot;
    if (!this.session || !snapshot || this.view.connection !== 'live' || this.view.busy || this.pendingRequest || !snapshot.requests.some(item => item.id === requestId && ['pending', 'accepted', 'staged'].includes(item.status))) return;
    this.pendingRequest = { kind: 'withdraw', command: { commandId: this.random(), showId: snapshot.showId, hostEpoch: snapshot.hostEpoch, expectedRevision: snapshot.revision, requestId } };
    await this.sendPending(listener);
  }
  async setAvailability(minutes: number, listener: (view: GuestView) => void): Promise<void> {
    const snapshot = this.view.snapshot;
    if (!this.session || !snapshot || this.view.connection !== 'live' || this.view.busy || this.pendingRequest) return;
    if (snapshot.unavailableUntilMs === SINGER_ON_HOLD) { this.emit(listener, { message: 'Ask the host to return you to the rotation.' }); return; }
    if (!Number.isInteger(minutes) || minutes < 0 || minutes > 60) { this.emit(listener, { message: 'Choose a whole number of minutes from 0 to 60.' }); return; }
    if (!this.transport.setAvailability) { this.emit(listener, { message: 'Availability controls are unavailable on this connection.' }); return; }
    this.pendingRequest = { kind: 'availability', command: { commandId: this.random(), showId: snapshot.showId, hostEpoch: snapshot.hostEpoch, expectedRevision: snapshot.revision, minutes } };
    await this.sendPending(listener);
  }
  async applaud(listener: (view: GuestView) => void): Promise<void> {
    const snapshot = this.view.snapshot;
    if (!this.session || !snapshot || this.view.connection !== 'live' || this.view.busy || this.pendingRequest || !this.transport.applaud) return;
    this.pendingRequest = { kind: 'applause', command: { commandId: this.random(), showId: snapshot.showId,
      hostEpoch: snapshot.hostEpoch, expectedRevision: snapshot.revision } };
    await this.sendPending(listener);
  }
  async sendPhoto(dataUrl: string, listener: (view: GuestView) => void, live = false): Promise<void> {
    const snapshot = this.view.snapshot;
    if (!this.session || !snapshot || this.view.connection !== 'live' || this.view.busy || this.pendingRequest ||
        !this.transport.submitPhoto || !canSubmitGuestPhoto(snapshot)) return;
    if (live && snapshot.photoLive !== true) {
      this.emit(listener, { message: 'Live photos are no longer available. Review the photo options and try again.' });
      return;
    }
    this.pendingRequest = { kind: 'photo', command: { commandId: this.random(), showId: snapshot.showId,
      hostEpoch: snapshot.hostEpoch, expectedRevision: snapshot.revision, dataUrl, ...(live ? { live: true } : {}) } };
    await this.sendPending(listener);
  }
  /** Missing songs go to the host's request list, not the performance rotation. */
  async requestMissing(title: string, artist: string, listener: (view: GuestView) => void): Promise<void> {
    if (!this.session || !this.view.snapshot || this.view.connection !== 'live' || this.view.busy || this.pendingRequest) return;
    const cleanTitle = title.trim(), cleanArtist = artist.trim();
    if (!cleanTitle || cleanTitle.length > 200 || cleanArtist.length > 200) { this.emit(listener, { message: 'Enter a title and keep each field within 200 characters.' }); return; }
    this.pendingRequest = { kind: 'missing', command: { commandId: this.random(), title: cleanTitle, artist: cleanArtist } };
    await this.sendPending(listener);
  }
  /** Explicit user retry uses the exact original command, never a new ID or revision. */
  async retryPending(listener: (view: GuestView) => void): Promise<void> {
    if (!this.view.uncertain || !this.view.retryAvailable || !this.pendingRequest || !this.session || this.view.busy || this.freshnessRequired) return;
    await this.sendPending(listener);
  }
  private async sendPending(listener: (view: GuestView) => void): Promise<boolean> {
    const pending = this.pendingRequest;
    if (!pending || !this.session || this.view.busy) return false;
    this.emit(listener, { busy: true, message: '', retryAvailable: false });
    try {
      let result: Outcome;
      if (pending.kind === 'song-offer') {
        const change = pending.invitation ? this.transport.changeSongInvitation : this.transport.changeSongOffer;
        if (!change) throw new Error('Song offers are unavailable.');
        result = await change(this.session, { ...pending.command });
      } else if (pending.kind === 'song') result = await this.transport.submit(this.session, { ...pending.command });
      else if (pending.kind === 'withdraw') result = await this.transport.withdraw(this.session, { ...pending.command });
      else if (pending.kind === 'availability') {
        if (!this.transport.setAvailability) throw new Error('Availability controls are unavailable.');
        result = await this.transport.setAvailability(this.session, { ...pending.command });
      } else if (pending.kind === 'applause') {
        if (!this.transport.applaud) throw new Error('Applause is unavailable.');
        result = await this.transport.applaud(this.session, { ...pending.command });
      } else if (pending.kind === 'photo') {
        if (!this.transport.submitPhoto) throw new Error('Photo sharing is unavailable.');
        result = await this.transport.submitPhoto(this.session, { ...pending.command });
      } else result = await this.transport.submitMissing(this.session, { ...pending.command });
      // Even a malformed success response is outcome-unknown; do not lose the ID.
      if (!validOutcome(result)) throw new Error('Invalid request outcome.');
      this.pendingRequest = null;
      await this.afterOutcome(result, listener, pending);
      return result.ok;
    } catch {
      const subject = pending.kind === 'withdraw' ? 'Withdrawal' : pending.kind === 'availability' ? 'Availability' : 'The request';
      this.emit(listener, { uncertain: true, message: `${subject} may have been received. Check its outcome before making another request.` });
      return false;
    } finally { this.emit(listener, { busy: false }); }
  }
  async checkOutcome(listener: (view: GuestView) => void): Promise<void> {
    if (!this.session || !this.pendingRequest || this.view.busy) return;
    this.checkingOutcome = true;
    this.emit(listener, { busy: true });
    try {
      const result = await this.transport.outcome(this.session, this.pendingRequest.command.commandId);
      if (result === null) this.emit(listener, { retryAvailable: true, message: 'No outcome is available yet. You can check again or retry the original action safely.' });
      else {
        if (!validOutcome(result)) throw new Error('Invalid request outcome.');
        const pending = this.pendingRequest; this.pendingRequest = null;
        await this.afterOutcome(result, listener, pending);
      }
    } catch { this.emit(listener, { message: 'Could not check the request. Reconnect and try again.' }); }
    finally { this.checkingOutcome = false; this.emit(listener, { busy: false }); }
  }
  private async afterOutcome(result: Outcome, listener: (view: GuestView) => void, pending: PendingRequest): Promise<void> {
    const kind = pending.kind;
    this.emit(listener, { uncertain: false, retryAvailable: false,
      ...(result.ok && (kind === 'song' || kind === 'applause' || kind === 'song-offer') ?
        { confirmedInteraction: { sequence: ++this.confirmedInteractionSequence, kind } } : {}) });
    const success = pending.kind === 'song-offer'
      ? pending.command.action === 'offer' ? pending.invitation ? 'Invitation sent.' : 'Offer sent.' : pending.command.action === 'decline'
        ? pending.invitation ? 'Invitation declined.' : 'Request opened to other singers.' : 'Song request added to your requests.'
      : pending.kind === 'photo' ? pending.command.live ? 'Photo shown on the singer screen.' : 'Photo sent to the host for review.'
        : kind === 'applause' ? 'Applause sent.' : kind === 'availability' ? 'Availability updated.' : kind === 'missing' ? 'Missing-song request sent to the host.' : kind === 'withdraw' ? 'Request withdrawn.' : 'Request received.';
    const unavailable = kind === 'song' && !result.ok && result.code === 'NOT_AVAILABLE';
    const failure = !result.ok ? (unavailable ? 'This recording is no longer available in this room.' : result.message) : '';
    try { await this.loadSnapshot(listener, unavailable); }
    catch { this.emit(listener, { message: result.ok ? `${success} Refresh when connected for status.` : `${failure} Refresh when connected.` }); return; }
    this.emit(listener, { message: result.ok ? success : result.code === 'ROOM_RULES_REQUIRED'
      ? failure : `${failure} Review the refreshed list before trying again.` });
  }
}

function base64url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function randomSecret(): string {
  return base64url(crypto.getRandomValues(new Uint8Array(32)));
}

const singerDeviceStorageKey = 'tpv-singer-device-seed-v1';
async function singerDeviceProof(showId: string, name: string): Promise<string | undefined> {
  try {
    let seed = localStorage.getItem(singerDeviceStorageKey) ?? '';
    if (!/^[A-Za-z0-9_-]{43}$/.test(seed)) {
      seed = randomSecret();
      localStorage.setItem(singerDeviceStorageKey, seed);
    }
    // A new proof for every show and canonical name avoids sharing a browser identifier across rooms.
    const encoder = new TextEncoder();
    const key = await crypto.subtle.importKey('raw', encoder.encode(seed), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const scope = encoder.encode(JSON.stringify([showId, remoteSingerNameKey(name)]));
    return base64url(new Uint8Array(await crypto.subtle.sign('HMAC', key, scope)));
  } catch { return undefined; }
}

/** Read once and remove the invitation from the address bar and browser history immediately. */
export function takeInvitation(location: Location, history: History): string {
  const value = new URLSearchParams(location.hash.slice(1)).get('invite') ?? '';
  if (location.hash) history.replaceState(null, '', location.pathname + location.search);
  return value;
}
