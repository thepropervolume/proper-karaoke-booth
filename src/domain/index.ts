import { invalidRecording, type InvalidTrack } from './invalid-tracks';
import { validStreamingSource, type StreamingSource } from './streaming-source';
import { isManagedLibraryProvider } from './managed-library';
import { DEFAULT_SETTINGS, type Settings } from './settings';
import { futureRequestLimitMessage } from './future-request-limit';
import { assignPartners, partnerIds, performerIds, samePartners, validAdditionalSingers, type SingerPartners } from './performers';
import { compileSongBlacklist, type SongBlacklistMatcher } from './song-blacklist';
import { applyPointsEvent, newPointsLedger, type PointsLedger, type PointsEvent } from './points';
import { sameSong } from './song-identity';
import { isVersionSuperseded, supersededRecordingIds, SUPERSEDED_RECORDING, type RecordingSelection } from './preferred-recordings';
import { SINGER_ON_HOLD } from './singer-availability';
import { validCapturedMetadata, type CapturedMetadataField } from './metadata';
import { parseHostSongAnnotations, type HostSongAnnotations } from './host-song-annotations';
import { allSongOffers, invitationMatchesRequest, isSongInvitationMode, MAX_OFFERS_PER_REQUESTER, MAX_OPEN_SONG_OFFERS, MAX_SONG_OFFERS,
  type SongOffer, type SongInvitation, type SongInvitationMode } from './song-offers';
import { validTrackDate } from './latest-tracks';
import { isLocalLyricPairFormat, type LocalLyricPairFormat } from './library-recording-format';
import { sourceForVersion } from './source-visibility';
import { availableSingerName } from './singer-names';
import { isSingerRequestAdjustments, supportsPlaybackAdjustments, type SingerRequestAdjustments } from '../shared/track-adjustments';

/** Pure show rules. Callers authenticate actors and must persist the returned state,
 * including receipt-only updates, before acknowledging a command. */
export type Role = 'host' | 'staff' | 'singer' | 'engine';
export type Actor = { role: Role; id: string };
export type Rating = 'clean' | 'explicit' | 'unrated' | 'uncertain';
export type Version = { id: string; title: string; artist: string; rating: Rating; removedFromLibrary?: true;
  source?: StreamingSource; discoveryOrigin?: 'karaokenerds'; djCode?: string; trackNumber?: string; metadataAmbiguous?: boolean;
  metadataTemplate?: string; metadataFields?: CapturedMetadataField[]; isDuet?: boolean; hostAnnotations?: HostSongAnnotations;
  releaseDate?: string; localAddedDate?: string; localImportTime?: number; localFileTime?: number; localFormat?: 'tpvkit' | 'cdg'; localDurationSeconds?: number;
  localLyricPairFormat?: LocalLyricPairFormat };

/** Portable kits and directly played CDG songs are local media with a bounded duration. */
export function validLocalKitMetadata(version: { source?: unknown; localFormat?: unknown; localDurationSeconds?: unknown }): boolean {
  if (version.localFormat === undefined && version.localDurationSeconds === undefined) return true;
  return version.source === undefined && (version.localFormat === 'tpvkit' || version.localFormat === 'cdg') && typeof version.localDurationSeconds === 'number' &&
    Number.isFinite(version.localDurationSeconds) && version.localDurationSeconds > 0 && version.localDurationSeconds <= 3600;
}
export type Singer = { id: string; name: string; unavailableUntilMs?: number; archived?: boolean; accountLinked?: true; remoteReplaced?: true };
export type Policy = { ageRestricted: boolean; includeVersionIds: string[] | null; excludeVersionIds: string[] };
export type RequestStatus = 'pending' | 'accepted' | 'staged' | 'playing' | 'completed' | 'skipped' | 'removed' | 'rejected' | 'withdrawn';
// null means a song has no assigned person. Do not create a shared "anonymous"
// singer: that would accidentally share request limits and fair-rotation turns.
export type SongRequest = SingerPartners & { id: string; singerId: string | null; versionId: string; status: RequestStatus; round: number | null; order: number | null;
  catalogRequestVideoId?: string; adjustments?: SingerRequestAdjustments; playbackDeferredAt?: number };
export type Playback = { requestId: string; generationId: string; status: 'playing' | 'paused' };
export type Command =
  | { type: 'addVersion'; version: Version }
  | { type: 'addVersions'; versions: Version[] }
  | { type: 'editVersion'; id: string; title: string; artist: string; isDuet?: boolean; hostAnnotations?: HostSongAnnotations }
  | { type: 'removeLocalVersions'; ids: string[] }
  | { type: 'addSinger'; singer: Singer }
  | { type: 'renameSinger'; singerId: string; name: string }
  | { type: 'removeSinger'; singerId: string }
  | { type: 'deleteSinger'; singerId: string }
  | { type: 'setSingerAvailability'; singerId: string; minutes: number; releaseStaged?: boolean }
  | { type: 'holdSinger'; singerId: string }
  | ({ type: 'request'; requestId: string; singerId: string | null; versionId: string; adjustments?: SingerRequestAdjustments } & SingerPartners)
  | { type: 'offerSong'; offerId: string; versionId: string; targetId: string; scope: string; mode?: SongInvitationMode }
  | { type: 'respondToSongOffer'; offerId: string; response: 'accept' | 'decline' | 'claim'; requestId: string; scope: string; invitation?: true }
  | { type: 'accept'; requestId: string }
  | { type: 'removeRequest'; requestId: string }
  | { type: 'promoteRequest'; requestId: string }
  | { type: 'moveRequest'; requestId: string; beforeRequestId: string | null }
  | { type: 'resetQueueOrder' }
  | ({ type: 'editRequest'; requestId: string; singerId: string | null; versionId: string } & SingerPartners)
  | { type: 'rejectRequest'; requestId: string }
  | { type: 'withdrawRequest'; requestId: string }
  | { type: 'stage'; requestId?: string }
  | { type: 'release' }
  | { type: 'deferPlayback'; requestId: string; generationId?: string }
  | { type: 'start'; generationId: string }
  | { type: 'playNow'; versionId: string; requestId: string; generationId: string }
  | { type: 'pause' } | { type: 'resume' } | { type: 'stop' } | { type: 'applause' } | { type: 'photo'; photoHash: string }
  | { type: 'complete'; generationId: string }
  | { type: 'skip'; generationId: string; confirmed: boolean }
  | { type: 'setPolicy'; policy: Policy };
export type Envelope = { commandId: string; showId: string; hostEpoch: string; expectedRevision: number; actor: Actor; command: Command };
export type Outcome = { ok: true; revision: number } | { ok: false; code: string; message: string; revision: number };
type Receipt = { id: string; fingerprint: string; outcome: Outcome };
export type ShowState = {
  invalidTracks?: InvalidTrack[];
  showId: string; hostEpoch: string; revision: number;
  singers: Singer[]; versions: Version[]; requests: SongRequest[];
  policy: Policy; currentRound: number; finalTurnBegun: boolean; nextOrder: number;
  stagedRequestId: string | null; playback: Playback | null; usedGenerationIds: string[];
  /** One explicit host override; optional for shows saved by older versions. */
  promotedRequestId?: string | null;
  /** Explicit host order. Missing/new requests follow their normal scheduling order. */
  manualQueueOrder?: string[];
  /** Absolute deadline, persisted across host restart. */
  nextStartAtMs?: number;
  /** Length of the gap that produced nextStartAtMs; missing in older shows. */
  nextGapMs?: number;
  /** Missing in older shows; each show starts its own scores and credits. */
  points?: PointsLedger;
  songOffers?: SongOffer[];
  /** Separate from legacy public requests; older clients never see or accept these as standalone requests. */
  songInvitations?: SongInvitation[];
  receipts: Receipt[];
};
export type CommandResult = { state: ShowState; outcome: Outcome };

function deleteSingerFromRoster(state: ShowState, singerId: string): void {
  state.singers = state.singers.filter(singer => singer.id !== singerId);
  const requestIds = new Set<string>();
  state.requests = state.requests.filter(request => {
    const performers = performerIds(request);
    if (!performers.includes(singerId)) return true;
    const remaining = performers.filter(id => id !== singerId);
    if (!remaining.length) { requestIds.add(request.id); return false; }
    request.singerId = remaining[0];
    assignPartners(request, remaining.slice(1));
    return true;
  });
  if (state.songOffers) state.songOffers = state.songOffers.filter(offer =>
    offer.requesterId !== singerId && offer.targetId !== singerId && offer.claim?.singerId !== singerId);
  if (state.songInvitations) state.songInvitations = state.songInvitations.filter(offer =>
    offer.requesterId !== singerId && offer.targetId !== singerId && offer.claim?.singerId !== singerId);
  const points = state.points;
  if (!points) return;
  points.accounts = points.accounts.filter(account => account.singerId !== singerId);
  if (points.duetAwards) points.duetAwards = points.duetAwards.filter(award => award.singerId !== singerId);
  if (points.queueAwards) points.queueAwards = points.queueAwards.filter(award => award.singerId !== singerId);
  if (points.queueFacts) points.queueFacts = points.queueFacts.filter(fact => !requestIds.has(fact.requestId))
    .map(fact => ({ ...fact, sungBy: fact.sungBy.filter(id => id !== singerId) }));
  points.performances = points.performances.filter(turn => turn.performers.length !== 1 || turn.performers[0] !== singerId);
  for (const turn of points.performances) {
    turn.performers = turn.performers.filter(id => id !== singerId);
    turn.eligibleListeners = turn.eligibleListeners.filter(id => id !== singerId);
    turn.singerApplause = turn.singerApplause.filter(entry => entry.singerId !== singerId);
    // Keep the active turn's distinct prior applause independent of roster membership.
    if (turn.generationId !== state.playback?.generationId)
      turn.applauders = turn.applauders.filter(key => key !== `singer:${singerId}`);
  }
}

export function createInitialState(showId: string, hostEpoch: string): ShowState {
  return { showId, hostEpoch, revision: 0, singers: [], versions: [], requests: [],
    policy: { ageRestricted: false, includeVersionIds: null, excludeVersionIds: [] },
    currentRound: 1, finalTurnBegun: false, nextOrder: 1, stagedRequestId: null,
    playback: null, usedGenerationIds: [], promotedRequestId: null, manualQueueOrder: [], receipts: [] };
}

export type BlacklistSettings = Partial<Pick<Settings, 'songBlacklist' | 'artistBlacklist'>>;
const blacklistMatcher = (settings: BlacklistSettings): SongBlacklistMatcher => compileSongBlacklist({
  songBlacklist: settings.songBlacklist === undefined ? [] : settings.songBlacklist,
  artistBlacklist: settings.artistBlacklist === undefined ? [] : settings.artistBlacklist,
});
export function versionAllowedByShowPolicy(policy: Policy, version: Pick<Version, 'id' | 'rating'>): boolean {
  return !policy.excludeVersionIds.includes(version.id) &&
    (policy.includeVersionIds === null || policy.includeVersionIds.includes(version.id)) &&
    (!policy.ageRestricted || version.rating === 'clean');
}
function allowedVersion(state: ShowState, version: Version | undefined, blacklist: SongBlacklistMatcher): boolean {
  return !!version && !invalidRecording(state, version) && version.source?.provider !== 'singa' && !version.removedFromLibrary && versionAllowedByShowPolicy(state.policy, version) && !blacklist.isBlocked(version);
}
/** The same predicate must also guard catalog search and direct lookups. Host
 * blacklist rules remain in settings; they never become sticky show exclusions. */
export function isVersionAllowed(state: ShowState, versionId: string, settings: BlacklistSettings = {}): boolean {
  return allowedVersion(state, state.versions.find(v => v.id === versionId), blacklistMatcher(settings));
}
export function visibleVersions(state: ShowState, settings: BlacklistSettings = {}): Version[] {
  const blacklist = blacklistMatcher(settings);
  return state.versions.filter(version => allowedVersion(state, version, blacklist));
}

/** Library selection excludes older recordings while queue/history keep their IDs. */
export function searchableVersions(state: ShowState, settings: BlacklistSettings & RecordingSelection = {}): Version[] {
  const superseded = supersededRecordingIds(state.versions, settings.recordingFilenames?.());
  return visibleVersions(state, settings).filter(version => !superseded.has(version.id));
}

/** The clock comes from the caller; the gap never starts playback itself. */
export function remainingPauseSeconds(state: ShowState, nowMs: number): number {
  return Number.isFinite(state.nextStartAtMs) ? Math.ceil(Math.max(0, state.nextStartAtMs! - nowMs) / 1000) : 0;
}

export function singerAvailable(state: ShowState, singerId: string | null, nowMs: number): boolean {
  if (singerId === null) return true;
  const deadline = state.singers.find(singer => singer.id === singerId)?.unavailableUntilMs ?? 0;
  return deadline !== SINGER_ON_HOLD && deadline <= nowMs;
}

export function requestSingersAvailable(state: ShowState, request: SongRequest, nowMs: number): boolean {
  return performerIds(request).every(id => singerAvailable(state, id, nowMs));
}

function singerRequestLimit(state: ShowState, singerId: string | null, configured: number | undefined, nowMs: number): string | null {
  if (singerId === null) return null;
  if (!singerAvailable(state, singerId, nowMs)) {
    const message = futureRequestLimitMessage(state.requests, singerId, 1);
    if (message) {
      if (state.singers.some(singer => singer.id === singerId && singer.unavailableUntilMs === SINGER_ON_HOLD))
        return 'A held singer may have at most one upcoming request. The host can return the singer, or an existing request can be removed.';
      return 'An unavailable singer may have at most one upcoming request. Existing requests are retained; return or remove requests before adding another.';
    }
  }
  return futureRequestLimitMessage(state.requests, singerId, configured);
}

function validatePartners(state: ShowState, input: SingerPartners, primary: string | null, fallback: readonly string[] = []): readonly string[] | null {
  if (input.additionalSingerIds !== undefined && (input.coSingerId !== undefined || !validAdditionalSingers(input.additionalSingerIds, nonempty))) return null;
  if (input.coSingerId != null && !nonempty(input.coSingerId)) return null;
  const partners = input.additionalSingerIds === undefined && input.coSingerId === undefined ? fallback : partnerIds(input);
  return partners.length && (primary === null || partners.includes(primary) ||
    partners.some(id => !state.singers.some(singer => singer.id === id && !singer.archived))) ? null : partners;
}

function assignmentLimit(state: ShowState, primary: string | null, partners: readonly string[], settings: Partial<Pick<Settings, 'maxFutureRequestsPerSinger'>>, now: number, existing?: SongRequest): string | null {
  if (primary === null) return null;
  const prior = existing ? performerIds(existing) : [];
  for (const id of [primary, ...partners]) {
    if (prior.includes(id)) continue;
    const limit = singerRequestLimit(state, id, settings.maxFutureRequestsPerSinger, now);
    if (limit) return limit;
  }
  return null;
}

/** The staged request remains locked when the scheduling mode changes. */
export function orderedFuture(state: ShowState, mode: Settings['rotationMode'], nowMs = 0): SongRequest[] {
  // Precompute each singer's position once. Spreading an entire retained
  // history into Math.min can exceed the engine's argument limit, and
  // repeatedly filtering it during sorting grows quadratic with show history.
  const positions = new Map<string, number>();
  const deadlines = new Map(state.singers.map(s => [s.id, s.unavailableUntilMs ?? 0]));
  const available = (id: string | null | undefined) => {
    const at = id == null ? 0 : deadlines.get(id) ?? 0;
    return id == null || (at !== SINGER_ON_HOLD && at <= nowMs);
  };
  const requestAvailable = (request: SongRequest) => performerIds(request).every(available);
  const position = (request: SongRequest) => request.singerId === null ? request.order ?? Infinity : positions.get(request.singerId) ?? Infinity;
  const deadline = (id: string | null | undefined) => id == null ? 0 : deadlines.get(id) ?? 0;
  const requestDeadline = (request: SongRequest) => Math.max(0, ...performerIds(request).map(deadline));
  const future: { request: SongRequest; index: number }[] = [];
  state.requests.forEach((request, index) => {
    if (request.order !== null && !['removed', 'withdrawn', 'rejected'].includes(request.status)) {
      for (const id of performerIds(request)) positions.set(id, Math.min(positions.get(id) ?? Infinity, request.order));
    }
    if (request.status === 'accepted' || request.status === 'staged') future.push({ request, index });
  });
  const manual = new Map((state.manualQueueOrder ?? []).map((id, index) => [id, index]));
  return future.sort((left, right) => {
    const a = left.request, b = right.request;
    return (a.status === 'staged' ? -1 : 0) - (b.status === 'staged' ? -1 : 0) ||
      Number(a.playbackDeferredAt !== undefined) - Number(b.playbackDeferredAt !== undefined) ||
      (requestAvailable(a) ? 0 : 1) - (requestAvailable(b) ? 0 : 1) ||
      (!requestAvailable(a) && !requestAvailable(b) ? requestDeadline(a) - requestDeadline(b) : 0) ||
      (a.playbackDeferredAt ?? 0) - (b.playbackDeferredAt ?? 0) ||
      (a.id === state.promotedRequestId ? -1 : 0) - (b.id === state.promotedRequestId ? -1 : 0) ||
      (manual.get(a.id) ?? Infinity) - (manual.get(b.id) ?? Infinity) ||
      // Request arrays are append-only, so this also preserves FIFO for older
      // shows and for requests approved in a different order than they arrived.
      (mode === 'fifo' ? left.index - right.index : a.round! - b.round! ||
        position(a) - position(b) || a.order! - b.order!);
  }).map(item => item.request);
}

function acceptRequest(state: ShowState, request: SongRequest): void {
  let round = state.currentRound + (state.finalTurnBegun ? 1 : 0);
  // An unassigned song is its own FIFO slot, never one synthetic singer with a
  // shared future-request limit or a turn reserved in every following round.
  const singers = new Set(performerIds(request));
  const reservedRounds = new Set(state.requests.filter(r => r !== request && r.round !== null &&
    !['removed', 'withdrawn', 'rejected'].includes(r.status) && performerIds(r).some(id => singers.has(id))).map(r => r.round));
  while (reservedRounds.has(round)) round++;
  request.status = 'accepted'; request.round = round; request.order = state.nextOrder++;
}

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') {
    const object = value as Record<string, unknown>;
    return `{${Object.keys(object).sort().map(k => `${JSON.stringify(k)}:${canonical(object[k])}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}
function nonempty(s: unknown): s is string { return typeof s === 'string' && s.trim().length > 0; }
function permitted(actor: Actor, command: Command): boolean {
  if (actor.role === 'host') return command.type !== 'complete' && command.type !== 'withdrawRequest' && command.type !== 'photo';
  if (actor.role === 'engine') return command.type === 'complete';
  if (actor.role === 'staff') return command.type === 'addSinger' || command.type === 'request' || command.type === 'accept';
  return actor.role === 'singer' && (command.type === 'applause' || command.type === 'photo' || (command.type === 'request' && command.singerId === actor.id && command.coSingerId == null && command.additionalSingerIds === undefined) || (command.type === 'setSingerAvailability' && command.singerId === actor.id && command.releaseStaged !== true) || command.type === 'withdrawRequest' || command.type === 'offerSong' || command.type === 'respondToSongOffer');
}

export type PointsHistoryContext = { songSeenBefore(version: Version): boolean };
export type LocalRecordingFor = (remote: Version, state: ShowState) => string | undefined;

/**
 * Common recording rules for imports and saved shows. A rescan can mark a file
 * missing, and older shows can retain retired providers. Neither is a new import.
 */
export function validStoredRecording(value: unknown): boolean {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const v = value as Record<string, unknown>;
  const source = v.source;
  if (source !== undefined && !validStreamingSource(source)) return false;
  const tracksAddedDate = source === undefined || isManagedLibraryProvider(source.provider);
  const tracksMissingFiles = tracksAddedDate || source?.provider === 'dropbox';
  return nonempty(v.id) && nonempty(v.title) && typeof v.artist === 'string' &&
    typeof v.rating === 'string' && ['clean', 'explicit', 'unrated', 'uncertain'].includes(v.rating) &&
    (v.isDuet === undefined || typeof v.isDuet === 'boolean') &&
    validTrackDate(v.releaseDate) && validTrackDate(v.localAddedDate) &&
    (v.localAddedDate === undefined || tracksAddedDate) && validLocalKitMetadata(v) &&
    (v.hostAnnotations === undefined || source === undefined && !!parseHostSongAnnotations(v.hostAnnotations)) &&
    (v.removedFromLibrary === undefined || v.removedFromLibrary === true && tracksMissingFiles) &&
    (v.discoveryOrigin === undefined || v.discoveryOrigin === 'karaokenerds' && source?.provider === 'youtube');
}

/** Why a new recording cannot be added, or null. Imports use this to refuse one song without its batch. */
export function versionRejection(v: Version): { code: string; message: string } | null {
  if (!validStoredRecording(v) || v.removedFromLibrary !== undefined ||
      (v.djCode !== undefined && typeof v.djCode !== 'string') || (v.trackNumber !== undefined && typeof v.trackNumber !== 'string') ||
      (v.metadataAmbiguous !== undefined && typeof v.metadataAmbiguous !== 'boolean') || (v.metadataTemplate !== undefined && typeof v.metadataTemplate !== 'string') ||
      (v.metadataFields !== undefined && !validCapturedMetadata(v.metadataFields)) ||
      (v.localLyricPairFormat !== undefined && (v.source !== undefined || v.localFormat !== undefined || !isLocalLyricPairFormat(v.localLyricPairFormat))))
    return { code: 'INVALID', message: 'Invalid version' };
  return v.source?.provider === 'singa' ? { code: 'NOT_AVAILABLE', message: 'Singa browser turns have been retired.' } : null;
}

// This is the pure decision layer: validate the actor/revision, deduplicate the
// command, and return a new state. The main process persists it before replying.
export function applyCommand(original: ShowState, envelope: Envelope, settings: Pick<Settings, 'autoApprove' | 'rotationMode'> & Partial<Pick<Settings, 'pauseIntervalSeconds' | 'maxFutureRequestsPerSinger' | 'songBlacklist' | 'artistBlacklist'>> & { pointsEnabled?: boolean; applauseEnabled?: boolean } & RecordingSelection = DEFAULT_SETTINGS, nowMs = 0, history?: PointsHistoryContext, localRecordingFor?: LocalRecordingFor): CommandResult {
  const fail = (code: string, message: string): Outcome => ({ ok: false, code, message, revision: original.revision });
  // These checks are deliberately before receipt lookup: untrusted callers must not
  // learn stored outcomes or occupy command IDs. The service still authenticates actors.
  if (!envelope || !nonempty(envelope.commandId) || !envelope.actor || !nonempty(envelope.actor.id) || !envelope.command || !permitted(envelope.actor, envelope.command))
    return { state: original, outcome: fail('FORBIDDEN', 'Command is not permitted') };
  if (envelope.showId !== original.showId || envelope.hostEpoch !== original.hostEpoch)
    return { state: original, outcome: fail('STALE_SHOW', 'Show or host epoch does not match') };
  const fingerprint = canonical({ showId: envelope.showId, hostEpoch: envelope.hostEpoch, expectedRevision: envelope.expectedRevision, actor: envelope.actor, command: envelope.command });
  const prior = original.receipts.find(r => r.id === envelope.commandId);
  if (prior) return { state: original, outcome: prior.fingerprint === fingerprint ? prior.outcome : fail('COMMAND_ID_REUSED', 'Command ID was reused with different content') };
  // Work on a detached JSON value; failed commands can persist only their receipt.
  let state: ShowState = JSON.parse(JSON.stringify(original));
  const blacklist = blacklistMatcher(settings);
  const versionAllowed = (versionId: string) => allowedVersion(state, state.versions.find(version => version.id === versionId), blacklist);
  const superseded = (id: string) => isVersionSuperseded(original.versions, id, settings);
  const useLocalRecording = (versionId: string, hasPartners: boolean): string => {
    if (!localRecordingFor) return versionId;
    const remote = original.versions.find(version => version.id === versionId);
    if (!remote?.source) return versionId;
    const localId = localRecordingFor(remote, original);
    const local = localId && state.versions.find(version => version.id === localId);
    return local && !local.source && (!hasPartners || !remote.isDuet || local.isDuet) && allowedVersion(state, local, blacklist) && !superseded(local.id) ? local.id : versionId;
  };
  const error: { value: { code: string; message: string } | null } = { value: null };
  const reject = (code: string, message: string) => { error.value = { code, message }; };
  const cmd = envelope.command;
  let audienceQueue: SongRequest | undefined;
  let fulfilledOffer: SongOffer | undefined;
  // Applause and photos are independent guest actions, so another singer's
  // concurrent action should not invalidate them. Show/epoch, actor and receipt
  // checks still apply, and the output layer rechecks eligibility at delivery.
  if (envelope.expectedRevision !== original.revision && cmd.type !== 'applause' && cmd.type !== 'photo') reject('REVISION_CONFLICT', 'Show state has changed');
  else switch (cmd.type) {
    case 'addVersion': case 'addVersions': {
      const added = cmd.type === 'addVersion' ? [cmd.version] : cmd.versions;
      const ids = new Set(state.versions.map(version => version.id));
      if (!Array.isArray(added) || !added.length) reject('INVALID', 'Invalid version');
      else for (const v of added) {
        const problem = versionRejection(v);
        if (problem) { reject(problem.code, problem.message); break; }
        if (ids.has(v.id)) { reject('DUPLICATE', 'Version already exists'); break; }
        ids.add(v.id);
        const annotations = parseHostSongAnnotations(v.hostAnnotations);
        state.versions.push({ ...v, ...(v.metadataFields ? { metadataFields: v.metadataFields.map(field => ({ ...field })) } : {}),
          ...(annotations ? { hostAnnotations: annotations } : {}) });
      }
      break;
    }
    case 'editVersion': {
      const version = state.versions.find(v => v.id === cmd.id);
      const annotations = parseHostSongAnnotations(cmd.hostAnnotations);
      if (!version || version.removedFromLibrary || !nonempty(cmd.title) || cmd.title.length > 500 || typeof cmd.artist !== 'string' ||
          cmd.artist.length > 500 || (cmd.isDuet !== undefined && typeof cmd.isDuet !== 'boolean')) reject('INVALID', 'Invalid song metadata');
      else if (cmd.hostAnnotations !== undefined && (version.source !== undefined || !annotations))
        reject('INVALID', 'Add valid host tags and notes to a Filesystem song.');
      else {
        version.title = cmd.title.trim();
        version.artist = cmd.artist.trim();
        if (cmd.isDuet !== undefined) version.isDuet = cmd.isDuet;
        if (version.metadataAmbiguous) version.metadataAmbiguous = false;
        if (annotations && (version.hostAnnotations || annotations.tags.length || annotations.notes)) version.hostAnnotations = annotations;
      }
      break;
    }
    case 'removeLocalVersions': {
      const ids = new Set(cmd.ids);
      const selected = state.versions.filter(version => ids.has(version.id) && !version.source && !version.removedFromLibrary);
      if (!ids.size || ids.size !== cmd.ids.length || selected.length !== ids.size) reject('INVALID', 'The selected local songs changed. Select them again.');
      else if (state.requests.some(request => ids.has(request.versionId) && ['pending', 'accepted', 'staged', 'playing'].includes(request.status)))
        reject('INVALID_STATE', 'At least one selected song is queued or playing. Remove or finish those requests before removing their files from the library.');
      else for (const version of selected) version.removedFromLibrary = true;
      break;
    }
    case 'addSinger':
      if (!cmd.singer || !nonempty(cmd.singer.id) || !nonempty(cmd.singer.name) || cmd.singer.archived !== undefined || (cmd.singer.unavailableUntilMs !== undefined && (!Number.isSafeInteger(cmd.singer.unavailableUntilMs) || cmd.singer.unavailableUntilMs < 0 || cmd.singer.unavailableUntilMs >= SINGER_ON_HOLD || cmd.singer.unavailableUntilMs > nowMs + 3600000))) reject('INVALID', 'Invalid singer');
      else if (state.singers.some(s => s.id === cmd.singer.id)) reject('DUPLICATE', 'Singer already exists');
      else state.singers.push({ ...cmd.singer, name: availableSingerName(cmd.singer.name, state.singers) });
      break;
    case 'renameSinger': {
      const singer = state.singers.find(item => item.id === cmd.singerId && !item.archived);
      if (!singer || !nonempty(cmd.name) || cmd.name.trim().length > 100)
        reject('INVALID', 'Choose a singer in this show and enter a name of up to 100 characters');
      else singer.name = availableSingerName(cmd.name, state.singers, singer.id);
      break;
    }
    case 'removeSinger': case 'deleteSinger': {
      const deleting = cmd.type === 'deleteSinger';
      const singer = state.singers.find(s => s.id === cmd.singerId && (deleting || !s.archived));
      if (!singer) reject('INVALID', 'Singer is not in this show');
      else if (state.requests.some(request => (['pending', 'accepted', 'staged', 'playing'].includes(request.status) ||
        request.id === state.stagedRequestId || request.id === state.playback?.requestId) &&
        performerIds(request).includes(singer.id)))
        reject('LOCKED', 'Remove or reassign this singer’s active and queued songs first');
      else if (deleting) deleteSingerFromRoster(state, singer.id);
      else { singer.archived = true; delete singer.unavailableUntilMs; }
      break;
    }
    case 'holdSinger': case 'setSingerAvailability': {
      const hold = cmd.type === 'holdSinger';
      const minutes = hold ? 0 : cmd.minutes;
      const returnAt = nowMs + minutes * 60000;
      const singer = state.singers.find(s => s.id === cmd.singerId && !s.archived);
      const staged = state.requests.find(r => r.id === state.stagedRequestId && performerIds(r).includes(cmd.singerId));
      const playing = state.requests.find(r => r.id === state.playback?.requestId && performerIds(r).includes(cmd.singerId));
      if (!singer) reject('INVALID', 'Singer is not in this show');
      else if (!hold && (!Number.isInteger(minutes) || minutes < 0 || minutes > 60 || !Number.isSafeInteger(nowMs) || nowMs < 0 || !Number.isSafeInteger(returnAt) || returnAt >= SINGER_ON_HOLD || (cmd.releaseStaged !== undefined && typeof cmd.releaseStaged !== 'boolean')))
        reject('INVALID', 'Choose a whole number of minutes from 0 to 60');
      else if (!hold && singer.unavailableUntilMs === SINGER_ON_HOLD && (envelope.actor.role !== 'host' || minutes !== 0))
        reject('LOCKED', envelope.actor.role === 'host' ? 'Return the singer before setting a timed absence.' : 'Ask the host to return you to the rotation.');
      else if (minutes > 0 && playing && envelope.actor.role !== 'host') reject('LOCKED', 'Ask the host while your performance is active');
      else {
        singer.unavailableUntilMs = hold ? SINGER_ON_HOLD : minutes === 0 ? 0 : returnAt;
        if ((hold || minutes > 0) && staged) { staged.status = 'accepted'; state.stagedRequestId = null; }
      }
      break;
    }
    case 'request': {
      const partners = validatePartners(state, cmd, cmd.singerId);
      const limitMessage = partners && assignmentLimit(state, cmd.singerId, partners, settings, nowMs);
      if (!nonempty(cmd.requestId) || cmd.singerId !== null && !state.singers.some(s => s.id === cmd.singerId && !s.archived)) reject('INVALID', 'Invalid request or singer');
      else if (state.requests.some(r => r.id === cmd.requestId)) reject('DUPLICATE', 'Request already exists');
      else if (!versionAllowed(cmd.versionId)) reject('NOT_AVAILABLE', 'Version is not available');
      else if (superseded(cmd.versionId)) reject('NOT_AVAILABLE', SUPERSEDED_RECORDING);
      else if (!partners) reject('INVALID', 'Choose different singers currently in this show');
      else if (limitMessage) reject('LIMIT', limitMessage);
      else {
        const versionId = useLocalRecording(cmd.versionId, partners.length > 0);
        if (cmd.adjustments !== undefined && !isSingerRequestAdjustments(cmd.adjustments)) {
          reject('INVALID', 'Choose whole-number key and tempo values within the supported ranges.'); break;
        }
        const version = state.versions.find(v => v.id === versionId)!;
        if (cmd.adjustments && !supportsPlaybackAdjustments(sourceForVersion(version))) {
          reject('NOT_AVAILABLE', 'Key and tempo changes are unavailable for this recording.'); break;
        }
        const request: SongRequest = { id: cmd.requestId, singerId: cmd.singerId,
          ...(cmd.adjustments ? { adjustments: { ...cmd.adjustments } } : {}),
          versionId, status: 'pending', round: null, order: null };
        assignPartners(request, partners);
        state.requests.push(request);
        if (settings.autoApprove) acceptRequest(state, request);
      }
      break;
    }
    case 'offerSong': {
      const requesterId = envelope.actor.id;
      const active = allSongOffers(state).filter(offer => ['offered', 'open', 'claimed'].includes(offer.status));
      if (envelope.actor.role !== 'singer' || !nonempty(cmd.offerId) || !nonempty(cmd.scope) || cmd.targetId === requesterId ||
          cmd.mode !== undefined && !isSongInvitationMode(cmd.mode) ||
          !state.singers.some(singer => singer.id === requesterId && !singer.archived) ||
          !state.singers.some(singer => singer.id === cmd.targetId && !singer.archived)) reject('INVALID', 'Choose another singer in this room.');
      else if (!versionAllowed(cmd.versionId)) reject('NOT_AVAILABLE', 'This song is unavailable.');
      else if (superseded(cmd.versionId)) reject('NOT_AVAILABLE', SUPERSEDED_RECORDING);
      else if (allSongOffers(state).some(offer => offer.id === cmd.offerId) ||
          active.some(offer => offer.scope === cmd.scope && offer.requesterId === requesterId && offer.targetId === cmd.targetId && offer.versionId === cmd.versionId))
        reject('DUPLICATE', 'This song request is already active.');
      else if (active.filter(offer => offer.scope === cmd.scope).length >= MAX_OPEN_SONG_OFFERS ||
          active.filter(offer => offer.scope === cmd.scope && offer.requesterId === requesterId).length >= MAX_OFFERS_PER_REQUESTER)
        reject('LIMIT', 'The room or your active song requests are full.');
      else {
        const offers = cmd.mode ? state.songInvitations : state.songOffers;
        if (offers && offers.length >= MAX_SONG_OFFERS) {
          const terminal = offers.findIndex(offer => offer.status === 'closed' || offer.status === 'fulfilled');
          if (terminal >= 0) offers.splice(terminal, 1);
        }
        // A full retained history with no terminal entries may span old rooms.
        // Keep active or claimed entries intact.
        const offer: SongOffer = { id: cmd.offerId, scope: cmd.scope, versionId: cmd.versionId, requesterId, targetId: cmd.targetId, status: 'offered' };
        if ((offers?.length ?? 0) >= MAX_SONG_OFFERS) reject('LIMIT', 'This show has reached its song request limit.');
        else if (cmd.mode) (state.songInvitations ??= []).push({ ...offer, mode: cmd.mode });
        else (state.songOffers ??= []).push(offer);
      }
      break;
    }
    case 'respondToSongOffer': {
      const actorId = envelope.actor.id;
      const offer = (cmd.invitation ? state.songInvitations : state.songOffers)?.find(item => item.id === cmd.offerId && item.scope === cmd.scope);
      const mode = offer && 'mode' in offer ? offer.mode : undefined;
      if (envelope.actor.role !== 'singer' || !offer || offer.requesterId === actorId ||
          !state.singers.some(singer => singer.id === actorId && !singer.archived) ||
          mode !== undefined && !state.singers.some(singer => singer.id === offer.requesterId && !singer.archived) ||
          !(offer.status === 'open' ? cmd.response === 'claim' : offer.status === 'offered' && offer.targetId === actorId &&
            (cmd.response === 'accept' || cmd.response === 'decline')) || mode !== undefined && cmd.response === 'claim') {
        reject('NOT_AVAILABLE', 'This request is no longer available to you.');
        break;
      }
      if (cmd.response === 'decline') { offer.status = mode ? 'closed' : 'open'; break; }
      const partners = mode === 'duet' ? [offer.requesterId] : [];
      const limit = assignmentLimit(state, actorId, partners, settings, nowMs);
      if (!nonempty(cmd.requestId) || state.requests.some(request => request.id === cmd.requestId)) reject('DUPLICATE', 'Request already exists.');
      else if (!versionAllowed(offer.versionId)) reject('NOT_AVAILABLE', 'This song is unavailable.');
      else if (superseded(offer.versionId)) reject('NOT_AVAILABLE', SUPERSEDED_RECORDING);
      else if (limit) reject('LIMIT', limit);
      else {
        audienceQueue = { id: cmd.requestId, singerId: actorId, versionId: offer.versionId, status: 'pending', round: null, order: null };
        assignPartners(audienceQueue, partners);
        state.requests.push(audienceQueue);
        if (settings.autoApprove) acceptRequest(state, audienceQueue);
        offer.status = 'claimed';
        offer.claim = { requestId: audienceQueue.id, singerId: actorId };
      }
      break;
    }
    case 'accept': {
      const request = state.requests.find(r => r.id === cmd.requestId);
      if (!request || request.status !== 'pending') reject('INVALID_STATE', 'Request is not pending');
      else if (!versionAllowed(request.versionId)) reject('NOT_AVAILABLE', 'Version is not available');
      else {
        acceptRequest(state, request);
      }
      break;
    }
    case 'rejectRequest': {
      const request = state.requests.find(r => r.id === cmd.requestId);
      if (!request || request.status !== 'pending') reject('INVALID_STATE', 'Only a pending request can be rejected');
      else request.status = 'rejected';
      break;
    }
    case 'withdrawRequest': {
      const request = state.requests.find(r => r.id === cmd.requestId && (r.singerId === envelope.actor.id ||
        state.songInvitations?.some(offer => offer.mode === 'duet' && offer.status === 'claimed' && offer.claim?.requestId === r.id &&
          offer.requesterId === envelope.actor.id && invitationMatchesRequest(offer, r))));
      if (!request) reject('FORBIDDEN', 'Request is not available');
      else if (!['pending', 'accepted', 'staged'].includes(request.status)) reject('INVALID_STATE', 'Only a pending or queued request can be withdrawn');
      else { request.status = 'withdrawn'; if (state.stagedRequestId === request.id) state.stagedRequestId = null; if (state.promotedRequestId === request.id) state.promotedRequestId = null; }
      break;
    }
    case 'removeRequest': {
      const request = state.requests.find(r => r.id === cmd.requestId);
      if (!request || !['pending', 'accepted', 'staged'].includes(request.status)) reject('INVALID_STATE', 'Only a pending or queued request can be removed');
      else {
        if (state.stagedRequestId === request.id) state.stagedRequestId = null;
        if (state.promotedRequestId === request.id) state.promotedRequestId = null;
        request.status = 'removed';
      }
      break;
    }
    case 'promoteRequest': {
      const request = state.requests.find(r => r.id === cmd.requestId);
      if (!request || request.status !== 'accepted') reject('INVALID_STATE', 'Only an accepted waiting request can be promoted');
      else if (!versionAllowed(request.versionId)) reject('NOT_AVAILABLE', 'Version is not available');
      else {
        const staged = state.requests.find(r => r.id === state.stagedRequestId && r.status === 'staged');
        if (staged && staged.id !== request.id) { staged.status = 'accepted'; state.stagedRequestId = null; }
        delete request.playbackDeferredAt;
        state.promotedRequestId = request.id;
      }
      break;
    }
    case 'moveRequest': {
      const request = state.requests.find(r => r.id === cmd.requestId);
      const target = cmd.beforeRequestId === null ? null : state.requests.find(r => r.id === cmd.beforeRequestId);
      if (!request || !['accepted', 'staged'].includes(request.status) || (cmd.beforeRequestId !== null && (!target || !['accepted', 'staged'].includes(target.status))))
        reject('INVALID_STATE', 'Only queued requests may be reordered');
      else if (cmd.beforeRequestId === request.id) reject('INVALID', 'Choose a different position');
      else {
        const order = orderedFuture(state, settings.rotationMode, nowMs).filter(r => r.id !== request.id).map(r => r.id);
        const position = target ? order.indexOf(target.id) : order.length;
        order.splice(position, 0, request.id);
        // The prepared next turn is a queue position, not a playing song. Release
        // it only when the host has explicitly selected a different first item.
        const staged = state.requests.find(r => r.id === state.stagedRequestId && r.status === 'staged');
        if (staged && order[0] !== staged.id) { staged.status = 'accepted'; state.stagedRequestId = null; }
        // Keep an interrupted/active turn's place for Stop, without changing playback.
        const active = state.playback?.requestId;
        state.manualQueueOrder = [...(active ? [active] : []), ...order];
        delete request.playbackDeferredAt;
        state.promotedRequestId = null;
      }
      break;
    }
    case 'resetQueueOrder': {
      const staged = state.requests.find(r => r.id === state.stagedRequestId && r.status === 'staged');
      if (staged) { staged.status = 'accepted'; state.stagedRequestId = null; }
      state.manualQueueOrder = []; state.promotedRequestId = null;
      break;
    }
    case 'editRequest': {
      const request = state.requests.find(r => r.id === cmd.requestId);
      if (!request || !['pending', 'accepted', 'staged'].includes(request.status)) reject('LOCKED', 'Stop the active performance before editing');
      else if (cmd.singerId !== null && !state.singers.some(s => s.id === cmd.singerId && !s.archived)) reject('INVALID', 'Choose a singer in this show or leave it unassigned');
      else if (!versionAllowed(cmd.versionId)) reject('NOT_AVAILABLE', 'Version is not available');
      else if (cmd.versionId !== request.versionId && superseded(cmd.versionId)) reject('NOT_AVAILABLE', SUPERSEDED_RECORDING);
      else {
        const partners = validatePartners(state, cmd, cmd.singerId, partnerIds(request));
        if (!partners) { reject('INVALID', 'Choose different singers currently in this show'); break; }
        const limit = assignmentLimit(state, cmd.singerId, partners, settings, nowMs, request);
        if (limit) { reject('LIMIT', limit); break; }
        const versionId = useLocalRecording(cmd.versionId, partners.length > 0);
        const previousPrimary = request.singerId;
        const previousIds = performerIds(request);
        const changingRecording = request.versionId !== versionId;
        if (changingRecording) {
          delete request.catalogRequestVideoId;
          request.versionId = versionId;
        }
        request.singerId = cmd.singerId;
        assignPartners(request, partners);
        const nextIds = performerIds(request);
        const membershipChanged = previousIds.length !== nextIds.length || nextIds.some(id => !previousIds.includes(id));
        if (changingRecording || membershipChanged || previousPrimary !== cmd.singerId) {
          delete request.adjustments;
          delete request.playbackDeferredAt;
        }
        if (membershipChanged && request.status !== 'pending') {
          const previous = request.status;
          acceptRequest(state, request);
          request.status = previous;
          if (previous === 'staged' && !requestSingersAvailable(state, request, nowMs)) {
            request.status = 'accepted';
            state.stagedRequestId = null;
          }
        }
      }
      break;
    }
    case 'stage': {
      if (state.stagedRequestId) { reject('LOCKED', 'A song is already next in the queue'); break; }
      const next = orderedFuture(state, settings.rotationMode, nowMs).find(r => r.status === 'accepted' && requestSingersAvailable(state, r, nowMs) && versionAllowed(r.versionId) && (cmd.requestId === undefined || r.id === cmd.requestId));
      if (!next) reject('NOT_AVAILABLE', 'No eligible accepted request');
      else {
        next.status = 'staged'; state.stagedRequestId = next.id;
      }
      break;
    }
    case 'release': {
      const staged = state.requests.find(r => r.id === state.stagedRequestId && r.status === 'staged');
      if (!staged) reject('INVALID_STATE', 'No queued next song');
      else { staged.status = 'accepted'; state.stagedRequestId = null; }
      break;
    }
    case 'deferPlayback': {
      const active = cmd.generationId !== undefined;
      const playback = state.playback;
      const request = state.requests.find(r => r.id === cmd.requestId && (active
        ? playback && playback.generationId === cmd.generationId && playback.status === 'playing' && playback.requestId === r.id && r.status === 'playing'
        : !playback && state.stagedRequestId === r.id && r.status === 'staged'));
      if (!request || !versionAllowed(request.versionId) || !requestSingersAvailable(state, request, nowMs)) {
        reject('INVALID_STATE', 'The failed turn is no longer selected for playback');
      } else {
        if (active) {
          state.playback = null;
          if (request.round === state.currentRound) state.finalTurnBegun = false;
        } else state.stagedRequestId = null;
        request.status = 'accepted';
        request.playbackDeferredAt = state.revision + 1;
        if (state.promotedRequestId === request.id) state.promotedRequestId = null;
      }
      break;
    }
    case 'start': case 'playNow': {
      let staged = state.requests.find(r => r.id === state.stagedRequestId && r.status === 'staged');
      if (cmd.type === 'playNow') {
        if (!versionAllowed(cmd.versionId)) { reject('NOT_AVAILABLE', 'Version is not available'); break; }
        if (superseded(cmd.versionId)) { reject('NOT_AVAILABLE', SUPERSEDED_RECORDING); break; }
        if (!nonempty(cmd.requestId) || state.requests.some(request => request.id === cmd.requestId)) {
          reject('INVALID', 'Playback request must be new'); break;
        }
        // The desk's override returns an interrupted performance to its turn.
        // Keep singer assignments, queue order, and points tied to existing IDs.
        const interrupted = state.requests.find(request => request.id === state.playback?.requestId);
        if (interrupted) {
          interrupted.status = 'accepted';
          if (interrupted.round === state.currentRound) state.finalTurnBegun = false;
        }
        if (staged) staged.status = 'accepted';
        staged = state.requests.find(request => request.status === 'accepted' && request.id !== interrupted?.id &&
          request.singerId === null && request.versionId === cmd.versionId);
        if (!staged) {
          staged = { id: cmd.requestId, singerId: null, versionId: cmd.versionId, status: 'staged', round: state.currentRound, order: state.nextOrder++ };
          state.requests.push(staged);
        }
        state.playback = null;
        state.nextStartAtMs = 0;
        state.nextGapMs = 0;
      }
      if (state.playback) reject('INVALID_STATE', 'A track is already active');
      else if (!staged) reject('INVALID_STATE', 'No queued next song');
      else if (remainingPauseSeconds(state, nowMs)) reject('PAUSE_INTERVAL', `Wait ${remainingPauseSeconds(state, nowMs)} seconds before starting the next song.`);
      else if (!requestSingersAvailable(state, staged, nowMs)) reject('UNAVAILABLE', 'A singer is unavailable; wait until they return or change the queue');
      else if (!versionAllowed(staged.versionId)) reject('NOT_AVAILABLE', 'Version is not available');
      else if (!nonempty(cmd.generationId) || state.usedGenerationIds.includes(cmd.generationId)) reject('INVALID', 'Playback generation must be new');
      else {
        // Preparing a later song does not consume or advance the active round.
        // An explicit promotion (or FIFO mode) can start a later round before
        // earlier eligible turns. A singer on an open-ended hold retains their
        // original slot without keeping a round open indefinitely.
        const heldSingers = new Set(state.singers.filter(singer => singer.unavailableUntilMs === SINGER_ON_HOLD).map(singer => singer.id));
        const waitingForRound = (r: SongRequest) => r.status === 'accepted' && r.playbackDeferredAt === undefined &&
          performerIds(r).every(id => !heldSingers.has(id));
        const earlierWaiting = state.requests.some(r => waitingForRound(r) && r.round !== null &&
          r.round < staged.round! && versionAllowed(r.versionId));
        if (cmd.type === 'start' && staged.round! > state.currentRound && !earlierWaiting) { state.currentRound = staged.round!; state.finalTurnBegun = false; }
        delete staged.playbackDeferredAt;
        staged.status = 'playing'; state.stagedRequestId = null;
        state.playback = { requestId: staged.id, generationId: cmd.generationId, status: 'playing' };
        state.usedGenerationIds.push(cmd.generationId);
        if (cmd.type === 'start' && staged.round === state.currentRound && !state.requests.some(r => waitingForRound(r) && r.round === state.currentRound && versionAllowed(r.versionId))) state.finalTurnBegun = true;
      }
      break;
    }
    case 'pause':
      if (!state.playback || state.playback.status !== 'playing') reject('INVALID_STATE', 'No playing track');
      else state.playback.status = 'paused';
      break;
    case 'applause':
      if (settings.applauseEnabled === false) reject('DISABLED', 'Applause is turned off');
      else if (envelope.actor.role === 'singer' && !state.singers.some(s => s.id === envelope.actor.id && !s.archived)) reject('FORBIDDEN', 'Singer is unavailable');
      break;
    case 'photo':
      if (!state.singers.some(s => s.id === envelope.actor.id && !s.archived)) reject('FORBIDDEN', 'Singer is unavailable');
      else if (typeof cmd.photoHash !== 'string' || !/^[a-f0-9]{64}$/.test(cmd.photoHash)) reject('INVALID', 'Invalid photo identity');
      break;
    case 'resume':
      if (!state.playback || state.playback.status !== 'paused') reject('INVALID_STATE', 'No paused track');
      else if (!versionAllowed(state.requests.find(request => request.id === state.playback!.requestId)?.versionId ?? '')) reject('NOT_AVAILABLE', 'Version is not available');
      else state.playback.status = 'playing';
      break;
    case 'stop': {
      const active = state.requests.find(r => r.id === state.playback?.requestId && r.status === 'playing');
      if (!active) reject('INVALID_STATE', 'No active track');
      else {
        // A stopped performance has not consumed its turn. If it closed the
        // current round on start, reopen that round for singers arriving now.
        if (active.round === state.currentRound) state.finalTurnBegun = false;
        active.status = 'accepted'; state.playback = null;
      }
      break;
    }
    case 'complete': case 'skip': {
      const active = state.requests.find(r => r.id === state.playback?.requestId && r.status === 'playing');
      if (!active || state.playback?.generationId !== cmd.generationId) reject('STALE_GENERATION', 'Playback generation is no longer active');
      else if (cmd.type === 'skip' && cmd.confirmed !== true) reject('CONFIRMATION_REQUIRED', 'Skip must be confirmed');
      else {
        active.status = cmd.type === 'complete' ? 'completed' : 'skipped';
        if (state.promotedRequestId === active.id) state.promotedRequestId = null;
        state.playback = null;
        state.nextStartAtMs = nowMs + (settings.pauseIntervalSeconds ?? 0) * 1000;
        state.nextGapMs = (settings.pauseIntervalSeconds ?? 0) * 1000;
      }
      break;
    }
    case 'setPolicy': {
      const p = cmd.policy;
      if (!p || typeof p.ageRestricted !== 'boolean' || !(p.includeVersionIds === null || (Array.isArray(p.includeVersionIds) && p.includeVersionIds.every(nonempty))) || !Array.isArray(p.excludeVersionIds) || !p.excludeVersionIds.every(nonempty)) { reject('INVALID', 'Invalid policy'); break; }
      state.policy = { ageRestricted: p.ageRestricted, includeVersionIds: p.includeVersionIds === null ? null : [...p.includeVersionIds], excludeVersionIds: [...p.excludeVersionIds] };
      const promoted = state.requests.find(r => r.id === state.promotedRequestId);
      if (promoted && !versionAllowed(promoted.versionId)) state.promotedRequestId = null;
      // A staged request remains locked even when it becomes ineligible. Start
      // checks the current policy; only the host may release or replace it.
      break;
    }
    default: reject('INVALID', 'Unknown command');
  }
  if (!error.value) {
    for (const offer of allSongOffers(state)) {
      if (offer.status === 'offered' && state.singers.some(singer =>
        (singer.id === offer.targetId || 'mode' in offer && singer.id === offer.requesterId) && singer.archived)) {
        offer.status = 'closed';
      }
      if (offer.status !== 'claimed' || !offer.claim) continue;
      const request = state.requests.find(item => item.id === offer.claim?.requestId);
      if (!request || request.singerId !== offer.claim.singerId || request.versionId !== offer.versionId ||
          'mode' in offer && !invitationMatchesRequest(offer, request) ||
          ['skipped', 'removed', 'rejected', 'withdrawn'].includes(request.status)) offer.status = 'closed';
      else if (cmd.type === 'complete' && request.id === original.playback?.requestId && request.status === 'completed') {
        offer.status = 'fulfilled';
        if (!('mode' in offer)) fulfilledOffer = offer;
      }
    }
    const options = { pointsEnabled: settings.pointsEnabled !== false, applauseEnabled: settings.applauseEnabled !== false };
    const finishesPerformance = cmd.type === 'complete' || cmd.type === 'skip' || cmd.type === 'stop' ||
      cmd.type === 'playNow' || cmd.type === 'deferPlayback' && cmd.generationId !== undefined;
    const relevant = !!audienceQueue || finishesPerformance || ['addSinger', 'request', 'editRequest', 'editVersion', 'start', 'applause', 'photo'].includes(cmd.type);
    if (relevant) {
      try {
        let points = state.points ?? newPointsLedger(state.showId);
        if (points.showId !== state.showId) throw new Error('Points belong to another show.');
        const record = (event: PointsEvent) => { points = applyPointsEvent(points, event, options).ledger; };
        // Freeze registered show participants at the moment playback starts.
        const participants = () => state.singers.filter(singer => !singer.archived).map(singer => singer.id);
        const start = (generationId: string, request: SongRequest | undefined) => {
          const performers = request ? performerIds(request) : [];
          record({ type: 'start', eventId: `start:${generationId}`, generationId, performers, participants: participants() });
        };
        if (cmd.type === 'addSinger') record({ type: 'join', eventId: `join:${envelope.commandId}`, singerId: cmd.singer.id });
        if (cmd.type === 'request' || audienceQueue) {
          const request = audienceQueue ?? state.requests.find(item => cmd.type === 'request' && item.id === cmd.requestId)!;
          const version = state.versions.find(item => item.id === request.versionId)!;
          const matching = original.requests.filter(request => {
            const other = original.versions.find(item => item.id === request.versionId);
            return !!other && sameSong(version, other);
          });
          const seen = matching.length > 0 || (history ? history.songSeenBefore(version) : true);
          record({ type: 'rememberQueue', eventId: `queue-facts:${envelope.commandId}`, requestId: request.id, everQueuedOrSung: seen,
            sungBy: [...new Set(matching.filter(request => request.status === 'completed').flatMap(performerIds))] });
          if (request.singerId !== null) record({ type: 'queue', eventId: `queue:${envelope.commandId}`, singerId: request.singerId,
            sungEarlierThisShow: matching.some(request => request.status === 'completed' &&
              performerIds(request).some(id => id !== request.singerId)),
            everQueuedOrSung: seen, isDuet: !!version.isDuet || partnerIds(request).length > 0, requestId: request.id });
          for (const [index, singerId] of partnerIds(request).entries())
            record({ type: 'duetPartner', eventId: `duet:${envelope.commandId}:${index}`, requestId: request.id, singerId });
        }
        if (cmd.type === 'editVersion' && cmd.isDuet === true && !original.versions.find(item => item.id === cmd.id)?.isDuet) {
          let sequence = 0;
          for (const request of state.requests.filter(item => item.versionId === cmd.id && ['pending', 'accepted', 'staged'].includes(item.status))) {
            for (const singerId of performerIds(request)) {
              if (singerId) record({ type: 'duetPartner', eventId: `duet:${envelope.commandId}:${sequence++}`, requestId: request.id, singerId });
            }
          }
        }
        if (cmd.type === 'editRequest') {
          const request = state.requests.find(item => item.id === cmd.requestId)!;
          const previous = original.requests.find(item => item.id === cmd.requestId);
          if (request.singerId && request.singerId !== previous?.singerId)
            record({ type: 'assignQueue', eventId: `queue-assignment:${envelope.commandId}`, requestId: request.id, singerId: request.singerId });
          if ((state.versions.find(item => item.id === request.versionId)?.isDuet || partnerIds(request).length > 0) &&
              (request.versionId !== previous?.versionId || request.singerId !== previous?.singerId || !samePartners(partnerIds(request), previous ? partnerIds(previous) : []))) {
            let sequence = 0;
            for (const singerId of performerIds(request)) {
              if (singerId) record({ type: 'duetPartner', eventId: `duet:${envelope.commandId}:${sequence++}`, requestId: request.id, singerId });
            }
          }
        }
        const oldPlayback = original.playback;
        if (oldPlayback && (finishesPerformance || cmd.type === 'applause') && !points.performances.some(item => item.generationId === oldPlayback.generationId)) {
          const request = original.requests.find(item => item.id === oldPlayback.requestId);
          start(oldPlayback.generationId, request);
        }
        if (cmd.type === 'applause') record({ type: 'applause', eventId: `applause:${envelope.commandId}`,
          actor: envelope.actor.role === 'singer' ? { role: 'singer', singerId: envelope.actor.id } : { role: 'host' },
          generationId: oldPlayback?.status === 'playing' ? oldPlayback.generationId : null });
        if (cmd.type === 'photo') record({ type: 'photo', eventId: `photo:${envelope.commandId}`, singerId: envelope.actor.id });
        if (oldPlayback && finishesPerformance)
          record({ type: 'finish', eventId: `finish:${oldPlayback.generationId}`, generationId: oldPlayback.generationId, completed: cmd.type === 'complete' });
        if (fulfilledOffer?.claim) record({ type: 'fulfilledSongOffer', eventId: 'song-offer:' + fulfilledOffer.id,
          requesterId: fulfilledOffer.requesterId, singerId: fulfilledOffer.claim.singerId });
        if (cmd.type === 'start' || cmd.type === 'playNow')
          start(cmd.generationId, state.requests.find(item => item.id === state.playback?.requestId));
        state.points = points;
      } catch (cause) {
        reject('POINTS', cause instanceof Error ? cause.message : 'Points could not be recorded');
      }
    }
  }
  if (!error.value && state.manualQueueOrder?.length) {
    const live = new Set(state.requests.filter(r => ['accepted', 'staged', 'playing'].includes(r.status)).map(r => r.id));
    state.manualQueueOrder = state.manualQueueOrder.filter(id => live.has(id));
  }
  let outcome: Outcome;
  if (error.value) { state = JSON.parse(JSON.stringify(original)); outcome = fail(error.value.code, error.value.message); }
  else { state.revision++; outcome = { ok: true, revision: state.revision }; }
  state.receipts.push({ id: envelope.commandId, fingerprint, outcome });
  return { state, outcome };
}
