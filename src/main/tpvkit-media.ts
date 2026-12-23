import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { lstat, mkdir, mkdtemp, readdir, realpath, rm } from 'node:fs/promises';
import { basename, dirname, extname, isAbsolute, join } from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';
import { MAX_TPVKIT_STEMS, TPVKIT_DECODED_TOTAL_BYTES, TPVKIT_ENCODED_STEM_BYTES, TPVKIT_ENCODED_TOTAL_BYTES, TPVKIT_SAMPLE_RATE } from '../domain/tpvkit-playback';
import { runFfmpegConversion } from './ffmpeg-conversion';
import { findFfmpegTool } from './media-tool-paths';
import { fingerprintMedia, mediaIdentityMatches, type MediaIdentity } from './media-verification';
import { extractTpvKit, type TpvKitMetadata, type TpvKitStem } from './tpvkit';
import { openVerifiedMediaFile } from './verified-media-file';

type VerifiedAsset = { path: string; identity: MediaIdentity; bytes: number };
type DirectoryIdentity = { dev: number; ino: number };
export type PreparedTpvKitStem = TpvKitStem & VerifiedAsset & {
  index: number; channels: number; sampleRate: number; contentType: 'audio/ogg';
};
export type PreparedTpvKitBackdrop = VerifiedAsset & {
  kind: 'image' | 'video' | 'cdg'; contentType: 'image/png' | 'video/mp4'; loop: boolean;
};
export type PreparedTpvKit = {
  source: { path: string; fingerprint: string; identity: MediaIdentity };
  metadata: TpvKitMetadata;
  stems: PreparedTpvKitStem[];
  backdrop?: PreparedTpvKitBackdrop;
};

const audioFormats = new Map([
  ['.mp3', 'mp3'], ['.wav', 'wav'], ['.flac', 'flac'], ['.m4a', 'mov'], ['.aac', 'aac'],
  ['.ogg', 'ogg'], ['.opus', 'ogg'], ['.aiff', 'aiff'], ['.wma', 'asf'],
]);
const imageFormats = new Map([['.png', 'png_pipe'], ['.jpg', 'jpeg_pipe'], ['.jpeg', 'jpeg_pipe'], ['.webp', 'webp_pipe']]);
const MAX_ARCHIVE_BYTES = 2 * 1024 * 1024 * 1024 + 4 * 1024 * 1024;
const MAX_BACKDROP_BYTES = 64 * 1024 * 1024;
const MAX_CACHE_BYTES = 512 * 1024 * 1024;
const MAX_CACHE_ENTRIES = 4;
const MAX_MEDIA_DURATION = 3600;
const DURATION_TOLERANCE = 1;
const probe = promisify(execFile);
const inputFormat = (format: string, path: string) => [
  '-protocol_whitelist', 'file,pipe', '-f', format, ...(format === 'mov' ? ['-enable_drefs', '0'] : []), '-i', path,
];
const conversionOptions = (decodeMessage: string) => ({
  installMessage: 'FFmpeg was not found. Install FFmpeg with Opus and H.264 support and retry.', decodeMessage,
});
const stemBudgetError = () => new Error('This TPV Kit exceeds the selectable audio stem playback limits. Use a shorter kit or fewer stems, then retry.');

function requireUnchanged(condition: boolean): void {
  if (!condition) throw new Error('The TPV Kit changed or became unavailable. Reimport or relink the original kit.');
}

function samePath(left: string, right: string): boolean {
  return process.platform === 'win32' ? left.toLowerCase() === right.toLowerCase() : left === right;
}

async function checkDirectory(path: string, expected?: DirectoryIdentity): Promise<DirectoryIdentity> {
  const info = await lstat(path), uid = process.getuid?.();
  if (!info.isDirectory() || info.isSymbolicLink() || !samePath(await realpath(path), path) ||
      uid !== undefined && (info.uid !== uid || (info.mode & 0o022) !== 0) ||
      expected && (info.dev !== expected.dev || info.ino !== expected.ino))
    throw new Error('The TPV Kit cache directory changed or is unavailable.');
  return { dev: info.dev, ino: info.ino };
}

/** Hash a private copy from the already verified handle. Extraction can never
 * read substituted bytes even if the host replaces the archive during staging. */
async function copyArchive(source: PreparedTpvKit['source'], output: string, signal: AbortSignal): Promise<void> {
  const handle = await openVerifiedMediaFile(source.path, source.identity);
  try {
    const hash = createHash('sha256');
    let bytes = 0;
    const check = new Transform({ transform(chunk: Buffer, _encoding, done) {
      bytes += chunk.length;
      if (bytes > source.identity.size) { done(new Error('The TPV Kit changed while preparing playback.')); return; }
      hash.update(chunk);
      done(null, chunk);
    } });
    await pipeline(handle.createReadStream({ autoClose: false }), check, createWriteStream(output, { mode: 0o600, flags: 'wx' }), { signal });
    requireUnchanged(bytes === source.identity.size && hash.digest('hex') === source.fingerprint &&
      await mediaIdentityMatches(source.path, source.identity));
  } finally { await handle.close(); }
}

async function probeFile(path: string, format: string, selector: 'a:0' | 'v:0', signal: AbortSignal) {
  const ffprobe = await findFfmpegTool('ffprobe');
  if (!ffprobe) throw new Error('FFprobe was not found. Install FFmpeg with FFprobe and retry.');
  signal.throwIfAborted();
  const { stdout } = await probe(ffprobe, [
    '-v', 'error', '-max_alloc', String(128 * 1024 * 1024), ...inputFormat(format, path), '-select_streams', selector,
    '-show_entries', 'stream=codec_name,codec_type,channels,sample_rate,duration,width,height:format=duration', '-of', 'json',
  ], { signal, killSignal: 'SIGKILL', timeout: 15_000, maxBuffer: 8192, windowsHide: true });
  return JSON.parse(stdout) as {
    streams?: { codec_name?: string; codec_type?: string; channels?: number; sample_rate?: string; duration?: string; width?: number; height?: number }[];
    format?: { duration?: string };
  };
}

type AudioInfo = { codec: string; channels: number; sampleRate: number; durationSeconds: number };
async function probeAudio(path: string, format: string, signal: AbortSignal): Promise<AudioInfo> {
  try {
    const info = await probeFile(path, format, 'a:0', signal);
    const stream = info.streams?.[0];
    const duration = Number(stream?.duration ?? info.format?.duration);
    const sampleRate = Number(stream?.sample_rate);
    if (stream?.codec_type === 'audio' && typeof stream.codec_name === 'string' && (stream.channels === 1 || stream.channels === 2) &&
        Number.isSafeInteger(sampleRate) && sampleRate > 0 && Number.isFinite(duration) && duration > 0 &&
        duration <= MAX_MEDIA_DURATION + DURATION_TOLERANCE)
      return { codec: stream.codec_name, channels: stream.channels, sampleRate, durationSeconds: duration };
  } catch (error) { if (signal.aborted || (error as Error)?.message?.startsWith('FFprobe was not found')) throw error; }
  throw new Error('A TPV Kit audio stem is unreadable, too long or not mono/stereo. Check the source kit.');
}

function decodedBytes(durationSeconds: number, channels: number): number {
  // WebAudio resamples to the shared 48 kHz playback context. Reserve a small
  // duration margin for container/codec padding before allocating any buffers.
  return Math.ceil((durationSeconds + 0.05) * TPVKIT_SAMPLE_RATE) * channels * Float32Array.BYTES_PER_ELEMENT;
}

async function verifiedAsset(path: string, max: number, signal: AbortSignal): Promise<VerifiedAsset> {
  const info = await lstat(path);
  if (!info.isFile() || info.isSymbolicLink() || info.size < 1 || info.size > max) throw new Error('A prepared TPV Kit media file exceeds its playback size limit.');
  const { identity } = await fingerprintMedia(path, signal);
  return { path, bytes: identity.size, identity };
}

async function prepareStems(extracted: Awaited<ReturnType<typeof extractTpvKit>>, output: string, signal: AbortSignal): Promise<PreparedTpvKitStem[]> {
  if (!extracted.stems.length || extracted.stems.length > MAX_TPVKIT_STEMS) throw stemBudgetError();
  const inputs: { stem: typeof extracted.stems[number]; info: AudioInfo; format: string }[] = [];
  let totalDecoded = 0;
  // Preflight every audio file before encoding any stem, including the actual
  // duration and channel count. Manifest durations alone are insufficient.
  for (const stem of extracted.stems) {
    const format = audioFormats.get(extname(stem.path).toLowerCase());
    if (!format) throw new Error('This TPV Kit uses an unsupported stem audio format.');
    const info = await probeAudio(stem.path, format, signal);
    if (info.durationSeconds > extracted.durationSeconds + DURATION_TOLERANCE) throw new Error('A TPV Kit stem extends beyond its song duration. Correct the kit in KaraStudio and export it again.');
    totalDecoded += decodedBytes(info.durationSeconds, info.channels);
    if (totalDecoded > TPVKIT_DECODED_TOTAL_BYTES) throw stemBudgetError();
    inputs.push({ stem, info, format });
  }
  const prepared: PreparedTpvKitStem[] = [];
  let encoded = 0;
  totalDecoded = 0;
  for (const [index, { stem, info, format }] of inputs.entries()) {
    signal.throwIfAborted();
    const path = join(output, `audio-${index}.ogg`);
    const maxBytes = Math.min(TPVKIT_ENCODED_STEM_BYTES, TPVKIT_ENCODED_TOTAL_BYTES - encoded);
    if (!maxBytes) throw stemBudgetError();
    // Remux already suitable Opus audio losslessly into the canonical Ogg
    // container. Other audio is normalized individually, never mixed together.
    const copy = format === 'ogg' && info.codec === 'opus' && info.sampleRate === TPVKIT_SAMPLE_RATE;
    const codec = copy ? ['-c:a', 'copy'] : ['-c:a', 'libopus', '-ar', String(TPVKIT_SAMPLE_RATE), '-ac', String(info.channels), '-b:a', info.channels === 1 ? '96k' : '160k'];
    await runFfmpegConversion([
      '-hide_banner', '-nostdin', '-v', 'error', '-xerror', '-n', '-max_alloc', String(128 * 1024 * 1024),
      ...inputFormat(format, stem.path), '-map', '0:a:0', '-vn', '-sn', '-dn', '-map_metadata', '-1', ...codec,
      '-threads', '2', '-t', String(Math.min(MAX_MEDIA_DURATION + DURATION_TOLERANCE, extracted.durationSeconds + DURATION_TOLERANCE)),
      '-fs', String(maxBytes + 1), '-f', 'ogg',
    ], path, signal, () => {}, conversionOptions('FFmpeg could not prepare an individual TPV Kit stem. Install an FFmpeg build with Opus support or check the kit.'));
    const file = await verifiedAsset(path, maxBytes, signal).catch(error => { signal.throwIfAborted(); if ((error as Error).message.includes('size limit')) throw stemBudgetError(); throw error; });
    const result = await probeAudio(path, 'ogg', signal);
    if (result.codec !== 'opus' || result.channels !== info.channels || result.sampleRate !== TPVKIT_SAMPLE_RATE ||
        Math.abs(result.durationSeconds - info.durationSeconds) > DURATION_TOLERANCE || result.durationSeconds > extracted.durationSeconds + DURATION_TOLERANCE)
      throw new Error('A TPV Kit audio stem could not be prepared completely. Check the source audio and retry.');
    encoded += file.bytes;
    totalDecoded += decodedBytes(result.durationSeconds, result.channels);
    if (encoded > TPVKIT_ENCODED_TOTAL_BYTES || totalDecoded > TPVKIT_DECODED_TOTAL_BYTES) throw stemBudgetError();
    const { id, name, role, voice, volume } = stem;
    prepared.push({ id, name, role, voice, volume, index, ...file, channels: result.channels, sampleRate: result.sampleRate,
      durationSeconds: result.durationSeconds, contentType: 'audio/ogg' });
  }
  return prepared;
}

async function validateVisual(path: string, format: string, signal: AbortSignal): Promise<number | undefined> {
  try {
    const info = await probeFile(path, format, 'v:0', signal), video = info.streams?.[0];
    const width = video?.width ?? 0, height = video?.height ?? 0;
    if (video?.codec_type === 'video' && width > 0 && height > 0 && width <= 8192 && height <= 8192 && width * height <= 32 * 1024 * 1024) {
      const duration = Number(video.duration ?? info.format?.duration);
      return Number.isFinite(duration) && duration > 0 ? duration : undefined;
    }
  } catch (error) { if (signal.aborted || (error as Error)?.message?.startsWith('FFprobe was not found')) throw error; }
  throw new Error('The TPV Kit visual backdrop is unreadable or exceeds supported image dimensions.');
}

async function prepareBackdrop(extracted: Awaited<ReturnType<typeof extractTpvKit>>, output: string, signal: AbortSignal): Promise<PreparedTpvKitBackdrop | undefined> {
  // With timed lyrics, use the native lyric renderer over the kit background.
  // A CD+G-only kit instead uses its own graphics on the same transport clock.
  const cdg = !!extracted.cdgPath && !extracted.lyrics.length;
  const source = cdg ? extracted.cdgPath : extracted.backgroundPath;
  if (!source) return;
  const extension = extname(source).toLowerCase();
  const imageFormat = imageFormats.get(extension);
  const format = cdg ? 'cdg' : imageFormat ?? (extension === '.mp4' ? 'mov' : extension === '.gif' ? 'gif' : null);
  if (!format) throw new Error('This TPV Kit uses an unsupported visual backdrop format.');
  if (cdg) {
    const info = await lstat(source);
    if (!info.size || info.size % 24) throw new Error('The TPV Kit CD+G source contains incomplete packets.');
  }
  const sourceDuration = await validateVisual(source, format, signal);
  const path = join(output, imageFormat ? 'background.png' : 'background.mp4');
  const filter = 'scale=w=1280:h=720:force_original_aspect_ratio=decrease:force_divisible_by=2,setsar=1';
  const common = ['-hide_banner', '-nostdin', '-v', 'error', '-xerror', '-n', '-max_alloc', String(128 * 1024 * 1024), '-filter_threads', '1',
    ...inputFormat(format, source), '-map', '0:v:0', '-an', '-sn', '-dn', '-map_metadata', '-1'];
  const duration = cdg ? extracted.durationSeconds : Math.min(extracted.durationSeconds, sourceDuration ?? extracted.durationSeconds);
  const args = imageFormat
    ? ['-frames:v', '1', '-vf', filter, '-c:v', 'png', '-f', 'image2', '-update', '1']
    : ['-vf', cdg ? `fps=25,scale=600:432:flags=neighbor,format=yuv420p,tpad=stop_mode=clone:stop_duration=${extracted.durationSeconds}` : `fps=25,${filter},format=yuv420p`,
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '24', '-maxrate', '1600k', '-bufsize', '3200k',
      '-movflags', '+faststart', '-t', String(duration), '-f', 'mp4'];
  await runFfmpegConversion([...common, ...args, '-threads', '2', '-fs', String(MAX_BACKDROP_BYTES + 1)], path, signal, () => {},
    conversionOptions('FFmpeg could not prepare the TPV Kit visual backdrop. Check the background or CD+G source and retry.'));
  const file = await verifiedAsset(path, MAX_BACKDROP_BYTES, signal);
  const actual = await validateVisual(path, imageFormat ? 'png_pipe' : 'mov', signal);
  if (!imageFormat && (actual === undefined || Math.abs(actual - duration) > DURATION_TOLERANCE))
    throw new Error('The TPV Kit visual backdrop could not be prepared completely. Use a smaller background and export the kit again.');
  return { ...file, kind: cdg ? 'cdg' : imageFormat ? 'image' : 'video', contentType: imageFormat ? 'image/png' : 'video/mp4',
    loop: !cdg && !imageFormat && extracted.backgroundLoop };
}

type CacheEntry = { value: PreparedTpvKit; directory: string; identity: DirectoryIdentity; bytes: number };

/** A profile-owned bounded cache of verified playback assets. The host pins
 * current and queued prepared recordings before allowing another preparation. */
export class TpvKitMediaCache {
  private readonly entries = new Map<string, CacheEntry>();
  private retained = new Set<PreparedTpvKit>();
  private readonly lifetime = new AbortController();
  private tail: Promise<unknown> = Promise.resolve();
  private cacheRoot?: string;
  private rootIdentity?: DirectoryIdentity;

  constructor(private readonly root: string) {}

  private run<T>(work: () => Promise<T>): Promise<T> {
    const operation = this.tail.then(work);
    this.tail = operation.catch(() => {});
    return operation;
  }

  private async directory(): Promise<string> {
    if (this.cacheRoot) { await checkDirectory(this.cacheRoot, this.rootIdentity); return this.cacheRoot; }
    if (!isAbsolute(this.root)) throw new Error('The TPV Kit cache must use the app profile directory.');
    await mkdir(dirname(this.root), { recursive: true, mode: 0o700 });
    const parent = await realpath(dirname(this.root)), root = join(parent, basename(this.root));
    await mkdir(root, { mode: 0o700 }).catch(error => { if (error.code !== 'EEXIST') throw error; });
    this.rootIdentity = await checkDirectory(root);
    this.cacheRoot = root;
    // The desktop has a profile-specific single-instance lock. Reap only our
    // own generated directories abandoned by a prior interrupted preparation.
    for (const name of await readdir(root)) {
      if (/^kit-[A-Za-z0-9]{6}$/.test(name)) {
        const directory = join(root, name);
        await this.removeDirectory(directory, await checkDirectory(directory));
      }
    }
    return root;
  }

  private async removeDirectory(directory: string, expected: DirectoryIdentity): Promise<void> {
    const root = this.cacheRoot;
    if (!root || !samePath(dirname(directory), root) || !/^kit-[A-Za-z0-9]{6}$/.test(basename(directory)))
      throw new Error('The TPV Kit cache path is invalid.');
    await checkDirectory(root, this.rootIdentity);
    const info = await lstat(directory).catch(error => { if (error.code !== 'ENOENT') throw error; return null; });
    if (!info) return;
    await checkDirectory(directory, expected);
    await rm(directory, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  }

  setRetained(prepared: readonly PreparedTpvKit[]): void { this.retained = new Set(prepared); }

  hasEntries(): boolean { return this.entries.size > 0; }

  /** Release evicted/unrequested queue entries. In-flight preparation must
   * separately be cancelled by its owner before calling this method. */
  prune(retain: readonly PreparedTpvKit[]): Promise<void> {
    this.setRetained(retain);
    return this.run(async () => {
      for (const [key, entry] of this.entries) {
        if (!this.retained.has(entry.value)) { await this.removeDirectory(entry.directory, entry.identity); this.entries.delete(key); }
      }
    });
  }

  prepare(path: string, expectedFingerprint: string, signal: AbortSignal): Promise<PreparedTpvKit> {
    return this.run(() => this.prepareOne(path, expectedFingerprint,
      AbortSignal.any([signal, this.lifetime.signal, AbortSignal.timeout(10 * 60 * 1000)])));
  }

  private async prepareOne(path: string, expectedFingerprint: string, signal: AbortSignal): Promise<PreparedTpvKit> {
    signal.throwIfAborted();
    if (extname(path).toLowerCase() !== '.tpvkit' || !/^[a-f0-9]{64}$/i.test(expectedFingerprint))
      throw new Error('The TPV Kit source link is invalid. Reimport the original kit.');
    const info = await lstat(path);
    if (!info.isFile() || info.isSymbolicLink() || info.size < 1 || info.size > MAX_ARCHIVE_BYTES)
      throw new Error('The TPV Kit file is missing or exceeds the supported archive size.');
    const canonical = await realpath(path);
    const checked = await fingerprintMedia(canonical, signal);
    requireUnchanged(checked.fingerprint === expectedFingerprint.toLowerCase() && samePath(await realpath(path), canonical) &&
      await mediaIdentityMatches(path, checked.identity));
    const source = { path: canonical, fingerprint: checked.fingerprint, identity: checked.identity };
    const key = JSON.stringify([process.platform === 'win32' ? canonical.toLowerCase() : canonical, checked.fingerprint]);
    const root = await this.directory();
    const existing = this.entries.get(key);
    if (existing) {
      await checkDirectory(existing.directory, existing.identity);
      const assets = [...existing.value.stems, ...(existing.value.backdrop ? [existing.value.backdrop] : [])];
      const valid = (await Promise.all(assets.map(asset => mediaIdentityMatches(asset.path, asset.identity)))).every(Boolean);
      if (valid && await mediaIdentityMatches(canonical, existing.value.source.identity)) {
        this.entries.delete(key); this.entries.set(key, existing);
        return existing.value;
      }
      if (this.retained.has(existing.value)) throw new Error('A prepared TPV Kit file changed during playback. Stop playback and prepare the song again.');
      await this.removeDirectory(existing.directory, existing.identity); this.entries.delete(key);
    }
    const directory = await mkdtemp(join(root, 'kit-'));
    const directoryIdentity = await checkDirectory(directory);
    try {
      const staged = join(directory, 'source.tpvkit'), extractedPath = join(directory, 'extracted'), output = join(directory, 'prepared');
      await mkdir(extractedPath, { mode: 0o700 }); await mkdir(output, { mode: 0o700 });
      const extractedIdentity = await checkDirectory(extractedPath), outputIdentity = await checkDirectory(output);
      await copyArchive(source, staged, signal);
      const extracted = await extractTpvKit(staged, extractedPath, signal);
      const stems = await prepareStems(extracted, output, signal);
      const backdrop = await prepareBackdrop(extracted, output, signal);
      // Drop the staged private archive and extracted originals after conversion.
      // Only normalized playback assets remain in the prepared cache.
      await checkDirectory(directory, directoryIdentity); await checkDirectory(extractedPath, extractedIdentity);
      await checkDirectory(output, outputIdentity);
      await rm(staged); await rm(extractedPath, { recursive: true, force: true });
      const final = await fingerprintMedia(canonical, signal);
      requireUnchanged(final.fingerprint === checked.fingerprint && await mediaIdentityMatches(path, checked.identity) &&
        await mediaIdentityMatches(canonical, checked.identity) && samePath(await realpath(path), canonical));
      signal.throwIfAborted();
      const { schema, version, title, artist, durationSeconds, lyrics, hasCdg, hasBackground, backgroundLoop, manifest } = extracted;
      const metadata: TpvKitMetadata = { schema, version, title, artist, durationSeconds, lyrics, hasCdg, hasBackground, backgroundLoop, manifest,
        stems: extracted.stems.map(({ id, name, role, voice, volume, durationSeconds }) => ({ id, name, role, voice, volume, durationSeconds })) };
      const value = { source, metadata, stems, ...(backdrop ? { backdrop } : {}) };
      const bytes = stems.reduce((sum, stem) => sum + stem.bytes, backdrop?.bytes ?? 0);
      // Evict only unpinned entries, oldest first. Never evict an active
      // generation's assets while its renderer might still be reading them.
      const overBudget = () => this.entries.size >= MAX_CACHE_ENTRIES || [...this.entries.values()].reduce((sum, entry) => sum + entry.bytes, bytes) > MAX_CACHE_BYTES;
      for (const [oldKey, entry] of this.entries) {
        if (!overBudget()) break;
        if (!this.retained.has(entry.value)) { await this.removeDirectory(entry.directory, entry.identity); this.entries.delete(oldKey); }
      }
      if (overBudget()) throw new Error('The TPV Kit playback cache is full. Remove a prepared song from the queue and retry.');
      signal.throwIfAborted();
      this.entries.set(key, { value, directory, identity: directoryIdentity, bytes });
      return value;
    } catch (error) {
      await this.removeDirectory(directory, directoryIdentity);
      throw error;
    }
  }

  close(): Promise<void> {
    this.lifetime.abort();
    return this.prune([]);
  }
}
