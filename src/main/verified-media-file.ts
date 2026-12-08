import { constants } from 'node:fs';
import { lstat, open, type FileHandle } from 'node:fs/promises';
import type { MediaIdentity } from './media-verification';

const matches = (actual: MediaIdentity, expected: MediaIdentity) => actual.dev === expected.dev && actual.ino === expected.ino &&
  actual.size === expected.size && actual.mtimeMs === expected.mtimeMs && actual.ctimeMs === expected.ctimeMs;

export class VerifiedMediaFileError extends Error {
  constructor() { super('The song file changed or became unavailable after verification.'); this.name = 'VerifiedMediaFileError'; }
}

/** Open a new range on the verified file, never a replacement at its pathname.
 * The caller owns the returned handle and must stream from it or close it. */
export async function openVerifiedMediaFile(path: string, expected: MediaIdentity): Promise<FileHandle> {
  let file: FileHandle | undefined;
  try {
    if (!Number.isSafeInteger(expected.size) || expected.size < 1) throw new VerifiedMediaFileError();
    const named = await lstat(path);
    if (!named.isFile() || named.isSymbolicLink() || !matches(named, expected)) throw new VerifiedMediaFileError();
    file = await open(path, constants.O_RDONLY | (process.platform === 'win32' ? 0 : constants.O_NOFOLLOW));
    const opened = await file.stat(), current = await lstat(path);
    if (!opened.isFile() || !matches(opened, expected) || !current.isFile() || current.isSymbolicLink() || !matches(current, expected))
      throw new VerifiedMediaFileError();
    return file;
  } catch {
    await file?.close().catch(() => {});
    throw new VerifiedMediaFileError();
  }
}

/** Check that a replacement has both MP4 metadata and a complete media box
 * before we save its fingerprint. Read box headers from the verified handle. */
export async function hasMp4MediaBoxes(path: string, identity: MediaIdentity): Promise<boolean> {
  const file = await openVerifiedMediaFile(path, identity);
  try {
    const header = Buffer.alloc(16);
    let offset = 0, metadata = false, media = false;
    for (let count = 0; count < 256 && offset + 8 <= identity.size; count++) {
      const { bytesRead } = await file.read(header, 0, 16, offset);
      if (bytesRead < 8) return false;
      let size = header.readUInt32BE(0);
      const minimum = size === 1 ? 16 : 8;
      if (size === 1 && bytesRead < minimum) return false;
      if (size === 1) size = Number(header.readBigUInt64BE(8));
      else if (size === 0) size = identity.size - offset;
      if (!Number.isSafeInteger(size) || size < minimum || size > identity.size - offset) return false;
      const kind = header.toString('ascii', 4, 8);
      metadata ||= kind === 'moov' && size > minimum;
      media ||= kind === 'mdat' && size > minimum;
      if (metadata && media) return true;
      offset += size;
    }
    return false;
  } finally { await file.close(); }
}
