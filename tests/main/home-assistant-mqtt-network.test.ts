import assert from 'node:assert/strict';
import type { LookupAddress, LookupOptions } from 'node:dns';
import test from 'node:test';
import { createLocalMqttLookup, isLocalMqttAddress, LocalMqttAddressError } from '../../src/main/home-assistant-mqtt-network';

test('plaintext MQTT allows private literals and excludes public, unspecified and multicast addresses', () => {
  for (const address of ['10.1.2.3', '127.0.0.1', '169.254.8.9', '172.31.10.20', '192.168.50.2', '::1', 'fd00::1']) {
    assert.equal(isLocalMqttAddress(address), true, address);
  }
  for (const address of ['0.0.0.0', '172.32.0.1', '192.169.0.1', '224.0.0.1', '::', '2001:db8::1', '::ffff:203.0.113.8']) {
    assert.equal(isLocalMqttAddress(address), false, address);
  }
});

test('every MQTT socket gets only private DNS answers and rejects newly public DNS answers', async () => {
  const lanV4 = { address: '192.168.1.20', family: 4 };
  const lanV6 = { address: 'fd00::1', family: 6 };
  let answers = [{ address: '203.0.113.9', family: 4 }, lanV4, lanV6];
  let resolutions = 0;
  const lookup = createLocalMqttLookup((name, callback) => {
    assert.equal(name, 'mqtt.home.arpa');
    resolutions++;
    queueMicrotask(() => callback(null, answers));
  });
  function resolve(options: LookupOptions): Promise<string | LookupAddress[]> {
    return new Promise((ok, reject) =>
      lookup('mqtt.home.arpa', options, (error, addresses) => error ? reject(error) : ok(addresses)));
  }
  assert.deepEqual(await resolve({ all: true }), [lanV4, lanV6]);
  assert.equal(await resolve({ family: 6 }), lanV6.address);
  answers = [{ address: '203.0.113.9', family: 4 }];
  await assert.rejects(resolve({ all: true }), LocalMqttAddressError);
  assert.equal(resolutions, 3);
});
