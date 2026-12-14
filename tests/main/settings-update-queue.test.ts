import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DEFAULT_SETTINGS, nextAccentColor } from '../../src/domain/settings';
import { readSettings, writeSettings } from '../../src/main/settings';
import { SettingsUpdateQueue } from '../../src/main/settings-update-queue';

test('a delayed settings save completes before the accent updates only its current value', async () => {
  let state = { ...DEFAULT_SETTINGS };
  let unblock!: () => void;
  const wait = new Promise<void>(resolve => { unblock = resolve; });
  const queue = new SettingsUpdateQueue();
  const save = queue.run(async () => { await wait; state = { ...state, masterVolume: .42 }; });
  const color = queue.run(() => { state = { ...state, accentColor: nextAccentColor(state.accentColor) }; });
  await Promise.resolve();
  assert.equal(state.accentColor, 'blue');
  unblock(); await Promise.all([save, color]);
  assert.equal(state.masterVolume, .42);
  assert.equal(state.accentColor, 'pink');
});

test('a failed settings update does not block later changes', async () => {
  const queue = new SettingsUpdateQueue();
  await assert.rejects(queue.run(() => { throw new Error('write failed'); }), /write failed/);
  assert.equal(await queue.run(() => 'saved'), 'saved');
});

test('shutdown waits for accepted bumper preferences to reach the profile', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'tpv-bumper-settings-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const path = join(directory, 'settings.json');
  let settings = writeSettings(path, { masterVolume: .64, bumperVolume: .72 });
  let unblock!: () => void;
  const wait = new Promise<void>(resolve => { unblock = resolve; });
  const queue = new SettingsUpdateQueue();
  assert.equal(queue.needsShutdownWait(), false);
  const volume = queue.run(async () => {
    await wait;
    settings = writeSettings(path, { ...settings, bumperVolume: .27 });
  });
  const mute = queue.run(() => {
    settings = writeSettings(path, { ...settings, bumperMuted: true });
  });
  assert.equal(queue.needsShutdownWait(), true);
  let drained = false;
  const shutdown = queue.idle().then(() => { drained = true; });
  await Promise.resolve();
  assert.equal(drained, false);
  assert.equal(readSettings(path).bumperVolume, .72);
  unblock();
  await shutdown;
  await Promise.all([volume, mute]);
  assert.equal(queue.needsShutdownWait(), false);
  const reopened = readSettings(path);
  assert.equal(reopened.bumperVolume, .27);
  assert.equal(reopened.bumperMuted, true);
  assert.equal(reopened.masterVolume, .64);
});
