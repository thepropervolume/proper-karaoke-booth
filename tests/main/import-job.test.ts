import { strict as assert } from 'node:assert';
import { createHash } from 'node:crypto';
import { closeSync, ftruncateSync, mkdtempSync, mkdirSync, openSync, rmSync, symlinkSync, utimesSync, writeFileSync, writeSync } from 'node:fs';
import { realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { test } from 'node:test';
import { hashImportFile, ImportFileError } from '../../src/main/import-hash';
import { ImportJob, type ImportCommit } from '../../src/main/import-job';
import { mediaIdentityMatches } from '../../src/main/media-verification';

function fixture() { return mkdtempSync(join(tmpdir(), 'tpv-import-test-')); }
function sparse(path: string, bytes: number) { const fd = openSync(path, 'w'); try { ftruncateSync(fd, bytes); } finally { closeSync(fd); } }

test('mixed file selection and recursive import send videos and lyric pairs to the right workers', async () => {
  const dir = fixture();
  try {
    const sub = join(dir, 'Set'); mkdirSync(sub);
    const video = join(dir, 'Video.MP4'), lyric = join(sub, 'Pair.LRC'), audio = join(sub, 'Pair.mp3'), zip = join(sub, 'CDG.zip');
    for (const path of [video, lyric, audio, zip]) writeFileSync(path, basename(path));
    const calls: string[] = [];
    const job = new ImportJob((path) => { calls.push(`video:${basename(path)}`); return { outcome: 'imported' }; }, undefined, undefined, {
      selectedExtensions: ['lrc', 'mp3', 'cdg', 'zip'],
      async convert(path) { calls.push(`pair:${basename(path)}`); return { outcome: path === zip ? 'duplicate' : 'imported' }; },
    });
    job.start('files', [video, audio, lyric, zip]);
    const files = await job.wait();
    assert.equal(files?.imported, 2); assert.equal(files?.duplicates, 1);
    assert.deepEqual(calls, ['video:Video.MP4', 'pair:Pair.LRC', 'pair:CDG.zip']);
    calls.length = 0;
    for (const file of ['Lyrics.CdG', 'Lyrics.MP3', 'Kit.TPVKIT']) writeFileSync(join(sub,file), file);
    job.start('folder', [dir]);
    const folder = await job.wait();
    assert.equal(folder?.imported, 4); assert.equal(folder?.skippedUnsupported, 0); assert.equal(folder?.duplicates, 1);
    assert.equal(folder?.directoriesScanned, 2);
    assert.deepEqual(calls.sort(), ['pair:CDG.zip', 'pair:Lyrics.CdG', 'pair:Pair.LRC', 'video:Kit.TPVKIT', 'video:Video.MP4']);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('TPV Kits are directly fingerprinted in mixed selections and recursive folders', async () => {
  const dir = fixture();
  try {
    const nested = join(dir, 'nested'); mkdirSync(nested);
    const path = join(nested, 'Fixture.TPVKIT'); writeFileSync(path, 'synthetic portable kit');
    const commits: Parameters<ImportCommit>[] = [];
    const conversions: string[] = [];
    const job = new ImportJob((...args) => {
      commits.push(args);
      return { outcome: 'imported' };
    }, undefined, undefined, {
      selectedExtensions: ['zip', 'lrc'],
      async convert(file) { conversions.push(file); return { outcome: 'imported' }; },
    });
    job.start('files', [path]); assert.equal((await job.wait())?.imported, 1);
    job.start('folder', [dir]); assert.equal((await job.wait())?.imported, 1);
    assert.deepEqual(conversions, []);
    assert.equal(commits.length, 2);
    const canonicalFile = await realpath(path);
    const canonicalDirectory = await realpath(dir);
    const expectedFingerprint = createHash('sha256').update('synthetic portable kit').digest('hex');
    for (const [index, [file, fingerprint, directory, , identity]] of commits.entries()) {
      assert.equal(await realpath(file), canonicalFile);
      assert.equal(directory, index === 0 ? undefined : canonicalDirectory);
      assert.equal(fingerprint, expectedFingerprint);
      assert.ok(identity);
      assert.ok(await mediaIdentityMatches(file, identity));
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a TPV Kit changed after hashing is retried before metadata commit', async () => {
  const dir = fixture();
  try {
    const path = join(dir, 'Fixture.tpvkit'); writeFileSync(path, 'old');
    let attempts = 0, commits = 0;
    const job = new ImportJob((file, fingerprint, _directory, _signal, identity) => {
      assert.equal(file, path); assert.ok(identity);
      assert.equal(fingerprint, createHash('sha256').update('new complete').digest('hex'));
      commits++; return { outcome: 'imported' };
    }, undefined, async (file, signal, progress) => {
      const hash = await hashImportFile(file, signal, progress);
      if (++attempts === 1) writeFileSync(file, 'new complete');
      return hash;
    });
    job.start('files', [path]); assert.equal((await job.wait())?.imported, 1);
    assert.equal(attempts, 2); assert.equal(commits, 1);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('worker hashing yields before progress and fingerprints the entire file', async () => {
  const dir = fixture();
  try {
    const path = join(dir, 'large.mp4'); sparse(path, 64 * 1024 * 1024);
    const expected = createHash('sha256');
    for (let n = 0; n < 64; n++) expected.update(Buffer.alloc(1024 * 1024));
    const updates: number[] = []; let done = false;
    const pending = hashImportFile(path, new AbortController().signal, read => updates.push(read)).then(value => { done = true; return value; });
    await Promise.resolve();
    // A worker message is delivered in a later event-loop turn, at any machine speed.
    assert.equal(done, false, 'Hashing must not complete inline.');
    assert.deepEqual(updates, [], 'Hash progress comes from the worker, after the caller yields.');
    assert.equal(await pending, expected.digest('hex'));
    assert.ok(updates.some(value => value > 0));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('empty media cannot be imported as a playable file', async () => {
  const dir = fixture();
  try {
    const path = join(dir, 'empty.mp4'); writeFileSync(path, '');
    let commits = 0;
    const job = new ImportJob(() => { commits++; return { outcome: 'imported' }; });
    const started = job.start('files', [path]); const final = await job.wait(); assert.ok(final);
    assert.equal(final.failed, 1); assert.equal(commits, 0); assert.equal(job.page(started.jobId).items[0].outcome, 'failed');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('per-file results distinguish imports, duplicates, invalid input and failures with pagination', async () => {
  const dir = fixture();
  try {
    const first = join(dir, 'first.mp4'), second = join(dir, 'second.MP4'), missing = join(dir, 'missing.mp4'), text = join(dir, 'other.txt');
    writeFileSync(first, 'same media'); writeFileSync(second, 'same media'); writeFileSync(text, 'not video');
    const known = new Set<string>(), updates: string[] = [];
    const job = new ImportJob((_path, fingerprint) => {
      if (known.has(fingerprint)) return { outcome: 'duplicate' };
      known.add(fingerprint); return { outcome: 'imported', needsReview: true };
    }, progress => updates.push(progress.phase));
    const started = job.start('files', [first, second, missing, text]);
    assert.throws(() => job.start('files', [first]), /already in progress/);
    const final = await job.wait(); assert.ok(final);
    assert.equal(final.phase, 'completed'); assert.equal(final.discovered, 4); assert.equal(final.processed, 4);
    assert.equal(final.imported, 1); assert.equal(final.duplicates, 1); assert.equal(final.failed, 2); assert.equal(final.needsReview, 1);
    const firstPage = job.page(started.jobId, 0, 2), lastPage = job.page(started.jobId, 2, 2);
    assert.equal(firstPage.nextOffset, 2); assert.equal(lastPage.nextOffset, null); assert.equal(lastPage.total, 4);
    assert.deepEqual([...firstPage.items, ...lastPage.items].map(item => item.outcome), ['imported', 'duplicate', 'failed', 'failed']);
    assert.ok(firstPage.items.every(item => !item.name.includes(dir)), 'Renderer-facing results must not disclose source paths.');
    assert.ok(updates.includes('hashing') && updates.includes('completed'));
    assert.throws(() => job.page('wrong-job', 0, 10)); assert.throws(() => job.page(started.jobId, 0, 101));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('cancelling an active hash stops the worker without committing that file', async () => {
  const dir = fixture();
  try {
    const path = join(dir, 'large.mp4'); sparse(path, 96 * 1024 * 1024);
    let commits = 0, job!: ImportJob;
    job = new ImportJob(() => { commits++; return { outcome: 'imported' }; }, progress => {
      if (progress.current && progress.current.bytesRead > 0) job.cancel(progress.jobId);
    });
    const started = job.start('files', [path]);
    const final = await job.wait(); assert.ok(final);
    assert.equal(final.phase, 'cancelled'); assert.equal(final.processed, 1); assert.equal(final.cancelled, 1); assert.equal(final.current, null);
    assert.equal(commits, 0); assert.equal(job.page(started.jobId).items[0].outcome, 'cancelled');
    assert.equal(job.cancel(started.jobId), false);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('cancellation after an atomic commit retains that result and does not start another file', async () => {
  const dir = fixture();
  try {
    const first = join(dir, 'a.mp4'), second = join(dir, 'b.mp4'); writeFileSync(first, 'a'); writeFileSync(second, 'b');
    let commits = 0, job!: ImportJob;
    job = new ImportJob(() => { commits++; job.cancel(job.snapshot()!.jobId); return { outcome: 'imported' }; });
    const started = job.start('files', [first, second]);
    const final = await job.wait(); assert.ok(final);
    assert.equal(final.phase, 'cancelled'); assert.equal(final.imported, 1); assert.equal(commits, 1);
    assert.equal(job.page(started.jobId).items[0].name, basename(first));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a terminal progress subscriber can start a new job without changing the first job result', async () => {
  const dir = fixture();
  try {
    const first = join(dir, 'a.mp4'), second = join(dir, 'b.mp4'); writeFileSync(first, 'a'); writeFileSync(second, 'b');
    let nextId = '', job!: ImportJob;
    job = new ImportJob(() => ({ outcome: 'imported' }), progress => {
      if (progress.phase === 'completed' && !nextId) nextId = job.start('files', [second]).jobId;
    });
    const started = job.start('files', [first]); const firstCompletion = job.wait();
    const completed = await firstCompletion; assert.ok(completed);
    assert.equal(completed.jobId, started.jobId); assert.equal(completed.phase, 'completed');
    const next = await job.wait(); assert.ok(next);
    assert.equal(next.jobId, nextId); assert.notEqual(next.jobId, started.jobId);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('recursive folder scan includes MP4 files, ignores other files and does not follow discovered symlinks', async () => {
  const dir = fixture(), external = fixture();
  try {
    const nested = join(dir, 'nested'); mkdirSync(nested); writeFileSync(join(dir, 'a.mp4'), 'a'); writeFileSync(join(nested, 'b.MP4'), 'b');
    writeFileSync(join(nested, 'not.txt'), 'no'); writeFileSync(join(external, 'outside.mp4'), 'outside');
    try { symlinkSync(external, join(dir, 'linked'), 'dir'); } catch (error) { if (!['EPERM', 'EACCES', 'ENOSYS'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error; }
    const job = new ImportJob(() => ({ outcome: 'imported' }));
    const started = job.start('folder', [dir, join(dir, 'missing-folder')]); const final = await job.wait(); assert.ok(final);
    const results = job.page(started.jobId).items;
    assert.equal(final.imported, 2); assert.equal(final.failed, 1); assert.equal(results.length, 3);
    assert.equal(final.directoriesScanned, 2); assert.equal(final.skippedUnsupported, 1);
    assert.ok(results.every(item => !item.name.includes('outside')));
    assert.ok(results.some(item => item.name.endsWith(join('nested', 'b.MP4'))));
  } finally { rmSync(dir, { recursive: true, force: true }); rmSync(external, { recursive: true, force: true }); }
});

test('empty folders report skipped formats and never hash other file types', async () => {
  const dir = fixture();
  try {
    writeFileSync(join(dir, 'song.cdg'), 'graphics'); writeFileSync(join(dir, 'song.mp3'), 'audio');
    let hashes = 0;
    const job = new ImportJob(() => ({ outcome: 'imported' }), () => {}, async () => { hashes++; return 'fingerprint'; });
    job.start('folder', [dir]); const result = await job.wait(); assert.ok(result);
    assert.equal(result.phase, 'completed'); assert.equal(result.discovered, 0); assert.equal(result.directoriesScanned, 1);
    assert.equal(result.skippedUnsupported, 2); assert.equal(hashes, 0);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('per-file diagnostic classifies a read failure without exposing a private path', async () => {
  const dir = fixture();
  try {
    const file = join(dir, 'song.mp4'); writeFileSync(file, 'fixture');
    const job = new ImportJob(() => ({ outcome: 'imported' }), () => {}, async () => { throw new ImportFileError('permission'); });
    const started = job.start('files', [file]); const result = await job.wait(); assert.ok(result);
    assert.equal(result.failed, 1);
    const item = job.page(started.jobId).items[0];
    assert.match(item.message ?? '', /permissions/); assert.ok(!(item.message ?? '').includes(dir));
    const missing = join(dir, 'missing.mp4');
    await assert.rejects(hashImportFile(missing, new AbortController().signal), (error: unknown) => error instanceof ImportFileError && error.reason === 'missing');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a transient changed file gets a fresh complete hash and is committed once', async () => {
  const dir = fixture();
  try {
    const file = join(dir, 'song.mp4'); writeFileSync(file, 'complete fixture');
    const expected = createHash('sha256').update('complete fixture').digest('hex');
    let attempts = 0, commits = 0, committedHash = ''; const retries: number[] = [];
    const job = new ImportJob((_path, hash) => { commits++; committedHash = hash; return { outcome: 'imported' }; },
      progress => { if (progress.current?.retry) retries.push(progress.current.retry); },
      async (path, signal, progress) => { if (++attempts === 1) throw new ImportFileError('changed'); return hashImportFile(path, signal, progress); });
    job.start('files', [file]); const result = await job.wait(); assert.ok(result);
    assert.equal(attempts, 2); assert.equal(commits, 1); assert.equal(committedHash, expected);
    assert.equal(result.imported, 1); assert.equal(result.failed, 0); assert.ok(retries.includes(1));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a repeatedly changing file fails after two retries without committing', async () => {
  let attempts = 0, commits = 0;
  const job = new ImportJob(() => { commits++; return { outcome: 'imported' }; }, () => {},
    async () => { attempts++; throw new ImportFileError('changed'); });
  const started = job.start('files', [join(tmpdir(), 'changing.mp4')]); const result = await job.wait(); assert.ok(result);
  assert.equal(attempts, 3); assert.equal(commits, 0); assert.equal(result.failed, 1);
  assert.match(job.page(started.jobId).items[0].message ?? '', /changed while being imported/);
});

test('cancelling during the quiet period prevents retry and commit', async () => {
  let attempts = 0, commits = 0, scheduled = false, job!: ImportJob;
  job = new ImportJob(() => { commits++; return { outcome: 'imported' }; }, progress => {
    if (progress.current?.retry === 1 && !scheduled) { scheduled = true; setTimeout(() => job.cancel(progress.jobId), 10); }
  }, async () => { attempts++; throw new ImportFileError('changed'); });
  const started = job.start('files', [join(tmpdir(), 'changing.mp4')]); const result = await job.wait(); assert.ok(result);
  assert.equal(result.phase, 'cancelled'); assert.equal(result.cancelled, 1); assert.equal(attempts, 1); assert.equal(commits, 0);
  assert.equal(job.page(started.jobId).items[0].outcome, 'cancelled');
});

test('permission failures are not retried', async () => {
  let attempts = 0, commits = 0;
  const job = new ImportJob(() => { commits++; return { outcome: 'imported' }; }, () => {},
    async () => { attempts++; throw new ImportFileError('permission'); });
  job.start('files', [join(tmpdir(), 'permission.mp4')]); const result = await job.wait(); assert.ok(result);
  assert.equal(attempts, 1); assert.equal(commits, 0); assert.equal(result.failed, 1);
});

test('a file that changes during background hashing is rejected', async () => {
  const dir = fixture();
  try {
    const path = join(dir, 'changing.mp4'); sparse(path, 128 * 1024 * 1024);
    let changed = false;
    const pending = hashImportFile(path, new AbortController().signal, () => {
      if (changed) return; changed = true;
      const fd = openSync(path, 'r+'); try { writeSync(fd, Buffer.from([1]), 0, 1, 0); } finally { closeSync(fd); }
      utimesSync(path, new Date(0), new Date(0));
    });
    await assert.rejects(pending, /changed during import/);
    assert.equal(changed, true);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('checked songs are saved together and reported only once saved', async () => {
  const dir = fixture();
  try {
    const paths = Array.from({ length: 230 }, (_, index) => { const path = join(dir, `${index}.mp4`); writeFileSync(path, String(index)); return path; });
    const groups: string[][] = [];
    let saved = 0, early = false;
    const job = new ImportJob<string>((path) => path === paths[3] ? { outcome: 'duplicate' } : { prepared: path },
      progress => { if (progress.imported > saved) early = true; }, async path => path, undefined,
      songs => { groups.push(songs); saved += songs.length; return songs.map(path => path === paths[5] ? new Error('private detail') : { outcome: 'imported', needsReview: path === paths[6] }); });
    const started = job.start('files', paths);
    const final = await job.wait(); assert.ok(final);
    assert.deepEqual(groups.map(group => group.length), [100, 100, 29]);
    assert.deepEqual([final.processed, final.imported, final.duplicates, final.failed, final.needsReview], [230, 228, 1, 1, 1]);
    assert.equal(final.phase, 'completed'); assert.equal(early, false);
    const failed = [0, 100, 200].flatMap(offset => job.page(started.jobId, offset, 100).items).filter(item => item.outcome === 'failed');
    assert.equal(failed[0].name, '5.mp4'); assert.doesNotMatch(failed[0].message ?? '', /private/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('cancelling saves the songs already checked', async () => {
  let job!: ImportJob<string>; const saved: string[] = [];
  job = new ImportJob<string>((path) => { if (basename(path) === 'c.mp4') job.cancel(job.snapshot()!.jobId); return { prepared: path }; },
    undefined, async path => path, undefined, songs => { saved.push(...songs.map(path => basename(path))); return songs.map(() => ({ outcome: 'imported' })); });
  job.start('files', ['a', 'b', 'c', 'd'].map(name => join(tmpdir(), `${name}.mp4`)));
  const final = await job.wait(); assert.ok(final);
  assert.deepEqual(saved, ['a.mp4', 'b.mp4', 'c.mp4']);
  assert.deepEqual([final.phase, final.imported, final.cancelled], ['cancelled', 3, 0]);
});

test('checked songs are saved while a slow file is still being read, and before shutdown', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const saved: string[][] = []; let release!: () => void, reached!: () => void, next!: () => void;
  const slow = new Promise<void>(resolve => { reached = resolve; }), last = new Promise<void>(resolve => { next = resolve; });
  const job = new ImportJob<string>(path => ({ prepared: basename(path) }), undefined, async path => {
    if (basename(path) === 'slow.mp4') { const held = new Promise<void>(resolve => { release = resolve; }); reached(); await held; }
    if (basename(path) === 'last.mp4') { const held = new Promise<void>(resolve => { release = resolve; }); next(); await held; }
    return path;
  }, undefined, songs => { saved.push(songs); return songs.map(() => ({ outcome: 'imported' })); });
  job.start('files', ['quick', 'slow', 'last'].map(name => join(tmpdir(), `${name}.mp4`)));
  await slow; assert.deepEqual(saved, []); assert.equal(job.snapshot()?.processed, 0);
  t.mock.timers.tick(5000); assert.deepEqual(saved, [['quick.mp4']]); assert.equal(job.snapshot()?.imported, 1);
  release(); await last;
  job.flush(); assert.deepEqual(saved, [['quick.mp4'], ['slow.mp4']]);
  release(); assert.equal((await job.wait())?.imported, 3);
});

test('a failed save reports every song in it as failed', async () => {
  const job = new ImportJob<string>(path => ({ prepared: path }), undefined, async path => path, undefined, () => { throw new Error('disk full at /private'); });
  const started = job.start('files', ['a', 'b'].map(name => join(tmpdir(), `${name}.mp4`)));
  const final = await job.wait(); assert.ok(final);
  assert.deepEqual([final.phase, final.imported, final.failed], ['completed', 0, 2]);
  assert.match(job.page(started.jobId).items[0].message ?? '', /could not be saved/);
});
