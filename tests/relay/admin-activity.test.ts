import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { chmodSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { request, Server, type IncomingMessage, type ServerResponse } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createRelayAdminActivityHandler, relayAdminActivityConfig, startRelayAdminActivityService } from '../../src/relay/admin-activity';
import { RelayBroker } from '../../src/relay/broker';
import { RelayError, type RelayStoreApi, type RoomLease } from '../../src/relay/store';
import type { HostOpen, RoomIdentity } from '../../src/relay/protocol';
import { createQueueRelayHandler, startQueueRelayService } from '../../src/relay/http';
import { LocalShowPresence } from '../../src/relay/local-presence';

const token = randomBytes(32).toString('base64url');
const tokenSha256 = createHash('sha256').update(token).digest('hex');
const route = '/v1/admin/booth/sessions';
class Store implements RelayStoreApi {
  time = Date.UTC(2026, 11, 1); calls = { expire: 0, lookup: 0, assertActive: 0, close: 0 };
  leases = new Map<string, RoomLease>(); listeners = new Set<(identity: RoomIdentity) => void>();
  now = () => this.time;
  onFence(fn: (identity: RoomIdentity) => void) { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; }
  expire() { this.calls.expire++; }
  lookup(slug: string) { this.calls.lookup++; return [...this.leases.values()].find(row => row.slug === slug) ?? null; }
  assertActive(ownerId: string | undefined, identity: RoomIdentity) {
    this.calls.assertActive++;
    const row = this.leases.get(identity.roomId);
    if (!row || !row.active || row.generation !== identity.generation || row.expiresAt <= this.time) throw new RelayError(410, 'room-ended');
    if (ownerId !== undefined && ownerId !== row.ownerId) throw new RelayError(403, 'owner-forbidden');
    return row;
  }
  open(ownerId: string, input: HostOpen) {
    const lease = { ownerId, slug: input.slug, roomId: randomUUID(), generation: randomUUID(), active: true, expiresAt: this.time + 3_600_000 };
    this.leases.set(lease.roomId, lease);
    return { roomId: lease.roomId, generation: lease.generation, slug: lease.slug, expiresAt: lease.expiresAt,
      publicUrl: 'https://queue.invalid/' + lease.slug, pollAfterMs: 0 as const };
  }
  close(_ownerId: string, identity: RoomIdentity) {
    this.calls.close++; const row = this.leases.get(identity.roomId); if (row) row.active = false;
    for (const fn of this.listeners) fn(identity);
  }
  deactivateAll() { for (const row of this.leases.values()) { row.active = false; for (const fn of this.listeners) fn(row); } }
  release() { throw new Error('Not used by read-only activity tests.'); }
}
function fixture() {
  const store = new Store(), timers = new Set<number>(); let next = 0;
  const broker = new RelayBroker(store, { setTimer: () => { timers.add(++next); return next; }, clearTimer: id => { timers.delete(id as number); } });
  return { store, broker, timers };
}
async function flush() { for (let index = 0; index < 8; index++) await Promise.resolve(); }
async function pollOnce(broker: RelayBroker, owner: string, room: RoomIdentity) {
  const controller = new AbortController(), poll = broker.poll(owner, room, controller.signal);
  const rejected = assert.rejects(poll, (error: unknown) => error instanceof RelayError && error.code === 'poll-cancelled');
  await flush(); controller.abort(); await rejected;
}

test('activity is exact, bounded, and redacted; observing never touches durable leases or renews presence', async t => {
  const { store, broker } = fixture(); t.after(() => broker.stop());
  const owner = randomUUID(), room = await broker.open(owner, { openId: randomUUID(), slug: 'private-show-name' });
  assert.equal(broker.activitySnapshot().onlineCount, 0);
  await pollOnce(broker, owner, room);
  const before = { ...store.calls }, leases = JSON.stringify([...store.leases]);
  const snapshot = broker.activitySnapshot();
  assert.deepEqual(Object.keys(snapshot).sort(), ['observedAt', 'ok', 'onlineCount', 'onlineWindowSeconds', 'sessions', 'truncated']);
  assert.equal(snapshot.onlineCount, 1); assert.equal(snapshot.onlineWindowSeconds, 45); assert.equal(snapshot.truncated, false);
  assert.deepEqual(Object.keys(snapshot.sessions[0]).sort(), ['expiresAt', 'id', 'lastHostPollAt']);
  const serialized = JSON.stringify(snapshot);
  for (const privateValue of [owner, room.roomId, room.generation, room.slug, room.publicUrl, 'hostKind', 'ownerId', 'queue']) assert.ok(!serialized.includes(privateValue));
  assert.match(snapshot.sessions[0].id, /^[A-Za-z0-9_-]{24}$/);
  assert.deepEqual(broker.activitySnapshot(), snapshot);
  assert.deepEqual(store.calls, before); assert.equal(JSON.stringify([...store.leases]), leases);
  store.time += 45_000; assert.equal(broker.activitySnapshot().onlineCount, 1);
  store.time++; assert.equal(broker.activitySnapshot().onlineCount, 0);
  await pollOnce(broker, owner, room);
  const resumed = broker.activitySnapshot(); assert.equal(resumed.onlineCount, 1);
  assert.notEqual(resumed.sessions[0].id, snapshot.sessions[0].id, 'offline gaps rotate the opaque activity tag');
});

test('expired, inactive, fenced, future-poll, and stopped rooms are never reported online', async t => {
  const { store, broker } = fixture(); t.after(() => broker.stop());
  const owner = randomUUID(), room = await broker.open(owner, { openId: randomUUID(), slug: 'private-name' });
  await pollOnce(broker, owner, room); assert.equal(broker.activitySnapshot().onlineCount, 1);
  store.time--; assert.equal(broker.activitySnapshot().onlineCount, 0, 'backward wall clock fails closed for a future poll');
  store.time++;
  const lease = store.leases.get(room.roomId)!; const expiration = lease.expiresAt;
  lease.expiresAt = store.time; assert.equal(broker.activitySnapshot().onlineCount, 0);
  lease.expiresAt = expiration; lease.active = false; assert.equal(broker.activitySnapshot().onlineCount, 0);
  lease.active = true;
  for (const fn of store.listeners) fn(room);
  assert.equal(broker.activitySnapshot().onlineCount, 0);
  store.time = Number.NaN;
  assert.throws(() => broker.activitySnapshot(), (error: unknown) => error instanceof RelayError && error.code === 'clock-unavailable');
  store.time = Date.UTC(2026, 11, 1);
  await broker.stop(); assert.throws(() => broker.activitySnapshot(), (error: unknown) => error instanceof RelayError && error.status === 503);
});

test('more than100 online rooms retains the true count and explicitly truncates the safe list', async t => {
  const { store, broker } = fixture(); t.after(() => broker.stop());
  for (let index = 0; index < 105; index++) {
    const owner = randomUUID(), room = await broker.open(owner, { openId: randomUUID(), slug: 'fixture-' + index });
    await pollOnce(broker, owner, room);
  }
  const snapshot = broker.activitySnapshot();
  assert.equal(snapshot.onlineCount, 105); assert.equal(snapshot.sessions.length, 100); assert.equal(snapshot.truncated, true);
  assert.equal(new Set(snapshot.sessions.map(row => row.id)).size, 100);
  const local = new LocalShowPresence({ now: store.now });
  for (let index = 0; index < 2; index++) local.heartbeat(local.enroll(randomUUID()).token);
  const combined = broker.activitySnapshotV2(local);
  assert.deepEqual(combined.counts, { internet: 105, local: 2 });
  assert.equal(combined.onlineCount, 107); assert.equal(combined.sessions.length, 100); assert.equal(combined.truncated, true);
  assert.ok(combined.sessions.every(row => row.mode === 'internet'));
  assert.equal(store.calls.lookup, 0); assert.equal(store.calls.expire, 0);
});

test('unsafe or partial credentials are rejected by the optional admin config parser', { skip: process.platform === 'win32' }, t => {
  const directory = mkdtempSync(join(tmpdir(), 'relay-admin-config-')); t.after(() => rmSync(directory, { recursive: true, force: true }));
  const file = join(directory, 'credential'), alias = join(directory, 'alias');
  writeFileSync(file, token + '\n', { mode: 0o600 }); symlinkSync(file, alias);
  assert.equal(relayAdminActivityConfig({}), undefined);
  const env = { TPV_QUEUE_ADMIN_ACTIVITY_PORT: '8774', TPV_QUEUE_ADMIN_ACTIVITY_TOKEN_FILE: file };
  assert.deepEqual(relayAdminActivityConfig(env), { port: 8774, tokenSha256 });
  chmodSync(file, 0o400); assert.deepEqual(relayAdminActivityConfig(env), { port: 8774, tokenSha256 });
  chmodSync(file, 0o640); assert.throws(() => relayAdminActivityConfig(env)); chmodSync(file, 0o600);
  for (const invalid of [
    { TPV_QUEUE_ADMIN_ACTIVITY_PORT: '8774' }, { TPV_QUEUE_ADMIN_ACTIVITY_TOKEN_FILE: file },
    { ...env, TPV_QUEUE_ADMIN_ACTIVITY_PORT: '' }, { ...env, TPV_QUEUE_ADMIN_ACTIVITY_PORT: '0' },
    { ...env, TPV_QUEUE_ADMIN_ACTIVITY_PORT: '65536' }, { ...env, TPV_QUEUE_ADMIN_ACTIVITY_TOKEN_FILE: alias },
    { ...env, TPV_QUEUE_ADMIN_ACTIVITY_TOKEN_FILE: directory }, { ...env, TPV_QUEUE_ADMIN_ACTIVITY_TOKEN_FILE: 'relative' },
  ]) assert.throws(() => relayAdminActivityConfig(invalid));
  writeFileSync(file, 'invalid token'); assert.throws(() => relayAdminActivityConfig(env), /^Error: Invalid relay activity credential\.$/);
  if (process.platform === 'linux') {
    const fifo = join(directory, 'fifo'); execFileSync('mkfifo', [fifo]);
    const child = spawnSync(process.execPath, ['--experimental-strip-types', '--input-type=module', '-e',
      "import {relayAdminActivityConfig} from './src/relay/admin-activity.ts'; try { relayAdminActivityConfig({TPV_QUEUE_ADMIN_ACTIVITY_PORT:'8774',TPV_QUEUE_ADMIN_ACTIVITY_TOKEN_FILE:process.argv[1]}); process.exitCode=2; } catch { process.exitCode=0; }", fifo], { timeout: 10_000 });
    assert.equal(child.error, undefined); assert.equal(child.status, 0, 'FIFO credentials must fail without blocking startup');
  }
});

function http(port: number, headers: string[] = [], path = route, method = 'GET') {
  return new Promise<{ status: number; headers: Record<string, unknown>; body: string }>((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, path, method, headers: ['Host', `127.0.0.1:${port}`, ...headers] }, response => {
      const chunks: Buffer[] = []; response.on('data', chunk => chunks.push(chunk));
      response.on('end', () => resolve({ status: response.statusCode!, headers: response.headers, body: Buffer.concat(chunks).toString() }));
    }); req.on('error', reject); req.end();
  });
}
test('separate loopback listener requires its own capability, rejects browser/cross-origin requests, and fails closed on unready source', async t => {
  const { broker } = fixture(); t.after(() => broker.stop()); let ready = true;
  const service = await startRelayAdminActivityService({ broker, port: 0, tokenSha256, isReady: () => ready }); t.after(() => service.stop());
  const auth = ['Authorization', 'Bearer ' + token];
  const success = await http(service.port, auth); assert.equal(success.status, 200);
  assert.deepEqual(JSON.parse(success.body), broker.activitySnapshot());
  assert.equal(success.headers['cache-control'], 'no-store'); assert.equal(success.headers['access-control-allow-origin'], undefined);
  assert.equal((await http(service.port)).status, 401);
  assert.equal((await http(service.port, ['Authorization', 'Bearer ' + randomBytes(32).toString('base64url')])).status, 401);
  assert.equal((await http(service.port, [...auth, ...auth])).status, 401);
  assert.equal((await http(service.port, [...auth, 'Origin', 'https://thepropervolume.com'])).status, 403);
  assert.equal((await http(service.port, auth, route + '?token=forbidden')).status, 404);
  assert.equal((await http(service.port, auth, route, 'POST')).status, 405);
  ready = false; const unavailable = await http(service.port, auth); assert.equal(unavailable.status, 503);
  assert.deepEqual(JSON.parse(unavailable.body), { error: 'UNAVAILABLE' });
});

function publicHttp(port: number, path: string, auth?: string, input?: object) {
  return new Promise<{ status: number; body: string }>((resolve, reject) => {
    const body = input === undefined ? undefined : JSON.stringify(input);
    const req = request({ host: '127.0.0.1', port, path, method: body === undefined ? 'GET' : 'POST',
      headers: { Host: 'queue.thepropervolume.com', ...(auth ? { Authorization: 'Bearer ' + auth } : {}),
        ...(body === undefined ? {} : { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) }) } }, response => {
      const chunks: Buffer[] = [];
      response.on('data', chunk => chunks.push(chunk));
      response.on('end', () => resolve({ status: response.statusCode!, body: Buffer.concat(chunks).toString() }));
    });
    req.on('error', reject);
    req.end(body);
  });
}

test('an unavailable admin listener leaves Live Queue healthy and disables local writes', async t => {
  const first = fixture(), second = fixture(); let closed = 0, adminFailures = 0;
  const occupied = await startRelayAdminActivityService({ broker: first.broker, port: 0, tokenSha256 });
  t.after(async () => { await occupied.stop(); await first.broker.stop(); });
  const ownerToken = randomBytes(32).toString('base64url');
  const localPresence = new LocalShowPresence({ now: second.store.now });
  const service = await startQueueRelayService({ publicOrigin: 'https://queue.thepropervolume.com',
    owners: [{ id: randomUUID(), tokenSha256: createHash('sha256').update(ownerToken).digest('hex') }],
    broker: second.broker, port: 0, staticHandler: async () => false, closeDependencies() { closed++; },
    adminActivity: { port: occupied.port, tokenSha256 }, localPresence,
    onAdminActivityFailure() { adminFailures++; } });
  t.after(() => service.stop());

  assert.equal(adminFailures, 1);
  assert.equal(closed, 0);
  assert.equal((await publicHttp(service.port, '/healthz')).status, 200);
  assert.equal((await publicHttp(service.port, '/v1/presence/enroll', ownerToken, {})).status, 404);
  const opened = await publicHttp(service.port, '/v1/relay/host/open', ownerToken, { openId: randomUUID(), slug: 'fixture-room' });
  assert.equal(opened.status, 200);
  assert.equal(typeof JSON.parse(opened.body).roomId, 'string');
  await service.stop();
  assert.equal(closed, 1);
});

test('an admin listener runtime error disables local writes without stopping Live Queue', async t => {
  const { broker, store } = fixture();
  const listening: Server[] = [];
  const listen = Server.prototype.listen;
  const mockListen = t.mock.method(Server.prototype, 'listen', function (this: Server, ...args: unknown[]) {
    listening.push(this);
    return Reflect.apply(listen, this, args);
  });
  const ownerToken = randomBytes(32).toString('base64url');
  let failures = 0, coreFailures = 0, closed = 0, ready = true;
  const service = await startQueueRelayService({ publicOrigin: 'https://queue.thepropervolume.com',
    owners: [{ id: randomUUID(), tokenSha256: createHash('sha256').update(ownerToken).digest('hex') }],
    broker, port: 0, staticHandler: async () => false, closeDependencies() { closed++; },
    adminActivity: { port: 0, tokenSha256 }, localPresence: new LocalShowPresence({ now: store.now }), isReady: () => ready,
    onAdminActivityFailure() { failures++; }, onFailure() { coreFailures++; } });
  t.after(() => service.stop());
  mockListen.mock.restore();

  assert.equal(listening.length, 2);
  const enrolled = await publicHttp(service.port, '/v1/presence/enroll', ownerToken, {});
  assert.equal(enrolled.status, 200);
  const writer = JSON.parse(enrolled.body).token;
  ready = false;
  assert.equal((await publicHttp(service.port, '/v1/presence/heartbeat', writer, {})).status, 404);
  ready = true;
  assert.equal((await publicHttp(service.port, '/v1/presence/heartbeat', writer, {})).status, 200);
  listening[1].emit('error', new Error('Synthetic admin listener failure'));

  assert.equal(failures, 1);
  assert.equal(coreFailures, 0);
  assert.equal(closed, 0);
  assert.equal((await publicHttp(service.port, '/v1/presence/heartbeat', writer, {})).status, 404);
  assert.equal((await publicHttp(service.port, '/healthz')).status, 200);
});

test('exhausting presence IP and global quotas leaves ordinary relay quotas available', async t => {
  const { broker, store } = fixture();
  t.after(() => broker.stop());
  const handler = createQueueRelayHandler({ publicOrigin: 'https://queue.thepropervolume.com',
    owners: [{ id: randomUUID(), tokenSha256 }], broker, staticHandler: async () => false,
    rateNow: () => 0, localPresence: new LocalShowPresence({ now: store.now }) });
  async function send(url: string, method: string) {
    let status = 0;
    const request = { url, method, headers: { host: 'queue.thepropervolume.com' },
      rawHeaders: ['Host', 'queue.thepropervolume.com'], socket: { remoteAddress: '127.0.0.1' }, complete: true };
    const response = Object.assign(new EventEmitter(), {
      writeHead(code: number) { status = code; },
      end() {},
    });
    await handler(request as IncomingMessage, response as unknown as ServerResponse);
    return status;
  }

  for (let index = 0; index < 12_000; index++) await send('/v1/presence/enroll', 'POST');
  assert.equal(await send('/v1/presence/enroll', 'POST'), 429);
  assert.equal(await send('/healthz', 'GET'), 200);
});

test('nonloopback peers and foreign Host are rejected even with a valid capability', () => {
  let calls = 0; const broker = { activitySnapshot() { calls++; throw new Error(); } } as unknown as RelayBroker;
  const handler = createRelayAdminActivityHandler({ broker, tokenSha256 });
  for (const [peer, host] of [['192.0.2.1', '127.0.0.1:8774'], ['127.0.0.1', 'queue.thepropervolume.com']]) {
    let status = 0;
    handler({ socket: { remoteAddress: peer, localPort: 8774 }, headers: { host, authorization: 'Bearer ' + token },
      rawHeaders: ['Host', host, 'Authorization', 'Bearer ' + token], url: route, method: 'GET' } as IncomingMessage,
    { writeHead(value: number) { status = value; }, end() {} } as unknown as ServerResponse);
    assert.equal(status, 403);
  }
  assert.equal(calls, 0);
});

test('public relay never mounts the admin endpoint, with or without an enabled separate listener', async () => {
  for (const enabled of [false, true]) {
    const { broker } = fixture();
    const service = await startQueueRelayService({ publicOrigin: 'https://queue.thepropervolume.com', owners: [{ id: randomUUID(), tokenSha256: createHash('sha256').update(randomBytes(32)).digest('hex') }],
      broker, port: 0, staticHandler: async () => false, closeDependencies() {}, adminActivity: enabled ? { port: 0, tokenSha256 } : undefined });
    try {
      const response = await publicHttp(service.port, route, token);
      assert.equal(response.status, 404); assert.deepEqual(JSON.parse(response.body), { error: 'NOT_FOUND' });
    } finally { await service.stop(); }
  }
});
