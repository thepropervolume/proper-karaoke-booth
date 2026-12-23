import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { createInitialState } from '../../src/domain';
import { PHOTO_LIVE_HEADER, PHOTO_REVIEW_HEADER } from '../../src/domain/photo';
import { DEFAULT_SETTINGS } from '../../src/domain/settings';
import { createGuestApiHandler } from '../../src/main/remote-guest-api';
import { RemoteQueue } from '../../src/main/remote-queue';

const secret = () => randomBytes(32).toString('base64url');
const jpeg = 'data:image/jpeg;base64,/9j/2Q==';

function photoStore() {
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE show_state (id INTEGER PRIMARY KEY, value TEXT NOT NULL)');
  const show = createInitialState('show-00001', 'epoch-0001');
  db.prepare('INSERT INTO show_state (id, value) VALUES (1, ?)').run(JSON.stringify(show));
  return { db, show };
}

test('photo submission is session-bound, replay-safe, and never persists the image in receipts', async () => {
  const { db, show } = photoStore();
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
    const resumeSecret = secret();
    const guest = queue.join(invitation, 'join-id-0001', resumeSecret, 'Alice', 0);
    const snapshot = queue.snapshot(guest.session);
    assert.equal(snapshot.photoEnabled, true);
    assert.equal(snapshot.photoReviewRequired, true);
    const command = { commandId: 'photo-00001', showId: show.showId, hostEpoch: show.hostEpoch,
      expectedRevision: snapshot.revision, dataUrl: jpeg };
    const first = queue.submitPhoto(guest.session, command);
    const retry = queue.submitPhoto(guest.session, command);
    const changed = await queue.submitPhoto(guest.session, { ...command, dataUrl: 'data:image/jpeg;base64,/9j/3w==' });
    assert.equal(changed.ok, false);
    assert.equal((changed as { code: string }).code, 'COMMAND_ID_REUSED');
    const accepted = await first;
    assert.equal(accepted.ok, true);
    assert.deepEqual(await retry, accepted);
    assert.deepEqual(await queue.submitPhoto(queue.resume(resumeSecret).session, command), accepted);
    assert.equal(deliveries, 1);
    const receipts = JSON.stringify(db.prepare('SELECT * FROM remote_receipts').all());
    assert.ok(!receipts.includes(command.dataUrl));
    assert.ok(!JSON.stringify(db.prepare('SELECT value FROM show_state').all()).includes(command.dataUrl));
    queue.revokeGuest(guest.singerId);
    await assert.rejects(queue.submitPhoto(guest.session, { ...command, commandId: 'photo-00002' }));
  } finally { db.close(); }
});

test('only acknowledged photos in this room become bounded report targets without image bytes', async () => {
  const { db, show } = photoStore();
  let now = 1000;
  const acknowledgements: (() => void)[] = [];
  const queue = new RemoteQueue(db, () => DEFAULT_SETTINGS, () => {}, () => now, () => {}, () => {}, undefined,
    async (_singer, _id, _show, _epoch, revision, value, _authorized, onDisplayed) => {
      if (value !== jpeg) return { ok: false, revision, code: 'PHOTO', message: 'Photo could not be reviewed.' };
      acknowledgements.push(onDisplayed);
      return { ok: true, revision };
    });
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
    assert.deepEqual(queue.roomModeration(viewer.session, undefined, scope).view.photos, []);
    acknowledgements[0]();
    acknowledgements[0]();
    now += 800;
    assert.equal((await queue.submitPhoto(sender.session, request, scope)).ok, true);
    assert.equal((await queue.submitPhoto(sender.session, { ...request, commandId: randomUUID() }, scope)).ok, true);
    assert.equal(acknowledgements.length, 2);
    acknowledgements[1]();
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

test('room closure and a changed host epoch fence pending photo acknowledgements', async () => {
  const { db, show } = photoStore();
  const pending: { authorized: () => boolean; displayed: () => void }[] = [];
  const queue = new RemoteQueue(db, () => DEFAULT_SETTINGS, () => {}, () => 1000, () => {}, () => {}, undefined,
    async (_singer, _id, _show, _epoch, revision, _value, authorized, displayed) => {
      pending.push({ authorized, displayed });
      return { ok: true, revision };
    });
  try {
    const open = () => {
      const invitation = queue.createInvitation(5000);
      const join = (name: string) => queue.join(invitation, randomUUID(), secret(), name, queue.admissionInfo(invitation).revision);
      return { singer: join('Alice'), viewer: join('Bob') };
    };
    const submit = (session: string) => {
      const { showId, hostEpoch, revision } = queue.snapshot(session);
      return queue.submitPhoto(session, { commandId: randomUUID(), showId, hostEpoch, expectedRevision: revision, dataUrl: jpeg });
    };
    let { singer, viewer } = open();
    assert.equal((await submit(singer.session)).ok, true);
    assert.equal(pending[0].authorized(), true);
    queue.closeRoom();
    ({ singer, viewer } = open());
    assert.equal(pending[0].authorized(), false);
    pending[0].displayed();
    assert.deepEqual(queue.roomModeration(viewer.session).view.photos, []);

    assert.equal((await submit(singer.session)).ok, true);
    assert.equal(pending[1].authorized(), true);
    db.prepare('UPDATE show_state SET value = json_set(value, ?, ?) WHERE id = 1').run('$.hostEpoch', 'epoch-0002');
    assert.equal(queue.snapshot(singer.session).hostEpoch, 'epoch-0002');
    assert.equal(pending[1].authorized(), false);
    pending[1].displayed();
    assert.deepEqual(queue.roomModeration(viewer.session).view.photos, []);
    assert.deepEqual(db.prepare('SELECT id FROM remote_moderation_photos').all(), []);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM remote_receipts').get()?.count, 2);
    assert.equal(show.showId, queue.snapshot(singer.session).showId);
  } finally { db.close(); }
});

test('a failed photo receipt invalidates the provisional review', async () => {
  const { db, show } = photoStore();
  const pending: { authorized: () => boolean; displayed: () => void }[] = [];
  const queue = new RemoteQueue(db, () => DEFAULT_SETTINGS, () => {}, () => 1000, () => {}, () => {}, undefined,
    async (_singer, _id, _show, _epoch, revision, _value, authorized, displayed) => {
      assert.equal(authorized(), true);
      pending.push({ authorized, displayed });
      return { ok: true, revision };
    });
  try {
    const invitation = queue.createInvitation(5000);
    const guest = queue.join(invitation, randomUUID(), secret(), 'Alice', 0);
    db.exec("CREATE TRIGGER block_receipt BEFORE INSERT ON remote_receipts BEGIN SELECT RAISE(ABORT, 'test receipt failure'); END");
    await assert.rejects(queue.submitPhoto(guest.session, { commandId: randomUUID(), showId: show.showId,
      hostEpoch: show.hostEpoch, expectedRevision: queue.snapshot(guest.session).revision, dataUrl: jpeg }), /test receipt failure/);
    assert.equal(pending.length, 1);
    assert.equal(pending[0].authorized(), false);
    pending[0].displayed();
    assert.deepEqual(db.prepare('SELECT id FROM remote_moderation_photos').all(), []);
  } finally { db.close(); }
});

test('an explicitly live photo becomes reportable once, after its early display acknowledgement and receipt', async () => {
  const { db, show } = photoStore();
  let reviewRequired = false, liveAttempts = 0;
  const queue = new RemoteQueue(db, () => ({ ...DEFAULT_SETTINGS, photoReviewRequired: reviewRequired }),
    () => {}, () => 1000, () => {}, () => {}, undefined,
    async (_singer, _id, _show, _epoch, revision, _value, _authorized, displayed, live) => {
      if (live) {
        liveAttempts++;
        displayed();
        assert.deepEqual(db.prepare('SELECT id FROM remote_moderation_photos').all(), []);
      }
      return { ok: true, revision };
    });
  try {
    const invitation = queue.createInvitation(5000);
    const join = (name: string) => queue.join(invitation, randomUUID(), secret(), name, queue.admissionInfo(invitation).revision);
    const sender = join('Sample Sender'), viewer = join('Sample Viewer');
    const base = { showId: show.showId, hostEpoch: show.hostEpoch, expectedRevision: queue.snapshot(sender.session).revision, dataUrl: jpeg };
    assert.equal((await queue.submitPhoto(sender.session, { ...base, commandId: randomUUID() })).ok, true);
    assert.deepEqual(queue.roomModeration(viewer.session).view.photos, []);
    const live = { ...base, commandId: randomUUID(), live: true as const };
    const acknowledged = await queue.submitPhoto(sender.session, live);
    assert.equal(acknowledged.ok, true);
    assert.equal(queue.roomModeration(viewer.session).view.photos.length, 1);
    assert.deepEqual(await queue.submitPhoto(sender.session, live), acknowledged);
    assert.equal(liveAttempts, 1);
    const changedIntent = await queue.submitPhoto(sender.session, { ...base, commandId: live.commandId });
    assert.ok(!changedIntent.ok && changedIntent.code === 'COMMAND_ID_REUSED');
    reviewRequired = true;
    const stale = await queue.submitPhoto(sender.session, { ...live, commandId: randomUUID() });
    assert.ok(!stale.ok && stale.code === 'PHOTO');
    assert.equal(liveAttempts, 1);
  } finally { db.close(); }
});

test('LAN capability opt-in preserves the legacy snapshot shape', async () => {
  const { db } = photoStore();
  let reviewRequired = true;
  const queue = new RemoteQueue(db, () => ({ ...DEFAULT_SETTINGS, photoReviewRequired: reviewRequired }), () => {}, () => 1000, () => {}, () => {}, undefined,
    async (_singer, _id, _show, _epoch, revision) => ({ ok: true, revision }));
  const handler = createGuestApiHandler(queue);
  const server = createServer((request, response) => { void handler(request, response); });
  try {
    const invitation = queue.createInvitation(5000);
    const guest = queue.join(invitation, randomUUID(), secret(), 'Alice', 0);
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    const snapshot = async (headers?: Record<string, string>) => {
      const response = await fetch(`http://127.0.0.1:${address.port}/api/v1/snapshot`, { method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${guest.session}`, ...headers }, body: '{}' });
      assert.equal(response.status, 200);
      return await response.json();
    };
    const legacy = await snapshot();
    assert.equal(legacy.photoEnabled, true);
    assert.equal(Object.hasOwn(legacy, 'photoReviewRequired'), false);
    assert.deepEqual(await snapshot({ [PHOTO_REVIEW_HEADER]: '1' }), { ...legacy, photoReviewRequired: true });
    assert.deepEqual(await snapshot({ [PHOTO_REVIEW_HEADER]: '0' }), legacy);
    reviewRequired = false;
    assert.deepEqual(await snapshot(), legacy);
    assert.deepEqual(await snapshot({ [PHOTO_REVIEW_HEADER]: '1' }), { ...legacy, photoReviewRequired: true });
    assert.deepEqual(await snapshot({ [PHOTO_REVIEW_HEADER]: '1', [PHOTO_LIVE_HEADER]: '1' }), { ...legacy, photoLive: true });
  } finally {
    if (server.listening) await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    db.close();
  }
});
