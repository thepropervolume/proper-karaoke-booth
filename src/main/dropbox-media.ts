import { lstat, open, realpath } from 'node:fs/promises';
import { homedir } from 'node:os';
import { isAbsolute, join, relative, sep } from 'node:path';
import { fingerprintPlaybackMedia } from './media-verification';

export type DropboxSnapshot = { size: number; mtimeMs: number };
export class DropboxMediaChanged extends Error {
  constructor() { super('The Dropbox video changed after indexing. Relink it before playing.'); }
}

export function isDropboxSnapshot(value: unknown): value is DropboxSnapshot {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const snapshot = value as DropboxSnapshot;
  return Number.isSafeInteger(snapshot.size) && snapshot.size > 0 && Number.isSafeInteger(snapshot.mtimeMs);
}

function dropboxInfoPaths(): string[] {
  return process.platform === 'win32'
    ? [process.env.LOCALAPPDATA, process.env.APPDATA].flatMap(directory => directory ? [join(directory, 'Dropbox', 'info.json')] : [])
    : [join(homedir(), '.dropbox', 'info.json')];
}

/** Only read the documented Dropbox desktop location preferences, never account IDs. */
export async function dropboxDirectories(files = dropboxInfoPaths()): Promise<string[]> {
  const directories = new Set<string>();
  for (const path of files) {
    const named = await lstat(path).catch(() => null);
    if (!named?.isFile() || named.size < 1 || named.size > 65_536) continue;
    const handle = await open(path, 'r').catch(() => null);
    if (!handle) continue;
    try {
      const info = await handle.stat();
      if (!info.isFile() || info.dev !== named.dev || info.ino !== named.ino || info.size !== named.size) continue;
      const buffer = Buffer.alloc(65_537);
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
      if (bytesRead !== info.size) continue;
      const data = JSON.parse(buffer.toString('utf8', 0, bytesRead).replace(/^\uFEFF/, '')) as Record<string, { path?: unknown }>;
      for (const kind of ['personal', 'business']) {
        const directory = data?.[kind]?.path;
        if (typeof directory === 'string' && isAbsolute(directory)) {
          const resolved = await realpath(directory).catch(() => null);
          if (resolved && (await lstat(resolved).catch(() => null))?.isDirectory()) directories.add(resolved);
        }
      }
    } catch { /* Stale or malformed desktop preferences leave the root unavailable. */ }
    finally { await handle.close(); }
  }
  return [...directories];
}

export function containsDropboxFolder(roots: readonly string[], candidate: string): boolean {
  return roots.some(root => {
    const part = relative(root, candidate);
    return part !== '..' && !part.startsWith(`..${sep}`) && !isAbsolute(part);
  });
}

/** Reading filesystem metadata does not request video bytes from Dropbox. */
export async function snapshotDropboxMedia(path: string): Promise<DropboxSnapshot> {
  const info = await lstat(path);
  const snapshot = { size: info.size, mtimeMs: Math.trunc(info.mtimeMs) };
  if (!info.isFile() || info.isSymbolicLink() || !isDropboxSnapshot(snapshot))
    throw new Error('Dropbox did not report a readable video and its size.');
  return snapshot;
}

/** First play pins exact bytes if the selected entry still matches its imported file metadata. */
export async function fingerprintDropboxPlayback(path: string, snapshot: DropboxSnapshot, signal: AbortSignal,
  read = fingerprintPlaybackMedia): ReturnType<typeof fingerprintPlaybackMedia> {
  const matches = (info: DropboxSnapshot) => info.size === snapshot.size && Math.trunc(info.mtimeMs) === snapshot.mtimeMs;
  if (!matches(await snapshotDropboxMedia(path))) throw new DropboxMediaChanged();
  signal.throwIfAborted();
  const checked = await read(path, signal);
  if (!matches(checked.identity)) throw new DropboxMediaChanged();
  return checked;
}
