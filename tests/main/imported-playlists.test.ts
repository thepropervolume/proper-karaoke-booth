import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { applyCommand, createInitialState, visibleVersions, type ShowState } from '../../src/domain';
import { playlistTracks } from '../../src/domain/playlist-tracks';
import { DEFAULT_SOURCE_VISIBILITY } from '../../src/domain/settings';
import { compileSongBlacklist } from '../../src/domain/song-blacklist';
import { IMPORTED_OTHER_ID, KJ_PICKS_ID, type ImportedPlaylistsSnapshot } from '../../src/domain/collections';
import { Store } from '../../src/main/store';
import { ImportJob } from '../../src/main/import-job';
import { inspectShowSchema, SHOW_SCHEMA_VERSION } from '../../src/main/schema-migrations';
import { inspectShowSnapshot, restoreShowSnapshotToNewFile } from '../../src/main/show-snapshots';

async function fixture(run: (root: string, filename: string) => Promise<void>) {
  const root = await mkdtemp(join(tmpdir(), 'karabooth-imported-playlists-'));
  try { await run(root, join(root, 'show.sqlite')); }
  finally { await rm(root, { recursive: true, force: true }); }
}

function itemGroups(snapshot: ImportedPlaylistsSnapshot): Record<string, string> {
  const groups = new Map(snapshot.playlists.map(group => [group.id, group.name]));
  return Object.fromEntries(snapshot.items.map(item => [item.versionId, groups.get(item.playlistId)!]));
}

test('picker imports use the selected root across descendants, one-off files use Other, and moves persist', async () => fixture(async (root, filename) => {
  const folder = join(root, 'Originals');
  const nested = join(folder, 'Performer');
  const loose = join(nested, 'Loose.mp4'), first = join(nested, 'First.mp4'), second = join(folder, 'Second.mp4');
  await mkdir(nested, { recursive: true });
  await writeFile(first, 'first fixture');
  await writeFile(second, 'second fixture');
  let state = createInitialState('imported-show', 'first-epoch');
  let store = new Store<ShowState>(filename);
  try {
    const importer = new ImportJob((path, fingerprint, directory) => {
      const duplicate = store.byFingerprint(fingerprint);
      if (duplicate) return { outcome: 'duplicate' };
      const original = basename(path);
      const id = state.versions.some(version => version.id === original) ? original + '-reimport' : original;
      state.versions.push({ id, title: id, artist: 'QA', rating: 'unrated' });
      store.saveImportedMedia(state, [{ id, path, fingerprint, importDirectory: directory }]);
      return { outcome: 'imported' };
    }, undefined, async path => createHash('sha256').update(await readFile(path)).digest('hex'));
    importer.start('folder', [folder]);
    assert.equal((await importer.wait())?.imported, 2);
    await writeFile(loose, 'one-off fixture');
    importer.start('files', [loose]);
    assert.equal((await importer.wait())?.imported, 1);
    let snapshot = store.collections.snapshot();
    assert.deepEqual(itemGroups(snapshot.imported), { 'First.mp4': 'Originals', 'Second.mp4': 'Originals', 'Loose.mp4': 'Other' });
    const folderGroup = snapshot.imported.playlists.find(group => group.name === 'Originals')!;
    const custom = 'imported-custom-' + randomUUID();
    store.collections.mutate({ type: 'rename-imported', playlistId: folderGroup.id, name: 'Studio Originals' }, [], state.versions);
    store.collections.mutate({ type: 'create-imported', id: custom, name: 'Practice' }, [], state.versions);
    await writeFile(join(nested, 'Later.mp4'), 'late fixture');
    importer.start('folder', [folder]);
    assert.equal((await importer.wait())?.duplicates, 3);
    assert.equal(itemGroups(store.collections.snapshot().imported)['Later.mp4'], 'Studio Originals');
    assert.throws(() => store.collections.mutate({ type: 'move-imported', playlistId: KJ_PICKS_ID, versionId: 'First.mp4' }, [], state.versions), /not found/);
    store.collections.mutate({ type: 'add', playlistId: KJ_PICKS_ID, versionId: 'First.mp4' }, [], state.versions);
    store.collections.mutate({ type: 'move-imported', playlistId: custom, versionId: 'First.mp4' }, [], state.versions);
    store.collections.mutate({ type: 'move-imported', playlistId: custom, versionId: 'First.mp4' }, [], state.versions);
    store.close();
    store = await Store.openForHost(filename);
    snapshot = store.collections.snapshot();
    assert.equal(snapshot.imported.items.filter(item => item.versionId === 'First.mp4').length, 1);
    assert.deepEqual(itemGroups(snapshot.imported), { 'First.mp4': 'Practice', 'Second.mp4': 'Studio Originals', 'Loose.mp4': 'Other', 'Later.mp4': 'Studio Originals' });
    assert.deepEqual(snapshot.items, [{ playlistId: KJ_PICKS_ID, versionId: 'First.mp4' }]);
    assert.equal(await readFile(first, 'utf8'), 'first fixture');
    assert.equal(store.media('First.mp4')?.path, first);
    const removed = applyCommand(state, {
      commandId: 'remove-imported-1', showId: state.showId, hostEpoch: state.hostEpoch, expectedRevision: state.revision,
      actor: { role: 'host', id: 'host' }, command: { type: 'removeLocalVersions', ids: ['First.mp4'] },
    });
    assert.equal(removed.outcome.ok, true);
    state = removed.state;
    store.removeLocalMedia(state, [{ id: 'First.mp4', path: first }]);
    assert.equal(itemGroups(store.collections.snapshot().imported)['First.mp4'], undefined);
    assert.equal(store.collections.snapshot().items[0].versionId, 'First.mp4');
    importer.start('files', [first]);
    assert.equal((await importer.wait())?.imported, 1);
    snapshot = store.collections.snapshot();
    assert.equal(itemGroups(snapshot.imported)['First.mp4-reimport'], 'Other');
    assert.equal(snapshot.imported.items.filter(item => item.versionId === 'First.mp4' || item.versionId === 'First.mp4-reimport').length, 1);
    const saved = join(root, 'saved-session.sqlite'), restored = join(root, 'restored-session.sqlite');
    await store.backup(saved);
    await restoreShowSnapshotToNewFile(saved, restored);
    const restoredStore = await Store.openForHost(restored);
    try {
      const restoredSnapshot = restoredStore.collections.snapshot();
      assert.deepEqual(restoredSnapshot.imported, snapshot.imported);
      const restoredShow = restoredStore.load()!;
      const availableVersions = visibleVersions(restoredShow);
      assert.ok(availableVersions.some(version => version.id === 'First.mp4-reimport'));
      assert.deepEqual(playlistTracks(restoredSnapshot.items, restoredSnapshot.history, {
        show: restoredShow, availableVersions, missingMedia: new Set(), sourceVisibility: DEFAULT_SOURCE_VISIBILITY,
        blacklist: compileSongBlacklist({ artistBlacklist: [], songBlacklist: [] }),
      }), [{ id: 'First.mp4', status: 'removed', title: 'First.mp4', artist: 'QA' }]);
      restoredStore.collections.mutate({ type: 'remove', playlistId: KJ_PICKS_ID, versionId: 'First.mp4' }, [], availableVersions);
      assert.deepEqual(restoredStore.collections.snapshot().items, []);
      assert.deepEqual(store.collections.snapshot().items, restoredSnapshot.items);
    } finally { restoredStore.close(); }
  } finally { store.close(); }
}));

test('schema 9 upgrades existing local paths without moving files or changing KJ Picks', async () => fixture(async (root, filename) => {
  const state = createInitialState('legacy-show', 'old-epoch');
  state.versions = ['old-video', 'old-lyrics', 'loose', 'remote', 'removed'].map(id => ({
    id, title: id, artist: 'QA', rating: 'unrated', ...(id === 'remote' ? { source: { provider: 'youtube', videoId: 'abcdefghijk' } as const } : {}),
    ...(id === 'removed' ? { removedFromLibrary: true as const } : {}),
  }));
  let store = new Store<ShowState>(filename);
  const originals = join(root, 'Legacy originals');
  await mkdir(originals);
  await writeFile(join(originals, 'video.mp4'), 'original fixture');
  store.save(state, [
    { id: 'old-video', path: join(originals, 'video.mp4'), fingerprint: 'a' },
    { id: 'old-lyrics', path: join(root, 'cdg-library', 'track-mp4', 'track.mp4'), sourcePath: join(originals, 'lyrics.zip'), fingerprint: 'b' },
    { id: 'loose', path: join(root, 'Elsewhere', 'loose.mp4'), fingerprint: 'c' },
    { id: 'remote', path: join(originals, 'remote.mp4'), fingerprint: 'd' },
    { id: 'removed', path: join(originals, 'removed.mp4'), fingerprint: 'e' },
  ]);
  store.collections.mutate({ type: 'add', playlistId: KJ_PICKS_ID, versionId: 'old-video' }, [], state.versions);
  store.close();
  const original = new DatabaseSync(filename);
  original.exec('DROP TABLE imported_playlist_items; DROP TABLE imported_playlists; PRAGMA user_version = 9');
  assert.equal(inspectShowSchema(original), 9);
  original.close();
  store = await Store.openForHost(filename);
  try {
    const backups = join(root, 'show-upgrade-backups'), [backup] = await readdir(backups);
    assert.match(backup, new RegExp(`^show-v9-before-v${SHOW_SCHEMA_VERSION}-`));
    const previous = new DatabaseSync(join(backups, backup), { readOnly: true });
    try {
      assert.equal(inspectShowSchema(previous), 9);
      assert.equal(inspectShowSnapshot(previous).songs, 5);
    } finally { previous.close(); }
    const snapshot = store.collections.snapshot();
    assert.deepEqual(itemGroups(snapshot.imported), { 'old-video': 'Legacy originals', 'old-lyrics': 'Legacy originals', loose: 'Other' });
    assert.equal(snapshot.imported.items.find(item => item.versionId === 'loose')?.playlistId, IMPORTED_OTHER_ID);
    assert.deepEqual(snapshot.items, [{ playlistId: KJ_PICKS_ID, versionId: 'old-video' }]);
    assert.equal(store.mediaSourcePath('old-lyrics'), join(originals, 'lyrics.zip'));
    assert.equal(await readFile(join(originals, 'video.mp4'), 'utf8'), 'original fixture');
    const inspected = new DatabaseSync(filename, { readOnly: true });
    try { assert.equal(inspectShowSchema(inspected), SHOW_SCHEMA_VERSION); }
    finally { inspected.close(); }
  } finally { store.close(); }
}));

test('case-distinct POSIX directory names get distinct Imported playlists', () => {
  const store = new Store<ShowState>(':memory:');
  const state = createInitialState('case-show', 'case-epoch');
  try {
    for (const name of ['Originals', 'originals']) {
      const directory = '/music/' + name;
      state.versions.push({ id: name, title: name, artist: 'QA', rating: 'unrated' });
      store.saveImportedMedia(state, [{ id: name, path: directory + '/song.mp4', fingerprint: name, importDirectory: directory }]);
    }
    assert.deepEqual(itemGroups(store.collections.snapshot().imported), { Originals: 'Originals', originals: 'originals' });
  } finally { store.close(); }
});
