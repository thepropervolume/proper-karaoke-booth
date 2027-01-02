import { randomUUID } from 'node:crypto';
import { lstat, opendir, realpath } from 'node:fs/promises';
import { basename, dirname, extname, isAbsolute, join, relative } from 'node:path';
import type { ImportProgress, ImportResult, ImportResultsPage, ImportSelection } from '../domain/import-job';
import { hashImportFile, ImportCancelled, ImportFileError } from './import-hash';
import { mediaIdentityMatches, type MediaIdentity } from './media-verification';

export const DIRECT_IMPORT_EXTENSIONS = ['mp4', 'tpvkit'];
const direct = new Set(DIRECT_IMPORT_EXTENSIONS.map(extension => '.' + extension));
type Candidate = { path: string; name: string; kind: 'file' | 'directory'; error?: true; convert?: true; importDirectory?: string };
type ImportCommitResult = { outcome: 'imported' | 'duplicate'; needsReview?: boolean };
/** A checked song that waits to be saved together with others. */
export type PreparedImport<T> = { prepared: T };
/** Saves every song in one transaction and returns one result per song, in order. A thrown error means none were saved. */
export type ImportSave<T> = (songs: T[]) => (ImportCommitResult | Error)[];
/** Optional metadata reading may yield before the atomic commit. */
export type ImportCommit<T = never> = (path: string, fingerprint: string, importDirectory?: string, signal?: AbortSignal, sourceIdentity?: MediaIdentity) => ImportCommitResult | PreparedImport<T> | Promise<ImportCommitResult | PreparedImport<T>>;
type Conversion<T> = { selectedExtensions: readonly string[]; convert(path: string, signal: AbortSignal, importDirectory?: string): Promise<ImportCommitResult | PreparedImport<T>> };
export class KaraokeImportFileError extends Error {}
type Hash = typeof hashImportFile;
// Every save rewrites the whole show state, so one save per song makes a large
// library slow and wears the disk. A crash loses at most this much work.
const SAVE_SONGS = 100, SAVE_DELAY_MS = 5000;
const changedRetryDelays = [100, 250] as const;
function waitForRetry(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) { reject(new ImportCancelled()); return; }
    const timer = setTimeout(() => { signal.removeEventListener('abort', abort); resolve(); }, ms);
    const abort = () => { clearTimeout(timer); signal.removeEventListener('abort', abort); reject(new ImportCancelled()); };
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) abort();
  });
}
function failureMessage(error: unknown): string {
  if (error instanceof KaraokeImportFileError) return error.message;
  if (!(error instanceof ImportFileError)) return 'The song could not be saved. Check available space and try again.';
  switch (error.reason) {
    case 'missing': return 'The file is no longer available. Check its location or cloud sync.';
    case 'permission': return 'The file could not be read. Check file permissions and cloud sync.';
    case 'unavailable': return 'The file is unavailable. Check the drive or cloud connection and try again.';
    case 'empty': return 'The file is empty and cannot be imported.';
    case 'not-file': return 'The source is not a regular file.';
    case 'changed': return 'The file changed while being imported. Wait for sync to finish and retry.';
    default: return 'The file could not be read. Check its drive, permissions, and cloud availability.';
  }
}

/** One import at a time. The injected commit remains the sole show authority. */
// Hashing and progress yield between work items. Checked songs are saved in small
// groups and reported only once saved. Cancellation saves the songs already checked.
export class ImportJob<T = never> {
  private controller: AbortController | null = null;
  private progress: ImportProgress | null = null;
  private results: ImportResult[] = [];
  private completion: Promise<ImportProgress> | null = null;
  private waiting: { name: string; song: T }[] = [];
  private saveTimer: NodeJS.Timeout | undefined;
  constructor(private readonly commit: ImportCommit<T>, private readonly publish: (progress: ImportProgress) => void = () => {},
    private readonly hash: Hash = hashImportFile, private readonly conversion?: Conversion<T>, private readonly save?: ImportSave<T>) {}

  snapshot(): ImportProgress | null {
    if (!this.progress) return null;
    return { ...this.progress, current: this.progress.current && { ...this.progress.current } };
  }
  private changed(): void { const value = this.snapshot(); if (value) try { this.publish(value); } catch { /* UI notifications must not affect persistence. */ } }
  /** Paths must come from the main-process native picker, never from renderer input. */
  start(kind: ImportSelection, paths: string[], skip?: (path: string) => boolean): ImportProgress {
    if (this.controller) throw new Error('An import is already in progress.');
    if ((kind !== 'files' && kind !== 'folder') ||
        !Array.isArray(paths) || !paths.length || !paths.every(path => typeof path === 'string' && isAbsolute(path))) throw new Error('Invalid import selection.');
    const signal = new AbortController();
    this.controller = signal; this.results = [];
    this.progress = { jobId: randomUUID(), phase: 'scanning', discovered: 0, processed: 0, imported: 0, duplicates: 0, failed: 0, cancelled: 0, needsReview: 0, directoriesScanned: 0, skippedUnsupported: 0, current: null };
    this.changed();
    this.completion = this.run(kind, [...paths], signal, skip);
    return this.snapshot()!;
  }
  cancel(jobId: string): boolean {
    if (!this.controller || !this.progress || this.progress.jobId !== jobId) return false;
    if (!this.controller.signal.aborted) { this.progress.phase = 'cancelling'; this.controller.abort(); this.changed(); }
    return true;
  }
  page(jobId: string, offset = 0, limit = 50): ImportResultsPage {
    if (!this.progress || this.progress.jobId !== jobId || !Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(limit) || limit < 1 || limit > 100) throw new Error('Invalid import results request.');
    const items = this.results.slice(offset, offset + limit).map(item => ({ ...item }));
    return { items, offset, nextOffset: offset + items.length < this.results.length ? offset + items.length : null, total: this.results.length };
  }
  /** The app can await this during shutdown; renderer IPC need not block on it. */
  async wait(): Promise<ImportProgress | null> { return this.completion ? this.completion : this.snapshot(); }
  private add(result: ImportResult): void {
    const current = this.progress!;
    this.results.push(result); current.processed++;
    if (result.outcome === 'imported') current.imported++;
    else if (result.outcome === 'duplicate') current.duplicates++;
    else if (result.outcome === 'failed') current.failed++;
    else current.cancelled++;
    if (result.needsReview) current.needsReview++;
  }
  /** Save the checked songs now. Shutdown calls this before the show closes to new work. */
  flush(): void {
    clearTimeout(this.saveTimer); this.saveTimer = undefined;
    const songs = this.waiting; this.waiting = [];
    if (!songs.length) return;
    let results: (ImportCommitResult | Error)[];
    try { results = this.save!(songs.map(item => item.song)); }
    catch (error) { results = songs.map(() => error instanceof Error ? error : new Error('The songs could not be saved.')); }
    songs.forEach(({ name }, index) => {
      const result = results[index];
      if (!result || result instanceof Error) this.add({ name, kind: 'file', outcome: 'failed', needsReview: false, message: failureMessage(result) });
      else this.addCommitted(name, result);
    });
    this.changed();
  }
  private addCommitted(name: string, result: ImportCommitResult): void {
    this.add({ name, kind: 'file', outcome: result.outcome, needsReview: result.outcome === 'imported' && !!result.needsReview });
  }
  private queue(name: string, song: T): void {
    if (!this.save) throw new Error('This import cannot save songs together.');
    this.waiting.push({ name, song });
    if (this.waiting.length >= SAVE_SONGS) this.flush();
    // The timer also saves while a long conversion or cloud download is running.
    else this.saveTimer ??= setTimeout(() => this.flush(), SAVE_DELAY_MS);
  }
  private async importVideo(candidate: Candidate, signal: AbortSignal): Promise<ImportCommitResult | PreparedImport<T>> {
    const state = this.progress!;
    let fingerprint: string;
    let sourceIdentity: MediaIdentity | undefined;
    const kit = extname(candidate.path).toLowerCase() === '.tpvkit';
    let retries = 0;
    while (true) {
      try {
        // The kit's manifest is read after hashing. Pin its observed identity
        // across both operations without hashing large stems a second time.
        const before = kit ? await lstat(candidate.path).catch(() => undefined) : undefined;
        fingerprint = await this.hash(candidate.path, signal, (bytesRead, bytesTotal) => {
          if (!signal.aborted && state.current) { state.current = { ...state.current, bytesRead, bytesTotal }; this.changed(); }
        });
        if (kit && (!before?.isFile() || before.isSymbolicLink() || !await mediaIdentityMatches(candidate.path, before))) throw new ImportFileError('changed');
        sourceIdentity = before;
        break;
      } catch (error) {
        if (signal.aborted || !(error instanceof ImportFileError) || error.reason !== 'changed' || retries >= changedRetryDelays.length) throw error;
        const delay = changedRetryDelays[retries++];
        state.current = { name: candidate.name, bytesRead: 0, bytesTotal: 0, retry: retries }; this.changed();
        await waitForRetry(delay, signal);
      }
    }
    if (signal.aborted) throw new ImportCancelled();
    return this.commit(candidate.path, fingerprint, candidate.importDirectory, signal, sourceIdentity);
  }
  private async run(kind: ImportSelection, paths: string[], controller: AbortController, skip?: (path: string) => boolean): Promise<ImportProgress> {
    const state = this.progress!;
    let lastScanUpdate = 0;
    const onScan = (event: 'directory' | 'unsupported', name: string) => {
      if (event === 'directory') { state.directoriesScanned = (state.directoriesScanned ?? 0) + 1; state.current = { name, bytesRead: 0, bytesTotal: 0 }; }
      else state.skippedUnsupported = (state.skippedUnsupported ?? 0) + 1;
      const now = Date.now();
      if (now - lastScanUpdate >= 200) { lastScanUpdate = now; this.changed(); }
    };
    try {
      for await (const candidate of candidates(kind, paths, controller.signal, onScan, this.conversion?.selectedExtensions, skip)) {
        if (controller.signal.aborted) throw new ImportCancelled();
        state.discovered++;
        if (candidate.error) {
          this.add({ name: candidate.name, kind: candidate.kind, outcome: 'failed', needsReview: false, message: candidate.kind === 'directory' ? 'The directory could not be read.' : this.conversion ? 'Choose a supported video or karaoke lyric file.' : 'Choose an MP4 video file.' });
          this.changed(); continue;
        }
        state.phase = 'hashing';
        state.current = { name: candidate.name, bytesRead: 0, bytesTotal: 0, ...(candidate.convert && !['.zip', '.cdg'].includes(extname(candidate.path).toLowerCase()) ? { converting: true } : {}) }; this.changed();
        try {
          // Once an atomic commit begins, finish recording its actual result even if cancellation arrives.
          const committed = candidate.convert && this.conversion ? await this.conversion.convert(candidate.path, controller.signal, candidate.importDirectory)
            : await this.importVideo(candidate, controller.signal);
          if ('prepared' in committed) this.queue(candidate.name, committed.prepared);
          else this.addCommitted(candidate.name, committed);
        } catch (error) {
          if (controller.signal.aborted || error instanceof ImportCancelled) {
            this.add({ name: candidate.name, kind: 'file', outcome: 'cancelled', needsReview: false, message: 'Import was cancelled before this file was committed.' });
            throw new ImportCancelled();
          }
          this.add({ name: candidate.name, kind: 'file', outcome: 'failed', needsReview: false, message: failureMessage(error) });
        }
        state.current = null;
        if (controller.signal.aborted) throw new ImportCancelled();
        state.phase = 'scanning'; this.changed();
      }
      this.flush();
      state.phase = controller.signal.aborted ? 'cancelled' : 'completed';
    } catch (error) { this.flush(); state.phase = controller.signal.aborted || error instanceof ImportCancelled ? 'cancelled' : 'failed'; }
    finally { state.current = null; this.controller = null; this.changed(); }
    return { ...state, current: null };
  }
}

async function* candidates(kind: 'files' | 'folder', paths: string[], signal: AbortSignal, onScan: (event: 'directory' | 'unsupported', name: string) => void,
  selectedExtensions: readonly string[] = [], skip?: (path: string) => boolean): AsyncGenerator<Candidate> {
  const paired = new Set(selectedExtensions.map(extension => `.${extension}`));
  const lyrics = new Set(['.cdg', '.lrc']);
  const stemKey = (path: string) => join(process.platform === 'win32' ? dirname(path).toLowerCase() : dirname(path), basename(path, extname(path)).toLowerCase());
  if (kind === 'files') {
    const lyricStems = new Set(paths.filter(path => lyrics.has(extname(path).toLowerCase())).map(stemKey));
    for (const path of new Set(paths)) {
      if (signal.aborted) throw new ImportCancelled();
      const extension = extname(path).toLowerCase();
      if (paired.has(extension) && extension !== '.zip' && !lyrics.has(extension) && lyricStems.has(stemKey(path))) continue;
      yield { path, name: basename(path), kind: 'file', ...(direct.has(extension) ? {} : paired.has(extension) ? { convert: true } : { error: true }) };
    }
    return;
  }
  const stack: { path: string; root: string; importDirectory?: string }[] = paths.map(path => ({ path, root: path })).reverse();
  const visited = new Set<string>();
  while (stack.length) {
    if (signal.aborted) throw new ImportCancelled();
    const directory = stack.pop()!;
    if (visited.has(directory.path)) continue;
    visited.add(directory.path);
    const label = (path: string) => { const part = relative(directory.root, path); return (part ? join(basename(directory.root), part) : basename(directory.root)).slice(0, 1024); };
    let dir;
    let importDirectory: string;
    try {
      const info = await lstat(directory.path);
      if (!info.isDirectory() || info.isSymbolicLink()) throw new Error('Not a regular directory.');
      importDirectory = directory.importDirectory ?? await realpath(directory.root);
      dir = await opendir(directory.path, { bufferSize: 32 });
      onScan('directory', label(directory.path));
    }
    catch { if (signal.aborted) throw new ImportCancelled(); yield { path: directory.path, name: label(directory.path), kind: 'directory', error: true }; continue; }
    try {
      // Audio companions are consumed by the lyric worker, regardless of
      // directory enumeration order. Count only genuinely orphaned audio.
      const lyricNames = new Set<string>();
      const companions: string[] = [];
      while (!signal.aborted) {
        const entry = await dir.read();
        if (!entry) break;
        const path = join(directory.path, entry.name);
        if (skip?.(path)) continue;
        if (entry.isDirectory()) stack.push({ path, root: directory.root, importDirectory });
        else if (entry.isFile()) {
          const extension = extname(entry.name).toLowerCase();
          if (direct.has(extension)) yield { path, name: label(path), kind: 'file', importDirectory };
          else if (!paired.has(extension)) onScan('unsupported', label(path));
          else if (lyrics.has(extension) || extension === '.zip') {
            if (lyrics.has(extension)) lyricNames.add(stemKey(path));
            yield { path, name: label(path), kind: 'file', convert: true, importDirectory };
          } else companions.push(path);
        }
      }
      if (signal.aborted) throw new ImportCancelled();
      for (const path of companions) if (!lyricNames.has(stemKey(path))) onScan('unsupported', label(path));
    } catch (error) {
      if (signal.aborted || error instanceof ImportCancelled) throw new ImportCancelled();
      yield { path: directory.path, name: label(directory.path), kind: 'directory', error: true };
    } finally { await dir.close().catch(() => {}); }
  }
}
