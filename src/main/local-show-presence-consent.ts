import { randomUUID } from 'node:crypto';
import { closeSync, constants, fstatSync, fsyncSync, lstatSync, mkdirSync, openSync, readSync, renameSync, unlinkSync, writeFileSync, type Stats } from 'node:fs';
import { dirname, isAbsolute } from 'node:path';

const MAX_BYTES = 256;

function ownerRestricted(info: Stats, disallowed: number): boolean {
  return !process.getuid || (info.uid === process.getuid() && (info.mode & disallowed) === 0);
}

function privateDirectory(path: string): boolean {
  const info = lstatSync(path);
  return info.isDirectory() && ownerRestricted(info, 0o022);
}

function samePrivateFile(reference: Stats, candidate: Stats): boolean {
  return candidate.isFile() && ownerRestricted(candidate, 0o077) &&
    candidate.dev === reference.dev && candidate.ino === reference.ino && candidate.size === reference.size &&
    candidate.mtimeMs === reference.mtimeMs && candidate.ctimeMs === reference.ctimeMs;
}

/** Keep this device's choice outside portable settings and session snapshots. */
export class LocalShowPresenceConsent {
  constructor(private readonly path: string) {
    if (!isAbsolute(path)) throw new Error('Invalid local show reporting consent path.');
  }

  get(): boolean {
    return this.readChoice() === true;
  }

  /** An absent record defaults off. An unreadable record must not be overwritten. */
  setupChoice(): boolean | null {
    const value = this.readChoice();
    if (value !== null) return value;
    try { lstatSync(this.path); } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
    }
    return null;
  }

  /** Setup must not replace a preference changed since its page was shown. */
  applySetupChoice(previous: boolean, enabled: boolean): void {
    const current = this.readChoice();
    if (current === null) {
      // Missing is the only unknown state in which setup may create a choice.
      try { lstatSync(this.path); throw new Error('Existing consent is unavailable.'); }
      catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      }
    }
    if ((current ?? false) !== previous) throw new Error('Local show reporting consent has changed.');
    if (previous !== enabled) this.set(enabled);
  }

  private readChoice(): boolean | null {
    try {
      if (!privateDirectory(dirname(this.path))) return null;
      const named = lstatSync(this.path);
      if (!named.isFile() || !ownerRestricted(named, 0o077) || named.size < 1 || named.size > MAX_BYTES) return null;
      const flags = process.platform === 'win32' ? 'r' : constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK;
      const handle = openSync(this.path, flags);
      try {
        const opened = fstatSync(handle);
        if (!samePrivateFile(named, opened)) return null;

        const bytes = Buffer.alloc(opened.size + 1);
        let count = 0;
        while (count < bytes.length) {
          const read = readSync(handle, bytes, count, bytes.length - count, count);
          if (!read) break;
          count += read;
        }
        if (count !== opened.size || !samePrivateFile(opened, lstatSync(this.path))) return null;
        const value: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, count)));
        return !!value && typeof value === 'object' && Object.keys(value).length === 2 &&
          'version' in value && value.version === 1 && 'enabled' in value && typeof value.enabled === 'boolean' ? value.enabled : null;
      } finally { closeSync(handle); }
    } catch { return null; }
  }

  set(enabled: boolean): boolean {
    if (typeof enabled !== 'boolean') throw new Error('Local show reporting consent must be true or false.');

    const directory = dirname(this.path);
    const temporary = this.path + '.' + randomUUID() + '.tmp';
    let staged = false;
    try {
      mkdirSync(directory, { recursive: true, mode: 0o700 });
      if (!privateDirectory(directory)) throw new Error();
      const handle = openSync(temporary, 'wx', 0o600);
      staged = true;
      try {
        writeFileSync(handle, JSON.stringify({ version: 1, enabled }) + '\n');
        fsyncSync(handle);
      } finally { closeSync(handle); }
      renameSync(temporary, this.path);
      staged = false;

      // Windows does not support opening a directory this way. Flush the rename
      // where supported, without reporting an already committed choice as failed.
      if (process.platform !== 'win32') {
        try {
          const directoryHandle = openSync(directory, constants.O_RDONLY | constants.O_DIRECTORY);
          try { fsyncSync(directoryHandle); } finally { closeSync(directoryHandle); }
        } catch { /* Some filesystems cannot sync a directory handle. */ }
      }
      return enabled;
    } catch {
      throw new Error('Could not save local show reporting consent.');
    } finally {
      if (staged) try { unlinkSync(temporary); } catch { /* The failed write left no usable consent record. */ }
    }
  }
}
