import { randomUUID } from 'node:crypto';
import type { EventLevel } from '../shared/event-logs';
import { setTimeout as delay } from 'node:timers/promises';
import { karaokeBrand } from '../domain/karaoke-brand';
import { selectLatestByArtistTrack, type CacheVideo } from './karaokenerds-cache-plan';
import type { SharedCatalogQuery, SharedCatalogSearchResult, SharedCatalogTrack } from './shared-catalog-client';

type Search = (query: SharedCatalogQuery, signal: AbortSignal) => Promise<SharedCatalogSearchResult>;
type Selection = { brands: string[]; artists: string[] };
type ReadDate = (videoId: string, signal: AbortSignal) => Promise<string | null>;
type Acquisition = 'saved' | 'reused' | 'failed' | 'skipped' | 'blocked';
export type BulkCacheStatus = {
  id: number; phase: 'planning' | 'caching' | 'stopping' | 'finished' | 'stopped' | 'failed';
  selected: number; processed: number; saved: number; reused: number; failed: number; skipped: number; unresolved: number;
  message: string;
  unmatched: number;
  logContext: string;
};

const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_PAGES = 250;
const MAX_DATE_LOOKUPS = 50;
const compare = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
const brandKey = (input: string) => karaokeBrand(input)?.code ?? input;

export async function planDesktopCache(selection: Selection, search: Search, readDate: ReadDate, signal: AbortSignal,
  betweenPages: (signal: AbortSignal) => Promise<unknown> = signal => delay(1100, undefined, { signal })) {
  const brandVideos = new Map<string, SharedCatalogTrack>();
  const artistVideos = new Map<string, SharedCatalogTrack>();
  let pages = 0, revision: string | undefined;
  const selectors = [...new Set(selection.brands.map(brandKey))].map(brandSlug => ({ brandSlug, matches: brandVideos }));
  const filters = [...selectors, ...selection.artists.map(artist => ({ artist, matches: artistVideos }))];
  const unmatchedSelections: { kind: 'brand' | 'artist'; label: string }[] = [];
  for (const { matches, ...filter } of filters) {
    let cursor: string | null = null, found = false;
    do {
      signal.throwIfAborted();
      if (pages >= MAX_PAGES) throw new Error('This batch is too large. Choose fewer brands or artists and try again.');
      if (pages++) await betweenPages(signal);
      const result = await search({ ...filter, query: '', cursor, limit: 100 }, signal);
      signal.throwIfAborted();
      if (result.status !== 'ready' || result.source !== 'remote' || !result.revision)
        throw new Error('The shared Karaoke Nerds catalog is unavailable. Try again when it reconnects.');
      if (revision !== undefined && revision !== result.revision) throw new Error('The Karaoke Nerds catalog changed during planning. Try the batch again.');
      revision = result.revision;
      if (result.nextCursor && (!result.items.length || result.nextCursor === cursor)) throw new Error('The Karaoke Nerds catalog returned an incomplete page. Try again.');
      cursor = result.nextCursor;
      for (const item of result.items) matches.set(item.youtubeId, item);
      found ||= result.items.length > 0;
    } while (cursor);
    if (!found) {
      if ('brandSlug' in filter) unmatchedSelections.push({ kind: 'brand', label: selection.brands.find(brand => brandKey(brand) === filter.brandSlug) ?? filter.brandSlug });
      else unmatchedSelections.push({ kind: 'artist', label: filter.artist });
    }
  }
  const format = (track: SharedCatalogTrack): CacheVideo => ({ id: track.youtubeId, artist: track.artist, title: track.title,
    provider: 'karaokenerds', brandSlug: track.brandSlug, extension: 'mp4', publishedAt: track.publicationDate ?? track.uploadDate });
  const candidates = [...artistVideos.values()].sort((a, b) => compare(a.youtubeId, b.youtubeId)).map(format);
  const first = selectLatestByArtistTrack(candidates);
  const unresolvedIds = new Set(first.unresolved.flatMap(group => group.videoIds));
  const needingDate = candidates.filter(video => !video.publishedAt && unresolvedIds.has(video.id));
  // Only an upload date confirms when this particular video appeared. A song's
  // release date and the catalog row's creation date describe different events.
  for (const video of needingDate.slice(0, MAX_DATE_LOOKUPS)) {
    signal.throwIfAborted();
    try { video.publishedAt = await readDate(video.id, signal); } catch { signal.throwIfAborted(); }
  }
  signal.throwIfAborted();
  const latest = needingDate.length ? selectLatestByArtistTrack(candidates) : first;
  for (const video of latest.selected) {
    const track = artistVideos.get(video.id)!;
    brandVideos.set(video.id, track.publicationDate || track.uploadDate ? track : { ...track, uploadDate: video.publishedAt ?? null });
  }
  return { tracks: [...brandVideos.values()], unresolved: latest.unresolved.length, unresolvedTracks: latest.unresolved, unmatched: unmatchedSelections.length, unmatchedSelections };
}

export class DesktopBulkCache {
  private revision = '';
  private selection: Selection | null = null;
  private active: AbortController | null = null;
  private next = false;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private status: BulkCacheStatus | null = null;
  private sequence = 0;

  constructor(private readonly options: {
    record?(level: EventLevel, message: string, context: string): void;
    openSearch(): Promise<Search>;
    readDate: ReadDate;
    acquire(track: SharedCatalogTrack, signal: AbortSignal): Promise<Acquisition>;
  }) {}

  available(): boolean { return this.selection !== null; }

  snapshot(): BulkCacheStatus | null { return this.status ? { ...this.status } : null; }

  configure(revision: string, selection: Selection | null): void {
    if (this.revision === revision) return;
    this.revision = revision;
    this.selection = selection;
    this.stop();
    if (selection) this.start();
  }

  start(): boolean {
    if (!this.selection || this.active && !this.active.signal.aborted) return false;
    this.next = true;
    this.pump();
    return true;
  }

  stop(): boolean {
    this.next = false;
    clearTimeout(this.timer);
    if (!this.active || this.active.signal.aborted) return false;
    this.update({ phase: 'stopping', message: 'Stopping the batch. The active download may finish.' });
    this.active.abort();
    return true;
  }

  private update(values: Partial<BulkCacheStatus>): void {
    if (this.status) Object.assign(this.status, values);
  }

  private pump(): void {
    if (!this.next || !this.selection || this.active) return;
    this.next = false;
    clearTimeout(this.timer);
    const selection = this.selection, active = this.active = new AbortController();
    this.status = { id: ++this.sequence, phase: 'planning', selected: 0, processed: 0, saved: 0, reused: 0,
      failed: 0, skipped: 0, unresolved: 0, unmatched: 0, logContext: 'cache:' + randomUUID(), message: 'Checking the shared Karaoke Nerds catalog…' };
    this.record('info', 'Checking ' + selection.brands.length + ' brands and ' + selection.artists.length + ' artists.');
    void this.run(selection, active.signal).finally(() => {
      this.active = null;
      if (!active.signal.aborted && this.selection) {
        this.timer = setTimeout(() => this.start(), DAY_MS);
        this.timer.unref();
      }
      this.pump();
    });
  }

  private record(level: EventLevel, message: string): void {
    if (this.status) this.options.record?.(level, message, this.status.logContext);
  }

  private async run(selection: Selection, signal: AbortSignal): Promise<void> {
    try {
      const search = await this.options.openSearch();
      const plan = await planDesktopCache(selection, search, this.options.readDate, signal);
      const status = this.status!;
      for (const { kind, label } of plan.unmatchedSelections) this.record('warning', 'No matches for ' + kind + ' "' + label + '".');
      for (const group of plan.unresolvedTracks)
        this.record('warning', 'Missing dates for "' + group.title + '" by "' + group.artist + '". Could not identify the newest of ' + group.videoIds.length + ' recordings.');
      this.update({ phase: 'caching', selected: plan.tracks.length, unresolved: plan.unresolved, unmatched: plan.unmatched, message: 'Caching Karaoke Nerds videos…' });
      let consecutiveFailures = 0;
      for (const track of plan.tracks) {
        signal.throwIfAborted();
        const result = await this.options.acquire(track, signal).catch(() => 'failed' as const);
        signal.throwIfAborted();
        if (result === 'blocked') throw new Error('Review the temporary download files before resuming the batch.');
        if (result === 'failed' || result === 'skipped')
          this.record(result === 'failed' ? 'error' : 'warning', (result === 'failed' ? 'Could not cache ' : 'Skipped ') +
            '"' + track.title + '" by "' + track.artist + '" (' + track.brandSlug + ').');
        status[result]++;
        status.processed++;
        consecutiveFailures = result === 'failed' ? consecutiveFailures + 1 : 0;
        if (consecutiveFailures >= 5) throw new Error('Five downloads failed in a row. Check the download errors and run the batch again.');
      }
      signal.throwIfAborted();
      this.update({ phase: 'finished', message: plan.unmatched ?
        `Batch finished. ${plan.unmatched} brand or artist ${plan.unmatched === 1 ? 'selection' : 'selections'} had no matches.` : 'Karaoke Nerds cache batch finished.' });
      this.record(plan.unmatched || status.failed || status.skipped || status.unresolved ? 'warning' : 'success',
        'Batch finished. Checked ' + status.processed + ', saved ' + status.saved + ', reused ' + status.reused +
        ', failed ' + status.failed + ', skipped ' + status.skipped + ', undated ' + status.unresolved + ', unmatched selections ' + status.unmatched + '.');
    } catch (error) {
      this.record(signal.aborted ? 'info' : 'error', signal.aborted ? 'Batch stopped.' : 'Batch failed. Check catalog access, temporary files and recent download errors.');
      this.update(signal.aborted ? { phase: 'stopped', message: 'Karaoke Nerds cache batch stopped.' } :
        { phase: 'failed', message: error instanceof Error ? error.message : 'The Karaoke Nerds cache batch could not finish.' });
    }
  }
}
