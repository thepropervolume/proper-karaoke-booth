import { strict as assert } from 'node:assert';
import { createHash } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createInitialState, type ShowState, type Version } from '../../src/domain';
import { DEFAULT_SETTINGS } from '../../src/domain/settings';
import { DEFAULT_SHORTCUTS } from '../../src/domain/shortcuts';
import { makeConfiguration, mergeConfiguration } from '../../src/main/booth-configuration';
import { DropboxMediaChanged, fingerprintDropboxPlayback, snapshotDropboxMedia } from '../../src/main/dropbox-media';
import { LibraryMediaMetadata } from '../../src/main/library-media-metadata';
import { Store, type StoredMedia } from '../../src/main/store';

test('legacy Dropbox media defers binding until playback, persists the hash, and removes the link only', async () => {
  const temp = await mkdtemp(join(tmpdir(), 'karabooth-dropbox-'));
  const path = join(temp, 'video.mp4'), db = join(temp, 'show.sqlite');
  const version: Version = { id: 'dropbox-video', title: 'Video', artist: 'Example', rating: 'unrated' };
  const state: ShowState = { ...createInitialState('dropbox-demo', 'epoch'), versions: [version] };
  let store: Store<ShowState> | undefined;
  try {
    await writeFile(path, 'same bytes on disk');
    const dropbox = await snapshotDropboxMedia(path);
    store = new Store(db);
    const media = { id: version.id, path, fingerprint: '', dropbox };
    store.saveImportedMedia(state, [{ ...media, importDirectory: temp }]);
    store.close(); store = undefined;
    store = await Store.openForHost(db);
    assert.deepEqual(store.media(version.id), media);
    assert.equal(store.byFingerprint(''), undefined);
    assert.equal(store.isDropboxPath(path), true); assert.equal(store.isDropboxPath(path + '.other'), false);
    const signal = new AbortController().signal;
    const metadata = new LibraryMediaMetadata(async () => { assert.fail('Legacy Dropbox media must not be probed in the background.'); });
    await metadata.load([media]);
    await metadata.verifyCatalogFiles([{ ...media, fingerprint: 'a'.repeat(64) }], signal);
    const checked = await fingerprintDropboxPlayback(path, dropbox, signal);
    assert.equal(checked.fingerprint, createHash('sha256').update('same bytes on disk').digest('hex'));
    assert.equal(store.bindDropboxFingerprint({ ...media, path: path + '.stale' }, checked.fingerprint), false);
    assert.equal(store.bindDropboxFingerprint(media, checked.fingerprint), true);
    assert.equal(store.bindDropboxFingerprint(media, '0'.repeat(64)), false);
    store.close(); store = undefined;
    store = await Store.openForHost(db);
    assert.deepEqual(store.media(version.id), { ...media, fingerprint: checked.fingerprint });
    store.removeLocalMedia({ ...state, versions: [] }, [{ id: version.id, path }]);
    assert.equal(store.media(version.id), undefined);
    assert.deepEqual(await snapshotDropboxMedia(path), dropbox);
    store.close(); store = undefined;
    store = await Store.openForHost(db);
    assert.equal(store.media(version.id), undefined);
    await writeFile(path, 'different length');
    await assert.rejects(fingerprintDropboxPlayback(path, dropbox, signal, async () => assert.fail('Changed file should be rejected before reading it.')),
      DropboxMediaChanged);
  } finally { store?.close(); await rm(temp, { recursive: true, force: true }); }
});

test('portable configuration preserves deferred Dropbox tracks and merges them by linked path', () => {
  const versions: Version[] = [
    { id: 'first', title: 'First', artist: 'Fixture', rating: 'unrated' },
    { id: 'second', title: 'Second', artist: 'Fixture', rating: 'unrated' },
  ];
  const root = join(tmpdir(), 'karabooth-dropbox-configuration');
  const media = (id: string): StoredMedia => ({ id, path: join(root, id + '.mp4'), fingerprint: '', dropbox: { size: 256, mtimeMs: 12 } });
  const config = makeConfiguration(DEFAULT_SETTINGS, DEFAULT_SHORTCUTS, versions, media);
  assert.deepEqual(config.localRecordings.map(item => item.media.dropbox), [media('first').dropbox, media('second').dropbox]);
  const initial = createInitialState('dropbox-config', 'epoch');
  const first = mergeConfiguration(initial, config, () => undefined);
  assert.equal(first.media.length, 2);
  assert.equal(mergeConfiguration(first.state, config, media).media.length, 0);
});
