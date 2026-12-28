import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { RelayBroker } from '../../src/relay/broker';
import { HOST_RECOVERY_GRACE_MS, parseHostOpen, parseHostRecover, parseHostRelease, type RoomIdentity } from '../../src/relay/protocol';
import { RelayError, RelayStore, type HostOpenResult, type RelayStoreApi, type RoomLease } from '../../src/relay/store';

const secret = () => randomBytes(32).toString('base64url');
const code = (status: number, reason?: string) => (error: unknown) => error instanceof RelayError && error.status === status && (!reason || error.code === reason);
const identity = ({ roomId, generation }: RoomIdentity) => ({ roomId, generation });
const flush = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };
class Clock {
  now = 1000; next = 0; timers = new Map<number, { at: number; run: () => void }>();
  set = (run: () => void, delay: number) => { const id = ++this.next; this.timers.set(id, { at: this.now + delay, run }); return id; };
  clear = (id: unknown) => { this.timers.delete(id as number); };
  advance(ms: number) {
    const until = this.now + ms;
    for (;;) {
      const due = [...this.timers].filter(([, task]) => task.at <= until).sort((a, b) => a[1].at - b[1].at || a[0] - b[0])[0];
      if (!due) break;
      this.now = due[1].at; this.timers.delete(due[0]); due[1].run();
    }
    this.now = until;
  }
}
function poll(broker: RelayBroker, owner: string, room: RoomIdentity, attachment: string, signal?: AbortSignal) {
  return broker.poll(owner, room, signal, undefined, false, false, [], false, false, false, undefined, false, false, attachment);
}
type Context = { broker: RelayBroker; store: RelayStore; clock: Clock; owner: string; room: HostOpenResult;
  input: { slug: string; openId: string; recovery: { version: 1; secret: string; attachment: string } }; db: DatabaseSync;
  hooks: { read?: (lease: RoomLease) => Promise<RoomLease>; close?: () => Promise<void> } };
async function fixture(run: (context: Context) => Promise<void>, leaseMs?: number) {
  const db = new DatabaseSync(':memory:'), clock = new Clock(), owner = randomUUID(), hooks: Context['hooks'] = {};
  const store = new RelayStore(db, { now: () => clock.now, publicOrigin: 'https://queue.example.test', leaseMs });
  const adapter: RelayStoreApi = {
    now: store.now, onFence: listener => store.onFence(listener), expire: () => store.expire(), lookup: slug => store.lookup(slug),
    open: (id, input) => store.open(id, input), release: (id, input) => store.release(id, input),
    assertActive: async (id, input) => { const value = store.assertActive(id, input), read = hooks.read; hooks.read = undefined; return read ? read(value) : value; },
    close: async (id, input) => { if (hooks.close) await hooks.close(); store.close(id, input); }, deactivateAll: () => store.deactivateAll(),
  };
  const broker = new RelayBroker(adapter, { setTimer: clock.set, clearTimer: clock.clear });
  const input = { slug: 'synthetic-recovery', openId: randomUUID(), recovery: { version: 1 as const, secret: secret(), attachment: secret() } };
  const room = await broker.open(owner, input);
  try { await run({ db, broker, store, clock, owner, input, room, hooks }); }
  finally { await broker.stop(); assert.equal(clock.timers.size, 0); db.close(); }
}
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(yes => { resolve = yes; }); return { promise, resolve }; }

test('recovery DTOs are explicit, bounded and closed without changing legacy open', () => {
  const base = { slug: 'synthetic-room', openId: randomUUID() }, recovery = { version: 1 as const, secret: secret(), attachment: secret() };
  assert.deepEqual(parseHostOpen(base), base); assert.deepEqual(parseHostOpen({ ...base, recovery }), { ...base, recovery });
  for (const value of [undefined, null, {}, { ...recovery, version: 2 }, { ...recovery, attachment: recovery.secret }, { ...recovery, extra: true }])
    assert.equal(parseHostOpen({ ...base, recovery: value }), null);
  const resume = { roomId: randomUUID(), generation: randomUUID(), operationId: randomUUID(), secret: secret(), attachment: secret(), previousAttachment: secret() };
  assert.deepEqual(parseHostRecover(resume), resume);
  for (const value of [{ ...resume, ownerId: randomUUID() }, { ...resume, operationId: '' }, { ...resume, secret: '' }, { ...resume, attachment: resume.secret }])
    assert.equal(parseHostRecover(value), null);
  assert.equal(parseHostRelease({ ...identity(resume), slug: 'synthetic-room', active: false }), null);
});

test('opt-in open retry does not renew grace and private capability never enters public metadata or SQLite', () => fixture(async ({ broker, store, db, clock, owner, room, input }) => {
  assert.deepEqual(room.recovery, { version: 1, recoverUntil: clock.now + HOST_RECOVERY_GRACE_MS });
  clock.advance(60_000);
  assert.deepEqual(await broker.open(owner, input), room);
  await assert.rejects(broker.open(owner, { slug: input.slug, openId: input.openId }), code(409, 'open-conflict'));
  await assert.rejects(broker.open(owner, { ...input, recovery: { ...input.recovery, secret: secret() } }), code(409));
  const publicRoom = await broker.lookup(room.slug);
  assert.deepEqual(Object.keys(publicRoom!).sort(), ['expiresAt', 'generation', 'online', 'roomId', 'slug']);
  const rows = JSON.stringify(db.prepare('SELECT * FROM relay_leases').all()) + JSON.stringify(db.prepare('SELECT * FROM relay_opens').all());
  assert.equal(rows.includes(input.recovery.secret), false); assert.equal(rows.includes(input.recovery.attachment), false);
  assert.equal(store.assertActive(owner, room).active, true);
}));

test('all writer paths require current attachment; a valid poll acknowledges a bounded rolling deadline', () => fixture(async ({ broker, clock, owner, room, input }) => {
  await assert.rejects(broker.poll(owner, room), code(403, 'host-attachment-rejected'));
  await assert.rejects(broker.screenLease(owner, room, secret()), code(403));
  await assert.rejects(broker.reply(owner, { ...identity(room), responses: [{ requestId: randomUUID(), status: 200,
    body: { showId: 'synthetic-show', hostEpoch: 'synthetic-epoch', revision: 1 } }] }), code(403));
  await assert.rejects(broker.close(owner, room, secret()), code(403));
  await assert.rejects(broker.detach(owner, room, secret()), code(403));
  const waiting = poll(broker, owner, room, input.recovery.attachment); await flush(); clock.advance(20_000);
  assert.deepEqual(await waiting, { requests: [], recovery: { version: 1, recoverUntil: clock.now + HOST_RECOVERY_GRACE_MS } });
  assert.equal((await broker.lookup(room.slug))?.online, true);
  assert.equal(broker.activitySnapshot().onlineCount, 1);
}));

test('detach is offline and replay-safe; recovery rotates only host attachment and duplicate ack never renews grace', () => fixture(async ({ broker, clock, owner, room, input }) => {
  const initial = await broker.detach(owner, room, input.recovery.attachment);
  clock.advance(5000); assert.deepEqual(await broker.detach(owner, room, input.recovery.attachment), initial);
  assert.equal((await broker.lookup(room.slug))?.online, false);
  await assert.rejects(poll(broker, owner, room, input.recovery.attachment), code(409, 'host-detached'));
  const recover = { ...identity(room), operationId: randomUUID(), secret: input.recovery.secret, attachment: secret(), previousAttachment: input.recovery.attachment };
  await assert.rejects(broker.recover(randomUUID(), recover), code(403, 'owner-forbidden'));
  await assert.rejects(broker.recover(owner, { ...recover, secret: secret() }), code(403));
  const resumed = await broker.recover(owner, recover);
  assert.deepEqual(identity(resumed), identity(room)); assert.equal(resumed.publicUrl, room.publicUrl);
  assert.deepEqual(resumed.recovery, initial.recovery);
  await assert.rejects(broker.close(owner, room, input.recovery.attachment), code(403));
  const waiting = poll(broker, owner, room, recover.attachment); await flush(); clock.advance(20_000); const ack = await waiting;
  assert.ok(ack.recovery!.recoverUntil > resumed.recovery!.recoverUntil);
  assert.deepEqual(await broker.recover(owner, recover), resumed);
  await assert.rejects(broker.recover(owner, { ...recover, previousAttachment: secret() }), code(409, 'recovery-conflict'));
  const next = { ...recover, operationId: randomUUID(), attachment: secret(), previousAttachment: recover.attachment };
  await broker.recover(owner, next);
  await assert.rejects(broker.recover(owner, { ...recover, operationId: randomUUID() }), code(409, 'recovery-conflict'));
  await assert.rejects(broker.recover(owner, recover), code(409, 'recovery-conflict'));
  await assert.rejects(poll(broker, owner, room, recover.attachment), code(403));
}));

test('recovery expires at exactly fifteen minutes without traffic and cannot exceed hard lease expiry', async () => {
  for (const leaseMs of [undefined, 60_000]) await fixture(async ({ broker, store, clock, owner, room, input }) => {
    const until = room.recovery!.recoverUntil;
    clock.advance(until - clock.now - 1);
    assert.equal((await broker.lookup(room.slug))?.online, false);
    clock.advance(1); await flush();
    await assert.rejects(broker.recover(owner, { ...identity(room), secret: input.recovery.secret, attachment: secret(), previousAttachment: input.recovery.attachment, operationId: randomUUID() }), code(410));
    await assert.rejects(broker.invoke(room, { operation: 'admission', payload: {} }), code(410));
    assert.ok(store.lookup(room.slug)?.active !== true);
  }, leaseMs);
});

test('detach never redelivers an uncertain mutation or permits its retired host reply', () => fixture(async ({ broker, clock, owner, room, input }) => {
  const waiting = poll(broker, owner, room, input.recovery.attachment);
  const response = broker.invoke(room, { operation: 'admission', payload: {} });
  const rejected = assert.rejects(response, code(503, 'request-uncertain'));
  const delivered = await waiting; assert.equal(delivered.requests.length, 1);
  await broker.detach(owner, room, input.recovery.attachment); await rejected;
  const recover = { ...identity(room), secret: input.recovery.secret, attachment: secret(), previousAttachment: input.recovery.attachment, operationId: randomUUID() };
  await broker.recover(owner, recover);
  await assert.rejects(broker.reply(owner, { ...identity(room), responses: [{ requestId: delivered.requests[0].requestId, status: 200,
    body: { showId: 'synthetic-show', hostEpoch: 'synthetic-epoch', revision: 1 } }] }, input.recovery.attachment), code(403));
  const next = poll(broker, owner, room, recover.attachment); await flush(); clock.advance(20_000);
  assert.deepEqual((await next).requests, []);
}));

test('a delayed poll timeout cannot renew recovery after the event loop was suspended past its deadline', () => fixture(async ({ broker, clock, owner, room, input }) => {
  const waiting = poll(broker, owner, room, input.recovery.attachment), rejected = assert.rejects(waiting, code(410));
  await flush();
  const pollTimer = [...clock.timers.values()].sort((a, b) => a.at - b.at)[0];
  clock.now = room.recovery!.recoverUntil + 1;
  pollTimer.run(); await rejected;
  await assert.rejects(broker.recover(owner, { ...identity(room), secret: input.recovery.secret, attachment: secret(), previousAttachment: input.recovery.attachment, operationId: randomUUID() }), code(410));
}));

test('a delayed pre-recovery poll cannot reattach after rotation or detach', () => fixture(async ({ broker, owner, room, input, hooks }) => {
  const gate = deferred<RoomLease>(); hooks.read = () => gate.promise;
  const stale = poll(broker, owner, room, input.recovery.attachment), rejected = assert.rejects(stale, code(403));
  await flush();
  await broker.recover(owner, { ...identity(room), secret: input.recovery.secret, attachment: secret(), previousAttachment: input.recovery.attachment, operationId: randomUUID() });
  gate.resolve({ ...room, ownerId: owner, active: true }); await rejected;
}));

test('explicit close fences a delayed recover before persistence completes and permanently defeats retry', () => fixture(async ({ broker, store, owner, room, input, hooks }) => {
  const gate = deferred<RoomLease>(), closeGate = deferred<void>(); hooks.read = () => gate.promise;
  const recovering = broker.recover(owner, { ...identity(room), secret: input.recovery.secret, attachment: secret(), previousAttachment: input.recovery.attachment, operationId: randomUUID() });
  const rejected = assert.rejects(recovering, code(410)); await flush();
  hooks.close = () => closeGate.promise;
  const closing = broker.close(owner, room, input.recovery.attachment);
  gate.resolve(store.assertActive(owner, room)); await rejected;
  closeGate.resolve(); await closing;
  await assert.rejects(broker.open(owner, input), code(410));
}));

test('grace does not survive relay shutdown or make inactive reservations releasable while protected', () => fixture(async ({ broker, store, owner, room, input }) => {
  await assert.rejects(broker.release(owner, { ...identity(room), slug: room.slug }), code(409, 'lease-active'));
  await broker.detach(owner, room, input.recovery.attachment);
  await assert.rejects(broker.release(owner, { ...identity(room), slug: room.slug }), code(409));
  await broker.stop(); assert.equal(store.lookup(room.slug)?.active, false);
  await assert.rejects(broker.recover(owner, { ...identity(room), secret: input.recovery.secret, attachment: secret(), previousAttachment: input.recovery.attachment, operationId: randomUUID() }), code(503));
}));
