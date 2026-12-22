/** Actual mobile component exercised with synthetic account/gateway replies only. */
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { basename, resolve } from 'node:path';
import { build } from 'esbuild';
import { chromium, type Route } from 'playwright-core';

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
      const [artists, setArtists] = useState([{id:'C'.repeat(22),name:'Previous Example'}]);
      const [token, setToken] = useState('A'.repeat(43));
      React.useEffect(() => {
        const switchAccount = () => { setToken('B'.repeat(43)); setArtists([]); };
        window.addEventListener('fixture-switch-account', switchAccount);
        return () => window.removeEventListener('fixture-switch-account', switchAccount);
      }, []);
      return <div className="mobile-app singer-workspace" data-dock="false"><main className="singer-workspace-main">
        <header className="singer-screen-heading"><h1>Account</h1></header>
        <SpotifyArtistsControl token={token} artists={artists} syncReady={localStorage.getItem('sync-disabled') !== 'yes'}
          onImport={async values => setArtists(values)} onRemove={async () => setArtists([])} />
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
const artists = [{ id: 'D'.repeat(22), name: 'Synthetic Duet' }, { id: 'E'.repeat(22), name: 'Sample Quartet' }];
const browser = await chromium.launch({ executablePath: process.env.TPV_CHROME ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true });
let linked = false, enabled = true, cancelCount = 0, statusFailure: number | undefined, nativeAuth = false;
const calls: string[] = [], errors: string[] = [];
try {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
  await context.route('https://accounts.spotify.com/**', async route => {
    linked = true;
    await route.fulfill({ status: 200, contentType: 'text/html', body: '<h1>Disposable authorization fixture</h1>' });
  });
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
    assert.ok(path.startsWith('/v1/mobile/account/spotify/'));
    const action = path.split('/').at(-1)!;
    calls.push(action);
    assert.ok(['A', 'B'].some(letter => request.headers().authorization === 'Bearer ' + letter.repeat(43)));
    let response: unknown;
    if (action === 'status' && statusFailure) {
      await route.fulfill({ status: statusFailure, contentType: 'application/json', body: JSON.stringify({ error: 'NOT_FOUND' }) });
      return;
    }
    if (action === 'status') response = { enabled, ...(nativeAuth ? { nativeAuth: true } : {}) };
    else if (action === 'start') response = {
      flowId: 'F'.repeat(43),
      authorizationUrl: 'https://accounts.spotify.com/authorize?scope=user-top-read&response_type=code&code_challenge_method=S256',
    };
    else if (action === 'result') response = linked ? { status: 'ready', artists } : { status: 'pending' };
    else if (action === 'cancel') { cancelCount++; response = { ok: true }; }
    else throw new Error('Unexpected behavior in Spotify fixture.');
    await route.fulfill({ contentType: 'application/json', body: JSON.stringify(response) });
  };
  await context.route(origin + '/**', fixtureRoute);
  const page = await context.newPage();
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(origin + '/app/');
  await page.getByRole('button', { name: 'Refresh from Spotify' }).waitFor();
  assert.equal(await page.getByRole('link', { name: 'Previous Example' }).getAttribute('href'), 'https://open.spotify.com/artist/' + 'C'.repeat(22));
  assert.equal(await page.getByRole('img', { name: 'Spotify' }).evaluate((element: HTMLImageElement) => element.complete && element.naturalWidth > 0), true);
  await page.screenshot({ path: resolve(evidence, 'spotify-private-artists-390.png') });
  const popup = page.waitForEvent('popup');
  await page.getByRole('button', { name: 'Refresh from Spotify' }).click();
  const providerTab = await popup;
  await providerTab.waitForURL('https://accounts.spotify.com/**');
  await providerTab.close();
  await page.getByRole('button', { name: 'Save private Spotify list' }).waitFor();
  assert.equal(await page.getByRole('link', { name: 'Synthetic Duet' }).count(), 1);
  await page.setViewportSize({ width: 320, height: 720 });
  await page.screenshot({ path: resolve(evidence, 'spotify-import-review-320.png') });
  await page.getByRole('button', { name: 'Save private Spotify list' }).click();
  await page.getByText('Imported Spotify artists saved privately to your Songbook.').waitFor();
  assert.equal(await page.getByRole('link', { name: 'Previous Example' }).count(), 0);
  await page.getByRole('button', { name: 'Remove imported Spotify artists' }).click();
  await page.getByText('Imported Spotify artists removed.').waitFor();
  assert.equal(await page.getByRole('link', { name: 'Synthetic Duet' }).count(), 0);
  assert.ok(cancelCount > 0);
  enabled = false;
  await page.reload();
  await page.getByText('Spotify connection is currently unavailable.', { exact: false }).waitFor();
  assert.equal(await page.getByRole('button', { name: 'Retry Connection' }).count(), 0);
  await page.screenshot({ path: resolve(evidence, 'spotify-disabled-320.png') });
  await page.getByRole('button', { name: 'Remove imported Spotify artists' }).click();
  await page.getByText('Imported Spotify artists removed.').waitFor();
  assert.equal(await page.getByRole('button', { name: 'Import from Spotify' }).count(), 0);
  statusFailure = 404;
  await page.reload();
  await page.getByText('Spotify connection is currently unavailable.', { exact: false }).waitFor();
  assert.equal(await page.getByRole('button', { name: 'Retry Connection' }).count(), 0);
  statusFailure = 502;
  await page.reload();
  await page.getByRole('button', { name: 'Retry Connection' }).waitFor();
  statusFailure = undefined;
  enabled = true;
  await page.getByRole('button', { name: 'Retry Connection' }).click();
  await page.getByRole('button', { name: 'Refresh from Spotify' }).waitFor();
  await page.evaluate(() => localStorage.setItem('sync-disabled', 'yes'));
  await page.reload();
  await page.getByText('Wait for account sync to connect', { exact: false }).waitFor();
  assert.equal(await page.getByRole('button', { name: 'Refresh from Spotify' }).count(), 0);
  // Actual React component against a synthetic Capacitor bridge. No SDK, provider
  // account, production request or device install is involved in this UI fixture.
  const nativeContext = await browser.newContext({ viewport: { width: 320, height: 720 }, serviceWorkers: 'block' });
  await nativeContext.addInitScript({ content: `{
    const bridge = window.fixtureNative = { supported: true, requests: [], resolve: undefined, cancels: [] };
    window.CapacitorCustomPlatform = { name: 'android' };
    function header(name, methods) {
      return { name, methods: methods.map(method => ({ name: method, rtype: 'promise' })) };
    }
    window.Capacitor = {
      PluginHeaders: [header('TPVSpotifyArtists', ['status', 'authorize', 'cancel']), header('CapacitorHttp', ['request']),
        header('Browser', ['open'])],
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
          return new Promise(resolve => { bridge.resolve = resolve; });
        }
        if (method === 'cancel') { bridge.cancels.push(options.operationId); return {}; }
        throw new Error('Unexpected native call');
      }
    };
  }` });
  await nativeContext.route(origin + '/**', fixtureRoute);
  const nativePage = await nativeContext.newPage();
  nativePage.on('pageerror', error => errors.push(error.message));
  nativeAuth = true;
  await nativePage.goto(origin + '/app/');
  await nativePage.getByRole('button', { name: 'Refresh from Spotify' }).click();
  await nativePage.getByText('Authorize on Spotify, then return to KaraBooth to finish.').waitFor({ timeout: 5000 }).catch(async error => {
    console.error(await nativePage.locator('main').innerText(), await nativePage.evaluate(() => ({
      platform: (window as any).Capacitor.getPlatform(), supported: (window as any).fixtureNative.supported,
      requests: (window as any).fixtureNative.requests, plugin: (window as any).Capacitor.isPluginAvailable('TPVSpotifyArtists'),
    })), errors);
    throw error;
  });
  await nativePage.waitForFunction(() => !!(window as any).fixtureNative.resolve);
  assert.equal(await nativePage.getByRole('link', { name: 'Continue to Spotify' }).count(), 0);
  await nativePage.screenshot({ path: resolve(evidence, 'spotify-native-authorization-320.png') });
  await nativePage.evaluate(values => (window as any).fixtureNative.resolve({ status: 'ready', artists: values }), artists);
  await nativePage.getByRole('button', { name: 'Save private Spotify list' }).waitFor();
  await nativePage.getByRole('button', { name: 'Save private Spotify list' }).click();
  await nativePage.getByText('Imported Spotify artists saved privately to your Songbook.').waitFor();
  // Pending native responses are ignored after a cancel, including success.
  await nativePage.getByRole('button', { name: 'Refresh from Spotify' }).click();
  await nativePage.getByRole('button', { name: 'Cancel import' }).click();
  await nativePage.evaluate(values => (window as any).fixtureNative.resolve({ status: 'ready', artists: values }), artists);
  await nativePage.getByRole('button', { name: 'Use Browser Instead' }).waitFor();
  assert.equal(await nativePage.getByRole('button', { name: 'Save private Spotify list' }).count(), 0);
  await nativePage.screenshot({ path: resolve(evidence, 'spotify-native-browser-fallback-320.png') });
  // A prior account's native authorization result must never enter a new account's review.
  await nativePage.getByRole('button', { name: 'Refresh from Spotify' }).click();
  await nativePage.getByRole('button', { name: 'Cancel import' }).waitFor();
  await nativePage.waitForFunction(() => (window as any).fixtureNative.requests.length === 3);
  await nativePage.evaluate(() => dispatchEvent(new Event('fixture-switch-account')));
  await nativePage.getByRole('button', { name: 'Import from Spotify' }).waitFor();
  await nativePage.evaluate(values => (window as any).fixtureNative.resolve({ status: 'ready', artists: values }), artists);
  assert.equal(await nativePage.getByRole('button', { name: 'Save private Spotify list' }).count(), 0);
  await nativePage.evaluate(() => { (window as any).fixtureNative.supported = false; });
  linked = false;
  await nativePage.getByRole('button', { name: 'Import from Spotify' }).click();
  await nativePage.getByRole('link', { name: 'Continue to Spotify' }).waitFor();
  await nativePage.getByRole('button', { name: 'Cancel import' }).click();
  await nativeContext.close();
  assert.deepEqual(errors, []);
  await writeFile(resolve(evidence, 'result.json'), JSON.stringify({ calls, errors, checks: [
    'Private source link and attribution', 'External consent and preview', 'Explicit save and removal',
    'Removal still works when the gateway is disabled', 'Older server and transient connection states', 'Confirm account sync before import',
    'Synthetic native bridge preview, cancel/late response, account switch, unsupported browser fallback',
  ] }, null, 2));
} finally { await browser.close(); }
console.log('Spotify component browser smoke passed.');
