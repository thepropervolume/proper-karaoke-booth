import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { createInitialState } from '../../src/domain';
import { DEFAULT_SETTINGS } from '../../src/domain/settings';
import { RemoteQueue } from '../../src/main/remote-queue';

const secret = () => randomBytes(32).toString('base64url');
test('photo submission is session-bound, replay-safe, and never persists the image in receipts', async () => {
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE show_state (id INTEGER PRIMARY KEY, value TEXT NOT NULL)');
  const show = createInitialState('show-00001', 'epoch-0001');
  db.prepare('INSERT INTO show_state (id, value) VALUES (1, ?)').run(JSON.stringify(show));
  let deliveries = 0;
  const queue = new RemoteQueue(db, () => DEFAULT_SETTINGS, () => {}, () => 1000, () => {}, () => {}, undefined,
    async (singerId, _eventId, _showId, _hostEpoch, revision, _image, authorized) => {
      assert.equal(authorized(), true);
      assert.ok(singerId);
      deliveries++;
      return { ok: true, revision };
    });
  try {
    const invitation = queue.createInvitation(5000);
    const guest = queue.join(invitation, 'join-id-0001', secret(), 'Alice', 0);
    const snapshot = queue.snapshot(guest.session);
    assert.equal(snapshot.photoEnabled, true);
    const command = { commandId: 'photo-00001', showId: show.showId, hostEpoch: show.hostEpoch,
      expectedRevision: snapshot.revision, dataUrl: 'data:image/jpeg;base64,/9j/2Q==' };
    assert.equal((await queue.submitPhoto(guest.session, command)).ok, true);
    assert.equal((await queue.submitPhoto(guest.session, command)).ok, true);
    assert.equal(deliveries, 1);
    const changed = await queue.submitPhoto(guest.session, { ...command, dataUrl: 'data:image/jpeg;base64,/9j/3w==' });
    assert.equal(changed.ok, false);
    assert.equal((changed as { code: string }).code, 'COMMAND_ID_REUSED');
    const receipts = JSON.stringify(db.prepare('SELECT * FROM remote_receipts').all());
    assert.ok(!receipts.includes(command.dataUrl));
    assert.ok(!JSON.stringify(db.prepare('SELECT value FROM show_state').all()).includes(command.dataUrl));
    queue.revokeGuest(guest.singerId);
    await assert.rejects(queue.submitPhoto(guest.session, { ...command, commandId: 'photo-00002' }));
  } finally { db.close(); }
});

test('only acknowledged photos in this room become bounded report targets without image bytes', async () => {
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE show_state (id INTEGER PRIMARY KEY, value TEXT NOT NULL)');
  const show = createInitialState('show-00001', 'epoch-0001');
  db.prepare('INSERT INTO show_state (id, value) VALUES (1, ?)').run(JSON.stringify(show));
  let now = 1000;
  const jpeg = 'data:image/jpeg;base64,/9j/2Q==';
  const queue = new RemoteQueue(db, () => DEFAULT_SETTINGS, () => {}, () => now, () => {}, () => {}, undefined,
    async (_singer, _id, _show, _epoch, revision, value) => value === jpeg
      ? { ok: true, revision }
      : { ok: false, revision, code: 'PHOTO', message: 'Photo could not be shown.' });
  try {
    const scope = queue.beginRelayScope(), invitation = queue.createInvitation(5000, scope);
    const join = (name: string) => queue.join(invitation, randomUUID(), secret(), name, queue.admissionInfo(invitation, scope).revision, scope);
    const sender = join('First Singer'), viewer = join('Second Singer');
    const lanInvite = queue.createInvitation(5000);
    const otherRoom = queue.join(lanInvite, randomUUID(), secret(), 'LAN Singer', queue.admissionInfo(lanInvite).revision);
    const base = { showId: show.showId, hostEpoch: show.hostEpoch, expectedRevision: queue.snapshot(sender.session, scope).revision };
    const missed = await queue.submitPhoto(sender.session, { ...base, commandId: randomUUID(), dataUrl: 'data:image/jpeg;base64,/9j/3w==' }, scope);
    assert.equal(missed.ok, false);
    assert.deepEqual(queue.roomModeration(viewer.session, undefined, scope).view.photos, []);
    const request = { ...base, commandId: randomUUID(), dataUrl: jpeg };
    assert.equal((await queue.submitPhoto(sender.session, request, scope)).ok, true);
    now += 800;
    assert.equal((await queue.submitPhoto(sender.session, request, scope)).ok, true);
    assert.equal((await queue.submitPhoto(sender.session, { ...request, commandId: randomUUID() }, scope)).ok, true);
    const displayed = queue.roomModeration(viewer.session, undefined, scope).view.photos;
    assert.deepEqual(displayed.map(({ id: _id, ...label }) => label), [
      { name: 'First Singer', displayedAt: 1800 }, { name: 'First Singer', displayedAt: 1000 },
    ]);
    assert.notEqual(displayed[0].id, displayed[1].id);
    assert.deepEqual(queue.roomModeration(sender.session, undefined, scope).view.photos, []);
    assert.deepEqual(queue.roomModeration(otherRoom.session).view.photos, []);
    const command = { action: 'report', target: { kind: 'photo', id: displayed[0].id }, reason: 'inappropriate',
      showId: show.showId, hostEpoch: show.hostEpoch, commandId: randomUUID() };
    assert.throws(() => queue.roomModeration(sender.session, command, scope));
    assert.throws(() => queue.roomModeration(otherRoom.session, command));
    assert.ok(queue.roomModeration(viewer.session, command, scope).receipt?.id);
    assert.equal(queue.listModerationReports()[0].subjectName, 'First Singer');
    assert.ok(!JSON.stringify(db.prepare('SELECT * FROM remote_moderation_photos').all()).includes(jpeg));
    now += 3600_001;
    assert.deepEqual(queue.roomModeration(viewer.session, undefined, scope).view.photos, []);
    assert.equal(queue.listModerationReports().length, 1);
  } finally { db.close(); }
});
