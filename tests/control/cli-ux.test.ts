import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { runControlCli } from '../../src/control/cli';
import { ControlError } from '../../src/control/protocol';
import { projectProviderSubscriptionStatus } from '../../src/control/provider-status';
import type { KaraFunAccountStatus } from '../../src/domain/karafun';
import type { PartyTymeStatus } from '../../src/domain/partytyme';
import { loadCliConfig } from '../../src/control/cli-config';
import { DEFAULT_SETTINGS } from '../../src/domain/settings';
import { DEFAULT_SHORTCUTS } from '../../src/domain/shortcuts';
import { fixtureAccess, httpControl, privateFixture, serverFixture } from './fixtures';

async function invoke(args: string[], extra: Parameters<typeof runControlCli>[1] = {}) {
  let out = '', err = '';
  const code = await runControlCli(args, { env: {}, out: text => { out += text; }, err: text => { err += text; }, ...extra });
  return { code, out, err };
}

test('context help, version, completions and malformed options are independent of discovery', async () => {
  let calls = 0;
  const fetch = async () => { calls++; throw Error('Host access was unexpected'); };
  const queue = await invoke(['queue', '--help'], { fetch });
  assert.equal(queue.code, 0);
  assert.match(queue.out, /Usage: karabooth-cli queue COMMAND/);
  assert.match(queue.out, /Manage requests|manage requests/);
  assert.doesNotMatch(queue.out, /Read and configure desktop preferences/);
  const leaf = await invoke(['settings', 'set', '-h'], { fetch });
  assert.match(leaf.out, /karabooth-cli settings set KEY VALUE/);
  assert.match(leaf.out, /karabooth-cli settings set hostZoom 110/);
  const version = await invoke(['queue', '--version', '--output', 'json'], { fetch });
  assert.deepEqual(Object.keys(JSON.parse(version.out)), ['version', 'commit', 'buildDate']);
  assert.match(JSON.parse(version.out).version, /^\d+\.\d+\.\d+$/);
  const result = await invoke(['completion', 'powershell'], { fetch });
  assert.match(result.out, /Register-ArgumentCompleter/);
  assert.match((await invoke(['__complete', 'queue', 'pro'], { fetch })).out, /^promote\n$/);
  for (const options of [['--json'], ['-F', 'json'], ['--format', 'json'], ['--format=json'], ['--output', 'json']]) {
    const bad = await invoke([...options, 'queue', 'unknown'], { fetch });
    assert.equal(bad.code, 2);
    assert.equal(bad.out, '');
    assert.equal(JSON.parse(bad.err).error.code, 'invalid-request');
  }
  assert.equal(calls, 0);
});

test('format selection, NO_COLOR and trace separation work against the real local API', async () =>
  serverFixture(async (_server, d, profile) => {
    const base = ['--profile-dir', profile];
    const sample = { pending: [{ id: 'p', title: '\u001b[31mPending' }], upcoming: [{ id: 'q', title: 'Upcoming' }] };
    const local = { access: fixtureAccess };
    const readable = await invoke([...base, 'state', '--verbose'], local);
    assert.equal(readable.code, 0);
    assert.match(readable.out, /Pending/);
    assert.match(readable.out, /Upcoming/);
    assert.doesNotMatch(readable.out, /\u001b/);
    assert.match(readable.err, /GET \/v1\/state -> 200/);
    assert.doesNotMatch(readable.err, /Pending|Upcoming/);
    assert.equal(readable.err.includes(d.token), false);
    const quiet = await invoke([...base, 'state', '--debug', '-q', '-F', 'json'], local);
    assert.equal(quiet.err, '');
    assert.deepEqual(JSON.parse(quiet.out).result, sample);
    const tsv = await invoke([...base, 'state', '--format=tsv'], local);
    assert.match(tsv.out, /pending\t.*Pending/);
    assert.match(tsv.out, /upcoming\t.*Upcoming/);
    assert.match((await invoke([...base, 'state'], { ...local, isTTY: true })).out, /\u001b\[1m/);
    assert.doesNotMatch((await invoke([...base, 'state'], { ...local, isTTY: true, env: { NO_COLOR: '1' } })).out, /\u001b/);
    assert.doesNotMatch((await invoke([...base, 'state', '--no-color'], { ...local, isTTY: true })).out, /\u001b/);
  }, { adapter: {
    getState: () => ({ pending: [{ id: 'p', title: '\u001b[31mPending' }], upcoming: [{ id: 'q', title: 'Upcoming' }] }),
    getSettings: () => DEFAULT_SETTINGS, getShortcuts: () => DEFAULT_SHORTCUTS,
  } }));

test('CLI configuration uses flag, environment, project and user precedence and authenticated endpoints', async () =>
  privateFixture(async root => {
    const appdata = join(root, 'appdata'), project = join(root, 'project');
    await mkdir(join(appdata, 'karabooth'), { recursive: true });
    await mkdir(project);
    await writeFile(join(appdata, 'karabooth', 'config.json'), JSON.stringify({ profileDir: '../user', format: 'tsv' }));
    const context = { env: { APPDATA: appdata }, platform: 'win32' as const, home: root, cwd: project };
    assert.deepEqual(await loadCliConfig({}, context), { profile: join(appdata, 'user'), format: 'tsv', endpoint: undefined });
    await writeFile(join(project, '.karaboothrc'), JSON.stringify({ discovery: 'profiles/control-api.json', format: 'text' }));
    assert.deepEqual(await loadCliConfig({}, context), { profile: join(project, 'profiles'), format: 'text', endpoint: undefined });
    assert.deepEqual(await loadCliConfig({ '-F': 'json' }, { ...context, env: { ...context.env, KARABOOTH_PROFILE_DIR: 'other', KARABOOTH_FORMAT: 'table' } }),
      { profile: join(project, 'other'), format: 'json', endpoint: undefined });
    assert.deepEqual(await loadCliConfig({ '--profile-dir': 'explicit' }, { ...context, env: { ...context.env, KARABOOTH_DISCOVERY: 'other/control-api.json' } }),
      { profile: join(project, 'explicit'), format: 'text', endpoint: undefined });
    await assert.rejects(loadCliConfig({ '--endpoint': 'https://example.test' }, context), /127\.0\.0\.1/);
    assert.equal((await loadCliConfig({ '--endpoint': 'http://127.0.0.1:8111/' }, context)).endpoint, 'http://127.0.0.1:8111');
  }));

test('a mismatched local endpoint never sees the bearer token', async () => serverFixture(async (_server, d, profile) => {
  let calls = 0;
  const response = await invoke(['--profile-dir', profile, '--endpoint', 'http://127.0.0.1:' + (d.port === 8111 ? 8112 : 8111), 'status'],
    { access: fixtureAccess, fetch: async () => { calls++; throw Error(); } });
  assert.equal(response.code, 77);
  assert.match(response.err, /does not match/);
  assert.equal(calls, 0);
}));

test('structured settings CLI reads, explains, sets and toggles through the running adapter', async () => {
  let settings = DEFAULT_SETTINGS;
  await serverFixture(async (_server, _d, profile) => {
    const run = (...args: string[]) => invoke(['--profile-dir', profile, ...args, '--json'], { access: fixtureAccess });
    assert.equal(JSON.parse((await run('settings', 'get', 'appearance')).out).result.value, 'system');
    assert.equal(JSON.parse((await run('settings', 'explain', 'sourceVisibility.youtube')).out).result.definitions[0].togglable, true);
    assert.equal(JSON.parse((await run('settings', 'set', 'appearance', 'day')).out).result.value, 'day');
    assert.equal(JSON.parse((await run('settings', 'toggle', 'showRoomQr')).out).result.value, !DEFAULT_SETTINGS.showRoomQr);
    const protectedValue = await run('settings', 'set', 'localPlaybackControlEnabled', 'true');
    assert.equal(protectedValue.code, 2);
    assert.match(protectedValue.err, /authorization preference in the desktop/);
  }, { adapter: {
    getState: () => ({}), getSettings: () => settings, getShortcuts: () => DEFAULT_SHORTCUTS,
    applySettingsChange: action => {
      const before = settings;
      if (action.key === 'appearance' && action.action === 'set') settings = { ...settings, appearance: action.value as 'day' };
      if (action.key === 'showRoomQr' && action.action === 'toggle') settings = { ...settings, showRoomQr: !settings.showRoomQr };
      return { key: action.key, value: settings[action.key as 'appearance' | 'showRoomQr'], changed: settings !== before };
    },
  } });
});

test('Collections refresh and the original library refresh share one background operation', async () => {
  const operations: unknown[] = [];
  await serverFixture(async (_server, _d, profile) => {
    const run = (...args: string[]) => invoke(['--profile-dir', profile, ...args, '--json'], { access: fixtureAccess });
    for (const group of ['collections', 'library']) {
      assert.match((await invoke([group, 'refresh', '--help'])).out, /Discover metadata.*rescan local files/s);
      assert.equal((await invoke(['__complete', group, 'ref'])).out, group === 'library' ? 'refresh\nrefresh-local\n' : 'refresh\n');
      assert.equal((await run(group, 'refresh', 'unexpected')).code, 2);
      const result = await run(group, 'refresh');
      assert.equal(result.code, 0, result.err);
      assert.equal(JSON.parse(result.out).result.status, 'started');
    }
    assert.equal((await run('library','refresh-local','unexpected')).code, 2);
    assert.equal((await run('library','refresh-local')).code, 0);
    assert.deepEqual(operations, [{ operation: 'library.refresh' }, { operation: 'library.refresh' }, {operation:'library.refresh-local'}]);
  }, { adapter: {
    getState: () => ({}), getSettings: () => DEFAULT_SETTINGS, getShortcuts: () => DEFAULT_SHORTCUTS,
    applyOperation: operation => { operations.push(operation); return { status: 'started' }; },
  } });
});

test('desktop operations keep playback opt-in separate and reject arbitrary or malformed commands', async () => {
  let playback = false;
  const operations: unknown[] = [];
  await serverFixture(async (_server, d, profile) => {
    const run = (...args: string[]) => invoke(['--profile-dir', profile, ...args, '--json'], { access: fixtureAccess });
    const post = (value: unknown, anonymous = false) => httpControl(d, '/v1/operations', {
      method: 'POST', anonymous, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(value),
    });
    assert.equal((await run('playback', 'status')).code, 0);
    assert.equal((await run('playback', 'play')).code, 69);
    assert.equal((await post({ operation: 'playback.play' })).status, 501);
    assert.equal((await post({ operation: 'cache.status' }, true)).status, 401);
    assert.equal((await post({ operation: 'execute', path: '/tmp/untrusted' })).status, 400);
    assert.equal((await post({ operation: 'playback.play', extra: true })).status, 400);
    assert.equal((await run('shortcuts', 'set', 'stop', 'Alt+Shift+KeyZ')).code, 0);
    playback = true;
    assert.equal((await run('playback', 'play', 'version-01')).code, 0);
    assert.equal((await run('tempo', 'set', '94', '--generation', 'gen-01')).code, 0);
    assert.equal((await run('tempo', 'set', '94.5')).code, 2);
    assert.equal((await run('singers', 'list', '--page', '1')).code, 0);
    assert.deepEqual(operations, [
      { operation: 'playback.status' },
      { operation: 'shortcuts.set', action: 'stop', bindings: ['Alt+Shift+KeyZ'] },
      { operation: 'playback.play', versionId: 'version-01' },
      { operation: 'tempo.set', value: 94, generation: 'gen-01' },
      { operation: 'singers.list', page: 1 },
    ]);
  }, { adapter: {
    getState: () => ({}), getSettings: () => DEFAULT_SETTINGS, getShortcuts: () => DEFAULT_SHORTCUTS,
    isQueueControlEnabled: () => true, isPlaybackControlEnabled: () => playback,
    applyOperation: operation => { operations.push(operation); return { ok: true }; },
  } });
});

test('provider status is a read-only local view of sign-in, subscription evidence and storage', async () => {
  const account = { state: 'connected' as const, revision: 7, persistence: 'memory-only' as const,
    message: 'Private synthetic account detail', accountId: 'synthetic-private-provider-id' };
  let karaFun: KaraFunAccountStatus | undefined = { ...account, subscription: 'active' };
  let partyTyme: PartyTymeStatus | undefined = { ...account, premium: false, subscription: 'inactive' };
  const storage = {
    dropbox: { state: 'connected', folderSelected: true },
    googleDrive: { supported: true, connected: true, indexedTracks: 14 },
    ftp: { supported: true, connected: false, indexedTracks: 0 },
    singa: { mode: 'retired', savedTracks: 2 },
  };
  const operations: string[] = [];
  const help = await invoke(['providers', 'status', '--help']);
  assert.equal(help.code, 0);
  assert.match(help.out, /sign-in and subscription status/);

  await serverFixture(async (_server, d, profile) => {
    const run = (...args: string[]) => invoke(['--profile-dir', profile, 'providers', ...args, '--json'], { access: fixtureAccess });
    assert.equal((await httpControl(d, '/v1/operations', {
      method: 'POST', anonymous: true, headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ operation: 'providers.status' }),
    })).status, 401);

    const verified = await run('status');
    assert.equal(verified.code, 0);
    assert.deepEqual(JSON.parse(verified.out).result, {
      karaFun: { state: 'connected', subscription: 'active' },
      partyTyme: { state: 'connected', subscription: 'inactive', premium: false },
      ...storage,
    });

    karaFun = { ...account, state: 'expired', subscription: 'active' };
    partyTyme = { ...account, premium: false };
    const unknown = await run();
    assert.equal(unknown.code, 0);
    assert.deepEqual(JSON.parse(unknown.out).result, {
      karaFun: { state: 'expired', subscription: 'unknown' },
      partyTyme: { state: 'connected', subscription: 'unknown', premium: false },
      ...storage,
    });
    assert.deepEqual(operations, ['providers.status', 'providers.status']);
  }, { adapter: {
    getState: () => ({}), getSettings: () => DEFAULT_SETTINGS, getShortcuts: () => DEFAULT_SHORTCUTS,
    isQueueControlEnabled: () => false, isPlaybackControlEnabled: () => false,
    applyOperation: ({ operation }) => {
      operations.push(operation);
      return { ...projectProviderSubscriptionStatus(karaFun, partyTyme), ...storage };
    },
  } });

  assert.deepEqual(projectProviderSubscriptionStatus(undefined, undefined), {
    karaFun: { state: 'unavailable', subscription: 'unknown' },
    partyTyme: { state: 'unavailable', subscription: 'unknown', premium: false },
  });
});

test('bumper status and commands follow the playback control opt-in', async () => {
  assert.match((await invoke(['bumper', '--help'])).out, /Usage: karabooth-cli bumper COMMAND/);
  assert.equal((await invoke(['__complete', 'bumper', 't'])).out, 'toggle\n');
  let playback = false;
  const operations: string[] = [];
  await serverFixture(async (_server, d, profile) => {
    const run = (...args: string[]) => invoke(['--profile-dir', profile, ...args, '--json'], { access: fixtureAccess });
    const capabilities = async () => JSON.parse((await run('capabilities')).out).result.operations as string[];
    assert.ok((await capabilities()).includes('bumper.status'));
    assert.ok(!(await capabilities()).includes('bumper.on'));
    assert.equal((await run('bumper')).code, 0);
    for (const action of ['on', 'off', 'toggle']) assert.equal((await run('bumper', action)).code, 69);
    assert.deepEqual(operations, ['bumper.status']);
    playback = true;
    assert.ok((await capabilities()).includes('bumper.on'));
    for (const action of ['on', 'off', 'toggle']) assert.equal((await run('bumper', action)).code, 0);
    assert.deepEqual(operations, ['bumper.status', 'bumper.on', 'bumper.off', 'bumper.toggle']);
    assert.equal((await httpControl(d, '/v1/operations', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ operation: 'bumper.on', trackId: 'unexpected' }),
    })).status, 400);
  }, { adapter: {
    getState: () => ({}), getSettings: () => DEFAULT_SETTINGS, getShortcuts: () => DEFAULT_SHORTCUTS,
    isPlaybackControlEnabled: () => playback,
    applyOperation: ({ operation }) => { operations.push(operation); return { ok: true }; },
  } });
});

test('quit is authenticated, rejects a busy host, and defers shutdown until it can reply', { timeout: 10_000 }, async () => {
  let busy = true;
  let prepared = 0;
  let finishQuit!: () => void;
  const quitFinished = new Promise<void>(resolve => { finishQuit = resolve; });
  await serverFixture(async (_server, d, profile) => {
    const run = (...args: string[]) => invoke(['--profile-dir', profile, ...args, '--json'], { access: fixtureAccess });
    const post = (body: unknown, anonymous = false) => httpControl(d, '/v1/operations', {
      method: 'POST', anonymous, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    assert.ok(JSON.parse((await run('capabilities')).out).result.operations.includes('app.quit'));
    assert.equal((await post({ operation: 'app.quit' }, true)).status, 401);
    assert.equal((await post({ operation: 'app.quit', force: true })).status, 400);
    assert.equal(prepared, 0);
    assert.equal((await run('quit')).code, 75);
    assert.equal(prepared, 1);
    busy = false;
    const reply = await run('quit');
    assert.equal(reply.code, 0);
    assert.equal(reply.err, '');
    assert.equal(JSON.parse(reply.out).result.phase, 'quit-requested');
    await quitFinished;
    assert.equal(prepared, 2);
  }, { adapter: {
    getState: () => ({}), getSettings: () => DEFAULT_SETTINGS, getShortcuts: () => DEFAULT_SHORTCUTS,
    prepareQuit: signal => {
      assert.equal(signal.aborted, false);
      prepared++;
      if (busy) throw new ControlError('busy', 'End the current show before closing KaraBooth.');
      return finishQuit;
    },
  } });
});

test('CLI upgrade checks, waits for the download, and hands off one exact version', { timeout: 10_000 }, async () => {
  let phase = 'idle';
  let busy = true;
  const operations: string[] = [];
  let accepted = 0;
  let completeHandoff!: () => void;
  const handedOff = new Promise<void>(resolve => { completeHandoff = resolve; });
  await serverFixture(async (_server, d, profile) => {
    const run = (...args: string[]) => invoke(['--profile-dir', profile, ...args, '--json'], { access: fixtureAccess });
    const post = (body: unknown, anonymous = false) => httpControl(d, '/v1/operations', {
      method: 'POST', anonymous, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    assert.equal((await post({ operation: 'update.install', version: '0.10.39' }, true)).status, 401);
    assert.equal((await post({ operation: 'update.install', version: '0.10.39', path: 'unknown.exe' })).status, 400);
    assert.equal((await post({ operation: 'update.install', version: '0.10.40' })).status, 429);
    assert.equal(accepted, 0);
    assert.equal((await run('upgrade')).code, 75);
    assert.equal(accepted, 0);
    busy = false;
    operations.length = 0;
    const install = await run('update', 'install');
    assert.equal(install.code, 0);
    assert.equal(install.err, '');
    assert.equal(JSON.parse(install.out).result.phase, 'install-requested');
    assert.equal(JSON.parse(install.out).result.version, '0.10.39');
    await handedOff;
    assert.equal(accepted, 1);
    assert.deepEqual(operations, ['update.check', 'update.status', 'update.download', 'update.status']);
  }, { adapter: {
    getState: () => ({}), getSettings: () => DEFAULT_SETTINGS, getShortcuts: () => DEFAULT_SHORTCUTS,
    applyOperation: ({ operation }) => {
      operations.push(operation);
      if (operation === 'update.check') phase = 'checking-release';
      if (operation === 'update.download') phase = 'checking-package';
      if (operation === 'update.status') phase = phase === 'checking-release' ? 'available' : 'downloaded';
      return { phase: phase.startsWith('checking') ? 'checking' : phase, version: '0.10.39', installable: true };
    },
    prepareDesktopUpgrade: version => {
      if (busy || phase !== 'downloaded' || version !== '0.10.39') throw new ControlError('busy', 'Finish the show or prepare the requested version.');
      return () => { accepted++; completeHandoff(); };
    },
  } });
});

test('CLI upgrade reports a current version and leaves portable ZIP installation to the user', async () => {
  let portable = false;
  const operations: string[] = [];
  await serverFixture(async (_server, _d, profile) => {
    const run = () => invoke(['--profile-dir', profile, 'upgrade', '--json'], { access: fixtureAccess });
    const current = await run();
    assert.equal(current.code, 0);
    assert.equal(JSON.parse(current.out).result.phase, 'current');
    portable = true;
    const zip = await run();
    assert.equal(zip.code, 69);
    assert.match(zip.err, /verified portable ZIP/);
    assert.deepEqual(operations, ['update.check', 'update.check']);
  }, { adapter: {
    getState: () => ({}), getSettings: () => DEFAULT_SETTINGS, getShortcuts: () => DEFAULT_SHORTCUTS,
    applyOperation: ({ operation }) => {
      operations.push(operation);
      return portable ? { phase: 'available', version: '0.10.39', installable: false } : { phase: 'current' };
    },
    prepareDesktopUpgrade: () => { throw new Error('Install should never be requested'); },
  } });
});
