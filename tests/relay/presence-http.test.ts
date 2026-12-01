import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { request } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { RelayBroker } from '../../src/relay/broker';
import { RelayStore, RelayError } from '../../src/relay/store';
import { startQueueRelayService } from '../../src/relay/http';
import { LocalShowPresence } from '../../src/relay/local-presence';
import type { RoomIdentity } from '../../src/relay/protocol';

const origin = 'https://queue.thepropervolume.com';
const token = () => randomBytes(32).toString('base64url');
type Reply = { status: number; body: any; headers: Record<string, unknown> };
function call(port: number, path: string, body: unknown = {}, authorization?: string, extra: string[] = [], method = 'POST', host = 'queue.thepropervolume.com') {
  const bytes = method === 'POST' ? Buffer.from(JSON.stringify(body)) : undefined;
  return new Promise<Reply>((resolve, reject) => {
    const headers = ['Host', host, ...(bytes ? ['Content-Type', 'application/json', 'Content-Length', String(bytes.length)] : []),
      ...(authorization ? ['Authorization', 'Bearer ' + authorization] : []), ...extra];
    const req = request({ host: '127.0.0.1', port, path, method, headers }, response => {
      const chunks: Buffer[] = []; response.on('data', chunk => chunks.push(chunk)); response.on('end', () => {
        try { resolve({ status: response.statusCode!, body: JSON.parse(Buffer.concat(chunks).toString()), headers: response.headers }); }
        catch (error) { reject(error); }
      });
    }); req.on('error', reject); req.end(bytes);
  });
}
async function fixture(t: { after: (fn: () => Promise<void>) => void }, enabled = true) {
  let now = Date.UTC(2026, 11, 1), rateNow = 0, next = 0;
  const db = new DatabaseSync(':memory:'), owner = randomUUID(), ownerToken = token(), otherOwner = randomUUID(), otherOwnerToken = token(), adminToken = token();
  const store = new RelayStore(db, { now: () => now });
  const broker = new RelayBroker(store, { setTimer: () => ++next, clearTimer() {} });
  const presence = enabled ? new LocalShowPresence({ now: () => now }) : undefined;
  const service = await startQueueRelayService({ publicOrigin: origin, broker, localPresence: presence, mobileEnabled: true,
    owners: [{ id: owner, bearer: ownerToken }, { id: otherOwner, bearer: otherOwnerToken }]
      .map(({ id, bearer }) => ({ id, tokenSha256: createHash('sha256').update(bearer).digest('hex') })),
    staticHandler: async () => false,
    adminActivity: { port: 0, tokenSha256: createHash('sha256').update(adminToken).digest('hex') },
    port: 0, closeDependencies() { db.close(); }, rateNow: () => rateNow });
  t.after(() => service.stop());
  const adminPort = service.adminActivityPort;
  assert.ok(adminPort, 'The private observer must bind for local reporting to work.');
  const snapshot = (version = 2) => call(adminPort, `/v${version}/admin/booth/sessions`, undefined, adminToken, [], 'GET', `127.0.0.1:${adminPort}`);
  const advance = (ms: number) => { now += ms; rateNow += ms; };
  return { broker, presence, service, snapshot, owner, ownerToken, otherOwnerToken, adminToken, advance };
}
async function pollOnce(broker: RelayBroker, owner: string, room: RoomIdentity) {
  const controller = new AbortController(), poll = broker.poll(owner, room, controller.signal);
  const rejected = assert.rejects(poll, (error: unknown) => error instanceof RelayError && error.code === 'poll-cancelled');
  for (let index = 0; index < 8; index++) await Promise.resolve();
  controller.abort(); await rejected;
}

test('local reporting routes stay disabled unless explicitly configured, and v1 remains internet only', async t => {
  const f = await fixture(t, false);
  for (const path of ['enroll', 'heartbeat', 'close']) assert.equal((await call(f.service.port, '/v1/presence/' + path)).status, 404);
  const v1 = await f.snapshot(1), v2 = await f.snapshot();
  assert.equal(v1.status, 200); assert.equal(v1.body.onlineCount, 0); assert.equal(v1.body.version, undefined);
  assert.equal(v2.status, 200); assert.equal(v2.body.localReportingEnabled, false);
  assert.deepEqual(v2.body.counts, { internet: 0, local: 0 });
  assert.deepEqual(v2.body.sessions, []);
});

test('managed enroll issues a distinct scoped writer, only heartbeat makes it visible, and close removes it', async t => {
  const f = await fixture(t);
  const enrolled = await call(f.service.port, '/v1/presence/enroll', {}, f.ownerToken);
  assert.equal(enrolled.status, 200); assert.match(enrolled.body.token, /^[A-Za-z0-9_-]{43}$/); assert.notEqual(enrolled.body.token, f.ownerToken);
  const writer = enrolled.body.token;
  assert.equal((await f.snapshot()).body.onlineCount, 0);
  assert.equal((await call(f.service.port, '/v1/presence/heartbeat', {}, f.ownerToken)).status, 401);
  assert.equal((await call(f.service.port, '/v1/relay/host/open', { slug: 'fixture-managed', openId: randomUUID() }, writer)).status, 401);
  const beat = await call(f.service.port, '/v1/presence/heartbeat', {}, writer); assert.equal(beat.status, 200); assert.equal(beat.body.ok, true);
  const active = (await f.snapshot()).body;
  assert.deepEqual(active.counts, { internet: 0, local: 1 }); assert.equal(active.localReportingEnabled, true);
  assert.equal(active.sessions[0].mode, 'local');
  assert.deepEqual(Object.keys(active.sessions[0]).sort(), ['expiresAt', 'id', 'lastContactAt', 'mode']);
  const serialized = JSON.stringify(active);
  for (const secret of [writer, f.ownerToken, f.owner, f.adminToken, 'ownerId', 'hostKind', 'slug', 'deviceProof']) assert.ok(!serialized.includes(secret));
  assert.equal((await f.snapshot(1)).body.onlineCount, 0);
  assert.equal((await call(f.service.port, '/v1/presence/close', {}, writer)).status, 200);
  assert.equal((await f.snapshot()).body.onlineCount, 0);
});

test('a proof or automatically issued host capability cannot enroll local presence; Live Queue still works', async t => {
  const f = await fixture(t), proof = token();
  assert.equal((await call(f.service.port, '/v1/presence/enroll', { deviceProof: proof })).status, 401);
  const host = await call(f.service.port, '/v1/mobile/hosts', { deviceProof: proof }, undefined, ['Origin', origin]);
  assert.equal(host.status, 200);
  assert.equal((await call(f.service.port, '/v1/presence/enroll', {}, host.body.token)).status, 401);
  assert.deepEqual((await f.snapshot()).body.counts, { internet: 0, local: 0 });
  const opened = await call(f.service.port, '/v1/relay/host/open', { slug: 'fixture-automatic', openId: randomUUID() }, host.body.token);
  assert.equal(opened.status, 200, 'denied presence cannot rotate or disable existing automatic host access');
});

test('an online internet room suppresses only the matching managed local reporter', async t => {
  const f = await fixture(t);
  const enrolled = await call(f.service.port, '/v1/presence/enroll', {}, f.ownerToken);
  assert.equal(enrolled.status, 200);
  assert.equal((await call(f.service.port, '/v1/presence/heartbeat', {}, enrolled.body.token)).status, 200);
  const unrelated = await call(f.service.port, '/v1/presence/enroll', {}, f.otherOwnerToken);
  assert.equal(unrelated.status, 200);
  assert.equal((await call(f.service.port, '/v1/presence/heartbeat', {}, unrelated.body.token)).status, 200);
  assert.deepEqual((await f.snapshot()).body.counts, { internet: 0, local: 2 });
  const opened = await call(f.service.port, '/v1/relay/host/open', { slug: 'fixture-managed', openId: randomUUID() }, f.ownerToken);
  assert.equal(opened.status, 200);
  await pollOnce(f.broker, f.owner, opened.body);
  const snapshot = (await f.snapshot()).body;
  assert.deepEqual(snapshot.counts, { internet: 1, local: 1 }); assert.equal(snapshot.onlineCount, 2);
  assert.equal(snapshot.sessions.filter((row: any) => row.mode === 'internet').length, 1);
  assert.equal(snapshot.sessions.filter((row: any) => row.mode === 'local').length, 1);
  assert.equal((await f.snapshot(1)).body.onlineCount, 1);
  f.advance(45_001);
  assert.deepEqual((await f.snapshot()).body.counts, { internet: 0, local: 2 }, 'local remains eligible after internet freshness expires');
  f.advance(30_000);
  assert.deepEqual((await f.snapshot()).body.counts, { internet: 0, local: 0 }, 'local expires after 75 seconds without a heartbeat');
});

test('presence routes enforce exact origin-free JSON contracts and reject mixed or inappropriate credentials', async t => {
  const f = await fixture(t), proof = token();
  assert.equal((await call(f.service.port, '/v1/presence/enroll', { deviceProof: proof }, undefined, ['Origin', origin])).status, 403);
  assert.equal((await call(f.service.port, '/v1/presence/enroll', { deviceProof: proof }, undefined, ['Origin', 'https://untrusted.invalid'])).status, 403);
  assert.equal((await call(f.service.port, '/v1/presence/enroll', { deviceProof: proof }, f.ownerToken)).status, 400);
  assert.equal((await call(f.service.port, '/v1/presence/enroll', {}, token())).status, 401);
  assert.equal((await call(f.service.port, '/v1/presence/enroll', {})).status, 401);
  assert.equal((await call(f.service.port, '/v1/presence/enroll', { deviceProof: 'invalid' }, f.ownerToken)).status, 400);
  assert.equal((await call(f.service.port, '/v1/presence/enroll', { deviceProof: proof, ownerId: f.owner }, f.ownerToken)).status, 400);
  assert.equal((await call(f.service.port, '/v1/presence/enroll', { deviceProof: 'x'.repeat(1100) }, f.ownerToken)).status, 413);
  assert.equal((await call(f.service.port, '/v1/presence/enroll', {}, f.ownerToken, ['Authorization', 'Bearer ' + f.ownerToken])).status, 401);
  assert.equal((await call(f.service.port, '/v1/presence/enroll', undefined, undefined, [], 'GET')).status, 405);
  f.advance(60_001);
  const enrolled = await call(f.service.port, '/v1/presence/enroll', {}, f.ownerToken); assert.equal(enrolled.status, 200);
  assert.equal((await call(f.service.port, '/v1/presence/heartbeat', { deviceProof: proof }, enrolled.body.token)).status, 400);
  assert.equal((await call(f.service.port, '/v1/presence/heartbeat', {}, enrolled.body.token, ['Origin', origin])).status, 403);
  assert.equal((await call(f.service.port, '/v1/presence/close', { ownerId: f.owner }, enrolled.body.token)).status, 400);
  assert.equal((await call(f.service.port, '/v1/presence/heartbeat', {})).status, 401);
});

test('enrollment is rate bounded and both private snapshots remain absent from the public listener', async t => {
  const f = await fixture(t);
  for (let index = 0; index < 12; index++) assert.equal((await call(f.service.port, '/v1/presence/enroll', {}, f.ownerToken)).status, 200);
  const denied = await call(f.service.port, '/v1/presence/enroll', {}, f.ownerToken);
  assert.equal(denied.status, 429); assert.equal(denied.headers['retry-after'], '60');
  for (const version of [1, 2]) assert.equal((await call(f.service.port, `/v${version}/admin/booth/sessions`, undefined, f.adminToken, [], 'GET')).status, 404);
  f.advance(60_001); assert.equal((await call(f.service.port, '/v1/presence/enroll', {}, f.ownerToken)).status, 200);
});
