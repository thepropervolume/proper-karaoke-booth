import assert from 'node:assert/strict';
import { mkdtemp, readFile, rmdir, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { HomeAssistantMqttSettingsStore } from '../../src/main/home-assistant-settings';

async function fixture(t: TestContext) {
  const folder = await mkdtemp(join(tmpdir(), 'tpv-home-assistant-settings-'));
  const path = join(folder, 'home-assistant-mqtt.json');
  t.after(async () => {
    await unlink(path);
    await rmdir(folder);
  });
  let available = true;
  let decryptions = 0;
  const transform = (value: Buffer) => Buffer.from(value.map(byte => byte ^ 0xa5));
  const store = () => new HomeAssistantMqttSettingsStore(path, async () => ({
    available: async () => available,
    encrypt: async value => transform(Buffer.from(value)),
    decrypt: async value => { decryptions++; return { result: transform(value).toString() }; },
  }));
  return {
    store,
    disableSecureStorage: () => { available = false; },
    decryptions: () => decryptions,
    readFile: () => readFile(path, 'utf8'),
    writeFile: (content: string) => writeFile(path, content),
  };
}

test('Home Assistant is disabled by default with an identity that survives a restart', async t => {
  const { store, readFile, disableSecureStorage } = await fixture(t);
  disableSecureStorage();
  const settings = await store().getSettings();
  assert.equal(settings.enabled, false);
  assert.equal(settings.allowControl, false);
  assert.equal(settings.allowBumperControl, false);
  assert.equal(settings.useTls, true);
  assert.equal(settings.brokerPort, 8883);
  assert.equal(settings.hasPassword, false);
  assert.match(settings.displayName, /^KaraBooth/);
  assert.match(settings.deviceId, /^[0-9a-f-]{36}$/);
  assert.equal((await store().getSettings()).deviceId, settings.deviceId);
  assert.equal(JSON.parse(await readFile()).deviceId, settings.deviceId);
});

test('credentials are write-only and saved for their current broker and username', async t => {
  const fixtureState = await fixture(t);
  const store = fixtureState.store();
  const initial = await store.getSettings();
  const input = { ...initial, enabled: true, brokerHost: ' MQTT.Home.Arpa. ', username: 'booth' };
  const password = ' fixture-only-mqtt-password ';
  const saved = await store.save({ ...input, password });
  assert.equal(saved.brokerHost, 'mqtt.home.arpa');
  assert.equal(saved.hasPassword, true);
  assert.equal('password' in saved, false);
  const contents = await fixtureState.readFile();
  assert.equal(contents.includes(password), false);
  assert.ok(JSON.parse(contents).passwordCiphertext);
  assert.equal((await fixtureState.store().getSettings()).hasPassword, true);
  assert.equal(fixtureState.decryptions(), 0);
  assert.equal((await fixtureState.store().getConnection()).password, password);
  assert.equal((await store.save({ ...input, displayName: 'Karaoke' })).hasPassword, true);
  assert.equal((await store.save({ ...input, brokerHost: 'another.home.arpa' })).hasPassword, false);
  assert.equal((await store.getConnection()).password, undefined);
  assert.equal((await store.save({ ...input, password })).hasPassword, true);
  assert.equal((await store.save({ ...input, password: null })).hasPassword, false);
});

test('control keys are generated privately and survive opt-out and process restart', async t => {
  const fixtureState = await fixture(t);
  const store = fixtureState.store();
  const settings = await store.getSettings();
  const input = { ...settings, enabled: true, brokerHost: 'mqtt.home.arpa' };
  await assert.rejects(store.getControlKey(), /Enable and save/);
  const saveResult = await store.save({ ...input, allowControl: true });
  assert.equal('controlKey' in saveResult, false);
  const key = await store.getControlKey();
  assert.match(key, /^[A-Za-z0-9_-]{43}$/);
  assert.equal((await fixtureState.readFile()).includes(key), false);
  await store.save({ ...input, allowControl: false });
  assert.equal((await store.getConnection()).controlKey, undefined);
  await assert.rejects(store.getControlKey(), /Enable and save/);
  await store.save({ ...input, allowControl: true });
  assert.equal(await fixtureState.store().getControlKey(), key);
  assert.equal((await fixtureState.store().getConnection()).controlKey, key);
  await store.save({ ...input, enabled: false, allowControl: true });
  await assert.rejects(store.getControlKey(), /Enable and save/);
  assert.equal((await store.getConnection()).controlKey, undefined);
});

test('validation supports private LAN MQTT and preserves settings when secret storage fails', async t => {
  const fixtureState = await fixture(t);
  const store = fixtureState.store();
  const initial = await store.getSettings();
  const input = { ...initial, enabled: true, brokerHost: 'mqtt.home.arpa', username: 'booth' };
  await assert.rejects(store.save({ ...input, brokerHost: 'mqtts://mqtt.home.arpa:8883' }), /hostname or IP/);
  await assert.rejects(store.save({ ...input, brokerPort: 65536 }), /broker port/);
  await assert.rejects(store.save({ ...input, brokerHost: '203.0.113.9', useTls: false }), /private local address/);
  await assert.rejects(store.save({ ...input, brokerHost: '[::ffff:203.0.113.9]', useTls: false }), /private local address/);
  await assert.rejects(store.save({ ...input, username: '', password: 'example' }), /username before/);
  fixtureState.disableSecureStorage();
  const before = await fixtureState.readFile();
  await assert.rejects(store.save({ ...input, password: 'example' }), /Secure storage is unavailable/);
  await assert.rejects(store.save({ ...input, allowControl: true }), /Secure storage is unavailable/);
  assert.equal(await fixtureState.readFile(), before);
  const tunneled = await store.save({ ...input, brokerHost: 'localhost', brokerPort: 48321, useTls: false });
  assert.equal(tunneled.brokerHost, '127.0.0.1');
  assert.equal(tunneled.enabled, true);
  assert.equal(tunneled.allowControl, false);
  assert.equal(tunneled.hasPassword, false);
  const ipv6 = await store.save({ ...tunneled, brokerHost: '[0:0:0:0:0:0:0:1]' });
  assert.equal(ipv6.brokerHost, '::1');
  const lan = await store.save({ ...input, brokerPort: 1883, useTls: false });
  assert.equal(lan.brokerHost, 'mqtt.home.arpa');
  assert.equal(lan.useTls, false);
  assert.equal((await store.save({ ...lan, brokerHost: '192.168.1.20' })).brokerHost, '192.168.1.20');
});


test('legacy Live Queue authorization never opts in to Bumper Music', async t => {
  const { store, readFile, writeFile } = await fixture(t);
  const initial = await store().getSettings();
  const input = { ...initial, enabled: true, brokerHost: 'mqtt.home.arpa' };
  await store().save({ ...input, allowControl: true });
  const key = await store().getControlKey();
  const stored = JSON.parse(await readFile());
  delete stored.settings.allowBumperControl;
  await writeFile(JSON.stringify(stored));
  const migrated = await store().getConnection();
  assert.equal(migrated.allowControl, true);
  assert.equal(migrated.allowBumperControl, false);
  assert.equal(migrated.controlKey, key);

  await store().save({ ...input, allowControl: false, allowBumperControl: true });
  const bumperOnly = await store().getConnection();
  assert.equal(bumperOnly.allowControl, false);
  assert.equal(bumperOnly.allowBumperControl, true);
  assert.equal(bumperOnly.controlKey, key);
  assert.equal(await store().getControlKey(), key);
});
