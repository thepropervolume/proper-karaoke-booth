import { execFile } from 'node:child_process';
import { constants as fsConstants } from 'node:fs';
import { access, lstat, mkdir, open, readFile, rename, unlink } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { promisify } from 'node:util';

const runFile = promisify(execFile);
const START = '# >>> The Proper Volume Karaoke CLI >>>';
const END = '# <<< The Proper Volume Karaoke CLI <<<';
const MARKER = '# Managed by The Proper Volume Karaoke Booth CLI installer';
const COMMAND = 'karabooth-cli';
const MAX_PROFILE = 2 * 1024 * 1024;
const LOCAL_BIN = '.local/bin';
const PRIVATE_BIN = '.karabooth-cli/bin';
const DEBIAN_CLI = `/usr/bin/${COMMAND}`;
const DEBIAN_TARGET = `/opt/proper-karaoke-booth/${COMMAND}`;

function profileBlock(relativeBin: string): string {
  return `${START}\ncase ":$PATH:" in\n  *":$HOME/${relativeBin}:"*) ;;\n  *) PATH="$HOME/${relativeBin}\${PATH:+:$PATH}"; export PATH ;;\nesac\n${END}\n`;
}

export type CliInstallResult = { ok: boolean; command?: string; message: string; files?: string[] };
export type CliInstallOptions = { platform: NodeJS.Platform; packaged: boolean; executable: string; resources: string;
  home: string; shell: string; appVersion: string; appImage?: string; environment?: NodeJS.ProcessEnv };
type Verified = { target: string; appDirectory: string };

export function bundledCliLauncher(platform: NodeJS.Platform, executable: string, resources: string): string {
  return platform === 'darwin' ? join(resources, 'control', COMMAND)
    : join(dirname(executable), platform === 'win32' ? `${COMMAND}.exe` : COMMAND);
}

function validPath(value: string): boolean { return isAbsolute(value) && !/[\x00-\x1f\x7f]/.test(value); }
function shellQuote(value: string): string { return `'${value.replace(/'/g, "'\\''")}'`; }

async function verifiedDebianCli(target: string): Promise<boolean> {
  if (process.platform !== 'linux' || target !== DEBIAN_TARGET) return false;
  try {
    const directory = await lstat(dirname(DEBIAN_CLI));
    const launcher = await lstat(DEBIAN_CLI);
    if (!directory.isDirectory() || directory.uid !== 0 || directory.mode & 0o022 ||
        !launcher.isFile() || launcher.uid !== 0 || launcher.mode & 0o022 || launcher.size > 1024) return false;
    await access(DEBIAN_CLI, fsConstants.X_OK);
    return await readFile(DEBIAN_CLI, 'utf8') === `#!/bin/sh\nexec ${DEBIAN_TARGET} "$@"\n`;
  } catch { return false; }
}

/** Test the bundled Electron+CLI pair before changing any user files or PATH. */
async function verify(options: CliInstallOptions, execute: PathExecutor): Promise<Verified> {
  if (!options.packaged) throw new Error('Install a packaged version of Karaoke Booth before installing its CLI.');
  if (![options.executable, options.resources, options.home].every(validPath)) throw new Error('The app installation path is invalid.');
  if (options.platform !== 'win32' && options.platform !== 'darwin' && options.platform !== 'linux') throw new Error('CLI installation is not supported on this platform.');
  if (options.platform === 'linux' && (options.appImage || /(?:^|\/)\.mount_[^/]+\//.test(options.executable)))
    throw new Error('Automatic CLI installation is not available for AppImage yet. Use the CLI included with a Debian installation.');
  const appDirectory = dirname(options.executable);
  const entry = join(options.resources, 'control', 'cli.cjs');
  const target = bundledCliLauncher(options.platform, options.executable, options.resources);
  for (const path of [options.executable, entry, target]) {
    const info = await lstat(path);
    if (!info.isFile() || info.isSymbolicLink()) throw new Error('The bundled CLI is missing or is not a regular file.');
  }
  let metadata: { version?: unknown; commit?: unknown; buildDate?: unknown } | null;
  try {
    const { stdout } = await execute(target, ['--version', '--json'], {
      timeout: 15000, maxBuffer: 65536, env: { ...process.env, ...options.environment }, windowsHide: true,
    });
    metadata = JSON.parse(stdout);
  } catch {
    throw new Error('KaraBooth could not run its bundled CLI. Reinstall KaraBooth and try again.');
  }
  if (!metadata || metadata.version !== options.appVersion ||
      typeof metadata.commit !== 'string' || !metadata.commit || typeof metadata.buildDate !== 'string' || !metadata.buildDate)
    throw new Error('The bundled CLI does not match this version of KaraBooth. Reinstall KaraBooth and try again.');
  return { target, appDirectory };
}

class UnsafeCliDirectory extends Error {}

async function checkedDirectory(path: string, create: boolean): Promise<void> {
  try { if (create) await mkdir(path, { mode: 0o700 }); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
  const info = await lstat(path);
  if (!info.isDirectory() || info.isSymbolicLink() || (process.getuid && (info.uid !== process.getuid() || (info.mode & 0o022) !== 0)))
    throw new UnsafeCliDirectory(`Refusing unsafe or shared directory: ${path}`);
  await access(path, fsConstants.W_OK);
}

type ExistingFile = { bytes: Buffer; mode: number; ino: number; mtimeMs: number } | null;
async function inspectFile(path: string): Promise<ExistingFile> {
  try {
    const info = await lstat(path);
    if (!info.isFile() || info.isSymbolicLink() || (process.getuid && (info.uid !== process.getuid() || (info.mode & 0o022) !== 0)) || info.size > MAX_PROFILE)
      throw new Error(`Refusing unsafe file: ${path}`);
    return { bytes: await readFile(path), mode: info.mode & 0o7777, ino: info.ino, mtimeMs: info.mtimeMs };
  } catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null; throw error; }
}
async function atomicWrite(path: string, bytes: Buffer, previous: ExistingFile, mode: number): Promise<void> {
  const temporary = join(dirname(path), `.tpv-cli-${randomUUID()}.tmp`);
  const file = await open(temporary, 'wx', mode);
  try {
    await file.writeFile(bytes); await file.chmod(mode); await file.sync(); await file.close();
    const current = await inspectFile(path);
    if (previous ? !current || current.ino !== previous.ino || current.mtimeMs !== previous.mtimeMs || !current.bytes.equals(previous.bytes) : !!current)
      throw new Error(`The file changed during installation: ${path}`);
    await rename(temporary, path);
  } finally { await file.close().catch(() => {}); await unlink(temporary).catch(() => {}); }
}

/** Add a clearly delimited profile block and a launcher under the current user. */
export async function installPosixCli(home: string, shell: string, target: string, pathValue: string, zDotDir = ''): Promise<CliInstallResult> {
  if (process.platform !== 'win32' && home.includes(':')) throw new Error('Your home directory cannot be safely added to PATH because it contains a colon.');
  await checkedDirectory(home, false);
  let relativeBin = LOCAL_BIN;
  try {
    await checkedDirectory(join(home, '.local'), true);
    await checkedDirectory(join(home, LOCAL_BIN), true);
  } catch (error) {
    if (!(error instanceof UnsafeCliDirectory)) throw error;
    // Shared or symlinked ~/.local folders belong to the user's setup. Install
    // in a separate, owner-controlled directory without editing those paths.
    relativeBin = PRIVATE_BIN;
    await checkedDirectory(join(home, dirname(PRIVATE_BIN)), true);
    await checkedDirectory(join(home, PRIVATE_BIN), true);
  }
  const bin = join(home, relativeBin), block = profileBlock(relativeBin);
  const launcher = join(bin, COMMAND), oldLauncher = await inspectFile(launcher);
  if (oldLauncher && !oldLauncher.bytes.toString('utf8').startsWith(`#!/bin/sh\n${MARKER}\n`))
    throw new Error(`A different command already exists at ${launcher}. Rename it before installing.`);
  const program = Buffer.from(`#!/bin/sh\n${MARKER}\nexec ${shellQuote(target)} "$@"\n`);
  const selectedShell = basename(shell), supported = selectedShell === 'bash' || selectedShell === 'zsh' && (!zDotDir || zDotDir === home);
  const profiles: string[] = [];
  if (supported && selectedShell === 'bash') {
    profiles.push(join(home, '.bashrc'));
    let login = join(home, '.profile');
    // Bash uses the first of these login files, not all three.
    for (const name of ['.bash_profile', '.bash_login', '.profile']) {
      const path = join(home, name);
      if (await inspectFile(path)) { login = path; break; }
    }
    profiles.push(login);
  } else if (supported) profiles.push(join(home, '.zshrc'), join(home, '.zprofile'));
  const edits: { path: string; previous: ExistingFile; content: Buffer; mode: number }[] = [];
  if (!oldLauncher?.bytes.equals(program) || (oldLauncher.mode & 0o100) === 0)
    edits.push({ path: launcher, previous: oldLauncher, content: program, mode: oldLauncher ? oldLauncher.mode | 0o100 : 0o700 });
  // Existing installations can keep using the old command. Leave unrelated
  // aliases alone, and do not create an extra command on a fresh installation.
  for (const name of ['tpv-karaoke-booth', 'tpv-karaoke']) {
    const legacy = join(bin, name), oldLegacy = await inspectFile(legacy).catch(() => null);
    if (oldLegacy?.bytes.toString('utf8').startsWith(`#!/bin/sh\n${MARKER}\n`)
        && (!oldLegacy.bytes.equals(program) || (oldLegacy.mode & 0o100) === 0))
      edits.push({ path: legacy, previous: oldLegacy, content: program, mode: oldLegacy.mode | 0o100 });
  }
  for (const profile of profiles) {
    const oldProfile = await inspectFile(profile);
    const original = oldProfile?.bytes.toString('utf8') ?? '';
    if (Buffer.from(original).compare(oldProfile?.bytes ?? Buffer.alloc(0)) !== 0 || original.includes('\0')) throw new Error(`The shell profile is not valid text: ${profile}`);
    const start = original.indexOf(START), end = original.indexOf(END);
    if ((start < 0) !== (end < 0) || (start >= 0 && (end < start || original.indexOf(START, start + 1) >= 0 || original.indexOf(END, end + 1) >= 0)))
      throw new Error(`The existing managed CLI block is malformed: ${profile}`);
    const existingBlock = start < 0 ? '' : [profileBlock(LOCAL_BIN), profileBlock(PRIVATE_BIN)].find(value => original.slice(start).startsWith(value));
    if (existingBlock === undefined) throw new Error(`The existing CLI block was changed. Review ${profile} before installing.`);
    if (existingBlock !== block) {
      const updated = existingBlock ? original.slice(0, start) + block + original.slice(start + existingBlock.length) :
        original + (original && !original.endsWith('\n') ? '\n' : '') + block;
      edits.push({ path: profile, previous: oldProfile, mode: oldProfile?.mode ?? 0o600, content: Buffer.from(updated) });
    }
  }
  const written: { path: string; previous: ExistingFile; content: Buffer }[] = [];
  try {
    for (const edit of edits) { await atomicWrite(edit.path, edit.content, edit.previous, edit.mode); written.push(edit); }
  } catch (error) {
    for (const item of written.reverse()) {
      const current = await inspectFile(item.path);
      if (current?.bytes.equals(item.content)) {
        if (item.previous) await atomicWrite(item.path, item.previous.bytes, current, item.previous.mode);
        else await unlink(item.path);
      }
    }
    throw error;
  }
  const files = [launcher, ...edits.filter(edit => edit.path !== launcher).map(edit => edit.path)];
  if (!supported && !pathValue.split(':').includes(bin)) return { ok: true, command: launcher, files,
    message: `CLI installed. Add ${bin} to your shell PATH, then open a new terminal. Remove ${launcher} to uninstall it.` };
  return { ok: true, command: COMMAND, files,
    message: `CLI installed. Open a new terminal and run ${COMMAND} --help. To uninstall, remove ${launcher}${profiles.length ? ` and the managed TPV blocks in ${profiles.join(' and ')}` : ''}.` };
}

// Windows setup and explicit PATH repair use the same native registration.
type PathExecutor = (file: string, args: string[], options: { timeout: number; maxBuffer: number; windowsHide: boolean; env: NodeJS.ProcessEnv }) => Promise<{ stdout: string }>;
export async function installWindowsCliPath(appDirectory: string, environment: NodeJS.ProcessEnv, execute: PathExecutor = runFile): Promise<CliInstallResult> {
  if (!validPath(appDirectory) || /[;\x00-\x1f\x7f%"]/.test(appDirectory)) throw new Error('The application directory cannot safely be added to PATH.');
  try {
    await execute(join(appDirectory, `${COMMAND}.exe`), ['--register-windows-path'], {
      timeout: 15000, maxBuffer: 65536, windowsHide: true, env: { ...process.env, ...environment },
    });
  } catch {
    throw new Error('KaraBooth could not update your Windows user PATH. Use Show CLI Tool to locate the launcher, or rerun Windows Setup with CLI registration selected.');
  }
  return { ok: true, command: COMMAND, files: [],
    message: `CLI registered in your user PATH. Open a new terminal and run ${COMMAND} --help.` };
}

export async function installControlCli(options: CliInstallOptions, execute: PathExecutor = runFile): Promise<CliInstallResult> {
  const { target, appDirectory } = await verify(options, execute);
  if (options.platform === 'win32') return installWindowsCliPath(appDirectory, options.environment ?? process.env, execute);
  if (options.platform === 'linux' && await verifiedDebianCli(target))
    return { ok: true, command: COMMAND, files: [], message: `The Debian package already installed the CLI. Run ${COMMAND} --help or ${DEBIAN_CLI} --help.` };
  return installPosixCli(options.home, options.shell, target, (options.environment ?? process.env).PATH ?? '', (options.environment ?? process.env).ZDOTDIR ?? '');
}
