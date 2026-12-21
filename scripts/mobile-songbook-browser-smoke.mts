/** Actual shared mobile UI using a disposable same-origin account/Songbook fixture. */
import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import { randomUUID } from 'node:crypto';
import { chromium } from 'playwright-core';
import { EMPTY_SONGBOOK, parseSongbookMutation } from '../src/domain/singer-songbook';
import { advanceSongbook, publicSongbookProfile, readStoredSongbook, songbookReceipt } from '../src/relay/songbook';

const origin = 'https://queue.thepropervolume.com', root = resolve('dist/mobile');
const evidence = resolve('release/mobile-songbook-browser');
await mkdir(evidence, { recursive: true });
const mime: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png',
  '.webp': 'image/webp', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.woff': 'font/woff' };
const account = { email: 'songbook-fixture@example.test', name: 'Taylor Test' }, token = 'a'.repeat(43);
const data = structuredClone(EMPTY_SONGBOOK);
data.playlists = [{ id: 'weekend-playlist', name: 'Friday Favorites', recordings: [{ title: 'Pink Pony Club', artist: 'Chappell Roan',
  source: 'karaokenerds', recordingKey: 'youtube:TestSong123' }] }];
data.history = [{ key: 'show:test', title: 'Good Luck, Babe!', artist: 'Chappell Roan', observedAt: Date.now(), source: 'karaokenerds', recordingId: 'youtube:TestSong456' }];
let state = advanceSongbook(readStoredSongbook(), data, randomUUID());
let failCloud = false, conflictOnce = false;
const browser = await chromium.launch({ executablePath: process.env.TPV_CHROME ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true });
const errors: string[] = [];
try {
  async function context(signedIn: boolean) {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
    if (signedIn) await context.addInitScript(token => { localStorage.setItem('tpv-mobile-account-session', token); localStorage.setItem('tpv-mobile-welcome-complete', 'yes'); }, token);
    await context.route(origin + '/**', async route => {
      const request = route.request(), url = new URL(request.url());
      const send = (status: number, json: unknown) => route.fulfill({ status, json });
      if (url.pathname.startsWith('/v1/mobile/account/')) {
        const action = url.pathname.slice('/v1/mobile/account/'.length);
        if (action.startsWith('public/')) {
          assert.equal(request.headers().authorization, undefined);
          const profile = publicSongbookProfile(state, account.name, 'Karaoke fan');
          return profile?.slug === action.slice('public/'.length) ? send(200, { profile }) : send(404, { error: 'PROFILE_UNAVAILABLE' });
        }
        if (action === 'status') return send(200, { enabled: true, capabilities: { songbook: true } });
        if (action === 'spotify/status') return send(200, { enabled: false });
        if (request.headers().authorization !== 'Bearer ' + token) return send(401, { error: 'UNAUTHORIZED' });
        if (action === 'session') return send(200, { account });
        if (action === 'profile') return send(200, { profile: { pronouns: '', bio: 'Karaoke fan', avatar: null } });
        if (action === 'songbook') {
          if (failCloud) return send(503, { error: 'SONGBOOK_UNAVAILABLE' });
          if (request.method() === 'GET') return send(200, songbookReceipt(state));
          const mutation = parseSongbookMutation(request.postDataJSON());
          assert.ok(mutation, 'Every client write validates against the actual domain contract');
          if (conflictOnce) { conflictOnce = false; state = advanceSongbook(state,
            { ...state.data, favoriteArtists: [...state.data.favoriteArtists, 'Fleetwood Mac'] }, randomUUID()); }
          if (state.operations.includes(mutation.operationId)) return send(200, songbookReceipt(state));
          if (mutation.expectedRevision !== state.revision) return send(409, { error: 'SONGBOOK_CONFLICT', songbook: songbookReceipt(state) });
          state = advanceSongbook(state, mutation.data, mutation.operationId);
          return send(200, songbookReceipt(state));
        }
        return send(404, { error: 'UNSUPPORTED_FIXTURE_OPERATION' });
      }
      if (!url.pathname.startsWith('/app/')) return send(200, { rooms: [], items: [] });
      const asset = resolve(root, url.pathname === '/app/' ? 'index.html' : url.pathname.slice('/app/'.length));
      assert(asset.startsWith(root + sep));
      try { return route.fulfill({ body: await readFile(asset), contentType: mime[extname(asset)] ?? 'application/octet-stream' }); }
      catch { return route.fulfill({ status: 404 }); }
    });
    const page = await context.newPage(); page.on('pageerror', error => errors.push(error.message));
    return { context, page };
  }
  const a = await context(true);
  const page = a.page;
  await page.goto(origin + '/app/?rooms=1#view=profile');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const artists = page.getByRole('region', { name: 'Favorite artists' });
  const sharing = page.getByRole('region', { name: 'Public profile sharing' });
  await page.getByRole('heading', { name: 'Taylor Test', exact: true }).waitFor();
  await artists.getByRole('textbox', { name: 'Artist name' }).fill('Chappell Roan');
  conflictOnce = true;
  await artists.getByRole('button', { name: 'Add', exact: true }).click();
  await artists.getByText('Fleetwood Mac', { exact: true }).waitFor();
  await artists.getByText('Chappell Roan', { exact: true }).waitFor();
  const waitForState = async (predicate: () => boolean) => {
    const end = Date.now() + 15_000;
    while (!predicate() && Date.now() < end) await new Promise(resolve => setTimeout(resolve, 50));
    assert.ok(predicate(), 'Expected remote Songbook state was not reached');
  };
  await waitForState(() => state.data.favoriteArtists.includes('Chappell Roan'));
  await artists.scrollIntoViewIfNeeded();
  await page.screenshot({ path: resolve(evidence, 'favorite-artists-390.png') });
  const longArtist = 'The Fictional Artists with an Especially Long Name';
  await page.setViewportSize({ width: 320, height: 700 });
  await artists.getByRole('textbox', { name: 'Artist name' }).fill(longArtist);
  await artists.getByRole('button', { name: 'Add', exact: true }).click();
  await waitForState(() => state.data.favoriteArtists.includes(longArtist));
  await artists.getByText(longArtist, { exact: true }).scrollIntoViewIfNeeded();
  assert.ok(await artists.evaluate(element => element.scrollWidth <= element.clientWidth));
  await page.screenshot({ path: resolve(evidence, 'favorite-artists-320.png') });
  await artists.getByRole('button', { name: 'Remove ' + longArtist + ' from favorite artists' }).click();
  await waitForState(() => !state.data.favoriteArtists.includes(longArtist));
  await page.setViewportSize({ width: 390, height: 844 });
  // A second clean browser installation must receive the saved account, not the device cache.
  const b = await context(true);
  await b.page.goto(origin + '/app/?rooms=1#view=profile');
  await b.page.getByRole('region', { name: 'Favorite artists' }).getByText('Chappell Roan', { exact: true }).waitFor();
  failCloud = true;
  await artists.getByRole('textbox', { name: 'Artist name' }).fill('Maggie Rogers');
  await artists.getByRole('button', { name: 'Add', exact: true }).click();
  await artists.getByText('Maggie Rogers', { exact: true }).waitFor();
  await page.reload();
  await artists.getByText('Maggie Rogers', { exact: true }).waitFor();
  assert.equal(state.data.favoriteArtists.includes('Maggie Rogers'), false);
  failCloud = false;
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await waitForState(() => state.data.favoriteArtists.includes('Maggie Rogers'));
  await sharing.getByRole('checkbox', { name: 'Publish my profile' }).click();
  await waitForState(() => state.data.visibility.publicProfile);
  await sharing.getByRole('checkbox', { name: 'Favorite artists', exact: true }).click();
  await waitForState(() => state.data.visibility.artists);
  await sharing.getByRole('checkbox', { name: 'Performance history', exact: true }).click();
  await waitForState(() => state.data.visibility.history);
  await sharing.getByRole('checkbox', { name: 'Friday Favorites', exact: true }).click();
  await waitForState(() => state.data.visibility.playlists.includes('weekend-playlist') && state.data.visibility.history && state.data.visibility.artists);
  await sharing.getByRole('button', { name: 'Share My Profile' }).waitFor();
  await sharing.scrollIntoViewIfNeeded();
  await page.screenshot({ path: resolve(evidence, 'public-profile-settings-390.png') });
  await page.setViewportSize({ width: 320, height: 700 });
  await sharing.scrollIntoViewIfNeeded();
  assert.ok(await sharing.evaluate(element => element.scrollWidth <= element.clientWidth));
  await page.screenshot({ path: resolve(evidence, 'public-profile-settings-320.png') });
  const main = page.locator('.singer-workspace-main');
  await main.evaluate(element => element.scrollTop = element.scrollHeight);
  const footer = page.locator('.singer-account-footer');
  const dock = page.locator('.singer-workspace-dock');
  const footerBounds = await footer.boundingBox(), dockBounds = await dock.boundingBox();
  assert.ok(footerBounds && dockBounds && dockBounds.y - (footerBounds.y + footerBounds.height) >= 16, 'Account footer has breathing room above the dock.');
  await page.setViewportSize({ width: 390, height: 844 });
  const slug = songbookReceipt(state).publicSlug!;
  const publicId = songbookReceipt(state).publicPlaylists[0].publicId;
  const visitor = await context(false);
  await visitor.page.goto(origin + '/app/?profile=' + slug + '&playlist=' + publicId);
  const publicDialog = visitor.page.locator('.singer-community-public');
  await publicDialog.getByRole('heading', { name: 'Taylor Test' }).waitFor();
  await publicDialog.getByText('Pink Pony Club', { exact: true }).waitFor();
  await publicDialog.getByText('Good Luck, Babe!', { exact: true }).waitFor();
  assert.equal(await visitor.page.getByText(account.email, { exact: true }).count(), 0);
  await visitor.page.waitForTimeout(380);
  await visitor.page.screenshot({ path: resolve(evidence, 'shared-public-profile-390.png') });
  await visitor.page.reload();
  await publicDialog.getByRole('heading', { name: 'Taylor Test' }).waitFor();
  await visitor.page.setViewportSize({ width: 320, height: 700 });
  await visitor.page.waitForTimeout(350);
  assert.ok(await visitor.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await visitor.page.screenshot({ path: resolve(evidence, 'shared-public-profile-320.png') });
  await publicDialog.getByRole('button', { name: /Pink Pony Club/ }).click();
  await visitor.page.getByRole('button', { name: 'Join a Room to Queue' }).waitFor();
  await page.getByRole('tab', { name: 'Playlists' }).click();
  await page.getByRole('heading', { name: 'My Songbook' }).waitFor();
  await page.getByRole('region', { name: 'Karaoke Wrapped' }).scrollIntoViewIfNeeded();
  await page.screenshot({ path: resolve(evidence, 'karaoke-wrapped-390.png') });
  await page.setViewportSize({ width: 320, height: 700 });
  const wrapped = page.getByRole('region', { name: 'Karaoke Wrapped' });
  await wrapped.scrollIntoViewIfNeeded();
  await page.locator('.singer-workspace-main').evaluate(element => element.scrollTop = element.scrollHeight);
  assert.ok(await wrapped.evaluate(element => element.scrollWidth <= element.clientWidth));
  const wrappedBounds = await wrapped.boundingBox(), wrappedDock = await page.locator('.singer-workspace-dock').boundingBox();
  assert.ok(wrappedBounds && wrappedDock && wrappedDock.y - wrappedBounds.y - wrappedBounds.height >= 16);
  await page.screenshot({ path: resolve(evidence, 'karaoke-wrapped-320.png') });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: /Friday Favorites 1 song/ }).click();
  await button('Share').click();
  await page.getByRole('button', { name: 'Share Playlist Link' }).waitFor();
  await page.getByRole('button', { name: 'Show QR Code' }).click();
  await page.getByRole('img', { name: 'QR code for this public KaraBooth link' }).waitFor();
  await page.waitForTimeout(380);
  await page.screenshot({ path: resolve(evidence, 'playlist-sharing-390.png') });
  await page.getByRole('button', { name: 'Close', exact: true }).click();
  await page.getByRole('tab', { name: 'Account' }).click();
  await sharing.getByRole('checkbox', { name: 'Publish my profile' }).click();
  await waitForState(() => !state.data.visibility.publicProfile);
  await visitor.page.goto(origin + '/app/?profile=' + slug);
  await visitor.page.getByText('This profile is private, unavailable or no longer shared.', { exact: true }).waitFor();
  assert.deepEqual(errors, []);
  await Promise.all([a.context.close(), b.context.close(), visitor.context.close()]);
  console.log('Songbook browser smoke passed account sync, cross-device rebase, offline recovery, public profile and playlist visibility, version selection, and revocation.');
} finally { await browser.close(); }
