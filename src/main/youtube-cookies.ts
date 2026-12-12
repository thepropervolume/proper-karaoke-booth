import { constants, type Stats } from 'node:fs';
import { lstat, mkdtemp, open, realpath, rmdir, unlink, writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { ownerOnlyDiscoveryAccess } from '../control/discovery';
import { DEFAULT_YOUTUBE_COOKIES_FILENAME } from '../domain/media-tools';

const MAX_BYTES = 2 * 1024 * 1024;
const HEADER = '# Netscape HTTP Cookie File';
const sameNode = (a: Stats, b: Stats) => a.dev === b.dev && a.ino === b.ino;
const sameFile = (a: Stats, b: Stats) => b.isFile() && sameNode(a, b) &&
  a.size === b.size && a.mtimeMs === b.mtimeMs && a.ctimeMs === b.ctimeMs;
const validFile = (info: Stats) => info.isFile() && !info.isSymbolicLink() && info.size > 0 && info.size <= MAX_BYTES;
const code = (error: unknown) => (error as NodeJS.ErrnoException)?.code;

export type YouTubeCookieSource = { profileDirectory: string; selectedFile: string };
export type StagedYouTubeCookies = { path: string; cleanup(): Promise<void> };
export class YouTubeCookieError extends Error {}

export async function youtubeCookieDefaultAvailable(profileDirectory: string): Promise<boolean> {
  try { return validFile(await lstat(join(profileDirectory, DEFAULT_YOUTUBE_COOKIES_FILENAME))); }
  catch { return false; }
}

async function readYouTubeCookies({ profileDirectory, selectedFile }: YouTubeCookieSource): Promise<string | undefined> {
  const source = selectedFile || join(profileDirectory, DEFAULT_YOUTUBE_COOKIES_FILENAME);
  try {
    if (!isAbsolute(source)) throw new Error();
    const before = await lstat(source);
    if (!validFile(before)) throw new Error();
    const handle = await open(source, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
    try {
      if (!sameFile(before, await handle.stat())) throw new Error();
      const bytes = Buffer.alloc(before.size + 1);
      let count = 0;
      while (count < bytes.length) {
        const { bytesRead } = await handle.read(bytes, count, bytes.length - count, count);
        if (!bytesRead) break;
        count += bytesRead;
      }
      if (count !== before.size || !sameFile(before, await handle.stat()) || !sameFile(before, await lstat(source))) throw new Error();
      const [header, ...lines] = new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, count)).split(/\r?\n/);
      if (header !== HEADER && header !== '# HTTP Cookie File') throw new Error();
      const rows = lines.filter(line => {
        const fields = line.split('\t');
        if (fields.length !== 7) return false;
        const domain = fields[0].replace(/^#HttpOnly_/, '').replace(/^\./, '').toLowerCase();
        return domain === 'youtube.com' || domain.endsWith('.youtube.com');
      });
      if (!rows.length) throw new Error();
      const newline = process.platform === 'win32' ? '\r\n' : '\n';
      return [HEADER, ...rows, ''].join(newline);
    } finally { await handle.close(); }
  } catch (error) {
    if (!selectedFile && code(error) === 'ENOENT') return;
    throw new YouTubeCookieError('KaraBooth could not read YouTube cookies. In Preferences, choose a readable Netscape cookie file exported from YouTube.');
  }
}

/** yt-dlp can update its cookie jar. Keep that writable copy out of media and review folders. */
export async function stageYouTubeCookies(source?: YouTubeCookieSource): Promise<StagedYouTubeCookies | undefined> {
  if (!source) return;
  const contents = await readYouTubeCookies(source);
  if (contents === undefined) return;
  let staging: StagedYouTubeCookies | undefined;
  try {
    const root = await realpath(source.profileDirectory);
    const directory = await mkdtemp(join(root, '.tpv-youtube-cookies-'));
    const identity = await lstat(directory);
    const path = join(directory, DEFAULT_YOUTUBE_COOKIES_FILENAME);
    const verify = async () => {
      const info = await lstat(directory);
      if (!info.isDirectory() || info.isSymbolicLink() || !sameNode(info, identity) || await realpath(directory) !== directory) throw new Error();
    };
    staging = { path, async cleanup() {
      for (const wait of [0, 80, 180, 350, 750]) {
        if (wait) await delay(wait);
        try {
          await verify();
          await unlink(path).catch(error => { if (code(error) !== 'ENOENT') throw error; });
          await verify();
          await rmdir(directory);
          return;
        } catch (error) {
          if (code(error) === 'ENOENT') return;
          if (!['EBUSY', 'EPERM', 'EACCES', 'ENOTEMPTY'].includes(code(error) ?? '') || wait === 750)
            throw new YouTubeCookieError('KaraBooth could not clear a private temporary YouTube cookie file.');
        }
      }
    } };
    await verify();
    await ownerOnlyDiscoveryAccess.protect(directory, true);
    await verify();
    await writeFile(path, contents, { flag: 'wx', mode: 0o600 });
    await verify();
    return staging;
  } catch {
    await staging?.cleanup().catch(() => {});
    throw new YouTubeCookieError('KaraBooth could not prepare a private temporary YouTube cookie file.');
  }
}
