import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { link, lstat, mkdir, open, readFile, unlink } from 'node:fs/promises';
import { dirname, isAbsolute, join } from 'node:path';
import { promisify } from 'node:util';
import { CONTROL_COMPLETION_FILENAMES, isControlCompletionShell, renderControlCompletion, type ControlCompletionShell } from './cli-completion';
import { ControlError } from './protocol';

type CompletionEnvironment = { env: NodeJS.ProcessEnv; platform: NodeJS.Platform };
type InstallEnvironment = CompletionEnvironment & { home: string };
const run = promisify(execFile);

function shellName(value: string | undefined): ControlCompletionShell | undefined {
  const name = value?.trim().split(/[\\/]/).pop()?.replace(/^-|\.exe$/gi, '').toLowerCase();
  if (name === 'pwsh') return 'powershell';
  return isControlCompletionShell(name) ? name : undefined;
}

async function parentShell({ platform, env }: CompletionEnvironment): Promise<string> {
  if (platform !== 'win32') {
    const { stdout } = await run('/bin/ps', ['-p', String(process.ppid), '-o', 'comm='], { timeout: 1500 });
    return stdout;
  }
  const root = env.SystemRoot ?? env.SYSTEMROOT;
  if (!root || !isAbsolute(root)) return '';
  const executable = join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  // The Windows launcher can sit between the Electron CLI and the calling shell.
  const query = '$idToCheck = ' + process.ppid + '; for ($hop=0; $hop -lt 4 -and $idToCheck; $hop++) {' +
    ' $item = Get-CimInstance Win32_Process -Filter ("ProcessId = " + $idToCheck); if (!$item) { break };' +
    ' if ($item.Name -notin @("karabooth-cli.exe","tpv-karaoke-booth.exe","proper-karaoke-booth.exe","electron.exe","node.exe")) {' +
    ' $item.Name; break }; $idToCheck = $item.ParentProcessId }';
  const { stdout } = await run(executable, ['-NoProfile', '-NonInteractive', '-Command', query], { timeout: 3500, windowsHide: true });
  return stdout;
}

export async function resolveCompletionShell(input: string | undefined, options: CompletionEnvironment & {
  parentShell?: () => Promise<string>;
}): Promise<ControlCompletionShell> {
  if (input !== undefined) {
    const explicit = input === 'pwsh' ? 'powershell' : input;
    if (isControlCompletionShell(explicit)) return explicit;
  } else {
    const parent = await (options.parentShell?.() ?? parentShell(options)).catch(() => '');
    const detected = shellName(parent);
    if (detected) return detected;
    // A known unsupported caller, such as cmd.exe, takes priority over an inherited SHELL.
    if (!parent.trim()) {
      const login = shellName(options.env.SHELL);
      if (login) return login;
    }
  }
  throw new ControlError('invalid-request', 'Choose bash, zsh, fish or powershell. Run karabooth-cli completion --help for examples.');
}

function selectedDirectory(value: string | undefined, fallback: string): string {
  return value && isAbsolute(value) ? value : fallback;
}

function installTarget(shell: ControlCompletionShell, { env, platform, home }: InstallEnvironment): string {
  const filename = CONTROL_COMPLETION_FILENAMES[shell];
  const config = selectedDirectory(env.XDG_CONFIG_HOME, join(home, '.config'));
  const data = selectedDirectory(env.XDG_DATA_HOME, join(home, '.local', 'share'));
  if (shell === 'fish') return join(config, 'fish', 'completions', filename);
  if (shell === 'bash') {
    const directory = selectedDirectory(env.BASH_COMPLETION_USER_DIR, join(data, 'bash-completion'));
    return join(directory, 'completions', 'karabooth-cli');
  }
  const base = platform === 'win32' ? selectedDirectory(env.APPDATA, join(home, 'AppData', 'Roaming'))
    : platform === 'darwin' ? join(home, 'Library', 'Application Support') : config;
  return join(base, 'karabooth', 'completions', filename);
}

function activationLine(shell: ControlCompletionShell, filename: string, platform: NodeJS.Platform): string | null {
  if (shell === 'fish') return null;
  const quote = shell === 'powershell' ? "''" : "'\\''";
  // Git Bash and Zsh recognize forward slash paths and do not interpret backslashes inside quotes.
  const path = shell === 'powershell' || platform !== 'win32' ? filename : filename.replace(/\\/g, '/');
  return (shell === 'powershell' ? '. ' : 'source ') + "'" + path.replace(/'/g, quote) + "'";
}

export async function installControlCompletion(shell: ControlCompletionShell, options: InstallEnvironment) {
  const filename = installTarget(shell, options);
  const script = renderControlCompletion(shell);
  const staging = join(dirname(filename), '.' + randomUUID() + '.tmp');
  let staged = false;
  let unchanged = false;
  try {
    await mkdir(dirname(filename), { recursive: true, mode: 0o700 });
    const handle = await open(staging, 'wx', 0o600);
    staged = true;
    try { await handle.writeFile(script, 'utf8'); }
    finally { await handle.close(); }
    try {
      await link(staging, filename);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      const info = await lstat(filename);
      if (!info.isFile() || info.size !== Buffer.byteLength(script) || await readFile(filename, 'utf8') !== script)
        throw new ControlError('request-denied', 'A different completion file already exists at ' + filename + '. Move it or use completion generate.');
      unchanged = true;
    }
  } catch (error) {
    if (error instanceof ControlError) throw error;
    throw new ControlError('request-denied', 'Could not install completion at ' + filename + '. Check permissions or use completion generate.');
  } finally {
    if (staged) await unlink(staging).catch(() => {});
  }
  return { shell, path: filename, unchanged, activation: activationLine(shell, filename, options.platform) };
}
