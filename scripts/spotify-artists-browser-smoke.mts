/** Actual mobile component exercised with synthetic account/gateway replies only. */
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { basename, resolve } from 'node:path';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';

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
      return <div className="mobile-app singer-workspace" data-dock="false"><main className="singer-workspace-main">
        <header className="singer-screen-heading"><h1>Account</h1></header>
        <SpotifyArtistsControl token={'A'.repeat(43)} artists={artists} syncReady={localStorage.getItem('sync-disabled') !== 'yes'}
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
let linked = false, enabled = true, cancelCount = 0, statusFailure: number | undefined;
const calls: string[] = [], errors: string[] = [];
try {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
  await context.route('https://accounts.spotify.com/**', async route => {
    linked = true;
    await route.fulfill({ status: 200, contentType: 'text/html', body: '<h1>Disposable authorization fixture</h1>' });
  });
  await context.route(origin + '/**', async route => {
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
    assert.equal(request.headers().authorization, 'Bearer ' + 'A'.repeat(43));
    let response: unknown;
    if (action === 'status' && statusFailure) {
      await route.fulfill({ status: statusFailure, contentType: 'application/json', body: JSON.stringify({ error: 'NOT_FOUND' }) });
      return;
    }
    if (action === 'status') response = { enabled };
    else if (action === 'start') response = {
      flowId: 'F'.repeat(43),
      authorizationUrl: 'https://accounts.spotify.com/authorize?scope=user-top-read&response_type=code&code_challenge_method=S256',
    };
    else if (action === 'result') response = linked ? { status: 'ready', artists } : { status: 'pending' };
    else if (action === 'cancel') { cancelCount++; response = { ok: true }; }
    else throw new Error('Unexpected behavior in Spotify fixture.');
    await route.fulfill({ contentType: 'application/json', body: JSON.stringify(response) });
  });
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
  assert.deepEqual(errors, []);
  await writeFile(resolve(evidence, 'result.json'), JSON.stringify({ calls, errors, checks: [
    'Private source link and attribution', 'External consent and preview', 'Explicit save and removal',
    'Removal still works when the gateway is disabled', 'Older server and transient connection states', 'Confirm account sync before import',
  ] }, null, 2));
} finally { await browser.close(); }
console.log('Spotify component browser smoke passed.');
