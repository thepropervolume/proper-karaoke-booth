// Exercise native menu callbacks in Electron with no real show, media, or network.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { waitForHostCondition } from './wait-for-host-condition.mjs';
import { waitForHostWindow } from './wait-for-host-window.mjs';

const repo = await realpath(resolve(dirname(fileURLToPath(import.meta.url)), '..'));
const require = createRequire(join(repo, 'package.json'));
const { _electron: electron } = require('playwright-core');
const root = await realpath(tmpdir()), temp = await mkdtemp(join(root, 'tpv-application-menu-'));
const profile = join(temp, 'profile'), bootstrap = join(temp, 'bootstrap.cjs');
await mkdir(profile);
await writeFile(join(profile, 'settings.json'), JSON.stringify({ sharedCatalogEnabled: false, youtubeSearchEnabled: false, autoBumper: false,
  bumperOnLaunch: false, autoAdvance: false }));
await writeFile(bootstrap, `
const { app, dialog, shell } = require('electron');
const { realpathSync } = require('node:fs');
app.setPath('userData', process.env.TPV_MENU_QA_PROFILE);
app.setAppPath(process.env.TPV_MENU_QA_REPO);
if (realpathSync(app.getPath('userData')) !== realpathSync(process.env.TPV_MENU_QA_PROFILE)) throw Error('Unsafe menu QA profile.');
globalThis.menuQa = { dialogs: [], external: [], about: [] };
globalThis.fetch = async () => new Response('QA offline', { status: 503 });
shell.openExternal = async (url) => { menuQa.external.push(url); };
dialog.showOpenDialog = async (window, options) => { menuQa.dialogs.push(options.title); return { canceled: true, filePaths: [] }; };
dialog.showMessageBox = async (window, options) => {
  if (options?.title?.startsWith('About ')) {
    menuQa.about.push({ title: options.title, name: options.message, detail: options.detail, buttons: options.buttons,
      iconEmpty: options.icon.isEmpty(), parent: window.webContents.getURL(), defaultId: options.defaultId, cancelId: options.cancelId });
    const response = await new Promise(resolve => {
      menuQa.dismissAbout = (choice = 0) => { delete menuQa.dismissAbout; resolve(choice); };
    });
    return { response, checkboxChecked: false };
  }
  return { response: 0, checkboxChecked: false };
};
require(process.env.TPV_MENU_QA_ENTRY);`);
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('TPV_') && key !== 'ELECTRON_RUN_AS_NODE'));
Object.assign(env, { TPV_MENU_QA_PROFILE: profile, TPV_MENU_QA_REPO: repo, TPV_MENU_QA_ENTRY: join(repo, 'dist/main/index.cjs'),
  APPDATA: join(temp, 'appdata'), LOCALAPPDATA: join(temp, 'localappdata'), XDG_CONFIG_HOME: join(temp, 'config'), XDG_DATA_HOME: join(temp, 'data') });
const args = [bootstrap, `--user-data-dir=${profile}`, '--mute-audio', '--disable-background-networking'];
if (process.env.TPV_TEST_NO_SANDBOX === '1') args.push('--no-sandbox');
let app, phase = 'launch';
try {
  app = await electron.launch({ executablePath: require('electron'), args, cwd: repo, env });
  assert.equal(await realpath(await app.evaluate(({ app }) => app.getPath('userData'))), await realpath(profile));
  const host = await waitForHostWindow(app);
  const check = (predicate, arg) => waitForHostCondition(app, predicate, arg);
  const windowState = (path, full) => check(({ BrowserWindow }, { path, full }) => BrowserWindow.getAllWindows().some(window =>
    window.webContents.getURL().includes(path) && window.isVisible() && window.isFullScreen() === full), { path, full });
  const click = (labels, enabled = true) => check(({ Menu, BrowserWindow }, { labels, enabled }) => {
    let menu = Menu.getApplicationMenu(), item;
    for (const label of labels) {
      item = menu?.items.find(value => value.label === label);
      if (!item) throw Error(`Menu is missing ${labels.join(' → ')}`);
      menu = item.submenu;
    }
    if (item.enabled !== enabled) return false;
    if (enabled) item.click(item, BrowserWindow.getFocusedWindow(), {});
    return true;
  }, { labels, enabled });

  const menuChecked = (label, checked) => check(({ Menu }, { label, checked }) =>
    Menu.getApplicationMenu().items.find(item => item.label === 'Window').submenu.items
      .find(item => item.label === label)?.checked === checked, { label, checked });
  phase = 'event logs';
  await menuChecked('Show Event Logs', false);
  const pendingLogs = app.waitForEvent('window', { predicate: page => page !== host });
  await click(['Help', 'View Logs']);
  const logWindow = await pendingLogs;
  await logWindow.getByRole('heading', { name: 'Event Logs', exact: true }).waitFor();
  await logWindow.getByText('KaraBooth started.', { exact: false }).waitFor();
  assert.equal(await logWindow.evaluate(() => typeof window.tpv), 'undefined');
  await menuChecked('Show Event Logs', true);
  await click(['Window', 'Show Event Logs']);
  await menuChecked('Show Event Logs', false);
  await menuChecked('Open Singer Display', false);

  phase = 'Preferences menu';
  await click(['Playback', 'Play / Pause'], false);
  await click(['Edit', 'Preferences…']);
  const preferences = host.getByRole('dialog', { name: 'Preferences', exact: true });
  await preferences.waitFor();
  await click(['File', 'Import Video…'], false);
  await preferences.getByRole('button', { name: 'Cancel', exact: true }).click();
  for (const [label, title] of [['Import Video…', 'Import karaoke files'], ['Import Folder…', 'Import karaoke folder'],
    ['Import CD+G / LRC / ZIP…', 'Import CD+G, LRC or ZIP']]) {
    phase = label;
    await click(['File', label]);
    await check((_electron, title) => globalThis.menuQa.dialogs.includes(title), title);
    // Picker entry is recorded before its cancellation reaches the renderer.
    await host.evaluate(async () => {
      await window.tpv.getState();
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    });
    await waitForHostCondition(host, () => {
      const button = document.querySelector('button[aria-label="Import Songs"]');
      return !!button && !button.disabled;
    });
  }
  phase = 'Find Song and font';
  await click(['Edit', 'Find Song']);
  await waitForHostCondition(host, () => document.activeElement?.getAttribute('aria-label') === 'Search library');
  await click(['View', 'Font', 'Serif']);
  await waitForHostCondition(host, async () => (await window.tpv.getSettings()).settings.fontFamily === 'serif');

  phase = 'panels and saved workspace views';
  const panels = ['Window', 'Panels'];
  const panel = (label) => click([...panels, label]);
  const navigation = host.getByRole('navigation', { name: 'Workspace' });
  const library = host.locator('.main-panel');
  const queue = host.locator('.rotation');
  const preview = host.getByRole('region', { name: 'Singer preview', exact: true });
  const playback = host.locator('footer[aria-label="Playback controls"]');
  await panel('Navigation Sidebar');
  await navigation.waitFor({ state: 'hidden' });
  await panel('Library Explorer');
  await library.waitFor({ state: 'hidden' });
  await panel('Song Queue');
  await queue.waitFor({ state: 'hidden' });
  await preview.waitFor();
  assert.equal(await host.locator('.preview-separator').count(), 0);
  await panel('Preview Container');
  await preview.waitFor({ state: 'hidden' });
  await panel('Playback Controls');
  await playback.waitFor({ state: 'hidden' });
  await panel('Save Current View…');
  const views = host.getByRole('dialog', { name: 'Save Current View', exact: true });
  await views.getByLabel('View name').fill('Simple rehearsal');
  await views.getByRole('button', { name: 'Save View', exact: true }).click();
  await views.waitFor({ state: 'hidden' });

  await panel('Reset Visible Panels');
  for (const region of [navigation, library, queue, preview, playback]) await region.waitFor();
  await host.getByRole('button', { name: 'Appearance', exact: true }).click();
  await preferences.getByLabel('Workspace layout', { exact: true }).selectOption({ label: 'Simple rehearsal' });
  await preferences.getByRole('button', { name: 'Save preferences', exact: true }).click();
  await preferences.waitFor({ state: 'hidden' });
  for (const region of [navigation, library, queue, preview, playback]) await region.waitFor({ state: 'hidden' });
  assert.equal(await host.evaluate(async () => (await window.tpv.getSettings()).settings.hostWorkspaceViewName), 'Simple rehearsal');
  await click(['Edit', 'Find Song']);
  await navigation.waitFor(); await library.waitFor();
  await waitForHostCondition(host, () => document.activeElement?.getAttribute('aria-label') === 'Search library');
  await panel('Reset Visible Panels');
  for (const region of [queue, preview, playback]) await region.waitFor();

  phase = 'host and singer fullscreen';
  await click(['Window', 'Toggle Singer Display Full Screen'], false);
  await click(['Window', 'Open Singer Display']);
  await windowState('/display/index.html', false);
  await menuChecked('Open Singer Display', true);
  const singer = app.windows().find(page => page.url().includes('/display/index.html'));
  assert.ok(singer);
  await click(['Window', 'Toggle Singer Display Full Screen']);
  await windowState('/display/index.html', true);
  await windowState('/renderer/index.html', false);
  await click(['Window', 'Toggle Singer Display Full Screen']);
  await windowState('/display/index.html', false);
  await click(['Window', 'Toggle Host Full Screen']);
  await windowState('/renderer/index.html', true);
  await windowState('/display/index.html', false);
  await singer.keyboard.press('F11');
  await singer.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.equal(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(window =>
    window.webContents.getURL().includes('/renderer/index.html')).isFullScreen()), true);
  await click(['Window', 'Show Host Window']);
  await host.keyboard.press('F11');
  await windowState('/renderer/index.html', false);

  phase = 'Help window';
  const openHelp = app.waitForEvent('window', { predicate: page => page !== host && page !== singer });
  await click(['Help', 'Documentation']);
  const help = await openHelp;
  await help.getByRole('heading', { name: 'KaraBooth documentation', exact: true }).waitFor();
  const safe = () => help.evaluate(() => typeof window.tpv === 'undefined' && typeof window.tpvDisplay === 'undefined' &&
    Array.from(document.querySelectorAll('a[href]')).every(link => link.getAttribute('href').startsWith('#')));
  assert.equal(await safe(), true);
  await help.getByRole('navigation', { name: 'Documentation topics' }).getByRole('link', { name: 'Queue Management', exact: true }).click();
  await help.getByRole('heading', { name: 'Queue Management', exact: true }).waitFor();
  assert.equal(await safe(), true);
  await click(['Help', 'Documentation']);
  assert.deepEqual(app.windows().filter(page => page.url().includes('/help/index.html')), [help]);
  assert.equal(await help.getByRole('heading', { name: 'Queue Management', exact: true }).isVisible(), true);
  assert.deepEqual(await app.evaluate(() => globalThis.menuQa.external), []);
  phase = 'About and release notes';
  await click(['Help', 'About']);
  await check(() => !!globalThis.menuQa.dismissAbout);
  await click(['Help', 'About']);
  await click(['Help', 'About The Proper Volume']);
  const aboutDialogs = await app.evaluate(() => globalThis.menuQa.about);
  assert.equal(aboutDialogs.length, 1);
  const { title, name, detail, buttons, iconEmpty, parent } = aboutDialogs[0];
  const version = await host.evaluate(() => window.tpv.getAppVersion());
  assert.equal(title, 'About KaraBooth');
  assert.equal(name, 'KaraBooth');
  assert.equal(detail, `Version ${version}\nPublished by The Proper Volume`);
  assert.deepEqual(buttons, ['OK']);
  assert.equal(iconEmpty, false);
  assert.match(parent, /\/renderer\/index\.html$/);
  await app.evaluate(() => { globalThis.menuQa.dismissAbout(); });

  await click(['Help', 'About The Proper Volume']);
  await check(() => !!globalThis.menuQa.dismissAbout);
  const publisher = await app.evaluate(() => globalThis.menuQa.about.at(-1));
  assert.equal(publisher.title, 'About The Proper Volume');
  assert.equal(publisher.name, 'The Proper Volume');
  assert.match(publisher.detail, /publishes KaraBooth/);
  assert.deepEqual(publisher.buttons, ['Close', 'Visit Website']);
  assert.equal(publisher.defaultId, 0);
  assert.equal(publisher.cancelId, 0);
  assert.equal(publisher.iconEmpty, false);
  assert.equal(publisher.parent, parent);
  await app.evaluate(() => globalThis.menuQa.dismissAbout(0));
  assert.deepEqual(await app.evaluate(() => globalThis.menuQa.external), []);
  await click(['Help', 'About The Proper Volume']);
  await check(() => !!globalThis.menuQa.dismissAbout);
  await app.evaluate(() => globalThis.menuQa.dismissAbout(1));
  await check(() => globalThis.menuQa.external.length === 1);

  await click(['Help', "What's New"]);
  await click(['Help', 'Get KaraBooth for Mobile…']);
  assert.deepEqual(await app.evaluate(() => globalThis.menuQa.external), [
    'https://thepropervolume.com/', 'https://release.thepropervolume.com/booth/latest/RELEASE_NOTES.md',
    'https://release.thepropervolume.com/booth/#mobile',
  ]);
  assert.equal((await host.evaluate(() => window.tpv.getState())).playback, null);
  phase = 'saved view after a restart';
  await host.getByRole('button', { name: 'Appearance', exact: true }).click();
  await preferences.getByLabel('Workspace layout', { exact: true }).selectOption({ label: 'Simple rehearsal' });
  await preferences.getByRole('button', { name: 'Save preferences', exact: true }).click();
  await preferences.waitFor({ state: 'hidden' });
  await app.close();
  app = await electron.launch({ executablePath: require('electron'), args, cwd: repo, env });
  const restarted = await waitForHostWindow(app);
  await waitForHostCondition(restarted, async () => {
    const settings = (await window.tpv.getSettings()).settings;
    return settings.hostWorkspaceViewName === 'Simple rehearsal' && Object.values(settings.hostVisiblePanels).every(visible => !visible);
  });
  await restarted.locator('.app[data-sidebar-hidden][data-library-hidden][data-right-hidden]').waitFor();
  assert.equal(await restarted.locator('.transport').count(), 0);
  assert.equal((await restarted.evaluate(() => window.tpv.getState())).playback, null);
  console.log('Native File, Edit, font, panel toggles, saved views across launch, separate host/singer fullscreen, F11, offline Help, both About dialogs, release notes and the mobile link passed.');
} catch (error) {
  const child = app?.process();
  console.error(`Menu rehearsal failed during ${phase}. Electron exit status: ${child?.exitCode ?? child?.signalCode ?? 'unavailable'}.`);
  throw error;
} finally {
  if (app) await app.close().catch(() => {});
  const actual = await realpath(temp);
  if (dirname(actual) !== root || !actual.startsWith(root + sep) || !actual.split(sep).at(-1)?.startsWith('tpv-application-menu-')) throw Error('Unsafe menu QA cleanup path.');
  await rm(actual, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
