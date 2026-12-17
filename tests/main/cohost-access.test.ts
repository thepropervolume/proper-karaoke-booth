import { strict as assert } from 'node:assert';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { PermanentCoHosts, RoomCoHosts, type CoHostAuthority } from '../../src/main/cohost-access';
import { coHostEmailProof } from '../../src/relay/cohost-email-proof';

const accountKey = 'a'.repeat(64);
const secondAccountKey = 'b'.repeat(64);
const people = [{ singerId: 'guest-one', name: 'Singer' }, { singerId: 'guest-two', name: 'Singer' }];
const show = { showId: 'show', hostEpoch: 'epoch', revision: 4, liveQueue: true, volume: 0.7,
  singers: [], upcoming: [], pending: [], playback: null };
const read: CoHostAuthority = role => ({ role, show });

function setup(t: { after(fn: () => void): void }) {
  const dir = mkdtempSync(join(tmpdir(), 'cohosts-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'cohosts.json');
  const active = new Map(people.map(person => [person.singerId, person.singerId]));
  const room = (identity?: { roomId: string; generation: string }) => new RoomCoHosts(new PermanentCoHosts(path), token => {
    const singer = active.get(token);
    if (!singer) throw new Error('Session ended');
    return singer;
  }, () => people, () => {}, () => identity);
  return { path, room, active };
}

test('room grants belong to an authenticated guest and end with the room; permanent grants require the account on each request', async t => {
  const { path, room } = setup(t);
  const first = room();
  await assert.rejects(first.invoke('bad-session', {}, read));
  assert.deepEqual(await first.invoke('guest-one', {}, read), { role: 'guest' });
  assert.throws(() => first.promote('guest-one', 'permanent'));
  first.promote('guest-one', 'session');
  assert.equal((await first.invoke('guest-one', {}, read)).role, 'session');
  assert.deepEqual(await first.invoke('guest-two', {}, read), { role: 'guest' });
  assert.deepEqual(await room().invoke('guest-one', {}, read), { role: 'guest' });
  await first.invoke('guest-one', { accountKey }, read);
  first.promote('guest-one', 'permanent');
  assert.deepEqual(await first.invoke('guest-one', {}, read), { role: 'guest' });
  assert.equal((await first.invoke('guest-one', { accountKey }, read)).role, 'permanent');
  assert.equal((await room().invoke('guest-two', { accountKey }, read)).role, 'permanent');
  assert.equal(new PermanentCoHosts(path).list().length, 1);
  first.revoke('guest-one');
  assert.deepEqual(await first.invoke('guest-one', { accountKey }, read), { role: 'guest' });
  assert.equal(new PermanentCoHosts(path).list().length, 0);
});

test('email preapproval pins the verified account and rejects proofs from another room generation', async t => {
  const { path, room } = setup(t);
  const permanent = new PermanentCoHosts(path);
  const email = 'performer@example.test';
  permanent.addEmail(email);
  const firstRoom = { roomId: randomUUID(), generation: randomUUID() };
  const secondRoom = { ...firstRoom, generation: randomUUID() };
  const first = room(firstRoom);
  const emailProof = coHostEmailProof(firstRoom, email);
  const matching = { accountKey, emailProof };
  assert.deepEqual(await first.invoke('guest-one', { accountKey }, read), { role: 'guest' });
  assert.equal((await first.invoke('guest-one', matching, read)).role, 'permanent');
  assert.deepEqual(new PermanentCoHosts(path).listEmails(), [{ email, linked: true }]);
  assert.deepEqual(await first.invoke('guest-one', {}, read), { role: 'guest' });
  assert.deepEqual(await first.invoke('guest-two', { ...matching, accountKey: secondAccountKey }, read), { role: 'guest' });
  const next = room(secondRoom);
  assert.deepEqual(await next.invoke('guest-one', matching, read), { role: 'guest' });
  assert.equal((await next.invoke('guest-one', { accountKey, emailProof: coHostEmailProof(secondRoom, email) }, read)).role, 'permanent');
  next.revoke('guest-one');
  assert.deepEqual(new PermanentCoHosts(path).listEmails(), []);
});

test('a failed first email binding preserves existing manually authorized co-host access', async t => {
  const { path, room } = setup(t);
  const permanent = new PermanentCoHosts(path);
  const email = 'performer@example.test';
  permanent.addEmail(email);
  permanent.add(accountKey, 'Trusted Singer');
  const identity = { roomId: randomUUID(), generation: randomUUID() };
  const hosts = room(identity);
  const emailFile = join(dirname(path), 'cohost-email-access.json');
  rmSync(emailFile);
  mkdirSync(emailFile);
  const emailProof = coHostEmailProof(identity, email);
  assert.equal((await hosts.invoke('guest-one', { accountKey, emailProof }, read)).role, 'permanent');
  assert.deepEqual(await hosts.invoke('guest-two', { accountKey: secondAccountKey, emailProof }, read), { role: 'guest' });
  hosts.promote('guest-two', 'session');
  assert.equal((await hosts.invoke('guest-two', { accountKey: secondAccountKey, emailProof }, read)).role, 'session');
});

test('command receipts apply once, return a fresh view and respect revocation during an asynchronous operation', async t => {
  const hosts = setup(t).room();
  hosts.promote('guest-one', 'session');
  let volume = show.volume, writes = 0;
  const operate: CoHostAuthority = (role, authorized, command) => {
    const applied = command?.action === 'volume' && authorized();
    if (applied) { volume = command.volume; writes++; }
    return { role, show: { ...show, volume }, ...(applied ? { outcome: 'applied' } : {}) };
  };
  const command = { id: randomUUID(), action: 'volume', volume: 0.2, showId: show.showId, hostEpoch: show.hostEpoch, revision: show.revision };
  await hosts.invoke('guest-one', { command }, operate);
  volume = 0.5;
  const repeated = await hosts.invoke('guest-one', { command }, operate);
  assert.equal(repeated.role, 'session');
  if (repeated.role === 'session') { assert.equal(repeated.outcome, 'applied'); assert.equal(repeated.show.volume, 0.5); }
  assert.equal(writes, 1);
  await assert.rejects(hosts.invoke('guest-one', { command: { ...command, volume: 0.4 } }, operate), /already used/);
  let unblock!: () => void;
  const wait = new Promise<void>(resolve => { unblock = resolve; });
  const inFlight = hosts.invoke('guest-one', { command: { ...command, id: randomUUID() } }, async (scope, authorized, next) => {
    await wait;
    return operate(scope, authorized, next);
  });
  hosts.revoke('guest-one');
  unblock();
  assert.deepEqual(await inFlight, { role: 'guest' });
  assert.equal(writes, 1);
});

test('the permanent grant targets the current account and an old command cannot rebind it', async t => {
  const { path, room } = setup(t);
  const hosts = room();
  await hosts.invoke('guest-one', { accountKey }, read);
  hosts.promote('guest-one', 'permanent');
  await hosts.invoke('guest-two', { accountKey: secondAccountKey }, read);
  hosts.promote('guest-two', 'permanent');
  assert.equal((await hosts.invoke('guest-one', { accountKey: secondAccountKey }, read)).role, 'permanent');
  const command = { id: randomUUID(), action: 'volume', volume: 0.2, showId: show.showId, hostEpoch: show.hostEpoch, revision: show.revision };
  assert.deepEqual(await hosts.invoke('guest-one', { accountKey, command }, () => assert.fail('An old account cannot control the show')), { role: 'guest' });
  hosts.revoke('guest-one');
  assert.deepEqual(new PermanentCoHosts(path).list().map(grant => grant.key), [accountKey]);
  assert.equal((await hosts.invoke('guest-one', { accountKey }, read)).role, 'permanent');

  await hosts.invoke('guest-one', {}, read);
  assert.deepEqual(hosts.list()[0], { singerId: 'guest-one', canMakePermanent: false });
  assert.throws(() => hosts.promote('guest-one', 'permanent'), /sign in/);
  await hosts.invoke('guest-one', { accountKey: secondAccountKey }, read);
  hosts.promote('guest-one', 'permanent');
  assert.deepEqual(new PermanentCoHosts(path).list().map(grant => grant.key), [accountKey, secondAccountKey]);
});

test('contact sharing uses the current room account and never changes the guest projection', async t => {
  const { room } = setup(t);
  const hosts = room();
  const email = 'singer@example.test';
  const share = { action: 'share', accountKey, email };
  assert.throws(() => hosts.accountContact('guest-one', share), /unavailable/);
  await hosts.invoke('guest-one', { accountKey }, read);
  assert.deepEqual(hosts.accountContact('guest-one', { action: 'read', accountKey }), { shared: false });
  assert.deepEqual(hosts.accountContact('guest-one', share), { shared: true });
  assert.equal(hosts.list()[0].email, email);
  assert.throws(() => hosts.accountContact('guest-two', { action: 'read', accountKey }), /unavailable/);
  assert.deepEqual(await hosts.invoke('guest-one', { accountKey }, read), { role: 'guest' });
  assert.equal(room().list()[0].email, undefined);
  hosts.accountContact('guest-one', { action: 'clear', accountKey });
  assert.equal(hosts.list()[0].email, undefined);
  hosts.accountContact('guest-one', share);
  await hosts.invoke('guest-one', { accountKey: secondAccountKey }, read);
  assert.equal(hosts.list()[0].email, undefined);
  assert.throws(() => hosts.accountContact('guest-one', share), /unavailable/);
  await hosts.invoke('guest-one', { accountKey }, read);
  hosts.accountContact('guest-one', share);
  await hosts.invoke('guest-one', {}, read);
  assert.equal(hosts.list()[0].email, undefined);
});
