// Disposable Windows Electron rehearsal. Build the app first with npm run build.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { waitForHostCondition } from './wait-for-host-condition.mjs';
import { waitForHostWindow } from './wait-for-host-window.mjs';

const repository = await realpath(resolve('.'));
const require = createRequire(join(repository, 'package.json'));
const { _electron: electron } = require('playwright-core');
const tempRoot = await realpath(tmpdir()), temporary = await mkdtemp(join(tempRoot, 'karabooth-workspace-'));
const profile = join(temporary, 'profile'), exported = join(temporary, 'karaoke-config.json');
const fixture = join(temporary, 'QA Artist - Zoom Track.mp4');
let app;
try {
  await mkdir(profile);
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=black:s=320x180:r=10',
    '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo', '-t', '30', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', fixture], { windowsHide: true, timeout: 30000 });
  const canonicalProfile = await realpath(profile);
  const bootstrap = join(temporary, 'bootstrap.cjs');
  await writeFile(bootstrap, `const {app,dialog,session,shell}=require('electron');
app.setAppPath(process.env.TPV_QA_REPO);
app.setPath('userData',process.env.TPV_QA_PROFILE);
globalThis.fetch=async()=>{throw Error('Network disabled for workspace QA');};
app.whenReady().then(()=>session.defaultSession.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*']},(_details,done)=>done({cancel:true})));
dialog.showOpenDialog=async()=>({canceled:false,filePaths:[process.env.TPV_QA_FIXTURE]});
dialog.showSaveDialog=async()=>({canceled:false,filePath:process.env.TPV_QA_EXPORT});
dialog.showMessageBox=async()=>({response:0});
shell.showItemInFolder=path=>{globalThis.tpvRevealed=path;};
require(process.env.TPV_QA_ENTRY);`);
  const env = { ...process.env, TPV_QA_REPO: repository, TPV_QA_PROFILE: canonicalProfile, TPV_QA_EXPORT: exported, TPV_QA_FIXTURE: fixture,
    TPV_QA_ENTRY: join(repository, 'dist/main/index.cjs'), APPDATA: join(temporary, 'appdata'), LOCALAPPDATA: join(temporary, 'local'), XDG_CONFIG_HOME: join(temporary, 'linux') };
  delete env.ELECTRON_RUN_AS_NODE;
  const launch = async () => {
    app = await electron.launch({ executablePath: require('electron'), args: [bootstrap, '--mute-audio'], env, cwd: repository });
    assert.equal(await realpath(await app.evaluate(({ app }) => app.getPath('userData'))), canonicalProfile);
    return waitForHostWindow(app);
  };
  const clickMenu = async (menu, label) => app.evaluate(({ Menu, BrowserWindow }, { menu, label }) => {
    const item = Menu.getApplicationMenu()?.items.find(item => item.label === menu)?.submenu?.items.find(item => item.label === label);
    if (!item?.enabled) throw Error(`Missing enabled menu item ${menu} → ${label}`);
    item.click({}, BrowserWindow.getFocusedWindow(), {});
  }, { menu, label });
  const verifyZoom = async (page, percent) => {
    await waitForHostCondition(page, async expected => (await window.tpv.getSettings()).settings.hostZoom === expected, percent);
    const zoom = await app.evaluate(({ BrowserWindow }) => {
      const windows = BrowserWindow.getAllWindows();
      const readZoom = surface => {
        const window = windows.find(window => window.webContents.getURL().includes('/' + surface + '/'));
        return window && Math.round(window.webContents.getZoomFactor() * 100);
      };
      return { host: readZoom('renderer'), singer: readZoom('display') };
    });
    assert.equal(zoom.host, percent);
    assert.equal(zoom.singer, 100, 'Host zoom must stay independent from the singer display.');
  };
  const assertTransportVisible = async page => {
    const geometry = await page.evaluate(() => {
      const transport = document.querySelector('.transport');
      const play = transport.querySelector('button[aria-label="Play/Pause"]');
      const slider = transport.querySelector('input[aria-label="Global Volume"]');
      const fits = element => {
        const { top, right, bottom, left } = element.getBoundingClientRect();
        return top >= -1 && left >= -1 && bottom <= innerHeight + 1 && right <= innerWidth + 1 &&
          element.contains(document.elementFromPoint((left + right) / 2, (top + bottom) / 2));
      };
      const box = transport.getBoundingClientRect();
      return { width: innerWidth, height: innerHeight, appHeight: document.querySelector('.app').scrollHeight,
        top: box.top, bottom: box.bottom, play: fits(play), volume: fits(slider) };
    });
    assert.ok(geometry.top >= -1 && Math.abs(geometry.bottom - geometry.height) <= 1 && geometry.play && geometry.volume,
      'The transport and controls must fit at the bottom of the host viewport: ' + JSON.stringify(geometry));
  };
  let host = await launch();
  const setup = host.getByRole('dialog', { name: 'Set up KaraBooth' });
  await setup.getByLabel('DJ or brand name').fill('QA Karaoke Collective');
  await setup.getByLabel('Host handle').fill('qa-karaoke');
  await setup.getByRole('button', { name: 'Continue' }).click();
  await setup.waitFor({ state: 'detached' });
  assert.equal(await host.evaluate(async () => (await window.tpv.internetSessions.status()).suggestedSlug), 'qa-karaoke');
  await clickMenu('View', 'Zoom In');
  await verifyZoom(host, 110);
  await clickMenu('File', 'Export Current Configuration…');
  await waitForHostCondition(host, async () => (await window.tpv.getSettings()).settings.hostZoom === 110);
  const bundle = JSON.parse(await readFile(exported, 'utf8'));
  assert.equal(bundle.preferences.hostZoom, 110);
  assert.equal(bundle.preferences.hostHandle, 'qa-karaoke');
  await host.getByRole('button', { name: 'Preferences', exact: true }).click();
  await host.locator('summary').filter({ hasText: /^Configuration Files$/ }).click();
  await host.getByRole('button', { name: 'Show Diagnostic Log in File Manager' }).click();
  assert.equal(await app.evaluate(() => globalThis.tpvRevealed), join(canonicalProfile, 'karabooth.log'));
  assert.match(await readFile(join(canonicalProfile, 'karabooth.log'), 'utf8'), /"event":"startup"/);
  await app.close(); app = undefined;
  host = await launch();
  await verifyZoom(host, 110);
  assert.equal(await host.getByRole('dialog', { name: 'Set up KaraBooth' }).count(), 0);
  await clickMenu('View', 'Reset Zoom');
  await verifyZoom(host, 100);
  await host.evaluate(async () => {
    await window.tpv.saveSettings({ librarySourceFilters: ['local'], autoStartQueued: false });
    await window.tpv.importFiles('files');
  });
  const song = host.getByRole('listbox', { name: 'Songs', exact: true }).getByRole('option').filter({ hasText: 'Zoom Track' });
  await song.waitFor();
  const titleSize = await song.locator('.song-option__title strong').evaluate(element => getComputedStyle(element).fontSize);
  const artistSize = await song.getByRole('button', { name: 'Browse songs by QA Artist' }).evaluate(element => getComputedStyle(element).fontSize);
  assert.equal(artistSize, titleSize, 'Artist links should use the same font size as song titles.');
  await host.evaluate(async () => {
    const { versions } = await window.tpv.getState();
    const queued = await window.tpv.command({ type: 'request', requestId: 'zoom-fixture', singerId: null, versionId: versions[0].id });
    if (!queued.ok) throw Error(queued.error);
    const started = await window.tpv.playPause();
    if (!started.ok) throw Error(started.error);
  });
  await waitForHostCondition(host, async () => (await window.tpv.getTimeline()).seekable);
  assert.equal((await host.evaluate(() => window.tpv.playPause())).ok, true);
  await waitForHostCondition(host, async () => (await window.tpv.getState()).playback?.status === 'paused');
  for (const percent of [110, 120, 130, 140]) {
    await clickMenu('View', 'Zoom In');
    await verifyZoom(host, percent);
  }
  for (const { width, height } of [{ width: 1680, height: 850 }, { width: 1120, height: 720 }, { width: 780, height: 600 }]) {
    const contentSize = await app.evaluate(({ BrowserWindow }, size) => {
      const window = BrowserWindow.getAllWindows().find(window => window.webContents.getURL().includes('/renderer/'));
      window.setSize(size.width, size.height);
      return window.getContentSize();
    }, { width, height });
    await waitForHostCondition(host, ([width, height]) =>
      Math.abs(innerWidth - width / 1.4) < 3 && Math.abs(innerHeight - height / 1.4) < 3, contentSize);
    for (const workspace of ['Library', 'Sources']) {
      await host.getByRole('button', { name: workspace, exact: true }).click();
      await host.getByRole('heading', { name: workspace === 'Library' ? /^Song Library/ : /^Sources$/ }).waitFor();
      await assertTransportVisible(host);
      await host.evaluate(() => {
        const workspace = document.querySelector('.app');
        workspace.scrollTop = workspace.scrollHeight;
        const panel = document.querySelector('.main-panel');
        panel.scrollTop = panel.scrollHeight;
      });
      await assertTransportVisible(host);
      await host.evaluate(() => { document.querySelector('.app').scrollTop = 0; });
    }
  }
  await clickMenu('View', 'Reset Zoom');
  await verifyZoom(host, 100);
  console.log('PASS: saved host zoom stays independent of the singer display; the Library and Sources transport fits at 140% down to the minimum native window size; Artist and Title use the same font size.');
} finally {
  await app?.close();
  if (dirname(await realpath(temporary)) === tempRoot) await rm(temporary, { recursive: true, force: true, maxRetries: 3 });
}
