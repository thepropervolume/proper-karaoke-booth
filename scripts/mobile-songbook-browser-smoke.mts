/** Actual shared mobile UI using a disposable same-origin account/Songbook fixture. */
import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import { randomUUID } from 'node:crypto';
import { chromium } from 'playwright-core';
import { EMPTY_SONGBOOK, parseSongbookMutation, parsePublicSingerProfile } from '../src/domain/singer-songbook';
import { advanceSongbook, publicSongbookProfile, readStoredSongbook, songbookReceipt } from '../src/relay/songbook';
import { publicProfileDigest } from '../src/relay/public-profile-safety';
import { parsePublicProfileSafetyAction } from '../src/domain/public-profile-safety';

const origin = 'https://queue.thepropervolume.com', root = resolve('dist/mobile');
const evidence = resolve('release/mobile-songbook-browser');
await mkdir(evidence, { recursive: true });
const mime: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png',
  '.webp': 'image/webp', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.woff': 'font/woff' };
const account = { email: 'songbook-fixture@example.test', name: 'Taylor Test' }, token = 'a'.repeat(43);
const viewer = { email: 'moderation-fixture@example.test', name: 'Jamie Test' }, viewerToken = 'b'.repeat(43);
let consent = false, approvedHash = '', blocked = false, reports = 0;
const blockId = 'c'.repeat(43);
const data = structuredClone(EMPTY_SONGBOOK);
data.playlists = [{ id: 'weekend-playlist', name: 'Friday Favorites', recordings: [{ title: 'Pink Pony Club', artist: 'Chappell Roan',
  source: 'karaokenerds', recordingKey: 'youtube:TestSong123' }] }];
data.history = [{ key: 'show:test', title: 'Good Luck, Babe!', artist: 'Chappell Roan', observedAt: Date.now(), source: 'karaokenerds', recordingId: 'youtube:TestSong456' }];
let state = advanceSongbook(readStoredSongbook(), data, randomUUID());
const username = 'taylor-test';
const currentPublic = () => { const profile = publicSongbookProfile(state, account.name, 'Karaoke fan'); return profile && parsePublicSingerProfile({ ...profile, username }); };
const currentHash = () => { const profile = currentPublic(); return profile ? publicProfileDigest(profile) : ''; };
let failCloud = false, conflictOnce = false;
const browser = await chromium.launch({ executablePath: process.env.TPV_CHROME ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true });
const errors: string[] = [];
try {
  async function context(signedIn: boolean, viewingOnly = false) {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
    if (signedIn) await context.addInitScript(token => { localStorage.setItem('tpv-mobile-account-session', token); localStorage.setItem('tpv-mobile-welcome-complete', 'yes'); }, viewingOnly ? viewerToken : token);
    await context.route(origin + '/**', async route => {
      const request = route.request(), url = new URL(request.url());
      const send = (status: number, json: unknown) => route.fulfill({ status, json });
      if (url.pathname.startsWith('/v1/mobile/account/')) {
        const action = url.pathname.slice('/v1/mobile/account/'.length);
        const authorization = request.headers().authorization;
        const other = authorization === 'Bearer ' + viewerToken;
        if (action.startsWith('public/') || action.startsWith('public-name/')) {
          const published = currentPublic();
          if (!published) return send(404, { error: 'PROFILE_UNAVAILABLE' });
          const { username, ...profile } = published;
          const byUsername = action.startsWith('public-name/');
          return (byUsername ? username === action.slice('public-name/'.length) : profile.slug === action.slice('public/'.length))
            && consent && approvedHash === currentHash() && !(other && blocked)
            ? send(200, { profile, username, contentHash: approvedHash, ...(authorization === 'Bearer ' + token && { ownProfile: true }) })
            : send(404, { error: 'PROFILE_UNAVAILABLE' });
        }
        if (action === 'status') return send(200, { enabled: true, capabilities: { songbook: true, publicProfiles: true } });
        if (action === 'spotify/v2/status') return send(200, { enabled: false, saved: null });
        if (action === 'password/login') {
          assert.equal(request.postDataJSON().email, viewer.email);
          return send(200, { account: viewer, token: viewerToken });
        }
        if (authorization !== 'Bearer ' + token && !other) return send(401, { error: 'UNAUTHORIZED' });
        if (action === 'session') return send(200, { account: other ? viewer : account });
        if (action === 'username') return send(200, other ? { username: viewer.email, custom: false } : { username, custom: true });
        if (action === 'profile') return send(200, { profile: { pronouns: '', bio: 'Karaoke fan', avatar: null } });
        if (action === 'public-safety') {
          if (request.method() === 'GET') return send(200, { consent: !other && consent,
            publication: other || !state.publicSlug ? 'private' : !consent ? 'needs-consent' : approvedHash === currentHash() ? 'published' : 'pending',
            blocked: other && blocked ? [{ id: blockId, name: account.name }] : [] });
          const input = parsePublicProfileSafetyAction(request.postDataJSON());
          assert.ok(input, 'Safety request follows actual domain contract.');
          if (input.action === 'consent') { assert.equal(other, false); consent = true; }
          if (input.action === 'report') { assert.equal(other, true); assert.equal(input.contentHash, approvedHash); reports++; return send(200, { ok: true, receipt: 'r'.repeat(43) }); }
          if (input.action === 'block') { assert.equal(other, true); blocked = true; }
          if (input.action === 'unblock') { assert.equal(other, true); assert.equal(input.id, blockId); blocked = false; }
          return send(200, { ok: true });
        }
        if (action === 'songbook') {
          if (other) return send(200, songbookReceipt(readStoredSongbook()));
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
  await sharing.waitFor();
  await page.waitForLoadState('networkidle');
  assert.equal(await page.locator('.spotify-artists-card').count(), 0);
  assert.doesNotMatch(await page.locator('.singer-account-view').innerText(), /Spotify/i);
  await artists.evaluate(element => element.scrollIntoView({ block: 'start' }));
  await page.screenshot({ path: resolve(evidence, 'spotify-disabled-after-390.png') });
  await page.setViewportSize({ width: 320, height: 720 });
  await artists.evaluate(element => element.scrollIntoView({ block: 'start' }));
  await page.screenshot({ path: resolve(evidence, 'spotify-disabled-after-320.png') });
  await page.setViewportSize({ width: 390, height: 844 });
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
  await sharing.getByRole('checkbox', { name: 'I agree to the Public Profile Rules' }).scrollIntoViewIfNeeded();
  await page.screenshot({ path: resolve(evidence, 'public-profile-rules-390.png') });
  await sharing.getByRole('checkbox', { name: 'I agree to the Public Profile Rules' }).check();
  await sharing.getByRole('button', { name: 'Agree and Request Publication' }).click();
  await waitForState(() => state.data.visibility.publicProfile);
  await sharing.getByRole('checkbox', { name: 'Favorite artists', exact: true }).click();
  await waitForState(() => state.data.visibility.artists);
  await sharing.getByRole('checkbox', { name: 'Performance history', exact: true }).click();
  await waitForState(() => state.data.visibility.history);
  await sharing.getByRole('checkbox', { name: 'Friday Favorites', exact: true }).click();
  await waitForState(() => state.data.visibility.playlists.includes('weekend-playlist') && state.data.visibility.history && state.data.visibility.artists);
  await sharing.getByText('Awaiting review of your public profile.').waitFor();
  await sharing.getByText('Awaiting review of your public profile.').scrollIntoViewIfNeeded();
  await page.screenshot({ path: resolve(evidence, 'public-profile-pending-390.png') });
  assert.equal(await sharing.getByRole('button', { name: 'Share My Profile' }).count(), 0);
  approvedHash = currentHash();
  await sharing.getByRole('button', { name: 'Check Review Status' }).click();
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
  const lookup = sharing.getByRole('textbox', { name: 'Username, public profile or playlist link' });
  await lookup.fill('@Taylor-Test');
  await lookup.evaluate(element => element.scrollIntoView({ block: 'center' }));
  await page.screenshot({ path: resolve(evidence, 'mobile-public-username-lookup-390.png') });
  await sharing.getByRole('button', { name: 'Open', exact: true }).click();
  await page.locator('.singer-community-public').getByText('@taylor-test', { exact: true }).waitFor();
  await page.locator('ion-modal[aria-label="Public Profile"]').getByRole('button', { name: 'Close', exact: true }).click();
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
  await publicDialog.getByText('@taylor-test', { exact: true }).waitFor();
  await visitor.page.screenshot({ path: resolve(evidence, 'shared-public-profile-390.png') });
  await visitor.page.reload();
  await publicDialog.getByRole('heading', { name: 'Taylor Test' }).waitFor();
  await visitor.page.setViewportSize({ width: 320, height: 700 });
  await visitor.page.waitForTimeout(350);
  assert.ok(await visitor.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await visitor.page.screenshot({ path: resolve(evidence, 'shared-public-profile-320.png') });
  await publicDialog.getByRole('button', { name: 'Hide This Profile on This Device' }).click();
  await publicDialog.getByText('This profile link is hidden on this device.').waitFor();
  await visitor.page.reload();
  await publicDialog.getByText('This profile link is hidden on this device.').waitFor();
  await publicDialog.getByRole('button', { name: 'Show This Profile' }).click();
  await publicDialog.getByRole('heading', { name: 'Taylor Test' }).waitFor();

  const reporter = await context(false);
  await reporter.page.goto(origin + '/app/?profile=' + slug + '&playlist=' + publicId);
  const reportPanel = reporter.page.locator('.singer-community-public');
  await reportPanel.getByRole('heading', { name: 'Taylor Test' }).waitFor();
  await reportPanel.getByRole('button', { name: 'Sign In to Report or Block' }).click();
  await reporter.page.getByRole('textbox', { name: 'Username or email address' }).fill(viewer.email);
  await reporter.page.getByLabel('Password', { exact: true }).fill('DisposablePassword123');
  await reporter.page.getByRole('button', { name: 'Sign In', exact: true }).click();
  await reportPanel.getByRole('heading', { name: 'Taylor Test' }).waitFor();
  await reporter.page.setViewportSize({ width: 320, height: 700 });
  await reportPanel.getByRole('button', { name: 'Report Profile' }).click();
  await reportPanel.getByRole('combobox', { name: 'Report reason' }).selectOption('spam');
  await reportPanel.getByRole('textbox', { name: 'Report details' }).fill('Disposable moderation example');
  await reportPanel.getByRole('button', { name: 'Send Report' }).scrollIntoViewIfNeeded();
  await reporter.page.screenshot({ path: resolve(evidence, 'public-profile-report-320.png') });
  await reportPanel.getByRole('button', { name: 'Send Report' }).click();
  await reportPanel.getByText('Report received by The Proper Volume for review.').waitFor();
  assert.equal(reports, 1);
  await reportPanel.getByRole('button', { name: 'Block Profile', exact: true }).click();
  await reportPanel.getByRole('button', { name: 'Confirm Block' }).scrollIntoViewIfNeeded();
  await reporter.page.screenshot({ path: resolve(evidence, 'public-profile-block-320.png') });
  await reportPanel.getByRole('button', { name: 'Confirm Block' }).click();
  await reportPanel.getByText('Profile blocked. Manage public-profile blocks in Account.').waitFor();
  assert.equal(blocked, true);
  await reporter.page.getByRole('button', { name: 'Close', exact: true }).click();
  await reporter.page.locator('ion-modal[aria-label="Public Profile"]').waitFor({ state: 'hidden' });
  await reporter.page.getByRole('tab', { name: 'Account' }).click();
  const blockedRegion = reporter.page.getByRole('region', { name: 'Blocked public profiles' });
  await blockedRegion.getByRole('button', { name: 'Unblock Taylor Test' }).waitFor();
  await blockedRegion.scrollIntoViewIfNeeded();
  await reporter.page.screenshot({ path: resolve(evidence, 'public-profile-blocked-list-320.png') });
  await blockedRegion.getByRole('button', { name: 'Unblock Taylor Test' }).click();
  await blockedRegion.waitFor({ state: 'hidden' });
  assert.equal(blocked, false);
  await reporter.context.close();

  await publicDialog.getByRole('button', { name: /Pink Pony Club/ }).click();
  await visitor.page.getByRole('button', { name: 'Join a Room to Queue' }).waitFor();
  await page.getByRole('tab', { name: 'My Music' }).click();
  await page.getByRole('heading', { name: 'Account Sync' }).waitFor();
  await page.getByRole('region', { name: 'Year in Review' }).scrollIntoViewIfNeeded();
  await page.screenshot({ path: resolve(evidence, 'karaoke-wrapped-390.png') });
  await page.setViewportSize({ width: 320, height: 700 });
  const wrapped = page.getByRole('region', { name: 'Year in Review' });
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
