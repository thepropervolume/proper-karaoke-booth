import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { lstat, readdir } from 'node:fs/promises';
import { win32 } from 'node:path';
import { createInterface } from 'node:readline/promises';

export const modes = ['no-changes', 'use-defaults', 'yes-to-all', 'no-to-all'] as const;
export type Options = Record<string, string | boolean | undefined>;
type Ask = (question: string) => Promise<string>;
type Choice = { key: string; label: string; current: boolean | null; initial: boolean };
export type Setup = { global: boolean; location: string; folder: string; choices: Choice[] };
export type Plan = { global: boolean; location: string; values: Record<string, boolean> };

function location(value: string): string {
  if (!/^[A-Za-z]:\\[^\\]/.test(value) || value.length > 240 || /[\x00-\x1f"<>|?*;%/]/.test(value) ||
      value.slice(3).split('\\').some(part => !part || /[. ]$|:/.test(part) || /^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(part)))
    throw new Error('Use an absolute Windows installation folder, including the application folder name.');
  return value;
}
export function validateOptions(options: Options, keys: string[]): void {
  if (modes.filter(mode => options[mode]).length > 1) throw new Error('Choose only one upgrade preset.');
  if (options.global && options.local) throw new Error('Choose either --global or --local.');
  if (options.location && options.destination) throw new Error('Specify the installation location once.');
  if (options.location || options.destination) location(String(options.location || options.destination));
  for (const key of keys) if (options[key] && options['no-' + key]) throw new Error('Conflicting choices for --' + key + '.');
}

export async function planSetup(current: Setup, options: Options, ask?: Ask, env = process.env): Promise<Plan> {
  validateOptions(options, current.choices.map(c => c.key));
  const mode = modes.find(m => options[m]);
  const prompt = mode ? undefined : ask;
  async function confirm(label: string, keep: boolean) {
    if (!prompt) return keep;
    for (;;) {
      const value = (await prompt(label + (keep ? ' [Y/n] ' : ' [y/N] '))).trim().toLowerCase();
      if (!value) return keep;
      if (value === 'y' || value === 'yes') return true;
      if (value === 'n' || value === 'no') return false;
    }
  }
  const global = options.global ? true : options.local ? false : mode === 'use-defaults' ? true :
    await confirm('Install for all users? Choose No for this account only.', current.global);
  const base = global ? env.ProgramW6432 || env.ProgramFiles : env.LOCALAPPDATA;
  const suggested = mode !== 'use-defaults' && global === current.global ? current.location :
    base && win32.join(base, global ? '' : 'Programs', current.folder);
  if (!suggested) throw new Error('Windows could not identify the default installation folder.');
  const target = location(String(options.location || options.destination ||
    (prompt && (await prompt('Install folder [' + suggested + '] ')).trim()) || suggested));
  const values: Record<string, boolean> = {};
  for (const { key, current: previous, initial, label } of current.choices) {
    if (previous === null) {
      if (options[key] || options['no-' + key] || mode && mode !== 'no-changes')
        throw new Error('Cannot safely change ' + label + '. Review it in Preferences first.');
      continue;
    }
    values[key] = options[key] ? true : options['no-' + key] ? false :
      mode === 'use-defaults' ? initial : mode === 'yes-to-all' ? true : mode === 'no-to-all' ? false :
      await confirm(label, previous);
  }
  return { global, location: target, values };
}

export async function chooseSetup(current: Setup, options: Options, interactive: boolean) {
  const readline = interactive && process.stdin.isTTY && !modes.some(mode => options[mode])
    ? createInterface({ input: process.stdin, output: process.stderr, terminal: true }) : undefined;
  try {
    const plan = await planSetup(current, options, readline && (question => readline.question(question)));
    if (plan.location.toLowerCase() !== current.location.toLowerCase() || plan.global !== current.global) {
      const existing = await lstat(plan.location).catch(e => {
        if (e.code !== 'ENOENT') throw e;
        return undefined;
      });
      if (existing && (!existing.isDirectory() || (await readdir(plan.location)).length))
        throw new Error('Choose an empty installation folder or keep the current installation.');
    }
    return plan;
  } finally { readline?.close(); }
}

// Setup must be running before the CLI exits, but cannot replace the two executables
// until then. The installer waits in customInit while its external monitor reports the PID.
// A terminal running PowerShell 7 can export a module path incompatible with
// the Windows PowerShell 5.1 host. Use only the installer host's own modules.
function systemModules(shell: string, env: NodeJS.ProcessEnv) {
  const clean = Object.fromEntries(Object.entries(env).filter(([key]) => key.toLowerCase() !== 'psmodulepath'));
  return { ...clean, PSModulePath: win32.join(win32.dirname(shell), 'Modules') };
}

export function startSetup(shell: string, command: string, cwd: string, env: NodeJS.ProcessEnv): Promise<number> {
  return new Promise((resolve, reject) => {
    const child = spawn(shell, ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', command], {
      // Detached Windows PowerShell can exit zero without running the script.
      // Keep stdout connected until Setup returns a real process handle.
      cwd: win32.dirname(cwd), env: systemModules(shell, env), windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'],
    });
    const fail = () => reject(new Error('Windows Setup did not start. Check administrator approval and any open Setup windows.'));
    child.once('error', fail);
    child.once('close', fail);
    let reply = '';
    child.stdout.setEncoding('utf8').on('data', chunk => {
      reply += chunk;
      const match = /^STARTED ([1-9]\d*)\r?\n/.exec(reply);
      if (!match) return;
      child.stdout.destroy();
      child.unref();
      resolve(Number(match[1]));
    });
  });
}

export function encodePowerShell(script: string): string {
  return Buffer.from(script, 'utf16le').toString('base64');
}

export type Ticket = {
  file: string; sha256: string; cliPid: number; launcherPid: number; version: string; plan: Plan;
  registry: string; exe: string; desktopNames: string[]; after: string[][]; notify: boolean;
};

// Path and preference data never enter PowerShell source. Hold a read-only lock
// across verification and launch. Keep the observer outside the installation.
export function windowsInstallerCommand(data: Ticket): string {
  const encoded = Buffer.from(JSON.stringify(data), 'utf8').toString('base64');
  return encodePowerShell(String.raw`
$ErrorActionPreference = 'Stop'
$ticket = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('@TICKET@')) | ConvertFrom-Json
$began = $false
try {
  $desktopNames = $ticket.desktopNames
  if (Get-Process -ErrorAction Stop | Where-Object { $_.ProcessName -in $desktopNames -and $_.Id -ne $ticket.cliPid }) {
    throw 'Close the desktop application first.'
  }
  $scope = '/currentuser'
  $root = 'HKCU:'
  $launch = @{}
  if ($ticket.plan.global) {
    $scope = '/allusers'
    $root = 'HKLM:'
    $launch.Verb = 'RunAs'
  }
  $arguments = "/S $scope /TPVCLI=$($ticket.cliPid) /TPVWRAPPER=$($ticket.launcherPid)"
  if ($ticket.plan.values.path) { $arguments += ' /TPVPATH=1' } else { $arguments += ' /TPVPATH=0' }
  if ($null -ne $ticket.plan.values.api) {
    if ($ticket.plan.values.api) { $arguments += ' /TPVAPI=1' } else { $arguments += ' /TPVAPI=0' }
  }
  # NSIS consumes the rest of the raw command line after /D=, including spaces.
  $arguments += ' /D=' + $ticket.plan.location
  $lock = [IO.File]::Open($ticket.file,'Open','Read','Read')
  try {
    if ((Get-FileHash -LiteralPath $ticket.file -Algorithm SHA256).Hash -ne $ticket.sha256) { throw 'Installer changed.' }
    $setup = Start-Process -FilePath $ticket.file -ArgumentList $arguments -WindowStyle Normal -PassThru @launch
    if (!$setup -or $setup.WaitForExit(350)) { throw 'Setup exited before starting.' }
    $began = $true
    [Console]::Out.WriteLine("STARTED $($setup.Id)")
    [Console]::Out.Flush()
    $setup.WaitForExit()
    if ($setup.ExitCode -ne 0) { throw "Windows Setup exited with code $($setup.ExitCode)." }
  } finally { $lock.Dispose() }
  $base = Join-Path $root 'SOFTWARE'
  $target = (Get-ItemProperty -LiteralPath (Join-Path $base $ticket.registry)).InstallLocation
  $version = (Get-ItemProperty -LiteralPath (Join-Path $base ('Microsoft\Windows\CurrentVersion\Uninstall\' + $ticket.registry))).DisplayVersion
  if ($target -ne $ticket.plan.location -or $version -ne $ticket.version -or
      !(Test-Path -LiteralPath (Join-Path $target $ticket.exe) -PathType Leaf)) { throw 'Could not verify the installed version and destination.' }
  foreach ($choice in $ticket.after) {
    $cli = Join-Path $target 'karabooth-cli.exe'
    $argList = @($choice)
    & $cli @argList *> $null
    if ($LASTEXITCODE -ne 0) { throw 'Review your Photo Display and Analytics settings in Preferences.' }
  }
  if ((Get-FileHash -LiteralPath $ticket.file -Algorithm SHA256).Hash -eq $ticket.sha256) {
    Remove-Item -LiteralPath $ticket.file
    try { [IO.Directory]::Delete([IO.Path]::GetDirectoryName($ticket.file), $false) } catch {}
  }
  if ($ticket.plan.values.launch) {
    Start-Process -FilePath (Join-Path $target $ticket.exe) -WorkingDirectory $target -WindowStyle Normal
  } elseif ($ticket.notify) {
    Add-Type -AssemblyName System.Windows.Forms
    [void][System.Windows.Forms.MessageBox]::Show("Installed version $version in $target.", 'Upgrade complete')
  }
} catch {
  if ($began) {
    Add-Type -AssemblyName System.Windows.Forms
    [void][System.Windows.Forms.MessageBox]::Show($_.Exception.Message + [Environment]::NewLine + $ticket.file, 'Upgrade requires attention')
  }
  exit 1
}
`.replace('@TICKET@', encoded));
}

export async function readInstall(shell: string, registry: string, directory: string) {
  const inspect = String.raw`
$ErrorActionPreference = 'Stop'
$base = '\SOFTWARE\@KEY@'
foreach ($scope in 'HKLM:', 'HKCU:') {
  $path = $scope + $base
  if (Test-Path -LiteralPath $path) {
    $value = Get-ItemProperty -LiteralPath $path
    if ($value.InstallLocation -eq $env:TPV_CURRENT_DIRECTORY) {
      [ordered]@{global=($scope -eq 'HKLM:'); path=($value.KaraBoothAddCli -ne 0); api=($value.KaraBoothEnableApi -ne 0)} | ConvertTo-Json -Compress
      exit 0
    }
  }
}
exit 1
`.replace('@KEY@', registry);
  const { stdout } = await promisify(execFile)(shell, ['-NoProfile', '-NonInteractive', '-EncodedCommand', encodePowerShell(inspect)], {
    env: { ...systemModules(shell, process.env), TPV_CURRENT_DIRECTORY: directory }, timeout: 10000, windowsHide: true,
  });
  return JSON.parse(stdout) as { global: boolean; path: boolean; api: boolean };
}
