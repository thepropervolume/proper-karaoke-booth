// Native desktop smoke test. Run after npm run build with FFmpeg on PATH.
// Optionally pass the path to an unpacked Windows executable.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { waitForHostCondition } from './wait-for-host-condition.mjs';
import { waitForHostWindow } from './wait-for-host-window.mjs';

const repo = await realpath(resolve(dirname(fileURLToPath(import.meta.url)), '..'));
const require = createRequire(join(repo, 'package.json'));
const { _electron: electron } = require('playwright-core');
const executable = process.argv[2] ? await realpath(process.argv[2]) : undefined;
const entry = executable ? '' : await realpath(join(repo, 'dist/main/index.cjs'));
const root = await realpath(tmpdir());
const temp = await mkdtemp(join(root, 'tpv-singer-queue-smoke-'));
const profile = join(temp, 'profile');
const fixture = join(temp, 'Synthetic Artist - Queue Rehearsal.mp4');
const bootstrap = join(temp, 'bootstrap.cjs');
const labels = {
  open: ['Window', 'Queue Display', 'Open Queue Display'],
  move: ['Window', 'Queue Display', 'Move to Display…'],
  fullscreen: ['Window', 'Queue Display', 'Toggle Full Screen'],
};
const queuePath = '/display/queue.html';
const lyricsPath = '/display/index.html';
const queueOverlay = '#singer-queue';
const venuePreferences = '[data-settings-section="queue-display"]';
const intermissionLabel = 'Show the full queue between songs';
let app;
let step = 'prepare isolated profile and recording';

async function menu(path, expectedEnabled = true) {
  await waitForHostCondition(app, ({ Menu, BrowserWindow }, { path, expectedEnabled }) => {
    let branch = Menu.getApplicationMenu();
    let item;
    for (const label of path) {
      item = branch?.items.find(candidate => candidate.label === label);
      if (!item) throw Error('Missing native menu item ' + path.join(' → '));
      branch = item.submenu;
    }
    if (item.enabled !== expectedEnabled) return false;
    if (expectedEnabled) item.click(item, BrowserWindow.getFocusedWindow(), {});
    return true;
  }, { path, expectedEnabled });
}

async function waitForWindow(path) {
  const deadline = performance.now() + 15_000;
  while (performance.now() < deadline) {
    const page = app.windows().find(window => !window.isClosed() && window.url().includes(path));
    if (page) return page;
    await new Promise(resolve => setTimeout(resolve, 25));
  }
  throw Error('The display window did not load: ' + path);
}

async function enterPreferences(host) {
  await menu(['Edit', 'Preferences…']);
  const preferences = host.getByRole('dialog', { name: 'Preferences', exact: true });
  await preferences.waitFor();
  await preferences.locator('summary').filter({ hasText: /^Displays$/ }).click();
  return preferences;
}

async function launch() {
  const canonicalProfile = await realpath(profile);
  const env = Object.fromEntries(Object.entries(process.env)
    .filter(([key]) => !key.startsWith('TPV_') && key !== 'ELECTRON_RUN_AS_NODE'));
  Object.assign(env, { TPV_QA_QUEUE_PROFILE: canonicalProfile, TPV_QA_QUEUE_ENTRY: entry, TPV_QA_QUEUE_REPO: repo, TPV_QA_QUEUE_FIXTURE: fixture,
    APPDATA: join(temp, 'appdata'), LOCALAPPDATA: join(temp, 'localappdata'), XDG_CONFIG_HOME: join(temp, 'config'), XDG_DATA_HOME: join(temp, 'data') });
  const args = [...(executable ? [] : [bootstrap]), '--user-data-dir=' + canonicalProfile, '--mute-audio', '--disable-background-networking'];
  if (process.env.TPV_TEST_NO_SANDBOX === '1') args.push('--no-sandbox');
  app = await electron.launch({ executablePath: executable ?? require('electron'), args, env, cwd: repo, timeout: 30_000 });
  assert.equal(await realpath(await app.evaluate(({ app }) => app.getPath('userData'))), canonicalProfile);
  assert.equal(await app.evaluate(({ app }) => app.isPackaged), !!executable);
  if (executable) await app.evaluate(({ dialog }, file) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] });
    dialog.showMessageBox = async (_window, options) => ({ response: options.title === 'Move Queue Display' ? 0 : (options.cancelId ?? 0), checkboxChecked: false });
  }, fixture);
  const host = await waitForHostWindow(app);
  await waitForHostCondition(host, async () => !!(await window.tpv.getSettings()).path);
  return host;
}

try {
  await mkdir(profile);
  await writeFile(join(profile, 'settings.json'), JSON.stringify({
    hostHandle: 'queue-display-smoke', sharedCatalogEnabled: false, providerCatalogEnabled: false, youtubeSearchEnabled: false,
    singerScreenEnabled: false, localControlEnabled: false, autoBumper: false, bumperOnLaunch: false, autoAdvance: false, autoStartQueued: false,
    autoApprove: true, masterVolume: 0, pointsEnabled: true, desktopUpdateMode: 'off',
  }));
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-nostdin',
    '-f', 'lavfi', '-i', 'color=c=navy:s=320x180:r=24', '-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=stereo',
    '-t', '24', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-movflags', '+faststart', fixture],
  { stdio: 'pipe', windowsHide: true });
  await writeFile(bootstrap, [
    "const { app, dialog } = require('electron');",
    "const { realpathSync } = require('node:fs');",
    "app.setPath('userData', process.env.TPV_QA_QUEUE_PROFILE);",
    "app.setAppPath(process.env.TPV_QA_QUEUE_REPO);",
    "if (realpathSync(app.getPath('userData')) !== realpathSync(process.env.TPV_QA_QUEUE_PROFILE)) throw Error('Unsafe queue-display profile');",
    "globalThis.fetch = async () => { throw Error('External requests are disabled during queue-display rehearsal.'); };",
    "dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [process.env.TPV_QA_QUEUE_FIXTURE] });",
    "dialog.showMessageBox = async (_window, options) => ({ response: options.buttons ? 0 : (options.cancelId ?? 0), checkboxChecked: false });",
    "require(process.env.TPV_QA_QUEUE_ENTRY);",
  ].join('\n'));

  step = 'configure singer display preferences';
  let host = await launch();
  const preferences = await enterPreferences(host);
  const between = preferences.getByRole('group', { name: 'Between songs', exact: true });
  const venue = preferences.locator(venuePreferences);
  const showBetween = between.getByRole('checkbox', { name: intermissionLabel, exact: true });
  const betweenPoints = between.getByRole('checkbox', { name: 'Show points', exact: true });
  const venuePoints = venue.getByRole('checkbox', { name: 'Show points', exact: true });
  for (const option of [showBetween, betweenPoints, venuePoints,
    between.getByRole('checkbox', { name: 'Show songs sung', exact: true }),
    venue.getByRole('checkbox', { name: 'Show songs sung', exact: true })]) {
    assert.equal(await option.isChecked(), false);
  }
  assert.equal(await betweenPoints.isDisabled(), true);
  assert.equal(await venue.getByRole('button', { name: 'Next Page', exact: true }).isDisabled(), true);
  await venue.getByRole('button', { name: 'Open Queue Display', exact: true }).click();
  await waitForWindow(queuePath);
  await venue.getByRole('button', { name: 'Close Queue Display', exact: true }).click();
  await venue.getByRole('button', { name: 'Open Queue Display', exact: true }).waitFor();
  await showBetween.check();
  await venuePoints.check();
  await preferences.getByRole('button', { name: 'Save preferences', exact: true }).click();
  await preferences.waitFor({ state: 'hidden' });

  step = 'open independent native venue display';
  await menu(labels.move, false);
  await menu(labels.fullscreen, false);
  await menu(labels.open);
  let queue = await waitForWindow(queuePath);
  await queue.getByRole('heading', { name: /singer queue/i }).first().waitFor();
  await waitForHostCondition(app, ({ BrowserWindow }, path) => BrowserWindow.getAllWindows()
    .some(window => window.webContents.getURL().includes(path) && window.isVisible()), queuePath);
  const lyrics = await waitForWindow(lyricsPath);
  await queue.getByRole('heading', { name: 'Ready for the next singer', exact: true }).waitFor();
  assert.equal(await queue.locator('.sq-spotlights, .sq-rotation').count(), 0, 'An empty rotation needs only one message.');
  assert.equal(await queue.evaluate(() => document.querySelectorAll('audio, video').length), 0);
  assert.deepEqual(await queue.evaluate(() => ({ queue: !!window.tpvQueueDisplay, host: !!window.tpv, transport: !!window.tpvDisplay })), { queue: true, host: false, transport: false },
    'The venue display must not have a host or media bridge.');
  const views = await app.evaluate(({ BrowserWindow }, paths) => {
    const windows = BrowserWindow.getAllWindows();
    const queue = windows.find(window => window.webContents.getURL().includes(paths.queuePath));
    const lyrics = windows.find(window => window.webContents.getURL().includes(paths.lyricsPath));
    return { queue: queue.webContents.id, lyrics: lyrics.webContents.id, visible: queue.isVisible(), muted: queue.webContents.isAudioMuted(), size: queue.getSize(), lyricsSize: lyrics.getSize() };
  }, { queuePath, lyricsPath });
  assert.notEqual(views.queue, views.lyrics);
  assert.equal(views.visible, true);
  assert.equal(views.muted, true);
  const resized = await app.evaluate(({ BrowserWindow }, paths) => {
    const windows = BrowserWindow.getAllWindows();
    const queue = windows.find(window => window.webContents.getURL().includes(paths.queuePath));
    const lyrics = windows.find(window => window.webContents.getURL().includes(paths.lyricsPath));
    const [width, height] = queue.getSize();
    const [minWidth, minHeight] = queue.getMinimumSize();
    queue.setSize(Math.max(minWidth, width - 64), Math.max(minHeight, height - 48));
    return { queue: queue.getSize(), lyrics: lyrics.getSize() };
  }, { queuePath, lyricsPath });
  assert.notDeepEqual(resized.queue, views.size);
  assert.deepEqual(resized.lyrics, views.lyricsSize);

  step = 'toggle native fullscreen and exit with Escape';
  await menu(labels.fullscreen);
  await waitForHostCondition(app, ({ BrowserWindow }, path) => BrowserWindow.getAllWindows()
    .some(window => window.webContents.getURL().includes(path) && window.isFullScreen()), queuePath);
  await app.evaluate(({ BrowserWindow }, path) => BrowserWindow.getAllWindows()
    .find(window => window.webContents.getURL().includes(path)).webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' }), queuePath);
  await waitForHostCondition(app, ({ BrowserWindow }, path) => BrowserWindow.getAllWindows()
    .some(window => window.webContents.getURL().includes(path) && !window.isFullScreen()), queuePath);

  step = 'import unprivileged synthetic media and queue two turns';
  await host.evaluate(() => window.tpv.importFiles('files'));
  await waitForHostCondition(host, async () => (await window.tpv.getState()).versions.length === 1);
  await host.evaluate(async () => {
    const state = await window.tpv.getState();
    const versionId = state.versions[0].id;
    for (const command of [
      { type: 'addSinger', singer: { id: 'queue-display-first-singer', name: 'Jordan Queue QA' } },
      { type: 'addSinger', singer: { id: 'queue-display-next-singer', name: 'Jamie Queue QA' } },
      { type: 'addSinger', singer: { id: 'queue-display-unqueued-singer', name: 'Morgan Queue QA' } },
      { type: 'request', requestId: 'queue-display-first-request', singerId: 'queue-display-first-singer', versionId },
      { type: 'request', requestId: 'queue-display-next-request', singerId: 'queue-display-next-singer', versionId },
    ]) {
      const result = await window.tpv.command(command);
      if (!result.ok) throw Error(JSON.stringify(result));
    }
  });
  await queue.getByText('Jamie Queue QA', { exact: true }).first().waitFor();
  assert.match(await queue.locator('body').innerText(), /points/i);
  assert.equal((await host.evaluate(() => window.tpv.getState())).playback, null);
  assert.equal(await lyrics.locator(queueOverlay).isVisible(), false, 'Startup with a queued turn must remain standby.');

  step = 'preserve active and paused lyrics and close venue during playback';
  assert.equal((await host.evaluate(() => window.tpv.playPause())).ok, true);
  await lyrics.waitForFunction(() => { const video = document.querySelector('#video'); return !!video && !video.paused && video.currentTime > 0.2; });
  const generation = (await host.evaluate(() => window.tpv.getState())).playback.generationId;
  assert.equal(await lyrics.locator(queueOverlay).isVisible(), false);
  assert.equal((await host.evaluate(() => window.tpv.playPause())).ok, true);
  await lyrics.waitForFunction(() => document.querySelector('#video')?.paused === true);
  assert.equal(await lyrics.locator(queueOverlay).isVisible(), false);
  const paused = await host.evaluate(() => window.tpv.getState());
  assert.equal(paused.playback.status, 'paused');
  assert.equal(paused.playback.generationId, generation);
  await queue.getByRole('heading', { name: 'Paused', exact: true }).waitFor();

  assert.equal((await host.evaluate(() => window.tpv.playPause())).ok, true);
  let assignedMonitor;
  if (process.platform === 'win32') {
    step = 'reject a native fullscreen collision on the singer monitor';
    await menu(['Window', 'Open Singer Display']);
    await waitForHostCondition(app, ({ BrowserWindow }, path) => BrowserWindow.getAllWindows()
      .some(window => window.webContents.getURL().includes(path) && window.isVisible()), lyricsPath);
    const monitors = await app.evaluate(({ BrowserWindow, screen }, paths) => {
      const windows = BrowserWindow.getAllWindows();
      const lyricsWindow = windows.find(window => window.webContents.getURL().includes(paths.lyricsPath));
      const queueWindow = windows.find(window => window.webContents.getURL().includes(paths.queuePath));
      const singer = screen.getDisplayMatching(lyricsWindow.getBounds());
      const { x, y } = singer.workArea;
      queueWindow.setPosition(x + 20, y + 20);
      return { singer: singer.id, target: screen.getAllDisplays().find(display => display.id !== singer.id)?.id ?? null };
    }, { queuePath, lyricsPath });
    await waitForHostCondition(app, ({ BrowserWindow, screen }, { path, monitor }) => BrowserWindow.getAllWindows()
      .some(window => window.webContents.getURL().includes(path) && screen.getDisplayMatching(window.getBounds()).id === monitor),
    { path: queuePath, monitor: monitors.singer });
    await app.evaluate(({ BrowserWindow }, path) => BrowserWindow.getAllWindows()
      .find(window => window.webContents.getURL().includes(path)).setFullScreen(true), queuePath);
    await waitForHostCondition(app, ({ BrowserWindow }, path) => BrowserWindow.getAllWindows()
      .some(window => window.webContents.getURL().includes(path) && !window.isFullScreen() && !window.isVisible()), queuePath);
    await menu(labels.open);
    await waitForHostCondition(app, ({ BrowserWindow }, path) => BrowserWindow.getAllWindows()
      .some(window => window.webContents.getURL().includes(path) && window.isVisible()), queuePath);
    console.log('Same-monitor native fullscreen was rejected and the queue reopened windowed.');
    if (monitors.target !== null) {
      step = 'move the queue to another Windows monitor';
      await menu(labels.move);
      await waitForHostCondition(app, ({ BrowserWindow, screen }, { paths, monitors }) => {
        const windows = BrowserWindow.getAllWindows();
        const queueWindow = windows.find(window => window.webContents.getURL().includes(paths.queuePath));
        const lyricsWindow = windows.find(window => window.webContents.getURL().includes(paths.lyricsPath));
        return screen.getDisplayMatching(queueWindow.getBounds()).id === monitors.target &&
          screen.getDisplayMatching(lyricsWindow.getBounds()).id === monitors.singer;
      }, { paths: { queuePath, lyricsPath }, monitors });
      assignedMonitor = monitors.target;
      console.log('The native Move to Display menu moved only the queue window.');
    }
  }
  step = 'close the queue display without interrupting playback';
  const before = await lyrics.locator('#video').evaluate(video => video.currentTime);
  await app.evaluate(({ BrowserWindow }, path) => BrowserWindow.getAllWindows().find(window => window.webContents.getURL().includes(path)).close(), queuePath);
  await waitForHostCondition(app, ({ BrowserWindow }, path) => !BrowserWindow.getAllWindows().some(window => window.webContents.getURL().includes(path) && window.isVisible()), queuePath);
  await lyrics.waitForFunction(position => { const video = document.querySelector('#video'); return !video.paused && video.currentTime > position + 0.3; }, before);
  assert.equal((await host.evaluate(() => window.tpv.getState())).playback.generationId, generation);
  assert.equal(await lyrics.locator(queueOverlay).isVisible(), false);

  step = 'confirm the genuine media end enables the full intermission queue';
  await waitForHostCondition(host, async () => (await window.tpv.getTimeline()).seekable === true);
  const duration = (await host.evaluate(() => window.tpv.getTimeline())).duration;
  assert.ok(Number.isFinite(duration) && duration >= 23 && duration < 25);
  assert.equal((await host.evaluate(input => window.tpv.seek(input), { generation, position: duration - 1 })).ok, true);
  await waitForHostCondition(host, async () => {
    const state = await window.tpv.getState();
    return state.playback === null && state.requests.some(request => request.id === 'queue-display-first-request' && request.status === 'completed');
  });
  const intermission = lyrics.locator(queueOverlay);
  await intermission.waitFor();
  await intermission.getByText('Jamie Queue QA', { exact: true }).first().waitFor();
  await intermission.getByRole('heading', { name: 'Next up', exact: true }).waitFor();
  assert.equal(await intermission.locator('.sq-card').count(), 1, 'A ready turn during intermission needs only the next card.');
  assert.equal(await intermission.locator('.sq-rotation, .sq-ready').count(), 0);
  assert.equal(await intermission.locator('.sq-total').count(), 0, 'Venue totals must not publish to the intermission screen.');
  await menu(labels.open);
  queue = await waitForWindow(queuePath);
  if (assignedMonitor !== undefined) await waitForHostCondition(app,
    ({ BrowserWindow, screen }, { path, monitor }) => BrowserWindow.getAllWindows()
      .some(window => window.webContents.getURL().includes(path) && screen.getDisplayMatching(window.getBounds()).id === monitor),
    { path: queuePath, monitor: assignedMonitor });
  await queue.getByText('Jamie Queue QA', { exact: true }).first().waitFor();
  assert.match(await queue.locator('body').innerText(), /points/i);

  step = 'show all venue singers without exposing nonqueued names during intermission';
  const rosterPreferences = await enterPreferences(host);
  await rosterPreferences.locator(venuePreferences).getByRole('combobox').selectOption('all-singers');
  await rosterPreferences.locator(venuePreferences).getByRole('checkbox', { name: 'Show songs sung', exact: true }).check();
  await rosterPreferences.getByRole('button', { name: 'Save preferences', exact: true }).click();
  await rosterPreferences.waitFor({ state: 'hidden' });
  await queue.getByRole('heading', { name: 'All Singers', exact: true }).waitFor();
  await queue.getByText('Morgan Queue QA', { exact: true }).waitFor();
  await queue.locator('.sq-roster-card').filter({ hasText: 'Jordan Queue QA' }).getByText('1 song sung', { exact: true }).waitFor();
  assert.equal(await intermission.getByText('Morgan Queue QA', { exact: true }).count(), 0);
  await intermission.getByText('Jamie Queue QA', { exact: true }).first().waitFor();

  step = 'reopen the disposable profile without reopening the venue display or starting playback';
  await app.close();
  app = undefined;
  host = await launch();
  assert.equal((await host.evaluate(() => window.tpv.getState())).playback, null);
  assert.equal(await app.evaluate(({ BrowserWindow }, path) => BrowserWindow.getAllWindows().some(window => window.webContents.getURL().includes(path)), queuePath), false);
  const reopened = await enterPreferences(host);
  assert.equal(await reopened.getByRole('group', { name: 'Between songs', exact: true }).getByRole('checkbox', { name: intermissionLabel, exact: true }).isChecked(), true);
  assert.equal(await reopened.getByRole('group', { name: 'Between songs', exact: true }).getByRole('checkbox', { name: 'Show points', exact: true }).isChecked(), false);
  assert.equal(await reopened.locator(venuePreferences).getByRole('checkbox', { name: 'Show points', exact: true }).isChecked(), true);
  console.log('Singer Queue Display: native menu, isolated silent window, fullscreen and Escape, detached close, real media completion, independent persisted totals, and the venue-only singer roster passed.');
} catch (error) {
  console.error('Singer Queue Display smoke failed during ' + step + '.');
  throw error;
} finally {
  if (app) await app.close();
  const actual = await realpath(temp);
  if (actual !== temp || dirname(actual) !== root || !actual.split(/[\\/]/).at(-1)?.startsWith('tpv-singer-queue-smoke-')) throw Error('Unsafe rehearsal cleanup path.');
  await rm(actual, { recursive: true, force: true });
}
