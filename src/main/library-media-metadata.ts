import { execFile } from 'node:child_process';
import type { Stats } from 'node:fs';
import { lstat } from 'node:fs/promises';
import { extname, isAbsolute } from 'node:path';
import { promisify } from 'node:util';
import { libraryBpm, libraryDate, libraryMusicalKey, type LibraryResultMetadata } from '../domain/library-result-fields';
import { metadataFromPath, type MetadataFormat } from '../domain/metadata';
import { findFfmpegTool } from './media-tool-paths';
import type { StoredMedia } from './store';
import { fingerprintMedia } from './media-verification';

const probe = promisify(execFile);
export const MAX_LIBRARY_METADATA_BATCH = 32;
const CACHE_SIZE = 2000;

export function readContainerMetadata(value: unknown): LibraryResultMetadata {
  const format = value && typeof value === 'object' ? (value as { format?: unknown }).format : null;
  if (!format || typeof format !== 'object') return {};
  const { duration, tags } = format as { duration?: unknown; tags?: Record<string, unknown> };
  const normalized = new Map(Object.entries(tags ?? {}).map(([key, v]) => [key.toLowerCase(), v]));
  const seconds = typeof duration === 'string' && /^\d+(?:\.\d+)?$/.test(duration) ? Number(duration) : 0;
  const bpm = libraryBpm(normalized.get('bpm') ?? normalized.get('tbpm') ?? normalized.get('tempo'));
  const musicalKey = libraryMusicalKey(normalized.get('initialkey') ?? normalized.get('tkey') ?? normalized.get('key'));
  const releaseDate = ['release_date', 'releasedate', 'tdrl', 'date'].map(key => libraryDate(normalized.get(key))).find(day => day !== undefined);
  const catalogNumber = normalized.get('catalognumber');
  const djCatalogNumber = typeof catalogNumber === 'string' && catalogNumber.length <= 100 &&
    catalogNumber.trim() && !/[\x00-\x1f\x7f]/.test(catalogNumber) ? catalogNumber.trim() : undefined;
  return {
    ...(seconds > 0 && seconds <= 86400 ? { durationSeconds: seconds } : {}),
    ...(bpm === undefined ? {} : { bpm }),
    ...(musicalKey === undefined ? {} : { musicalKey }),
    ...(djCatalogNumber === undefined ? {} : { djCatalogNumber }),
    ...(releaseDate ? { releaseDate } : {}),
  };
}

/** Only called for user-selected imports. A missing or unreadable tag is optional. */
export async function readImportedVideoReleaseDate(path: string, signal?: AbortSignal): Promise<string | undefined> {
  try {
    const info = await lstat(path);
    if (!info.isFile() || signal?.aborted) return;
    const data = await probeContainerFile(path, '.mp4', signal);
    const current = await lstat(path);
    if (!signal?.aborted && current.isFile() && current.dev === info.dev && current.ino === info.ino &&
        current.size === info.size && current.mtimeMs === info.mtimeMs && current.ctimeMs === info.ctimeMs)
      return readContainerMetadata(data).releaseDate;
  } catch { return; }
}

type CatalogEvidence = { catalogTag: string | null };

function mediaStatKey(item: StoredMedia, file: Stats): string {
  return JSON.stringify([item.path, item.fingerprint, file.dev, file.ino, file.size, file.mtimeMs, file.ctimeMs, file.birthtimeMs]);
}

/** Undefined means an unverified or ambiguous tag. Null means a successful probe found no tag. */
function readCatalogTag(value: unknown): string | null | undefined {
  const format = value && typeof value === 'object' ? (value as { format?: unknown }).format : null;
  if (!format || typeof format !== 'object' || Array.isArray(format)) return;
  const tags = (format as { tags?: unknown }).tags;
  if (tags === undefined) return null;
  if (!tags || typeof tags !== 'object' || Array.isArray(tags)) return;
  const values = Object.entries(tags).filter(([key]) => key.toLowerCase() === 'catalognumber').map(([, tag]) => tag);
  if (!values.length) return null;
  const tag = values[0];
  if (typeof tag === 'string' && tag.trim() && values.every(value => value === tag)) return tag;
}

/** Probe only visible host-library files. Keep paths private and cap parallel probes, including during fast scrolling. */
export class LibraryMediaMetadata {
  private readonly cache = new Map<string, { identity: string; path: string; fingerprint: string; details: LibraryResultMetadata }>();
  private addedDateRevision = 0;
  private batches = 0;
  private readonly catalogEvidence = new Map<string, { identity: string; evidence: CatalogEvidence }>();
  private checkingCatalog = false;

  constructor(private readonly probeFile = probeContainerFile) {}

  /** Publish only already-probed display fields. Guest polling does not start media probes. */
  cachedFor(id: string, lookup: () => StoredMedia | undefined): LibraryResultMetadata | undefined {
    const cached = this.cache.get(id);
    if (!cached) return;
    const current = lookup();
    if (current?.path === cached.path && current.fingerprint === cached.fingerprint) return cached.details;
  }

  /** An observed legacy date belongs to the library ID even when the file is relinked. */
  guestAddedDates() {
    return { revision: this.addedDateRevision, get: (id: string) => this.cache.get(id)?.details.dateAdded };
  }

  catalogTagFor(item: StoredMedia, file: Stats): CatalogEvidence | undefined {
    const cached = this.catalogEvidence.get(item.id);
    if (file.isFile() && file.size > 0 && cached?.identity === mediaStatKey(item, file)) return cached.evidence;
  }

  async verifyCatalogFiles(media: readonly StoredMedia[], signal: AbortSignal): Promise<void> {
    if (!media.length || this.checkingCatalog || signal.aborted) return;
    this.checkingCatalog = true;
    const checks = Promise.all(media.slice(0, 4).map(item => this.verifyCatalogFile(item, signal)))
      .finally(() => { this.checkingCatalog = false; });
    await new Promise<void>(resolve => {
      const finished = () => { signal.removeEventListener('abort', finished); resolve(); };
      signal.addEventListener('abort', finished, { once: true });
      if (signal.aborted) finished();
      void checks.then(finished);
    });
  }

  private async verifyCatalogFile(item: StoredMedia, signal: AbortSignal): Promise<void> {
    if (item.dropbox || !isAbsolute(item.path) || extname(item.path).toLowerCase() !== '.mp4' || !/^[a-f0-9]{64}$/i.test(item.fingerprint)) return;
    try {
      const before = await lstat(item.path);
      if (!before.isFile() || before.size < 1 || this.catalogTagFor(item, before) || signal.aborted) return;
      const [checked, container] = await Promise.allSettled([fingerprintMedia(item.path, signal), this.probeFile(item.path, '.mp4', signal)]);
      if (signal.aborted || checked.status !== 'fulfilled' || checked.value.fingerprint !== item.fingerprint || container.status !== 'fulfilled') return;
      const tag = readCatalogTag(container.value), current = await lstat(item.path);
      if (signal.aborted || tag === undefined ||
          !current.isFile() || mediaStatKey(item, before) !== mediaStatKey(item, current)) return;
      this.catalogEvidence.delete(item.id);
      if (this.catalogEvidence.size >= CACHE_SIZE) this.catalogEvidence.delete(this.catalogEvidence.keys().next().value!);
      this.catalogEvidence.set(item.id, { identity: mediaStatKey(item, current), evidence: { catalogTag: tag } });
    } catch { /* Unreadable files or an unavailable probe keep the remote recording. */ }
  }

  async load(media: readonly StoredMedia[], templates: readonly string[] = [], format: MetadataFormat = 'artist-title', dateOnly = false): Promise<Record<string, LibraryResultMetadata> | null> {
    if (media.length > MAX_LIBRARY_METADATA_BATCH) throw new Error('Too many library metadata requests.');
    // The view retries a busy read only while those rows are still visible.
    if (this.batches >= 2) return null;
    this.batches++;
    try {
      const entries: [string, LibraryResultMetadata][] = [];
      let cursor = 0;
      const readRemaining = async () => {
        while (cursor < media.length) {
          const item = media[cursor++];
          const details = await this.read(item, dateOnly);
          // Derive fallback fields for legacy media without modifying its stored record.
          const parsed = !dateOnly && templates.length ? metadataFromPath(item.sourcePath ?? item.path, templates, format) : null;
          entries.push([item.id, { ...details, ...(parsed?.djCode ? { filenameDjCode: parsed.djCode } : {}),
            ...(parsed?.trackNumber ? { filenameTrackNumber: parsed.trackNumber } : {}) }]);
        }
      };
      await Promise.all([readRemaining(), readRemaining()]);
      return Object.fromEntries(entries);
    } finally { this.batches--; }
  }

  private async read(item: StoredMedia, dateOnly: boolean): Promise<LibraryResultMetadata> {
    if (!isAbsolute(item.path)) return {};
    const file = await lstat(item.path).catch(() => null);
    const datedFile = item.sourcePath ? await lstat(item.sourcePath).catch(() => null) : file;
    const dateAdded = datedFile?.isFile() && datedFile.birthtimeMs > 0 ? libraryDate(datedFile.birthtime.toISOString()) : undefined;
    let details: LibraryResultMetadata = dateAdded ? { dateAdded } : {};
    if (dateOnly || item.dropbox || !file?.isFile()) return details;
    const identity = JSON.stringify([item.path, item.fingerprint, file.size, file.mtimeMs, file.birthtimeMs]);
    const cached = this.cache.get(item.id);
    if (cached?.identity === identity) return cached.details;
    const extension = extname(item.path).toLowerCase();
    if (extension === '.mp4' || extension === '.mp3') {
      try {
        const container = await this.probeFile(item.path, extension);
        if (container === undefined) return details;
        details = { ...details, ...readContainerMetadata(container) };
      } catch { /* Unsupported media or missing FFprobe can still show its filesystem date. */ }
    }
    this.cache.delete(item.id);
    if (this.cache.size >= CACHE_SIZE) {
      const oldest = this.cache.keys().next().value!;
      if (this.cache.get(oldest)?.details.dateAdded) this.addedDateRevision++;
      this.cache.delete(oldest);
    }
    this.cache.set(item.id, { identity, path: item.path, fingerprint: item.fingerprint, details });
    if (cached?.details.dateAdded !== details.dateAdded) this.addedDateRevision++;
    return details;
  }
}

async function probeContainerFile(path: string, extension: '.mp4' | '.mp3', signal?: AbortSignal): Promise<unknown> {
  // Force a known demuxer and allow only local files. MOV external references stay disabled.
  const ffprobe = await findFfmpegTool('ffprobe');
  if (!ffprobe || signal?.aborted) return;
  const { stdout } = await probe(ffprobe, [
    '-v', 'error', '-protocol_whitelist', 'file,pipe', ...(extension === '.mp4' ? ['-f', 'mov', '-enable_drefs', '0'] : ['-f', 'mp3']), '-i', path,
    '-show_entries', 'format=duration:format_tags=bpm,TBPM,initialkey,TKEY,key,tempo,CATALOGNUMBER,catalognumber,release_date,releasedate,TDRL,date', '-of', 'json=string_validation=fail',
  ], { timeout: 3500, signal, maxBuffer: 16384, windowsHide: true, killSignal: 'SIGKILL' });
  return JSON.parse(stdout);
}
