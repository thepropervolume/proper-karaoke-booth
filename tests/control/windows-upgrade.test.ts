import assert from 'node:assert/strict';
import { test } from 'node:test';
import { win32 } from 'node:path';
import { tmpdir } from 'node:os';
import { encodePowerShell, planSetup, startSetup, windowsInstallerCommand, type Setup } from '../../src/control/windows-upgrade';

const installed: Setup = {
  global: true, location: 'D:\\Show Tools\\Booth', folder: 'Booth',
  choices: [
    { key: 'path', label: 'Add to PATH?', current: false, initial: true },
    { key: 'share', label: 'Share activity?', current: true, initial: false },
  ],
};
const env = { ProgramW6432: 'C:\\Program Files', LOCALAPPDATA: 'C:\\Local' };

test('Enter keeps each installed value and invalid yes/no input is asked again', async () => {
  const replies = ['', '', '', 'maybe', '', ''];
  const plan = await planSetup(installed, {}, async () => replies.shift()!, env);
  assert.equal(replies.length, 1);
  assert.deepEqual(plan, { global: true, location: installed.location, values: { path: false, share: true } });
  const answers = ['no', '', 'Y', 'n'];
  assert.deepEqual(await planSetup(installed, {}, async () => answers.shift()!, env), {
    global: false, location: 'C:\\Local\\Programs\\Booth', values: { path: true, share: false },
  });
});

test('presets never prompt and explicit choices win without changing other defaults', async () => {
  const ask = async () => assert.fail('unexpected prompt');
  for (const mode of ['yes-to-all','no-to-all']) {
    const checked = mode === 'yes-to-all';
    assert.deepEqual((await planSetup(installed, { [mode]: true }, ask, env)).values, { path: checked, share: checked });
  }
  assert.deepEqual(await planSetup(installed, { 'no-changes': true }, ask, env),
    { global: true, location: installed.location, values: { path: false, share: true } });
  assert.deepEqual(await planSetup(installed, { 'use-defaults': true }, ask, env),
    { global: true, location: 'C:\\Program Files\\Booth', values: { path: true, share: false } });
  assert.deepEqual(await planSetup(installed, { 'yes-to-all': true, 'no-share': true, local: true, destination: 'E:\\My app' }, ask, env),
    { global: false, location: 'E:\\My app', values: { path: true, share: false } });
});

test('reject conflicting flags, root folders, argument injection and ambiguous paths', async () => {
  for (const options of [{global:true,local:true}, {'yes-to-all':true,'use-defaults':true}, {path:true,'no-path':true},
    ...['.', 'C:\\', 'C:\\bad\\..\\bin', 'C:\\bad" /S', 'C:\\a\nB', 'C:\\users\\NUL', '\\\\server\\share'].map(location => ({ location }))])
    await assert.rejects(planSetup(installed, options));
  const blocked = { ...installed, choices: [{...installed.choices[1], current:null}] };
  assert.deepEqual((await planSetup(blocked, { 'no-changes':true })).values, {});
  await assert.rejects(planSetup(blocked, { 'yes-to-all':true }), /Cannot safely/);
});

test('installer verifies the sealed file before launch, then checks version before cleanup', async () => {
  const ticket = { file: "C:\\Test folder\\a'b;&.exe", sha256: 'a'.repeat(64), version: '1.5.1', cliPid: 1,
    launcherPid: 2, plan: await planSetup(installed, {}), exe: 'app.exe', registry: 'fixture', notify: false, desktopNames: ['app'], after: [] };
  const script = Buffer.from(windowsInstallerCommand(ticket), 'base64').toString('utf16le');
  assert.ok(!script.includes(ticket.file));
  assert.deepEqual(JSON.parse(Buffer.from(/FromBase64String\('([^']+)'\)/.exec(script)![1], 'base64').toString()), ticket);
  assert.match(script, /Get-FileHash -LiteralPath[\s\S]+Start-Process -FilePath[\s\S]+STARTED [\s\S]+WaitForExit\(\)[\s\S]+DisplayVersion[\s\S]+Remove-Item -LiteralPath/);
  assert.doesNotMatch(script, /Stop-Process|TaskKill|Invoke-Expression|Remove-Item.*-Recurse/i);
});

test('Windows worker cannot silently succeed on exit 0 without a Setup PID', {skip:process.platform !== 'win32'}, async () => {
  const shell = win32.join(process.env.SystemRoot!, 'System32/WindowsPowerShell/v1.0/powershell.exe');
  const execute = (script: string) => startSetup(shell, encodePowerShell(script), tmpdir(), { ...process.env, PSModulePath: 'C:\\Missing' });
  await assert.rejects(execute('exit 0'), /did not start/);
  await assert.rejects(execute('exit 1'), /did not start/);
  assert.equal(await execute("if (Get-Command Get-FileHash) { [Console]::Out.WriteLine('STARTED 1234') }"), 1234);
});
