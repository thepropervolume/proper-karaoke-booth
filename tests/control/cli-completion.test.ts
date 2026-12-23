import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { renderShellCompletion } from '@thepropervolume/karaoke-core/shell-completion';
import {
  CONTROL_COMPLETION_FILENAMES, CONTROL_COMPLETION_SHELLS, formatControlCompletions, isControlCompletionShell,
  renderControlCompletion, suggestControlCompletions, type ControlCompletionNode,
} from '../../src/control/cli-completion';

import { runControlCli } from '../../src/control/cli';
import { installControlCompletion, resolveCompletionShell } from '../../src/control/cli-completion-install';

const grammar: ControlCompletionNode = {
  options: [
    { names: ['--format', '--output', '-F'], value: ['json', 'table', 'text'] },
    { names: ['--profile-dir'], value: 'directory' },
    { names: ['--discovery'], value: 'file' },
    { names: ['--quiet', '-q'] },
    { names: ['--verbose'], repeatable: true },
  ],
  commands: {
    completion: { arguments: [CONTROL_COMPLETION_SHELLS] },
    library: { defaultAction: 'search', implicitOperands: true, commands: {
      list: {},
      search: { arity: [0, 1], options: [{ names: ['--cursor'], value: [] }] },
    } },
    room: { defaultAction: 'status', commands: { status: {}, start: { arity: [0, 1] }, stop: {}, toggle: {} } },
    queue: { commands: { command: { arguments: [['-']] }, list: {} } },
    settings: { defaultAction: 'list', commands: {
      list: { options: [{ names: ['--include-private-paths'] }] },
      get: { arguments: [['audio.volume', 'theme']] },
      set: { arguments: [['audio.volume', 'theme'], null], options: [{ names: ['--dry-run'] }] },
    } },
  },
};

test('completion picks the nested command and positional value at the cursor', () => {
  const complete = (...words: string[]) => formatControlCompletions(grammar, words);
  assert.equal(complete('ro'), 'room\n');
  assert.equal(complete('room', 'st'), 'status\nstart\nstop\n');
  assert.equal(complete('queue', 'command', '-').split('\n').includes('-'), true);
  assert.equal(complete('completion', 'p'), 'powershell\n');
  assert.equal(complete('settings', 'get', 'audio.'), 'audio.volume\n');
  assert.equal(complete('library', 'search', 'artist', 'room', ''), '');
  assert.equal(complete('unknown', ''), '');
});

test('completion keeps global options and consumes their values without treating values as commands', () => {
  const complete = (...words: string[]) => formatControlCompletions(grammar, words);
  assert.equal(complete('room', '-F', 't'), 'table\ntext\n');
  assert.equal(complete('--discovery', 'file with spaces.json', 'room', 'to'), 'toggle\n');
  assert.equal(complete('--format', 'json', 'settings', 'set', '--f'), '');
  assert.equal(complete('--format', 'json', 'settings', 'set', '--dry'), '--dry-run\n');
  assert.equal(complete('--quiet', '-q'), '');
  assert.equal(complete('--verbose', 'room', '--verb'), '--verbose\n');
  assert.equal(complete('room', '--dry'), '');
});

test('completion handles inline options, implicit actions, free operands and the end of options', () => {
  const complete = (...words: string[]) => formatControlCompletions(grammar, words);
  assert.equal(complete('--format=json', 'ro'), 'room\n');
  assert.equal(complete('--format=json', '--ou'), '');
  assert.equal(complete('--format=j'), '--format=json\n');
  assert.equal(complete('room', 'start', '-F=t'), '-F=table\n-F=text\n');
  assert.equal(complete('--profile-dir=Unfinished'), '@directory=--profile-dir=\n');
  assert.equal(complete('--discovery=some file.json', 'ro'), 'room\n');
  assert.equal(complete('--discovery=Unfinished'), '@file=--discovery=\n');
  assert.equal(complete('--quiet=false', 'ro'), '');
  assert.equal(complete('settings', '--include'), '--include-private-paths\n');
  assert.equal(complete('settings', '--include-private-paths', '--include'), '');
  assert.equal(complete('library', 'The song', '--cur'), '--cursor\n');
  assert.equal(complete('room', 'start', 'my-room', '--ou'), '--output\n');
  assert.equal(complete('room', 'my-room', '--ou'), '');
  assert.equal(complete('--', 'ro'), 'room\n');
  assert.equal(complete('library', '--', '-Song', '--out'), '');
  assert.equal(complete('queue', 'command', '--', '-'), '-\n');
});

test('completion preserves empty cursor words and delegates safe file and directory paths to the shell', () => {
  const complete = (...words: string[]) => formatControlCompletions(grammar, words);
  assert.equal(complete('room', '@cursor='), complete('room', ''));
  assert.equal(complete('!--not-a-command', '@cursor='), '');
  assert.equal(complete('--profile-dir', '@cursor=C:\\Users\\A Space'), '@directory\n');
  assert.equal(complete('settings', 'get', '--discovery', '@cursor='), '@file\n');
  assert.deepEqual(suggestControlCompletions({ arguments: ['file'] }, ['part']), { kind: 'file' });
  assert.equal(complete('room', '@cursor=st'), 'status\nstart\nstop\n');
  assert.equal(formatControlCompletions({ arguments: [['legit', "bad;Write-Output", 'bad\nline', '@file', 'legit']] }, ['']), 'legit\n');
});

test('all supported adapters register the canonical CLI and call the local completion engine', () => {
  assert.deepEqual(Object.values(CONTROL_COMPLETION_FILENAMES),
    ['karabooth-cli.bash', '_karabooth-cli', 'karabooth-cli.fish', 'karabooth-cli.ps1']);
  for (const shell of CONTROL_COMPLETION_SHELLS) {
    assert(isControlCompletionShell(shell));
    const script = renderControlCompletion(shell);
    assert.match(script, /Generated by karabooth-cli completion/);
    assert.match(script, /__complete/);
    assert.match(script, /@cursor=/);
    assert.doesNotMatch(script, /https?:\/\/|control-api\.json|Invoke-Expression|\beval\b/);
    assert.equal(script.endsWith('\n'), true);
  }
  assert.equal(isControlCompletionShell('cmd'), false);
  assert.equal(isControlCompletionShell(null), false);
});

const executable = (shell: string) => process.platform !== 'win32' && spawnSync(shell, ['--version']).status === 0;
for (const shell of ['bash', 'zsh', 'fish'] as const) {
  test(`${shell} parses its generated script`, { skip: !executable(shell) }, () => {
    const parsed = spawnSync(shell, ['-n'], { input: renderControlCompletion(shell), encoding: 'utf8' });
    assert.equal(parsed.status, 0, parsed.stderr);
  });
}

test('PowerShell parses its generated script', { skip: spawnSync('pwsh', ['-NoProfile', '-Version']).status !== 0 }, () => {
  const parsed = spawnSync('pwsh', ['-NoProfile', '-NonInteractive', '-Command',
    '$script=[Console]::In.ReadToEnd(); $tokens=$null; $errors=$null; $null=[System.Management.Automation.Language.Parser]::ParseInput($script,[ref]$tokens,[ref]$errors); if ($errors) { $errors | Out-String | Write-Error; exit 1 }'],
  { input: renderControlCompletion('powershell'), encoding: 'utf8' });
  assert.equal(parsed.status, 0, parsed.stderr);
  const loaded = spawnSync('pwsh', ['-NoProfile', '-NonInteractive', '-Command',
    '. ([ScriptBlock]::Create([Console]::In.ReadToEnd())); [Console]::Write($env:TPV_COMPLETION_KARABOOTH_CLI)'],
  { input: renderControlCompletion('powershell'), encoding: 'utf8' });
  assert.equal(loaded.status, 0, loaded.stderr);
  assert.match(loaded.stdout.trim(), /^v1:powershell:[a-f0-9]{64}$/);
});

test('help reports stale loaded or installed completions without changing files or connecting to the desktop', async t => {
  const home = await mkdtemp(join(tmpdir(), 'karabooth-completion-help-'));
  t.after(() => rm(home, { recursive: true, force: true }));
  const options = { home, env: { APPDATA: home }, platform: 'win32' as const };
  const shell = 'powershell';
  const installed = await installControlCompletion(shell, options);
  const current = renderControlCompletion(shell);
  const stamp = (script: string) => /'(v1:[a-z]+:[a-f0-9]{64})'\n$/.exec(script)?.[1];
  const invoke = async (args: string[], version?: string) => {
    const output: string[] = [], errors: string[] = [];
    const code = await runControlCli(args, { ...options,
      env: { ...options.env, TPV_COMPLETION_KARABOOTH_CLI: version },
      out: value => output.push(value), err: value => errors.push(value),
      fetch: async () => assert.fail('Help must not contact the desktop.'),
    });
    assert.equal(code, 0);
    return { stdout: output.join(''), stderr: errors.join('') };
  };
  const fresh = await invoke(['upgrade', '--help'], stamp(current));
  assert.equal(fresh.stderr, '');
  const old = renderShellCompletion(shell, { commandName: 'karabooth-cli' });
  const loaded = await invoke(['upgrade', '--help'], stamp(old));
  assert.equal(loaded.stdout, fresh.stdout);
  assert.match(loaded.stderr, /out of date.*completion generate powershell/);
  assert.equal((await invoke(['upgrade', '--help', '--quiet'], stamp(old))).stderr, '');
  const original = current.replace(/[^\n]+\n$/, '');
  await writeFile(installed.path, original);
  assert.match((await invoke(['--help'])).stderr, /out of date.*completion install powershell/);
  assert.equal(await readFile(installed.path, 'utf8'), original);
  await writeFile(installed.path, '# my own script');
  assert.equal((await invoke(['--help'])).stderr, '');
  assert.equal(await readFile(installed.path, 'utf8'), '# my own script');
});

test('the real CLI generates with both spellings and offers the new actions in completion', async () => {
  const invoke = async (args: string[]) => {
    const output: string[] = [], errors: string[] = [];
    const code = await runControlCli(args, { out: value => output.push(value), err: value => errors.push(value),
      env: { SHELL: '/bin/bash' }, parentShell: async () => 'fish' });
    return { code, stdout: output.join(''), stderr: errors.join('') };
  };
  for (const args of [['completion', 'fish'], ['completion', 'generate', 'fish'], ['completion'], ['completion', 'generate']]) {
    const result = await invoke(args);
    assert.deepEqual(result, { code: 0, stdout: renderControlCompletion('fish'), stderr: '' });
  }
  assert.match((await invoke(['completion', '--help'])).stdout, /install/);
  assert.match((await invoke(['completion', 'install', '--help'])).stdout, /Install a shell completion script/);
  const suggestions = (await invoke(['__complete', 'completion', '@cursor='])).stdout.split('\n');
  for (const token of ['generate', 'install', 'bash', 'fish']) assert.ok(suggestions.includes(token));
  assert.equal((await invoke(['__complete', 'completion', 'install', '@cursor=po'])).stdout, 'powershell\n');
  assert.equal((await invoke(['completion', 'cmd'])).code, 2);
});

test('shell selection prefers an identified parent and prompts for an explicit shell when ambiguous', async () => {
  const env = { SHELL: '/bin/zsh' };
  assert.equal(await resolveCompletionShell(undefined, { env, platform: 'win32', parentShell: async () => 'pwsh.exe' }), 'powershell');
  assert.equal(await resolveCompletionShell(undefined, { env, platform: 'darwin', parentShell: async () => '' }), 'zsh');
  assert.equal(await resolveCompletionShell('pwsh', { env: {}, platform: 'win32' }), 'powershell');
  await assert.rejects(resolveCompletionShell(undefined, { env, platform: 'win32', parentShell: async () => 'cmd.exe' }), /Choose bash/);
  await assert.rejects(resolveCompletionShell(undefined, { env: {}, platform: 'linux', parentShell: async () => '' }), /completion --help/);
});

test('install puts each adapter in its user directory and preserves concurrent and existing files', async () => {
  const home = await mkdtemp(join(tmpdir(), 'karabooth-completion-'));
  try {
    const env = { APPDATA: join(home, 'App Data'), XDG_CONFIG_HOME: join(home, 'config'), XDG_DATA_HOME: join(home, 'data') };
    const options = { home, env, platform: 'win32' as const };
    const bash = await installControlCompletion('bash', options);
    assert.equal(bash.path, join(env.XDG_DATA_HOME, 'bash-completion', 'completions', 'karabooth-cli'));
    assert.match(bash.activation!, /^source /);
    const fish = await installControlCompletion('fish', options);
    assert.equal(fish.path, join(env.XDG_CONFIG_HOME, 'fish', 'completions', 'karabooth-cli.fish'));
    assert.equal(fish.activation, null);
    const zsh = await installControlCompletion('zsh', options);
    assert.equal(zsh.path, join(env.APPDATA, 'karabooth', 'completions', '_karabooth-cli'));
    const both = await Promise.all([installControlCompletion('powershell', options), installControlCompletion('powershell', options)]);
    const installed = both[0];
    assert.equal(both.filter(item => !item.unchanged).length, 1);
    assert.equal(installed.path, join(env.APPDATA, 'karabooth', 'completions', 'karabooth-cli.ps1'));
    assert.equal(await readFile(installed.path, 'utf8'), renderControlCompletion('powershell'));
    assert.deepEqual((await readdir(join(env.APPDATA, 'karabooth', 'completions'))).sort(), ['_karabooth-cli', 'karabooth-cli.ps1']);
    await writeFile(installed.path, '# my own completion');
    const errors: string[] = [];
    assert.equal(await runControlCli(['completion','install','powershell'], {
      ...options, out: () => assert.fail('Could not install over an existing script.'), err: value => errors.push(value),
    }), 77);
    assert.match(errors.join(''), /already exists/);
    assert.equal(await readFile(installed.path, 'utf8'), '# my own completion');
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});
