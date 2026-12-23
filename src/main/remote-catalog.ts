import { randomUUID } from 'node:crypto';
import { visibleVersions, type BlacklistSettings, type ShowState, type Version } from '../domain';
import type { SourceId } from '../domain/settings';
import { isGuestSource } from '../domain/guest-sources';
import { recordingKeyFor, type RecordingKey } from '../domain/song-rating';
import { compileSongBlacklist } from '../domain/song-blacklist';
import { guestSourceForVersion, sourceForVersion } from '../domain/source-visibility';
import type { Song } from '../remote/client';
import { karaFunCatalogNumber } from '../domain/karafun';
import { karaokeBrand, karaokeTrackCode } from '../domain/karaoke-brand';
import { libraryDate, libraryDuration, type LibraryResultMetadata } from '../domain/library-result-fields';
import { capturedMetadataValue } from '../domain/metadata';
import { karaokeNerdsSongMetadata, projectSongMetadata, PROVIDER_RECORDING_METADATA, type GuestSongMetadata } from '../domain/guest-song-metadata';
import type { LocalCatalogResult } from './karaokenerds-local-browser';

export type RemoteCatalogSource = 'karaokenerds' | 'youtube' | 'karafun' | 'partytyme';
export type RemoteCatalogTrack = Pick<Version, 'artist' | 'title' | 'rating' | 'discoveryOrigin'> & {
  source: NonNullable<Version['source']>;
  reverseTitleGuess?: boolean;
  metadata?: GuestSongMetadata;
};
export type RemoteCatalogProviders = {
  sources(): SourceId[];
  generation(source: RemoteCatalogSource): string;
  search(source: RemoteCatalogSource, query: string, signal: AbortSignal): Promise<RemoteCatalogTrack[]>;
  pageKaraokeNerds?(query: string, cursor: string | null, signal: AbortSignal): Promise<{ tracks: RemoteCatalogTrack[]; nextCursor: string | null }>;
  localMetadata?(id: string): LibraryResultMetadata | undefined;
  localAddedDates?(): { revision: number; get(id: string): string | undefined };
};

export function guestKaraokeNerdsPage(result: LocalCatalogResult, cursor: string | null): { tracks: RemoteCatalogTrack[]; nextCursor: string | null } {
  // A fresh search can skip an absent local catalog. Losing a catalog while
  // paging must still fail so callers cannot append to an invalid result set.
  if (cursor === null && (result.status === 'missing' || result.status === 'uninitialized')) {
    return { tracks: [], nextCursor: null };
  }
  if (result.status !== 'ready') throw new Error('Karaoke Nerds search is unavailable.');
  const tracks: RemoteCatalogTrack[] = result.tracks.flatMap(track => track.youtubeId
    ? [{ title: track.title, artist: track.artist, rating: 'unrated', discoveryOrigin: 'karaokenerds',
      metadata: karaokeNerdsSongMetadata(track),
      source: { provider: 'youtube', videoId: track.youtubeId,
        ...(track.brandSlug && /^[A-Za-z0-9][A-Za-z0-9_-]{0,199}$/.test(track.brandSlug) ? { brandSlug: track.brandSlug } : {}) } }]
    : []);
  return { tracks, nextCursor: result.nextCursor ?? null };
}

const SEARCH_SOURCES: RemoteCatalogSource[] = ['karaokenerds', 'karafun', 'partytyme', 'youtube'];
const SEARCH_DEADLINE_MS = 5_000;
const SEARCH_CACHE_MS = 20_000;
const RESULT_LIFETIME_MS = 10 * 60_000;
const MAX_SEARCHES = 4;
const MAX_SEARCH_CACHE = 40;
const MAX_RESULT_RECEIPTS = 4_000;
const MAX_PROVIDER_ROWS = 100;

export type GuestCatalogCandidate = { track: RemoteCatalogTrack; source: RemoteCatalogSource; generation: string };
type Candidate = GuestCatalogCandidate;
type Receipt = { guestId: string; candidate: Candidate; expiresAt: number };

export function guestCatalogDateAdded(version: Version, local?: LibraryResultMetadata): string | undefined {
  return libraryDate(version.localAddedDate) ?? libraryDate(local?.dateAdded) ??
    libraryDate(capturedMetadataValue(version.metadataFields, 'date added'));
}

/** Imported metadata predates the guest wire limits. Keep the saved identity
 * and project only bounded display text so one malformed filename cannot
 * make every guest snapshot or catalog page invalid. */
export function guestCatalogText(value: string, limit: number, fallback = ''): string {
  if (safeText(value) && value.length <= limit && (!fallback || value.trim())) return value;
  return value.replace(/[\x00-\x1f\x7f\ufffd]/gu, ' ').trim().slice(0, limit) || fallback;
}

export function guestCatalogIdentity(version: Pick<Version, 'id' | 'title' | 'artist'>): Pick<Song, 'id' | 'title' | 'artist'> {
  return { id: version.id, title: guestCatalogText(version.title, 500, 'Unknown song'), artist: guestCatalogText(version.artist, 500) };
}

export function guestCatalogSong(version: Version, local?: LibraryResultMetadata): Song {
  const { source, rating } = version;
  const recordingId = recordingKeyFor(source);
  const capture = (name: string) => capturedMetadataValue(version.metadataFields, name);
  const branded = source?.provider === 'karafun' || source?.provider === 'partytyme' ? PROVIDER_RECORDING_METADATA[source.provider] : undefined;
  const brandSlug = source?.provider === 'youtube' ? source.brandSlug : undefined;
  const explicitBrand = capture('brand');
  const knownBrand = karaokeBrand(explicitBrand) ?? karaokeBrand(brandSlug);
  const catalogNumber = source?.provider === 'karafun' ? karaFunCatalogNumber(source) :
    local?.djCatalogNumber ?? capture('catalog number');
  const code = karaokeTrackCode(catalogNumber) ?? karaokeTrackCode(local?.filenameDjCode) ?? karaokeTrackCode(version.djCode);
  const djCode = code?.code ?? branded?.djCode ?? knownBrand?.code;
  const trackNumber = source?.provider === 'karafun' && source.catalog === 'catalog' ? source.songId :
    local?.filenameTrackNumber ?? version.trackNumber ?? code?.trackNumber;
  const metadata = projectSongMetadata({
    djCode, brand: explicitBrand ?? branded?.brand ?? karaokeBrand(djCode)?.name ?? knownBrand?.name ?? brandSlug,
    trackNumber, catalogNumber: catalogNumber ?? (djCode && trackNumber ? djCode + '-' + trackNumber : undefined),
    durationSeconds: version.localDurationSeconds ?? local?.durationSeconds ?? libraryDuration(capture('duration')), bpm: local?.bpm ?? capture('bpm'),
    musicalKey: local?.musicalKey ?? capture('key'), dateAdded: guestCatalogDateAdded(version, local),
    releaseDate: local?.releaseDate ?? capture('release date') ?? version.releaseDate,
    uploadDate: capture('video publication date') ?? capture('video upload date'),
    channelName: capture('channel name'), language: capture('language'), genre: capture('genre'),
    releaseYear: Number(capture('release year')), isDuet: version.isDuet,
    explicit: rating === 'explicit' ? true : rating === 'clean' ? false : undefined,
    requestAdjustmentsUnavailable: version.localFormat === 'tpvkit' ? true : undefined,
  });
  return { ...guestCatalogIdentity(version), ...(source?.provider !== 'singa' ? { source: guestSourceForVersion(version) } : {}), ...(recordingId ? { recordingId } : {}), ...(metadata ? { metadata } : {}) };
}

const safeText = (value: string) => typeof value === 'string' && value.length <= 500 && !/[\x00-\x1f\x7f\ufffd]/u.test(value);
function beforeAbort<T>(pending: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) abort();
    void pending.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
  });
}

/** Guests receive bounded public metadata and a short-lived selection ID scoped
 * to their registration. Only the desktop retains the queueable identity. */
export class RemoteCatalog {
  private readonly receipts = new Map<string, Receipt>();
  private readonly pending = new Map<string, Promise<Candidate[]>>();
  private readonly cache = new Map<string, { expiry: number; candidates: Candidate[] }>();
  private readonly pendingKaraokeNerds = new Map<string, Promise<{ candidates: Candidate[]; nextCursor: string | null }>>();

  constructor(private readonly providers: RemoteCatalogProviders, private readonly now: () => number) {}

  sources(): SourceId[] { return this.providers.sources().filter(isGuestSource); }

  savedSong(version: Version): Song {
    return guestCatalogSong(version, !version.source ? this.providers.localMetadata?.(version.id) : undefined);
  }
  savedDateAdded(version: Version): string | undefined {
    return guestCatalogDateAdded(version) ?? (!version.source ? libraryDate(this.providers.localAddedDates?.().get(version.id)) : undefined);
  }
  addedDateRevision(): number { return this.providers.localAddedDates?.().revision ?? 0; }

  scope(): string {
    const sources = this.sources();
    return JSON.stringify([sources, SEARCH_SOURCES.filter(source => sources.includes(source))
      .map(source => [source, this.providers.generation(source)])]);
  }

  pagesKaraokeNerds(state: ShowState, source?: SourceId): boolean {
    return !!this.providers.pageKaraokeNerds && this.sources().includes('karaokenerds') &&
      (source === undefined || source === 'karaokenerds') && state.policy.includeVersionIds === null && !state.policy.ageRestricted;
  }

  private candidates(tracks: RemoteCatalogTrack[], source: RemoteCatalogSource, generation: string): Candidate[] {
    return tracks.slice(0, MAX_PROVIDER_ROWS).filter(track => safeText(track.title) && track.title.trim() &&
      safeText(track.artist) && sourceForVersion(track) === source && recordingKeyFor(track.source))
      .map(track => ({ track, source, generation }));
  }

  async karaokeNerdsPage(query: string, cursor: string | null, signal: AbortSignal) {
    const page = this.providers.pageKaraokeNerds;
    if (!page) return { candidates: [] as Candidate[], nextCursor: null };
    signal.throwIfAborted();
    const generation = this.providers.generation('karaokenerds');
    const key = JSON.stringify([query, cursor, generation]);
    let pending = this.pendingKaraokeNerds.get(key);
    if (!pending) {
      if (this.pendingKaraokeNerds.size >= MAX_SEARCHES) throw new Error('Karaoke Nerds search is busy. Try again.');
      const deadline = AbortSignal.timeout(SEARCH_DEADLINE_MS);
      pending = beforeAbort(page(query, cursor, deadline), deadline).then(({ tracks, nextCursor }) => {
        deadline.throwIfAborted();
        if (generation !== this.providers.generation('karaokenerds') || nextCursor !== null &&
          (nextCursor === cursor || !/^[A-Za-z0-9_-]{1,512}$/.test(nextCursor))) throw new Error('The Karaoke Nerds catalog changed.');
        return { candidates: this.candidates(tracks, 'karaokenerds', generation), nextCursor };
      }).finally(() => { this.pendingKaraokeNerds.delete(key); });
      this.pendingKaraokeNerds.set(key, pending);
    }
    return beforeAbort(pending, signal);
  }

  async search(query: string, state: ShowState, sourceFilter?: SourceId): Promise<Candidate[]> {
    if (query.trim().length < 2 || state.policy.includeVersionIds !== null) return [];
    const available = new Set(this.sources());
    const sources = SEARCH_SOURCES.filter(source => (sourceFilter === undefined || source === sourceFilter) &&
      available.has(source) && (source !== 'karaokenerds' || !this.providers.pageKaraokeNerds) &&
      (!state.policy.ageRestricted || source === 'karafun')).map(source => ({ source, generation: this.providers.generation(source) }));
    const key = JSON.stringify([query.trim(), sourceFilter, sources, state.policy.ageRestricted]);
    const cached = this.cache.get(key);
    if (cached && cached.expiry > this.now()) return cached.candidates;
    const pending = this.pending.get(key);
    if (pending) return pending;
    if (!sources.length || this.pending.size >= MAX_SEARCHES) return [];
    const abort = new AbortController(), completed = new Map<RemoteCatalogSource, Candidate[]>();
    const collect = () => sources.flatMap(({ source }) => completed.get(source) ?? []);
    const work = Promise.all(sources.map(async ({ source, generation }) => {
      try {
        const tracks = await this.providers.search(source, query.trim(), abort.signal);
        if (!abort.signal.aborted) completed.set(source, this.candidates(tracks, source, generation));
      } catch { /* The other enabled catalogs remain searchable. */ }
    })).then(collect);
    let deadline: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<Candidate[]>(resolve => {
      deadline = setTimeout(() => { abort.abort(); resolve(collect()); }, SEARCH_DEADLINE_MS);
    });
    const operation = Promise.race([work, timeout]).then(candidates => {
      if (candidates.length && completed.size === sources.length) {
        this.cache.delete(key);
        this.cache.set(key, { candidates, expiry: this.now() + SEARCH_CACHE_MS });
        while (this.cache.size > MAX_SEARCH_CACHE) this.cache.delete(this.cache.keys().next().value!);
      }
      return candidates;
    }).finally(() => { clearTimeout(deadline); this.pending.delete(key); });
    this.pending.set(key, operation);
    return operation;
  }

  visible(state: ShowState, candidates: Candidate[], blacklist: BlacklistSettings): Candidate[] {
    if (!candidates.length) return [];
    const enabled = new Set(this.sources());
    const exact = new Map<RecordingKey, Version | null>();
    for (const version of state.versions) {
      const key = recordingKeyFor(version.source);
      if (key) exact.set(key, exact.has(key) ? null : version);
    }
    const visible = new Set(visibleVersions(state, blacklist).map(version => version.id));
    const blocked = compileSongBlacklist({ songBlacklist: blacklist.songBlacklist ?? [], artistBlacklist: blacklist.artistBlacklist ?? [] });
    return candidates.filter(({ track, source, generation }) => {
      if (!enabled.has(source) || this.providers.generation(source) !== generation || blocked.isBlocked(track) ||
          state.policy.ageRestricted && track.rating !== 'clean') return false;
      const key = recordingKeyFor(track.source)!;
      const existing = exact.get(key);
      if (existing === undefined) return state.policy.includeVersionIds === null;
      return !!existing && /^[A-Za-z0-9_-]{8,128}$/.test(existing.id) && guestSourceForVersion(existing) === source && visible.has(existing.id);
    });
  }

  issue(guestId: string, candidate: Candidate): Song {
    const id = randomUUID();
    const { artist, title, source } = candidate.track;
    const recordingId = recordingKeyFor(source)!;
    this.receipts.set(id, { guestId, candidate, expiresAt: this.now() + RESULT_LIFETIME_MS });
    while (this.receipts.size > MAX_RESULT_RECEIPTS) this.receipts.delete(this.receipts.keys().next().value!);
    const metadata = projectSongMetadata(candidate.track.metadata);
    return { id, title, artist, source: candidate.source, recordingId, ...(metadata ? { metadata } : {}) };
  }

  /** Re-read source, subscription and show policy before a selection can queue. */
  resolve(id: string, guestId: string, state: ShowState, blacklist: BlacklistSettings): { version: Version; existing: boolean } | null {
    const receipt = this.receipts.get(id);
    if (!receipt || receipt.guestId !== guestId || receipt.expiresAt <= this.now() ||
      !this.visible(state, [receipt.candidate], blacklist).length) return null;
    const { track } = receipt.candidate;
    const key = recordingKeyFor(track.source);
    const existing = state.versions.find(version => recordingKeyFor(version.source) === key);
    const { title, artist, rating, source, discoveryOrigin } = track;
    const metadata = projectSongMetadata(track.metadata);
    const metadataFields = Object.entries({
      Brand: metadata?.brand, 'Catalog Number': metadata?.catalogNumber, Duration: metadata?.durationSeconds, BPM: metadata?.bpm,
      Key: metadata?.musicalKey, 'Date Added': metadata?.dateAdded, 'Video Upload Date': metadata?.uploadDate,
      'Channel Name': metadata?.channelName, Language: metadata?.language, Genre: metadata?.genre, 'Release Year': metadata?.releaseYear,
    }).flatMap(([name, value]) => value !== undefined ? [{ name, value: String(value) }] : []);
    return existing ? { version: existing, existing: true } : {
      version: { id: randomUUID(), title, artist, rating, source, ...(discoveryOrigin ? { discoveryOrigin } : {}),
        ...(metadataFields.length ? { metadataFields } : {}), ...(metadata?.djCode ? { djCode: metadata.djCode } : {}),
        ...(metadata?.trackNumber ? { trackNumber: metadata.trackNumber } : {}), ...(metadata?.releaseDate ? { releaseDate: metadata.releaseDate } : {}),
        ...(metadata?.isDuet === undefined ? {} : { isDuet: metadata.isDuet }) }, existing: false,
    };
  }
}
