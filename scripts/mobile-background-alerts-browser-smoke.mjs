/** Actual integrated Account settings with a disposable native bridge and no external traffic. */
import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import { chromium } from 'playwright-core';

const EMPTY_SONGBOOK = {
  format: 1, playlists: [], history: [], preferences: [], favoriteArtists: [], spotifyArtists: [], favoriteRooms: [],
  visibility: { publicProfile: false, artists: false, history: false, playlists: [] },
};
const origin = 'https://queue.thepropervolume.com', root = resolve('dist/mobile'), evidence = resolve('release/background-push-browser');
const first = 'a'.repeat(43), replacement = 'b'.repeat(43), rotated = 'c'.repeat(43), owner = 'd'.repeat(64), newOwner = 'e'.repeat(64);
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png',
  '.webp': 'image/webp', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.woff': 'font/woff' };
await mkdir(evidence, { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.TPV_CHROME ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true });
try {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
  await context.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin || !url.pathname.startsWith('/app/')) return route.abort();
    const asset = resolve(root, url.pathname === '/app/' ? 'index.html' : url.pathname.slice('/app/'.length));
    assert(asset.startsWith(root + sep));
    try { return route.fulfill({ body: await readFile(asset), contentType: mime[extname(asset)] ?? 'application/octet-stream' }); }
    catch { return route.fulfill({ status: 404 }); }
  });
  await context.addInitScript(({ first, rotated, replacement, owner, newOwner, data }) => {
    localStorage.setItem('tpv-mobile-account-session', first);
    localStorage.setItem('tpv-mobile-welcome-complete', 'yes');
    let permission = 'prompt', sequence = 0, nativeBackEnabled = false;
    const listeners = new Map(), calls = [];
    window.fixtureCalls = calls;
    window.fixturePushConfigured = false;
    const header = (name, methods, callbacks = []) => ({ name, methods: [
      ...methods.map(name => ({ name, rtype: 'promise' })), ...callbacks.map(name => ({ name, rtype: 'callback' })),
    ] });
    window.CapacitorCustomPlatform = { name: 'android' };
    window.Capacitor = {
      PluginHeaders: [
        header('TPVBackgroundPush', ['status']),
        header('PushNotifications', ['checkPermissions', 'requestPermissions', 'register', 'unregister', 'createChannel', 'removeListener'], ['addListener']),
        header('App', ['getState', 'getLaunchUrl', 'removeListener', 'toggleBackButtonHandler'], ['addListener']),
        header('SystemBars', ['setStyle']),
        header('LocalNotifications', ['checkPermissions', 'requestPermissions', 'areEnabled', 'schedule']),
        header('CapacitorHttp', ['request']),
      ],
      async nativePromise(plugin, method, options) {
        if (plugin === 'App') {
          if (method === 'getState') return { isActive: true };
          if (method === 'getLaunchUrl') return undefined;
          if (method === 'toggleBackButtonHandler') { nativeBackEnabled = options.enabled; return {}; }
        }
        if (method === 'removeListener') { listeners.delete(options.callbackId); return; }
        if (plugin === 'TPVBackgroundPush') {
          calls.push({ action: 'native-config' });
          return { configured: window.fixturePushConfigured };
        }
        if (plugin === 'LocalNotifications') {
          if (method === 'areEnabled') return { value: true };
          if (method.endsWith('Permissions')) return { display: 'granted' };
          return {};
        }
        if (plugin === 'SystemBars') return {};
        if (plugin === 'CapacitorHttp') {
          const action = new URL(options.url).pathname.replace('/v1/mobile/account/', '');
          const token = Object.entries(options.headers ?? {}).find(([name]) => name.toLowerCase() === 'authorization')?.[1];
          const key = token === 'Bearer ' + replacement ? newOwner : owner;
          const signed = [first, rotated, replacement].some(current => 'Bearer ' + current === token);
          const reply = (status, data) => ({ status, data });
          if (action === 'session' && signed) return reply(200, { account: { name: 'Taylor Test', email: 'fixture@example.test' } });
          if (action === 'profile' && signed) return reply(200, { profile: { pronouns: '', bio: 'Karaoke fan', avatar: null } });
          if (action === 'songbook' && signed) return reply(200, {
            revision: 0, data, publicSlug: null, publicPlaylists: [], receiptHistoryStartRevision: 0, ownerKey: key,
          });
          if (action === 'spotify/v2/status') return reply(200, { enabled: false, saved: null });
          if (action === 'status') return reply(200, { enabled: true, capabilities: { songbook: true } });
          if (action === 'push/status' && signed) return reply(200, { enabled: true, platforms: ['android'], ownerKey: key });
          if (action === 'push/register' && signed) {
            calls.push({ action, token, owner: options.data.ownerKey });
            return reply(options.data.ownerKey === key ? 200 : 400, { ok: true });
          }
          if (action === 'push/unregister' && signed) { calls.push({ action, token }); return reply(200, { ok: true }); }
          if (action.startsWith('/v1/mobile/')) return reply(200, { rooms: [], items: [], nextOffset: null });
          return reply(404, { error: 'FIXTURE_UNAVAILABLE' });
        }
        calls.push({ action: plugin + ':' + method });
        if (method === 'checkPermissions') return { receive: permission };
        if (method === 'requestPermissions') { permission = 'granted'; return { receive: permission }; }
        if (method === 'register') queueMicrotask(() => {
          for (const { event, cb } of listeners.values()) if (event === 'registration') cb({ value: 'FixtureDeviceToken1234567890' });
        });
      },
      nativeCallback(_plugin, _method, options, cb) {
        const id = String(++sequence);
        listeners.set(id, { event: options.eventName, cb });
        return Promise.resolve(id);
      },
    };
    Object.assign(window, {
      fixtureBackEnabled: () => nativeBackEnabled,
      fixtureAndroidBack: () => {
        if (!nativeBackEnabled) return false;
        for (const { event, cb } of listeners.values()) if (event === 'backButton') cb({ canGoBack: true });
        document.dispatchEvent(new Event('backbutton'));
        return true;
      },
    });
  }, { first, rotated, replacement, owner, newOwner, data: EMPTY_SONGBOOK });
  const page = await context.newPage(), errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(origin + '/app/?rooms=1#view=profile');
  await page.getByRole('heading', { name: 'Taylor Test', exact: true }).waitFor();
  assert.equal(await page.evaluate(() => window.fixtureBackEnabled()), false);
  await page.getByText('Notifications', { exact: true }).click();
  await page.getByRole('heading', { name: 'Notifications', exact: true }).waitFor();
  await page.waitForFunction(() => window.fixtureBackEnabled());
  assert.equal(await page.evaluate(() => window.fixtureAndroidBack()), true);
  await page.getByRole('heading', { name: 'Notifications', exact: true }).waitFor({ state: 'hidden' });
  await page.waitForFunction(() => !window.fixtureBackEnabled());
  await page.waitForFunction(() => document.activeElement?.textContent?.trim() === 'Notifications');
  assert.equal(await page.evaluate(() => window.fixtureAndroidBack()), false);
  await page.getByText('Notification Settings', { exact: true }).click();
  const control = page.getByRole('region', { name: 'Background alerts' });
  const enable = control.getByRole('button', { name: 'Enable Background Alerts' });
  const calls = () => page.evaluate(() => window.fixtureCalls);
  await page.waitForFunction(() => window.fixtureCalls.some(call => call.action === 'native-config'));
  await control.waitFor({ state: 'hidden' });
  assert.ok(!(await calls()).some(call => call.action === 'PushNotifications:requestPermissions' || call.action === 'push/register'));
  await page.evaluate(() => { window.fixturePushConfigured = true; window.dispatchEvent(new Event('online')); });
  await enable.waitFor();
  await control.scrollIntoViewIfNeeded();
  await enable.scrollIntoViewIfNeeded();
  await page.screenshot({ path: resolve(evidence, 'background-room-alerts-integrated-390.png') });
  assert.ok(!(await calls()).some(call => call.action === 'push/register'));
  // A server write followed by failed device persistence must be withdrawn.
  await page.evaluate(() => {
    const original = Storage.prototype.setItem;
    window.fixtureRestoreStorage = () => { Storage.prototype.setItem = original; };
    Storage.prototype.setItem = function(key, value) {
      if (key === 'tpv-background-push-consent-v1') throw new Error('Synthetic storage failure');
      return original.call(this, key, value);
    };
  });
  await enable.click();
  await control.getByText('Background alerts could not be registered. Try again.').waitFor();
  await page.waitForFunction(() => window.fixtureCalls.some(call => call.action === 'push/unregister'));
  await page.evaluate(() => window.fixtureRestoreStorage());
  assert.equal(await page.evaluate(() => localStorage.getItem('tpv-background-push-consent-v1')), null);
  await enable.click();
  await control.getByText('Background alerts are enabled on this device.').waitFor();
  assert.ok((await calls()).some(call => call.action === 'push/register' && call.owner === owner));
  assert.ok(!(await page.evaluate(() => JSON.stringify(localStorage))).includes('FixtureDeviceToken'));
  const switchToken = token => page.evaluate(token => {
    localStorage.setItem('tpv-mobile-account-session', token);
    window.dispatchEvent(new StorageEvent('storage', { key: 'tpv-mobile-account-session', newValue: token }));
  }, token);
  await switchToken(rotated);
  await page.waitForFunction(token => window.fixtureCalls.some(call => call.action === 'push/register' && call.token === 'Bearer ' + token), rotated);
  await control.getByText('Background alerts are enabled on this device.').waitFor();
  await switchToken(replacement);
  await enable.waitFor();
  assert.ok((await calls()).some(call => call.action === 'push/unregister' && call.token === 'Bearer ' + rotated));
  assert.ok(!(await calls()).some(call => call.action === 'push/register' && call.token === 'Bearer ' + replacement));
  await enable.click();
  await control.getByText('Background alerts are enabled on this device.').waitFor();
  assert.ok((await calls()).some(call => call.action === 'push/register' && call.owner === newOwner));
  await control.getByRole('button', { name: 'Turn Off Background Alerts' }).click();
  await control.getByText('Background alerts are off on this device.').waitFor();
  assert.equal(await page.evaluate(() => localStorage.getItem('tpv-background-push-consent-v1')), null);
  assert.deepEqual(errors, []);
  console.log('Integrated native fixture: Notifications Back/focus, root Back release, unconfigured gate, storage rollback, account rotation and disable verified.');
} finally { await browser.close(); }
