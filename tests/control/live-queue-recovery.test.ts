import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runControlCli } from '../../src/control/cli';
import { parseControlRoomAction, projectControlRoom } from '../../src/control/room';
import { controlSettingsPatch, controlSettingsResult } from '../../src/control/settings';
import { DEFAULT_SETTINGS, type Settings } from '../../src/domain/settings';
import { DEFAULT_SHORTCUTS } from '../../src/domain/shortcuts';
import { applySettingsPatch } from '../../src/main/settings-patch';
import { fixtureAccess, serverFixture } from './fixtures';

test('Live Queue settings get, explain, set and toggle use the authenticated CLI preference path', async () => {
  let current: Settings = structuredClone(DEFAULT_SETTINGS);
  await serverFixture(async (_server, _discovery, profile) => {
    const invoke = async (...args: string[]) => {
      let out = '', err = '';
      const code = await runControlCli(['--profile-dir', profile, ...args, '--json'], {
        env: {}, access: fixtureAccess, out: text => { out += text; }, err: text => { err += text; },
      });
      assert.equal(code, 0, err);
      return JSON.parse(out).result;
    };
    for (const key of ['autoEnableLiveQueue', 'smartLiveQueueRecovery']) {
      assert.equal((await invoke('settings', 'get', key)).value, false);
      const definition = (await invoke('settings', 'explain', key)).definitions[0];
      assert.equal(definition.defaultValue, false);
      assert.equal(definition.type, 'boolean');
      assert.equal(definition.togglable, true);
      assert.equal((await invoke('settings', 'set', key, 'true')).value, true);
      assert.equal((await invoke('settings', 'toggle', key)).value, false);
    }
  }, { adapter: {
    getState: () => ({}), getSettings: () => current, getShortcuts: () => DEFAULT_SHORTCUTS,
    applySettingsChange: action => {
      const before = current;
      current = applySettingsPatch(current, controlSettingsPatch(current, action, 1440));
      return controlSettingsResult(action.key, before, current);
    },
  } });
});

test('resume is a closed room action and CLI status reveals only safe recovery availability', async () => {
  assert.deepEqual(parseControlRoomAction({ action: 'resume' }), { action: 'resume' });
  for (const body of [{ action: 'resume', slug: 'another-room' }, { action: 'resume', token: 'private' }, { action: 'resume', recovery: true }])
    assert.throws(() => parseControlRoomAction(body));
  const legacy = projectControlRoom({ available: true, state: 'stopped', suggestedSlug: 'party', slug: null, joinUrl: null, guests: [], message: 'Stopped' });
  assert.equal(legacy.recoveryAvailable, false);
  assert.equal(legacy.recoveryExpiresAt, null);
  const snapshot = projectControlRoom({ available: true, state: 'stopped', suggestedSlug: 'party', slug: 'party',
    joinUrl: null, guests: [{ singerId: 'private-singer', name: 'Private Singer' }], message: 'Recoverable',
    screenUrl: 'https://booth.example.test/screen#private-token', recoveryAvailable: true, recoveryExpiresAt: 1800000000000,
  });
  let resumed = 0;
  await serverFixture(async (_server, _discovery, profile) => {
    let out = '', err = '';
    const code = await runControlCli(['--profile-dir', profile, 'room', 'resume', '--json'], {
      env: {}, access: fixtureAccess, out: text => { out += text; }, err: text => { err += text; },
    });
    assert.equal(code, 0, err);
    assert.equal(resumed, 1);
    assert.equal(JSON.parse(out).result.recoveryAvailable, true);
    assert.equal(JSON.parse(out).result.recoveryExpiresAt, 1800000000000);
    assert.doesNotMatch(out, /private-singer|Private Singer|private-token/);
  }, { adapter: {
    getState: () => ({}), getSettings: () => DEFAULT_SETTINGS, getShortcuts: () => DEFAULT_SHORTCUTS,
    getRoom: () => snapshot, applyRoomAction: command => { assert.equal(command.action, 'resume'); resumed++; return snapshot; },
  } });
});
