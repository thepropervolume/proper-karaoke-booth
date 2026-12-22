import { strict as assert } from 'node:assert';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { createInitialState } from '../../src/domain';
import { DEFAULT_SETTINGS } from '../../src/domain/settings';
import { ShowBackup } from '../../src/main/show-backup';
import { SnapshotCleanupError } from '../../src/main/show-snapshots';
import { RemoteSingerInbox } from '../../src/main/remote-singer-inbox';
import { migrateShowSchema } from '../../src/main/schema-migrations';
import { Store } from '../../src/main/store';

test('backs up the live Store and never replaces an existing destination', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'tpv-store-backup-'));
  const store = new Store<ReturnType<typeof createInitialState>>(join(dir, 'live.sqlite'));
  try {
    const state = createInitialState('show-00001', 'epoch-0001'); state.revision = 7; store.save(state);
    const path = join(dir, 'snapshot.sqlite');
    const controller = new ShowBackup(async () => path, value => store.backup(value));
    assert.equal((await controller.start()).status, 'saved');
    const backup = new Store<typeof state>(path); try { assert.equal(backup.load()?.revision, 7); } finally { backup.close(); }
    const occupied = join(dir, 'occupied.sqlite'); writeFileSync(occupied, 'keep');
    assert.equal((await new ShowBackup(async () => occupied, value => store.backup(value)).start()).status, 'failed');
    assert.equal(readFileSync(occupied, 'utf8'), 'keep');
  } finally { store.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('portable sessions omit private moderation records and internal rollback preserves them', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'tpv-moderation-backup-'));
  const store = new Store<ReturnType<typeof createInitialState>>(join(dir, 'live.sqlite'));
  try {
    const initial = createInitialState('show-00001', 'epoch-0001');
    store.save(initial);
    const room = store.openRemoteQueue(() => DEFAULT_SETTINGS, () => {});
    const invite = room.createInvitation(60_000);
    const joinRoom = (name: string) =>
      room.join(invite, randomUUID(), randomBytes(32).toString('base64url'), name, store.load()!.revision);
    const reporter = joinRoom('Example singer'), subject = joinRoom('Example partner');
    const result = room.roomModeration(reporter.session, { commandId: randomUUID(), showId: initial.showId,
      hostEpoch: initial.hostEpoch, action: 'report', target: { kind: 'singer', id: subject.singerId }, reason: 'spam' });
    const reportId = result.receipt?.id;
    assert.ok(reportId);

    const portable = join(dir, 'portable.pbj');
    await store.backup(portable);
    const copy = new DatabaseSync(portable, { readOnly: true });
    try {
      assert.equal(copy.prepare("SELECT name FROM sqlite_schema WHERE name GLOB 'remote_moderation_*'").all().length, 0);
      assert.equal(readFileSync(portable).includes(reportId), false);
      assert.ok(copy.prepare('SELECT value FROM show_state WHERE id = 1').get());
    } finally { copy.close(); }
    assert.equal(room.listModerationReports()[0].id, reportId);

    const rollback = join(dir, 'internal-rollback.sqlite');
    await store.backupBeforeRestore(rollback);
    const preserved = new DatabaseSync(rollback, { readOnly: true });
    try {
      assert.equal(preserved.prepare('SELECT id FROM remote_moderation_reports').get()?.id, reportId);
    } finally { preserved.close(); }
  } finally { store.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('portable sessions remove inbox and DJ receipts even when moderation tables never existed', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'tpv-inbox-backup-'));
  const db = new DatabaseSync(join(dir, 'live.sqlite'));
  migrateShowSchema(db);
  const store = new Store<ReturnType<typeof createInitialState>>(db);
  try {
    store.save(createInitialState('show-00001', 'epoch-0001'));
    const now = Date.now(), inbox = new RemoteSingerInbox(db, now);
    const marker = 'Synthetic confidential DJ message', actorName = 'Synthetic private actor';
    const actorHash = 'z'.repeat(64);
    inbox.directAlert('room-fixture', 'private-command-fixture', marker, 'recipient-fixture', ['recipient-fixture'], now);
    inbox.record('room-fixture', 'recipient-fixture', 'offer-received', actorName + ' sent a song', 'private-event', now,
      { singerId: 'actor-fixture', name: actorName, accountHash: actorHash, message: 'sent a song' });
    assert.equal(db.prepare("SELECT name FROM sqlite_schema WHERE name GLOB 'remote_moderation_*'").all().length, 0);
    const portable = join(dir, 'portable.pbj');
    await store.backup(portable);
    const copy = new DatabaseSync(portable, { readOnly: true });
    try {
      assert.equal(copy.prepare("SELECT name FROM sqlite_schema WHERE name IN ('remote_singer_inbox','remote_dj_alert_receipts')").all().length, 0);
      const bytes = readFileSync(portable);
      for (const privateValue of [marker, actorName, actorHash, 'private-command-fixture']) assert.equal(bytes.includes(privateValue), false);
      assert.equal(copy.prepare('PRAGMA freelist_count').get()?.freelist_count, 0, 'Portable copy compacts old data pages.');
      assert.ok(copy.prepare('SELECT value FROM show_state WHERE id=1').get());
    } finally { copy.close(); }
    assert.equal(inbox.forSinger('room-fixture', 'recipient-fixture', now).length, 2);
    const rollback = join(dir, 'private-rollback.sqlite');
    await store.backupBeforeRestore(rollback);
    const privateCopy = new DatabaseSync(rollback, { readOnly: true });
    try {
      assert.equal(privateCopy.prepare('SELECT COUNT(*) AS count FROM remote_singer_inbox').get()?.count, 2);
      assert.equal(privateCopy.prepare('SELECT COUNT(*) AS count FROM remote_dj_alert_receipts').get()?.count, 1);
      assert.equal(readFileSync(rollback).includes(marker), true);
    } finally { privateCopy.close(); }
  } finally { store.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('shutdown gates a pending picker and waits for a running snapshot', async () => {
  let select!: (path: string) => void, snapshotCalls = 0;
  const picker = new ShowBackup(() => new Promise(resolve => { select = resolve; }), async () => { snapshotCalls++; });
  const result = picker.start(); await Promise.resolve(); assert.equal(picker.needsShutdownWait(), true);
  const stopped = picker.shutdown(); select('path'); assert.equal((await result).status, 'cancelled');
  assert.equal(await stopped, true); assert.equal(snapshotCalls, 0); assert.equal((await picker.start()).status, 'failed');
  let finish!: () => void;
  const backup = new ShowBackup(async () => 'path', () => new Promise(resolve => { finish = resolve; }));
  const active = backup.start(); await new Promise(resolve => setImmediate(resolve));
  let closed = false; const shutdown = backup.shutdown().then(value => { closed = true; return value; });
  await Promise.resolve(); assert.equal(closed, false); finish(); assert.equal((await active).status, 'saved'); assert.equal(await shutdown, true);
});

test('cleanup failures preserve publication state and remain retryable through shutdown', async () => {
  let attempts = 0;
  const controller = new ShowBackup(async () => 'path', async () => { throw new SnapshotCleanupError(true, async () => { if (++attempts < 2) throw Error('locked'); }); });
  assert.deepEqual(await controller.start(), { status: 'cleanup-needed', published: true });
  assert.deepEqual(await controller.retryCleanup(), { status: 'cleanup-needed', published: true });
  assert.equal(controller.needsShutdownWait(), true);
  assert.equal(await controller.shutdown(), true); assert.equal(attempts, 2);
});

test('failed cleanup keeps shutdown unclean', async () => {
  const controller = new ShowBackup(async () => 'path', async () => { throw new SnapshotCleanupError(false, async () => { throw Error('locked'); }); });
  assert.deepEqual(await controller.start(), { status: 'cleanup-needed', published: false });
  assert.equal(await controller.shutdown(), false);
});

test('host filename lookup never returns Unix or Windows directory paths', () => {
  const store = new Store<ReturnType<typeof createInitialState>>(':memory:');
  try {
    store.save(createInitialState('show-00001', 'epoch-0001'), [
      { id: 'win', path: 'C:\\Users\\Host\\Song.mp4', fingerprint: 'a' },
      { id: 'unix', path: '/private/music/Other.mp4', fingerprint: 'b' }]);
    assert.deepEqual(store.mediaFilenames(), { win: 'Song.mp4', unix: 'Other.mp4' });
  } finally { store.close(); }
});
