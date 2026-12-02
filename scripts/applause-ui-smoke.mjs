// Muted rehearsal using a disposable show and synthetic media.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve, sep } from 'node:path';
import { build as viteBuild } from 'vite';
import { build as bundle } from 'esbuild';
import { waitForHostCondition } from './wait-for-host-condition.mjs';
import { waitForHostWindow } from './wait-for-host-window.mjs';

const repo = await realpath(resolve(process.argv[2] ?? '.'));
const require = createRequire(join(repo, 'package.json'));
const { _electron: electron } = require('playwright-core');
const parent = await realpath(tmpdir());
const temporary = await mkdtemp(join(parent, 'tpv-applause-ui-'));
const profile = join(temporary, 'profile'), stage = join(temporary, 'stage');
await mkdir(profile);
await mkdir(stage);
await writeFile(join(profile, 'settings.json'), JSON.stringify({
  settingsVersion: 2, hostHandle: 'qa-applause', hostSetupPending: false, librarySourceFilters: ['local'], sharedCatalogEnabled: false, providerCatalogEnabled: false,
  youtubeSearchEnabled: false, localControlEnabled: false, singerScreenEnabled: false,
  autoBumper: false, bumperOnLaunch: false, autoAdvance: false, masterVolume: 0,
  lyricBackdrop: 'none',
}));
const fixture = join(temporary, 'Test Artist - Test Song.mp4');
const made = spawnSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=blue:s=320x180:r=25',
  '-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=stereo', '-t', '30', '-c:v', 'libx264',
  '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-movflags', '+faststart', fixture], { windowsHide: true });
assert.equal(made.status, 0, made.stderr?.toString());
const bootstrap = join(temporary, 'bootstrap.cjs');
await writeFile(bootstrap, `const { app, dialog, session } = require('electron'); const fs = require('node:fs');
app.setPath('userData', process.env.TPV_QA_PROFILE); app.setAppPath(process.env.TPV_QA_REPO);
if(fs.realpathSync(app.getPath('userData'))!==fs.realpathSync(process.env.TPV_QA_PROFILE))throw Error('Unsafe profile');
globalThis.fetch=async()=>{throw Error('External requests disabled in applause rehearsal');};
app.whenReady().then(()=>session.defaultSession.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*']},(_details,done)=>done({cancel:true})));
dialog.showOpenDialog=async()=>({canceled:false,filePaths:[process.env.TPV_QA_FIXTURE]});
dialog.showMessageBox=async()=>({response:0,checkboxChecked:false});
require(process.env.TPV_QA_ENTRY);`);
const env = {
  ...process.env, TPV_QA_PROFILE: await realpath(profile), TPV_QA_REPO: repo, TPV_QA_FIXTURE: fixture,
  TPV_QA_ENTRY: join(stage, 'dist/main/index.cjs'), APPDATA: join(temporary, 'appdata'),
  LOCALAPPDATA: join(temporary, 'localappdata'), XDG_CONFIG_HOME: join(temporary, 'config'),
  XDG_DATA_HOME: join(temporary, 'data'),
};
delete env.ELECTRON_RUN_AS_NODE;
let app;
async function launch() {
  app = await electron.launch({ executablePath: require('electron'), args: [bootstrap, `--user-data-dir=${profile}`, '--mute-audio'], cwd: repo, env });
  assert.equal(await realpath(await app.evaluate(({ app }) => app.getPath('userData'))), await realpath(profile));
  const host = await waitForHostWindow(app);
  await host.waitForFunction(() => !!window.tpv?.getState);
  return host;
}

try {
  await viteBuild({ configFile: false, root: repo, base: './', logLevel: 'error',
    build: { outDir: join(stage, 'dist/ui'), emptyOutDir: true,
      rollupOptions: { input: { host: join(repo, 'src/renderer/index.html'), display: join(repo, 'src/display/index.html'), singer: join(repo, 'src/remote/index.html') } } } });
  await Promise.all(['main', 'preload'].map(name => bundle({
    entryPoints: [join(repo, `src/${name}/index.ts`)], outfile: join(stage, `dist/${name}/index.cjs`),
    bundle: true, platform: 'node', format: 'cjs', target: 'node24', external: ['electron'],
  })));
  let host = await launch();
  await host.getByRole('button', { name: 'Preferences', exact: true }).click();
  await host.locator('summary').filter({ hasText: /^Audio & Display$/ }).click();
  const applauseVolume = host.getByRole('slider', { name: 'Applause Volume' });
  assert.equal(await applauseVolume.inputValue(), '75');
  await applauseVolume.fill('65');
  assert.equal(await applauseVolume.inputValue(), '65');
  await host.getByRole('button', { name: 'Save preferences', exact: true }).click();
  await waitForHostCondition(host, async () => (await window.tpv.getSettings()).settings.applauseVolume === .65);
  const send = async command => {
    const outcome = await host.evaluate(value => window.tpv.command(value), command);
    assert.equal(outcome.ok, true, JSON.stringify(outcome));
  };
  await host.evaluate(() => window.tpv.importFiles('files'));
  await waitForHostCondition(host, async () => (await window.tpv.imports.status())?.phase === 'completed');
  await send({ type: 'addSinger', singer: { id: 'qa-lead', name: 'QA Lead' } });
  const current = await host.evaluate(() => window.tpv.getState());
  const version = current.versions[0];
  assert.ok(version);
  await send({ type: 'request', requestId: 'qa-request', singerId: 'qa-lead', versionId: version.id });
  const queued = await host.evaluate(() => window.tpv.getState());
  const account = state => state.points.accounts.find(row => row.singerId === 'qa-lead');
  assert.equal(account(queued).points, 36);
  assert.equal(account(queued).credits, 3);
  await send({ type: 'addSinger', singer: { id: 'qa-partner', name: 'QA Partner' } });
  await host.getByRole('listbox', { name: 'Songs' }).getByRole('option').first().click({ button: 'right' });
  await host.getByRole('menuitem', { name: 'Edit Metadata', exact: true }).click();
  const metadata = host.getByRole('dialog', { name: 'Edit song details', exact: true });
  await metadata.getByRole('checkbox', { name: 'Duet', exact: true }).check();
  await metadata.getByRole('button', { name: 'Save details', exact: true }).click();
  await waitForHostCondition(host, async () => (await window.tpv.getState()).versions[0].isDuet === true);
  await host.locator('[data-queue-list] [role="option"]').first().click({ button: 'right' });
  await host.getByRole('menuitem', { name: 'Edit track or singer…', exact: true }).click();
  const editor = host.getByRole('dialog', { name: 'Edit Queued Request', exact: true });
  await editor.getByLabel('Duet partner (optional)').selectOption('qa-partner');
  await editor.getByRole('button', { name: 'Save request', exact: true }).click();
  await waitForHostCondition(host, async () => (await window.tpv.getState()).requests[0].coSingerId === 'qa-partner');
  const duet = await host.evaluate(() => window.tpv.getState());
  assert.equal(account(duet).points, 50);
  assert.equal(duet.points.accounts.find(row => row.singerId === 'qa-partner').points, 14);
  const started = await host.evaluate(() => window.tpv.playPause());
  assert.equal(started.ok, true, JSON.stringify(started));
  await waitForHostCondition(host, async () => (await window.tpv.getTimeline()).position > 0.15);
  const baseline = await host.evaluate(() => window.tpv.getState());
  const singer = app.windows().find(page => /\/display\/index\.html$/.test(page.url()));
  assert.ok(singer);
  const badge = singer.locator('#applause-overlay .applause-badge');
  await singer.emulateMedia({ reducedMotion: 'no-preference' });
  await singer.evaluate(() => {
    window.applauseCueCount = 0;
    const target = document.querySelector('#applause-overlay');
    new MutationObserver(changes => {
      for (const change of changes) window.applauseCueCount += change.addedNodes.length;
    }).observe(target, { childList: true });
  });
  assert.equal(await badge.count(), 0);
  await host.getByRole('button', { name: 'Applause', exact: true }).click();
  await badge.waitFor();
  assert.equal(await badge.innerText(), '👏 Applause');
  assert.equal(await badge.evaluate(element => getComputedStyle(element).animationName), 'applause-enter');
  assert.equal(await badge.evaluate(element => getComputedStyle(element, '::before').animationName), 'applause-sway');
  const sample = await singer.locator('#applause-overlay').evaluate(element => {
    const rect = element.getBoundingClientRect();
    return { x: (rect.right - 6) / innerWidth, y: (rect.top + rect.height / 2) / innerHeight };
  });
  await waitForHostCondition(host, async ({ x, y }) => {
    const frame = await window.tpv.singerScreens.preview();
    if (!frame) return false;
    const image = new Image();
    image.src = frame.image;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 1;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(image, Math.floor(x * image.naturalWidth), Math.floor(y * image.naturalHeight), 1, 1, 0, 0, 1, 1);
    const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
    return r >= 15 && r < 50 && g < 35 && b >= 25 && b < 85;
  }, sample, { timeout: 2200 });
  await waitForHostCondition(host, async () => (await window.tpv.getState()).points.accounts.find(row => row.singerId === 'qa-lead').points === 60);
  await singer.emulateMedia({ reducedMotion: 'reduce' });
  const results = await host.evaluate(async () => Promise.all([
    window.tpv.applause.trigger(), window.tpv.applause.trigger(), window.tpv.applause.trigger(),
  ]));
  assert.equal(results.filter(result => result.ok).length, 2, JSON.stringify(results));
  assert.match(results.find(result => !result.ok).error, /Three applause/);
  await singer.waitForFunction(() => window.applauseCueCount >= 3);
  assert.equal(await singer.evaluate(() => window.applauseCueCount), 3, 'Only accepted applauses should show a cue.');
  assert.equal(await badge.count(), 1, 'Rapid applause replaces the previous cue.');
  assert.equal(await badge.evaluate(element => getComputedStyle(element).animationName), 'none');
  assert.equal(await badge.evaluate(element => getComputedStyle(element, '::before').content), 'none');
  const after = await host.evaluate(() => window.tpv.getState());
  assert.equal(after.playback.generationId, baseline.playback.generationId);
  assert.equal(account(after).points, 100);
  assert.equal(after.points.accounts.find(row => row.singerId === 'qa-partner').points, 64);
  assert.equal(account(after).credits, 3);
  await badge.waitFor({ state: 'detached' });
  // Wait for the first three real recordings to finish, then exercise all six
  // in the actual file:// singer renderer, including the eleven-second clip.
  await new Promise(resolve => setTimeout(resolve, 9800));
  const remaining = await host.evaluate(async () => Promise.all([
    window.tpv.applause.trigger(), window.tpv.applause.trigger(), window.tpv.applause.trigger(),
  ]));
  assert.equal(remaining.filter(result => result.ok).length, 3, JSON.stringify(remaining));
  const allClips = await host.evaluate(() => window.tpv.getState());
  assert.equal(account(allClips).points, 115);
  assert.equal(allClips.points.accounts.find(row => row.singerId === 'qa-partner').points, 79);
  await app.close();
  app = undefined;
  host = await launch();
  const restored = await host.evaluate(() => window.tpv.getState());
  assert.equal(await host.evaluate(async () => (await window.tpv.getSettings()).settings.applauseVolume), .65);
  assert.equal(restored.playback.status, 'paused');
  assert.equal(account(restored).points, 115);
  assert.equal(restored.points.accounts.find(row => row.singerId === 'qa-partner').points, 79);
  assert.equal(account(restored).credits, 3);
  await host.evaluate(() => window.tpv.saveSettings({ applauseEnabled: false }));
  assert.equal((await host.evaluate(() => window.tpv.applause.trigger())).ok, false);
  await host.evaluate(() => window.tpv.saveSettings({ applauseEnabled: true }));
  assert.equal((await host.evaluate(() => window.tpv.applause.trigger())).ok, true);
  const hiddenDisplay = app.windows().find(page => /\/display\/index\.html$/.test(page.url()));
  assert.ok(hiddenDisplay);
  await hiddenDisplay.locator('.applause-badge').waitFor();
  assert.equal(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()
    .find(window => window.webContents.getURL().includes('/display/')).isVisible()), false);
  assert.equal(account(await host.evaluate(() => window.tpv.getState())).points, 115);
  console.log('PASS: all six recordings played over synthetic video. Applause cues reached captured preview, respected reduced motion, expired, coalesced, and followed the audio limit. Applause Volume defaulted to 75% and a saved 65% survived paused restart with the display hidden and awards intact. Audio muted.');
} finally {
  if (app) await app.close().catch(() => {});
  const actual = await realpath(temporary);
  if (dirname(actual) !== parent || !actual.startsWith(parent + sep) || !actual.split(sep).at(-1)?.startsWith('tpv-applause-ui-'))
    throw new Error('Unsafe applause rehearsal cleanup path.');
  await rm(actual, { recursive: true, force: true, maxRetries: 10, retryDelay: 250 });
}
