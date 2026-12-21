// Run after npm run build. Uses disposable app data and intercepts website opening.
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, realpath, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { createRequire } from 'node:module';
import { waitForHostWindow } from './wait-for-host-window.mjs';

const root = await realpath(resolve('.'));
const require = createRequire(join(root, 'package.json'));
const { _electron } = require('playwright-core');
const tempRoot = await realpath(tmpdir());
const scratch = await realpath(await mkdtemp(join(tempRoot, 'tpv-startup-splash-')));
assert.equal(dirname(scratch), tempRoot);
const bootstrap = join(scratch, 'bootstrap.cjs');
const screenshots = process.argv[2] ? resolve(process.argv[2]) : null;
if (screenshots) await mkdir(screenshots, { recursive: true });

await writeFile(bootstrap, `
const { app, BrowserWindow, nativeTheme, shell } = require('electron');
app.setPath('userData', process.env.TPV_SPLASH_PROFILE);
app.setAppPath(${JSON.stringify(root)});
if (require('node:fs').realpathSync(app.getPath('userData')) !== process.env.TPV_SPLASH_PROFILE) throw Error('Unsafe profile');
nativeTheme.themeSource = 'dark';
globalThis.qaOpened = [];
globalThis.qaHostInactive = false;
globalThis.qaTimes = {};
shell.openExternal = async url => { globalThis.qaOpened.push(url); };
const { showInactive } = BrowserWindow.prototype;
const { show } = BrowserWindow.prototype;
BrowserWindow.prototype.show = function () {
  if (this.webContents.getURL().includes('/splash/')) globalThis.qaTimes.splash = performance.now();
  if (this.webContents.getURL().includes('/renderer/')) globalThis.qaTimes.host ??= performance.now();
  return show.call(this);
};
BrowserWindow.prototype.showInactive = function () {
  if (this.webContents.getURL().includes('/renderer/')) {
    globalThis.qaHostInactive = true;
    globalThis.qaTimes.host ??= performance.now();
  }
  return showInactive.call(this);
};
const ready = new Promise(resolve => { globalThis.qaReleaseHost = resolve; });
const files = require('node:fs/promises');
const { open } = files;
files.open = function (path, ...args) {
  return typeof path === 'string' && path.endsWith('singer-display-logo')
    ? ready.then(() => open(path, ...args)) : open(path, ...args);
};
require(${JSON.stringify(join(root, 'dist/main/index.cjs'))});
`);

async function launch(appearance) {
  const profile = join(scratch, appearance);
  await mkdir(profile);
  await writeFile(join(profile, 'settings.json'), JSON.stringify({
    appearance: appearance === 'system-slow' ? 'system' : appearance, desktopUpdateMode: 'off', providerCatalogEnabled: true, showUnavailableSources: true,
    sharedCatalogEnabled: false, librarySourceFilters: ['sunfly', 'stingray'],
    autoBumper: false, bumperOnLaunch: false,
  }));
  const env = { ...process.env, TPV_SPLASH_PROFILE: profile,
    APPDATA: join(scratch, 'appdata'), LOCALAPPDATA: join(scratch, 'localappdata'),
    XDG_CONFIG_HOME: join(scratch, 'config'), XDG_DATA_HOME: join(scratch, 'data') };
  delete env.ELECTRON_RUN_AS_NODE;
  return _electron.launch({ executablePath: require('electron'), args: [bootstrap, `--user-data-dir=${profile}`, '--mute-audio'], cwd: root, env });
}

async function splashPage(electron) {
  const deadline = performance.now() + 10000;
  while (performance.now() < deadline) {
    const splash = electron.windows().find(page => page.url().includes('/splash/index.html'));
    if (splash) {
      await splash.getByRole('heading', { name: 'KaraBooth' }).waitFor();
      return splash;
    }
    await new Promise(resolve => setTimeout(resolve, 20));
  }
  throw new Error('Startup splash is unavailable.');
}

let electron;
try {
  electron = await launch('day');
  console.log('Opened the disposable Electron profile.');
  const splash = await splashPage(electron);
  console.log('Checking the Day splash and website link.');
  assert.equal(await splash.title(), 'KaraBooth');
  await splash.waitForFunction(() => !!document.documentElement.dataset.theme);
  assert.equal(await splash.locator('html').getAttribute('data-theme'), 'day', 'Saved Day overrides the test system Night theme.');
  await splash.getByText('Professional & Free Karaoke Software', { exact: true }).waitFor();
  await splash.getByText('A Modern Karaoke Hosting Solution', { exact: true }).waitFor();
  assert.equal(await splash.locator('.credit p').textContent(), 'by The Proper Volume');
  assert.equal(await splash.locator('.credit p em').textContent(), 'by');
  const help = splash.getByRole('button', { name: 'About KaraBooth licensing' });
  const tooltip = splash.locator('#license-details');
  const link = splash.getByRole('link', { name: 'Open thepropervolume.com in your browser' });
  await splash.emulateMedia({ reducedMotion: 'reduce' });
  await splash.keyboard.press('Tab');
  assert.ok(await help.evaluate(element => document.activeElement === element));
  await tooltip.waitFor();
  assert.match(await tooltip.textContent(), /Mozilla Public License 2\.0/);
  await splash.keyboard.press('Escape');
  await tooltip.waitFor({ state: 'hidden' });
  await splash.keyboard.press('Tab');
  assert.ok(await link.evaluate(element => document.activeElement === element));
  await splash.keyboard.press('Enter');
  assert.deepEqual(await electron.evaluate(() => globalThis.qaOpened), ['https://thepropervolume.com/']);
  await splash.evaluate(() => { window.open('https://example.invalid/', '_blank'); });
  assert.equal(await electron.evaluate(() => globalThis.qaOpened.length), 1);
  assert.equal(await splash.evaluate(() => typeof window.tpv), 'undefined');
  const handoff = splash.waitForEvent('close', { timeout: 8000 });
  await electron.evaluate(() => globalThis.qaReleaseHost());
  const host = await waitForHostWindow(electron);
  await handoff;
  await host.getByRole('searchbox', { name: 'Search library' }).waitFor();
  assert.ok(await electron.evaluate(() => globalThis.qaHostInactive), 'Website activation preserves browser focus.');
  const timing = await electron.evaluate(() => globalThis.qaTimes);
  assert.ok(timing.host - timing.splash >= 4_980, 'The splash stays visible for the minimum duration.');
  await host.getByRole('button', { name: 'Preferences', exact: true }).click();
  const preferences = host.getByRole('dialog', { name: 'Preferences', exact: true });
  await preferences.waitFor();
  await preferences.getByRole('button', { name: 'Close preferences', exact: true }).focus();
  await host.keyboard.press('Control+f');
  const preferenceSearch = preferences.getByRole('searchbox', { name: 'Search preferences', exact: true });
  assert.ok(await preferenceSearch.evaluate(input => input === document.activeElement));
  await preferenceSearch.fill('Search Sources');
  await preferences.getByRole('group', { name: 'My Sources', exact: true }).waitFor();
  assert.equal(await preferences.getByRole('checkbox', { name: /Sunfly|Stingray|DigiTrax|unavailable sources/i }).count(), 0);
  assert.equal(await preferences.getByRole('checkbox', { name: 'Show Singa in search' }).count(), 1);
  if (screenshots) await host.screenshot({ path: join(screenshots, 'preferences-my-sources-day.png') });
  await preferences.getByRole('button', { name: 'Close preferences', exact: true }).click();
  await host.keyboard.press('Control+f');
  const librarySearch = host.getByRole('searchbox', { name: 'Search library', exact: true });
  assert.ok(await librarySearch.evaluate(input => input === document.activeElement));
  await host.getByRole('button', { name: 'Filter Sources', exact: false }).click();
  assert.equal(await host.getByRole('checkbox', { name: /Sunfly|Stingray/i }).count(), 0);
  await host.keyboard.press('Escape');
  await host.getByRole('button', { name: 'Sources', exact: true }).click();
  const sources = host.locator('.sources-panel');
  await sources.waitFor();
  assert.doesNotMatch(await sources.innerText(), /Sunfly|Stingray|Karaoke On Demand|Developer Profile/);
  assert.equal(await sources.getByRole('button', { name: 'Open Singa in Browser' }).count(), 1);
  assert.equal(await sources.getByLabel('Song share link').count(), 1);
  if (screenshots) await host.screenshot({ path: join(screenshots, 'sources-day.png') });
  await electron.close();

  console.log('Checking the five-second fade with the pointer still over the splash.');
  electron = await launch('night');
  const hoverSplash = await splashPage(electron);
  await electron.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows().find(window => window.webContents.getURL().includes('/splash/'))?.focus();
    globalThis.qaReleaseHost();
  });
  await hoverSplash.mouse.move(90, 90);
  await hoverSplash.waitForFunction(() => document.documentElement.matches(':hover'));
  await hoverSplash.getByText('Workspace ready.', { exact: true }).waitFor();
  if (screenshots) await hoverSplash.screenshot({ path: join(screenshots, 'splash-workspace-ready-night.png') });
  const duringFade = hoverSplash.waitForFunction(() => {
    const main = document.querySelector('main');
    const opacity = Number(getComputedStyle(main).opacity);
    return document.documentElement.dataset.fading === 'true' && opacity < .95 && opacity > .05;
  }, undefined, { timeout: 8000 });
  const hoveredHandoff = hoverSplash.waitForEvent('close', { timeout: 8000 });
  await duringFade;
  await hoveredHandoff;
  const hoverTiming = await electron.evaluate(() => globalThis.qaTimes);
  assert.ok(hoverTiming.host - hoverTiming.splash >= 4980 && hoverTiming.host - hoverTiming.splash < 6500,
    'Pointer hover cannot delay the fixed handoff.');
  await electron.close();

  console.log('Checking timeout before a slow workspace finishes.');
  electron = await launch('system-slow');
  const slowSplash = await splashPage(electron);
  const deadline = Date.now() + 8000;
  while (await electron.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().some(window =>
    window.webContents.getURL().includes('/splash/') && window.isVisible()))) {
    assert.ok(Date.now() < deadline, 'A slow workspace must not leave the splash visible.');
    await new Promise(resolve => setTimeout(resolve, 75));
  }
  assert.equal(slowSplash.isClosed(), false, 'Keep the hidden splash alive until the workspace is ready.');
  assert.equal(await electron.evaluate(() => globalThis.qaTimes.host), undefined);
  await electron.evaluate(() => globalThis.qaReleaseHost());
  await waitForHostWindow(electron);
  await electron.close();

  console.log('Checking Escape on startup in System appearance.');

  electron = await launch('system');
  const systemSplash = await splashPage(electron);
  assert.equal(await systemSplash.locator('html').getAttribute('data-theme'), 'night');
  await electron.evaluate(({ BrowserWindow }) => {
    const window = BrowserWindow.getAllWindows().find(item => item.webContents.getURL().includes('/splash/index.html'));
    window?.setContentSize(320, 240);
  });
  await systemSplash.evaluate(() => { document.documentElement.style.fontSize = '200%'; });
  await systemSplash.waitForFunction(() => window.innerWidth <= 320);
  assert.ok(await systemSplash.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth),
    'The compact splash must fit the window at enlarged text size.');
  const compactLink = systemSplash.getByRole('link', { name: 'Open thepropervolume.com in your browser' });
  await compactLink.focus();
  assert.ok(await compactLink.evaluate(element => {
    const bounds = element.getBoundingClientRect();
    return bounds.top >= 0 && bounds.bottom <= window.innerHeight;
  }), 'Keyboard users can reach and scroll to the website.');
  const quit = electron.waitForEvent('close', { timeout: 8000 });
  await systemSplash.keyboard.press('Escape').catch(error => {
    if (!/Target page, context or browser has been closed/.test(String(error))) throw error;
  });
  await quit;
  electron = undefined;
  console.log('PASS: Splash timing, hover-independent fade, Day/Night/System themes, accessible licensing and link, compact reflow, early Quit, preference search focus and playable source visibility.');
} finally {
  await electron?.close().catch(() => {});
  await rm(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
