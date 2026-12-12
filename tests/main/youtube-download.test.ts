import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHash } from 'node:crypto';
import { statSync } from 'node:fs';
import { mkdtemp, readdir, readFile, writeFile, mkdir, realpath, rm, rename, symlink, lstat, rmdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { YouTubeDownloads, YouTubeDownloadRunError, runYouTubeDownload, type DownloadedYouTubeAsset, type YouTubeDownloadRunner } from '../../src/main/youtube-download';
import { DownloadCleanupReviews } from '../../src/main/download-cleanup-review';
import { youtubeCookieDefaultAvailable } from '../../src/main/youtube-cookies';

const input = { versionId: 'v1', videoId: 'M7lc1UVf-VE', title: 'Song', artist: 'Artist', brandSlug: 'TheProperVolume' };
const movie = Buffer.concat([Buffer.from([0,0,0,24]), Buffer.from('ftypisom0000synthetic-test-video')]);
const executable = process.execPath;
async function fixture(action: (root: string) => Promise<void>) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'tpv-youtube-download-')));
  try { await action(root); } finally { await rm(root, { recursive: true, force: true }); }
}
const fakeRun: YouTubeDownloadRunner = async (_exe, args, options) => {
  const id = new URL(args.at(-1)!).searchParams.get('v');
  options.onLine(`TPV_ID:${id}`); options.onLine('TPV_PROGRESS: 73.5%');
  options.onLine('TPV_DURATION:' + id + ':275.25'); options.onLine('TPV_DURATION:someotherid:100');
  await writeFile(join(options.cwd, 'video.mp4'), movie);
};
const expectedFile = (root: string) => join(root, 'karaokenerds', 'Brands', 'TheProperVolume', 'Artist', 'Artist - Song.mp4');
const cookieFixture = '# Netscape HTTP Cookie File\n#HttpOnly_.youtube.com\tTRUE\t/\tTRUE\t0\texample\tdummy-youtube-value\n.example.test\tTRUE\t/\tTRUE\t0\tprivate\tdummy-unrelated-value\n';

test('default and selected YouTube cookies are scoped to YouTube and copied to a private disposable jar', async () => fixture(async root => {
  const profileDirectory = join(root, 'profile');
  await mkdir(profileDirectory);
  const defaultFile = join(profileDirectory, 'cookies.txt'), selectedFile = join(root, 'selected-cookies.txt');
  assert.equal(await youtubeCookieDefaultAvailable(profileDirectory), false);
  await writeFile(defaultFile, cookieFixture);
  const selectedContents = cookieFixture.replace('dummy-youtube-value', 'dummy-selected-value');
  await writeFile(selectedFile, selectedContents);
  assert.equal(await youtubeCookieDefaultAvailable(profileDirectory), true);
  for (const [selection, expected] of [['', 'dummy-youtube-value'], [selectedFile, 'dummy-selected-value']]) {
    const outputDirectory = join(root, selection ? 'selected-video' : 'default-video');
    let privateFile = '';
    const job = new YouTubeDownloads(outputDirectory, executable, () => {}, {
      cookies: () => ({ profileDirectory, selectedFile: selection }),
      run: async (exe, args, options) => {
        const at = args.indexOf('--cookies'); assert.ok(at >= 0);
        privateFile = args[at + 1];
        assert.notEqual(privateFile, defaultFile);
        assert.notEqual(privateFile, selectedFile);
        assert.equal(dirname(dirname(privateFile)), profileDirectory);
        assert.notEqual(dirname(privateFile), options.cwd);
        const staged = await readFile(privateFile, 'utf8');
        assert.ok(staged.includes(expected));
        assert.match(staged, /#HttpOnly_\.youtube\.com/);
        assert.doesNotMatch(staged, /example\.test|dummy-unrelated-value/);
        await writeFile(privateFile, 'the downloader may replace its jar');
        await fakeRun(exe, args, options);
      },
    });
    job.start(input);
    assert.equal((await job.wait())?.phase, 'completed');
    await assert.rejects(lstat(privateFile), { code: 'ENOENT' });
    await assert.rejects(lstat(dirname(privateFile)), { code: 'ENOENT' });
  }
  assert.equal(await readFile(defaultFile, 'utf8'), cookieFixture);
  assert.equal(await readFile(selectedFile, 'utf8'), selectedContents);
}));

test('a missing default is anonymous, while an invalid selected jar fails without exposing its name', async () => fixture(async root => {
  const profileDirectory = join(root, 'profile');
  await mkdir(profileDirectory);
  let selectedFile = '';
  const run: YouTubeDownloadRunner = async (exe, args, options) => {
    assert.equal(args.includes('--cookies'), false);
    await fakeRun(exe, args, options);
  };
  const anonymous = new YouTubeDownloads(join(root, 'anonymous'), executable, () => {}, {
    run, cookies: () => ({ profileDirectory, selectedFile }),
  });
  anonymous.start(input);
  assert.equal((await anonymous.wait())?.phase, 'completed');

  const invalid = new YouTubeDownloads(join(root, 'invalid'), executable, () => assert.fail('No unauthenticated fallback'), {
    run: async () => assert.fail('An explicitly invalid jar must prevent the downloader from running'),
    cookies: () => ({ profileDirectory, selectedFile }),
  });
  selectedFile = join(root, 'private-selected-file.txt');
  invalid.start(input);
  const missing = await invalid.wait();
  assert.equal(missing?.phase, 'failed');
  assert.match(missing.message, /could not read YouTube cookies/);
  assert.doesNotMatch(JSON.stringify(missing), /private-selected-file/);
  await writeFile(selectedFile, '# Netscape HTTP Cookie File\n.example.test\tTRUE\t/\tTRUE\t0\texample\tdummy-unrelated-value\n');
  invalid.start(input);
  const wrongDomain = await invalid.wait();
  assert.equal(wrongDomain?.phase, 'failed');
  assert.match(wrongDomain.message, /could not read YouTube cookies/);
  assert.doesNotMatch(JSON.stringify(wrongDomain), /dummy-unrelated-value|private-selected-file/);
}));

test('cancelling an authenticated download also clears its working copy', async () => fixture(async root => {
  const profileDirectory = join(root, 'profile');
  await mkdir(profileDirectory);
  await writeFile(join(profileDirectory, 'cookies.txt'), cookieFixture);
  let active: (path: string) => void = () => {};
  const started = new Promise<string>(resolve => { active = resolve; });
  const job = new YouTubeDownloads(join(root, 'video'), executable, () => assert.fail('A cancelled download cannot publish'), {
    cookies: () => ({ profileDirectory, selectedFile: '' }),
    run: async (_exe, args, options) => {
      active(args[args.indexOf('--cookies') + 1]);
      await new Promise<void>(resolve => options.signal.addEventListener('abort', () => resolve(), { once: true }));
      throw new YouTubeDownloadRunError(false);
    },
  });
  const { id } = job.start(input);
  const privateFile = await started;
  assert.equal(job.cancel(id), true);
  assert.equal((await job.wait())?.phase, 'cancelled');
  await assert.rejects(lstat(privateFile), { code: 'ENOENT' });
  assert.equal(await readFile(join(profileDirectory, 'cookies.txt'), 'utf8'), cookieFixture);
}));

test('downloads exact recording with fixed shell-free arguments and commits permanent hashed media', async () => fixture(async root => {
  let committed: DownloadedYouTubeAsset | undefined, called = 0;
  const run: YouTubeDownloadRunner = async (exe, args, options) => {
    called++; assert.equal(exe, executable); assert.equal(args.at(-1), 'https://www.youtube.com/watch?v=M7lc1UVf-VE');
    for (const flag of ['--ignore-config', '--no-plugin-dirs', '--no-playlist', '--no-simulate', '--no-overwrites']) assert.ok(args.includes(flag));
    assert.equal(args.includes('--no-warnings'), false, 'The worker needs warnings to identify HTTP 429.');
    assert.match(args[args.indexOf('--format') + 1], /vcodec\^=avc1/); assert.match(args[args.indexOf('--format') + 1], /acodec\^=mp4a/);
    assert.equal(args[args.indexOf('--output') + 1], 'video.%(ext)s');
    await fakeRun(exe, args, options);
  };
  const job = new YouTubeDownloads(root, executable, value => {
    // A player can verify and open the asset during the commit callback.
    assert.equal(statSync(value.path).nlink, 1, 'Staging must no longer share the published media inode.');
    committed = value;
  }, { run });
  job.start(input); const result = await job.wait();
  assert.equal(result?.phase, 'completed'); assert.equal(called, 1); assert.equal(committed?.path, expectedFile(root));
  assert.equal(committed?.fingerprint, createHash('sha256').update(movie).digest('hex'));
  assert.equal(committed?.durationSeconds, 275.25);
  assert.deepEqual(await readFile(expectedFile(root)), movie);
  assert.equal(JSON.parse(await readFile(expectedFile(root) + '.tpv.json', 'utf8')).videoId, input.videoId);
  assert.equal((await readdir(dirname(expectedFile(root)))).some(name => name.startsWith('.tpv-youtube-')), false);
  await job.shutdown(); assert.deepEqual(await readFile(expectedFile(root)), movie);
  assert.doesNotMatch(JSON.stringify(result), new RegExp(root.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
}));

test('reuses only matching ownership and complete fingerprint without another download', async () => fixture(async root => {
  const first = new YouTubeDownloads(root, executable, () => {}, { run: fakeRun }); first.start(input); await first.wait();
  let asset: DownloadedYouTubeAsset | undefined;
  const second = new YouTubeDownloads(root, executable, value => { asset = value; }, { run: async () => { throw Error('Must not download'); } });
  second.start({ ...input, versionId: 'v2' });
  assert.equal((await second.wait())?.phase, 'completed'); assert.equal(asset?.versionId, 'v2'); assert.equal(asset?.path, expectedFile(root));
}));

test('same title different video and unowned existing files never overwrite the earlier bytes', async () => fixture(async root => {
  const file = expectedFile(root); await mkdir(dirname(file), { recursive: true }); await writeFile(file, 'host original');
  const job = new YouTubeDownloads(root, executable, () => {}, { run: fakeRun }); job.start(input);
  assert.equal((await job.wait())?.phase, 'completed'); assert.equal(await readFile(file, 'utf8'), 'host original');
  const fallback = file.slice(0, -4) + ` [${input.videoId}].mp4`; assert.deepEqual(await readFile(fallback), movie);
  // A second exact recording with same human metadata receives its own ID suffix.
  job.start({ ...input, videoId: 'abcdefghijk' }); assert.equal((await job.wait())?.phase, 'completed');
  assert.deepEqual(await readFile(fallback), movie); assert.equal(await readFile(file, 'utf8'), 'host original');
}));

test('invalid output and identity mismatch do not commit or expose private child errors', async () => fixture(async root => {
  for (const kind of ['bad-output', 'wrong-identity', 'raw-error'] as const) {
    let commit = false;
    const job = new YouTubeDownloads(join(root, kind), executable, () => { commit = true; }, { run: async (_exe, _args, options) => {
      if (kind === 'raw-error') {
        await writeFile(join(options.cwd, 'video.mp4.part'), movie);
        throw Error('private signed URL https://secret.test/token=secret');
      }
      options.onLine(`TPV_ID:${kind === 'wrong-identity' ? 'abcdefghijk' : input.videoId}`);
      await writeFile(join(options.cwd, 'video.mp4'), kind === 'bad-output' ? 'not video' : movie);
    } });
    job.start(input); const result = await job.wait(); assert.equal(result?.phase, 'failed'); assert.equal(commit, false);
    assert.doesNotMatch(JSON.stringify(result), /secret|signed URL|private/);
    assert.equal(result?.cleanupNeeded, kind === 'raw-error');
  }
}));

test('cancellation waits for worker acknowledgement before removing staging or allowing another job', async () => fixture(async root => {
  let release!: () => void, begun!: () => void, commit = false;
  const started = new Promise<void>(resolve => { begun = resolve; });
  const run: YouTubeDownloadRunner = async (_exe, _args, options) => {
    await writeFile(join(options.cwd, 'video.mp4.part'), movie); begun();
    await new Promise<void>(resolve => { release = resolve; });
    throw new YouTubeDownloadRunError(true);
  };
  const job = new YouTubeDownloads(root, executable, () => { commit = true; }, { run });
  const state = job.start(input); await started; assert.equal(job.cancel(state.id), true); assert.equal(job.active(), true);
  assert.throws(() => job.start(input), /already in progress/);
  assert.equal((await readdir(dirname(expectedFile(root)))).filter(name => name.startsWith('.tpv-youtube-')).length, 1);
  release(); await job.wait(); assert.equal(job.snapshot()?.phase, 'cancelled'); assert.equal(commit, false); assert.equal(job.active(), false);
  assert.equal((await readdir(dirname(expectedFile(root)))).filter(name => name.startsWith('.tpv-youtube-')).length, 0);
}));

test('uncertain database outcome preserves published asset and ownership for safe retry', async () => fixture(async root => {
  const job = new YouTubeDownloads(root, executable, () => { throw Error(`database error at ${root}/secret.sqlite`); }, { run: fakeRun });
  job.start(input); const result = await job.wait(); assert.equal(result?.phase, 'failed'); assert.doesNotMatch(JSON.stringify(result), /secret.sqlite/);
  assert.deepEqual(await readFile(expectedFile(root)), movie); assert.ok(await lstat(expectedFile(root) + '.tpv.json'));
  let recovered = false; const retry = new YouTubeDownloads(root, executable, () => { recovered = true; }, { run: async () => { throw Error('No retry download'); } });
  retry.start(input); assert.equal((await retry.wait())?.phase, 'completed'); assert.equal(recovered, true);
}));

test('a late cancellation cannot replace a completed durable outcome during cleanup', async () => fixture(async root => {
  let lateCancel: boolean | undefined;
  const job = new YouTubeDownloads(root, executable, () => {
    queueMicrotask(() => { lateCancel = job.cancel(job.snapshot()!.id); });
  }, { run: fakeRun });
  job.start(input); const result = await job.wait();
  assert.equal(lateCancel, false); assert.equal(result?.phase, 'completed'); assert.deepEqual(await readFile(expectedFile(root)), movie);
}));

test('replaced staging junction is never followed for cleanup', async () => fixture(async root => {
  const victim = join(root, 'victim'); await mkdir(victim); await writeFile(join(victim, 'preserve.txt'), 'original');
  const job = new YouTubeDownloads(join(root, 'cache'), executable, () => { throw Error('No commit'); }, { run: async (_exe, _args, options) => {
    options.onLine(`TPV_ID:${input.videoId}`); await writeFile(join(options.cwd, 'video.mp4'), movie);
    await rename(options.cwd, options.cwd + '-moved'); await symlink(victim, options.cwd, process.platform === 'win32' ? 'junction' : 'dir');
  } });
  job.start(input); const result = await job.wait(); assert.equal(result?.phase, 'failed'); assert.equal(result.cleanupNeeded, true);
  assert.equal(await readFile(join(victim, 'preserve.txt'), 'utf8'), 'original');
}));

test('a retained temporary folder stays reviewable after relaunch without accepting arbitrary paths', async () => fixture(async root => {
  const reviewPath = join(root, 'review.json');
  const notices = new DownloadCleanupReviews(reviewPath);
  let stage = '';
  const job = new YouTubeDownloads(root, executable, () => assert.fail('Unverified bytes cannot be published'), {
    onCleanupReview: review => notices.record(review),
    run: async (_exe, _args, options) => {
      stage = options.cwd;
      await writeFile(join(stage, 'video.mp4.part'), movie);
      throw new YouTubeDownloadRunError(false);
    }
  });
  const { id } = job.start(input);
  assert.equal((await job.wait())?.cleanupNeeded, true);
  const reopened = new DownloadCleanupReviews(reviewPath);
  assert.match(reopened.snapshot()?.message ?? '', /all helpers stopped/);
  await assert.rejects(reopened.view(root, async () => assert.fail('Unrecognized notice')), /no longer current/);
  await reopened.view(id, async path => { assert.equal(path, stage); return ''; });
  await rename(stage, stage + '-moved');
  const replacement = join(root, 'replacement');
  await mkdir(replacement);
  await symlink(replacement, stage, process.platform === 'win32' ? 'junction' : 'dir');
  await reopened.view(id, async path => { assert.equal(path, dirname(stage)); return ''; });
  assert.deepEqual(await readFile(join(stage + '-moved', 'video.mp4.part')), movie);
}));

test('download failures report YouTube refusals without exposing worker diagnostics', async () => fixture(async root => {
  for (const [warning, detail, expected] of [
    ['WARNING: [youtube] Unable to download webpage: HTTP Error ', '429\nERROR: [youtube] Sign in to confirm you’re not a bot', /YouTube is temporarily limiting downloads/],
    ['', "ERROR: [youtube] Sign in to confirm you're not a bot", /YouTube requires verification/],
    ['', 'ERROR: [youtube] Sign in to confirm you\uFFFDre not a bot', /YouTube requires verification/],
    ['', 'ERROR: Unexpected worker failure', /yt-dlp could not download this video/],
  ] as const) {
    const script = `process.stderr.write(${JSON.stringify(warning)}); setTimeout(() => {
      process.stderr.write(${JSON.stringify(detail + ' private-worker-output\n' + 'x'.repeat(9000))}, () => { process.exitCode = 1; });
    }, 30);`;
    const job = new YouTubeDownloads(root, executable, () => assert.fail('A refused download must not publish media'), {
      run: (_executable, _args, options) => runYouTubeDownload(executable, ['-e', script], options),
    });
    job.start(input);
    const result = await job.wait();
    assert.equal(result?.phase, 'failed');
    assert.match(result.message, expected);
    assert.doesNotMatch(JSON.stringify(result), /private-worker-output|Sign in to confirm|x{50}/);
  }
}));

test('an empty staging directory from a failed worker needs no manual file review', async () => fixture(async root => {
  const job = new YouTubeDownloads(root, executable, () => assert.fail('No asset to publish'), {
    run: async () => { throw new YouTubeDownloadRunError(false); },
    onCleanupReview: () => assert.fail('There are no leftover files'),
  });
  job.start(input);
  const result = await job.wait();
  assert.equal(result?.phase, 'failed');
  assert.equal(result?.cleanupNeeded, false);
  assert.deepEqual(await readdir(dirname(expectedFile(root))), []);
}));

test('manual removal clears the persisted notice only while the original parent is available', async () => fixture(async root => {
  const reviewPath = join(root, 'review.json'), notices = new DownloadCleanupReviews(reviewPath);
  let stage = '';
  const job = new YouTubeDownloads(root, executable, () => assert.fail(), {
    onCleanupReview: review => notices.record(review),
    run: async (_exe, _args, options) => {
      stage = options.cwd;
      await writeFile(join(stage, 'video.mp4.part'), movie);
      throw new YouTubeDownloadRunError(false);
    }
  });
  job.start(input);
  await job.wait();
  await rm(join(stage, 'video.mp4.part'));
  await rmdir(stage);
  const relaunched = new DownloadCleanupReviews(reviewPath);
  relaunched.snapshot();
  for (let index = 0; index < 40 && relaunched.snapshot(); index++)
    await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(relaunched.snapshot(), null);
  assert.equal(new DownloadCleanupReviews(reviewPath).snapshot(), null);
}));

test('invalid IDs/configuration are rejected before invoking yt-dlp and standalone path is safe', async () => fixture(async root => {
  let calls = 0; const job = new YouTubeDownloads(root, executable, () => {}, { run: async (...args) => { calls++; await fakeRun(...args); } });
  assert.throws(() => job.start({ ...input, videoId: '../escape' }), /Invalid/); assert.equal(calls, 0);
  assert.throws(() => new YouTubeDownloads('relative', executable, () => {}), /absolute/);
  assert.throws(() => new YouTubeDownloads(root, 'relative', () => {}), /absolute/);
  job.start({ ...input, brandSlug: undefined, artist: '../CON', title: 'A/B:*?' }); assert.equal((await job.wait())?.phase, 'completed');
  assert.ok((await readdir(join(root, 'youtube'))).every(name => name !== '..'));
}));

test('real process cancellation terminates a spawned descendant before cleanup is declared safe', async () => fixture(async root => {
  const sentinel = join(root, 'orphan.txt'), program = join(root, 'tree.cjs');
  await writeFile(program, `const {spawn}=require('node:child_process');spawn(process.execPath,['-e',"setTimeout(()=>require('node:fs').writeFileSync(process.argv[1],'orphan'),1500)",process.argv[2]],{stdio:'ignore'});console.log('READY');setInterval(()=>{},1000);`);
  const controller = new AbortController();
  const result = runYouTubeDownload(process.execPath, [program, sentinel], { cwd: root, signal: controller.signal, onLine(line) { if (line === 'READY') controller.abort(); } });
  await assert.rejects(result, error => error instanceof YouTubeDownloadRunError && error.cleanupSafe);
  await new Promise(resolve => setTimeout(resolve, 1800));
  await assert.rejects(lstat(sentinel), (error: NodeJS.ErrnoException) => error.code === 'ENOENT');
}));

test('separate yt-dlp streams keep one job and switch to indeterminate overall progress', async () => fixture(async root => {
  const job: YouTubeDownloads = new YouTubeDownloads(root, executable, () => {}, {
    run: async (_exec, _args, options) => {
      const id = job.snapshot()?.id;
      options.onLine(`TPV_ID:${input.videoId}`);
      options.onLine('TPV_PROGRESS: 75%');
      assert.equal(job.snapshot()?.percent, 75);
      options.onLine('TPV_PROGRESS: 100%');
      assert.equal(job.snapshot()?.percent, 99);
      options.onLine('TPV_PROGRESS: 10%');
      assert.equal(job.snapshot()?.id, id);
      assert.equal(job.snapshot()?.percent, null);
      options.onLine('TPV_PROGRESS: 90%');
      assert.equal(job.snapshot()?.percent, null);
      await writeFile(join(options.cwd, 'video.mp4'), movie);
    },
  });
  job.start(input);
  assert.equal((await job.wait())?.phase, 'completed');
  assert.equal(job.snapshot()?.percent, 100);
}));
