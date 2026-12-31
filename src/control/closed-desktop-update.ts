import { chooseSetup, modes, readInstall, startSetup, windowsInstallerCommand, type Options } from './windows-upgrade';
import { defaultControlProfile } from './cli-config';
import { LocalShowPresenceConsent } from '../main/local-show-presence-consent';
import { execFile, spawn } from 'node:child_process';
import { lstat, mkdtemp, readFile, realpath, rmdir, unlink } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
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
const runtimeInfo = (): Runtime => ({ platform: process.platform, executable: process.execPath, resources: process.resourcesPath,
  entry: process.argv[1], electron: process.versions.electron, appImage: process.env.APPIMAGE });
export async function bundledDesktop({ platform, executable, resources, entry, electron, appImage }: Runtime = runtimeInfo()): Promise<BundledDesktop | undefined> {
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

const registry = '354c6348-5bfc-5ca6-be66-1628459b3c6c';

async function boothChoices(options: Options, interactive: boolean) {
  const directory = dirname(process.execPath);
  const settings = await readInstall(powershell(), registry, directory);
  const profile = defaultControlProfile();
  const consent = new LocalShowPresenceConsent(join(profile, 'local-show-presence.json')).setupChoice();
  const raw = await readFile(join(profile, 'settings.json'), 'utf8').catch(error => {
    if (error.code !== 'ENOENT') throw error;
    return null;
  });
  const previous = raw ?? await readFile(join(profile, 'windows-setup-defaults.json'), 'utf8').catch(error => {
    if (error.code !== 'ENOENT') throw error;
    return null;
  });
  const bypass = previous !== null && JSON.parse(previous).photoReviewRequired === false;
  const plan = await chooseSetup({
    global: settings.global, location: directory, folder: 'The Proper Volume Karaoke Booth',
    choices: [
      { key: 'path', label: 'Add karabooth-cli to PATH?', current: settings.path, initial: true },
      { key: 'api', label: 'Enable the local API for new profiles?', current: settings.api, initial: true },
      { key: 'live-photos', label: 'Allow live photos without host review?', current: bypass, initial: false },
      { key: 'share-activity', label: 'Share local show activity with The Proper Volume?\nThis also enables incident summaries on a new profile.', current: consent, initial: false },
      { key: 'launch', label: 'Launch KaraBooth after setup?', current: false, initial: true },
    ],
  }, options, interactive);
  const after: string[][] = [];
  const photo = plan.values['live-photos'], share = plan.values['share-activity'];
  if (consent !== null && consent !== share)
    after.push(['--setup-local-show-activity', String(+consent), String(+share)]);
  if (raw !== null && photo !== bypass) after.push(['--setup-photo-choice', String(+photo)]);
  if (raw === null && (photo !== bypass || (consent !== null && consent !== share)))
    after.push(['--setup-profile-defaults', String(+photo), share ? '1' : '0']);
  return { plan, after };
}

export async function windowsUpgrade(version: string, progress: ((msg: string) => void) | undefined, options: Options, interactive: boolean,
  running?: { available: string; quit: () => Promise<void> }) {
  const directory = await mkdtemp(join(tmpdir(), 'karabooth-upgrade-'));
  try {
    const updater = createDesktopUpdater({ product: 'booth', runningVersion: version, preferredKind: 'nsis', mode: 'notify', cacheDirectory: directory });
    progress?.('Checking for a signed KaraBooth update...');
    const reply = await updater.check({ manual: true });
    if (!('update' in reply)) return { phase: 'current', version, message: 'KaraBooth is up to date.' };
    const { update } = reply;
    if (running && running.available !== update.version)
      throw new ControlError('busy', 'The offered release changed. Check again.');
    if (!running) await ensureDesktopClosed();
    progress?.('KaraBooth ' + update.version + ' is available. Enter keeps each displayed choice.');
    const choices = await boothChoices(options, interactive);
    progress?.('Downloading and verifying the Windows installer...');
    await updater.download(update);
    const prepared = await updater.prepareInstall(update);
    if (running) {
      await running.quit();
      const deadline = Date.now() + 30000;
      for (;;) {
        try { await ensureDesktopClosed(); break; }
        catch (error) {
          if (!(error instanceof ControlError) || error.code !== 'busy' || Date.now() >= deadline) throw error;
          await new Promise(resolve => setTimeout(resolve, 350));
        }
      }
    } else await ensureDesktopClosed();
    const command = windowsInstallerCommand({ ...choices, file: prepared.path, version: update.version, sha256: update.artifact.sha256,
      cliPid: process.pid, launcherPid: process.ppid, registry, desktopNames: [application], exe: application + '.exe', notify: interactive && !modes.some(mode => options[mode]) });
    progress?.('Starting Windows Setup. Approve the Windows prompt if shown.');
    const pid = await startSetup(powershell(), command, directory, cleanEnvironment());
    return { phase: 'install-requested', version: update.version, installer: prepared.path, pid,
      message: 'Windows Setup started (PID ' + pid + '). It will finish after this command exits. Check karabooth-cli --version before reopening your show.' };
  } catch (error) {
    if (error instanceof ControlError) throw error;
    throw new ControlError('adapter-failed', (error instanceof Error ? error.message : 'Windows update failed.') + ' Temporary folder: ' + directory);
  } finally {
    await rmdir(directory).catch(() => {}); // Empty only. The monitor owns the verified package.
  }
}

function cleanEnvironment() {
  return Object.fromEntries(Object.entries(process.env).filter(([key]) =>
    !/^(?:ELECTRON_RUN_AS_NODE|NODE_OPTIONS|NODE_PATH)$/i.test(key)));
}

function start(program: string, args: string[], options: { showOutput?: boolean } = {}): Promise<void> {
  const env = cleanEnvironment();
  const child = spawn(program, args, { env, windowsHide: true,
    stdio: options.showOutput ? ['inherit', process.stderr, process.stderr] : 'ignore' });
  return new Promise((done, fail) => {
    child.once('error', fail);
    child.once('exit', code => code === 0 ? done() : fail(new Error('The system installer did not complete.')));
  });
}

async function launchInstaller({ path, update: { artifact } }: PreparedUpdate): Promise<'installed' | 'install-requested'> {
  try {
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
  runtime: Runtime = runtimeInfo(),
  options: Options = {}, interactive = false) {
  const desktop = await bundledDesktop(runtime);
  if (!desktop) throw new ControlError('unsupported',
    'Use the CLI bundled with your KaraBooth installation to update it while closed. Update standalone CLI packages through their package manager.');
  if ('manualUpdates' in desktop) return { phase: 'unavailable', version, installable: false, message: MONTEREY_MANUAL_UPDATE_MESSAGE };
  if (action === 'status') return { phase: 'idle', version, message: 'Run karabooth-cli update check for the latest signed release.' };
  if (action === 'install' && !desktop.installable) throw new ControlError('unsupported',
    'Run karabooth-cli update download and use the verified package to update this copy manually.');
  if (action === 'install' && desktop.kind === 'nsis') return windowsUpgrade(version, progress, options, interactive);
  const temporary = action === 'install' ? await mkdtemp(join(tmpdir(), 'karabooth-upgrade-')) : undefined;
  const updater = createDesktopUpdater({ product: 'booth', runningVersion: version, preferredKind: desktop.kind, mode: 'notify', cacheDirectory: temporary ?? cacheDirectory() });
  const current = { phase: 'current', version, message: 'No newer signed package is available for this installation.' };
  const checking = () => progress?.('Checking for a signed KaraBooth update…');
  const downloading = (update: { version: string }) => progress?.('Downloading and verifying KaraBooth ' + update.version + '…');
  try {
    if (action === 'install') {
      const result = await runDesktopUpgrade(updater, { ensureClosed: ensureDesktopClosed, launchInstaller, appImage: desktop.appImage, checking, downloading });
      if (!('update' in result)) return current;
      if (temporary && result.status === 'installed') await unlink(result.installer).catch(() => {});
      return { phase: result.status, version: result.update.version, message: result.status === 'installed' ? 'KaraBooth was updated.' :
        'The macOS installer was opened. Complete installation, then run karabooth-cli --version.' };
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
  } finally {
    if (temporary) await rmdir(temporary).catch(() => {});
  }
}
