/** Actual mobile component and volatile provider store with synthetic authorization only. */
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { basename, resolve } from 'node:path';
import { build } from 'esbuild';
import { chromium, type Route } from 'playwright-core';
import { SpotifyArtistImports } from '../src/relay/spotify-artists';

const evidence = resolve('release/spotify-artists-browser');
await mkdir(evidence, { recursive: true });
const compiled = await build({
  stdin: { resolveDir: process.cwd(), loader: 'tsx', contents: `
    import React, { useState } from 'react';
    import { createRoot } from 'react-dom/client';
    import { SpotifyArtistsControl } from './src/mobile/SpotifyArtistsControl';
    import './src/mobile/mobile.css';
    import './src/mobile/typography.css';
    import '@fontsource/nunito-sans/latin-400.css';
    import '@fontsource/nunito-sans/latin-700.css';
    import '@fontsource/nunito-sans/latin-900.css';
    function Fixture() {
      const [letter, setLetter] = useState('A');
      React.useEffect(() => {
        const switchAccount = () => setLetter('B');
        window.addEventListener('fixture-switch-account', switchAccount);
        return () => window.removeEventListener('fixture-switch-account', switchAccount);
      }, []);
      return <div className="mobile-app singer-workspace" data-dock="false"><main className="singer-workspace-main">
        <header className="singer-screen-heading"><h1>Account</h1></header>
        <SpotifyArtistsControl token={letter.repeat(43)} ownerKey={letter.toLowerCase().repeat(64)} />
      </main></div>;
    }
    createRoot(document.getElementById('root')!).render(<Fixture/>);
  ` },
  bundle: true, platform: 'browser', write: false, outdir: evidence,
  jsx: 'automatic', define: { 'process.env.NODE_ENV': '"production"' },
  loader: { '.svg': 'dataurl', '.webp': 'dataurl', '.png': 'dataurl', '.woff': 'dataurl', '.woff2': 'dataurl' },
});
const files = new Map(compiled.outputFiles!.map(file => [basename(file.path), file.contents]));
const script = [...files.keys()].find(name => name.endsWith('.js'))!;
const styles = [...files.keys()].find(name => name.endsWith('.css'))!;
const origin = 'https://queue.thepropervolume.com';
const prefix = '/v1/mobile/account/spotify/v2/';
const artists = [{ id: 'D'.repeat(22), name: 'Synthetic Duet' }, { id: 'E'.repeat(22), name: 'Sample Quartet' }];
const store = new SpotifyArtistImports('a'.repeat(32), origin, async code => code === 'previous'
  ? [{ id: 'C'.repeat(22), name: 'Previous Example' }] : artists, Date.now, async () => artists);
const browser = await chromium.launch({ executablePath: process.env.TPV_CHROME ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true });
let enabled = false, statusFailure: number | undefined, disconnectFailure = false, nativeAuth = false;
let statusWait: Promise<void> | undefined;
const calls: string[] = [], errors: string[] = [];
const fixtureRoute = async (route: Route) => {
  const request = route.request(), path = new URL(request.url()).pathname;
  if (path === '/app/') {
    await route.fulfill({ contentType: 'text/html', body: `<!doctype html><html data-mobile-vibe="pink"><meta name="viewport" content="width=device-width"><link rel="stylesheet" href="/app/${styles}"><div id="root"></div><script src="/app/${script}" defer></script></html>` });
    return;
  }
  const asset = files.get(basename(path));
  if (asset) {
    await route.fulfill({ contentType: path.endsWith('.css') ? 'text/css' : 'application/javascript', body: Buffer.from(asset) });
    return;
  }
  assert.ok(path.startsWith(prefix));
  const action = path.slice(prefix.length), account = request.headers().authorization?.slice(7, 8);
  assert.ok(account === 'A' || account === 'B');
  calls.push(action);
  let response: unknown, status = 200;
  const input = request.method() === 'POST' ? request.postDataJSON() : {};
  if (action === 'status') {
    if (statusWait) await statusWait;
    if (statusFailure) { status = statusFailure; response = { error: 'NOT_FOUND' }; }
    else response = { enabled, nativeAuth, saved: store.list(account), ...(enabled ? { importEpoch: store.epoch(account) } : {}) };
  } else if (action === 'start') response = store.permitsStart(account, input.importEpoch) ? store.start(account, account, input.kind) : null;
  else if (action === 'result') response = await store.result(account, input.flowId);
  else if (action === 'cancel') { store.cancel(account, input.flowId); response = { ok: true }; }
  else if (action === 'native-result') response = await store.nativeResult(account, input.flowId, input.accessToken);
  else if (action === 'save') response = store.save(account, account, input.flowId);
  else if (action === 'disconnect') {
    if (disconnectFailure) { status = 503; response = { error: 'UNAVAILABLE' }; }
    else { store.disconnect(account); response = { ok: true }; }
  } else throw new Error('Unexpected fixture behavior.');
  if (response === null) { response = { error: 'SPOTIFY_IMPORT_EXPIRED' }; status = 404; }
  await route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(response) });
};

try {
  const hidden = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
  await hidden.route(origin + '/**', fixtureRoute);
  const hiddenPage = await hidden.newPage();
  hiddenPage.on('pageerror', error => errors.push(error.message));
  let releaseStatus!: () => void;
  statusWait = new Promise(resolve => { releaseStatus = resolve; });
  await hiddenPage.goto(origin + '/app/');
  await hiddenPage.getByRole('heading', { name: 'Account' }).waitFor();
  assert.equal(await hiddenPage.locator('.spotify-artists-card').count(), 0, 'Unknown capability never flashes Spotify UI.');
  releaseStatus();
  statusWait = undefined;
  await hiddenPage.waitForLoadState('networkidle');
  assert.equal(await hiddenPage.locator('.spotify-artists-card').count(), 0, 'Disabled capability hides Spotify.');
  for (const status of [404, 503]) {
    statusFailure = status;
    await hiddenPage.reload();
    await hiddenPage.waitForLoadState('networkidle');
    assert.equal(await hiddenPage.locator('.spotify-artists-card').count(), 0, 'Status failure hides Spotify.');
  }
  await hidden.close();
  assert.ok(calls.length > 0 && calls.every(action => action === 'status'), 'Hidden integration only checks first-party capability.');
  statusFailure = undefined;
  enabled = true;
  const previous = store.start('A')!;
  store.acceptCallback(new URLSearchParams({ state: new URL(previous.authorizationUrl).searchParams.get('state')!, code: 'previous' }));
  await store.result('A', previous.flowId);
  store.save('A', 'A', previous.flowId);

  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
  await context.route('https://accounts.spotify.com/**', async route => {
    const state = new URL(route.request().url()).searchParams.get('state');
    assert.ok(state);
    assert.ok(store.acceptCallback(new URLSearchParams({ state, code: 'fake-code' })));
    await route.fulfill({ status: 200, contentType: 'text/html', body: '<h1>Disposable authorization fixture</h1>' });
  });
  await context.route(origin + '/**', fixtureRoute);
  const page = await context.newPage();
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(origin + '/app/');
  await page.getByRole('button', { name: 'Refresh from Spotify' }).waitFor();
  assert.equal(await page.getByRole('link', { name: 'Previous Example' }).getAttribute('href'), 'https://open.spotify.com/artist/' + 'C'.repeat(22));
  await page.screenshot({ path: resolve(evidence, 'spotify-temporary-list-390.png') });
  statusFailure = 503;
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await page.getByRole('region', { name: 'Spotify data removal' }).waitFor();
  assert.equal(await page.getByRole('link', { name: 'Previous Example' }).count(), 0);
  await page.getByRole('button', { name: 'Disconnect Spotify and Remove Data' }).waitFor();
  statusFailure = undefined;
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await page.getByRole('button', { name: 'Refresh from Spotify' }).waitFor();
  const popup = page.waitForEvent('popup');
  await page.getByRole('button', { name: 'Refresh from Spotify' }).click();
  const provider = await popup;
  await provider.waitForURL('https://accounts.spotify.com/**');
  await provider.close();
  await page.getByRole('button', { name: 'Save private Spotify list' }).waitFor();
  await page.setViewportSize({ width: 320, height: 720 });
  await page.screenshot({ path: resolve(evidence, 'spotify-temporary-preview-320.png') });
  await page.getByRole('button', { name: 'Save private Spotify list' }).click();
  await page.getByText('Your private Spotify list is saved temporarily to your account.').waitFor();
  assert.equal(await page.getByRole('link', { name: 'Previous Example' }).count(), 0);
  assert.deepEqual(store.list('A')?.artists, artists);
  disconnectFailure = true;
  const removal = page.getByRole('group', { name: 'Spotify data removal' });
  await page.getByRole('button', { name: 'Disconnect Spotify and Remove Data' }).click();
  await removal.getByRole('alert').waitFor();
  assert.equal(await removal.getByRole('alert').textContent(), 'Spotify data is hidden on this device. Account removal is awaiting confirmation. Reconnect to retry.');
  assert.equal(await page.getByRole('link', { name: 'Synthetic Duet' }).count(), 0);
  assert.equal(await removal.getByRole('link', { name: 'Manage Spotify App Access' }).count(), 0);
  assert.ok(store.list('A'));
  await removal.scrollIntoViewIfNeeded();
  await page.screenshot({ path: resolve(evidence, 'spotify-disconnect-pending-320.png') });
  await page.reload();
  await page.getByRole('button', { name: 'Retry Spotify Data Removal' }).waitFor();
  await removal.getByRole('alert').waitFor();
  disconnectFailure = false;
  enabled = false;
  await page.getByRole('button', { name: 'Retry Spotify Data Removal' }).click();
  await removal.getByText('Spotify data removed from your KaraBooth account.').waitFor();
  assert.equal(await removal.getByRole('status').textContent(), 'Spotify data removed from your KaraBooth account.');
  assert.equal(store.list('A'), null);
  assert.equal(await page.evaluate(() => localStorage.getItem('tpv-spotify-disconnect:' + 'a'.repeat(64))), null);
  await removal.getByRole('button', { name: 'Repeat Data Removal' }).waitFor();
  await page.getByRole('region', { name: 'Spotify data removal' }).waitFor();
  await removal.scrollIntoViewIfNeeded();
  await page.screenshot({ path: resolve(evidence, 'spotify-disconnect-confirmed-320.png') });
  await removal.getByRole('button', { name: 'Repeat Data Removal' }).click();
  await removal.getByText('Spotify data removed from your KaraBooth account.').waitFor();
  assert.equal(store.list('A'), null);
  statusFailure = 404;
  await page.reload();
  await page.waitForLoadState('networkidle');
  assert.equal(await page.locator('.spotify-artists-card').count(), 0);
  statusFailure = undefined;
  enabled = true;
  await context.close();

  // Mock native SDK transport only; actual React flows use the same provider store.
  const native = await browser.newContext({ viewport: { width: 320, height: 720 }, serviceWorkers: 'block' });
  await native.addInitScript({ content: `{
    const bridge = window.fixtureNative = { supported: true, requests: [], complete: undefined, cancels: [] };
    window.CapacitorCustomPlatform = { name: 'android' };
    function header(name, methods) { return { name, methods: methods.map(method => ({ name: method, rtype: 'promise' })) }; }
    window.Capacitor = {
      PluginHeaders: [header('TPVSpotifyArtists', ['status','authorize','cancel']), header('CapacitorHttp',['request']), header('Browser',['open'])],
      nativePromise: async (plugin, method, options) => {
        if (plugin === 'CapacitorHttp') {
          const response = await fetch(options.url, { method: options.method, headers: options.headers,
            ...(options.data === undefined ? {} : { body: JSON.stringify(options.data) }) });
          return { status: response.status, data: await response.json() };
        }
        if (plugin === 'Browser') return {};
        if (method === 'status') return { supported: bridge.supported };
        if (method === 'authorize') {
          bridge.requests.push(options.operationId);
          return new Promise(resolve => {
            bridge.complete = async () => {
              const result = await fetch('/v1/mobile/account/spotify/v2/native-result', { method: 'POST',
                headers: { Authorization: 'Bearer ' + options.accountToken, 'Content-Type': 'application/json' },
                body: JSON.stringify({ flowId: options.operationId, accessToken: 'synthetic-native' }) });
              const reply = await result.json();
              resolve(result.ok ? { status: reply.status } : { status: 'failed' });
            };
          });
        }
        if (method === 'cancel') { bridge.cancels.push(options.operationId); return {}; }
        throw new Error('Unexpected native call');
      }
    };
  }` });
  nativeAuth = true;
  await native.route(origin + '/**', fixtureRoute);
  const nativePage = await native.newPage();
  nativePage.on('pageerror', error => errors.push(error.message));
  await nativePage.goto(origin + '/app/');
  await nativePage.getByRole('button', { name: 'Import from Spotify' }).click();
  await nativePage.getByRole('button', { name: 'Cancel import' }).waitFor();
  await nativePage.waitForFunction(() => (window as any).fixtureNative.requests.length === 1);
  await nativePage.screenshot({ path: resolve(evidence, 'spotify-retention-native-authorization-320.png') });
  await nativePage.evaluate(() => (window as any).fixtureNative.complete());
  await nativePage.getByRole('button', { name: 'Save private Spotify list' }).click();
  await nativePage.getByText('Your private Spotify list is saved temporarily to your account.').waitFor();
  assert.deepEqual(store.list('A')?.artists, artists);
  await nativePage.getByRole('button', { name: 'Refresh from Spotify' }).click();
  await nativePage.waitForFunction(() => (window as any).fixtureNative.requests.length === 2);
  await nativePage.getByRole('button', { name: 'Disconnect Spotify and Remove Data' }).click();
  await nativePage.getByRole('group', { name: 'Spotify data removal' })
    .getByText('Spotify data removed from your KaraBooth account.').waitFor();
  await nativePage.evaluate(() => (window as any).fixtureNative.complete());
  assert.equal(await nativePage.getByRole('button', { name: 'Save private Spotify list' }).count(), 0);
  assert.equal(store.list('A'), null);
  await nativePage.getByRole('button', { name: 'Import from Spotify' }).click();
  await nativePage.waitForFunction(() => (window as any).fixtureNative.requests.length === 3);
  await nativePage.evaluate(() => dispatchEvent(new Event('fixture-switch-account')));
  await nativePage.getByRole('button', { name: 'Import from Spotify' }).waitFor();
  await nativePage.evaluate(() => (window as any).fixtureNative.complete());
  assert.equal(await nativePage.getByRole('button', { name: 'Save private Spotify list' }).count(), 0);
  assert.equal(store.list('B'), null);
  await nativePage.evaluate(() => { (window as any).fixtureNative.supported = false; });
  await nativePage.getByRole('button', { name: 'Import from Spotify' }).click();
  await nativePage.getByRole('link', { name: 'Continue to Spotify' }).waitFor();
  await nativePage.getByRole('button', { name: 'Cancel import' }).click();
  await native.close();
  assert.deepEqual(errors, []);
  await writeFile(resolve(evidence, 'result.json'), JSON.stringify({ calls, errors, checks: [
    'Hidden while capability is unknown, disabled or unavailable; no OAuth or provider import attempted',
    'Known account data removal remains available during status outages',
    'Private source link and temporary store', 'Browser consent and committed save', 'Offline disconnection survives reload',
    'Removal works when provider is disabled', 'Older server refuses import', 'Synthetic native app-first flow and browser fallback',
    'Late native grant and account switch cannot recreate disconnected data',
  ] }, null, 2));
} finally { await browser.close(); }
console.log('Spotify transient account lifecycle browser smoke passed.');
