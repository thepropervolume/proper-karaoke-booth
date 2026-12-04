import { spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  CONTROL_COMPLETION_FILENAMES, CONTROL_COMPLETION_SHELLS, formatControlCompletions, isControlCompletionShell,
  renderControlCompletion, suggestControlCompletions, type ControlCompletionNode,
} from '../../src/control/cli-completion';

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
});
