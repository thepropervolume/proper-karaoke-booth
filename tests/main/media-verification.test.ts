import { strict as assert } from 'node:assert';
import { mkdtempSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { fingerprintMedia, fingerprintPlaybackMedia, mediaIdentityMatches, verifyAndRelinkMedia } from '../../src/main/media-verification';
import { inspectMediaLocation } from '../../src/main/media-review';
import { Store } from '../../src/main/store';
import { mediaErrorDetail, mediaVerificationDetail } from '../../src/main/media-error-message';

test('fingerprints source bytes and detects missing, replaced or edited files', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'tpv-media-verify-'));
  try {
    const path = join(directory, 'song.mp4'), replacement = join(directory, 'replacement.mp4');
    writeFileSync(path, 'original content');
    const checked = await fingerprintMedia(path);
    assert.equal(checked.fingerprint, createHash('sha256').update('original content').digest('hex'));
    assert.equal(await mediaIdentityMatches(path, checked.identity), true);
    writeFileSync(replacement, 'different bytes!'); renameSync(replacement, path);
    assert.equal(await mediaIdentityMatches(path, checked.identity), false);
    assert.notEqual((await fingerprintMedia(path)).fingerprint, checked.fingerprint);
    rmSync(path); assert.equal(await mediaIdentityMatches(path, checked.identity), false);
    await assert.rejects(fingerprintMedia(path));
    const abort = new AbortController(); abort.abort(); await assert.rejects(fingerprintMedia(path, abort.signal), /cancelled/);
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test('playback warnings map only bounded codes and never echo arbitrary renderer text', () => {
  assert.match(mediaErrorDetail('MEDIA_ERR_NETWORK'), /relink/i);
  assert.match(mediaErrorDetail('MEDIA_ERR_DECODE'), /codec/i);
  assert.match(mediaErrorDetail('MEDIA_ERR_SRC_NOT_SUPPORTED'), /codec/i);
  assert.match(mediaErrorDetail('PLAY_BLOCKED'), /blocked/i);
  assert.doesNotMatch(mediaErrorDetail('C:\\private\\song.mp4'), /private|song\.mp4/i);
  const denied = { code: 'EACCES', message: 'C:\\private\\song.mp4' };
  assert.match(mediaVerificationDetail(denied, false), /permissions.+press Play/);
  assert.doesNotMatch(mediaVerificationDetail(denied, false), /private|song\.mp4/i);
  assert.match(mediaVerificationDetail({ code: 'ENOENT' }, true), /Restore access and press Play.+return the request/);
  assert.match(mediaVerificationDetail({ code: 'EIO' }, false), /drive connection/);
  assert.doesNotMatch(mediaVerificationDetail(new Error('temporary read problem'), false), /Relink File/);
  assert.match(mediaErrorDetail('MEDIA_ERR_SRC_NOT_SUPPORTED'), /return the request to the queue.+supported codec/);
});

test('playback retries a settling sync file but still verifies its original bytes', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'tpv-media-retry-'));
  try {
    const original = join(directory, 'song.mp4');
    writeFileSync(original, 'original recording');
    const signal = new AbortController().signal;
    let attempts = 0;
    const checked = await fingerprintPlaybackMedia(original, signal, async (path, activeSignal) => {
      if (++attempts === 1) throw Object.assign(new Error('Cloud file changed during its first open'), { code: 'ERR_MEDIA_CHANGED_DURING_READ' });
      return fingerprintMedia(path, activeSignal);
    });
    assert.equal(attempts, 2);
    assert.equal(checked.fingerprint, createHash('sha256').update('original recording').digest('hex'));
    rmSync(original);
    attempts = 0;
    await assert.rejects(fingerprintPlaybackMedia(original, signal, (path, activeSignal) => {
      attempts++; return fingerprintMedia(path, activeSignal);
    }), { code: 'ENOENT' });
    assert.equal(attempts, 1);
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test('local file inspection distinguishes known absence from temporary denial', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'tpv-media-location-'));
  try {
    const original = join(directory, 'song.mp4');
    assert.equal(await inspectMediaLocation(original), 'missing');
    assert.equal(await inspectMediaLocation(directory), 'invalid');
    writeFileSync(original, 'original recording');
    assert.equal(await inspectMediaLocation(original), undefined);
    assert.equal(await inspectMediaLocation(original, async () => {
      throw Object.assign(new Error('Temporary read problem'), { code: 'EACCES' });
    }), 'unavailable');
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test('conditional relink updates only the matched row and preserves fingerprint and show state', () => {
  const store = new Store<{ revision: number }>(':memory:');
  try {
    store.save({ revision: 3 }, [{ id: 'song-1', path: '/old/song.mp4', fingerprint: 'hash1' }]);
    const filenames = store.mediaFilenames();
    assert.equal(store.mediaFilenames(), filenames);
    const expected = store.media('song-1')!;
    assert.equal(store.relinkMedia({ ...expected, fingerprint: 'wrong' }, '/wrong/song.mp4'), false);
    assert.equal(store.mediaFilenames(), filenames);
    assert.equal(store.relinkMedia(expected, '/new/relinked.mp4'), true);
    assert.deepEqual(store.mediaFilenames(), { 'song-1': 'relinked.mp4' });
    assert.deepEqual({ ...store.media('song-1') }, { ...expected, path: '/new/relinked.mp4' });
    assert.equal(store.relinkMedia(expected, '/stale/song.mp4'), false);
    assert.deepEqual(store.load(), { revision: 3 });
    assert.equal(store.byFingerprint('hash1')?.path, '/new/relinked.mp4');
  } finally { store.close(); }
});

test('retiring a cache detaches only the expected record and preserves the show and imported origins', () => {
  const store = new Store<{ revision: number }>(':memory:');
  try {
    const path = process.platform === 'win32' ? 'C:\\Cache\\Béyoncé\\song.mp4' : '/cache/Béyoncé/song.mp4';
    const alias = process.platform === 'win32' ? 'c:/CACHE/BE\u0301YONCE\u0301/song.mp4' : path;
    const cached = { id: 'remote', path, fingerprint: 'remote-fingerprint' };
    const local = { id: 'import', path: '/managed/7/song.mp4', fingerprint: 'local-fingerprint', sourcePath: alias };
    store.save({ revision: 3 }, [cached, local]);
    assert.equal(store.mediaFilenames()[cached.id], 'song.mp4');
    assert.deepEqual(store.mediaReferences(path).sort(), ['import', 'remote']);
    assert.equal(store.detachCachedMedia({ ...cached, fingerprint: 'stale' }), false);
    assert.equal(store.detachCachedMedia(local), false);
    assert.equal(store.detachCachedMedia(cached), true);
    assert.equal(store.mediaFilenames()[cached.id], undefined);
    assert.equal(store.media(cached.id), undefined);
    assert.equal(store.media(local.id)?.path, local.path);
    assert.equal(store.mediaSourcePath(local.id), alias);
    assert.deepEqual(store.load(), { revision: 3 });
    store.save({ revision: 4 }, [cached]);
    assert.equal(store.mediaFilenames()[cached.id], 'song.mp4');
    assert.deepEqual({ ...store.media(cached.id) }, cached);
  } finally { store.close(); }
});

test('a same-path refresh preserves the recording and updates its Dropbox source snapshot', () => {
  const store = new Store<{ revision: number }>(':memory:');
  try {
    const original = { id: 'one', path: '/imports/song.mp4', fingerprint: 'a'.repeat(64), dropbox: { size: 10, mtimeMs: 20 } };
    const existing = { id: 'two', path: '/imports/other.mp4', fingerprint: 'b'.repeat(64) };
    store.save({ revision: 1 }, [original, existing]);
    const filenames = store.mediaFilenames();
    const dropbox = { size: 30, mtimeMs: 40 };
    assert.equal(store.refreshSavedMedia({ revision: 2 }, original, existing.fingerprint, dropbox), true);
    assert.equal(store.mediaFilenames(), filenames);
    assert.deepEqual(store.media(original.id), { ...original, fingerprint: existing.fingerprint, dropbox });
    assert.deepEqual(store.media(existing.id), existing);
    assert.equal(store.refreshSavedMedia({ revision: 3 }, original, original.fingerprint, original.dropbox), false);
    assert.deepEqual(store.load(), { revision: 2 });
  } finally { store.close(); }
});

test('confirmed replacement checks duplicate and stale records without changing either file on disk', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'tpv-replace-tested-'));
  const store = new Store<{ revision: number }>(':memory:');
  try {
    const first = join(directory, 'original.mp4'), second = join(directory, 'replacement.mp4'), other = join(directory, 'existing.mp4');
    writeFileSync(first, 'original'); writeFileSync(second, 'replacement'); writeFileSync(other, 'already imported');
    const original = { id: 'one', path: first, fingerprint: (await fingerprintMedia(first)).fingerprint };
    const replacement = { path: second, fingerprint: (await fingerprintMedia(second)).fingerprint };
    const existing = { id: 'two', path: other, fingerprint: (await fingerprintMedia(other)).fingerprint };
    store.save({ revision: 1 }, [original, existing]);
    assert.equal(store.mediaFilenames().one, 'original.mp4');
    assert.equal(store.replaceMedia({ revision: 2 }, original, existing), 'duplicate');
    assert.equal(store.replaceMedia({ revision: 2 }, { ...original, path: second }, replacement), 'stale');
    assert.deepEqual(store.load(), { revision: 1 });
    assert.equal(store.replaceMedia({ revision: 2 }, original, replacement), 'updated');
    assert.equal(store.mediaFilenames().one, 'replacement.mp4');
    assert.deepEqual({ ...store.media('one') }, { id: 'one', ...replacement });
    assert.equal((await fingerprintMedia(first)).fingerprint, original.fingerprint);
    assert.equal((await fingerprintMedia(second)).fingerprint, replacement.fingerprint);
    assert.throws(() => store.removeLocalMedia({ revision: 3 }, [existing, original]), /source location changed/);
    assert.equal(store.media('two')?.path, other, 'The earlier removal rolls back with the stale second row.');
    store.removeLocalMedia({ revision: 3 }, [{ id: 'one', path: second }]);
    assert.equal(store.mediaFilenames().one, undefined);
    assert.equal(store.media('one'), undefined);
    assert.equal((await fingerprintMedia(second)).fingerprint, replacement.fingerprint, 'Only the index entry is removed.');
  } finally { store.close(); rmSync(directory, { recursive: true, force: true }); }
});

test('relink rejects symbolic links without changing the stored source', async context => {
  const directory = mkdtempSync(join(tmpdir(), 'tpv-relink-'));
  const store = new Store<{ revision: number }>(':memory:');
  try {
    const original = join(directory, 'original.mp4'), link = join(directory, 'linked.mp4');
    writeFileSync(original, 'original recording');
    const { fingerprint, identity } = await fingerprintMedia(original);
    store.save({ revision: 1 }, [{ id: 'song', path: '/old/song.mp4', fingerprint }]);
    const stored = store.media('song')!;
    try { symlinkSync(original, link, 'file'); }
    catch (error) {
      if (process.platform === 'win32' && ['EPERM', 'EACCES'].includes((error as NodeJS.ErrnoException).code ?? '')) {
        context.skip('Windows session cannot create file symlinks.'); return;
      }
      throw error;
    }
    assert.equal(await mediaIdentityMatches(link, identity), false);
    await assert.rejects(verifyAndRelinkMedia(link, fingerprint, new AbortController().signal,
      () => true, () => store.relinkMedia(stored, link)), /could not be verified/i);
    assert.equal(store.media('song')?.path, '/old/song.mp4');
    await verifyAndRelinkMedia(original, fingerprint, new AbortController().signal,
      () => true, () => store.relinkMedia(stored, original));
    assert.equal(store.media('song')?.path, original);
  } finally { store.close(); rmSync(directory, { recursive: true, force: true }); }
});

test('relink retains the old source when the authority no longer permits the update', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'tpv-relink-race-'));
  const store = new Store<{ revision: number }>(':memory:');
  try {
    const candidate = join(directory, 'candidate.mp4');
    writeFileSync(candidate, 'original recording');
    const { fingerprint } = await fingerprintMedia(candidate);
    store.save({ revision: 1 }, [{ id: 'song', path: '/old/song.mp4', fingerprint }]);
    const stored = store.media('song')!;
    await assert.rejects(verifyAndRelinkMedia(candidate, fingerprint, new AbortController().signal,
      () => false, () => store.relinkMedia(stored, candidate)), /changed while relinking/i);
    assert.equal(store.media('song')?.path, '/old/song.mp4');
  } finally { store.close(); rmSync(directory, { recursive: true, force: true }); }
});
