import { execFile, spawn } from 'node:child_process';
import { lstat, realpath } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, isAbsolute, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { createDesktopUpdater, runDesktopUpgrade, type PreparedUpdate } from '@thepropervolume/karaoke-core/desktop-updates';
import { ControlError } from './protocol';
import { isMontereyEdition, MONTEREY_MANUAL_UPDATE_MESSAGE } from '../domain/desktop-update-preference';

type Action = 'status' | 'check' | 'download' | 'install';
type Kind = NonNullable<Parameters<typeof createDesktopUpdater>[0]['preferredKind']>;
type Runtime = { platform: NodeJS.Platform; executable: string; resources?: string; entry?: string; electron?: string; appImage?: string };
export type BundledDesktop = { kind: Kind; installable: boolean; appImage?: string } | { manualUpdates: true };
const exec = promisify(execFile);
const application = 'proper-karaoke-booth';

/** The CLI version describes the desktop only when invoked through its own packaged runtime. */
export async function bundledDesktop({ platform, executable, resources, entry, electron, appImage }: Runtime): Promise<BundledDesktop | undefined> {
  if (!electron || !resources || !entry || basename(executable).toLowerCase() !== (platform === 'win32' ? application + '.exe' : application)) return;
  try {
    const invoked = await realpath(entry), bundled = await realpath(join(resources, 'control', 'cli.cjs'));
    if (platform === 'win32' ? invoked.toLowerCase() !== bundled.toLowerCase() : invoked !== bundled) return;
    if (platform === 'win32') {
      const marker = await lstat(join(resources, 'tpv-booth-installed')).catch(() => null);
      return marker?.isFile() && marker.size === 0 ? { kind: 'nsis', installable: true } : { kind: 'zip', installable: false };
    }
    const actual = await realpath(executable);
    if (platform === 'darwin') {
      if (isMontereyEdition(platform, electron)) return { manualUpdates: true };
      return { kind: 'pkg', installable: actual === '/Applications/proper-karaoke-booth.app/Contents/MacOS/proper-karaoke-booth' };
    }
    if (platform === 'linux') {
      if (appImage && isAbsolute(appImage) && /\.appimage$/i.test(appImage) && /\/\.mount_[^/]+\//.test(actual))
        return { kind: 'appimage', installable: true, appImage };
      return { kind: 'deb', installable: actual === '/opt/proper-karaoke-booth/proper-karaoke-booth' };
    }
  } catch { /* A standalone or development bundle has no verified install target. */ }
}

function cacheDirectory(): string {
  const { LOCALAPPDATA, XDG_CACHE_HOME } = process.env, home = homedir();
  const base = process.platform === 'win32' ? (LOCALAPPDATA && isAbsolute(LOCALAPPDATA) ? LOCALAPPDATA : join(home, 'AppData', 'Local'))
    : process.platform === 'darwin' ? join(home, 'Library', 'Caches')
      : XDG_CACHE_HOME && isAbsolute(XDG_CACHE_HOME) ? XDG_CACHE_HOME : join(home, '.cache');
  return resolve(base, 'KaraBooth', 'desktop-updates');
}

function powershell(): string {
  const root = process.env.SystemRoot;
  return join(root && isAbsolute(root) ? root : 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
}

export function desktopProcessIds(stdout: string, platform: NodeJS.Platform): number[] {
  if (platform === 'win32') return stdout.split(/\r?\n/).map(line => Number(line.trim())).filter(pid => Number.isSafeInteger(pid) && pid > 0);
  return stdout.split(/\r?\n/).flatMap(line => {
    const result = /^\s*(\d+)\s+(.+?)\s*$/.exec(line);
    if (!result) return [];
    // Linux comm can be truncated to TASK_COMM_LEN (15 visible characters).
    const name = basename(result[2]).replace(/^\[|\]$/g, '');
    return name === application || platform === 'linux' && name === application.slice(0, 15) ? [Number(result[1])] : [];
  });
}

async function ensureDesktopClosed(): Promise<void> {
  let processes: number[];
  try {
    const platform = process.platform;
    const { stdout } = platform === 'win32'
      ? await exec(powershell(), ['-NoProfile', '-NonInteractive', '-Command',
        'Get-Process -Name proper-karaoke-booth -ErrorAction SilentlyContinue | ForEach-Object { $_.Id }'],
      { windowsHide: true, timeout: 8_000 })
      : await exec('/bin/ps', ['-A', '-o', 'pid=', '-o', 'comm='], { timeout: 8_000, maxBuffer: 4_000_000 });
    processes = desktopProcessIds(stdout, platform);
  } catch {
    throw new ControlError('adapter-failed', 'Could not confirm that KaraBooth is closed. Close it and use the system installer for the verified download.');
  }
  if (processes.some(pid => pid !== process.pid))
    throw new ControlError('busy', 'KaraBooth is running. Quit it or enable the Local API for its active profile and retry.');
}

// Run outside the installation so Setup can replace Electron and its native CLI wrapper.
export function windowsUpgradeCommand(path: string, digest: string, cliPid: number, parentPid: number): string {
  const data = Buffer.from(JSON.stringify({ path, digest, cliPid, parentPid }), 'utf8').toString('base64');
  const script = String.raw`
$ErrorActionPreference = 'Stop'
try {
  $ticket = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('@DATA@')) | ConvertFrom-Json
  $cli = Get-Process -Id $ticket.cliPid -ErrorAction SilentlyContinue
  $parent = Get-Process -Id $ticket.parentPid -ErrorAction SilentlyContinue
  $wait = @()
  if ($cli -and $cli.ProcessName -eq 'proper-karaoke-booth') { $wait += $cli }
  if ($parent -and $parent.ProcessName -in @('karabooth-cli', 'tpv-karaoke-booth')) { $wait += $parent }
  foreach ($process in $wait) { if (!$process.WaitForExit(30000)) { throw 'Close the KaraBooth CLI and try again.' } }
  if (Get-Process -Name proper-karaoke-booth -ErrorAction SilentlyContinue) { throw 'Quit KaraBooth and run karabooth-cli upgrade again.' }
  if ((Get-FileHash -LiteralPath $ticket.path -Algorithm SHA256).Hash -ne $ticket.digest) { throw 'The update file changed. Run karabooth-cli upgrade again.' }
  Start-Process -FilePath $ticket.path
} catch {
  Add-Type -AssemblyName System.Windows.Forms
  [void][System.Windows.Forms.MessageBox]::Show($_.Exception.Message, 'KaraBooth update')
}
`.replace('@DATA@', data);
  return Buffer.from(script, 'utf16le').toString('base64');
}

function start(program: string, args: string[], options: { detached?: boolean; showOutput?: boolean } = {}): Promise<void> {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
    !/^(?:ELECTRON_RUN_AS_NODE|NODE_OPTIONS|NODE_PATH)$/i.test(key)));
  const child = spawn(program, args, { env, detached: options.detached, windowsHide: true,
    stdio: options.showOutput ? ['inherit', process.stderr, process.stderr] : 'ignore' });
  return new Promise((done, fail) => {
    child.once('error', fail);
    if (options.detached) child.once('spawn', () => { child.unref(); done(); });
    else child.once('exit', code => code === 0 ? done() : fail(new Error('The system installer did not complete.')));
  });
}

async function launchInstaller({ path, update: { artifact } }: PreparedUpdate): Promise<'installed' | 'install-requested'> {
  try {
    if (artifact.kind === 'nsis') {
      await start(powershell(), ['-NoProfile', '-NonInteractive', '-EncodedCommand',
        windowsUpgradeCommand(path, artifact.sha256, process.pid, process.ppid)], { detached: true });
      return 'install-requested';
    }
    if (artifact.kind === 'pkg') {
      await start('/usr/bin/open', [path]);
      return 'install-requested';
    }
    if (artifact.kind !== 'deb') throw new Error('Unsupported package type.');
    const apt = '/usr/bin/apt-get', args = ['install', path];
    if (process.getuid?.() === 0) await start(apt, args, { showOutput: true });
    else await start('/usr/bin/sudo', [...(process.stdin.isTTY ? [] : ['-n']), '--', apt, ...args], { showOutput: true });
    return 'installed';
  } catch {
    throw new ControlError('adapter-failed', 'The system installer did not complete. Install the verified package at ' + path + ' or retry.');
  }
}

export async function closedDesktopUpdate(action: Action, version: string, progress?: (message: string) => void,
  runtime: Runtime = { platform: process.platform, executable: process.execPath, resources: process.resourcesPath,
    entry: process.argv[1], electron: process.versions.electron, appImage: process.env.APPIMAGE }) {
  const desktop = await bundledDesktop(runtime);
  if (!desktop) throw new ControlError('unsupported',
    'Use the CLI bundled with your KaraBooth installation to update it while closed. Update standalone CLI packages through their package manager.');
  if ('manualUpdates' in desktop) return { phase: 'unavailable', version, installable: false, message: MONTEREY_MANUAL_UPDATE_MESSAGE };
  if (action === 'status') return { phase: 'idle', version, message: 'Run karabooth-cli update check for the latest signed release.' };
  if (action === 'install' && !desktop.installable) throw new ControlError('unsupported',
    'Run karabooth-cli update download and use the verified package to update this copy manually.');
  const updater = createDesktopUpdater({ product: 'booth', runningVersion: version, preferredKind: desktop.kind, mode: 'notify', cacheDirectory: cacheDirectory() });
  const current = { phase: 'current', version, message: 'No newer signed package is available for this installation.' };
  const checking = () => progress?.('Checking for a signed KaraBooth update…');
  const downloading = (update: { version: string }) => progress?.('Downloading and verifying KaraBooth ' + update.version + '…');
  try {
    if (action === 'install') {
      const result = await runDesktopUpgrade(updater, { ensureClosed: ensureDesktopClosed, launchInstaller, appImage: desktop.appImage, checking, downloading });
      if (!('update' in result)) return current;
      return { phase: result.status, version: result.update.version, message: result.status === 'installed' ? 'KaraBooth was updated.' :
        'The verified installer was handed off. Follow any system prompts, then run karabooth-cli --version.' };
    }
    checking();
    const reply = await updater.check({ manual: true });
    if (!('update' in reply)) return current;
    const update = reply.update;
    if (action === 'check') return { phase: 'available', version: update.version, installable: desktop.installable };
    downloading(update);
    const downloaded = await updater.download(update);
    return { phase: 'downloaded', version: update.version, installable: desktop.installable, path: downloaded.path };
  } catch (error) {
    if (error instanceof ControlError) throw error;
    throw new ControlError('adapter-failed', 'The signed KaraBooth update could not be verified or applied. Check your connection and retry.');
  }
}
