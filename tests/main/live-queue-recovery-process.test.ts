import assert from 'node:assert/strict';
import { fork, type ChildProcess } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { ROOM_RULES_VERSION } from '../../src/domain/room-rules';
import { RelayBroker } from '../../src/relay/broker';
import { startQueueRelayService } from '../../src/relay/http';
import { RelayStore } from '../../src/relay/store';
import { SingerClient } from '../../src/remote/client';
import { internetGuestTransport, lookupInternetSingerRoom } from '../../src/remote/internet-transport';
import { INTERNET_QUEUE_ORIGIN } from '../../src/remote/internet-session-control';
import { recoveryLoopbackFetch } from '../helpers/recovery-loopback-fetch';

function message(child: ChildProcess, type: string): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { cleanup(); reject(new Error('Isolated host response timed out: ' + type)); }, 12_000);
    const cleanup = () => { clearTimeout(timer); child.off('message', receive); child.off('exit', exit); };
    const receive = (value: unknown) => {
      if (value && typeof value === 'object' && 'type' in value && value.type === type) { cleanup(); resolve(value as Record<string, unknown>); }
    };
    const exit = () => { cleanup(); reject(new Error('Isolated host exited before ' + type)); };
    child.on('message', receive); child.once('exit', exit);
  });
}

test('SIGKILL then a new host process recovers the same singer and receipt over isolated HTTP', { timeout: 35_000 }, async () => {
  const profile = mkdtempSync(join(tmpdir(), 'tpv-process-recovery-'));
  const token = randomBytes(32).toString('base64url'), owner = randomUUID();
  writeFileSync(join(profile, 'connection.json'), JSON.stringify({ baseUrl: INTERNET_QUEUE_ORIGIN, ownerToken: token }), { mode: 0o600 });
  const db = new DatabaseSync(':memory:'), store = new RelayStore(db, { publicOrigin: INTERNET_QUEUE_ORIGIN });
  const broker = new RelayBroker(store, { pollTimeoutMs: 100 });
  const relay = await startQueueRelayService({ publicOrigin: INTERNET_QUEUE_ORIGIN, broker, port: 0,
    owners: [{ id: owner, tokenSha256: createHash('sha256').update(token).digest('hex') }], staticHandler: async () => false,
    closeDependencies: () => db.close() });
  const children: ChildProcess[] = [];
  const launch = (mode: string) => {
    const child = fork(fileURLToPath(new URL('./fixtures/live-queue-host-process.ts', import.meta.url)), [profile, String(relay.port), mode], {
      execArgv: ['--import', 'tsx'], stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
    });
    child.stderr?.resume(); children.push(child); return child;
  };
  try {
    const first = launch('start'); assert.equal((await message(first, 'ready')).state, 'online');
    const fetcher = recoveryLoopbackFetch(relay.port);
    const room = await lookupInternetSingerRoom('crash-recovery-fixture', fetcher);
    const singer = new SingerClient(internetGuestTransport(room, { fetch: fetcher }), '', () => randomBytes(32).toString('base64url'));
    await singer.join('Fictional Crash Singer', () => {}, { roomRulesVersion: ROOM_RULES_VERSION });
    assert.equal(singer.state().joined, true);
    const before = singer.state().snapshot!;
    assert.equal(await singer.request('synthetic-recording', () => {}), true);
    await singer.refresh(() => {});
    const requestId = singer.state().snapshot!.requests[0].id;
    const alerted = message(first, 'alerted'); first.send({ action: 'alert', singerId: before.singerId });
    assert.equal((await alerted).count, 1);
    await singer.refresh(() => {});
    assert.ok(singer.state().snapshot!.singerInbox?.some(event => event.body === 'Synthetic pre-crash alert'));
    const exited = once(first, 'exit'); first.kill('SIGKILL'); await exited;

    const second = launch('startup'); assert.equal((await message(second, 'ready')).state, 'online');
    const currentRoom = await lookupInternetSingerRoom(room.slug, fetcher);
    assert.equal(currentRoom.roomId, room.roomId); assert.equal(currentRoom.generation, room.generation);
    // The real singer transport receives the old process's rejected bearer,
    // resumes with its private secret and verifies its original singerId.
    singer.requireFreshSnapshot(() => {}); await singer.refresh(() => {}, { wake: true });
    const after = singer.state().snapshot!;
    assert.equal(singer.state().connection, 'live');
    assert.equal(after.singerId, before.singerId);
    assert.notEqual(after.hostEpoch, before.hostEpoch);
    assert.equal(after.requests.length, 1); assert.equal(after.requests[0].id, requestId);
    assert.ok(after.singerInbox?.some(event => event.body === 'Synthetic pre-crash alert'), 'Private inbox continuity survives a genuinely new host epoch.');
    const inspected = message(second, 'inspection'); second.send({ action: 'inspect' });
    assert.deepEqual(await inspected, { type: 'inspection', requests: 1, playback: null });
    const stopped = message(second, 'stopped'); second.send({ action: 'stop' });
    assert.equal((await stopped).state, 'stopped');
    assert.equal((await lookupInternetSingerRoom(room.slug, fetcher)).online, false);
  } finally {
    for (const child of children) if (child.exitCode === null && child.signalCode === null) {
      const exited = once(child, 'exit'); child.kill('SIGKILL'); await exited;
    }
    await relay.stop(); rmSync(profile, { recursive: true, force: true });
  }
});
