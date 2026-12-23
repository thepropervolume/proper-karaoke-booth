import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { bundledDesktop, closedDesktopUpdate, desktopProcessIds, windowsUpgradeCommand } from '../../src/control/closed-desktop-update';
import { runControlCli } from '../../src/control/cli';
import { CONTROL_DISCOVERY_NAME } from '../../src/control/protocol';
import { fixtureAccess, privateFixture, serverFixture } from './fixtures';

test('only a bundled Electron CLI can target the matching desktop installation', () =>
  privateFixture(async root => {
    const resources = join(root, 'resources'), entry = join(resources, 'control', 'cli.cjs');
    const executable = join(root, 'proper-karaoke-booth.exe');
    await mkdir(join(resources, 'control'), { recursive: true });
    await writeFile(entry, '');
    const runtime = { platform: 'win32' as const, executable, resources, entry, electron: '45.2.3' };
    assert.equal(await bundledDesktop({ ...runtime, electron: undefined }), undefined);
    const unrelated = join(root, 'cli.cjs');
    await writeFile(unrelated, '');
    assert.equal(await bundledDesktop({ ...runtime, entry: unrelated }), undefined);
    assert.deepEqual(await bundledDesktop(runtime), { kind: 'zip', installable: false });
    await writeFile(join(resources, 'tpv-booth-installed'), '');
    assert.deepEqual(await bundledDesktop(runtime), { kind: 'nsis', installable: true });
  }));

test('Monterey bundled CLI keeps every closed-host update action manual', t =>
  privateFixture(async root => {
    t.mock.method(globalThis, 'fetch', () => assert.fail('a Monterey update must never contact the regular release feed'));
    const resources = join(root, 'Resources'), entry = join(resources, 'control', 'cli.cjs');
    const executable = join(root, 'proper-karaoke-booth');
    await mkdir(join(resources, 'control'), { recursive: true });
    await writeFile(entry, '');
    await writeFile(executable, '');
    const runtime = { platform: 'darwin' as const, executable, resources, entry, electron: '43.9.2' };
    assert.deepEqual(await bundledDesktop(runtime), { manualUpdates: true });
    for (const action of ['status', 'check', 'download', 'install'] as const) {
      const status = await closedDesktopUpdate(action, '1.2.0', undefined, runtime);
      assert.deepEqual(status, { phase: 'unavailable', version: '1.2.0', installable: false,
        message: 'The Monterey edition uses manual downloads from KaraBooth’s GitHub Releases.' });
    }
    const modern = { ...runtime, electron: '45.2.3' };
    assert.deepEqual(await bundledDesktop(modern), { kind: 'pkg', installable: false });
    assert.equal((await closedDesktopUpdate('status', '1.2.0', undefined, modern)).phase, 'idle');
  }));

test('the Windows handoff waits for the wrappers, checks active hosts and verifies the exact installer again', () => {
  const path = "C:\\Test files\\a'b; installer.exe", digest = 'a'.repeat(64);
  const script = Buffer.from(windowsUpgradeCommand(path, digest, 23, 45), 'base64').toString('utf16le');
  const argument = /FromBase64String\('([^']+)'\)/.exec(script)?.[1];
  assert.ok(argument);
  assert.deepEqual(JSON.parse(Buffer.from(argument, 'base64').toString('utf8')), { path, digest, cliPid: 23, parentPid: 45 });
  assert.doesNotMatch(script, /Stop-Process|TaskKill|-ArgumentList/);
  assert.match(script, /WaitForExit[\s\S]*Get-Process -Name proper-karaoke-booth[\s\S]*Get-FileHash -LiteralPath[\s\S]*Start-Process -FilePath/);
  assert.deepEqual(desktopProcessIds('123\r\n 767\r\n', 'win32'), [123, 767]);
  assert.deepEqual(desktopProcessIds('15 /opt/proper-karaoke-booth/proper-karaoke-booth\n16 proper-karaoke-\n17 unrelated', 'linux'), [15, 16]);
});

async function run(profile: string, args: string[], io: Parameters<typeof runControlCli>[1]) {
  let output = '', error = '';
  const code = await runControlCli(['--profile-dir', profile, '--json', ...args], {
    env: {}, access: fixtureAccess, out: part => { output += part; }, err: part => { error += part; }, ...io,
  });
  return { code, output, error };
}

test('closed-host commands use offline updates, while explicit endpoints and unsafe discovery never fall back', () =>
  privateFixture(async profile => {
    const actions: string[] = [];
    const io: Parameters<typeof runControlCli>[1] = { offlineUpdate: async (action, version) => {
      actions.push(action);
      return { phase: 'current', version, message: 'KaraBooth is already up to date.' };
    } };
    for (const args of [['upgrade'], ['update', 'check'], ['update', 'download'], ['update', 'status']]) {
      const reply = await run(profile, args, io);
      assert.equal(reply.error, '');
      assert.equal(JSON.parse(reply.output).result.phase, 'current');
    }
    assert.equal(JSON.parse((await run(profile, ['status'], io)).error).error.code, 'not-running');
    assert.equal(JSON.parse((await run(profile, ['--endpoint', 'http://127.0.0.1:12345', 'upgrade'], io)).error).error.code, 'not-running');
    await writeFile(join(profile, CONTROL_DISCOVERY_NAME), 'invalid discovery');
    assert.equal(JSON.parse((await run(profile, ['upgrade'], io)).error).error.code, 'unsafe-discovery');
    assert.deepEqual(actions, ['install', 'check', 'download', 'status']);
  }));

test('an unreachable running host does not fall back to installing behind it', () =>
  serverFixture(async (_server, _discovery, profile) => {
    const reply = await run(profile, ['upgrade'], {
      fetch: async () => { throw new Error('listener not reachable'); },
      offlineUpdate: async () => { assert.fail('offline installer must not run'); },
    });
    assert.equal(JSON.parse(reply.error).error.code, 'unavailable');
  }));
