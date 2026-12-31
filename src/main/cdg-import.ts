import { randomUUID } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { lstat, mkdir, mkdtemp, rename, rm, open, realpath } from 'node:fs/promises';
import { basename, dirname, extname, join, sep } from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { AUDIO_LIMIT, isDirectCdg, linkCdgSong } from './cdg-song';
import { hashImportFile } from './import-hash';
import { convertLrc, LRC_BYTE_LIMIT, resolveLrcPair } from './lrc-import';
import type { LocalLyricPairFormat } from '../domain/library-recording-format';

export type CdgProgress = { id: string; phase: 'preparing' | 'converting' | 'importing' | 'completed' | 'cancelled' | 'failed'; name: string; seconds: number; message: string; outcome?: 'imported' | 'duplicate' };
const checkAbort = (signal: AbortSignal) => { if (signal.aborted) throw new Error('Import cancelled.'); };

/** Bound copied bytes and refuse source replacement during asynchronous staging. */
async function copyAsset(source: string, destination: string, limit: number, signal: AbortSignal): Promise<void> {
  const named = await lstat(source);
  if (!named.isFile() || named.isSymbolicLink() || !named.size || named.size > limit) throw new Error('Source pair is invalid or exceeds size limits.');
  const file = await open(source, 'r');
  try {
    const start = await file.stat();
    if (start.dev !== named.dev || start.ino !== named.ino || start.size !== named.size || start.mtimeMs !== named.mtimeMs) throw new Error('Source changed before import.');
    let bytes = 0;
    const bounded = new Transform({ transform(chunk: Buffer, _encoding, callback) { bytes += chunk.length; callback(bytes > limit ? new Error('Source exceeds size limits.') : null, chunk); } });
    await pipeline(file.createReadStream({ autoClose: false }), bounded, createWriteStream(destination, { flags: 'wx', mode: 0o600 }), { signal });
    const end = await file.stat(), stillNamed = await lstat(source);
    if (bytes !== start.size || end.size !== start.size || end.mtimeMs !== start.mtimeMs || end.ctimeMs !== start.ctimeMs ||
        stillNamed.isSymbolicLink() || stillNamed.dev !== start.dev || stillNamed.ino !== start.ino || stillNamed.size !== start.size || stillNamed.mtimeMs !== start.mtimeMs) throw new Error('Source changed during import.');
  } finally { await file.close(); }
}

export class CdgImport {
  private progress: CdgProgress | null = null;
  private controller: AbortController | null = null;
  private completion: Promise<void> | null = null;
  constructor(private readonly root: string, private readonly commit: (path: string, fingerprint: string, metadataPath: string,
    selectedPath: string, format: LocalLyricPairFormat, importDirectory?: string, durationSeconds?: number) => 'imported' | 'duplicate') {}
  snapshot(): CdgProgress | null { return this.progress && { ...this.progress }; }
  active(): boolean { return !!this.controller; }
  start(selected: string, backdropPath?: string, importDirectory?: string): CdgProgress {
    if (this.controller) throw new Error('A karaoke pair import is already in progress.');
    this.controller = new AbortController();
    this.progress = { id: randomUUID(), phase: 'preparing', name: basename(selected), seconds: 0, message: '' };
    this.completion = this.run(selected, this.controller, backdropPath, importDirectory);
    return this.snapshot()!;
  }
  cancel(id: string): boolean { if (!this.controller || this.progress?.id !== id) return false; this.controller.abort(); return true; }
  async wait(): Promise<CdgProgress | null> { await this.completion; return this.snapshot(); }
  async shutdown(): Promise<void> { this.controller?.abort(); await this.completion; }
  private async run(selected: string, controller: AbortController, backdropPath?: string, importDirectory?: string): Promise<void> {
    const progress = this.progress!; let directory: string | null = null, retain = false;
    let stages: string[] = [];
    let directoryIdentity: { dev: number; ino: number } | null = null;
    let canonicalRoot = '';
    try {
      if (await isDirectCdg(selected)) {
        // CDG songs play directly from the original files, so nothing is copied or converted.
        const song = await linkCdgSong(selected, controller.signal); checkAbort(controller.signal);
        progress.phase = 'importing';
        const outcome = this.commit(song.path, song.fingerprint, song.metadataPath, song.path, song.format, importDirectory, song.durationSeconds);
        progress.outcome = outcome;
        progress.phase = 'completed'; progress.message = outcome === 'duplicate' ? 'Already in the library.' : 'Imported into Song Library. Keep the original files in place: the song plays from there.';
        return;
      }
      await mkdir(this.root, { recursive: true }); checkAbort(controller.signal);
      canonicalRoot = await realpath(this.root);
      directory = await mkdtemp(join(this.root, 'track-'));
      const created = await lstat(directory); directoryIdentity = { dev: created.dev, ino: created.ino };
      const pair = await resolveLrcPair(selected);
      const audio = join(directory, `audio${extname(pair.audio).toLowerCase()}`), lyrics = join(directory, 'lyrics.lrc');
      stages = [basename(audio), 'lyrics.lrc', 'lyrics.vtt'];
      await copyAsset(pair.audio, audio, AUDIO_LIMIT, controller.signal);
      await copyAsset(pair.lyrics, lyrics, LRC_BYTE_LIMIT, controller.signal);
      checkAbort(controller.signal); progress.phase = 'converting';
      const temporary = join(directory, 'converting.mp4');
      const conversionProgress = (seconds: number) => { progress.seconds = seconds; };
      const format = await convertLrc(audio, lyrics, temporary, controller.signal, conversionProgress, backdropPath);
      checkAbort(controller.signal); progress.phase = 'importing';
      const path = join(directory, 'track.mp4'); await rename(temporary, path);
      const fingerprint = await hashImportFile(path, controller.signal); checkAbort(controller.signal);
      // Once persistence starts the commit outcome may be uncertain. Retain the
      // complete asset if it throws so a durable row never points at deleted bytes.
      retain = true;
      const outcome = this.commit(path, fingerprint, selected, selected, format, importDirectory);
      if (outcome === 'duplicate') retain = false;
      progress.outcome = outcome;
      progress.phase = 'completed'; progress.message = outcome === 'duplicate' ? 'Already in the library.' : 'Imported into Song Library. Sources were left unchanged.';
    } catch (error) {
      progress.phase = controller.signal.aborted ? 'cancelled' : 'failed';
      progress.message = controller.signal.aborted ? 'Import cancelled.' : error instanceof Error ? error.message : 'Karaoke pair import failed.';
    } finally {
      // This directory is created exclusively by this job; archive paths are never used for cleanup.
      if (directory) {
        try {
          const target = await realpath(directory);
          const identity = await lstat(directory);
          if (!directoryIdentity || !target.startsWith(canonicalRoot + sep) || dirname(target) !== canonicalRoot ||
              !identity.isDirectory() || identity.isSymbolicLink() || identity.dev !== directoryIdentity.dev || identity.ino !== directoryIdentity.ino) throw new Error('Unsafe cleanup path.');
          if (!retain) await rm(directory, { recursive: true, force: true });
          else await Promise.all(stages.map(name => rm(join(target, name), { force: true })));
        } catch { progress.message += ' Temporary files could not be removed.'; }
      }
      this.controller = null;
    }
  }
}
