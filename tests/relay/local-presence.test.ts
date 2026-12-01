import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { inspect } from 'node:util';
import test from 'node:test';
import { deriveDeviceProofOwner, LOCAL_PRESENCE_TTL_MS, LocalShowPresence } from '../../src/relay/local-presence';
import { MobileHostAccess } from '../../src/relay/mobile-access';
import { RelayError } from '../../src/relay/store';

const none = new Set<string>();
const initialTime = Date.UTC(2026, 11, 1);
function fixture() {
  let time = initialTime;
  return { presence: new LocalShowPresence({ now: () => time }), get time() { return time; }, set time(value: number) { time = value; } };
}
const error = (status: number, code: string) => (value: unknown) => value instanceof RelayError && value.status === status && value.code === code;

test('device proof derives the existing owner without issuing or revoking host access', () => {
  const proof = randomBytes(32).toString('base64url'), access = new MobileHostAccess(() => initialTime);
  const host = access.issue(proof), owner = access.authenticate(host.token);
  assert.equal(deriveDeviceProofOwner('A'.repeat(43)), 'f17e0001-a730-439b-8e74-f3451f475ba4', 'fixed mapping vector calculated independently with SHA256');
  assert.match(deriveDeviceProofOwner(proof), /^f17e0001-[a-f0-9]{4}-4[a-f0-9]{3}-8[a-f0-9]{3}-[a-f0-9]{12}$/);
  assert.equal(deriveDeviceProofOwner(proof), owner);
  assert.equal(deriveDeviceProofOwner(proof), deriveDeviceProofOwner(proof));
  assert.equal(access.authenticate(host.token), owner, 'pure derivation must not replace an existing host capability');
  assert.notEqual(deriveDeviceProofOwner(randomBytes(32).toString('base64url')), owner);
  for (const invalid of ['', 'A'.repeat(42), 'A'.repeat(44), 'A'.repeat(42) + '=', 'A'.repeat(42) + '\n', null, 1, {}])
    assert.throws(() => deriveDeviceProofOwner(invalid as string), error(400, 'invalid-device-proof'));
});

test('enrollment is invisible until the first heartbeat and TTL slides only on heartbeat', () => {
  const f = fixture(), owner = randomUUID(), writer = f.presence.enroll(owner);
  assert.match(writer.token, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(writer.expiresAt, f.time + 75_000);
  assert.deepEqual(f.presence.snapshot(none), { onlineCount: 0, sessions: [], truncated: false });
  f.time += 20_000;
  assert.deepEqual(f.presence.heartbeat(writer.token), { ok: true, expiresAt: f.time + 75_000 });
  const first = f.presence.snapshot(none);
  assert.equal(first.onlineCount, 1); assert.equal(first.truncated, false);
  assert.equal(first.sessions[0].mode, 'local'); assert.match(first.sessions[0].id, /^[A-Za-z0-9_-]{24}$/);
  assert.equal(first.sessions[0].lastContactAt, new Date(f.time).toISOString());
  assert.equal(first.sessions[0].expiresAt, new Date(f.time + 75_000).toISOString());
  f.time += 20_000;
  f.presence.heartbeat(writer.token);
  const second = f.presence.snapshot(none);
  assert.equal(second.sessions[0].id, first.sessions[0].id);
  assert.equal(second.sessions[0].lastContactAt, new Date(f.time).toISOString());
  assert.equal(second.sessions[0].expiresAt, new Date(f.time + 75_000).toISOString());
});

test('expiry boundary is exclusive and an expired writer cannot revive presence', () => {
  const f = fixture(), writer = f.presence.enroll(randomUUID());
  f.presence.heartbeat(writer.token);
  f.time += LOCAL_PRESENCE_TTL_MS - 1;
  assert.equal(f.presence.snapshot(none).onlineCount, 1);
  f.time++;
  assert.deepEqual(f.presence.snapshot(none), { onlineCount: 0, sessions: [], truncated: false });
  assert.throws(() => f.presence.heartbeat(writer.token), error(401, 'presence-unauthorized'));
  assert.throws(() => f.presence.close(writer.token), error(401, 'presence-unauthorized'));
  f.time += 100_000;
  assert.throws(() => f.presence.heartbeat(writer.token), error(401, 'presence-unauthorized'));
  const replacement = f.presence.enroll(randomUUID());
  f.presence.heartbeat(replacement.token); assert.equal(f.presence.snapshot(none).onlineCount, 1);
});

test('an enrollment that never heartbeats also expires and cannot become visible late', () => {
  const f = fixture(), owner = randomUUID(), old = f.presence.enroll(owner);
  f.time += 75_000;
  assert.throws(() => f.presence.heartbeat(old.token), error(401, 'presence-unauthorized'));
  const current = f.presence.enroll(owner); assert.notEqual(current.token, old.token);
  assert.equal(f.presence.snapshot(none).onlineCount, 0);
  f.presence.heartbeat(current.token); assert.equal(f.presence.snapshot(none).onlineCount, 1);
});

test('reenrollment replaces the old writer and rotates the opaque session tag', () => {
  const f = fixture(), owner = randomUUID(), old = f.presence.enroll(owner);
  f.presence.heartbeat(old.token); const oldId = f.presence.snapshot(none).sessions[0].id;
  f.time += 1_000;
  const current = f.presence.enroll(owner);
  assert.notEqual(current.token, old.token);
  assert.equal(f.presence.snapshot(none).onlineCount, 0, 'replacement is invisible until heartbeat');
  assert.throws(() => f.presence.heartbeat(old.token), error(401, 'presence-unauthorized'));
  assert.throws(() => f.presence.close(old.token), error(401, 'presence-unauthorized'));
  f.presence.heartbeat(current.token);
  assert.equal(f.presence.snapshot(none).onlineCount, 1);
  assert.notEqual(f.presence.snapshot(none).sessions[0].id, oldId);
});

test('close requires the current live writer and revoked or unknown tokens cannot affect other owners', () => {
  const f = fixture(), first = f.presence.enroll(randomUUID()), second = f.presence.enroll(randomUUID());
  f.presence.heartbeat(first.token); f.presence.heartbeat(second.token);
  for (const invalid of ['', first.token + 'x', 'Bearer ' + first.token, first.token + '\n', randomBytes(32).toString('base64url'), undefined, {}]) {
    assert.throws(() => f.presence.heartbeat(invalid as string), error(401, 'presence-unauthorized'));
    assert.throws(() => f.presence.close(invalid as string), error(401, 'presence-unauthorized'));
  }
  assert.deepEqual(f.presence.close(first.token), { ok: true });
  assert.throws(() => f.presence.close(first.token), error(401, 'presence-unauthorized'));
  assert.throws(() => f.presence.heartbeat(first.token), error(401, 'presence-unauthorized'));
  assert.equal(f.presence.snapshot(none).onlineCount, 1);
  assert.deepEqual(f.presence.heartbeat(second.token), { ok: true, expiresAt: f.time + 75_000 });
  const pending = f.presence.enroll(randomUUID());
  assert.deepEqual(f.presence.close(pending.token), { ok: true }, 'a writer may close before its first heartbeat');
  assert.throws(() => f.presence.heartbeat(pending.token), error(401, 'presence-unauthorized'));
});

test('snapshots are detached and read-only, never renew expiry, and suppress exact internet owners', () => {
  const f = fixture(), firstOwner = randomUUID(), secondOwner = randomUUID();
  const first = f.presence.enroll(firstOwner), second = f.presence.enroll(secondOwner);
  f.presence.heartbeat(first.token); f.presence.heartbeat(second.token);
  const before = inspect(f.presence, { depth: null });
  const suppressed = new Set([firstOwner]);
  const visible = f.presence.snapshot(suppressed);
  assert.equal(visible.onlineCount, 1); assert.equal(visible.sessions.length, 1);
  assert.deepEqual(suppressed, new Set([firstOwner]));
  assert.equal(inspect(f.presence, { depth: null }), before);
  assert.equal(f.presence.snapshot(none).onlineCount, 2, 'suppression must not revoke the local writer');
  visible.sessions[0].id = 'caller-mutation'; visible.sessions.length = 0; visible.onlineCount = 99;
  assert.equal(f.presence.snapshot(suppressed).onlineCount, 1);
  assert.notEqual(f.presence.snapshot(suppressed).sessions[0].id, 'caller-mutation');
  assert.equal(f.presence.snapshot(new Set([firstOwner, secondOwner])).onlineCount, 0);
  f.time += 75_000;
  const atExpiry = inspect(f.presence, { depth: null });
  assert.equal(f.presence.snapshot(none).onlineCount, 0);
  assert.equal(inspect(f.presence, { depth: null }), atExpiry, 'even expiry observations do not mutate the registry');
});

test('capacity includes pending enrollments, allows replacement, and reclaims expired entries on enrollment', () => {
  const f = fixture(), owners = Array.from({ length: 200 }, () => randomUUID());
  const writers = owners.map(owner => f.presence.enroll(owner));
  assert.throws(() => f.presence.enroll(randomUUID()), error(503, 'presence-capacity'));
  assert.equal(f.presence.snapshot(none).onlineCount, 0);
  const replacement = f.presence.enroll(owners[0]);
  assert.throws(() => f.presence.heartbeat(writers[0].token), error(401, 'presence-unauthorized'));
  f.presence.heartbeat(replacement.token); assert.equal(f.presence.snapshot(none).onlineCount, 1);
  f.presence.close(replacement.token);
  const freed = f.presence.enroll(randomUUID()); f.presence.heartbeat(freed.token);
  assert.throws(() => f.presence.enroll(randomUUID()), error(503, 'presence-capacity'));
  f.time += 75_000;
  const afterExpiry = f.presence.enroll(randomUUID()); f.presence.heartbeat(afterExpiry.token);
  assert.equal(f.presence.snapshot(none).onlineCount, 1);
  assert.throws(() => f.presence.heartbeat(freed.token), error(401, 'presence-unauthorized'));
});

test('bounded snapshots preserve the true count and redact owner identities, proofs and capabilities', () => {
  const f = fixture(), proof = randomBytes(32).toString('base64url'), owners = [deriveDeviceProofOwner(proof), ...Array.from({ length: 199 }, () => randomUUID())];
  const writers = owners.map(owner => f.presence.enroll(owner));
  for (const writer of writers) f.presence.heartbeat(writer.token);
  const snapshot = f.presence.snapshot(none);
  assert.equal(snapshot.onlineCount, 200); assert.equal(snapshot.sessions.length, 100); assert.equal(snapshot.truncated, true);
  assert.equal(new Set(snapshot.sessions.map(row => row.id)).size, 100);
  assert.equal(new Set(writers.map(row => row.token)).size, 200);
  for (const row of snapshot.sessions) assert.deepEqual(Object.keys(row).sort(), ['expiresAt', 'id', 'lastContactAt', 'mode']);
  const exported = JSON.stringify(snapshot), stored = inspect(f.presence, { depth: null, maxArrayLength: null });
  for (const privateValue of [...owners, proof, ...writers.map(row => row.token), 'ownerId', 'tokenHash', 'deviceProof', 'hostKind', 'slug', 'queue'])
    assert.ok(!exported.includes(privateValue), 'private value leaked into snapshot');
  for (const secret of [proof, ...writers.map(row => row.token)]) assert.ok(!stored.includes(secret), 'raw secret retained in registry');
  const subset = f.presence.snapshot(new Set(owners.slice(0, 100)));
  assert.equal(subset.onlineCount, 100); assert.equal(subset.sessions.length, 100); assert.equal(subset.truncated, false);
});

test('restarting the memory registry invalidates writers and never provides a stable exported identity', () => {
  const owner = randomUUID(), first = new LocalShowPresence({ now: () => initialTime });
  const old = first.enroll(owner); first.heartbeat(old.token); const oldId = first.snapshot(none).sessions[0].id;
  const restarted = new LocalShowPresence({ now: () => initialTime });
  assert.throws(() => restarted.heartbeat(old.token), error(401, 'presence-unauthorized'));
  assert.throws(() => restarted.close(old.token), error(401, 'presence-unauthorized'));
  const current = restarted.enroll(owner); restarted.heartbeat(current.token);
  assert.notEqual(current.token, old.token); assert.notEqual(restarted.snapshot(none).sessions[0].id, oldId);
});

test('invalid owners and invalid or backward clocks fail closed without renewing presence', () => {
  const f = fixture();
  for (const owner of ['', 'private-show-name', 'https://queue.invalid/show', 'A'.repeat(500), null])
    assert.throws(() => f.presence.enroll(owner as string), error(400, 'invalid-presence-owner'));
  const writer = f.presence.enroll(randomUUID()); f.presence.heartbeat(writer.token);
  for (const value of [Number.NaN, Number.POSITIVE_INFINITY, -1, 1.5, Number.MAX_SAFE_INTEGER, initialTime - 1]) {
    f.time = value;
    assert.throws(() => f.presence.snapshot(none), error(503, 'clock-unavailable'));
    assert.throws(() => f.presence.heartbeat(writer.token), error(503, 'clock-unavailable'));
    assert.throws(() => f.presence.close(writer.token), error(503, 'clock-unavailable'));
    assert.throws(() => f.presence.enroll(randomUUID()), error(503, 'clock-unavailable'));
  }
  f.time = initialTime;
  assert.equal(f.presence.snapshot(none).onlineCount, 1);
  assert.equal(f.presence.snapshot(none, initialTime + 75_000).onlineCount, 0);
  assert.equal(f.presence.snapshot(none).onlineCount, 1, 'an explicit observation time does not mutate the stored clock or lease');
});
