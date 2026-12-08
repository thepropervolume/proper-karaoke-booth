import { strict as assert } from 'node:assert';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createInitialState, type ShowState, type Version } from '../../src/domain';
import { DEFAULT_SETTINGS } from '../../src/domain/settings';
import { DEFAULT_SHORTCUTS } from '../../src/domain/shortcuts';
import { makeConfiguration, mergeConfiguration } from '../../src/main/booth-configuration';
import { containsDropboxFolder, dropboxDirectories, DropboxMediaChanged, fingerprintDropboxPlayback, snapshotDropboxMedia } from '../../src/main/dropbox-media';
import { ImportJob } from '../../src/main/import-job';
import { LibraryMediaMetadata } from '../../src/main/library-media-metadata';
import { Store, type StoredMedia } from '../../src/main/store';

test('Dropbox roots come from supported desktop locations and reject a neighboring path', async () => {
  const temp = await mkdtemp(join(tmpdir(), 'karabooth-dropbox-'));
  try {
    const personal = join(temp, 'Dropbox'), business = join(temp, 'Work Dropbox');
    await Promise.all([mkdir(personal), mkdir(business)]);
    const info = join(temp, 'info.json'), bad = join(temp, 'invalid.json');
    await writeFile(info, JSON.stringify({ personal: { path: personal }, business: { path: business }, third: { path: temp } }));
    await writeFile(bad, '{');
    const roots = await dropboxDirectories([bad, info, info]);
    assert.deepEqual(roots, await Promise.all([realpath(personal), realpath(business)]));
    assert.equal(containsDropboxFolder(roots, roots[0]), true);
    assert.equal(containsDropboxFolder(roots, join(roots[1], 'Karaoke')), true);
    assert.equal(containsDropboxFolder(roots, roots[0] + '-neighbor'), false);
  } finally { await rm(temp, { recursive: true, force: true }); }
});

test('Dropbox folder indexing skips hashes, lyric conversion and background probes', async () => {
  const temp = await mkdtemp(join(tmpdir(), 'karabooth-dropbox-'));
  try {
    const nested = join(temp, 'Karaoke'); await mkdir(nested);
    const path = join(nested, 'Test Artist - Test Song.MP4');
    await Promise.all([writeFile(path, 'video bytes'), writeFile(join(nested, 'Pair.lrc'), 'lyrics')]);
    const links = new Map<string, StoredMedia>();
    const eager = async () => { assert.fail('Indexing must not read video bytes.'); };
    const job = new ImportJob(eager, undefined, eager, { selectedExtensions: ['lrc'], convert: eager },
      async (source, folder) => {
        assert.equal(folder, await realpath(temp));
        if (links.has(source)) return { outcome: 'duplicate' };
        links.set(source, { id: 'dropbox', path: source, fingerprint: '', dropbox: await snapshotDropboxMedia(source) });
        return { outcome: 'imported' };
      });
    job.start('dropbox', [temp]);
    const status = await job.wait();
    assert.equal(status?.imported, 1); assert.equal(status?.failed, 0);
    assert.equal(status?.dropbox, true); assert.equal(status?.skippedUnsupported, 1);
    let probes = 0;
    const metadata = new LibraryMediaMetadata(async () => { probes++; return {}; });
    const stored = links.get(path)!;
    assert.equal(stored.dropbox?.size, 11);
    await metadata.load([stored]);
    await metadata.load([{ ...stored, fingerprint: 'a'.repeat(64) }]);
    await metadata.verifyCatalogFiles([{ ...stored, fingerprint: 'a'.repeat(64) }], new AbortController().signal);
    assert.equal(probes, 0);
    job.start('dropbox', [temp]);
    assert.equal((await job.wait())?.duplicates, 1);
  } finally { await rm(temp, { recursive: true, force: true }); }
});

test('Dropbox media defers binding until playback, persists the hash, and removes the link only', async () => {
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
    store.saveImportedMedia(state, [media], temp);
    store.close(); store = undefined;
    store = await Store.openForHost(db);
    assert.deepEqual(store.media(version.id), media);
    assert.equal(store.byFingerprint(''), undefined);
    const signal = new AbortController().signal;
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

test('re-indexing an imported recording preserves its verified hash', () => {
  const store = new Store<ShowState>(':memory:');
  try {
    const state = createInitialState('reindex-dropbox', 'epoch');
    const prior = { id: 'old-recording', path: join(tmpdir(), 'old-recording.mp4'), fingerprint: '2'.repeat(64) };
    const dropbox = { size: 400, mtimeMs: 150 };
    store.save(state, [prior]);
    store.markDropboxMedia({ ...prior, path: prior.path + '.stale' }, dropbox);
    assert.deepEqual(store.media(prior.id), prior);
    store.markDropboxMedia(prior, dropbox);
    assert.deepEqual(store.media(prior.id), { ...prior, dropbox });
    store.markDropboxMedia(prior, { size: 999, mtimeMs: 300 });
    assert.deepEqual(store.media(prior.id), { ...prior, dropbox });
  } finally { store.close(); }
});
