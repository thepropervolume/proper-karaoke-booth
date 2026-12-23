import { lstat } from 'node:fs/promises';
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

/** Read metadata without hydrating a legacy Dropbox filesystem recording. */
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
