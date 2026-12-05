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
const autoplay = process.argv.includes('--autoplay');
let app, phase = 'launch';
try {
  await mkdir(profile);
  await writeFile(join(profile, 'settings.json'), JSON.stringify({
    hostHandle: 'download-priority-qa', hostSetupPending: false, autoApprove: true, autoAdvance: false, ...(autoplay ? {} : { autoStartQueued: false }),
    autoBumper: false, bumperOnLaunch: false, desktopUpdateMode: 'off', masterVolume: 0,
    sharedCatalogEnabled: true, karaokeNerdsAutoCache: true, karaokeNerdsBrands: ['PVOL'], karaokeNerdsArtists: ['No Matching Artist'],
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
    "  return Response.json({ items: url.searchParams.has('artist') ? [] : [{ artist: 'QA Artist', title: 'Cache Only', brandSlug: 'TheProperVolume',",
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
  phase = 'background preparation';
  await waitForCalls([cacheId]);
  const added = await host.evaluate(id => window.tpv.addYouTube({
    url: 'https://youtu.be/' + id, title: 'Queue Winner', artist: 'QA Artist',
  }), showId);
  assert.equal(added.ok, true, added.error);
  const request = await host.evaluate(versionId => window.tpv.command({
    type: 'request', requestId: 'queue-priority-request', singerId: null, versionId,
  }), added.versionId);
  assert.equal(request.ok, true, request.error);
  phase = 'show request preempts cache';
  await waitForCalls([cacheId, showId]);
  assert.equal((await host.evaluate(() => window.tpv.getState())).playback, null);
  await writeFile(showRelease, 'go');
  const notices = host.locator('.host-notices');
  await notices.getByText('Queue Winner · Video saved permanently on the host drive.', { exact: true }).waitFor();
  await waitForCalls([cacheId, showId, cacheId]);
  if (!autoplay) {
    assert.equal((await host.evaluate(() => window.tpv.getState())).playback, null, 'Autoplay was disabled.');
    await host.getByRole('button', { name: 'Play/Pause', exact: true }).click();
  }
  await waitForHostCondition(host, async () => (await window.tpv.getState()).playback?.requestId === 'queue-priority-request');
  const display = app.windows().find(page => new URL(page.url()).pathname.endsWith('/display/index.html'));
  assert.ok(display);
  phase = 'singer video plays';
  try {
    await waitForHostCondition(display, () => {
      const video = document.getElementById('video');
      return !!video && !video.paused && video.currentTime > 0.1;
    }, undefined, { timeout: 10000 });
  } catch (error) {
    const media = await display.evaluate(() => {
      const video = document.getElementById('video');
      return video && { paused: video.paused, time: video.currentTime, ready: video.readyState, network: video.networkState,
        error: video.error?.code, duration: video.duration, status: document.getElementById('waiting-message')?.textContent };
    }).catch(() => null);
    const transport = await host.evaluate(async () => {
      const { playback } = await window.tpv.getState();
      const timeline = await window.tpv.getTimeline();
      return { status: playback?.status, timeline };
    }).catch(() => null);
    const notice = await notices.innerText().catch(() => '');
    console.error('Rehearsal playback state:', { media, transport, notice });
    throw error;
  }
  phase = 'cache resumes';
  await writeFile(cacheRelease, 'go');
  await waitForHostCondition(host, async () => {
    const { bulk } = await window.tpv.youtubeDownloads.status();
    return bulk?.phase === 'finished' && bulk.processed === 1 && bulk.saved === 1 && bulk.failed === 0;
  });
  await host.getByRole('button', { name: 'Stop', exact: true }).click();
  await waitForHostCondition(host, async () => (await window.tpv.getState()).playback === null);
  phase = 'batch completion controls';
  const completion = notices.getByRole('region', { name: 'Karaoke Nerds Cache' });
  await completion.getByRole('button', { name: 'Show Files' }).waitFor();
  await completion.getByRole('button', { name: 'View In Settings' }).click();
  await host.getByLabel('Automatically cache selected Karaoke Nerds brands and artists').waitFor();
  await host.keyboard.press('Escape');
  await host.getByRole('dialog', { name: 'Preferences' }).waitFor({ state: 'hidden' });
  phase = 'batch event details';
  const logWindow = app.waitForEvent('window', { predicate: page => ![host, display].includes(page) });
  await completion.getByRole('button', { name: 'View Details' }).click();
  const eventWindow = await logWindow;
  try {
    await eventWindow.getByText('No matches for artist "No Matching Artist".', { exact: false }).waitFor({ timeout: 10000 });
  } catch (error) {
    console.error('Event Logs UI:', await eventWindow.locator('body').innerText().catch(() => '(window unavailable)'));
    const lines = (await readFile(join(profile, 'events.jsonl'), 'utf8').catch(() => '')).trim().split('\n');
    console.error('Latest fixture events:', lines.slice(-10).join('\n'));
    throw error;
  }
  assert.equal(await eventWindow.getByText(/queued "Queue Winner"/).count(), 0);
  await eventWindow.getByLabel('warning', { exact: true }).uncheck();
  assert.equal(await eventWindow.getByText(/No matches for artist/).count(), 0);
  await eventWindow.getByRole('button', { name: 'Show All Events' }).click();
  await eventWindow.getByText(/queued "Queue Winner"/).waitFor();
  await eventWindow.evaluate(() => window.close());
  phase = 'approval and pause';
  if (autoplay) {
    const result = await host.evaluate(async versionId => {
      await window.tpv.command({ type: 'removeRequest', requestId: 'queue-priority-request' });
      await window.tpv.saveSettings({ autoApprove: false });
      return window.tpv.command({ type: 'request', requestId: 'waiting-for-approval', singerId: null, versionId });
    }, added.versionId);
    assert.equal(result.ok, true, result.error);
    assert.equal((await host.evaluate(() => window.tpv.getState())).playback, null);
    assert.equal((await host.evaluate(() => window.tpv.command({ type: 'accept', requestId: 'waiting-for-approval' }))).ok, true);
    await waitForHostCondition(host, async () => (await window.tpv.getState()).playback?.requestId === 'waiting-for-approval');
    await host.getByRole('button', { name: 'Play/Pause', exact: true }).click();
    await waitForHostCondition(host, async () => (await window.tpv.getState()).playback?.status === 'paused');
    const paused = await host.evaluate(async versionId => {
      await window.tpv.saveSettings({ autoApprove: true });
      await window.tpv.command({ type: 'addSinger', singer: { id: 'qa-singer', name: 'QA Singer' } });
      return window.tpv.command({ type: 'request', requestId: 'new-while-paused', singerId: 'qa-singer', versionId });
    }, added.versionId);
    assert.equal(paused.ok, true, paused.error);
    await delay(500);
    const playback = (await host.evaluate(() => window.tpv.getState())).playback;
    assert.equal(playback?.status, 'paused');
    assert.equal(playback?.requestId, 'waiting-for-approval');
    await host.getByRole('button', { name: 'Stop', exact: true }).click();
    await waitForHostCondition(host, async () => (await window.tpv.getState()).playback === null);
    console.log('Verified queue priority, ready-media autoplay, approval gating, pause preservation and cache batch logs.');
  } else {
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
  }
} catch (error) {
  console.error('Queue download rehearsal failed during ' + phase + '.');
  throw error;
} finally {
  if (app) await app.close().catch(() => {});
  const target = await realpath(root);
  if (dirname(target) !== temporary || !target.split(/[\\/]/).at(-1)?.startsWith('tpv-queue-download-'))
    throw Error('Unsafe queue-download rehearsal cleanup path.');
  await rm(target, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
