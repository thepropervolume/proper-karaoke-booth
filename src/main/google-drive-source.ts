import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import type { Stats } from 'node:fs';
import { lstat, opendir, readlink, realpath } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, extname, isAbsolute, join, parse, relative, resolve, sep } from 'node:path';
import { promisify } from 'node:util';

export type GoogleDriveSelection = { directory: string; mount: string };
export type GoogleDriveFile = { id: string; path: string; name: string; size: number; mtimeMs: number; revision: string };
type ShortcutReader = (path: string, info: Stats, signal: AbortSignal) => string | null | Promise<string | null>;

const shortcutDirectory = /^\.?shortcuts?-targets?-by-id$/i;
const visibleDriveRoot = /^(?:my drive|shared drives)$/i;
const maxEntries = 250_000;
const maxShortcutBytes = 65_536;
const noControlCharacters = /^[^\p{Cc}]+$/u;
const run = promisify(execFile);

export function supportsGoogleDriveDesktop(platform: NodeJS.Platform = process.platform): boolean {
  return platform === 'win32' || platform === 'darwin';
}

function pathKey(path: string): string { return process.platform === 'win32' ? path.toLowerCase() : path; }

function within(root: string, path: string): boolean {
  const part = relative(root, path);
  return part !== '..' && !part.startsWith('..' + sep) && !isAbsolute(part);
}

function isDriveShortcutTarget(mount: string, target: string): boolean {
  return within(mount, target) && shortcutDirectory.test(relative(mount, target).split(sep)[0]);
}

async function driveMountMarker(directory: string): Promise<boolean> {
  const folder = await opendir(directory).catch(() => null);
  if (!folder) return false;
  for await (const entry of folder) {
    if (entry.isDirectory() && (visibleDriveRoot.test(entry.name) || shortcutDirectory.test(entry.name))) return true;
  }
  return false;
}

/** Accept a folder picked in the Drive desktop volume. Return a boundary that includes Drive's shared shortcut targets. */
export async function resolveGoogleDriveSelection(directory: string): Promise<GoogleDriveSelection> {
  if (!supportsGoogleDriveDesktop() || !isAbsolute(directory))
    throw new Error('Choose a folder in Google Drive for desktop on Windows or macOS.');

  const chosen = await realpath(directory).catch(() => '');
  if (!chosen || !(await lstat(chosen)).isDirectory()) throw new Error('The selected Google Drive folder is unavailable.');

  const mount = process.platform === 'darwin'
    ? await driveMacMount(chosen)
    : await driveWindowsMount(chosen);
  if (!mount || !within(mount, chosen)) throw new Error('Choose a folder inside the mounted Google Drive in File Explorer or Finder.');
  return { directory: chosen, mount };
}

async function driveWindowsMount(directory: string): Promise<string | null> {
  const volume = parse(directory).root;
  // Drive for desktop on Windows mounts a drive letter or an NTFS folder.
  // The directly exposed Google Drive folders identify its boundary.
  let mount;
  for (let candidate = directory; candidate !== volume; candidate = dirname(candidate)) {
    const name = basename(candidate);
    if (visibleDriveRoot.test(name) || shortcutDirectory.test(name)) mount = dirname(candidate);
  }
  return mount ?? (await driveMountMarker(directory) ? directory : null);
}

async function driveMacMount(directory: string): Promise<string | null> {
  const cloud = await realpath(join(homedir(), 'Library', 'CloudStorage')).catch(() => '');
  const personalMount = cloud && within(cloud, directory) ? relative(cloud, directory).split(sep)[0] : '';
  if (/^GoogleDrive-[^/]+$/i.test(personalMount)) return join(cloud, personalMount);
  const volumes = await realpath('/Volumes').catch(() => '');
  const volume = volumes && within(volumes, directory) ? relative(volumes, directory).split(sep)[0] : '';
  if (/^Google\s?Drive(?:[- ]\d+)?$/i.test(volume) && await driveMountMarker(join(volumes, volume))) return join(volumes, volume);
  return null;
}

const resolveFinderAlias = `
function run(input) {
  ObjC.import("Foundation");
  const source = $.NSURL.fileURLWithPath(input[0]), alias = Ref();
  if (!source.getResourceValueForKeyError(alias, $.NSURLIsAliasFileKey, null) || !alias[0].boolValue) return "";
  const options = $.NSURLBookmarkResolutionWithoutUI | $.NSURLBookmarkResolutionWithoutMounting;
  const target = $.NSURL.URLByResolvingAliasFileAtURLOptionsError(source, options, null);
  return target.isNil() ? "" : JSON.stringify(ObjC.unwrap(target.path));
}`;

/** Read the OS's shortcut metadata without opening or executing its target. */
export async function readGoogleDriveShortcut(path: string, info: Stats, signal: AbortSignal,
  readWindowsLink?: (path: string) => string): Promise<string | null> {
  if (!info.isFile() || info.size <= 0 || info.size > maxShortcutBytes) return null;
  if (process.platform === 'win32' && extname(path).toLowerCase() === '.lnk')
    return readWindowsLink?.(path) ?? null;
  if (process.platform !== 'darwin') return null;
  const { stdout } = await run('/usr/bin/osascript', ['-l', 'JavaScript', '-e', resolveFinderAlias, '--', path],
    { signal, timeout: 1_500, maxBuffer: 8192 });
  return stdout.trim() ? JSON.parse(stdout) as string : null;
}

async function canonicalDirectory(path: string): Promise<boolean> {
  const info = await lstat(path);
  return info.isDirectory() && !info.isSymbolicLink() && pathKey(await realpath(path)) === pathKey(path);
}

/** Recheck before hydration so a mounted video cannot be redirected after indexing. */
export async function googleDriveFileAtPath(mount: string, path: string): Promise<Stats> {
  if (!isAbsolute(mount) || !isAbsolute(path) || !within(mount, path) || pathKey(await realpath(path)) !== pathKey(path))
    throw new Error('This Google Drive file moved or is unavailable. Refresh the selected folder and try again.');
  const info = await lstat(path);
  if (!info.isFile() || info.isSymbolicLink() || !Number.isSafeInteger(info.size) || info.size < 1 || !Number.isFinite(info.mtimeMs))
    throw new Error('This Google Drive video is unavailable.');
  return info;
}

/** Traverse only the selected tree and same-mount Google shortcut targets. Index media metadata without reading video bytes. */
export async function scanGoogleDrive(
  { directory, mount }: GoogleDriveSelection,
  signal = new AbortController().signal,
  { readShortcut = readGoogleDriveShortcut }: { readShortcut?: ShortcutReader } = {},
): Promise<{ files: GoogleDriveFile[]; skippedUnavailable: number }> {
  signal.throwIfAborted();
  if (!isAbsolute(directory) || !isAbsolute(mount) || !within(mount, directory) ||
      !await canonicalDirectory(mount).catch(() => false) || !await canonicalDirectory(directory).catch(() => false))
    throw new Error('The selected Google Drive folder is unavailable.');

  const queue = [directory], visited = new Set([pathKey(directory)]), files: GoogleDriveFile[] = [];
  let skippedUnavailable = 0, count = 0;
  const enqueue = async (path: string, linked: boolean) => {
    const target = await realpath(path);
    if ((!within(directory, target) && !isDriveShortcutTarget(mount, target)) ||
        (!linked && pathKey(target) !== pathKey(path)) ||
        !(await lstat(target)).isDirectory()) {
      if (linked) skippedUnavailable++;
      return;
    }
    const key = pathKey(target);
    if (!visited.has(key)) { visited.add(key); queue.push(target); }
  };

  while (queue.length) {
    signal.throwIfAborted();
    const current = queue.pop()!;
    let stream;
    try {
      if (!await canonicalDirectory(current)) throw new Error();
      stream = await opendir(current);
    } catch {
      if (current === directory) throw new Error('The selected Google Drive folder could not be read.');
      skippedUnavailable++;
      continue;
    }
    for await (const entry of stream) {
      signal.throwIfAborted();
      if (++count > maxEntries) throw new Error('The Google Drive folder is too large. Choose a smaller folder.');
      // Drive stores other linked folders here as well. Only enter through a
      // shortcut in the selected tree, or when the user selected a target directly.
      if (!noControlCharacters.test(entry.name) || shortcutDirectory.test(entry.name)) continue;
      const path = join(current, entry.name);
      try {
        if (entry.isDirectory()) await enqueue(path, false);
        else if (entry.isSymbolicLink()) {
          const link = await readlink(path);
          // Node may return an extended-length DOS path for a Windows junction.
          const unprefixed = process.platform === 'win32' && link.startsWith('\\\\?\\') && /^[A-Za-z]:[\\/]/.test(link.slice(4))
            ? link.slice(4) : link;
          const target = resolve(current, unprefixed);
          if (!within(mount, target)) skippedUnavailable++;
          else await enqueue(target, true);
        }
        else if (entry.isFile()) {
          if (extname(entry.name).toLowerCase() === '.mp4') {
            const info = await googleDriveFileAtPath(mount, path);
            const id = createHash('sha256').update(pathKey(mount)).update('\0').update(pathKey(relative(mount, path))).digest('hex');
            const mtimeMs = Math.trunc(info.mtimeMs);
            files.push({ id, path, name: entry.name, size: info.size, mtimeMs, revision: `${info.size}:${mtimeMs}` });
          } else {
            const target = await readShortcut(path, await lstat(path), signal);
            if (typeof target === 'string' && isAbsolute(target) && noControlCharacters.test(target) && within(mount, target))
              await enqueue(target, true);
            else if (target) skippedUnavailable++;
          }
        }
      } catch {
        signal.throwIfAborted();
        skippedUnavailable++;
      }
    }
  }
  signal.throwIfAborted();
  return { files: files.sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id)), skippedUnavailable };
}
