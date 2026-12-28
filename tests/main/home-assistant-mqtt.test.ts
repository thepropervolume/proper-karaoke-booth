import assert from 'node:assert/strict';
import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer, type Socket } from 'node:net';
import { test } from 'node:test';
import { setTimeout } from 'node:timers/promises';
import { connect } from 'mqtt';
import { generate, parser, type IPublishPacket, type ISubscription, type Packet } from 'mqtt-packet';
import { HomeAssistantMqtt, type HomeAssistantRoomAction } from '../../src/main/home-assistant-mqtt';
import type { HomeAssistantMqttConnectionSettings } from '../../src/main/home-assistant-settings';

// Minimal in-process MQTT 5 broker for the publisher's TCP, QoS 1 and exact-topic
// behavior. Uses the packet codec already supplied and locked by MQTT.js.
async function loopbackBroker() {
  const version = { protocolVersion: 5 };
  const clients = new Map<Socket, Map<string, ISubscription>>();
  const retained = new Map<string, IPublishPacket>();
  let messageId = 0;
  const send = (socket: Socket, packet: Packet) => socket.write(generate(packet, version));
  function forward(socket: Socket, packet: IPublishPacket, retain: boolean) {
    send(socket, { ...packet, messageId: ++messageId, retain });
  }
  const server = createServer(socket => {
    const subscriptions = new Map<string, ISubscription>();
    clients.set(socket, subscriptions);
    socket.on('error', () => {});
    socket.on('close', () => clients.delete(socket));
    const codec = parser(version);
    codec.on('error', error => socket.destroy(error));
    codec.on('packet', packet => {
      switch (packet.cmd) {
        case 'connect':
          return send(socket, { cmd: 'connack', reasonCode: 0, sessionPresent: false });
        case 'subscribe': {
          for (const subscription of packet.subscriptions) subscriptions.set(subscription.topic, subscription);
          send(socket, { cmd: 'suback', messageId: packet.messageId, granted: packet.subscriptions.map(entry => entry.qos) });
          for (const { topic, rh } of packet.subscriptions) {
            const previous = retained.get(topic);
            if (previous && rh !== 2) forward(socket, previous, true);
          }
          return;
        }
        case 'publish':
          if (packet.retain) {
            if (packet.payload.length) retained.set(packet.topic, packet);
            else retained.delete(packet.topic);
          }
          if (packet.qos === 1) send(socket, { cmd: 'puback', messageId: packet.messageId, reasonCode: 0 });
          for (const [receiver, topics] of clients) {
            const subscription = topics.get(packet.topic);
            if (subscription) forward(receiver, packet, !!subscription.rap && packet.retain);
          }
          return;
        case 'puback':
          return;
        case 'pingreq':
          return send(socket, { cmd: 'pingresp' });
        case 'disconnect':
          return socket.end();
        default:
          socket.destroy(new Error(`Unsupported fixture packet ${packet.cmd}`));
      }
    });
    socket.on('data', bytes => codec.parse(bytes));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  return {
    port: address.port,
    retained,
    disconnect(deviceId: string) {
      const connection = [...clients].find(([, subscriptions]) => subscriptions.has(topic(deviceId, 'request/status')));
      assert.ok(connection);
      connection[0].destroy();
    },
    async close() {
      for (const socket of clients.keys()) socket.destroy();
      await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    },
  };
}

async function waitFor(predicate: () => boolean, description: string) {
  const deadline = Date.now() + 2_500;
  while (!predicate()) {
    assert.ok(Date.now() < deadline, description);
    await setTimeout(10);
  }
}

const digest = (key: string, fields: unknown[]) => createHmac('sha256', key).update(JSON.stringify(fields)).digest('hex');
const topic = (deviceId: string, suffix: string) => `karabooth/v1/${deviceId}/${suffix}`;
const payload = (packet: IPublishPacket) => JSON.parse(packet.payload.toString());

function desktop(brokerPort: number, displayName: string, beforeBumper?: (signal: AbortSignal) => Promise<void>) {
  const deviceId = randomUUID();
  const controlKey = randomBytes(32).toString('base64url');
  const calls: HomeAssistantRoomAction[] = [];
  const bumperCalls: string[] = [];
  let bumper: { state: 'stopped' | 'starting' | 'playing'; available: boolean; canStart: boolean } =
    { state: 'stopped', available: true, canStart: true };
  const settings: HomeAssistantMqttConnectionSettings = {
    enabled: true, brokerHost: '127.0.0.1', brokerPort, useTls: false, username: '',
    displayName, deviceId, allowControl: true, allowBumperControl: false, controlKey,
  };
  const publisher = new HomeAssistantMqtt({
    snapshot: () => ({
      version: '0.0.1-test',
      room: {
        state: 'online', available: true, suggestedSlug: 'test-room',
        slug: 'test-room', joinUrl: 'https://queue.example.net/test-room', message: '', recoveryAvailable: false, recoveryExpiresAt: null,
      },
      queue: { queued: 3, pending: 2, truncated: false },
      playback: 'playing',
      bumper,
    }),
    roomAction: action => { calls.push(action); },
    bumperAction: async (action, signal) => {
      bumperCalls.push(action);
      await beforeBumper?.(signal);
      if (!signal.aborted) setBumper(action === 'on' ? 'playing' : 'stopped');
    },
  });
  function setBumper(state: typeof bumper.state) {
    bumper = { ...bumper, state, canStart: state === 'stopped' };
    publisher.bumperChanged(bumper);
  }
  return { deviceId, controlKey, settings, publisher, calls, bumperCalls, setBumper, topic: (suffix: string) => topic(deviceId, suffix) };
}

function signedCommand(deviceId: string, key: string, action: HomeAssistantRoomAction, requestId = randomUUID()) {
  const sentAt = Math.floor(Date.now() / 1_000);
  const slug = action.action === 'start' ? action.slug : undefined;
  return {
    request_id: requestId,
    sent_at: sentAt,
    ...action,
    signature: digest(key, [deviceId, requestId, sentAt, action.action, slug ?? null]),
  };
}

test('desktop MQTT discovers both profiles and authorizes Live Queue per device', { timeout: 12_000 }, async t => {
  const broker = await loopbackBroker();
  const alpha = desktop(broker.port, 'Front Booth');
  const beta = desktop(broker.port, 'Side Booth');
  const observer = connect({ protocol: 'mqtt', hostname: '127.0.0.1', port: broker.port, protocolVersion: 5, reconnectPeriod: 0 });
  t.after(async () => {
    await Promise.all([alpha.publisher.stop(), beta.publisher.stop(), observer.endAsync(true)]);
    await broker.close();
  });
  const received: IPublishPacket[] = [];
  observer.on('message', (_topic, _body, packet) => received.push(packet));
  await new Promise<void>((resolve, reject) => {
    observer.once('connect', () => resolve());
    observer.once('error', reject);
  });
  await observer.subscribeAsync([alpha, beta].flatMap(host => [
    host.topic('availability'), host.topic('status'), host.topic('room/reply'),
  ]), { qos: 1 });
  const messages = (host: typeof alpha, suffix: string) => received.filter(packet => packet.topic === host.topic(suffix) && packet.payload.length);
  const publish = (host: typeof alpha, suffix: string, value: object, retain = false) =>
    observer.publishAsync(host.topic(suffix), JSON.stringify(value), { qos: 1, retain });
  const replies = (host: typeof alpha) => messages(host, 'room/reply').map(payload);
  const statuses = (host: typeof alpha) => messages(host, 'status').map(payload);

  await Promise.all([alpha.publisher.configure(alpha.settings), beta.publisher.configure({ ...beta.settings, brokerHost: 'localhost' })]);
  await waitFor(() => statuses(alpha).length > 0 && statuses(beta).length > 0, 'Both profiles should publish discovery and status');
  assert.notEqual(alpha.deviceId, beta.deviceId);
  for (const host of [alpha, beta]) {
    assert.equal(host.publisher.status().state, 'connected');
    assert.equal(broker.retained.get(host.topic('availability'))?.payload.toString(), 'online');
    assert.equal(broker.retained.get(host.topic('status'))?.properties?.messageExpiryInterval, 45);
    assert.equal(statuses(host)[0].device_id, host.deviceId);
    assert.equal(statuses(host)[0].deviceName, host.settings.displayName);
    assert.equal(statuses(host)[0].control_key_required, true);
    assert.equal(statuses(host)[0].playback.title, null);
  }

  const start = signedCommand(alpha.deviceId, alpha.controlKey, { action: 'start', slug: 'test-room' });
  await publish(alpha, 'room/command', { ...start, signature: undefined });
  await publish(alpha, 'room/command', { ...start, signature: digest(beta.controlKey, [alpha.deviceId, start.request_id, start.sent_at, 'start', 'test-room']) });
  await publish(alpha, 'room/command', start, true);
  await publish(beta, 'room/command', start);
  await Promise.all([publish(alpha, 'request/status', {}), publish(beta, 'request/status', {})]);
  await waitFor(() => statuses(alpha).length >= 2 && statuses(beta).length >= 2, 'Status refresh should follow rejected commands');
  assert.deepEqual([alpha.calls, beta.calls], [[], []]);
  assert.deepEqual([replies(alpha), replies(beta)], [[], []]);

  const stop = signedCommand(beta.deviceId, beta.controlKey, { action: 'stop' });
  await Promise.all([publish(alpha, 'room/command', start), publish(beta, 'room/command', stop)]);
  await waitFor(() => replies(alpha).length === 1 && replies(beta).length === 1, 'Authorized commands should receive a reply on their own device topic');
  assert.deepEqual(alpha.calls, [{ action: 'start', slug: 'test-room' }]);
  assert.deepEqual(beta.calls, [{ action: 'stop' }]);
  assert.deepEqual(replies(alpha)[0], {
    request_id: start.request_id, accepted: true, signature: digest(alpha.controlKey, [alpha.deviceId, start.request_id, null]),
  });
  assert.deepEqual(replies(beta)[0], {
    request_id: stop.request_id, accepted: true, signature: digest(beta.controlKey, [beta.deviceId, stop.request_id, null]),
  });

  await publish(alpha, 'room/command', start);
  await waitFor(() => replies(alpha).length === 2, 'An exact retry should replay its acknowledgement');
  assert.deepEqual(replies(alpha)[1], replies(alpha)[0]);
  assert.equal(alpha.calls.length, 1);
  await publish(alpha, 'room/command', signedCommand(alpha.deviceId, alpha.controlKey, { action: 'stop' }, start.request_id));
  await waitFor(() => replies(alpha).length === 3, 'A different command with the used request ID should be rejected');
  assert.equal(replies(alpha)[2].error, 'invalid-request');
  assert.equal(alpha.calls.length, 1);

  await beta.publisher.configure({ ...beta.settings, allowControl: false });
  await waitFor(() => statuses(beta).at(-1)?.room.available === false, 'Read-only mode should hide the room and its commands');
  const readOnly = statuses(beta).at(-1);
  assert.equal(readOnly.room.slug, null);
  assert.equal(readOnly.room.join_url, null);
  assert.equal(readOnly.playback.status, 'playing');
  const beforeRefresh = statuses(beta).length;
  await publish(beta, 'room/command', signedCommand(beta.deviceId, beta.controlKey, { action: 'start' }));
  await publish(beta, 'request/status', {});
  await waitFor(() => statuses(beta).length > beforeRefresh, 'Read-only mode should still answer a status refresh');
  assert.deepEqual(beta.calls, [{ action: 'stop' }]);
  assert.equal(replies(beta).length, 1);

  await beta.publisher.stop();
  assert.equal(broker.retained.get(beta.topic('availability'))?.payload.toString(), 'offline');
  assert.equal(broker.retained.has(beta.topic('status')), false);
  assert.equal(broker.retained.get(alpha.topic('availability'))?.payload.toString(), 'online');
});

test('desktop MQTT blocks a public plaintext destination before creating a connection', async () => {
  const host = desktop(1883, 'Front Booth');
  await host.publisher.configure({ ...host.settings, brokerHost: '203.0.113.9' });
  assert.equal(host.publisher.running(), false);
  const status = host.publisher.status();
  assert.equal(status.state, 'error');
  assert.match(status.message ?? '', /private local address/);
});


test('desktop MQTT authorizes Bumper Music separately and publishes observed state', { timeout: 12_000 }, async t => {
  const broker = await loopbackBroker();
  const host = desktop(broker.port, 'Front Booth');
  const observer = connect({ protocol: 'mqtt', hostname: '127.0.0.1', port: broker.port, protocolVersion: 5, reconnectPeriod: 0 });
  t.after(async () => {
    await Promise.all([host.publisher.stop(), observer.endAsync(true)]);
    await broker.close();
  });
  const received: IPublishPacket[] = [];
  observer.on('message', (_topic, _body, packet) => received.push(packet));
  await new Promise<void>((resolve, reject) => {
    observer.once('connect', () => resolve());
    observer.once('error', reject);
  });
  await observer.subscribeAsync(['status', 'room/reply', 'bumper/reply'].map(host.topic), { qos: 1 });
  const messages = (suffix: string) => received.filter(packet => packet.topic === host.topic(suffix) && packet.payload.length).map(payload);
  const status = () => messages('status').at(-1);
  const replies = () => messages('bumper/reply');
  const publish = (suffix: string, value: object, retain = false) =>
    observer.publishAsync(host.topic(suffix), JSON.stringify(value), { qos: 1, retain });
  const bumper = (action: string, requestId = randomUUID(), sentAt = Math.floor(Date.now() / 1_000), domain = 'bumper') => ({
    request_id: requestId, sent_at: sentAt, action,
    signature: digest(host.controlKey, [host.deviceId, requestId, sentAt, domain, action]),
  });

  await host.publisher.configure({ ...host.settings, allowControl: false, allowBumperControl: true });
  await waitFor(() => status()?.bumper.available, 'Bumper-only permission should advertise playback control');
  assert.equal(status().room.available, false);
  assert.deepEqual(status().bumper, { state: 'stopped', available: true, can_start: true });
  const on = bumper('on');
  await publish('room/command', signedCommand(host.deviceId, host.controlKey, { action: 'stop' }));
  await publish('bumper/command', { ...on, signature: undefined });
  await publish('bumper/command', bumper('on', undefined, undefined, 'room'));
  await publish('bumper/command', { ...on, slug: 'test-room' });
  await publish('bumper/command', bumper('toggle'));
  await publish('bumper/command', on, true);
  await publish('bumper/command', bumper('on', undefined, Math.floor(Date.now() / 1_000) - 30));
  await waitFor(() => replies().length === 1, 'The expired signed command should receive a rejection');
  assert.equal(replies()[0].error, 'invalid-request');
  assert.deepEqual(host.calls, []);
  assert.deepEqual(host.bumperCalls, []);

  await publish('bumper/command', on);
  await waitFor(() => replies().length === 2 && status().bumper.state === 'playing', 'Playback should be acknowledged and observed');
  assert.deepEqual(replies()[1], {
    request_id: on.request_id, accepted: true,
    signature: digest(host.controlKey, [host.deviceId, on.request_id, 'bumper', null]),
  });
  await publish('bumper/command', on);
  await waitFor(() => replies().length === 3, 'The exact retry should receive the same receipt');
  assert.deepEqual(replies()[2], replies()[1]);
  assert.deepEqual(host.bumperCalls, ['on']);

  await publish('bumper/command', bumper('off'));
  await waitFor(() => replies().length === 4 && status().bumper.state === 'stopped', 'Stop should be acknowledged and reflected in status');
  assert.deepEqual(host.bumperCalls, ['on', 'off']);

  host.setBumper('starting');
  await waitFor(() => status().bumper.state === 'starting', 'Local playback changes should publish without waiting for heartbeat');
  const startedAt = status().published_at;
  host.setBumper('playing');
  await waitFor(() => status().bumper.state === 'playing', 'Confirmed playback should follow the starting state');
  assert.ok(status().published_at > startedAt);

  await host.publisher.configure(host.settings);
  await waitFor(() => status()?.room.available && !status().bumper.available, 'Live Queue permission alone should not grant bumper control');
  assert.deepEqual(status().bumper, { state: 'playing', available: false, can_start: false });
  await publish('bumper/command', bumper('off'));
  await publish('room/command', signedCommand(host.deviceId, host.controlKey, { action: 'stop' }));
  await waitFor(() => messages('room/reply').length === 1, 'Live Queue should retain its separate control');
  assert.deepEqual(host.bumperCalls, ['on', 'off']);
});

for (const revoke of ['permission', 'disconnect'] as const) {
  test(`desktop MQTT cancels a pending bumper on ${revoke} without letting it affect a new command`, { timeout: 12_000 }, async t => {
    const broker = await loopbackBroker();
    const actions: { signal: AbortSignal; finish(): void }[] = [];
    const host = desktop(broker.port, 'Front Booth', signal =>
      new Promise<void>(finish => { actions.push({ signal, finish }); }));
    const observer = connect({ protocol: 'mqtt', hostname: '127.0.0.1', port: broker.port, protocolVersion: 5, reconnectPeriod: 0 });
    t.after(async () => {
      await Promise.all([host.publisher.stop(), observer.endAsync(true)]);
      for (const action of actions) action.finish();
      await broker.close();
    });
    const received: IPublishPacket[] = [];
    observer.on('message', (_topic, _body, packet) => received.push(packet));
    await new Promise<void>((resolve, reject) => {
      observer.once('connect', () => resolve());
      observer.once('error', reject);
    });
    await observer.subscribeAsync(['status', 'bumper/reply'].map(host.topic), { qos: 1 });
    const statusPacket = () => received.filter(packet => packet.topic === host.topic('status') && packet.payload.length).at(-1);
    const status = () => {
      const packet = statusPacket();
      return packet && payload(packet).bumper;
    };
    const replies = () => received.filter(packet => packet.topic === host.topic('bumper/reply')).map(payload);
    const send = (command: object) => observer.publishAsync(host.topic('bumper/command'), JSON.stringify(command), { qos: 1 });
    const on = () => {
      const requestId = randomUUID(), sentAt = Math.floor(Date.now() / 1_000);
      return { request_id: requestId, sent_at: sentAt, action: 'on',
        signature: digest(host.controlKey, [host.deviceId, requestId, sentAt, 'bumper', 'on']) };
    };
    const enabled = { ...host.settings, allowBumperControl: true };
    await host.publisher.configure(enabled);
    await waitFor(() => !!status()?.available, 'Bumper control did not become available');
    const first = on();
    await send(first);
    await waitFor(() => actions.length === 1, 'First command should wait for the player');

    if (revoke === 'permission') await host.publisher.configure(host.settings);
    else broker.disconnect(host.deviceId);
    await waitFor(() => actions[0].signal.aborted, 'Lost control must cancel the pending command');
    const previous = statusPacket();
    await host.publisher.configure(enabled);
    await waitFor(() => statusPacket() !== previous && !!status()?.available, 'Bumper control did not reconnect');
    assert.equal(status()?.state, 'stopped');
    const next = on();
    await send(next);
    await waitFor(() => actions.length === 2, 'New command should be accepted while cancelled preparation unwinds');

    actions[0].finish();
    await send(first);
    await waitFor(() => replies().length === 1, 'Retry of revoked command should receive a rejection');
    assert.equal(replies()[0].request_id, first.request_id);
    assert.equal(replies()[0].error, 'unavailable');
    await send(next);
    actions[1].finish();
    await waitFor(() => replies().some(reply => reply.request_id === next.request_id && reply.accepted) &&
      status()?.state === 'playing', 'New command should finish normally');
    assert.deepEqual(host.bumperCalls, ['on', 'on']);

    await host.publisher.configure(host.settings);
    await waitFor(() => status()?.available === false, 'Bumper control should be revoked again');
    assert.equal(status()?.state, 'playing');
    assert.equal(actions[1].signal.aborted, false);
  });
}
