// Portable TPV Kit v1 reader. Media references are archive names, never filesystem paths.
import { close, constants, fstat, open, type Stats } from 'node:fs';
import { lstat, open as openFile, readdir, realpath, unlink } from 'node:fs/promises';
import { extname, isAbsolute, join, posix } from 'node:path';
import { Transform, Writable, type Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';
import { crc32 } from 'node:zlib';
import * as yauzl from 'yauzl';
import { ImportCancelled } from './import-hash';

const schema = 'com.thepropervolume.karaoke-studio';
const MIB = 1024 * 1024;
const entryLimit = 128, memberLimit = 512 * MIB, contentLimit = 2048 * MIB, manifestLimit = 2 * MIB;
const durationLimit = 3600, fontLimit = 32 * MIB;
const audioExtensions = new Set(['.wav', '.mp3', '.flac', '.m4a', '.aac', '.ogg', '.opus', '.aiff', '.wma']);
const imageExtensions = ['.png', '.jpg', '.jpeg', '.webp'];
const backgroundExtensions = new Set([...imageExtensions, '.gif', '.mp4']);
const animationExtensions = new Set(['.mp4', '.webm']);
const fontExtensions = new Set(['.ttf', '.otf']);
const logoExtensions = new Set([...imageExtensions, '.svg']);
const titleBackgroundExtensions = new Set([...backgroundExtensions, '.webm']);
const openFd = promisify(open), statFd = promisify(fstat), closeFd = promisify(close);

export type TpvKitStemRole = 'instrumental' | 'lead' | 'backing' | 'other';
export type TpvKitStem = { id: string; name: string; role: TpvKitStemRole; voice: string; durationSeconds: number; volume: number };
export type TpvKitCue = { text: string; startSeconds: number; endSeconds: number };
export type TpvKitLyricLine = TpvKitCue & { id: string; words: TpvKitCue[]; singer?: 1 | 2 | 3 | 4; timingText?: string };
type PresentationAsset = 'logo' | 'openingAnimation' | 'closingAnimation' | 'titleBackground' | 'titleFooterFont';
export type TpvKitMetadata = {
  schema: typeof schema; version: 1; title: string; artist: string; durationSeconds: number;
  stems: TpvKitStem[]; lyrics: TpvKitLyricLine[]; hasCdg: boolean; hasBackground: boolean; backgroundLoop: boolean;
  /** Untrusted presentation metadata. Use only the validated extracted paths for media access. */
  manifest: Readonly<Record<string, unknown>>;
};
export type ExtractedTpvKit = Omit<TpvKitMetadata, 'stems'> & {
  stems: (TpvKitStem & { path: string })[]; cdgPath?: string; backgroundPath?: string; fontPath?: string;
  presentationPaths: Partial<Record<PresentationAsset, string>>;
};
type PlannedAsset = { entry: yauzl.Entry; filename: string };
type AssetPlan = { stems: PlannedAsset[]; cdg?: PlannedAsset; background?: PlannedAsset; font?: PlannedAsset;
  presentation: Partial<Record<PresentationAsset, PlannedAsset>> };
type InspectedKit = { metadata: TpvKitMetadata; plan: AssetPlan };

function checkAbort(signal?: AbortSignal): void { if (signal?.aborted) throw new ImportCancelled(); }
function invalid(message: string): never { throw new Error(message); }

function record(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) invalid(`Invalid ${label} in TPV Kit.`);
  return value as Record<string, unknown>;
}
function optionalRecord(value: unknown, label: string): Record<string, unknown> | undefined {
  return value == null ? undefined : record(value, label);
}
function text(value: unknown, label: string, limit: number, nonempty = false): string {
  if (typeof value !== 'string' || value.length > limit || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value) || (nonempty && !value.trim()))
    invalid(`Invalid ${label} in TPV Kit.`);
  return value;
}
function number(value: unknown, label: string, maximum: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > maximum) invalid(`Invalid ${label} in TPV Kit.`);
  return value;
}
function cue(value: unknown, label: string, length: number): TpvKitCue {
  const data = record(value, label);
  const startSeconds = number(data.startSeconds, `${label} start`, durationLimit);
  const endSeconds = number(data.endSeconds, `${label} end`, durationLimit);
  if (endSeconds < startSeconds) invalid(`Invalid ${label} timing in TPV Kit.`);
  return { text: text(data.text, `${label} text`, length), startSeconds, endSeconds };
}
function archiveName(value: unknown): string {
  if (typeof value !== 'string' || value.length > 300 || /[\\:\x00-\x1f\x7f\ufffd]/.test(value)) invalid('The TPV Kit contains an unsafe archive path.');
  const name = value.endsWith('/') ? value.slice(0, -1) : value;
  if (name.split('/').some(part => !part || part === '.' || part === '..')) invalid('The TPV Kit contains an unsafe archive path.');
  return name.normalize('NFC').toLowerCase();
}

function indexEntries(zip: yauzl.ZipFile, signal?: AbortSignal): Promise<Map<string, yauzl.Entry>> {
  if (!Number.isSafeInteger(zip.entryCount) || zip.entryCount < 1 || zip.entryCount > entryLimit)
    invalid('The TPV Kit contains too many archive entries.');
  return new Promise((resolve, reject) => {
    const entries = new Map<string, yauzl.Entry>();
    let total = 0;
    const finish = (error?: unknown) => {
      zip.removeListener('entry', entry); zip.removeListener('end', end); zip.removeListener('error', fail);
      signal?.removeEventListener('abort', abort);
      if (error) reject(error); else resolve(entries);
    };
    const fail = (error: Error) => finish(error);
    const abort = () => finish(new ImportCancelled());
    const end = () => finish(entries.size === zip.entryCount ? undefined : new Error('The TPV Kit is incomplete.'));
    const entry = (item: yauzl.Entry) => {
      try {
        checkAbort(signal);
        const name = archiveName(item.fileName);
        if (entries.size >= entryLimit || entries.has(name)) invalid('The TPV Kit contains duplicate archive paths or too many entries.');
        const kind = (item.externalFileAttributes >>> 16) & 0xf000;
        const directory = item.fileName.endsWith('/');
        if (![0, 0x8000, 0x4000].includes(kind) || (kind === 0x4000 && !directory) || (kind === 0x8000 && directory))
          invalid('The TPV Kit contains a symbolic link or special file.');
        if (item.isEncrypted() || ![0, 8].includes(item.compressionMethod)) invalid('The TPV Kit uses unsupported ZIP compression or encryption.');
        if (!Number.isSafeInteger(item.uncompressedSize) || item.uncompressedSize < 0 || item.uncompressedSize > memberLimit || (directory && item.uncompressedSize !== 0))
          invalid('The TPV Kit contains an oversized or invalid entry.');
        total += item.uncompressedSize;
        if (total > contentLimit) invalid('The TPV Kit exceeds the supported unpacked size.');
        entries.set(name, item); zip.readEntry();
      } catch (error) { finish(error); }
    };
    zip.on('entry', entry); zip.once('end', end); zip.once('error', fail);
    signal?.addEventListener('abort', abort, { once: true });
    if (signal?.aborted) abort(); else zip.readEntry();
  });
}

async function readEntry(zip: yauzl.ZipFile, entry: yauzl.Entry, destination: Writable, signal?: AbortSignal): Promise<void> {
  checkAbort(signal);
  const input = await new Promise<Readable>((resolve, reject) => zip.openReadStream(entry, (error, stream) => error ? reject(error) : resolve(stream)));
  let bytes = 0, checksum = 0;
  const verify = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      bytes += chunk.length;
      if (bytes > entry.uncompressedSize) { callback(new Error('A TPV Kit entry expanded beyond its recorded size.')); return; }
      checksum = crc32(chunk, checksum); callback(null, chunk);
    },
    flush(callback) {
      callback(bytes === entry.uncompressedSize && (checksum >>> 0) === (entry.crc32 >>> 0) ? null : new Error('A TPV Kit entry failed its ZIP integrity check.'));
    },
  });
  await pipeline(input, verify, destination, { signal });
}

async function readManifest(zip: yauzl.ZipFile, entry: yauzl.Entry | undefined, signal?: AbortSignal): Promise<Record<string, unknown>> {
  if (!entry || entry.fileName.endsWith('/') || !entry.uncompressedSize || entry.uncompressedSize > manifestLimit)
    invalid('The TPV Kit does not contain a valid manifest.json.');
  const chunks: Buffer[] = [];
  await readEntry(zip, entry, new Writable({ write(chunk: Buffer, _encoding, callback) { chunks.push(chunk); callback(); } }), signal);
  let data: unknown;
  try { data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks))); }
  catch { invalid('The TPV Kit manifest is not valid UTF-8 JSON.'); }
  return record(data, 'manifest');
}

function inspectManifest(manifest: Record<string, unknown>, entries: Map<string, yauzl.Entry>): InspectedKit {
  if (manifest.schema !== schema || manifest.version !== 1) invalid('This is not a supported TPV Kit v1 project.');
  const durationSeconds = number(manifest.durationSeconds, 'song duration', durationLimit);
  if (!durationSeconds) invalid('The TPV Kit has no playable song duration.');
  if (!Array.isArray(manifest.stems) || !manifest.stems.length || manifest.stems.length > 24 || !Array.isArray(manifest.lyrics) || manifest.lyrics.length > 10_000)
    invalid('The TPV Kit must contain 1–24 stems and a bounded lyric list.');
  const used = new Set<string>(), stemIds = new Set<string>(), lyricIds = new Set<string>();
  function add(reference: unknown, folder: string, fixedName: string, extensions: Set<string>, limit = memberLimit): PlannedAsset {
    const name = archiveName(reference), entry = entries.get(name), extension = posix.extname(name);
    if (!name.startsWith(folder + '/') || !extensions.has(extension) || !entry || entry.fileName.endsWith('/') ||
        !entry.uncompressedSize || entry.uncompressedSize > limit || used.has(name)) invalid('The TPV Kit references missing, duplicate, oversized or unsupported media.');
    if (extension === '.svg' && entry.uncompressedSize > 2 * MIB) invalid('The TPV Kit contains an oversized SVG logo.');
    used.add(name);
    return { entry, filename: fixedName + extension };
  }
  const optional = (reference: unknown, folder: string, name: string, allowed: Set<string>, limit?: number) => reference == null ? undefined : add(reference, folder, name, allowed, limit);
  const plan: AssetPlan = { stems: [], presentation: {} };
  const stems = manifest.stems.map((item, index): TpvKitStem => {
    const itemData = record(item, 'stem');
    const id = text(itemData.id, 'stem identifier', 256, true);
    if (stemIds.has(id)) invalid('The TPV Kit contains duplicate stem IDs.');
    stemIds.add(id);
    const role = itemData.role;
    if (role !== 'instrumental' && role !== 'lead' && role !== 'backing' && role !== 'other') invalid('The TPV Kit contains an invalid stem role.');
    plan.stems.push(add(itemData.path, 'stems', `stem-${index + 1}`, audioExtensions));
    return { id, role, name: text(itemData.name, 'stem name', 300, true), voice: text(itemData.voice, 'stem voice', 300),
      durationSeconds: number(itemData.durationSeconds, 'stem duration', durationLimit), volume: number(itemData.volume, 'stem volume', 1) };
  });
  let wordCount = 0;
  const lyrics = manifest.lyrics.map((item): TpvKitLyricLine => {
    const itemData = record(item, 'lyric line'), id = text(itemData.id, 'lyric identifier', 256, true);
    if (lyricIds.has(id)) invalid('The TPV Kit contains duplicate lyric IDs.');
    lyricIds.add(id);
    if (!Array.isArray(itemData.words)) invalid('A TPV Kit lyric line is missing word timings.');
    wordCount += itemData.words.length;
    if (wordCount > 100_000) invalid('The TPV Kit contains too many lyric words.');
    const singer = itemData.singer;
    if (singer !== undefined && singer !== 1 && singer !== 2 && singer !== 3 && singer !== 4) invalid('The TPV Kit contains an invalid singer assignment.');
    return { id, ...cue(itemData, 'lyric line', 8192), words: itemData.words.map(word => cue(word, 'lyric word', 2048)),
      ...(singer === undefined ? {} : { singer }), ...(itemData.timingText === undefined ? {} : { timingText: text(itemData.timingText, 'lyric timing text', 8192) }) };
  });
  plan.cdg = optional(manifest.importedCdg, 'source', 'source', new Set(['.cdg']), 32 * MIB);
  plan.background = optional(manifest.backgroundPath, 'background', 'background', backgroundExtensions);
  const style = optionalRecord(manifest.lyricStyle, 'lyric style');
  plan.font = optional(optionalRecord(style?.customFont, 'lyric font')?.path, 'fonts', 'lyric-font', fontExtensions, fontLimit);
  const presentation = optionalRecord(manifest.videoPresentation, 'video presentation');
  plan.presentation.logo = optional(optionalRecord(presentation?.logo, 'logo')?.path, 'presentation', 'logo', logoExtensions);
  plan.presentation.openingAnimation = optional(optionalRecord(presentation?.openingAnimation, 'opening animation')?.path, 'presentation', 'opening', animationExtensions);
  plan.presentation.closingAnimation = optional(optionalRecord(presentation?.closingAnimation, 'closing animation')?.path, 'presentation', 'closing', animationExtensions);
  const titleCard = optionalRecord(presentation?.titleCard, 'title card');
  plan.presentation.titleBackground = optional(titleCard?.backgroundPath, 'presentation', 'title-background', titleBackgroundExtensions);
  plan.presentation.titleFooterFont = optional(optionalRecord(titleCard?.footerCustomFont, 'title footer font')?.path, 'presentation', 'title-footer-font', fontExtensions, fontLimit);
  const metadata: TpvKitMetadata = { schema, version: 1, title: text(manifest.title, 'song title', 300), artist: text(manifest.artist, 'artist', 300),
    durationSeconds, stems, lyrics, hasCdg: !!plan.cdg, hasBackground: !!plan.background, backgroundLoop: manifest.backgroundLoop !== false, manifest };
  return { metadata, plan };
}

function sameIdentity(a: Stats, b: Stats): boolean { return a.dev === b.dev && a.ino === b.ino; }
function sameSource(a: Stats, b: Stats): boolean {
  return b.isFile() && !b.isSymbolicLink() && sameIdentity(a, b) && a.size === b.size && a.mtimeMs === b.mtimeMs && a.ctimeMs === b.ctimeMs;
}

async function readKit<T>(path: string, signal: AbortSignal | undefined, use: (zip: yauzl.ZipFile, kit: InspectedKit) => Promise<T>): Promise<T> {
  checkAbort(signal);
  if (!isAbsolute(path) || extname(path).toLowerCase() !== '.tpvkit') invalid('Choose a local TPV Kit (.tpvkit) file.');
  const named = await lstat(path);
  if (!named.isFile() || named.isSymbolicLink() || !named.size || named.size > contentLimit + MIB) invalid('The TPV Kit is not a regular file or exceeds the supported size.');
  const fd = await openFd(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  let zip: yauzl.ZipFile | undefined;
  try {
    const before = await statFd(fd);
    if (!sameSource(named, before)) invalid('The TPV Kit changed before import.');
    checkAbort(signal);
    zip = await new Promise<yauzl.ZipFile>((resolve, reject) => yauzl.fromFd(fd,
      { lazyEntries: true, autoClose: false, strictFileNames: true, validateEntrySizes: true }, (error, file) => error ? reject(error) : resolve(file)));
    // A closing reader can report an error after an aborted indexing operation.
    zip.on('error', () => {});
    const entries = await indexEntries(zip, signal);
    const manifest = await readManifest(zip, entries.get('manifest.json'), signal);
    const result = await use(zip, inspectManifest(manifest, entries));
    checkAbort(signal);
    if (!sameSource(before, await statFd(fd)) || !sameSource(before, await lstat(path))) invalid('The TPV Kit changed during import.');
    return result;
  } catch (error) {
    checkAbort(signal); throw error;
  } finally {
    if (zip) {
      const file = zip;
      await new Promise<void>((resolve, reject) => { file.once('close', resolve); file.once('error', reject); file.close(); });
    } else await closeFd(fd);
  }
}

/** Inspect the validated manifest and referenced entries without extracting media. */
export async function inspectTpvKit(path: string, signal?: AbortSignal): Promise<TpvKitMetadata> {
  return readKit(path, signal, async (_zip, kit) => kit.metadata);
}

/** Extract referenced assets only. The caller owns this empty private staging directory. */
export async function extractTpvKit(path: string, directory: string, signal?: AbortSignal): Promise<ExtractedTpvKit> {
  checkAbort(signal);
  if (!isAbsolute(directory)) invalid('The TPV Kit staging directory is invalid.');
  const canonical = await realpath(directory), identity = await lstat(directory);
  const privateDirectory = async () => {
    const named = await lstat(directory), actual = await lstat(canonical);
    if (!named.isDirectory() || named.isSymbolicLink() || !actual.isDirectory() || actual.isSymbolicLink() ||
        !sameIdentity(identity, named) || !sameIdentity(identity, actual) || await realpath(directory) !== canonical ||
        (process.getuid && (actual.uid !== process.getuid() || (actual.mode & 0o077) !== 0))) invalid('The TPV Kit staging directory changed or is not private.');
  };
  await privateDirectory();
  if ((await readdir(canonical)).length) invalid('Choose an empty private staging directory for the TPV Kit.');
  const created: { path: string; identity: Stats }[] = [];
  try {
    return await readKit(path, signal, async (zip, { metadata, plan }) => {
      const extract = async (asset: PlannedAsset): Promise<string> => {
        checkAbort(signal); await privateDirectory();
        const destination = join(canonical, asset.filename);
        const file = await openFile(destination, 'wx', 0o600);
        try {
          created.push({ path: destination, identity: await file.stat() });
          // Keep ownership of the file handle when the verification pipeline is destroyed.
          const output = new Writable({ write(chunk: Buffer, _encoding, callback) {
            const write = async () => {
              let offset = 0;
              while (offset < chunk.length) {
                checkAbort(signal);
                const { bytesWritten } = await file.write(chunk, offset, chunk.length - offset);
                if (!bytesWritten) invalid('Could not write the TPV Kit staging file.');
                offset += bytesWritten;
              }
            };
            void write().then(() => callback(), callback);
          } });
          await readEntry(zip, asset.entry, output, signal);
        } finally { await file.close(); }
        return destination;
      };
      const stems: ExtractedTpvKit['stems'] = [];
      for (const [index, asset] of plan.stems.entries()) stems.push({ ...metadata.stems[index], path: await extract(asset) });
      const cdgPath = plan.cdg && await extract(plan.cdg), backgroundPath = plan.background && await extract(plan.background);
      const fontPath = plan.font && await extract(plan.font);
      const presentationPaths: ExtractedTpvKit['presentationPaths'] = {};
      for (const [kind, asset] of Object.entries(plan.presentation)) if (asset) presentationPaths[kind as PresentationAsset] = await extract(asset);
      await privateDirectory();
      return { ...metadata, stems, cdgPath, backgroundPath, fontPath, presentationPaths };
    });
  } catch (error) {
    // Only remove files this extraction created, and never follow replaced paths.
    try {
      await privateDirectory();
      for (const entry of created) {
        const info = await lstat(entry.path).catch(() => undefined);
        if (info?.isFile() && !info.isSymbolicLink() && sameIdentity(entry.identity, info)) await unlink(entry.path);
      }
    } catch { /* The caller retains ownership of staging and can review unexpected replacements. */ }
    throw error;
  }
}
