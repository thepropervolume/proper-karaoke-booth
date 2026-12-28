import { strict as assert } from 'node:assert';
import { randomBytes, randomUUID } from 'node:crypto';
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { createInitialState, type ShowState } from '../../src/domain';
import { DEFAULT_SETTINGS } from '../../src/domain/settings';
import { ROOM_RULES_VERSION } from '../../src/domain/room-rules';
import { InternetQueueClient } from '../../src/main/internet-queue-client';
import { PermanentCoHosts } from '../../src/main/cohost-access';
import { LiveQueueRecoveryFile, parseLiveQueueSavedState, type LiveQueueSavedState } from '../../src/main/live-queue-recovery';
import { RemoteAuthorityCoordinator } from '../../src/main/remote-authority-coordinator';
import { RemoteRelayScope } from '../../src/main/remote-relay-scope';
import { Store } from '../../src/main/store';
import { INTERNET_QUEUE_ORIGIN } from '../../src/remote/internet-session-control';
import { RelayBroker } from '../../src/relay/broker';
import { RelayError, RelayStore } from '../../src/relay/store';

const secret = () => randomBytes(32).toString('base64url');
const pause = () => new Promise<void>(resolve => setTimeout(resolve, 5));
async function until(check: () => boolean) { const end = Date.now() + 3000; while (!check()) { if (Date.now() > end) throw new Error('Fixture deadline exceeded.'); await pause(); } }
const response = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });

function fixture(preferences = { autoEnableLiveQueue: true, smartLiveQueueRecovery: true }) {
  const directory = mkdtempSync(join(tmpdir(), 'booth-private-recovery-'));
  const configurationFile = join(directory, 'connection.json'), file = join(directory, 'recovery.json'), database = join(directory, 'show.sqlite');
  let ownerId = randomUUID(), ownerToken = secret(); const device = secret();
  writeFileSync(configurationFile, JSON.stringify({ baseUrl: INTERNET_QUEUE_ORIGIN, ownerToken }), { mode: 0o600 });
  const relayDb = new DatabaseSync(':memory:');
  const broker = new RelayBroker(new RelayStore(relayDb, { publicOrigin: INTERNET_QUEUE_ORIGIN }), { pollTimeoutMs: 30, rpcTimeoutMs: 1000 });
  const operations: { name: string; body: any; attachment: string | null }[] = [];
  let loseRecover = false, loseOpen = false, legacy = false, closeCount = 0, rejectClose = false;
  const fetcher: typeof fetch = async (input, init) => {
    const name = new URL(String(input)).pathname.split('/').at(-1)!, body = JSON.parse(String(init?.body)), headers = new Headers(init?.headers);
    assert.equal(headers.get('Authorization'), 'Bearer ' + ownerToken);
    const attachment = headers.get('X-TPV-Host-Attachment'); operations.push({ name, body, attachment });
    try {
      switch (name) {
        case 'open': {
          if (legacy && body.recovery) return response({ error: 'invalid-open' }, 400);
          const opened = await broker.open(ownerId, body);
          if (loseOpen) { loseOpen = false; throw new Error('Synthetic lost open acknowledgement'); }
          return response(opened);
        }
        case 'recover': {
          const result = await broker.recover(ownerId, body);
          if (loseRecover) { loseRecover = false; throw new Error('Synthetic lost acknowledgement'); }
          return response(result);
        }
        case 'detach': return response(await broker.detach(ownerId, body, attachment ?? undefined));
        case 'poll': return response({ ...body, ...await broker.poll(ownerId, body, init?.signal ?? undefined, undefined, true, true,
          [], false, false, false, undefined, false, false, attachment ?? undefined) });
        case 'reply': return response(await broker.reply(ownerId, body, attachment ?? undefined));
        case 'close': closeCount++; if (rejectClose) return response({ error: 'synthetic-unavailable' }, 503); return response(await broker.close(ownerId, body, attachment ?? undefined));
        case 'release': return response(await broker.release(ownerId, body));
        default: throw new Error('Unexpected synthetic route: ' + name);
      }
    } catch (error) { if (error instanceof RelayError) return response({ error: error.code }, error.status); throw error; }
  };
  function host(deviceIdentity: string | (() => Promise<string>) = device) {
    const store = new Store<ShowState>(database);
    let state = store.load() ?? createInitialState('recovery-show', randomUUID());
    state = { ...state, hostEpoch: randomUUID() };
    if (!state.versions.length) state.versions.push({ id: 'fixture-song', title: 'Original Fixture', artist: 'Fictional', rating: 'clean' });
    store.save(state);
    const coordinator = new RemoteAuthorityCoordinator(store, () => DEFAULT_SETTINGS, value => { state = value; });
    const client = new InternetQueueClient({ coordinator, configurationFile, deviceProof: async () => typeof deviceIdentity === 'string' ? deviceIdentity : deviceIdentity(), fetch: fetcher, reconnectDelayMs: 1,
      coHost: { permanent: new PermanentCoHosts(join(directory, 'cohosts.json')), operate: async () => { throw new Error('No synthetic co-host operation expected.'); } },
      recovery: { file, showIdentity: () => state.showId, preferences: () => preferences } });
    return { client, store, coordinator, state: () => state };
  }
  return { directory, file, database, configurationFile, broker, operations, preferences, host, closeCount: () => closeCount,
    proof: () => device, rejectClose(value: boolean) { rejectClose = value; }, replaceOwner(value: string) { ownerToken = value; ownerId = randomUUID(); },
    loseRecover() { loseRecover = true; }, legacy() { legacy = true; },
    loseOpen() { loseOpen = true; },
    async dispose() { await broker.stop(); relayDb.close(); rmSync(directory, { recursive: true, force: true }); } };
}

test('private checkpoint rejects extra fields, broad permissions and symlinks', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'booth-recovery-storage-')), file = join(directory, 'state.json');
  try {
    const storage = new LiveQueueRecoveryFile(file);
    const value: LiveQueueSavedState = { version: 1, baseUrl: INTERNET_QUEUE_ORIGIN, showId: 'fixture', deviceHash: 'a'.repeat(64), active: false, admissionsOpen: true, slug: 'fixture-room' };
    storage.write(value); assert.deepEqual(storage.read(), value);
    assert.throws(() => parseLiveQueueSavedState({ ...value, token: secret() }));
    assert.throws(() => parseLiveQueueSavedState({ ...value, baseUrl: 'https://example.invalid' }));
    if (process.platform !== 'win32') {
      assert.equal(statSync(file).mode & 0o777, 0o600);
      chmodSync(file, 0o644); assert.throws(() => storage.read(), /private/); chmodSync(file, 0o600);
      const link = join(directory, 'link.json'); symlinkSync(file, link); assert.throws(() => new LiveQueueRecoveryFile(link).read());
    } else t.diagnostic('POSIX modes/symlink checks are covered on Linux; Windows requires its protected profile ACL.');
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test('quit/restart recovers exact participants and receipts with fresh sessions and no historical push replay', async () => {
  const f = fixture(); let a = f.host(), b: ReturnType<typeof f.host> | undefined;
  try {
    await a.client.start({ slug: 'recovery-fixture' });
    await until(() => f.operations.some(op => op.name === 'poll'));
    const room = (await f.broker.lookup('recovery-fixture'))!;
    const resumeSecret = secret();
    const joined = await f.broker.invoke(room, { operation: 'join', payload: { joinId: randomUUID(), resumeSecret, name: 'Fictional Singer',
      expectedRevision: a.state().revision, roomRulesVersion: ROOM_RULES_VERSION, singerIdentity: true, accountKey: 'a'.repeat(64) } });
    const guest = joined.body as { singerId: string; session: string };
    const snap = (await f.broker.invoke(room, { operation: 'snapshot', session: guest.session, payload: {} })).body as { showId: string; hostEpoch: string; revision: number };
    const commandId = randomUUID();
    const original = await f.broker.invoke(room, { operation: 'request', session: guest.session, payload: { command: {
      commandId, showId: snap.showId, hostEpoch: snap.hostEpoch, expectedRevision: snap.revision, versionId: 'fixture-song' } } });
    assert.equal((original.body as { ok: boolean }).ok, true);
    const scopeId = JSON.parse(readFileSync(f.file, 'utf8')).checkpoint.scopeId;
    const authority = a.coordinator.getAuthority();
    authority.sendDjAlert({ commandId: 'before-recovery', body: 'Synthetic old inbox message', target: guest.singerId }, scopeId);
    assert.equal(await a.client.shutdown(), true);
    assert.equal((await f.broker.lookup('recovery-fixture'))?.online, false);
    assert.equal(f.closeCount(), 0, 'Graceful recovery quit detaches instead of closing.');
    a.store.close(); b = f.host();
    await b.client.startup();
    const resumedRoom = (await f.broker.lookup('recovery-fixture'))!;
    assert.equal(resumedRoom.roomId, room.roomId); assert.equal(resumedRoom.generation, room.generation);
    const stale = await f.broker.invoke(room, { operation: 'snapshot', session: guest.session, payload: {} });
    assert.equal(stale.status, 400, 'Fresh process bearer fence remains in force.');
    const resumed = (await f.broker.invoke(room, { operation: 'resume', payload: { resumeSecret } })).body as { singerId: string; session: string };
    assert.equal(resumed.singerId, guest.singerId); assert.notEqual(resumed.session, guest.session);
    assert.deepEqual((await f.broker.invoke(room, { operation: 'outcome', session: resumed.session, payload: { commandId } })).body, original.body);
    assert.equal(b.state().requests.length, 1);
    assert.equal(b.client.status().screenActive, false);
    const restoredScope = new LiveQueueRecoveryFile(f.file).read()!.checkpoint!.scopeId;
    assert.deepEqual(b.coordinator.getAuthority().backgroundInbox(room.generation, restoredScope), []);
    assert.equal(b.coordinator.getAuthority().notifications(resumed.session, restoredScope).length, 1);
    await b.client.stop(); assert.equal(new LiveQueueRecoveryFile(f.file).read()!.active, false);
    assert.equal(await b.client.releaseUnusedReservation('recovery-fixture'), true);
    assert.doesNotMatch(JSON.stringify(b.client.status()), new RegExp(resumeSecret));
  } finally { if (b) { await b.client.stop().catch(() => {}); b.store.close(); } else { await a.client.stop().catch(() => {}); a.store.close(); } await f.dispose(); }
});

test('lost recovery acknowledgement is retried only as same operation; explicit End closes its new attachment', async () => {
  const f = fixture(); const a = f.host(); let b: ReturnType<typeof f.host> | undefined;
  try {
    await a.client.start({ slug: 'uncertain-recovery' }); assert.equal(await a.client.shutdown(), true); a.store.close();
    b = f.host(); f.loseRecover(); await b.client.startup(); assert.equal(b.client.status().state, 'failed');
    const pending = new LiveQueueRecoveryFile(f.file).read()!.checkpoint!.pending!;
    assert.ok(pending); await b.client.stop();
    assert.equal(new LiveQueueRecoveryFile(f.file).read()!.active, false);
    const recoveries = f.operations.filter(op => op.name === 'recover'); assert.equal(recoveries.length, 2);
    assert.deepEqual(recoveries[0].body, recoveries[1].body);
    assert.equal(f.operations.filter(op => op.name === 'close').at(-1)!.attachment, pending.attachment);
    assert.equal((await f.broker.lookup('uncertain-recovery'))?.online, false);
  } finally { if (b) { await b.client.stop().catch(() => {}); b.store.close(); } else { await a.client.stop().catch(() => {}); a.store.close(); } await f.dispose(); }
});

test('uncertain recovery-enabled open is reconciled only to close, retaining terminal cleanup across a later failure', async () => {
  const f = fixture(); const a = f.host(); let b: ReturnType<typeof f.host> | undefined;
  try {
    f.loseOpen(); await assert.rejects(a.client.start({ slug: 'uncertain-initial-open' }), /could not confirm/);
    f.rejectClose(true); await assert.rejects(a.client.stop(), /cleanup is incomplete/);
    const terminal = new LiveQueueRecoveryFile(f.file).read()!;
    assert.equal(terminal.active, false); assert.ok(terminal.cleanup); assert.equal(terminal.checkpoint, undefined);
    const opens = f.operations.filter(op => op.name === 'open'); assert.equal(opens.length, 2); assert.deepEqual(opens[0].body, opens[1].body);
    assert.equal(f.operations.filter(op => op.name === 'close').at(-1)!.attachment, terminal.cleanup!.attachment);
    a.store.close(); f.rejectClose(false); b = f.host(); await b.client.stop();
    assert.equal(new LiveQueueRecoveryFile(f.file).read()!.cleanup, undefined);
  } finally { f.rejectClose(false); if (b) { await b.client.stop().catch(() => {}); b.store.close(); } await f.dispose(); }
});

test('auto-only retains last-active intent on quit but explicit Stop overrides; smart-only requires manual Resume', async () => {
  for (const smart of [false, true]) {
    const f = fixture({ autoEnableLiveQueue: !smart, smartLiveQueueRecovery: smart }); const a = f.host(); let b: ReturnType<typeof f.host> | undefined;
    try {
      await a.client.start({ slug: 'intent-fixture' }); assert.equal(await a.client.shutdown(), true); a.store.close();
      assert.equal(new LiveQueueRecoveryFile(f.file).read()!.active, true);
      b = f.host(); await b.client.startup();
      assert.equal(b.client.status().state, smart ? 'stopped' : 'online');
      if (smart) { assert.equal(b.client.status().recoveryAvailable, true); await b.client.resume(); }
      await b.client.stop(); assert.equal(new LiveQueueRecoveryFile(f.file).read()!.active, false);
    } finally { if (b) { await b.client.stop().catch(() => {}); b.store.close(); } else { await a.client.stop().catch(() => {}); a.store.close(); } await f.dispose(); }
  }
});

test('shared managed credentials cannot recover another device and old relays safely use ordinary close', async () => {
  for (const legacy of [false, true]) {
    const f = fixture(); const a = f.host(); let b: ReturnType<typeof f.host> | undefined;
    try {
      if (legacy) f.legacy();
      await a.client.start({ slug: 'compatibility-room' }); assert.equal(await a.client.shutdown(), true); a.store.close();
      if (legacy) { assert.equal(f.closeCount(), 1); assert.equal(new LiveQueueRecoveryFile(f.file).read()!.checkpoint, undefined); }
      else {
        b = f.host(secret()); await b.client.startup();
        assert.equal(b.client.status().state, 'stopped'); assert.equal(b.client.status().recoveryAvailable, false);
        assert.equal(f.operations.filter(op => op.name === 'recover').length, 0);
      }
    } finally { if (b) { await b.client.stop().catch(() => {}); b.store.close(); } await f.dispose(); }
  }
});

test('End before startup durably fences intent before identity lookup and closes the authenticated disk checkpoint', async () => {
  const f = fixture(); const a = f.host(); let b: ReturnType<typeof f.host> | undefined, release!: () => void;
  try {
    await a.client.start({ slug: 'early-end-fixture' }); await a.client.shutdown(); a.store.close();
    const gate = new Promise<void>(resolve => { release = resolve; });
    b = f.host(async () => { await gate; return f.proof(); });
    const stopping = b.client.stop();
    const terminal = new LiveQueueRecoveryFile(f.file).read()!;
    assert.equal(terminal.active, false); assert.ok(terminal.cleanup); assert.equal(terminal.checkpoint, undefined);
    assert.equal(f.closeCount(), 0);
    release(); await stopping;
    assert.equal(f.closeCount(), 1); assert.equal(new LiveQueueRecoveryFile(f.file).read()!.cleanup, undefined);
  } finally { release?.(); if (b) { await b.client.stop().catch(() => {}); b.store.close(); } await f.dispose(); }
});

test('early Start cannot replace a recovery discovered during delayed identity loading', async () => {
  const f = fixture(); const a = f.host(); let b: ReturnType<typeof f.host> | undefined, release!: () => void;
  try {
    await a.client.start({ slug: 'early-start-fixture' }); await a.client.shutdown(); a.store.close();
    const before = new LiveQueueRecoveryFile(f.file).read()!.checkpoint;
    const gate = new Promise<void>(resolve => { release = resolve; });
    b = f.host(async () => { await gate; return f.proof(); });
    const starting = b.client.start({ slug: 'different-fixture' }); release();
    await assert.rejects(starting, /Resume the previous/);
    assert.deepEqual(new LiveQueueRecoveryFile(f.file).read()!.checkpoint, before);
    assert.equal(f.operations.filter(op => op.name === 'open').length, 1);
  } finally { release?.(); if (b) { await b.client.stop().catch(() => {}); b.store.close(); } await f.dispose(); }
});

test('quitting a manual recovery choice preserves the original deadline without any network renewal', async () => {
  const f = fixture({ autoEnableLiveQueue: false, smartLiveQueueRecovery: true }); const a = f.host(); let b: ReturnType<typeof f.host> | undefined;
  try {
    await a.client.start({ slug: 'manual-choice' }); await a.client.shutdown(); a.store.close();
    const before = new LiveQueueRecoveryFile(f.file).read()!.checkpoint;
    b = f.host(); await b.client.startup(); const calls = f.operations.length;
    assert.equal(await b.client.shutdown(), true);
    assert.deepEqual(new LiveQueueRecoveryFile(f.file).read()!.checkpoint, before);
    assert.equal(f.operations.length, calls); assert.equal(f.closeCount(), 0);
  } finally { if (b) { await b.client.stop().catch(() => {}); b.store.close(); } await f.dispose(); }
});

test('closed admissions stay closed across automatic startup and explicit recovery', async () => {
  const f = fixture(); const a = f.host(); let b: ReturnType<typeof f.host> | undefined;
  try {
    await a.client.start({ slug: 'closed-admissions' }); a.client.setAdmissions(false);
    await a.client.shutdown(); a.store.close(); b = f.host(); await b.client.startup();
    assert.equal(b.client.status().state, 'stopped'); assert.equal(b.client.status().recoveryAvailable, true);
    await b.client.resume(); assert.equal(b.client.status().admissionsOpen, false); assert.equal(b.client.status().joinUrl, null);
    b.client.setAdmissions(true); assert.equal(b.client.status().joinUrl, INTERNET_QUEUE_ORIGIN + '/closed-admissions');
  } finally { if (b) { await b.client.stop().catch(() => {}); b.store.close(); } await f.dispose(); }
});

test('an unrelated save with both flags off does not prevent deliberately enabling Auto for the active room', async () => {
  const f = fixture({ autoEnableLiveQueue: false, smartLiveQueueRecovery: false }); const a = f.host(); let b: ReturnType<typeof f.host> | undefined;
  try {
    await a.client.start({ slug: 'preferences-fixture' }); a.client.preferencesChanged();
    f.preferences.autoEnableLiveQueue = true; a.client.preferencesChanged();
    assert.equal(new LiveQueueRecoveryFile(f.file).read()!.active, true);
    await a.client.shutdown(); a.store.close(); b = f.host(); await b.client.startup();
    assert.equal(b.client.status().state, 'online');
  } finally { if (b) { await b.client.stop().catch(() => {}); b.store.close(); } await f.dispose(); }
});

test('failed End retains only terminal cleanup authority for a new process, never a resumable intent', async () => {
  const f = fixture(); const a = f.host(); let b: ReturnType<typeof f.host> | undefined;
  try {
    await a.client.start({ slug: 'terminal-cleanup' }); f.rejectClose(true);
    await assert.rejects(a.client.stop(), /cleanup is incomplete/);
    const terminal = new LiveQueueRecoveryFile(f.file).read()!;
    assert.equal(terminal.active, false); assert.equal(terminal.checkpoint, undefined); assert.ok(terminal.cleanup);
    a.store.close(); b = f.host(); await b.client.startup(); assert.equal(b.client.status().state, 'failed');
    assert.equal(b.client.status().recoveryAvailable, false); f.rejectClose(false);
    b.store.disableRemoteQueue(); await b.client.stop();
    assert.throws(() => b!.coordinator.getAuthority(), /shutting down/);
    assert.equal(new LiveQueueRecoveryFile(f.file).read()!.cleanup, undefined); assert.equal(f.closeCount(), 2);
  } finally { f.rejectClose(false); if (b) { await b.client.stop().catch(() => {}); b.store.close(); } await f.dispose(); }
});

test('wrong-device End before startup clears unverified cache without closing or releasing the other device room', async () => {
  const f = fixture(); const a = f.host(); let b: ReturnType<typeof f.host> | undefined;
  try {
    await a.client.start({ slug: 'wrong-device-end' }); await a.client.shutdown(); a.store.close();
    const calls = f.operations.length; b = f.host(secret()); await b.client.stop();
    assert.equal(f.operations.length, calls); assert.equal(existsSync(f.file), false);
    assert.equal(await b.client.releaseUnusedReservation('wrong-device-end'), false);
    assert.equal(f.operations.length, calls);
  } finally { if (b) { await b.client.stop().catch(() => {}); b.store.close(); } await f.dispose(); }
});

test('quit while startup identity is pending preserves a bound manual checkpoint without renewal', async () => {
  const f = fixture({ autoEnableLiveQueue: false, smartLiveQueueRecovery: true }); const a = f.host();
  let b: ReturnType<typeof f.host> | undefined, release!: () => void;
  try {
    await a.client.start({ slug: 'early-quit-fixture' }); await a.client.shutdown(); a.store.close();
    const before = new LiveQueueRecoveryFile(f.file).read()!, calls = f.operations.length;
    const gate = new Promise<void>(resolve => { release = resolve; });
    b = f.host(async () => { await gate; return f.proof(); });
    const starting = b.client.startup();
    assert.equal(b.client.needsShutdownWait(), true);
    b.store.disableRemoteQueue(); const quitting = b.client.shutdown();
    assert.deepEqual(new LiveQueueRecoveryFile(f.file).read(), before);
    release(); await starting; assert.equal(await quitting, true);
    assert.deepEqual(new LiveQueueRecoveryFile(f.file).read(), before); assert.equal(f.operations.length, calls);
  } finally { release?.(); if (b) { await b.client.stop().catch(() => {}); b.store.close(); } await f.dispose(); }
});

test('a deliberate connection import resets identity before recording the next recoverable room', { skip: process.platform === 'win32' }, async () => {
  const f = fixture(); const a = f.host(); let b: ReturnType<typeof f.host> | undefined;
  try {
    await a.client.start({ slug: 'old-connection' }); await a.client.stop(); await a.client.releaseUnusedReservation('old-connection');
    const nextOwner = secret(), imported = join(f.directory, 'new-owner.json');
    writeFileSync(imported, JSON.stringify({ baseUrl: INTERNET_QUEUE_ORIGIN, ownerToken: nextOwner }), { mode: 0o600 });
    await a.client.importConnection(imported); f.replaceOwner(nextOwner);
    await a.client.start({ slug: 'new-connection' }); await a.client.shutdown(); a.store.close();
    b = f.host(); await b.client.startup(); assert.equal(b.client.status().state, 'online'); assert.equal(b.client.status().slug, 'new-connection');
  } finally { if (b) { await b.client.stop().catch(() => {}); b.store.close(); } await f.dispose(); }
});
