// Actual Electron protocol regression, with synthetic files and a private show.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { copyFile, mkdtemp, mkdir, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve, sep } from 'node:path';
import { spawnSync } from 'node:child_process';
import { waitForHostCondition } from './wait-for-host-condition.mjs';
import { waitForHostWindow } from './wait-for-host-window.mjs';

const repo = await realpath(resolve(process.argv[2] ?? '.')), parent = await realpath(tmpdir());
const screenshot = process.argv[3] ? resolve(process.argv[3]) : null;
const { version } = JSON.parse(await readFile(join(repo, 'package.json'), 'utf8'));
const require = createRequire(join(repo, 'package.json')), { _electron: electron } = require('playwright-core');
const root = await mkdtemp(join(parent, 'tpv-media-settings-qa-')), profile = join(root, 'profile'); await mkdir(profile);
const videoCache = join(root, 'video-cache');
const nerdsCache = join(videoCache, 'karaokenerds');
await mkdir(nerdsCache, { recursive: true });
await writeFile(join(profile, 'settings.json'), JSON.stringify({ karaokeNerdsCacheDirectory: videoCache, bumperOnLaunch: false,
  autoStartQueued: false, autoBumper: false, sharedCatalogEnabled: false,
  providerCatalogEnabled: false, youtubeSearchEnabled: false, singerScreenEnabled: false, desktopUpdateMode: 'off' }));
const blue = join(root, 'QA Artist - Original.mp4'), red = join(root, 'Replacement.mp4');
const relinked = join(root, 'Relinked.mp4'), moved = join(root, 'Moved Again.mp4');
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
let app;
try {
  for (const [path, color] of [[blue, 'blue'], [red, 'red']]) {
    const made = spawnSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', `color=c=${color}:s=320x180:r=25`, '-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=stereo', '-t', '30', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-movflags', '+faststart', path], { windowsHide: true });
    assert.equal(made.status, 0, made.stderr?.toString());
  }
  const original = await readFile(blue), originalHash = digest(original);
  assert.notEqual(originalHash, digest(await readFile(red)));
  const bootstrap = join(root, 'bootstrap.cjs');
  await writeFile(bootstrap, `const {app,dialog}=require('electron');const fs=require('node:fs');
app.setPath('userData',process.env.TPV_QA_PROFILE);app.setAppPath(process.env.TPV_QA_REPO);
app.getVersion=()=>process.env.TPV_QA_VERSION;
if(fs.realpathSync(app.getPath('userData'))!==fs.realpathSync(process.env.TPV_QA_PROFILE))throw Error('Unsafe profile');
globalThis.fetch=async()=>{throw Error('External requests disabled in media integrity rehearsal');};
dialog.showOpenDialog=async(_window,options)=>{
  globalThis.__tpvQaLastPicker=options;
  return {canceled:false,filePaths:[globalThis.__tpvQaRelinkPath??process.env.TPV_QA_FILE]};
};
dialog.showMessageBox=async()=>({response:0,checkboxChecked:false});
require(process.env.TPV_QA_ENTRY);`);
  const env = { ...process.env, TPV_QA_PROFILE: profile, TPV_QA_REPO: repo, TPV_QA_FILE: blue, TPV_QA_VERSION: version, TPV_QA_ENTRY: join(repo, 'dist/main/index.cjs'),
    APPDATA: join(root, 'appdata'), LOCALAPPDATA: join(root, 'localappdata'), XDG_CONFIG_HOME: join(root, 'config'), XDG_DATA_HOME: join(root, 'data') };
  delete env.ELECTRON_RUN_AS_NODE;
  const launch = async () => {
    const args = [bootstrap, `--user-data-dir=${profile}`, '--mute-audio'];
    if (process.env.TPV_TEST_NO_SANDBOX === '1') args.push('--no-sandbox');
    app = await electron.launch({ executablePath: require('electron'), args, cwd: repo, env });
    assert.equal(await realpath(await app.evaluate(({ app }) => app.getPath('userData'))), await realpath(profile));
    const host = await waitForHostWindow(app); await host.waitForFunction(() => !!window.tpv?.playPause); return host;
  };
  let host = await launch();
  const old = (await host.evaluate(() => window.tpv.getSettings())).settings;
  const changedAccent = await host.evaluate(() => window.tpv.cycleAccentColor());
  await host.evaluate(() => window.tpv.saveSettings({ masterVolume: 0.42 }));
  const saved = (await host.evaluate(() => window.tpv.getSettings())).settings;
  assert.notEqual(changedAccent, old.accentColor); assert.equal(saved.accentColor, changedAccent); assert.equal(saved.masterVolume, 0.42);
  const settingsPath = join(profile, 'settings.json'), beforeInvalid = await readFile(settingsPath, 'utf8');
  assert.equal(await host.evaluate(async () => { try { await window.tpv.saveSettings({ masterVolume: 0.7, unknownOption: true }); return false; } catch { return true; } }), true);
  assert.equal(await readFile(settingsPath, 'utf8'), beforeInvalid, 'Invalid patches cannot partially save another setting.');
  await host.evaluate(() => window.tpv.importFiles('files'));
  await waitForHostCondition(host, async () => (await window.tpv.imports.status())?.phase === 'completed');
  const library = await host.evaluate(() => window.tpv.getState()); assert.equal(library.versions.length, 1);
  await host.evaluate(async versionId => {
    for (const command of [{ type: 'addSinger', singer: { id: 'integrity-singer', name: 'Integrity QA' } },
      { type: 'request', requestId: 'integrity-request', singerId: 'integrity-singer', versionId }]) {
      const result = await window.tpv.command(command); if (!result.ok) throw Error(result.error);
    }
    const result = await window.tpv.playPause(); if (!result.ok) throw Error(result.error);
  }, library.versions[0].id);
  const generation = (await host.evaluate(() => window.tpv.getState())).playback.generationId;
  const fetchMedia = (headers, url = `tpv-media://play/${encodeURIComponent(generation)}`) => app.evaluate(async ({ net }, input) => {
    const response = await net.fetch(input.url, { headers: input.headers });
    return { status: response.status, contentRange: response.headers.get('content-range'), bytes: Buffer.from(await response.arrayBuffer()).toString('base64') };
  }, { url, headers });
  const range = await fetchMedia({ Range: 'bytes=7-29' });
  assert.equal(range.status, 206); assert.equal(range.contentRange, `bytes 7-29/${original.length}`);
  assert.deepEqual(Buffer.from(range.bytes, 'base64'), original.subarray(7, 30));
  const whole = await fetchMedia({}); assert.equal(whole.status, 200); assert.equal(digest(Buffer.from(whole.bytes, 'base64')), originalHash);
  await waitForHostCondition(host, async () => (await window.tpv.getTimeline()).seekable);
  assert.equal((await host.evaluate(generation => window.tpv.seek({ generation, position: 5 }), generation)).ok, true);
  assert.equal((await host.evaluate(() => window.tpv.getState())).playback.status, 'playing');
  await copyFile(red, blue);
  const changed = await fetchMedia({ Range: 'bytes=0-127' }); assert.equal(changed.status, 409); assert.equal(changed.bytes, '');
  let state = await host.evaluate(() => window.tpv.getState());
  assert.equal(state.playback.status, 'paused'); assert.equal(state.playback.generationId, generation);
  assert.equal(state.playback.requestId, 'integrity-request'); assert.equal(state.requests[0].status, 'playing'); assert.equal(state.usedGenerationIds.length, 1);
  assert.equal((await fetchMedia({})).status, 409);
  let notices = host.locator('.host-notices');
  let blockedRelink = notices.getByRole('button', { name: 'Relink File…', exact: true });
  await notices.getByText('Playback paused while the saved video was changing. Press Play to check the updated video.', { exact: true }).waitFor();
  assert.equal(await blockedRelink.count(), 0, 'An in-place revision does not require a file picker.');

  const replacementHash = digest(await readFile(red));
  const resumed = await host.evaluate(() => window.tpv.playPause());
  assert.equal(resumed.ok, true, resumed.error);
  await notices.getByText('Using the newer video for “Original”.', { exact: true }).waitFor();
  const revisedDisplay = app.windows().find(page => page.url().includes('/display/index.html'));
  assert.ok(revisedDisplay);
  await waitForHostCondition(revisedDisplay, () => {
    const player = document.querySelector('video');
    return !!player && player.src.includes('?revision=') && player.readyState >= 2 && player.error === null;
  });
  const revisedUrl = await revisedDisplay.locator('#video').evaluate(video => video.src);
  if (screenshot) { await mkdir(dirname(screenshot), { recursive: true }); await host.screenshot({ path: screenshot }); }
  assert.equal((await fetchMedia({})).status, 404, 'The retired playback URL cannot serve revised bytes.');
  assert.equal(digest(Buffer.from((await fetchMedia({}, revisedUrl)).bytes, 'base64')), replacementHash);
  state = await host.evaluate(() => window.tpv.getState());
  assert.equal(state.playback.generationId, generation);
  assert.equal(state.requests[0].versionId, library.versions[0].id);
  assert.equal((await host.evaluate(() => window.tpv.playPause())).ok, true);

  // Restoration and an explicit reopen/resume use the new saved bytes.
  await app.close(); app = undefined;
  host = await launch();
  notices = host.locator('.host-notices');
  blockedRelink = notices.getByRole('button', { name: 'Relink File…', exact: true });
  state = await host.evaluate(() => window.tpv.getState()); assert.equal(state.playback.status, 'paused');
  assert.ok(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()
    .filter(window => window.webContents.getURL().includes('/display/')).every(window => !window.isVisible())));
  assert.equal((await host.evaluate(() => window.tpv.playPause())).ok, true);
  const display = app.windows().find(page => page.url().includes('/display/index.html')); assert.ok(display);
  await waitForHostCondition(display, () => { const player = document.querySelector('video'); return !!player && player.readyState >= 2 && player.error === null; });
  assert.equal((await fetchMedia({})).status, 200);
  assert.equal(digest(Buffer.from((await fetchMedia({})).bytes, 'base64')), replacementHash);
  state = await host.evaluate(() => window.tpv.getState()); assert.equal(state.playback.generationId, generation); assert.equal(state.usedGenerationIds.length, 1);
  await host.evaluate(() => window.tpv.command({ type: 'stop' }));

  await writeFile(blue, original);
  const staged = await host.evaluate(() => window.tpv.playPause());
  assert.equal(staged.ok, true, staged.error);
  state = await host.evaluate(() => window.tpv.getState());
  assert.equal(state.playback.requestId, 'integrity-request');
  assert.equal(state.versions[0].id, library.versions[0].id);
  assert.notEqual(state.playback.generationId, generation);
  assert.equal(await app.evaluate(() => !!globalThis.__tpvQaRelinkPath), false);
  await host.evaluate(() => window.tpv.command({ type: 'stop' }));

  // A missing file still needs a real replacement path. The same recording
  // at a different path can be relinked without using a new queue entry.
  await copyFile(blue, relinked);
  await writeFile(blue, 'incomplete MP4 export');
  const play = host.getByRole('button', { name: 'Play/Pause', exact: true });
  await play.click();
  await notices.getByRole('alert').filter({ hasText: 'The updated file is not a complete MP4' }).waitFor();
  assert.equal((await host.evaluate(() => window.tpv.getState())).playback, null);
  await rm(blue);
  await play.click();
  await notices.getByRole('alert').filter({ hasText: 'The saved song file could not be found.' }).waitFor();
  await notices.getByText('QA Artist - Original.mp4', { exact: true }).waitFor();
  await app.evaluate((_electron, path) => { globalThis.__tpvQaRelinkPath = path; }, relinked);
  await blockedRelink.click();
  await notices.getByText('Song file relinked.', { exact: true }).waitFor();
  assert.equal(await app.evaluate(() => globalThis.__tpvQaLastPicker.defaultPath), blue);
  assert.equal((await host.evaluate(() => window.tpv.getState())).playback, null, 'Relinking never starts playback.');
  assert.equal((await host.evaluate(() => window.tpv.getLibraryFilenames()))[library.versions[0].id], 'Relinked.mp4');

  await rename(relinked, moved);
  await play.click();
  await notices.getByRole('alert').filter({ hasText: 'The saved song file could not be found.' }).waitFor();
  await notices.getByText('Relinked.mp4', { exact: true }).waitFor();
  await app.evaluate((_electron, path) => { globalThis.__tpvQaRelinkPath = path; }, moved);
  await blockedRelink.click();
  await notices.getByText('Song file relinked.', { exact: true }).waitFor();
  await play.click();
  await waitForHostCondition(host, async () => (await window.tpv.getState()).playback?.requestId === 'integrity-request');
  assert.equal(digest(await readFile(moved)), originalHash);
  // Exercise the real host IPC and folder actions with controlled download
  // snapshots and a harmless file-manager spy.
  await app.evaluate(({ ipcMain, shell }) => {
    const channel = 'host:youtube-download-status';
    const currentStatus = ipcMain._invokeHandlers.get(channel);
    ipcMain.removeHandler(channel);
    globalThis.__tpvQaCacheProcessed = 2;
    globalThis.__tpvQaFolders = [];
    shell.openPath = async path => { globalThis.__tpvQaFolders.push(path); return ''; };
    ipcMain.handle(channel, async event => ({
      ...await currentStatus(event),
      job: { id: 'qa-download', versionId: 'qa-video', videoId: 'abcdefghijk', phase: 'downloading',
        percent: 25, message: 'Downloading video to the host drive.', cleanupNeeded: false },
      bulk: { id: 37, phase: 'caching', selected: 8, processed: globalThis.__tpvQaCacheProcessed, saved: 2,
        reused: 0, failed: 0, skipped: 0, unresolved: 0, message: 'Caching Karaoke Nerds videos…' },
    }));
  });
  await notices.getByRole('button', { name: 'Open Downloads Folder', exact: true }).click();
  await notices.getByRole('button', { name: 'Show Files', exact: true }).click();
  assert.deepEqual(await app.evaluate(() => globalThis.__tpvQaFolders), [videoCache, nerdsCache]);
  await notices.getByRole('button', { name: 'Run in Background', exact: true }).click();
  await notices.getByText('Karaoke Nerds Cache', { exact: true }).waitFor({ state: 'hidden' });
  await app.evaluate(() => { globalThis.__tpvQaCacheProcessed = 4; });
  await host.getByRole('button', { name: 'Sources', exact: true }).click();
  await host.getByRole('button', { name: 'Show Cache Progress', exact: true }).click();
  await notices.getByText(/^4 of 8 checked/).waitFor();
  console.log('Verified same-path video refresh on Resume, exact revised bytes after restart, incomplete-file rejection, named missing-file recovery, and cache actions.');
} finally {
  if (app) await app.close().catch(() => {});
  const actual = await realpath(root);
  if (dirname(actual) !== parent || !actual.startsWith(parent + sep) || !actual.split(sep).at(-1)?.startsWith('tpv-media-settings-qa-')) throw Error('Unsafe integrity QA cleanup path.');
  await rm(actual, { recursive: true, force: true });
}
