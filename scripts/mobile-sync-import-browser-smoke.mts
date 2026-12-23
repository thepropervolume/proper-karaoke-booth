/** Actual mobile workspace against a disposable older-then-upgraded account API. */
import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import { randomUUID } from 'node:crypto';
import { chromium } from 'playwright-core';
import { EMPTY_SONGBOOK, parseSongbookMutation } from '../src/domain/singer-songbook';
import { advanceSongbook, readStoredSongbook, songbookReceipt } from '../src/relay/songbook';

const origin = 'https://queue.thepropervolume.com', root = resolve('dist/mobile');
const evidence = resolve('release/mobile-sync-import-browser');
await mkdir(evidence, { recursive: true });
const mime: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css',
  '.png': 'image/png', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
const account = { email: 'sync-fixture@example.test', name: 'Example Singer' }, token = 'a'.repeat(43);
const first = { title: 'Example Song', artist: 'Sample Artist', source: 'karaokenerds' as const, recordingKey: 'youtube:Example0001' as const };
const second = { title: 'Another Song', artist: 'Sample Artist', source: 'karaokenerds' as const, recordingKey: 'youtube:Example0002' as const };
const data = structuredClone(EMPTY_SONGBOOK);
data.playlists = [{ id: 'account-stars', name: 'Existing Starred', kind: 'starred', recordings: [second] }];
let state = advanceSongbook(readStoredSongbook(), data, randomUUID());
let supported = false, mutations = 0;
const browser = await chromium.launch({ executablePath: process.env.TPV_CHROME ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true });
try {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
  await context.addInitScript(token => {
    localStorage.setItem('tpv-mobile-account-session', token);
    localStorage.setItem('tpv-mobile-welcome-complete', 'yes');
  }, token);
  await context.route(origin + '/**', async route => {
    const request = route.request(), url = new URL(request.url());
    const send = (status: number, json: unknown) => route.fulfill({ status, json });
    if (url.pathname.startsWith('/v1/mobile/account/')) {
      const action = url.pathname.slice('/v1/mobile/account/'.length);
      if (action === 'status') return send(200, { enabled: true, capabilities: supported ? { songbook: true } : {} });
      if (action === 'spotify/v2/status') return supported ? send(200, { enabled: false, saved: null }) : send(404, { error: 'NOT_FOUND' });
      if (request.headers().authorization !== 'Bearer ' + token) return send(401, { error: 'UNAUTHORIZED' });
      if (action === 'session') return send(200, { account });
      if (action === 'profile') return send(200, { profile: { pronouns: '', bio: '', avatar: null } });
      if (action === 'songbook') {
        if (!supported) return send(404, { error: 'NOT_FOUND' });
        if (request.method() === 'GET') return send(200, songbookReceipt(state));
        const mutation = parseSongbookMutation(request.postDataJSON());
        assert.ok(mutation);
        if (state.operations.includes(mutation.operationId)) return send(200, songbookReceipt(state));
        if (mutation.expectedRevision !== state.revision) return send(409, { error: 'SONGBOOK_CONFLICT' });
        mutations++;
        state = advanceSongbook(state, mutation.data, mutation.operationId);
        return send(200, songbookReceipt(state));
      }
      return send(404, { error: 'NOT_FOUND' });
    }
    if (!url.pathname.startsWith('/app/')) return send(200, { rooms: [], items: [] });
    const asset = resolve(root, url.pathname === '/app/' ? 'index.html' : url.pathname.slice('/app/'.length));
    assert(asset.startsWith(root + sep));
    try { return route.fulfill({ body: await readFile(asset), contentType: mime[extname(asset)] ?? 'application/octet-stream' }); }
    catch { return route.fulfill({ status: 404 }); }
  });
  const page = await context.newPage(), errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(origin + '/app/?rooms=1#view=playlists');
  await page.getByRole('tab', { name: /^(Playlists|My Music)$/ }).click();
  await page.getByRole('heading', { name: 'Account Sync' }).waitFor();
  await page.evaluate(recording => new Promise<void>((done, fail) => {
    const open = indexedDB.open('tpv-mobile-singer', 1);
    open.onerror = fail;
    open.onupgradeneeded = () => open.result.createObjectStore('profile');
    open.onsuccess = () => {
      const db = open.result, tx = db.transaction('profile', 'readwrite');
      tx.objectStore('profile').put({ format: 1, displayName: 'Example Singer', email: '', playlists: [
        { id: 'device-stars', name: "Example Singer's Starred Songs", recordings: [recording] },
        { id: 'device-list', name: 'Device Favorites', recordings: [recording] },
      ] }, 'active');
      tx.oncomplete = () => { db.close(); done(); };
      tx.onerror = fail;
    };
  }), first);
  await page.reload();
  await page.getByRole('tab', { name: /^(Playlists|My Music)$/ }).click();
  const sync = page.getByRole('region', { name: 'Account synchronization' });
  await sync.getByText('Account sync is not available on this server yet.', { exact: false }).waitFor();
  await page.getByRole('button', { name: /Device Favorites.*1 song/ }).waitFor();
  assert.equal(await sync.getByRole('button', { name: 'Import Device Playlists' }).count(), 0);
  assert.equal(mutations, 0);
  await sync.scrollIntoViewIfNeeded();
  await page.screenshot({ path: resolve(evidence, 'account-sync-device-390.png') });
  supported = true;
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await sync.getByRole('button', { name: 'Import Device Playlists' }).waitFor();
  await page.setViewportSize({ width: 320, height: 720 });
  await sync.scrollIntoViewIfNeeded();
  assert.ok(await sync.evaluate(element => element.scrollWidth <= element.clientWidth));
  await page.screenshot({ path: resolve(evidence, 'account-sync-import-ready-320.png') });
  await sync.getByRole('button', { name: 'Import Device Playlists' }).click();
  await sync.getByText('Device data synchronized to your account.').waitFor();
  assert.equal(state.data.playlists.length, 2);
  assert.equal(state.data.playlists.find(item => item.kind === 'starred')?.recordings.length, 2);
  assert.equal(state.data.playlists.find(item => item.id === 'device-list')?.recordings.length, 1);
  assert.equal(mutations, 1);
  await page.setViewportSize({ width: 390, height: 844 });
  await sync.scrollIntoViewIfNeeded();
  await page.screenshot({ path: resolve(evidence, 'account-sync-import-confirmed-390.png') });
  await page.reload();
  await page.getByRole('tab', { name: /^(Playlists|My Music)$/ }).click();
  await sync.getByText('Synced', { exact: true }).waitFor();
  assert.equal(await sync.getByRole('button', { name: 'Import Device Playlists' }).count(), 0);
  assert.equal(mutations, 1);
  // A later intentional remote deletion must not be offered again from the unchanged local source.
  state = advanceSongbook(state, { ...state.data, playlists: state.data.playlists.filter(item => item.id !== 'device-list') }, randomUUID());
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await page.getByRole('button', { name: /Device Favorites.*1 song/ }).waitFor({ state: 'hidden' });
  await sync.getByText('Synced', { exact: true }).waitFor();
  assert.equal(await sync.getByRole('button', { name: 'Import Device Playlists' }).count(), 0);
  assert.equal(mutations, 1);
  assert.deepEqual(errors, []);
  console.log('Account sync browser smoke passed offline device access, successful-only import, exact merged stars, reload idempotency and deletion preservation.');
} finally { await browser.close(); }
