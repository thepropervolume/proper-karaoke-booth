import { randomUUID } from 'node:crypto';
import { lstatSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { lstat, realpath } from 'node:fs/promises';
import { basename, dirname, isAbsolute } from 'node:path';
import type { CacheCleanupNotice } from '../domain/media-cache';

export type DownloadCleanupReview = {
  id: string;
  folder: string;
  parent: string;
  parentDev: number;
  parentIno: number;
  dev: number;
  ino: number;
  reason: 'worker' | 'busy' | 'changed';
};

const messages: Record<DownloadCleanupReview['reason'], string> = {
  worker: 'The downloader exited without confirming that all helpers stopped. KaraBooth kept this download’s temporary folder. Retry this song or view the folder.',
  busy: 'A file lock or active write prevented cleanup. KaraBooth kept this download’s temporary folder. Retry this song or view the folder.',
  changed: 'This download’s temporary folder changed or contained an unexpected file. KaraBooth left it alone. Retry this song or review the folder.',
};

function validReview(value: unknown): value is DownloadCleanupReview {
  if (!value || typeof value !== 'object') return false;
  const review = value as DownloadCleanupReview;
  return typeof review.id === 'string' && /^[a-f0-9-]{36}$/i.test(review.id) &&
    typeof review.folder === 'string' && typeof review.parent === 'string' && isAbsolute(review.folder) &&
    dirname(review.folder) === review.parent && /^\.tpv-youtube-[A-Za-z0-9]{6}$/.test(basename(review.folder)) &&
    [review.parentDev, review.parentIno, review.dev, review.ino].every(Number.isFinite) &&
    Object.hasOwn(messages, review.reason);
}

export class DownloadCleanupReviews {
  private last: DownloadCleanupReview | null = null;
  private nextCheck = 0;
  constructor(private readonly path: string) {
    try {
      const info = lstatSync(path);
      if (!info.isFile() || info.isSymbolicLink() || info.size > 16384) return;
      const value: unknown = JSON.parse(readFileSync(path, 'utf8'));
      if (validReview(value)) this.last = value;
    } catch { /* Missing or stale metadata cannot stop downloads. */ }
  }

  snapshot(): CacheCleanupNotice | null {
    if (this.last && Date.now() >= this.nextCheck) {
      this.nextCheck = Date.now() + 3000;
      void this.clearMissing(this.last);
    }
    return this.last && { id: this.last.id, message: messages[this.last.reason] };
  }

  private async clearMissing(review: DownloadCleanupReview): Promise<void> {
    try { await lstat(review.folder); }
    catch (error) {
      // An unavailable drive or substituted parent is not confirmation that
      // the host removed the preserved staging folder.
      if ((error as NodeJS.ErrnoException).code === 'ENOENT' &&
          await directoryIsCurrent(review.parent, review.parentDev, review.parentIno) && this.last?.id === review.id) {
        this.last = null;
        try { unlinkSync(this.path); } catch { /* A later launch can recheck. */ }
      }
    }
  }

  record(review: DownloadCleanupReview): void {
    this.last = review;
    this.nextCheck = 0;
    const temporary = `${this.path}.${randomUUID()}.tmp`;
    try {
      writeFileSync(temporary, JSON.stringify(review), { flag: 'wx', mode: 0o600 });
      renameSync(temporary, this.path);
    } catch {
      try { unlinkSync(temporary); } catch { /* Keep the in-memory notice. */ }
    }
  }

  async view(id: unknown, openFolder: (path: string) => Promise<string>): Promise<void> {
    const review = this.last;
    if (!review || review.id !== id) throw new Error('This download notice is no longer current.');
    // A replaced staging folder could point to a totally unrelated location.
    // Its unchanged parent is still the right place to review the leftover.
    if (!await directoryIsCurrent(review.parent, review.parentDev, review.parentIno))
      throw new Error('The download folder moved or is unavailable. Open the saved cache folder in Preferences.');
    const target = await directoryIsCurrent(review.folder, review.dev, review.ino) ? review.folder : review.parent;
    if (await openFolder(target)) throw new Error('The file manager could not open the download folder.');
  }
}

async function directoryIsCurrent(path: string, dev: number, ino: number): Promise<boolean> {
  try {
    const info = await lstat(path);
    return info.isDirectory() && !info.isSymbolicLink() && info.dev === dev && info.ino === ino && await realpath(path) === path;
  } catch { return false; }
}
