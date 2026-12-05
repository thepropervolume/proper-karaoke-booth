// Offline Electron rehearsal of queue priority, durable video storage, and Play.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { waitForHostCondition } from './wait-for-host-condition.mjs';
import { waitForHostWindow } from './wait-for-host-window.mjs';

const repo = await realpath(resolve('.')), temporary = await realpath(tmpdir());
const require = createRequire(join(repo, 'package.json')), { _electron: electron } = require('playwright-core');
const root = await mkdtemp(join(temporary, 'tpv-queue-download-'));
const profile = join(root, 'profile'), fixture = join(root, 'fixture.mp4'), cache = join(root, 'videos');
const calls = join(root, 'calls'), runner = join(root, 'fake-download.cjs'), bootstrap = join(root, 'bootstrap.cjs');
const cacheRelease = join(root, 'cache-release'), showRelease = join(root, 'show-release');
const cacheId = 'Background1', showId = 'ShowQueue01';
let app;
try {
  await mkdir(profile);
  await writeFile(join(profile, 'settings.json'), JSON.stringify({
    hostHandle: 'download-priority-qa', hostSetupPending: false, autoApprove: true, autoAdvance: false,
    autoBumper: false, bumperOnLaunch: false, desktopUpdateMode: 'off', masterVolume: 0,
    sharedCatalogEnabled: true, karaokeNerdsAutoCache: true, karaokeNerdsBrands: ['PVOL'],
    karaokeNerdsCacheDirectory: cache, ytDlpExecutable: require('electron'),
  }));
  execFileSync('ffmpeg', ['-v', 'error', '-nostdin', '-f', 'lavfi', '-i', 'color=c=navy:s=160x90:r=24',
    '-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=stereo', '-t', '15', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac',
    '-movflags', '+faststart', fixture], { windowsHide: true });
  await writeFile(runner, [
    "const fs = require('node:fs'), path = require('node:path');",
    "const id = new URL(process.argv.at(-1)).searchParams.get('v');",
    "const ready = id === process.env.TPV_QA_SHOW_ID ? process.env.TPV_QA_SHOW_RELEASE : process.env.TPV_QA_CACHE_RELEASE;",
    "fs.appendFileSync(process.env.TPV_QA_CALLS, id + '\\n');",
    "console.log('TPV_ID:' + id);",
    "console.log('TPV_PROGRESS:25%');",
    "const timer = setInterval(() => {",
    "  if (!fs.existsSync(ready)) return;",
    "  fs.copyFileSync(process.env.TPV_QA_FIXTURE, path.join(process.cwd(), 'video.mp4'));",
    "  clearInterval(timer);",
    "}, 30);",
  ].join('\n'));
  await writeFile(bootstrap, [
    "const { app, dialog, session } = require('electron'), fs = require('node:fs'), cp = require('node:child_process');",
    "app.setPath('userData', process.env.TPV_QA_PROFILE);",
    "app.setAppPath(process.env.TPV_QA_REPO);",
    "if (fs.realpathSync(app.getPath('userData')) !== process.env.TPV_QA_PROFILE) throw Error('Unsafe test profile.');",
    "globalThis.fetch = async input => {",
    "  const url = new URL(input);",
    "  if (url.origin !== 'https://apps.thepropervolume.com' || url.pathname !== '/v1/catalog/public/tracks')",
    "    throw Error('External requests disabled for the rehearsal.');",
    "  return Response.json({ items: [{ artist: 'QA Artist', title: 'Cache Only', brandSlug: 'TheProperVolume',",
    "    youtubeId: process.env.TPV_QA_CACHE_ID, uploadDate: '2026-10-01' }],",
    "    metadata: { revision: '1', lastSuccess: null, lastAttempt: null }, nextCursor: null });",
    "};",
    "const spawn = cp.spawn;",
    "cp.spawn = (exe, args, options) => Array.isArray(args) && args.includes('--merge-output-format')",
    "  ? spawn(process.env.TPV_QA_NODE, [process.env.TPV_QA_RUNNER, ...args], { ...options, env: process.env })",
    "  : spawn(exe, args, options);",
    "app.whenReady().then(() => session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] },",
    "  (_details, callback) => callback({ cancel: true })));",
    "dialog.showMessageBox = async () => ({ response: 0, checkboxChecked: false });",
    "require(process.env.TPV_QA_ENTRY);",
  ].join('\n'));
  const env = { ...process.env, TPV_QA_PROFILE: await realpath(profile), TPV_QA_REPO: repo,
    TPV_QA_ENTRY: join(repo, 'dist/main/index.cjs'), TPV_QA_RUNNER: runner, TPV_QA_NODE: process.execPath,
    TPV_QA_FIXTURE: fixture, TPV_QA_CALLS: calls, TPV_QA_CACHE_RELEASE: cacheRelease, TPV_QA_SHOW_RELEASE: showRelease,
    TPV_QA_CACHE_ID: cacheId, TPV_QA_SHOW_ID: showId, APPDATA: join(root, 'appdata'), LOCALAPPDATA: join(root, 'localappdata'),
    XDG_CONFIG_HOME: join(root, 'config'), XDG_DATA_HOME: join(root, 'data') };
  delete env.ELECTRON_RUN_AS_NODE;
  const args = [bootstrap, '--mute-audio'];
  if (process.env.TPV_TEST_NO_SANDBOX === '1') args.push('--no-sandbox');
  app = await electron.launch({ executablePath: require('electron'), args, cwd: repo, env });
  const host = await waitForHostWindow(app);
  const waitForCalls = async expected => {
    const deadline = performance.now() + 20_000;
    let log;
    do {
      log = (await readFile(calls, 'utf8').catch(() => '')).trim().split(/\n/).filter(Boolean);
      if (log.length >= expected.length) { assert.deepEqual(log, expected); return; }
      await delay(30);
    } while (performance.now() < deadline);
    assert.deepEqual(log, expected);
  };
  await waitForCalls([cacheId]);
  const added = await host.evaluate(id => window.tpv.addYouTube({
    url: 'https://youtu.be/' + id, title: 'Queue Winner', artist: 'QA Artist',
  }), showId);
  assert.equal(added.ok, true, added.error);
  const request = await host.evaluate(versionId => window.tpv.command({
    type: 'request', requestId: 'queue-priority-request', singerId: null, versionId,
  }), added.versionId);
  assert.equal(request.ok, true, request.error);
  await waitForCalls([cacheId, showId]);
  assert.equal((await host.evaluate(() => window.tpv.getState())).playback, null);
  await writeFile(showRelease, 'go');
  const notices = host.locator('.host-notices');
  await notices.getByText('Queue Winner · Video saved permanently on the host drive.', { exact: true }).waitFor();
  await waitForCalls([cacheId, showId, cacheId]);
  assert.equal((await host.evaluate(() => window.tpv.getState())).playback, null, 'Completing a download must not autoplay.');
  await host.getByRole('button', { name: 'Play/Pause', exact: true }).click();
  await waitForHostCondition(host, async () => (await window.tpv.getState()).playback?.requestId === 'queue-priority-request');
  const display = app.windows().find(page => page.url().includes('/display/'));
  assert.ok(display);
  await waitForHostCondition(display, () => { const video = document.querySelector('video'); return video && !video.paused && video.currentTime > 0.1; });
  await writeFile(cacheRelease, 'go');
  await waitForHostCondition(host, async () => {
    const { bulk } = await window.tpv.youtubeDownloads.status();
    return bulk?.phase === 'finished' && bulk.processed === 1 && bulk.saved === 1 && bulk.failed === 0;
  });
  await host.getByRole('button', { name: 'Stop', exact: true }).click();
  await waitForHostCondition(host, async () => (await window.tpv.getState()).playback === null);
  const original = join(cache, 'youtube', 'QA Artist', 'QA Artist - Queue Winner.mp4');
  await writeFile(original, 'changed bytes in an existing cache file');
  await host.getByRole('button', { name: 'Play/Pause', exact: true }).click();
  await notices.getByRole('alert').filter({ hasText: 'The saved song file has changed' }).waitFor();
  await notices.getByText('QA Artist - Queue Winner.mp4', { exact: true }).waitFor();
  await waitForCalls([cacheId, showId, cacheId]);
  await notices.getByRole('button', { name: 'Retry Download', exact: true }).click();
  await waitForCalls([cacheId, showId, cacheId, showId]);
  await waitForHostCondition(host, async versionId => {
    const filenames = await window.tpv.getLibraryFilenames();
    return filenames[versionId]?.includes('[ShowQueue01]');
  }, added.versionId);
  assert.equal((await host.evaluate(() => window.tpv.getState())).playback, null);
  assert.equal(await readFile(original, 'utf8'), 'changed bytes in an existing cache file');
  await host.getByRole('button', { name: 'Play/Pause', exact: true }).click();
  await waitForHostCondition(host, async () => (await window.tpv.getState()).playback?.requestId === 'queue-priority-request');
  await host.getByRole('button', { name: 'Stop', exact: true }).click();
  await waitForHostCondition(host, async () => (await window.tpv.getState()).playback === null);
  console.log('Verified preemption and playback of the queued video, then an explicit repair that kept the same request and old cache file.');
} finally {
  if (app) await app.close().catch(() => {});
  const target = await realpath(root);
  if (dirname(target) !== temporary || !target.split(/[\\/]/).at(-1)?.startsWith('tpv-queue-download-'))
    throw Error('Unsafe queue-download rehearsal cleanup path.');
  await rm(target, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
