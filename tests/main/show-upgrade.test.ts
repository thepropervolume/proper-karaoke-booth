import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { applyCommand, createInitialState, versionRejection, type ShowState, type Version } from '../../src/domain';
import { MANAGED_LIBRARY_PROVIDERS } from '../../src/domain/managed-library';
import type { StreamingSource } from '../../src/domain/streaming-source';
import { indexDropboxFolder } from '../../src/main/dropbox-library';
import { SINGER_ON_HOLD } from '../../src/domain/singer-availability';
import { SHOW_SCHEMA_VERSION } from '../../src/main/schema-migrations';
import { inspectShowSnapshot, restoreShowSnapshotToNewFile } from '../../src/main/show-snapshots';
import { indexManagedLibrary } from '../../src/main/managed-library-index';
import { Store } from '../../src/main/store';

test('schema 13 indexed library dates and missing files survive upgrade, backup and restore', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'tpv-managed-upgrade-'));
  t.after(() => rmSync(directory, { force: true, recursive: true }));
  const filename = join(directory, 'show.sqlite');
  const settings = { metadataFormat: 'artist-title' as const, metadataTemplates: [] };
  let state = createInitialState('show-1', 'host-1');
  for (const provider of MANAGED_LIBRARY_PROVIDERS) {
    const library = 'a'.repeat(64);
    const file = { id: 'b'.repeat(64), name: 'Artist - Title.mp4', revision: '1' };
    state = indexManagedLibrary(state, provider, library, [file, { ...file, id: 'c'.repeat(64) }], settings);
    state = indexManagedLibrary(state, provider, library, [file], settings);
  }
  const video = { id: 'id:present', name: 'Demo.mp4', path: '/Music/Demo.mp4', rev: 'abc', size: 100, contentHash: 'd'.repeat(64) };
  const scope = 'e'.repeat(64);
  state = indexDropboxFolder(state, 'id:music', scope, [video, { ...video, id: 'id:missing' }], settings);
  state = indexDropboxFolder(state, 'id:music', scope, [video], settings);
  assert.equal(state.versions.filter(v => v.removedFromLibrary).length, MANAGED_LIBRARY_PROVIDERS.length + 1);
  for (const recording of state.versions) {
    if (recording.source?.provider !== 'dropbox') assert.ok(recording.localAddedDate);
    if (recording.removedFromLibrary) assert.equal(versionRejection(recording)?.code, 'INVALID');
    else assert.equal(versionRejection(recording), null);
  }
  const original = new Store<ShowState>(filename);
  try { original.save(state); } finally { original.close(); }
  const db = new DatabaseSync(filename);
  try { db.exec('PRAGMA user_version = 13'); } finally { db.close(); }
  const restored = join(directory, 'restored.sqlite');
  const saved = join(directory, 'saved.sqlite');
  const store = await Store.openForHost(filename);
  try {
    assert.deepEqual(store.load(), state);
    await store.backup(saved);
  } finally { store.close(); }
  const backups = join(directory, 'show-upgrade-backups');
  const files = readdirSync(backups);
  assert.equal(files.length, 1);
  await restoreShowSnapshotToNewFile(join(backups, files[0]), restored);
  for (const [path, schema] of [[restored, 13], [saved, SHOW_SCHEMA_VERSION]] as const) {
    const copy = new DatabaseSync(path, { readOnly: true });
    try {
      assert.equal(copy.prepare('PRAGMA user_version').get()?.user_version, schema);
      assert.equal(inspectShowSnapshot(copy).songs, state.versions.length);
      assert.deepEqual(JSON.parse(String(copy.prepare('SELECT value FROM show_state').get()?.value)), state);
    } finally { copy.close(); }
  }
  const reopened = await Store.openForHost(filename);
  try { assert.deepEqual(reopened.load(), state); } finally { reopened.close(); }
  assert.deepEqual(readdirSync(backups), files);
  const recovered = await Store.openForHost(restored);
  try { assert.deepEqual(recovered.load(), state); } finally { recovered.close(); }
});

test('all recording providers round-trip through a current show, manual backup and restored host', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'tpv-recording-backup-'));
  t.after(() => rmSync(directory, { force: true, recursive: true }));
  const state = createInitialState('backup-show', 'backup-host');
  const indexed = { libraryId: 'a'.repeat(64), fileId: 'b'.repeat(64), contentRevision: 'c'.repeat(64) };
  // New providers must supply a fixture before the release typecheck can pass.
  const sources = {
    'google-drive': { provider: 'google-drive', ...indexed },
    ftp: { provider: 'ftp', ...indexed },
    dropbox: { provider: 'dropbox', accountScope: 'd'.repeat(64), folderId: 'id:folder', fileId: 'id:file' },
    karafun: { provider: 'karafun', catalog: 'catalog', songId: '123' },
    partytyme: { provider: 'partytyme', catalog: 'consumer', videoId: '456' },
    youtube: { provider: 'youtube', videoId: 'abcdefghijk' },
    singa: { provider: 'singa', songUrl: 'https://singa.com/en/artists/artist/title/demo/' },
  } satisfies { [P in StreamingSource['provider']]: StreamingSource & { provider: P } };
  const base = { title: 'Title', artist: 'Artist', rating: 'unrated' as const };
  // Legacy Singa links must remain readable even though new requests are retired.
  const legacy = { ...base, id: 'legacy', source: sources.singa };
  assert.equal(versionRejection(legacy)?.code, 'NOT_AVAILABLE');
  state.versions.push(legacy);
  const versions: Version[] = [
    { ...base, id: 'local', localAddedDate: '2026-12-31' },
    { ...base, id: 'kit', localFormat: 'tpvkit', localDurationSeconds: 180 },
    { ...base, id: 'direct', localFormat: 'cdg', localDurationSeconds: 180 },
    { ...base, id: 'converted', localLyricPairFormat: 'cdg-zip' },
    ...Object.values(sources).filter(source => source.provider !== 'singa')
      .map(source => ({ ...base, id: source.provider, source })),
  ];
  const result = applyCommand(state, { showId: state.showId, hostEpoch: state.hostEpoch, expectedRevision: state.revision,
    actor: { role: 'host', id: 'host' }, commandId: 'batch', command: { type: 'addVersions', versions } });
  assert.ok(result.outcome.ok);
  assert.equal(result.state.versions.length, versions.length + 1);
  const saved = join(directory, 'manual.sqlite');
  const restored = join(directory, 'restored.sqlite');
  const store = await Store.openForHost(join(directory, 'show.sqlite'));
  try {
    store.save(result.state);
    await store.backup(saved);
  } finally { store.close(); }
  await restoreShowSnapshotToNewFile(saved, restored);
  const host = await Store.openForHost(restored);
  try { assert.deepEqual(host.load(), result.state); } finally { host.close(); }
});

test('invalid dates, malformed managed IDs and streaming-only records still block upgrade without changing the show', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'tpv-invalid-upgrade-'));
  const filename = join(directory, 'show.sqlite');
  const db = olderDatabase(filename);
  const source = { provider: 'google-drive', libraryId: 'a'.repeat(64), fileId: 'b'.repeat(64), contentRevision: 'c'.repeat(64) };
  const stream = { provider: 'karafun', catalog: 'catalog', songId: '123' };
  try {
    const invalidVersions = [
      { source, localAddedDate: 'not-a-date' }, { source: { ...source, fileId: 'invalid' }, localAddedDate: '2026-12-31' },
      { source: stream, localAddedDate: '2026-12-31' }, { source: stream, removedFromLibrary: true },
      { source: { provider: 'dropbox', folderId: 'id:folder', fileId: 'id:file', accountScope: 'invalid' }, removedFromLibrary: true },
      { source, removedFromLibrary: false },
    ];
    const invalidStates = invalidVersions.map(extra => JSON.stringify({
      ...createInitialState('show-1', 'host-1'),
      versions: [{ id: '1', artist: 'Artist', title: 'Title', rating: 'clean', ...extra }],
    }));
    for (const value of invalidStates) {
      db.prepare('UPDATE show_state SET value = ?').run(value);
      await assert.rejects(Store.openForHost(filename), /could not verify the saved show data/);
      assert.equal(db.prepare('PRAGMA user_version').get()?.user_version, 6);
      assert.equal(db.prepare('SELECT value FROM show_state').get()?.value, value);
    }
    // Malformed JSON fails the schema preflight before the snapshot is attempted.
    db.prepare('UPDATE show_state SET value = ?').run('{');
    await assert.rejects(Store.openForHost(filename), /Show database state is invalid/);
    assert.equal(db.prepare('PRAGMA user_version').get()?.user_version, 6);
    assert.equal(db.prepare('SELECT value FROM show_state').get()?.value, '{');
  } finally { db.close(); rmSync(directory, { force: true, recursive: true }); }
});

function olderDatabase(filename: string): DatabaseSync {
  const store = new Store<ShowState>(filename);
  store.save(createInitialState('show-1', 'host-1'));
  store.close();
  const db = new DatabaseSync(filename);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA wal_autocheckpoint = 0; DROP TABLE song_queue_history; PRAGMA user_version = 6;');
  // Keep this connection open so the update is still in the WAL when the new host opens.
  const latest = { ...createInitialState('show-1', 'host-1'), revision: 42 };
  db.prepare('UPDATE show_state SET value = ?').run(JSON.stringify(latest));
  return db;
}

test('host upgrade preserves committed WAL data in a checked snapshot of the old schema', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'tpv-show-upgrade-'));
  const filename = join(directory, 'show.sqlite');
  const older = olderDatabase(filename);
  let store: Store<ShowState> | undefined;
  try {
    store = await Store.openForHost(filename);
    assert.equal(store.load()?.revision, 42);
    assert.equal(Object.values(older.prepare('PRAGMA user_version').get()!)[0], SHOW_SCHEMA_VERSION);
    const backups = join(directory, 'show-upgrade-backups');
    const names = readdirSync(backups);
    assert.equal(names.length, 1);
    assert.ok(names[0].startsWith(`show-v6-before-v${SHOW_SCHEMA_VERSION}-`));
    const snapshot = new DatabaseSync(join(backups, names[0]), { readOnly: true });
    try {
      assert.equal(inspectShowSnapshot(snapshot).revision, 42);
      assert.equal(Object.values(snapshot.prepare('PRAGMA user_version').get()!)[0], 6);
    } finally { snapshot.close(); }
    store.close(); store = await Store.openForHost(filename);
    assert.deepEqual(readdirSync(backups), names);
  } finally { store?.close(); older.close(); rmSync(directory, { force: true, recursive: true }); }
});

test('backup failure leaves the old database and its show revision untouched', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'tpv-show-upgrade-fail-'));
  const filename = join(directory, 'show.sqlite');
  const older = olderDatabase(filename);
  try {
    writeFileSync(join(directory, 'show-upgrade-backups'), 'already in use');
    await assert.rejects(Store.openForHost(filename), /backup could not be saved and verified/);
    assert.equal(Object.values(older.prepare('PRAGMA user_version').get()!)[0], 6);
    assert.match(String(older.prepare('SELECT value FROM show_state').get()?.value), /"revision":42/);
  } finally { older.close(); rmSync(directory, { force: true, recursive: true }); }
});

test('host opening a fresh database avoids creating an upgrade backup', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'tpv-show-fresh-'));
  try {
    const store = await Store.openForHost(join(directory, 'show.sqlite'));
    try {
      assert.equal(store.load(), undefined);
      assert.ok(!readdirSync(directory).includes('show-upgrade-backups'));
    } finally { store.close(); }
  } finally { rmSync(directory, { force: true, recursive: true }); }
});

test('an unversioned legacy show can be backed up before the baseline migration', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'tpv-show-legacy-'));
  const filename = join(directory, 'show.sqlite');
  try {
    const old = new DatabaseSync(filename);
    try {
      old.exec('CREATE TABLE show_state (id INTEGER PRIMARY KEY, value TEXT NOT NULL)');
      old.prepare('INSERT INTO show_state VALUES (1, ?)').run(JSON.stringify(createInitialState('legacy-show', 'legacy-host')));
    } finally { old.close(); }
    const store = await Store.openForHost(filename);
    try { assert.equal(store.load()?.showId, 'legacy-show'); }
    finally { store.close(); }
    const directoryPath = join(directory, 'show-upgrade-backups');
    const [name] = readdirSync(directoryPath);
    assert.ok(name.startsWith(`show-v0-before-v${SHOW_SCHEMA_VERSION}-`));
    const snapshot = new DatabaseSync(join(directoryPath, name), { readOnly: true });
    try {
      assert.equal(inspectShowSnapshot(snapshot).revision, 0);
      assert.equal(Object.values(snapshot.prepare('PRAGMA user_version').get()!)[0], 0);
    } finally { snapshot.close(); }
  } finally { rmSync(directory, { force: true, recursive: true }); }
});

test('schema 7 upgrades with a checked rollback copy and the current show preserves a held singer on disk', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'tpv-show-hold-upgrade-'));
  const filename = join(directory, 'show.sqlite');
  const original = createInitialState('show', 'host');
  original.singers = [{ id: 'singer', name: 'Singer', unavailableUntilMs: 120000 }];
  let store: Store<ShowState> | undefined;
  try {
    store = new Store<ShowState>(filename);
    store.save(original);
    store.close(); store = undefined;
    const earlier = new DatabaseSync(filename);
    try { earlier.exec('PRAGMA user_version = 7;'); } finally { earlier.close(); }
    store = await Store.openForHost(filename);
    assert.deepEqual(store.load(), original);
    const [name] = readdirSync(join(directory, 'show-upgrade-backups'));
    assert.ok(name.startsWith(`show-v7-before-v${SHOW_SCHEMA_VERSION}-`));
    const previous = new DatabaseSync(join(directory, 'show-upgrade-backups', name), { readOnly: true });
    try {
      assert.equal(previous.prepare('PRAGMA user_version').get()?.user_version, 7);
      assert.equal(inspectShowSnapshot(previous).singers, 1);
      assert.deepEqual(JSON.parse(String(previous.prepare('SELECT value FROM show_state WHERE id=1').get()?.value)), original);
    } finally { previous.close(); }
    store.save({ ...original, singers: [{ ...original.singers[0], unavailableUntilMs: SINGER_ON_HOLD }] });
    store.close(); store = undefined;
    store = await Store.openForHost(filename);
    assert.equal(store.load()?.singers[0].unavailableUntilMs, SINGER_ON_HOLD);
  } finally { store?.close(); rmSync(directory, { force: true, recursive: true }); }
});

test('v13 upgrade preserves converted CD+G media, backs it up once and reopens direct links', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'tpv-show-cdg-upgrade-'));
  const filename = join(directory, 'show.sqlite');
  const show = createInitialState('cdg-show', 'cdg-host');
  const old = { id: 'converted', path: join(directory, 'old.mp4'), fingerprint: 'a'.repeat(64) };
  show.versions.push({ id: old.id, title: 'Original', artist: 'Artist', rating: 'clean', localLyricPairFormat: 'cdg-zip' });
  let store = new Store<ShowState>(filename);
  try {
    store.save(show, [old]);
    store.close();
    const legacy = new DatabaseSync(filename);
    try { legacy.exec('DROP INDEX IF EXISTS media_fingerprint; PRAGMA user_version = 13;'); }
    finally { legacy.close(); }
    store = await Store.openForHost(filename);
    assert.deepEqual(store.load(), show);
    assert.equal(store.byFingerprint(old.fingerprint)?.path, old.path);
    const backups = join(directory, 'show-upgrade-backups');
    const files = readdirSync(backups);
    assert.equal(files.length, 1);
    assert.match(files[0], /^show-v13-before-v/);
    const direct = { id: 'direct', path: join(directory, 'new.zip'), fingerprint: 'b'.repeat(64) };
    show.versions.push({ id: direct.id, title: 'New', artist: 'Artist', rating: 'unrated', localFormat: 'cdg', localDurationSeconds: 90 });
    store.saveImportedMedia(show, [direct]);
    store.close();
    store = await Store.openForHost(filename);
    assert.deepEqual(store.load(), show);
    assert.equal(store.byFingerprint(direct.fingerprint)?.path, direct.path);
    assert.deepEqual(readdirSync(backups), files);
    const snapshot = new DatabaseSync(join(backups, files[0]), { readOnly: true });
    try {
      assert.equal(snapshot.prepare('PRAGMA user_version').get()?.user_version, 13);
      assert.equal(snapshot.prepare('SELECT count(*) AS n FROM media').get()?.n, 1);
    } finally { snapshot.close(); }
  } finally { store.close(); rmSync(directory, { force: true, recursive: true }); }
});
