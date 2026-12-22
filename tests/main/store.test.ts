import { strict as assert } from 'node:assert';
import { randomBytes, randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Store } from '../../src/main/store';
import { RemoteSingerInbox } from '../../src/main/remote-singer-inbox';
import { migrateShowSchema } from '../../src/main/schema-migrations';
import { inspectShowSnapshot } from '../../src/main/show-snapshots';
import { normalizeMissingRequest } from '../../src/domain/missing-request';
import { applyCommand, createInitialState, type ShowState } from '../../src/domain';
import { KJ_PICKS_ID } from '../../src/domain/collections';
import { applyPointsEvent, newPointsLedger } from '../../src/domain/points';
import { DEFAULT_SETTINGS } from '../../src/domain/settings';

test('persists show state and private media across a reopen', () => {
  const dir = mkdtempSync(join(tmpdir(), 'tpv-store-'));
  try {
    const path = join(dir, 'show.sqlite');
    let db = new Store<{ revision: number }>(path);
    db.save({ revision: 3 }, [{ id: 'version-a', path: '/private/song.mp4', fingerprint: 'abc' }]);
    db.close();
    db = new Store(path);
    assert.deepEqual(db.load(), { revision: 3 });
    assert.equal(db.media('version-a')?.path, '/private/song.mp4');
    assert.equal(db.byFingerprint('abc')?.id, 'version-a');
    db.close();
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('rolls back media if show state cannot be saved', () => {
  const dir = mkdtempSync(join(tmpdir(), 'tpv-store-'));
  try {
    const db = new Store<Record<string, unknown>>(join(dir, 'show.sqlite'));
    db.save({ revision: 1 });
    const cycle: Record<string, unknown> = {}; cycle.self = cycle;
    assert.throws(() => db.save(cycle, [{ id: 'version-b', path: '/private/song.mp4', fingerprint: 'def' }]));
    assert.deepEqual(db.load(), { revision: 1 });
    assert.equal(db.media('version-b'), undefined);
    db.checkpoint('generation-a', 42);
    assert.equal(db.position('generation-a'), 42);
    assert.equal(db.position('generation-b'), 0);
    db.close();
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('performance history and the show state commit or roll back together', () => {
  const db = new Store<{ revision: number }>(':memory:');
  try {
    const history = { generationId: 'g1', singerId: 's1', singer: 'Singer', versionId: 'v1', title: 'Song', artist: 'Artist', outcome: 'completed' as const, at: '2026-11-07T00:00:00Z' };
    db.save({ revision: 1 }, [], history);
    assert.equal(db.collections.snapshot().history.length, 1);
    assert.throws(() => db.save({ revision: 2 }, [], { ...history, generationId: '' }));
    assert.deepEqual(db.load(), { revision: 1 });
    assert.equal(db.collections.snapshot().history.length, 1);
  } finally { db.close(); }
});

test('deleting an inactive singer persists and preserves shared history, other playlists and saved recordings', () => {
  const dir = mkdtempSync(join(tmpdir(), 'tpv-delete-singer-'));
  const file = join(dir, 'show.sqlite');
  let store: Store<ShowState> | undefined = new Store(file);
  try {
    let state = createInitialState('show-delete-test', 'epoch-delete-test');
    const retained = { id: 'singer-keep', name: 'Remaining Singer' };
    const version = { id: 'recording-1', title: 'Example Song', artist: 'Example Artist', rating: 'clean' as const };
    state.singers.push(retained);
    state.versions.push(version);
    store.save(state, [{ id: version.id, path: '/synthetic/example.mp4', fingerprint: 'example' }]);
    const guests = store.openRemoteQueue(() => DEFAULT_SETTINGS, next => { state = next; });
    const resumeSecret = randomBytes(32).toString('base64url');
    const invitation = guests.createInvitation(30_000);
    const joinId = randomUUID();
    const retired = guests.join(invitation, joinId, resumeSecret, 'Retired Singer', state.revision);
    const deleteCommand = (current: ShowState, role: 'host' | 'singer' = 'host') =>
      applyCommand(current, { commandId: randomUUID(), showId: current.showId, hostEpoch: current.hostEpoch, expectedRevision: current.revision,
        actor: { role, id: retired.singerId }, command: { type: 'deleteSinger', singerId: retired.singerId } });
    assert.equal(deleteCommand(state, 'singer').outcome.ok, false);
    const solo = { id: 'solo-request', singerId: retired.singerId, versionId: version.id, status: 'completed' as const, round: 1, order: 1 };
    const group = { ...solo, id: 'group-request', coSingerId: retained.id, order: 2 };
    for (const status of ['pending', 'accepted', 'staged', 'playing'] as const) {
      const outcome = deleteCommand({ ...state, requests: [{ ...group, singerId: retained.id, coSingerId: retired.singerId, status }] }).outcome;
      assert.ok(!outcome.ok && outcome.code === 'LOCKED');
    }
    state.requests.push(solo, group);
    state.singers.find(singer => singer.id === retired.singerId)!.archived = true;
    const history = { versionId: version.id, title: version.title, artist: version.artist,
      outcome: 'completed' as const, at: '2026-12-01T00:00:00.000Z' };
    store.save(state, [], { ...history, generationId: 'solo-turn', singerId: retired.singerId, singer: 'Retired Singer' });
    store.save(state, [], { ...history, generationId: 'group-turn', singerId: retired.singerId,
      singerIds: [retired.singerId, retained.id], singer: 'Retired Singer & Remaining Singer' });
    for (const singer of state.singers) {
      store.collections.mutate({ type: 'create', id: singer.id, name: singer.name, singerId: singer.id }, state.singers, state.versions);
      store.collections.mutate({ type: 'add', playlistId: singer.id, versionId: version.id }, state.singers, state.versions);
    }
    const result = deleteCommand(state);
    assert.ok(result.outcome.ok);
    store.deleteSinger(result.state, retired.singerId);
    assert.throws(() => guests.snapshot(retired.session), /denied/i);
    assert.throws(() => guests.resume(resumeSecret), /denied/i);
    assert.throws(() => guests.join(invitation, joinId, resumeSecret, 'Retired Singer', 0), /denied/i);
    store.close();
    store = undefined;
    store = new Store(file);
    assert.deepEqual(store.load()?.singers, [retained]);
    assert.deepEqual(store.load()?.requests, [{ ...solo, id: group.id, singerId: retained.id, order: 2 }]);
    assert.equal(store.load()?.points?.accounts.some(account => account.singerId === retired.singerId), false);
    const collections = store.collections.snapshot();
    assert.deepEqual(collections.history, [{ ...history, generationId: 'group-turn', singerId: retained.id, singer: retained.name }]);
    assert.deepEqual(collections.items, [{ playlistId: retained.id, versionId: version.id }]);
    assert.deepEqual(collections.playlists.map(playlist => playlist.id), [KJ_PICKS_ID, retained.id]);
    assert.equal(store.media(version.id)?.path, '/synthetic/example.mp4');
  } finally { store?.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('roster deletion removes recipient and actor inbox records but preserves unrelated current messages', () => {
  const database = new DatabaseSync(':memory:');
  migrateShowSchema(database);
  const store = new Store<ShowState>(database);
  try {
    const state = createInitialState('show-inbox-delete', 'epoch-inbox-delete');
    state.singers.push({ id: 'singer-deleted', name: 'Deleted singer', archived: true }, { id: 'singer-retained', name: 'Retained singer' });
    store.save(state);
    const now = Date.now(), inbox = new RemoteSingerInbox(database, now);
    inbox.record('room-fixture', 'singer-deleted', 'system', 'Private recipient notice', 'recipient', now);
    inbox.record('room-fixture', 'singer-retained', 'offer-received', 'Deleted singer sent a song', 'actor', now,
      { singerId: 'singer-deleted', accountHash: 'a'.repeat(64), name: 'Deleted singer', message: 'sent a song' });
    inbox.record('another-room', 'singer-retained', 'offer-declined', 'Anonymous deleted singer declined', 'anonymous', now,
      { singerId: 'singer-deleted' });
    inbox.record('room-fixture', 'singer-retained', 'offer-accepted', 'Unattributed old private actor', 'old', now);
    inbox.record('room-fixture', 'singer-retained', 'offer-received', 'A different singer sent a song', 'unrelated', now,
      { singerId: 'other-singer' });
    inbox.directAlert('room-fixture', 'command-fixture', 'Shared DJ alert', null, ['singer-retained', 'singer-deleted'], now);
    const result = applyCommand(state, { commandId: 'delete-inbox-fixture', showId: state.showId, hostEpoch: state.hostEpoch, expectedRevision: state.revision,
      actor: { role: 'host', id: 'host' }, command: { type: 'deleteSinger', singerId: 'singer-deleted' } });
    assert.ok(result.outcome.ok);
    store.deleteSinger(result.state, 'singer-deleted');
    const rows = database.prepare('SELECT singer_id,body,actor_singer_id,actor_account_hash FROM remote_singer_inbox ORDER BY body').all();
    assert.equal(rows.length, 2);
    assert.deepEqual(rows.map(row => row.body), ['A different singer sent a song', 'Shared DJ alert']);
    assert.equal(rows.every(row => row.singer_id === 'singer-retained'), true);
    assert.equal(database.prepare('SELECT COUNT(*) AS count FROM remote_dj_alert_receipts').get()?.count, 1, 'Private retry receipt stays valid.');
    assert.equal(store.load()?.singers.length, 1);
  } finally { store.close(); }
});

test('legacy unbound inbox events omit old private actor names after a roster deletion', () => {
  const database = new DatabaseSync(':memory:');
  migrateShowSchema(database);
  database.exec(`CREATE TABLE remote_singer_inbox (
    room_key TEXT NOT NULL, singer_id TEXT NOT NULL, id TEXT NOT NULL, kind TEXT NOT NULL,
    body TEXT NOT NULL, created_at INTEGER NOT NULL, PRIMARY KEY(room_key,singer_id,id))`);
  const store = new Store<ShowState>(database);
  try {
    const state = createInitialState('show-inbox-legacy', 'epoch-inbox-legacy');
    state.singers.push({ id: 'deleted-singer', name: 'Old name', archived: true }, { id: 'retained-singer', name: 'Another' });
    store.save(state);
    const write = database.prepare('INSERT INTO remote_singer_inbox VALUES (?, ?, ?, ?, ?, ?)');
    write.run('room', 'retained-singer', 'old-offer', 'offer-received', 'Old name requested a song', Date.now());
    write.run('room', 'retained-singer', 'fresh-alert', 'dj-alert', 'DJ reminder', Date.now());
    write.run('room', 'deleted-singer', 'recipient', 'system', 'Recipient message', Date.now());
    const result = applyCommand(state, { commandId: 'delete-old-fixture', showId: state.showId, hostEpoch: state.hostEpoch, expectedRevision: state.revision,
      actor: { role: 'host', id: 'host' }, command: { type: 'deleteSinger', singerId: 'deleted-singer' } });
    assert.ok(result.outcome.ok);
    store.deleteSinger(result.state, 'deleted-singer');
    assert.deepEqual(database.prepare('SELECT id FROM remote_singer_inbox').all().map(row => row.id), ['fresh-alert']);
  } finally { store.close(); }
});

test('expired private inbox and alert receipts are physically pruned on reading and on host database open', () => {
  const database = new DatabaseSync(':memory:');
  migrateShowSchema(database);
  const now = Date.now(), age = 7 * 24 * 60 * 60_000;
  const oldInbox = new RemoteSingerInbox(database, now - age - 1);
  oldInbox.directAlert('old-room', 'old-command', 'Expired private text', 'singer', ['singer'], now - age - 1);
  assert.equal(database.prepare('SELECT COUNT(*) AS count FROM remote_singer_inbox').get()?.count, 1);
  const store = new Store<ShowState>(database); // no remote room opened
  try {
    assert.equal(database.prepare('SELECT COUNT(*) AS count FROM remote_singer_inbox').get()?.count, 0);
    assert.equal(database.prepare('SELECT COUNT(*) AS count FROM remote_dj_alert_receipts').get()?.count, 0);
    const inbox = new RemoteSingerInbox(database, now);
    inbox.directAlert('room', 'command-id', 'Private text', 'singer', ['singer'], now);
    assert.equal(inbox.forSinger('room', 'singer', now + age).length, 1);
    assert.deepEqual(inbox.forSinger('room', 'singer', now + age + 1), []);
    assert.equal(database.prepare('SELECT COUNT(*) AS count FROM remote_singer_inbox').get()?.count, 0);
    assert.equal(database.prepare('SELECT COUNT(*) AS count FROM remote_dj_alert_receipts').get()?.count, 0);
  } finally { store.close(); }
});

test('removing an audience member during playback neither interrupts the turn nor restores their points on completion', () => {
  const state = createInitialState('show-listener-test', 'epoch-listener-test');
  const listener = { id: 'listener-1', name: 'Former Listener' };
  const performer = { id: 'performer-1', name: 'Current Singer' };
  state.singers.push(listener, performer);
  state.versions.push({ id: 'version-listener-test', title: 'Example', artist: 'Example Artist', rating: 'clean' });
  state.requests.push({ id: 'request-listener-test', singerId: performer.id, versionId: state.versions[0].id, status: 'playing', round: 1, order: 1 });
  const generationId = 'generation-listener-test';
  state.playback = { requestId: state.requests[0].id, generationId, status: 'playing' };
  state.usedGenerationIds.push(generationId);
  state.points = applyPointsEvent(newPointsLedger(state.showId), { type: 'start', eventId: 'start-listener-test',
    generationId, performers: [performer.id], participants: [performer.id, listener.id] }, DEFAULT_SETTINGS).ledger;
  state.points = applyPointsEvent(state.points, { type: 'applause', eventId: 'applause-listener-test',
    generationId, actor: { role: 'singer', singerId: listener.id } }, DEFAULT_SETTINGS).ledger;
  const deleted = applyCommand(state, { commandId: 'delete-listener-test', showId: state.showId, hostEpoch: state.hostEpoch,
    expectedRevision: state.revision, actor: { role: 'host', id: 'host' }, command: { type: 'deleteSinger', singerId: listener.id } });
  assert.ok(deleted.outcome.ok);
  assert.deepEqual(deleted.state.playback, state.playback);
  const database = new DatabaseSync(':memory:');
  migrateShowSchema(database);
  const store = new Store<ShowState>(database);
  try {
    store.save(deleted.state);
    assert.equal(inspectShowSnapshot(database).singers, 1);
  } finally { store.close(); }
  const finished = applyCommand(deleted.state, { commandId: 'complete-listener-test', showId: state.showId, hostEpoch: state.hostEpoch,
    expectedRevision: deleted.state.revision, actor: { role: 'engine', id: 'engine' }, command: { type: 'complete', generationId } });
  assert.ok(finished.outcome.ok);
  assert.deepEqual(finished.state.points?.accounts.map(({ singerId }) => singerId), [performer.id]);
});

test('saving a discovered KJ pick commits the recording and star together without a request', () => {
  const db = new Store<ShowState>(':memory:');
  try {
    const before = createInitialState('show', 'host-epoch');
    db.save(before);
    const after: ShowState = { ...before, revision: before.revision + 1, versions: [
      { id: 'discovered', title: 'Amateur', artist: 'Nada Surf', rating: 'unrated', source: { provider: 'youtube', videoId: 'Abcdefghijk' } },
    ] };
    assert.throws(() => db.saveDiscoveredKjPick(after, 'invalid'));
    assert.deepEqual(db.load(), before);
    assert.deepEqual(db.collections.snapshot().items, []);
    db.saveDiscoveredKjPick(after, 'discovered');
    assert.deepEqual(db.load(), after);
    assert.deepEqual(db.load()?.requests, []);
    assert.deepEqual(db.collections.snapshot().items, [{ playlistId: KJ_PICKS_ID, versionId: 'discovered' }]);
  } finally { db.close(); }
});

test('missing-song requests are validated and persist independently of show state', () => {
  const dir = mkdtempSync(join(tmpdir(), 'tpv-missing-'));
  let db: Store<{ revision: number }> | undefined;
  try {
    assert.equal(normalizeMissingRequest({ singer: '   ', title: 'Song', artist: '' }), null);
    assert.equal(normalizeMissingRequest({ singer: 'Singer', title: 'x'.repeat(201), artist: '' }), null);
    assert.equal(normalizeMissingRequest({ singer: 'Singer', title: 'Song', artist: 7 }), null);
    const input = normalizeMissingRequest({ singer: '  Alex ', title: ' A Song ', artist: ' An Artist ' });
    assert.deepEqual(input, { singer: 'Alex', title: 'A Song', artist: 'An Artist' });
    const file = join(dir, 'show.sqlite');
    db = new Store<{ revision: number }>(file);
    db.save({ revision: 1 });
    db.addMissingSongRequest({ ...input!, id: 'request-1', createdAt: '2026-01-01T00:00:00.000Z' });
    db.close(); db = undefined;
    db = new Store(file);
    assert.deepEqual(db.missingSongRequests(), [{ id: 'request-1', singer: 'Alex', title: 'A Song', artist: 'An Artist', createdAt: '2026-01-01T00:00:00.000Z' }]);
    assert.deepEqual(db.load(), { revision: 1 });
    assert.throws(() => db!.addMissingSongRequest({ ...input!, id: 'request-1', createdAt: '2026-01-01T00:00:00.000Z' }));
    assert.equal(db.missingSongRequests().length, 1);
    db.close(); db = undefined;
  } finally { db?.close(); rmSync(dir, { recursive: true, force: true }); }
});
