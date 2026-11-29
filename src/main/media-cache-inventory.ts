import { lstatSync, realpathSync } from 'node:fs';
import { lstat, open, opendir, realpath } from 'node:fs/promises';
import { extname, join, relative, sep } from 'node:path';
import type { Stats } from 'node:fs';
import type { CacheUsage } from '../domain/media-cache';
import { fingerprintMedia } from './media-verification';

type CachePaths = { videos: string; karaFun: string; partyTyme: string };
type CacheVideo = { info: Stats; marker: Stats; videoId: string; fingerprint: string };
export type CacheTrashResult = { moved: number; kept: number; failed: number };

const MAX_SCAN_ENTRIES = 100_000;
const samePath = (a: string, b: string) => process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;
const unchanged = (a: Stats, b: Stats) => b.isFile() && !b.isSymbolicLink() && a.dev === b.dev && a.ino === b.ino &&
  a.size === b.size && a.mtimeMs === b.mtimeMs && a.ctimeMs === b.ctimeMs;
const safeDirectory = async (path: string) => {
  const info = await lstat(path);
  return info.isDirectory() && !info.isSymbolicLink() && samePath(await realpath(path), path);
};

async function readMarker(path: string): Promise<{ identity: Stats; value: Record<string, unknown> } | null> {
  const identity = await lstat(path);
  if (!identity.isFile() || identity.isSymbolicLink() || identity.size < 1 || identity.size > 4096) return null;
  const descriptor = await open(path, 'r');
  try {
    if (!unchanged(identity, await descriptor.stat())) return null;
    const bytes = Buffer.alloc(4097);
    const { bytesRead } = await descriptor.read(bytes, 0, bytes.length, 0);
    if (bytesRead !== identity.size || !unchanged(identity, await lstat(path))) return null;
    const value: unknown = JSON.parse(bytes.subarray(0, bytesRead).toString('utf8'));
    return value && typeof value === 'object' && !Array.isArray(value) ? { identity, value: value as Record<string, unknown> } : null;
  } finally { await descriptor.close(); }
}

async function ownedVideo(file: string): Promise<CacheVideo | null> {
  try {
    const info = await lstat(file);
    if (!info.isFile() || info.isSymbolicLink() || info.size < 12) return null;
    const marker = await readMarker(`${file}.tpv.json`);
    if (!marker) return null;
    const { format, provider, videoId, fingerprint } = marker.value;
    return format === 1 && provider === 'youtube' && typeof videoId === 'string' && /^[A-Za-z0-9_-]{11}$/.test(videoId) &&
      typeof fingerprint === 'string' && /^[a-f0-9]{64}$/.test(fingerprint)
      ? { info, marker: marker.identity, videoId, fingerprint } : null;
  } catch { return null; }
}

/** Count completed application entries in the current saved cache locations. */
export async function cacheUsage(paths: CachePaths): Promise<CacheUsage> {
  const result: CacheUsage = { bytes: 0, videos: 0, lyricKits: 0, partial: false };
  let entries = 0;
  const visit = async (path: string, depth: number, file: (path: string, name: string) => Promise<void>) => {
    try {
      if (!await safeDirectory(path)) { result.partial = true; return; }
      const dir = await opendir(path);
      for await (const entry of dir) {
        if (++entries > MAX_SCAN_ENTRIES) { result.partial = true; break; }
        if (entry.name.startsWith('.') || entry.isSymbolicLink()) continue;
        const child = join(path, entry.name);
        if (depth && entry.isDirectory()) await visit(child, depth - 1, file);
        else if (!depth && entry.isFile()) await file(child, entry.name);
        if (entries > MAX_SCAN_ENTRIES) break;
      }
    } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') result.partial = true; }
  };
  const video = async (path: string) => {
    if (extname(path).toLowerCase() !== '.mp4') return;
    const entry = await ownedVideo(path);
    if (entry) { result.videos++; result.bytes += entry.info.size; }
  };
  const provider = (kit: boolean) => async (path: string, name: string) => {
    const segments = path.split(sep);
    if (!/^[a-f0-9]{64}$/.test(segments.at(-2) ?? '')) return;
    if (kit ? !/^(?:catalog|community)-\d{1,12}-(?:current|[a-f0-9]{32})(?:-[a-f0-9-]{36})?\.kit$/.test(name) : !/^[1-9]\d{0,11}\.mp4$/.test(name)) return;
    const info = await lstat(path);
    if (!info.isFile() || info.isSymbolicLink() || !info.size) return;
    if (!kit) {
      const marker = await readMarker(path + '.json').catch(() => null);
      if (!marker || marker.value.bytes !== info.size || typeof marker.value.contentKey !== 'string' ||
          typeof marker.value.fingerprint !== 'string' || !/^[a-f0-9]{64}$/.test(marker.value.fingerprint)) return;
    }
    if (kit) result.lyricKits++; else result.videos++;
    result.bytes += info.size;
  };
  await visit(join(paths.videos, 'karaokenerds', 'Brands'), 2, video);
  await visit(join(paths.videos, 'youtube'), 1, video);
  await visit(paths.karaFun, 1, provider(true));
  await visit(paths.partyTyme, 1, provider(false));
  return result;
}

/** The host supplies committed app records and rechecks live references before trashing. */
export async function trashKaraokeNerdsCache(root: string, candidates: readonly { path: string; videoId: string; fingerprint: string }[],
  available: (path: string) => boolean, trash: (path: string, marker: boolean) => Promise<void>): Promise<CacheTrashResult> {
  const result: CacheTrashResult = { moved: 0, kept: 0, failed: 0 };
  const resolved = await realpath(root).catch(() => null);
  if (!resolved) return result;
  const seen = new Set<string>();
  for (const candidate of candidates) {
    const key = process.platform === 'win32' ? candidate.path.toLowerCase() : candidate.path;
    if (seen.has(key)) continue;
    seen.add(key);
    const path = relative(resolved, candidate.path).split(sep);
    if (path[0] === '..' || !path.length || extname(candidate.path).toLowerCase() !== '.mp4' ||
        !(path.length === 3 && path[0] === 'youtube' || path.length === 5 && path[0] === 'karaokenerds' && path[1] === 'Brands')) continue;
    if (!available(candidate.path)) { result.kept++; continue; }
    const entry = await ownedVideo(candidate.path);
    if (!entry || entry.videoId !== candidate.videoId || entry.fingerprint !== candidate.fingerprint ||
        entry.info.nlink !== 1 || entry.marker.nlink !== 1) { result.kept++; continue; }
    try {
      if (!samePath(realpathSync(candidate.path), candidate.path)) { result.kept++; continue; }
      const checked = await fingerprintMedia(candidate.path, AbortSignal.timeout(15_000));
      if (checked.fingerprint !== entry.fingerprint || !samePath(realpathSync(candidate.path), candidate.path) ||
          !unchanged(entry.info, lstatSync(candidate.path)) || !unchanged(entry.marker, lstatSync(candidate.path + '.tpv.json')) ||
          !available(candidate.path)) { result.kept++; continue; }
      // This call establishes the host's exclusion fence before yielding to the OS.
      await trash(candidate.path, false);
      result.moved++;
      const markerPath = candidate.path + '.tpv.json';
      if (samePath(realpathSync(markerPath), markerPath) && unchanged(entry.marker, lstatSync(markerPath))) await trash(markerPath, true);
    } catch { result.failed++; }
  }
  return result;
}
