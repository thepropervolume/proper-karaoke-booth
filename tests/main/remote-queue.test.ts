import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { applyCommand, createInitialState, type Command, type ShowState } from '../../src/domain';
import { DEFAULT_SETTINGS } from '../../src/domain/settings';
import { SINGER_ON_HOLD } from '../../src/domain/singer-availability';
import { disambiguateSingerNames } from '../../src/domain/singer-names';
import { ROOM_RULES_VERSION } from '../../src/domain/room-rules';
import { RemoteRelayScope } from '../../src/main/remote-relay-scope';
import { parseGuestRequest } from '../../src/relay/protocol';
import { JoinRevisionConflict, RemoteQueue, RemoteSingerNameConflict, SINGER_CONNECTION_TIMEOUT_MS } from '../../src/main/remote-queue';

const secret = () => randomBytes(32).toString('base64url');
function setup(preferences = DEFAULT_SETTINGS) {
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE show_state (id INTEGER PRIMARY KEY, value TEXT NOT NULL)');
  const state = createInitialState('show-00001', 'epoch-0001');
  state.versions.push({ id: 'version-clean', title: 'Clean', artist: 'Artist', rating: 'clean' }, { id: 'version-hidden', title: 'Hidden', artist: 'Artist', rating: 'explicit' });
  state.policy.ageRestricted = true;
  db.prepare('INSERT INTO show_state (id, value) VALUES (1, ?)').run(JSON.stringify(state));
  let time = 1000, committed = 0;
  const service = () => new RemoteQueue(db, () => preferences, () => { committed++; }, () => time);
  const read = () => JSON.parse((db.prepare('SELECT value FROM show_state WHERE id = 1').get() as { value: string }).value) as ShowState;
  return { db, service, read, tick: (ms: number) => { time += ms; }, commits: () => committed };
}

test('guest queue management needs a current admission, room agreement and host opt-in', async () => {
  const preferences = { ...DEFAULT_SETTINGS, autoApprove: false };
  const s = setup(preferences);
  try {
    const service = s.service();
    let admissionsOpen = true;
    const scope = new RemoteRelayScope(service, {}, undefined, undefined, () => admissionsOpen);
    const invitation = scope.createInvitation(5000);
    const host = scope.authority;
    const singer = host.join(invitation, 'join-manager-1', secret(), 'Queue manager', 0);
    const other = host.join(invitation, 'join-manager-2', secret(), 'Another singer', 1, undefined, { roomRulesVersion: ROOM_RULES_VERSION });
    const openManager = () => host.coHost(singer.session, { guestQueueManagement: true });
    assert.deepEqual(await openManager(), { role: 'guest' });
    preferences.allowEveryoneQueueManagement = true;
    assert.deepEqual(await openManager(), { role: 'guest' });
    host.guestRoomRules(singer.session, undefined, ROOM_RULES_VERSION);
    assert.deepEqual(await host.coHost(singer.session, {}), { role: 'guest' });
    assert.throws(() => service.manageGuestQueue(singer.session), /denied/i);
    assert.equal(parseGuestRequest('cohost', { guestQueueManagement: true }, singer.session), null);
    assert.equal(parseGuestRequest('cohost', { guestQueueManagement: true }, singer.session, true)?.payload.guestQueueManagement, true);
    const base = s.read();
    assert.equal(host.submit(other.session, { commandId: 'pending-queue-management', showId: base.showId,
      hostEpoch: base.hostEpoch, expectedRevision: base.revision, versionId: 'version-clean' }).ok, true);
    const permission = await openManager();
    assert.equal(permission.role, 'queue');
    if (permission.role !== 'queue') throw new Error('Expected queue-only access.');
    assert.equal(permission.show.playback, null);
    const [turn] = permission.show.pending;
    const command = { id: randomUUID(), showId: base.showId, hostEpoch: base.hostEpoch,
      revision: permission.show.revision, action: 'approve', requestId: turn.id };
    const invoke = (value: object) => host.coHost(singer.session, { guestQueueManagement: true, command: value });
    const notAllowed = await invoke({ id: randomUUID(), showId: base.showId, hostEpoch: base.hostEpoch,
      revision: command.revision, action: 'live-queue', enabled: false });
    assert.equal(notAllowed.role !== 'guest' && notAllowed.outcome, 'unavailable');
    host.roomModeration(other.session, { commandId: randomUUID(), showId: base.showId, hostEpoch: base.hostEpoch,
      action: 'block', singerId: singer.singerId });
    const stale = await invoke(command);
    assert.equal(stale.role !== 'guest' && stale.outcome, 'conflict');
    command.revision = s.read().revision;
    const blocked = await invoke(command);
    assert.equal(blocked.role !== 'guest' && blocked.show.pending.length, 0);
    assert.equal(blocked.role !== 'guest' && blocked.outcome, 'unavailable');
    host.roomModeration(other.session, { commandId: randomUUID(), showId: base.showId, hostEpoch: base.hostEpoch,
      action: 'unblock', singerId: singer.singerId });
    command.revision = s.read().revision;
    const result = await invoke(command);
    assert.equal(result.role !== 'guest' && result.outcome, 'applied');
    assert.equal(s.read().requests[0].status, 'accepted');
    const replay = await invoke(command);
    assert.deepEqual(replay, result);
    assert.deepEqual(s.read().playback, null);
    admissionsOpen = false;
    assert.deepEqual(await openManager(), { role: 'guest' });
    admissionsOpen = true;
    preferences.allowEveryoneQueueManagement = false;
    assert.deepEqual(await openManager(), { role: 'guest' });
    preferences.allowEveryoneQueueManagement = true;
    scope.revokeGuest(singer.singerId);
    await assert.rejects(openManager, /denied/i);
  } finally { s.db.close(); }
});

test('failed request notice follows a committed removal, is private to the singer, and deduplicates', () => {
  const s = setup();
  try {
    const service = s.service();
    const scope = service.beginRelayScope();
    const invitation = service.createInvitation(5000, scope);
    const singer = service.join(invitation, 'join-failure-notice', secret(), 'Lead singer', 0, scope);
    const other = service.join(invitation, 'join-failure-other', secret(), 'Other singer', 1, scope);
    const { showId, hostEpoch, revision } = s.read();
    assert.equal(service.submit(singer.session, { commandId: 'notice-request-1', showId, hostEpoch,
      expectedRevision: revision, versionId: 'version-clean' }, scope).ok, true);
    const state = s.read(), request = state.requests[0];
    service.notifyFailedRequest(showId, hostEpoch, request.id);
    assert.deepEqual(service.notifications(singer.session, scope), []);
    request.status = 'removed';
    s.db.prepare('UPDATE show_state SET value=? WHERE id=1').run(JSON.stringify(state));
    service.notifyFailedRequest(showId, 'previous-epoch', request.id);
    assert.deepEqual(service.notifications(singer.session, scope), []);
    service.notifyFailedRequest(showId, hostEpoch, request.id);
    service.notifyFailedRequest(showId, hostEpoch, request.id);
    const notices = service.notifications(singer.session, scope);
    assert.equal(notices.length, 1);
    assert.equal(notices[0].kind, 'system');
    assert.match(notices[0].body, /Clean.*taken out of the queue/);
    assert.deepEqual(service.notifications(other.session, scope), []);
  } finally { s.db.close(); }
});

test('singer presence follows authenticated room refreshes and expires without a durable revision', () => {
  const s = setup();
  try {
    const service = s.service(), scope = service.beginRelayScope();
    const lan = service.join(service.createInvitation(5000), 'join-id-0001', secret(), 'LAN singer', 0);
    const online = service.join(service.createInvitation(5000, scope), 'join-id-0002', secret(), 'Relay singer', 1, scope);
    assert.deepEqual(service.connectedSingers(), []);
    assert.throws(() => service.snapshot(online.session));
    assert.deepEqual(service.connectedSingers(), []);
    service.snapshot(lan.session);
    service.snapshot(online.session, scope);
    assert.deepEqual(service.connectedSingers(), [{ singerId: lan.singerId, seenAt: 1000 }, { singerId: online.singerId, seenAt: 1000 }]);
    assert.equal(s.read().revision, 2);
    s.tick(SINGER_CONNECTION_TIMEOUT_MS - 1);
    service.snapshot(online.session, scope);
    s.tick(1);
    assert.deepEqual(service.connectedSingers(), [{ singerId: online.singerId, seenAt: 999 + SINGER_CONNECTION_TIMEOUT_MS }]);
    assert.deepEqual(s.service().connectedSingers(), []);
    service.snapshot(lan.session);
    service.closeRoom(scope);
    assert.deepEqual(service.connectedSingers(), [{ singerId: lan.singerId, seenAt: 1000 + SINGER_CONNECTION_TIMEOUT_MS }]);
    service.revokeGuest(lan.singerId);
    assert.deepEqual(service.connectedSingers(), []);
  } finally { s.db.close(); }
});

test('a quiet guest can resume the same singer and submit a request after a minute away', () => {
  const s = setup();
  try {
    const service = s.service(), scope = service.beginRelayScope();
    const guest = service.join(service.createInvitation(30_000, scope), 'join-id-foreground', secret(), 'Example Singer', 0, scope);
    const before = service.snapshot(guest.session, scope);
    s.tick(65_000);
    assert.deepEqual(service.connectedSingers(), [], 'Presence has timed out while the phone is backgrounded');
    const after = service.snapshot(guest.session, scope);
    assert.equal(after.singerId, before.singerId);
    assert.equal(after.hostEpoch, before.hostEpoch);
    assert.equal(after.revision, before.revision);
    assert.equal(service.submit(guest.session, {
      commandId: 'foreground-request-1', showId: after.showId, hostEpoch: after.hostEpoch,
      expectedRevision: after.revision, versionId: 'version-clean',
    }, scope).ok, true);
    assert.equal(s.read().requests[0].singerId, guest.singerId);
  } finally { s.db.close(); }
});

test('cached guest library sees updated source access, blacklist rules and persisted content', () => {
  let allowed = true;
  const filenames = Object.freeze({});
  const preferences = { ...DEFAULT_SETTINGS, artistBlacklist: [] as string[], versionAvailable: () => allowed,
    recordingFilenames: () => filenames };
  const s = setup(preferences);
  try {
    const queue = s.service();
    const { session } = queue.join(queue.createInvitation(5000), 'join-guest-cache', secret(), 'Example Singer', 0);
    const snapshot = () => queue.snapshot(session);
    const first = snapshot();
    assert.deepEqual(first.catalog.map(song => song.id), ['version-clean']);
    assert.equal(snapshot().catalogVersion, first.catalogVersion);
    allowed = false;
    assert.deepEqual(snapshot().catalog, []);
    allowed = true;
    preferences.artistBlacklist.push('Artist');
    assert.deepEqual(snapshot().catalog, []);
    preferences.artistBlacklist.length = 0;
    assert.deepEqual(snapshot().catalog.map(song => song.id), ['version-clean']);

    const state = s.read();
    state.versions[0].title = 'Renamed clean song';
    s.db.prepare('UPDATE show_state SET value = ?').run(JSON.stringify(state));
    assert.equal(snapshot().catalog[0].title, 'Renamed clean song');
    assert.equal(queue.catalog(session, 0, 50, 'Renamed.').items[0].id, 'version-clean');
    state.singers[0].archived = true;
    s.db.prepare('UPDATE show_state SET value = ?').run(JSON.stringify(state));
    assert.throws(snapshot, /Guest access denied/);
  } finally { s.db.close(); }
});

test('admission and resume credentials are scoped, revocable and time limited', () => {
  const s = setup();
  try {
    const service = s.service(), invite = service.createInvitation(5000), resume = secret();
    assert.deepEqual(service.admissionInfo(invite), { showId: 'show-00001', hostEpoch: 'epoch-0001', revision: 0 });
    assert.throws(() => service.admissionInfo(secret()));
    const a = service.join(invite, 'join-id-0001', resume, ' Alice ', 0);
    assert.equal(service.snapshot(a.session).singerId, a.singerId);
    assert.equal(s.read().singers.length, 1);
    const retry = service.join(invite, 'join-id-0001', resume, 'Alice', 0);
    assert.equal(retry.singerId, a.singerId); assert.equal(s.read().singers.length, 1);
    assert.throws(() => service.join(invite, 'join-id-0001', secret(), 'Alice', 0));
    assert.throws(() => service.join(invite, 'join-id-0001', resume, 'Mallory', 0));
    assert.throws(() => service.join(invite, 'join-id-0001', resume, 'Alice', 1));
    assert.throws(() => service.join(secret(), 'join-id-0002', secret(), 'Bob', 1));
    const invitationHashes = s.db.prepare('SELECT token_hash FROM remote_invitations').all() as { token_hash: string }[];
    assert.ok(invitationHashes.every(row => row.token_hash !== invite));
    s.tick(5001); assert.throws(() => service.admissionInfo(invite)); assert.throws(() => service.join(invite, 'join-id-0003', secret(), 'Late', 1));
    service.revokeGuest(a.singerId);
    assert.throws(() => service.snapshot(a.session)); assert.throws(() => service.resume(resume));
  } finally { s.db.close(); }
});

test('host guest enumeration is bounded, show-scoped and releases capacity when revoked', () => {
  const s = setup();
  try {
    const service = s.service(), invite = service.createInvitation(5000);
    const insert = s.db.prepare('INSERT INTO remote_guests (id, singer_id, show_id, resume_hash, resume_expires, join_id, join_name, join_revision, revoked) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
    for (let n = 0; n < 200; n++) insert.run(`guest-${n}`, `singer-${n}`, 'show-00001', `hash-${n}`, 2000, `join-${n}`, `Guest ${n}`, 0, 0);
    insert.run('foreign-guest', 'singer-0', 'another-show', 'foreign-hash', 2000, 'foreign-join', 'Other show', 0, 0);
    assert.equal(service.listGuests().length, 200);
    assert.ok(service.listGuests().every(item => item.name !== 'Other show'));
    assert.throws(() => service.join(invite, 'join-id-0999', secret(), 'Late guest', 0), /limit/);
    service.revokeGuest('singer-0');
    assert.equal(service.listGuests().length, 199);
    const foreign = s.db.prepare('SELECT revoked FROM remote_guests WHERE id = ?').get('foreign-guest') as { revoked: number };
    assert.equal(foreign.revoked, 0);
    service.join(invite, 'join-id-0999', secret(), 'Late guest', 0);
    assert.equal(service.listGuests().length, 200);
    insert.run('legacy-overflow', 'overflow-guest', 'show-00001', 'overflow-hash', 2000, 'overflow-join', 'Overflow', 0, 0);
    assert.throws(() => service.listGuests(), /recovery/);
  } finally { s.db.close(); }
});

test('matching names on the same device keep the singer after restart while a different device replaces it', () => {
  const s = setup();
  try {
    const original = s.service(), invitation = original.createInvitation(60_000);
    const deviceProof = secret(), resumeSecret = secret();
    const guest = original.join(invitation, 'join-first-device', resumeSecret, 'Ａlex　Singer', 0, '', { deviceProof });
    const replaceShow = (state: ShowState) => s.db.prepare('UPDATE show_state SET value = ? WHERE id = 1').run(JSON.stringify(state));
    const state = s.read();
    state.requests.push(
      { id: 'older-request', singerId: guest.singerId, versionId: 'version-clean', status: 'completed', round: 1, order: 1 },
      { id: 'pending-request', singerId: guest.singerId, versionId: 'version-clean', status: 'pending', round: null, order: null },
    );
    replaceShow(state);
    original.snapshot(guest.session);

    const reopened = s.service(), reopenedInvite = reopened.createInvitation(60_000);
    const sameDevice = reopened.join(reopenedInvite, 'join-same-device', secret(), 'alex  singer', s.read().revision, '', { deviceProof });
    assert.equal(sameDevice.singerId, guest.singerId);
    assert.deepEqual(reopened.snapshot(sameDevice.session).requests.map(request => request.id), ['older-request', 'pending-request']);
    assert.equal(s.read().singers.length, 1);
    assert.throws(() => reopened.resume(resumeSecret), /denied/i);

    const otherDevice = reopened.join(reopenedInvite, 'join-other-device', secret(), 'ALEX Singer', s.read().revision, '', { deviceProof: secret() });
    assert.notEqual(otherDevice.singerId, guest.singerId);
    const updated = s.read();
    assert.deepEqual(updated.singers.filter(singer => !singer.archived).map(singer => singer.id), [otherDevice.singerId]);
    assert.equal(updated.singers.find(singer => singer.id === guest.singerId)?.remoteReplaced, true);
    assert.deepEqual(updated.requests.map(request => [request.id, request.status]), [['older-request', 'completed'], ['pending-request', 'removed']]);
    assert.deepEqual(reopened.snapshot(otherDevice.session).requests, []);
    assert.throws(() => reopened.snapshot(sameDevice.session), /denied/i);
    const proofs = s.db.prepare('SELECT device_hash, account_hash FROM remote_singer_identities').all();
    assert.equal(proofs.length, 1);
    assert.equal(JSON.stringify(proofs).includes(deviceProof), false);
    assert.equal(JSON.stringify(updated).includes(deviceProof), false);
  } finally { s.db.close(); }
});

test('an existing account and a host-created singer each reserve their name', () => {
  const s = setup();
  try {
    const service = s.service(), invitation = service.createInvitation(60_000);
    const deviceProof = secret(), old = service.join(invitation, 'join-to-account', secret(), 'Beej', 0, '', { deviceProof });
    const accountKey = 'a'.repeat(64), otherAccount = 'b'.repeat(64);
    service.bindVerifiedAccount(old.session, '', accountKey);
    const before = s.read();
    assert.equal(before.singers[0].accountLinked, true);
    assert.throws(() => service.bindVerifiedAccount(old.session, '', otherAccount), /denied/i);
    assert.throws(() => service.join(invitation, 'join-pretender', secret(), ' BEEJ ', before.revision, '', { deviceProof }),
      { code: 'NAME_TAKEN' });
    assert.throws(() => service.join(invitation, 'join-other-account', secret(), 'Beej', before.revision, '', { accountKey: otherAccount }),
      { code: 'NAME_TAKEN' });
    const owner = service.join(invitation, 'join-real-account', secret(), ' BEEJ ', before.revision, '', { accountKey, deviceProof: secret() });
    assert.equal(owner.singerId, old.singerId);
    assert.throws(() => service.snapshot(old.session), /denied/i);
    const snapshot = service.snapshot(owner.session);
    assert.equal(JSON.stringify(snapshot).includes(accountKey), false);
    assert.equal(JSON.stringify(s.db.prepare('SELECT account_hash FROM remote_singer_identities').get()).includes(accountKey), false);

    const withHost = s.read();
    withHost.singers.push({ id: 'host-only-singer', name: 'Club Host' });
    s.db.prepare('UPDATE show_state SET value = ? WHERE id = 1').run(JSON.stringify(withHost));
    assert.throws(() => service.join(invitation, 'join-host-name', secret(), ' CLUB HOST ', withHost.revision, '', { accountKey }),
      { code: 'NAME_TAKEN' });
    assert.deepEqual(s.read(), withHost);
  } finally { s.db.close(); }
});

test('a numbered legacy duplicate retains its seat through verified rejoin and uses its new name in the host roster', () => {
  const s = setup();
  try {
    const service = s.service(), invitation = service.createInvitation(60_000);
    const deviceProof = secret(), accountKey = 'a'.repeat(64);
    const guest = service.join(invitation, 'join-legacy-name', secret(), 'Big Daddy', 0, '', { deviceProof, accountKey });
    const legacy = s.read();
    legacy.singers.unshift({ id: 'oldest-seat', name: 'Big Daddy' });
    disambiguateSingerNames(legacy);
    s.db.prepare('UPDATE show_state SET value = ? WHERE id = 1').run(JSON.stringify(legacy));
    assert.deepEqual(service.listGuests(), [{ singerId: guest.singerId, name: 'Big Daddy #2' }]);
    assert.throws(() => service.join(invitation, 'join-unverified-name', secret(), 'Big Daddy', legacy.revision, '', { deviceProof }),
      { code: 'NAME_TAKEN' });
    const returning = service.join(invitation, 'join-returning-name', secret(), 'Big Daddy', legacy.revision, '', { accountKey });
    assert.equal(returning.singerId, guest.singerId);
    assert.deepEqual(s.read(), legacy);
    assert.throws(() => service.snapshot(guest.session), /denied/i);
  } finally { s.db.close(); }
});

test('an archived name reserves its spelling without creating new anonymous seats on each device', () => {
  const s = setup();
  try {
    const service = s.service(), invitation = service.createInvitation(60_000);
    const legacy = s.read();
    legacy.singers.push({ id: 'archived-seat', name: 'Big Daddy', archived: true });
    s.db.prepare('UPDATE show_state SET value = ? WHERE id = 1').run(JSON.stringify(legacy));
    const literal = service.join(invitation, 'join-literal-number', secret(), 'Big Daddy #2', 0);
    const deviceProof = secret();
    const original = service.join(invitation, 'join-first-device', secret(), 'Big Daddy', 1, '', { deviceProof });
    const returned = service.join(invitation, 'join-same-device', secret(), 'BIG DADDY', s.read().revision, '', { deviceProof });
    assert.equal(returned.singerId, original.singerId);

    const replacement = service.join(invitation, 'join-second-device', secret(), 'Big Daddy', s.read().revision, '', { deviceProof: secret() });
    assert.notEqual(replacement.singerId, original.singerId);
    assert.throws(() => service.snapshot(returned.session), /denied/i);
    assert.deepEqual(service.listGuests(), [
      { singerId: literal.singerId, name: 'Big Daddy #2' },
      { singerId: replacement.singerId, name: 'Big Daddy #3' },
    ]);
    assert.deepEqual(s.read().singers[0], legacy.singers[0]);
    assert.equal(s.read().singers.find(singer => singer.id === original.singerId)?.remoteReplaced, true);

    service.bindVerifiedAccount(replacement.session, '', 'a'.repeat(64));
    assert.throws(() => service.join(invitation, 'join-third-device', secret(), 'Big Daddy', s.read().revision, '', { deviceProof: secret() }),
      { code: 'NAME_TAKEN' });
    assert.equal(service.snapshot(replacement.session).singerId, replacement.singerId);
  } finally { s.db.close(); }
});

test('an ambiguous verified old name needs the exact numbered name', () => {
  const s = setup();
  try {
    const service = s.service(), invitation = service.createInvitation(60_000), deviceProof = secret();
    const original = service.join(invitation, 'join-oldest-name', secret(), 'Big Daddy', 0, '', { deviceProof });
    const duplicate = service.join(invitation, 'join-second-name', secret(), 'Temporary Name', 1, '', { deviceProof });
    const legacy = s.read();
    legacy.singers[1].name = 'Big Daddy';
    disambiguateSingerNames(legacy);
    s.db.prepare('UPDATE show_state SET value = ? WHERE id = 1').run(JSON.stringify(legacy));
    s.db.prepare('UPDATE remote_guests SET join_name = ? WHERE singer_id = ?').run('Big Daddy', duplicate.singerId);
    assert.throws(() => service.join(invitation, 'join-ambiguous-name', secret(), 'Big Daddy', legacy.revision, '', { deviceProof }),
      { code: 'NAME_TAKEN' });
    assert.equal(service.snapshot(original.session).singerId, original.singerId);
    const returning = service.join(invitation, 'join-numbered-name', secret(), 'Big Daddy #2', legacy.revision, '', { deviceProof });
    assert.equal(returning.singerId, duplicate.singerId);

    const numbered = s.read();
    numbered.singers[0].name = 'Big Daddy #3';
    s.db.prepare('UPDATE show_state SET value = ? WHERE id = 1').run(JSON.stringify(numbered));
    assert.throws(() => service.join(invitation, 'join-ambiguous-guest', secret(), 'Big Daddy', numbered.revision, '', { deviceProof: secret() }),
      { code: 'NAME_TAKEN' });
  } finally { s.db.close(); }
});

test('a legacy guest can be replaced only after the current performance and rolls back if registration fails', () => {
  const s = setup();
  try {
    const service = s.service(), invitation = service.createInvitation(60_000);
    const guest = service.join(invitation, 'join-legacy-guest', secret(), 'Singer', 0);
    const apply = (command: Command, role: 'host' | 'engine' = 'host') => {
      const current = s.read();
      const result = applyCommand(current, { commandId: randomUUID(), showId: current.showId, hostEpoch: current.hostEpoch,
        expectedRevision: current.revision, actor: { role, id: 'test-host' }, command }, DEFAULT_SETTINGS, 1000);
      assert.equal(result.outcome.ok, true);
      s.db.prepare('UPDATE show_state SET value = ? WHERE id = 1').run(JSON.stringify(result.state));
    };
    apply({ type: 'request', requestId: 'version-onstage', singerId: guest.singerId, versionId: 'version-clean' });
    apply({ type: 'stage' });
    apply({ type: 'start', generationId: 'active-generation' });
    const active = s.read(), tryJoin = () => service.join(invitation, 'join-replacement', secret(), 'singer', s.read().revision);
    assert.throws(tryJoin, (error: unknown) => error instanceof RemoteSingerNameConflict && error.code === 'SINGER_PERFORMING');
    assert.deepEqual(s.read(), active);
    assert.equal(service.snapshot(guest.session).singerId, guest.singerId);
    apply({ type: 'complete', generationId: 'active-generation' }, 'engine');
    const duplicate = service.join(invitation, 'join-legacy-duplicate', secret(), 'Temporary Name', s.read().revision);
    const finished = s.read();
    finished.singers.find(singer => singer.id === duplicate.singerId)!.name = 'SINGER';
    s.db.prepare('UPDATE show_state SET value = ? WHERE id = 1').run(JSON.stringify(finished));
    s.db.exec("CREATE TRIGGER reject_guest BEFORE INSERT ON remote_guests BEGIN SELECT RAISE(ABORT, 'Registration failed'); END");
    assert.throws(tryJoin, /Registration failed/);
    assert.deepEqual(s.read(), finished);
    assert.equal(service.snapshot(guest.session).singerId, guest.singerId);
    s.db.exec('DROP TRIGGER reject_guest');
    assert.notEqual(tryJoin().singerId, guest.singerId);
    assert.throws(() => service.snapshot(guest.session), /denied/i);
    assert.throws(() => service.snapshot(duplicate.session), /denied/i);
    assert.equal(s.read().singers.filter(singer => singer.remoteReplaced).length, 2);
    assert.equal(s.read().requests[0].status, 'completed');
  } finally { s.db.close(); }
});

test('guest projections enforce policy and do not expose another singer or private state', () => {
  const s = setup();
  try {
    const service = s.service(), invite = service.createInvitation(5000);
    const a = service.join(invite, 'join-id-0001', secret(), 'Alice', 0);
    const b = service.join(invite, 'join-id-0002', secret(), 'Bob', 1);
    const snap = service.snapshot(a.session);
    assert.deepEqual(snap.catalog, [{ id: 'version-clean', title: 'Clean', artist: 'Artist' }]);
    assert.equal(snap.catalogNextOffset, null);
    assert.throws(() => service.catalog(a.session, 0, 101));
    assert.throws(() => service.catalog(a.session, -1, 10));
    assert.equal(service.catalogItem(a.session, 'version-hidden'), null);
    assert.equal(service.catalogItem(a.session, 'missing-0000'), null);
    assert.equal('receipts' in snap, false); assert.equal('singers' in snap, false); assert.equal('policy' in snap, false);
    const cmd = { commandId: 'command-0001', showId: snap.showId, hostEpoch: snap.hostEpoch, expectedRevision: snap.revision, versionId: 'version-hidden' };
    const result = service.submit(a.session, cmd);
    assert.equal(result.ok, false); if (!result.ok) assert.equal(result.code, 'NOT_AVAILABLE');
    assert.equal(service.outcome(b.session, cmd.commandId), null);
    assert.throws(() => service.submit(a.session, { ...cmd, actor: { role: 'host' } }));
    assert.throws(() => service.submit(a.session, { ...cmd, singerId: b.singerId }));
    assert.throws(() => service.submit(a.session, { ...cmd, type: 'pause' }));
  } finally { s.db.close(); }
});

test('singer key and tempo settings follow only the selected, supported queue request', () => {
  const s = setup();
  try {
    const state = s.read();
    state.versions.push({ id: 'version-provider', title: 'Provider Song', artist: 'Artist', rating: 'clean',
      source: { provider: 'karafun', catalog: 'catalog', songId: '3456' } });
    s.db.prepare('UPDATE show_state SET value = ? WHERE id = 1').run(JSON.stringify(state));
    const service = s.service(), invite = service.createInvitation(5000);
    const guest = service.join(invite, 'join-id-0001', secret(), 'Alice', 0);
    const snapshot = service.snapshot(guest.session);
    assert.equal(snapshot.requestAdjustments, true);
    const command = { commandId: 'command-0001', showId: snapshot.showId, hostEpoch: snapshot.hostEpoch,
      expectedRevision: snapshot.revision, versionId: 'version-clean', adjustments: { key: -2, tempo: 92 } };
    for (const adjustments of [{ key: -7 }, { tempo: 100.5 }, { tempo: 126 }, { rate: 90 }, {}])
      assert.throws(() => service.submit(guest.session, { ...command, adjustments }));
    const accepted = service.submit(guest.session, command);
    assert.equal(accepted.ok, true);
    assert.deepEqual(s.read().requests[0].adjustments, { key: -2, tempo: 92 });
    assert.deepEqual(service.submit(guest.session, { ...command, adjustments: { tempo: 92, key: -2 } }), accepted);
    const different = service.submit(guest.session, { ...command, adjustments: { key: -1, tempo: 92 } });
    assert.equal(!different.ok && different.code, 'COMMAND_ID_REUSED');
    const unsupported = service.submit(guest.session, { ...command, expectedRevision: accepted.revision,
      commandId: 'command-0002', versionId: 'version-provider' });
    assert.equal(!unsupported.ok && unsupported.code, 'NOT_AVAILABLE');
    assert.equal(s.read().requests.length, 1);
    const current = s.read();
    const edited = applyCommand(current, { commandId: 'host-edit-001', showId: current.showId, hostEpoch: current.hostEpoch,
      expectedRevision: current.revision, actor: { role: 'host', id: 'host' },
      command: { type: 'editRequest', requestId: current.requests[0].id, singerId: guest.singerId, versionId: 'version-provider' } });
    assert.equal(edited.outcome.ok, true);
    assert.equal(edited.state.requests[0].adjustments, undefined);
  } finally { s.db.close(); }
});

test('guest snapshot bounds history while retaining an older active request', () => {
  const s = setup();
  try {
    const service = s.service(), invite = service.createInvitation(5000);
    const guest = service.join(invite, 'join-id-0001', secret(), 'Alice', 0);
    const state = s.read();
    state.requests.push({ id: 'old-active', singerId: guest.singerId, versionId: 'version-clean', status: 'accepted', round: 1, order: 1 });
    for (let n = 0; n < 60; n++) state.requests.push({ id: `done-${n}`, singerId: guest.singerId, versionId: 'version-clean', status: 'completed', round: 1, order: n + 2 });
    state.requests.push({ id: 'other-guest', singerId: 'someone-else', versionId: 'version-clean', status: 'completed', round: 1, order: 100 });
    state.requests.push({ id: 'hidden-track', singerId: guest.singerId, versionId: 'version-hidden', status: 'accepted', round: 1, order: 101 });
    s.db.prepare('UPDATE show_state SET value = ? WHERE id = 1').run(JSON.stringify(state));
    const snapshot = service.snapshot(guest.session);
    assert.equal(snapshot.requests.length, 50);
    assert.equal(snapshot.requestsTruncated, true);
    assert.equal(snapshot.requests[0].id, 'old-active');
    assert.equal(snapshot.requests[1].id, 'done-11');
    assert.equal(snapshot.requests.at(-1)?.id, 'done-59');
    assert.ok(snapshot.requests.every(request => request.id !== 'other-guest' && request.id !== 'hidden-track'));
  } finally { s.db.close(); }
});

test('join revision conflict proves registration rolled back and can be retried with a refreshed revision', () => {
  const s = setup();
  try {
    const service = s.service(), invite = service.createInvitation(5000), resume = secret();
    const state = s.read(); state.revision = 1;
    s.db.prepare('UPDATE show_state SET value = ? WHERE id = 1').run(JSON.stringify(state));
    assert.throws(() => service.join(invite, 'join-id-0001', resume, 'Alice', 0), JoinRevisionConflict);
    assert.equal(s.read().singers.length, 0);
    assert.equal((s.db.prepare('SELECT COUNT(*) AS count FROM remote_guests').get() as { count: number }).count, 0);
    const admission = service.admissionInfo(invite);
    const guest = service.join(invite, 'join-id-0001', resume, 'Alice', admission.revision);
    assert.equal(service.snapshot(guest.session).singerName, 'Alice');
  } finally { s.db.close(); }
});

test('missing-song requests derive singer identity and replay a durable guest-scoped receipt', () => {
  const s = setup();
  try {
    let service = s.service();
    const invite = service.createInvitation(5000), resume = secret();
    const alice = service.join(invite, 'join-id-0001', resume, 'Alice', 0);
    const bob = service.join(invite, 'join-id-0002', secret(), 'Bob', 1);
    const input = { commandId: 'missing-0001', title: '  Lost Song  ', artist: '  Artist  ' };
    assert.throws(() => service.submitMissing(alice.session, { ...input, singer: 'Bob' }));
    assert.throws(() => service.submitMissing(alice.session, { ...input, title: ' ' }));
    assert.throws(() => service.submitMissing(alice.session, { ...input, title: 'x'.repeat(201) }));
    assert.throws(() => service.submitMissing(alice.session, { ...input, artist: 'x'.repeat(201) }));
    const first = service.submitMissing(alice.session, input);
    assert.equal(first.ok, true);
    assert.deepEqual(service.submitMissing(alice.session, input), first);
    assert.deepEqual(service.outcome(alice.session, input.commandId), first);
    assert.equal(service.outcome(bob.session, input.commandId), null);
    const conflict = service.submitMissing(alice.session, { ...input, title: 'Another Song' });
    assert.equal(conflict.ok, false); if (!conflict.ok) assert.equal(conflict.code, 'COMMAND_ID_REUSED');
    const snap = service.snapshot(alice.session);
    const crossed = service.submit(alice.session, { commandId: input.commandId, showId: snap.showId, hostEpoch: snap.hostEpoch, expectedRevision: snap.revision, versionId: 'version-clean' });
    assert.equal(crossed.ok, false); if (!crossed.ok) assert.equal(crossed.code, 'COMMAND_ID_REUSED');
    const rows = s.db.prepare('SELECT singer, title, artist FROM missing_song_requests').all();
    assert.deepEqual(rows.map(row => ({ ...row })), [{ singer: 'Alice', title: 'Lost Song', artist: 'Artist' }]);
    const owner = s.db.prepare('SELECT singer_id AS singerId, show_id AS showId FROM remote_missing_song_owners').get() as { singerId: string; showId: string };
    assert.equal(owner.singerId, alice.singerId); assert.equal(owner.showId, snap.showId);
    service = s.service();
    const resumed = service.resume(resume);
    assert.deepEqual(service.submitMissing(resumed.session, input), first);
    assert.equal((s.db.prepare('SELECT COUNT(*) AS count FROM missing_song_requests').get() as { count: number }).count, 1);
  } finally { s.db.close(); }
});

test('missing-song entry and receipt roll back together on persistence failure', () => {
  const s = setup();
  try {
    const service = s.service(), invite = service.createInvitation(5000);
    const guest = service.join(invite, 'join-id-0001', secret(), 'Alice', 0);
    const input = { commandId: 'missing-0001', title: 'Song', artist: '' };
    s.db.exec("CREATE TRIGGER deny_missing_receipt BEFORE INSERT ON remote_receipts BEGIN SELECT RAISE(ABORT, 'fault'); END");
    assert.throws(() => service.submitMissing(guest.session, input));
    assert.equal((s.db.prepare('SELECT COUNT(*) AS count FROM missing_song_requests').get() as { count: number }).count, 0);
    assert.equal((s.db.prepare('SELECT COUNT(*) AS count FROM remote_missing_song_owners').get() as { count: number }).count, 0);
    assert.equal(service.outcome(guest.session, input.commandId), null);
    s.db.exec('DROP TRIGGER deny_missing_receipt');
    assert.equal(service.submitMissing(guest.session, input).ok, true);
  } finally { s.db.close(); }
});

test('sessions expire independently and the private resume secret has a bounded lifetime', () => {
  const s = setup();
  try {
    const service = s.service(), invite = service.createInvitation(5000), resume = secret();
    const a = service.join(invite, 'join-id-0001', resume, 'Alice', 0);
    s.tick(8 * 3600000 + 1);
    assert.throws(() => service.snapshot(a.session));
    const renewed = service.resume(resume);
    assert.equal(service.snapshot(renewed.session).singerId, a.singerId);
    s.tick(16 * 3600000);
    assert.throws(() => service.resume(resume));
    assert.throws(() => service.snapshot(renewed.session));
  } finally { s.db.close(); }
});

test('catalog pages are bounded, revision-tagged and consistently policy-filtered', () => {
  const s = setup();
  try {
    const state = s.read();
    for (let i = 0; i < 55; i++) state.versions.push({ id: `version-${String(i).padStart(4, '0')}`, title: `Song ${i}`, artist: 'A', rating: 'clean',
      ...(i === 54 ? { localAddedDate: '2026-12-01' } : i === 51 ? { localAddedDate: '2026-11-10' } : {}),
      ...(i === 50 ? { releaseDate: '2026-12-09' } : {}) });
    s.db.prepare('UPDATE show_state SET value = ? WHERE id = 1').run(JSON.stringify(state));
    const service = s.service(), invite = service.createInvitation(5000);
    const guest = service.join(invite, 'join-id-0001', secret(), 'Alice', 0);
    const first = service.catalog(guest.session), next = service.catalog(guest.session, first.nextOffset!);
    assert.equal(first.items.length, 50); assert.equal(next.items.length, 6); assert.equal(next.nextOffset, null);
    assert.equal(first.revision, next.revision);
    assert.ok([...first.items, ...next.items].every(item => item.id !== 'version-hidden'));
    const snapshot = service.snapshot(guest.session);
    assert.equal(snapshot.catalogOrder, 'recent');
    assert.equal(first.catalogVersion, snapshot.catalogVersion);
    assert.equal(next.catalogVersion, first.catalogVersion);
    assert.deepEqual(snapshot.catalog, first.items);
    assert.deepEqual(first.items.slice(0, 4).map(song => song.title), ['Song 54', 'Song 51', 'Clean', 'Song 0']);
    assert.deepEqual(next.items.map(song => song.title), ['Song 47', 'Song 48', 'Song 49', 'Song 50', 'Song 52', 'Song 53']);
    assert.deepEqual(service.catalog(guest.session, 0, 3, 'Song').items.map(song => song.title), ['Song 54', 'Song 51', 'Song 0']);
  } finally { s.db.close(); }
});

test('durable original outcome survives restart, concurrent revisions and replay', () => {
  const s = setup();
  try {
    let service = s.service(); const invite = service.createInvitation(5000), resumeA = secret();
    const a = service.join(invite, 'join-id-0001', resumeA, 'Alice', 0);
    const b = service.join(invite, 'join-id-0002', secret(), 'Bob', 1);
    const state = service.snapshot(a.session);
    const command = { commandId: 'command-0001', showId: state.showId, hostEpoch: state.hostEpoch, expectedRevision: state.revision, versionId: 'version-clean' };
    const first = service.submit(a.session, command); assert.equal(first.ok, true);
    const stale = service.submit(b.session, { ...command, commandId: 'command-0002' });
    assert.equal(stale.ok, false); if (!stale.ok) assert.equal(stale.code, 'REVISION_CONFLICT');
    assert.deepEqual(service.submit(a.session, command), first);
    const changed = service.submit(a.session, { ...command, versionId: 'version-hidden' });
    assert.equal(changed.ok, false); if (!changed.ok) assert.equal(changed.code, 'COMMAND_ID_REUSED');
    assert.equal(s.read().requests.length, 1);
    const restarted = s.read(); restarted.hostEpoch = 'epoch-0002';
    s.db.prepare('UPDATE show_state SET value = ? WHERE id = 1').run(JSON.stringify(restarted));
    service = s.service(); assert.throws(() => service.snapshot(a.session));
    const resumed = service.resume(resumeA);
    assert.deepEqual(service.outcome(resumed.session, command.commandId), first);
    assert.deepEqual(service.submit(resumed.session, command), first);
    assert.equal(s.read().requests.length, 1);
    service.closeRoom(); assert.throws(() => service.snapshot(resumed.session)); assert.throws(() => service.resume(resumeA));
  } finally { s.db.close(); }
});

test('state and receipt roll back together when persistence fails', () => {
  const s = setup();
  try {
    const service = s.service(), invite = service.createInvitation(5000);
    const a = service.join(invite, 'join-id-0001', secret(), 'Alice', 0);
    const state = service.snapshot(a.session), before = s.commits();
    const command = { commandId: 'command-0001', showId: state.showId, hostEpoch: state.hostEpoch, expectedRevision: state.revision, versionId: 'version-clean' };
    s.db.exec("CREATE TRIGGER deny_receipt BEFORE INSERT ON remote_receipts BEGIN SELECT RAISE(ABORT, 'fault'); END");
    assert.throws(() => service.submit(a.session, command));
    assert.equal(s.read().requests.length, 0); assert.equal(service.outcome(a.session, command.commandId), null); assert.equal(s.commits(), before);
    s.db.exec('DROP TRIGGER deny_receipt');
    assert.equal(service.submit(a.session, command).ok, true);
  } finally { s.db.close(); }
});


test('withdrawal is guest-owned, idempotent and includes the prepared queued song', () => {
  const s = setup();
  try {
    const service = s.service(), invite = service.createInvitation(5000);
    const alice = service.join(invite, 'join-id-0001', secret(), 'Alice', 0);
    const bob = service.join(invite, 'join-id-0002', secret(), 'Bob', 1);
    let snapshot = service.snapshot(alice.session);
    assert.equal(service.submit(alice.session, { commandId: 'request-0001', showId: snapshot.showId, hostEpoch: snapshot.hostEpoch, expectedRevision: snapshot.revision, versionId: 'version-clean' }).ok, true);
    snapshot = service.snapshot(alice.session); const requestId = snapshot.requests[0].id;
    const input = { commandId: 'withdraw-0001', showId: snapshot.showId, hostEpoch: snapshot.hostEpoch, expectedRevision: snapshot.revision, requestId };
    assert.throws(() => service.withdraw(alice.session, { ...input, singerId: bob.singerId }));
    const foreign = service.withdraw(bob.session, input);
    assert.equal(foreign.ok, false); assert.equal(s.read().requests[0].status, 'accepted');
    const result = service.withdraw(alice.session, input);
    assert.equal(result.ok, true); assert.deepEqual(service.withdraw(alice.session, input), result);
    assert.deepEqual(service.outcome(alice.session, input.commandId), result);
    assert.equal(s.read().requests[0].status, 'withdrawn');
    const reused = service.withdraw(alice.session, { ...input, requestId: 'different-request' });
    assert.equal(reused.ok, false); if (!reused.ok) assert.equal(reused.code, 'COMMAND_ID_REUSED');
    snapshot = service.snapshot(alice.session);
    assert.equal(service.submit(alice.session, { commandId: 'request-0002', showId: snapshot.showId, hostEpoch: snapshot.hostEpoch, expectedRevision: snapshot.revision, versionId: 'version-clean' }).ok, true);
    const state = s.read(); state.requests[1].status = 'staged'; state.stagedRequestId = state.requests[1].id;
    s.db.prepare('UPDATE show_state SET value = ? WHERE id = 1').run(JSON.stringify(state));
    const stagedInput = { ...input, commandId: 'withdraw-0002', expectedRevision: state.revision, requestId: state.requests[1].id };
    const accepted = service.withdraw(alice.session, stagedInput);
    assert.equal(accepted.ok, true); assert.equal(s.read().stagedRequestId, null); assert.equal(s.read().requests[1].status, 'withdrawn');
    assert.deepEqual(service.withdraw(alice.session, stagedInput), accepted);
  } finally { s.db.close(); }
});


test('withdrawal accepts maximum-length generated and host request IDs while enforcing ownership and bounds', () => {
  const s = setup();
  try {
    const service = s.service(), invitation = service.createInvitation(5000);
    const alice = service.join(invitation, 'join-id-0001', secret(), 'Alice', 0);
    const bob = service.join(invitation, 'join-id-0002', secret(), 'Bob', 1);
    let snap = service.snapshot(alice.session);
    assert.equal(service.submit(alice.session, { commandId: 'x'.repeat(128), showId: snap.showId, hostEpoch: snap.hostEpoch, expectedRevision: snap.revision, versionId: 'version-clean' }).ok, true);
    snap = service.snapshot(alice.session);
    const id = snap.requests[0].id;
    assert.equal(id.length, 172);
    const input = { commandId: 'withdraw-max-01', showId: snap.showId, hostEpoch: snap.hostEpoch, expectedRevision: snap.revision, requestId: id };
    assert.equal(service.withdraw(bob.session, input).ok, false);
    assert.equal(service.withdraw(alice.session, input).ok, true);
    const state = s.read();
    state.requests.push({ id: 'a'.repeat(500), singerId: alice.singerId, versionId: 'version-clean', status: 'pending', round: null, order: null });
    s.db.prepare('UPDATE show_state SET value = ? WHERE id = 1').run(JSON.stringify(state));
    const hostRequest = { ...input, commandId: 'withdraw-max-02', expectedRevision: state.revision, requestId: 'a'.repeat(500) };
    assert.throws(() => service.withdraw(alice.session, { ...hostRequest, requestId: 'a'.repeat(501) }));
    assert.throws(() => service.withdraw(alice.session, { ...hostRequest, requestId: '   ' }));
    assert.equal(service.withdraw(alice.session, hostRequest).ok, true);
  } finally { s.db.close(); }
});


test('a remote singer can put their prepared queued turn on hold', () => {
  const s = setup();
  try {
    const service = s.service(), invitation = service.createInvitation(5000);
    const alice = service.join(invitation, 'join-id-0001', secret(), 'Alice', 0);
    let snap = service.snapshot(alice.session);
    assert.equal(service.submit(alice.session, { commandId: 'request-0001', showId: snap.showId, hostEpoch: snap.hostEpoch, expectedRevision: snap.revision, versionId: 'version-clean' }).ok, true);
    const state = s.read(); state.requests[0].status = 'staged'; state.stagedRequestId = state.requests[0].id;
    s.db.prepare('UPDATE show_state SET value = ? WHERE id = 1').run(JSON.stringify(state));
    snap = service.snapshot(alice.session);
    assert.equal(service.setAvailability(alice.session, { commandId: 'away-0001', showId: snap.showId, hostEpoch: snap.hostEpoch, expectedRevision: snap.revision, minutes: 5 }).ok, true);
    assert.equal(s.read().stagedRequestId, null); assert.equal(s.read().requests[0].status, 'accepted');
    assert.equal(s.read().playback, null);
  } finally { s.db.close(); }
});

test('availability is self-owned, minute-bounded, receipt-recoverable and does not extend on retry', () => {
  const s = setup();
  try {
    const service = s.service(), invitation = service.createInvitation(60000);
    const a = service.join(invitation, 'join-away-a', secret(), 'Alice', 0);
    const b = service.join(invitation, 'join-away-b', secret(), 'Bob', s.read().revision);
    const snapshot = service.snapshot(a.session);
    const command = { commandId: 'away-command-1', showId: snapshot.showId, hostEpoch: snapshot.hostEpoch, expectedRevision: snapshot.revision, minutes: 5 };
    for (const minutes of [-1, 0.5, 61]) assert.throws(() => service.setAvailability(a.session, { ...command, minutes }));
    assert.throws(() => service.setAvailability(a.session, { ...command, singerId: b.singerId }));
    const outcome = service.setAvailability(a.session, command); assert.equal(outcome.ok, true);
    assert.equal(s.read().singers.find(singer => singer.id === a.singerId)?.unavailableUntilMs, 301000);
    assert.equal(s.read().singers.find(singer => singer.id === b.singerId)?.unavailableUntilMs, undefined);
    s.tick(10000); assert.deepEqual(service.setAvailability(a.session, command), outcome);
    assert.equal(service.snapshot(a.session).unavailableUntilMs, 301000, 'replaying does not extend the deadline');
    assert.deepEqual(service.outcome(a.session, command.commandId), outcome);
    const reused = service.setAvailability(a.session, { ...command, minutes: 6 }); assert.equal(reused.ok, false);
    assert.equal(service.outcome(b.session, command.commandId), null);
    const current = service.snapshot(a.session);
    assert.equal(service.setAvailability(a.session, { ...command, commandId: 'away-return-1', expectedRevision: current.revision, minutes: 0 }).ok, true);
    assert.equal(service.snapshot(a.session).unavailableUntilMs, 0);
  } finally { s.db.close(); }
});

test('availability state and receipt roll back together when persistence fails', () => {
  const s = setup();
  try {
    const service = s.service(), invitation = service.createInvitation(60000);
    const a = service.join(invitation, 'join-away-a', secret(), 'Alice', 0);
    const snapshot = service.snapshot(a.session);
    const command = { commandId: 'away-command-1', showId: snapshot.showId, hostEpoch: snapshot.hostEpoch, expectedRevision: snapshot.revision, minutes: 1 };
    s.db.exec("CREATE TRIGGER fail_away BEFORE INSERT ON remote_receipts BEGIN SELECT RAISE(ABORT, 'simulated failure'); END");
    assert.throws(() => service.setAvailability(a.session, command));
    assert.equal(service.snapshot(a.session).unavailableUntilMs, 0);
    assert.equal(service.outcome(a.session, command.commandId), null);
    s.db.exec('DROP TRIGGER fail_away');
    assert.equal(service.setAvailability(a.session, command).ok, true);
  } finally { s.db.close(); }
});

test('a held remote singer cannot return or replace the hold through the authenticated guest endpoint', () => {
  const s = setup();
  try {
    const service = s.service(), invitation = service.createInvitation(60000);
    const guest = service.join(invitation, 'join-hold-singer', secret(), 'Alice', 0);
    const before = s.read();
    const hostAction = applyCommand(before, { commandId: 'host-hold-singer', showId: before.showId, hostEpoch: before.hostEpoch,
      expectedRevision: before.revision, actor: { role: 'host', id: 'host' }, command: { type: 'holdSinger', singerId: guest.singerId } }, DEFAULT_SETTINGS, 1000);
    assert.equal(hostAction.outcome.ok, true);
    s.db.prepare('UPDATE show_state SET value = ? WHERE id = 1').run(JSON.stringify(hostAction.state));
    for (const minutes of [0, 5]) {
      const current = service.snapshot(guest.session);
      assert.equal(current.unavailableUntilMs, SINGER_ON_HOLD);
      const result = service.setAvailability(guest.session, { commandId: `guest-hold-${minutes}`, showId: current.showId,
        hostEpoch: current.hostEpoch, expectedRevision: current.revision, minutes });
      assert.equal(result.ok, false);
      if (!result.ok) assert.match(result.message, /Ask the host/);
    }
    assert.equal(service.snapshot(guest.session).unavailableUntilMs, SINGER_ON_HOLD);
  } finally { s.db.close(); }
});

test('guest stage uses the host rotation and current-generation telemetry without exposing private request identities', () => {
  const s = setup();
  try {
    let telemetryGeneration = 'generation-1';
    const service = new RemoteQueue(s.db, () => DEFAULT_SETTINGS, () => {}, () => 1000, undefined, undefined, undefined, undefined, undefined,
      () => ({ timeline: { generation: telemetryGeneration, position: 75.5, duration: 240, seekable: true, seeking: false },
        preparingVersionIds: new Set(['version-future']) }));
    const invite = service.createInvitation(5000);
    const a = service.join(invite, 'join-id-0001', secret(), 'Alice', 0);
    const b = service.join(invite, 'join-id-0002', secret(), 'Bob', 1);
    const state = s.read();
    state.versions.push({ id: 'version-future', title: 'Next', artist: 'Artist', rating: 'clean' });
    state.requests.push(
      { id: 'now-request', singerId: b.singerId, versionId: 'version-clean', status: 'playing', round: 1, order: 1 },
      { id: 'hidden-request', singerId: b.singerId, versionId: 'version-hidden', status: 'accepted', round: 1, order: 2 },
      { id: 'guest-request', singerId: a.singerId, versionId: 'version-future', status: 'staged', round: 1, order: 3 },
    );
    state.playback = { requestId: 'now-request', generationId: 'generation-1', status: 'playing' };
    s.db.prepare('UPDATE show_state SET value=?').run(JSON.stringify(state));
    const stage = service.snapshot(a.session).stage;
    assert.deepEqual(stage?.nowPlaying, { title: 'Clean', artist: 'Artist', singer: 'Bob', status: 'playing', versionId: 'version-clean',
      source: 'local', timing: { position: 75.5, duration: 240 } });
    assert.deepEqual(stage?.queue, [{ title: 'Next', artist: 'Artist', singer: 'Alice', status: 'preparing', position: 1, ownRequestId: 'guest-request' }]);
    assert.equal(service.snapshot(b.session).stage?.queue[0].ownRequestId, undefined);
    assert.doesNotMatch(JSON.stringify(stage), /now-request|hidden-request|generation-1/);
    telemetryGeneration = 'old-generation';
    assert.equal(service.snapshot(a.session).stage?.nowPlaying?.timing, undefined);
    assert.throws(() => service.snapshot(secret()));
  } finally { s.db.close(); }
});

test('a named audience offer is private until declined, claimed once, and rewarded only on completion', () => {
  const preferences = { ...DEFAULT_SETTINGS, autoApprove: false, pointsEnabled: true };
  const s = setup(preferences);
  try {
    const service = s.service();
    const invite = service.createInvitation(5000);
    const join = (n: number, name: string) => service.join(invite, 'offer-join-' + n, secret(), name, s.read().revision);
    const viewer = join(1, 'Audience Member'), target = join(2, 'First Singer'), singer = join(3, 'Other Singer'), other = join(4, 'Third Singer');
    const fields = (commandId: string) => {
      const { showId, hostEpoch, revision } = s.read();
      return { showId, hostEpoch, expectedRevision: revision, commandId };
    };
    const decide = (guest: typeof viewer, action: 'accept' | 'decline' | 'claim', offerId: string, commandId: string) =>
      service.changeSongOffer(guest.session, { ...fields(commandId), action, offerId });
    const offer = { ...fields('song-offer-1'), action: 'offer', targetId: target.singerId, versionId: 'version-clean' };
    assert.throws(() => service.changeSongOffer(viewer.session, { ...offer, requesterId: other.singerId }));
    assert.equal(service.changeSongOffer(viewer.session, { ...offer, commandId: 'fake-target-1', targetId: 'absent-recipient' }).ok, false);
    const offered = service.changeSongOffer(viewer.session, offer);
    assert.equal(offered.ok, true);
    assert.deepEqual(service.changeSongOffer(viewer.session, offer), offered);
    const sent = service.songOffers(viewer.session).offers[0];
    assert.ok(sent, JSON.stringify({ offers: s.read().songOffers, singers: service.songOffers(viewer.session).singers }));
    assert.match(sent.id, /^offer-[a-f0-9]{64}$/);
    assert.equal(sent.direction, 'sent');
    assert.equal(sent.target, 'First Singer');
    assert.equal(service.songOffers(target.session).offers[0].requester, 'Audience Member');
    assert.deepEqual(service.songOffers(singer.session).offers, []);
    assert.equal(s.read().requests.length, 0);
    assert.equal(decide(singer, 'accept', sent.id, 'wrong-accept-1').ok, false);
    assert.equal(decide(singer, 'claim', sent.id, 'early-claim-1').ok, false);
    assert.equal(decide(target, 'decline', sent.id, 'decline-1').ok, true);
    assert.equal(service.songOffers(singer.session).offers[0].direction, 'open');
    assert.equal(decide(viewer, 'claim', sent.id, 'self-claim-1').ok, false);

    const claim = { ...fields('ordinary-claim-1'), action: 'claim', offerId: sent.id };
    const claimed = service.changeSongOffer(singer.session, claim);
    assert.equal(claimed.ok, true);
    assert.equal(service.changeSongOffer(other.session, { ...claim, commandId: 'competing-claim-1' }).ok, false);
    assert.deepEqual(service.changeSongOffer(singer.session, claim), claimed);
    assert.equal(decide(other, 'claim', sent.id, 'late-claim-1').ok, false);
    assert.equal(s.read().requests.length, 1);
    const queued = s.read().requests[0];
    assert.equal(queued.singerId, singer.singerId);
    assert.equal(queued.status, 'pending');
    const points = (id: string) => s.read().points?.accounts.find(account => account.singerId === id)?.points ?? 0;
    const approvals = (command: Parameters<typeof applyCommand>[1]['command'], role: 'host' | 'engine' = 'host') => {
      const state = s.read();
      const result = applyCommand(state, { ...fields('approval-' + state.revision), actor: { role, id: 'fixture-host' }, command }, preferences, 4000);
      assert.equal(result.outcome.ok, true, JSON.stringify(result.outcome));
      s.db.prepare('UPDATE show_state SET value = ? WHERE id = 1').run(JSON.stringify(result.state));
    };
    const viewerBefore = points(viewer.singerId), singerBefore = points(singer.singerId);
    approvals({ type: 'accept', requestId: queued.id });
    approvals({ type: 'stage' });
    approvals({ type: 'start', generationId: 'offer-generation' });
    assert.equal(points(viewer.singerId), viewerBefore, 'The audience receives no bonus before completion.');
    approvals({ type: 'complete', generationId: 'offer-generation' }, 'engine');
    assert.equal(s.read().songOffers?.[0].status, 'fulfilled');
    assert.equal(points(viewer.singerId) - viewerBefore, 50);
    assert.equal(points(singer.singerId) - singerBefore, 50);
    assert.equal(s.read().points?.receipts.filter(event => event.id === 'song-offer:' + sent.id).length, 1);

    const second = { ...offer, ...fields('second-offer-1') };
    assert.equal(service.changeSongOffer(viewer.session, second).ok, true);
    const exclusive = service.songOffers(target.session).offers.find(item => item.direction === 'incoming');
    assert.ok(exclusive);
    assert.equal(decide(target, 'accept', exclusive.id, 'private-accept-1').ok, true);
    assert.equal(service.songOffers(other.session).offers.length, 0);
    const accepted = s.read().requests.find(item => item.singerId === target.singerId);
    assert.ok(accepted);
    approvals({ type: 'accept', requestId: accepted.id });
    approvals({ type: 'stage' });
    approvals({ type: 'start', generationId: 'skip-generation' });
    const beforeSkip = [points(viewer.singerId), points(target.singerId)];
    approvals({ type: 'skip', generationId: 'skip-generation', confirmed: true });
    assert.equal(s.read().songOffers?.find(item => item.id === exclusive.id)?.status, 'closed');
    assert.deepEqual([points(viewer.singerId), points(target.singerId)], beforeSkip);
  } finally { s.db.close(); }
});

test('duet and challenge invitations require explicit consent, keep legacy offers private, and preserve singer limits', () => {
  const s = setup({ ...DEFAULT_SETTINGS, autoApprove: true, maxFutureRequestsPerSinger: 1 });
  try {
    const service = s.service(), scope = service.beginRelayScope(), invite = service.createInvitation(5000, scope);
    const join = (name: string) => service.join(invite, randomUUID(), secret(), name, s.read().revision, scope);
    const a = join('Inviting Singer'), b = join('Recipient Singer'), c = join('Other Singer');
    const fields = () => ({ commandId: randomUUID(), showId: s.read().showId, hostEpoch: s.read().hostEpoch, expectedRevision: s.read().revision });
    const inviteSong = (sender: typeof a, recipient: typeof b, mode: 'duet' | 'challenge', versionId = 'version-clean') =>
      service.changeSongInvitation(sender.session, { ...fields(), action: 'offer', targetId: recipient.singerId, versionId, mode }, scope);
    const respond = (guest: typeof a, action: 'accept' | 'decline', offerId: string) =>
      service.changeSongInvitation(guest.session, { ...fields(), action, offerId }, scope);
    service.songInvitations(a.session, scope);
    service.songInvitations(b.session, scope);
    assert.equal(inviteSong(a, b, 'duet', 'version-hidden').ok, false);
    assert.equal(inviteSong(a, b, 'duet').ok, true);
    const duet = service.songInvitations(b.session, scope).offers[0];
    assert.equal(duet.mode, 'duet');
    assert.equal(duet.direction, 'incoming');
    assert.deepEqual(service.songOffers(b.session, scope).offers, [], 'Legacy clients do not see invitations.');
    assert.deepEqual(service.songInvitations(c.session, scope).offers, []);
    assert.equal(service.changeSongOffer(b.session, { ...fields(), action: 'accept', offerId: duet.id }, scope).ok, false);
    assert.equal(respond(c, 'accept', duet.id).ok, false);
    assert.throws(() => service.changeSongInvitation(b.session, { ...fields(), action: 'claim', offerId: duet.id }, scope));
    assert.equal(s.read().requests.length, 0);

    // The inviter's existing ordinary request uses their future turn limit.
    assert.equal(service.submit(a.session, { ...fields(), versionId: 'version-clean' }, scope).ok, true);
    assert.equal(respond(b, 'accept', duet.id).ok, false, 'Duet cannot exceed the inviter’s own future-turn limit.');
    const firstRequest = s.read().requests[0];
    assert.equal(service.withdraw(a.session, { ...fields(), requestId: firstRequest.id }, scope).ok, true);
    const acceptance = { ...fields(), action: 'accept', offerId: duet.id };
    const accepted = service.changeSongInvitation(b.session, acceptance, scope);
    assert.equal(accepted.ok, true, JSON.stringify(accepted));
    assert.deepEqual(service.changeSongInvitation(b.session, acceptance, scope), accepted);
    const queued = s.read().requests.filter(request => request.status === 'accepted');
    assert.equal(queued.length, 1);
    assert.equal(queued[0].singerId, b.singerId);
    assert.equal(queued[0].coSingerId, a.singerId);
    assert.ok(service.snapshot(a.session, scope).requests.some(request => request.id === queued[0].id));
    assert.ok(service.snapshot(b.session, scope).requests.some(request => request.id === queued[0].id));
    assert.equal(service.withdraw(c.session, { ...fields(), requestId: queued[0].id }, scope).ok, false);
    assert.equal(service.withdraw(a.session, { ...fields(), requestId: queued[0].id }, scope).ok, true,
      'An invited duet partner can withdraw their consent without requiring host privileges.');
    assert.equal(s.read().songInvitations?.find(offer => offer.id === duet.id)?.status, 'closed');

    service.songInvitations(b.session, scope);
    assert.equal(inviteSong(a, b, 'challenge').ok, true);
    const challenge = service.songInvitations(b.session, scope).offers.find(row => row.mode === 'challenge')!;
    assert.equal(respond(b, 'decline', challenge.id).ok, true);
    assert.equal(s.read().songInvitations?.find(offer => offer.id === challenge.id)?.status, 'closed');
    assert.deepEqual(service.songInvitations(c.session, scope).offers, [], 'A declined challenge never opens to the room.');
    assert.equal(inviteSong(a, b, 'challenge').ok, true);
    const incoming = service.songInvitations(b.session, scope).offers.find(row => row.mode === 'challenge')!;
    assert.equal(respond(b, 'accept', incoming.id).ok, true);
    const solo = s.read().requests.find(request => request.status === 'accepted')!;
    assert.equal(solo.singerId, b.singerId);
    assert.equal(solo.coSingerId, undefined);
    assert.equal(service.withdraw(a.session, { ...fields(), requestId: solo.id }, scope).ok, false);
  } finally { s.db.close(); }
});

test('duet and challenge recipients must have a fresh invitation-capable board poll', () => {
  const s = setup();
  try {
    const service = s.service(), scope = service.beginRelayScope(), invite = service.createInvitation(5000, scope);
    const resume = secret();
    const inviter = service.join(invite, randomUUID(), secret(), 'Inviter', s.read().revision, scope);
    const recipient = service.join(invite, randomUUID(), resume, 'Recipient', s.read().revision, scope);
    const oldGuest = service.join(invite, randomUUID(), secret(), 'Legacy', s.read().revision, scope);
    const fields = () => ({ commandId: randomUUID(), showId: s.read().showId, hostEpoch: s.read().hostEpoch, expectedRevision: s.read().revision });
    const send = (mode: 'duet' | 'challenge', targetId = recipient.singerId) => service.changeSongInvitation(inviter.session,
      { ...fields(), action: 'offer', versionId: 'version-clean', targetId, mode }, scope);
    const eligible = () => service.songInvitations(inviter.session, scope).singers.filter(row => row.invitationEligible).map(row => row.id);
    service.songOffers(oldGuest.session, scope);
    assert.deepEqual(eligible(), []);
    assert.equal(send('duet').ok, false);
    assert.equal(send('challenge', oldGuest.singerId).ok, false);
    assert.equal(service.changeSongOffer(inviter.session, { ...fields(), action: 'offer', versionId: 'version-clean',
      targetId: oldGuest.singerId }, scope).ok, true);
    service.songInvitations(recipient.session, scope);
    assert.deepEqual(eligible(), [recipient.singerId]);
    assert.deepEqual(service.songOffers(inviter.session, scope).singers.map(row => Object.keys(row)), [['id', 'name'], ['id', 'name']]);
    service.songOffers(recipient.session, scope);
    assert.deepEqual(eligible(), [], 'A legacy board read supersedes earlier capability evidence.');
    assert.equal(send('challenge').ok, false);
    service.songInvitations(recipient.session, scope);
    const resumed = service.resume(resume, scope);
    assert.deepEqual(eligible(), [], 'A resumed session needs a new board confirmation.');
    service.songInvitations(resumed.session, scope);
    assert.deepEqual(eligible(), [recipient.singerId]);
    s.tick(90_000);
    assert.deepEqual(eligible(), [], 'Expired capability evidence must not enable a delivery.');
    assert.equal(send('duet').ok, false);
    service.songInvitations(resumed.session, scope);
    assert.deepEqual(eligible(), [recipient.singerId]);
    assert.equal(send('duet').ok, true);
    assert.equal(s.read().songInvitations?.length, 1);
  } finally { s.db.close(); }
});

test('room safety blocks invitations and host revocation closes unanswered invitations', () => {
  const s = setup();
  try {
    const service = s.service(), scope = service.beginRelayScope(), invite = service.createInvitation(5000, scope);
    const join = (name: string) => service.join(invite, randomUUID(), secret(), name, s.read().revision, scope);
    const a = join('First Singer'), b = join('Second Singer'), c = join('Third Singer');
    const fields = () => ({ commandId: randomUUID(), showId: s.read().showId, hostEpoch: s.read().hostEpoch, expectedRevision: s.read().revision });
    const offer = (sender: typeof a, recipient: typeof b) => service.changeSongInvitation(sender.session,
      { ...fields(), action: 'offer', versionId: 'version-clean', targetId: recipient.singerId, mode: 'duet' }, scope);
    service.songInvitations(a.session, scope);
    service.songInvitations(b.session, scope);
    service.songInvitations(c.session, scope);
    assert.equal(offer(a, b).ok, true);
    const pending = service.songInvitations(b.session, scope).offers[0];
    const moderate = { commandId: randomUUID(), showId: s.read().showId, hostEpoch: s.read().hostEpoch, action: 'block', singerId: a.singerId };
    service.roomModeration(b.session, moderate, scope);
    assert.equal(s.read().songInvitations?.find(row => row.id === pending.id)?.status, 'closed');
    assert.equal(service.changeSongInvitation(b.session, { ...fields(), action: 'accept', offerId: pending.id }, scope).ok, false);
    assert.equal(offer(a, b).ok, false);
    assert.equal(offer(b, a).ok, false);
    assert.equal(offer(a, c).ok, true);
    const revoked = service.songInvitations(c.session, scope).offers[0];
    service.revokeGuest(a.singerId, scope);
    assert.equal(s.read().songInvitations?.find(row => row.id === revoked.id)?.status, 'closed');
    assert.equal(service.changeSongInvitation(c.session, { ...fields(), action: 'accept', offerId: revoked.id }, scope).ok, false);
    assert.equal(s.read().requests.length, 0);
  } finally { s.db.close(); }
});

test('each guest in a host-assigned group receives its private deferral without gaining withdrawal rights', () => {
  const s = setup();
  try {
    const service = new RemoteQueue(s.db, () => DEFAULT_SETTINGS, () => {}, () => 1000, undefined, undefined, undefined, undefined, undefined,
      () => ({ timeline: { generation: null, position: 0, duration: 0, seekable: false, seeking: false }, preparingVersionIds: new Set() }));
    const invite = service.createInvitation(5000);
    const lead = service.join(invite, 'join-id-0001', secret(), 'Alex', 0);
    const second = service.join(invite, 'join-id-0002', secret(), 'Jules', 1);
    const third = service.join(invite, 'join-id-0003', secret(), 'Robin', 2);
    const visitor = service.join(invite, 'join-id-0004', secret(), 'Casey', 3);
    const initial = s.read();
    const group = applyCommand(initial, {
      commandId: 'host-command-01', showId: initial.showId, hostEpoch: initial.hostEpoch, expectedRevision: initial.revision,
      actor: { role: 'host', id: 'host' }, command: { type: 'request', requestId: 'group-request',
        versionId: 'version-clean', singerId: lead.singerId, additionalSingerIds: [second.singerId, third.singerId] },
    }, DEFAULT_SETTINGS, 1000);
    assert.ok(group.outcome.ok);
    const deferred = { requestId: 'group-request', revision: group.state.revision };
    const requests = group.state.requests.map(request => ({ ...request, playbackDeferredAt: deferred.revision }));
    s.db.prepare('UPDATE show_state SET value = ?').run(JSON.stringify({ ...group.state, requests }));
    const leadStage = service.snapshot(lead.session).stage;
    assert.equal(leadStage?.queue[0]?.ownRequestId, 'group-request');
    assert.deepEqual(leadStage?.playbackDeferrals, [deferred]);
    for (const singer of [second, third]) {
      const snapshot = service.snapshot(singer.session);
      assert.deepEqual(snapshot.stage?.queue, [{ title: 'Clean', artist: 'Artist', singer: 'Alex & Jules & Robin',
        position: 1, status: 'queued', participating: true }]);
      assert.equal(snapshot.requests.length, 0);
      assert.deepEqual(snapshot.stage?.playbackDeferrals, [deferred]);
    }
    const visitorStage = service.snapshot(visitor.session).stage;
    assert.equal(visitorStage?.queue[0]?.participating, undefined);
    assert.equal(visitorStage?.playbackDeferrals, undefined);
  } finally { s.db.close(); }
});

test('room blocks survive signed-in rejoin while leaving other rooms and accepted songs alone', () => {
  const s = setup();
  try {
    const service = s.service(), scope = service.beginRelayScope(), otherScope = service.beginRelayScope();
    const invite = service.createInvitation(5000, scope), otherInvite = service.createInvitation(5000, otherScope);
    const first = { accountKey: 'a'.repeat(64) }, second = { accountKey: 'b'.repeat(64) };
    const join = (name: string, account: typeof first, room = scope) =>
      service.join(room === scope ? invite : otherInvite, randomUUID(), secret(), name, s.read().revision, room, account);
    const a = join('First Singer', first), b = join('Second Singer', second), c = join('Third Singer', { accountKey: 'c'.repeat(64) });
    const envelope = () => {
      const { showId, hostEpoch, revision } = s.read();
      return { commandId: randomUUID(), showId, hostEpoch, expectedRevision: revision };
    };
    const moderate = (singerId: string, action: 'block' | 'unblock') => ({
      commandId: randomUUID(), showId: s.read().showId, hostEpoch: s.read().hostEpoch, action, singerId,
    });
    const offer = (sender: typeof a, recipient: typeof b, room = scope) =>
      service.changeSongOffer(sender.session, { ...envelope(), action: 'offer', targetId: recipient.singerId, versionId: 'version-clean' }, room);
    assert.equal(offer(a, b).ok, true);
    const acceptedId = service.songOffers(b.session, scope).offers[0].id;
    assert.equal(service.changeSongOffer(b.session, { ...envelope(), action: 'accept', offerId: acceptedId }, scope).ok, true);
    assert.equal(offer(b, a).ok, true);
    const formerlyPending = service.songOffers(b.session, scope).offers.find(item => item.direction === 'sent')!.id;
    assert.equal(offer(a, c).ok, true);
    const openOffer = service.songOffers(c.session, scope).offers.find(item => item.direction === 'incoming')!.id;
    assert.equal(service.changeSongOffer(c.session, { ...envelope(), action: 'decline', offerId: openOffer }, scope).ok, true);
    assert.ok(service.songOffers(b.session, scope).offers.some(item => item.id === openOffer));

    const command = moderate(a.singerId, 'block');
    const done = service.roomModeration(b.session, command, scope);
    assert.deepEqual(done.view.blocked, [{ id: a.singerId, name: 'First Singer' }]);
    assert.equal(service.roomModeration(b.session, command, scope).receipt?.id, done.receipt?.id);
    assert.throws(() => service.roomModeration(b.session, { ...command, action: 'unblock' }, scope));
    assert.equal(s.read().requests.length, 1);
    assert.equal(s.read().requests[0].status, 'accepted');
    assert.equal(s.read().songOffers?.find(item => item.id === formerlyPending)?.status, 'closed');
    assert.equal(service.songOffers(b.session, scope).offers.length, 0);
    assert.ok(!service.songOffers(a.session, scope).singers.some(item => item.id === b.singerId));
    assert.equal(offer(a, b).ok, false);
    assert.equal(offer(b, a).ok, false);
    assert.equal(service.changeSongOffer(b.session, { ...envelope(), action: 'claim', offerId: openOffer }, scope).ok, false);
    assert.equal(s.read().songOffers?.find(item => item.id === openOffer)?.status, 'open');

    const rejoinedA = join('First Singer Again', first), rejoinedB = join('Second Singer Again', second);
    assert.equal(service.roomModeration(rejoinedB.session, command, scope).receipt?.id, done.receipt?.id);
    assert.ok(service.roomModeration(rejoinedB.session, undefined, scope).view.blocked.some(item => item.id === rejoinedA.singerId));
    assert.equal(offer(rejoinedA, rejoinedB).ok, false);
    assert.equal(offer(rejoinedB, c).ok, true);

    const independentA = join('First Other Room', first, otherScope);
    const independentB = join('Second Other Room', second, otherScope);
    assert.throws(() => service.roomModeration(independentB.session, command, scope));
    assert.deepEqual(service.roomModeration(independentB.session, undefined, otherScope).view.blocked, []);
    assert.equal(offer(independentA, independentB, otherScope).ok, true);

    service.roomModeration(rejoinedB.session, moderate(rejoinedA.singerId, 'unblock'), scope);
    assert.deepEqual(service.roomModeration(rejoinedB.session, undefined, scope).view.blocked, []);
    assert.equal(s.read().songOffers?.find(item => item.id === formerlyPending)?.status, 'closed');
    assert.equal(offer(rejoinedA, rejoinedB).ok, true);
  } finally { s.db.close(); }
});

test('room moderation reports are scoped, replay safe and visible only in the private host inbox', () => {
  const s = setup();
  try {
    const service = s.service(), scope = service.beginRelayScope(), otherScope = service.beginRelayScope();
    const invite = service.createInvitation(5000, scope);
    const join = (name: string) => service.join(invite, randomUUID(), secret(), name, s.read().revision, scope);
    const a = join('First Singer'), b = join('Second Singer'), c = join('Third Singer');
    const { showId, hostEpoch, revision } = s.read();
    assert.equal(service.changeSongOffer(a.session, {
      commandId: randomUUID(), showId, hostEpoch, expectedRevision: revision, action: 'offer', targetId: b.singerId, versionId: 'version-clean',
    }, scope).ok, true);
    const target = { kind: 'offer' as const, id: service.songOffers(b.session, scope).offers[0].id };
    const command = { commandId: randomUUID(), showId, hostEpoch, action: 'report' as const, target, reason: 'harassment' as const };
    assert.throws(() => service.roomModeration(c.session, command, scope));
    assert.throws(() => service.roomModeration(b.session, command, otherScope));
    assert.throws(() => service.roomModeration(b.session, { ...command, hostEpoch: 'old-epoch-1' }, scope));
    assert.throws(() => service.roomModeration(b.session, { ...command, target: { kind: 'singer', id: b.singerId } }, scope));
    assert.equal(service.listModerationReports().length, 0);

    s.db.exec("CREATE TRIGGER fail_report BEFORE INSERT ON remote_moderation_reports BEGIN SELECT RAISE(ABORT, 'report write failed'); END");
    assert.throws(() => service.roomModeration(b.session, command, scope), /report write failed/);
    assert.deepEqual(s.db.prepare('SELECT id FROM remote_moderation_receipts').all(), []);
    s.db.exec('DROP TRIGGER fail_report');

    const submitted = service.roomModeration(b.session, command, scope);
    const id = submitted.receipt!.id;
    assert.deepEqual(service.roomModeration(b.session, command, scope), submitted);
    assert.throws(() => service.roomModeration(b.session, { ...command, reason: 'spam' }, scope));
    assert.ok(!JSON.stringify(submitted).includes('harassment'));
    assert.deepEqual(service.listModerationReports(), [{
      id, createdAt: 1000, target, reason: 'harassment', reporterName: 'Second Singer', subjectName: 'First Singer', status: 'open',
    }]);
    for (let i = 0; i < 4; i++) service.roomModeration(b.session, { ...command, commandId: randomUUID() }, scope);
    assert.throws(() => service.roomModeration(b.session, { ...command, commandId: randomUUID() }, scope), /temporarily limited/);
    assert.equal(service.roomModeration(b.session, command, scope).receipt?.id, id);
    service.closeRoom(scope);
    assert.throws(() => service.roomModeration(b.session, command, scope));
    const reopenedHost = s.service();
    assert.equal(reopenedHost.listModerationReports().length, 5);
    s.tick(250);
    reopenedHost.resolveModerationReport(id);
    s.tick(500);
    reopenedHost.resolveModerationReport(id);
    assert.equal(reopenedHost.listModerationReports().find(item => item.id === id)?.resolvedAt, 1250);
    const newShow = createInitialState('different-show', 'epoch-0002');
    s.db.prepare('UPDATE show_state SET value = ? WHERE id = 1').run(JSON.stringify(newShow));
    assert.deepEqual(reopenedHost.listModerationReports(), []);
    assert.throws(() => reopenedHost.resolveModerationReport(id), /unavailable/);
  } finally { s.db.close(); }
});

test('closing a LAN room fences moderation for its next generation without clearing its inbox', () => {
  const s = setup();
  try {
    const service = s.service();
    let invite = service.createInvitation(5000);
    const enter = (name: string, value: string) =>
      service.join(invite, randomUUID(), secret(), name, s.read().revision, undefined, { deviceProof: value });
    const firstDevice = secret(), secondDevice = secret();
    const first = enter('First LAN Singer', firstDevice), second = enter('Second LAN Singer', secondDevice);
    const { showId, hostEpoch } = s.read();
    const identity = { showId, hostEpoch, commandId: randomUUID() };
    service.roomModeration(first.session, { ...identity, action: 'report',
      target: { kind: 'singer', id: second.singerId }, reason: 'spam' });
    service.roomModeration(first.session, { ...identity, commandId: randomUUID(), action: 'block', singerId: second.singerId });
    assert.equal(service.roomModeration(first.session).view.blocked.length, 1);

    service.closeRoom();
    assert.throws(() => service.roomModeration(first.session));
    invite = service.createInvitation(5000);
    const rejoined = enter('First LAN Singer', firstDevice);
    assert.equal(enter('Second LAN Singer', secondDevice).singerId, second.singerId);
    assert.deepEqual(service.roomModeration(rejoined.session).view.blocked, []);
    assert.equal(service.listModerationReports().length, 1);
  } finally { s.db.close(); }
});

test('verifying an existing singer transfers their blocks and receipts without affecting another account on the device', () => {
  const s = setup();
  try {
    const service = s.service(), scope = service.beginRelayScope(), invite = service.createInvitation(5000, scope);
    const sharedDevice = secret(), firstAccount = 'd'.repeat(64), otherAccount = 'e'.repeat(64);
    const join = (name: string, deviceProof: string, accountKey?: string) =>
      service.join(invite, randomUUID(), secret(), name, s.read().revision, scope, { deviceProof, accountKey });
    const first = join('First Guest', sharedDevice), other = join('Other Guest', sharedDevice);
    const peer = join('Peer', secret());
    const { showId, hostEpoch } = s.read();
    const block = (singerId: string) => ({ action: 'block' as const, singerId, showId, hostEpoch, commandId: randomUUID() });
    const firstBlock = block(peer.singerId), peerBlock = block(first.singerId);
    const receipt = service.roomModeration(first.session, firstBlock, scope).receipt;
    service.roomModeration(peer.session, peerBlock, scope);

    const verified = join('First Guest', sharedDevice, firstAccount);
    assert.equal(verified.singerId, first.singerId);
    service.bindVerifiedAccount(other.session, scope, otherAccount);
    assert.deepEqual(service.roomModeration(verified.session, firstBlock, scope).receipt, receipt);
    assert.deepEqual(service.roomModeration(verified.session, undefined, scope).view.blocked, [{ id: peer.singerId, name: 'Peer' }]);
    assert.deepEqual(service.roomModeration(peer.session, undefined, scope).view.blocked, [{ id: first.singerId, name: 'First Guest' }]);
    assert.deepEqual(service.roomModeration(other.session, undefined, scope).view.blocked, []);
    assert.ok(service.songOffers(peer.session, scope).singers.some(singer => singer.id === other.singerId));
    assert.ok(!service.songOffers(peer.session, scope).singers.some(singer => singer.id === verified.singerId));

    const peerAccount = 'f'.repeat(64);
    service.bindVerifiedAccount(peer.session, scope, peerAccount);
    assert.ok(!service.songOffers(verified.session, scope).singers.some(singer => singer.id === peer.singerId));
    service.roomModeration(verified.session, { ...firstBlock, commandId: randomUUID(), action: 'unblock' }, scope);
    assert.ok(!service.songOffers(verified.session, scope).singers.some(singer => singer.id === peer.singerId));
    service.roomModeration(peer.session, { ...peerBlock, commandId: randomUUID(), action: 'unblock' }, scope);
    assert.ok(service.songOffers(verified.session, scope).singers.some(singer => singer.id === peer.singerId));
  } finally { s.db.close(); }
});


test('retired Singa turns are preserved locally without appearing or becoming queueable remotely', () => {
  const s = setup();
  try {
    const service = new RemoteQueue(s.db, () => DEFAULT_SETTINGS, () => {}, () => 1000, undefined, undefined, undefined, undefined, undefined,
      () => ({ timeline: { generation: null, position: 0, duration: 0, seekable: false, seeking: false },
        preparingVersionIds: new Set<string>() }));
    const invite = service.createInvitation(5000);
    const a = service.join(invite, 'join-id-a001', secret(), 'Alice', 0);
    const b = service.join(invite, 'join-id-b001', secret(), 'Bob', 1);
    const state = s.read();
    state.versions.push({ id: 'singa-song-1', title: 'Browser song', artist: 'Sample artist', rating: 'clean',
      source: { provider: 'singa', songUrl: 'https://singa.com/artists/sample-artist/browser-song/A1b2/' } });
    state.requests.push(
      { id: 'singa-now-request', versionId: 'singa-song-1', singerId: b.singerId, status: 'playing', round: 1, order: 1 },
      { id: 'singa-next-request', versionId: 'singa-song-1', singerId: a.singerId, status: 'accepted', round: 1, order: 2 },
    );
    state.playback = { requestId: 'singa-now-request', generationId: 'singa-generation', status: 'playing' };
    s.db.prepare('UPDATE show_state SET value=?').run(JSON.stringify(state));
    const snapshot = service.snapshot(a.session);
    assert.equal(snapshot.catalog.some(item => item.id === 'singa-song-1'), false);
    assert.equal(service.catalog(a.session, 0, 50, 'Browser song').items.length, 0);
    assert.equal(service.catalogItem(a.session, 'singa-song-1'), null);
    assert.equal(snapshot.stage?.nowPlaying, null);
    assert.equal(snapshot.stage?.queue.some(item => item.title === 'Browser song'), false);
    assert.doesNotMatch(JSON.stringify(snapshot), /singa\.com|songUrl|A1b2/);
    const fields = { showId: snapshot.showId, hostEpoch: snapshot.hostEpoch, expectedRevision: snapshot.revision };
    const request = service.submit(a.session, { ...fields, commandId: 'singa-request-attempt', versionId: 'singa-song-1' });
    assert.equal(request.ok, false);
    if (!request.ok) assert.equal(request.code, 'NOT_AVAILABLE');
    const offer = service.changeSongOffer(a.session, { ...fields, commandId: 'singa-offer-attempt', action: 'offer', targetId: b.singerId, versionId: 'singa-song-1' });
    assert.equal(offer.ok, false);
    if (!offer.ok) assert.equal(offer.code, 'NOT_AVAILABLE');
    assert.equal(s.read().requests.length, 2);
    assert.equal(s.read().songOffers?.length ?? 0, 0);
  } finally { s.db.close(); }
});

test('private room inbox records committed offers and exact response, replays once, and scopes DJ alerts', () => {
  const s = setup();
  try {
    const initial = s.read();
    initial.versions.push({ id: 'version-second', title: 'Other Song', artist: 'Artist', rating: 'clean' });
    s.db.prepare('UPDATE show_state SET value=? WHERE id=1').run(JSON.stringify(initial));
    const service = s.service(), scope = service.beginRelayScope();
    const invite = service.createInvitation(60_000, scope);
    const sender = service.join(invite, 'join-sender', secret(), 'Sender', 0, scope, { accountKey: 'a'.repeat(64) });
    const target = service.join(invite, 'join-target', secret(), 'Recipient', 1, scope, { accountKey: 'b'.repeat(64) });
    const outsider = service.join(service.createInvitation(60_000), 'join-outside', secret(), 'Outside', 2);
    const command = { commandId: 'offer-command-01', showId: 'show-00001', hostEpoch: 'epoch-0001',
      expectedRevision: 3, action: 'offer' as const, targetId: target.singerId, versionId: 'version-clean' };
    assert.ok(service.changeSongOffer(sender.session, command, scope).ok);
    assert.ok(service.changeSongOffer(sender.session, command, scope).ok);
    assert.equal(service.notifications(target.session, scope).length, 1);
    assert.equal(service.notifications(target.session, scope)[0].kind, 'offer-received');
    const profileGeneration = randomUUID();
    assert.equal(service.snapshot(target.session, scope, profileGeneration).profileLinks?.inboxActors, undefined);
    const incomingActor = service.snapshot(target.session, scope, profileGeneration, true).profileLinks?.inboxActors?.[0];
    assert.equal(incomingActor?.name, 'Sender');
    assert.equal(incomingActor?.message, 'requested Clean for you.');
    assert.equal(incomingActor?.eventId, service.notifications(target.session, scope)[0].id);
    assert.equal(service.notifications(target.session, scope)[0].actor, undefined);
    assert.deepEqual(service.notifications(sender.session, scope), []);
    assert.deepEqual(service.notifications(outsider.session), []);
    const offer = service.songOffers(target.session, scope).offers[0];
    const response = { commandId: 'accept-command-01', showId: 'show-00001', hostEpoch: 'epoch-0001',
      expectedRevision: s.read().revision, action: 'accept' as const, offerId: offer.id };
    assert.ok(service.changeSongOffer(target.session, response, scope).ok);
    assert.ok(service.changeSongOffer(target.session, response, scope).ok);
    assert.equal(service.notifications(sender.session, scope)[0].kind, 'offer-accepted');
    const sendAgain = { ...command, expectedRevision: s.read().revision, commandId: 'offer-command-02', versionId: 'version-second' };
    assert.ok(service.changeSongOffer(sender.session, sendAgain, scope).ok);
    const next = service.songOffers(target.session, scope).offers.find(item => item.status === 'offered');
    assert.ok(next);
    assert.ok(service.changeSongOffer(target.session, { ...response, expectedRevision: s.read().revision,
      commandId: 'decline-command-02', action: 'decline', offerId: next.id }, scope).ok);
    assert.deepEqual(new Set(service.notifications(sender.session, scope).map(item => item.kind)), new Set(['offer-accepted', 'offer-declined']));
    const responseActors = service.snapshot(sender.session, scope, profileGeneration, true).profileLinks?.inboxActors;
    assert.deepEqual(new Set(responseActors?.map(actor => actor.message)), new Set(['accepted your request for Clean.', 'declined your request for Other Song.']));
    assert.equal(responseActors?.every(actor => actor.name === 'Recipient'), true);
    const dj = { commandId: 'dj-alert-001', target: target.singerId, body: 'Please check in before the next round.' };
    assert.equal(service.sendDjAlert(dj, scope), 1);
    assert.equal(service.sendDjAlert(dj, scope), 1);
    assert.throws(() => service.sendDjAlert({ ...dj, body: 'Different text' }, scope));
    const broadcast = { commandId: 'dj-alert-002', target: null, body: 'Thanks for singing tonight.' };
    assert.equal(service.sendDjAlert(broadcast, scope), 2);
    assert.equal(service.notifications(target.session, scope).filter(item => item.kind === 'dj-alert').length, 2);
    assert.equal(service.notifications(sender.session, scope).filter(item => item.kind === 'dj-alert').length, 1);
    assert.equal(service.snapshot(sender.session, scope, profileGeneration, true).profileLinks?.inboxActors?.length, 2);
    assert.deepEqual(service.notifications(outsider.session), []);
    assert.throws(() => service.notifications(target.session));
    assert.equal((s.db.prepare('SELECT COUNT(*) AS count FROM remote_singer_inbox WHERE singer_id=?').get(target.singerId) as { count: number }).count, 4);
    const anonymous = service.join(invite, 'join-anonymous', secret(), 'Anonymous', s.read().revision, scope);
    assert.ok(service.changeSongOffer(anonymous.session, { ...command, expectedRevision: s.read().revision, commandId: 'anonymous-offer' }, scope).ok);
    const anonymousActor = s.db.prepare('SELECT actor_singer_id,actor_account_hash,actor_name FROM remote_singer_inbox WHERE actor_singer_id=?').get(anonymous.singerId);
    assert.deepEqual({ ...anonymousActor }, { actor_singer_id: anonymous.singerId, actor_account_hash: null, actor_name: null });
    assert.ok(service.snapshot(target.session, scope, profileGeneration, true).profileLinks?.inboxActors?.every(actor => actor.name !== 'Anonymous'));
    assert.throws(() => s.service().notifications(target.session, scope), /Guest access denied/);
  } finally { s.db.close(); }
});
