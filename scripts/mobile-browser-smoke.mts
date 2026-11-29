/** Browser rehearsal for the singer app over the real relay with synthetic catalogs. */
import { createServer, request as requestHttp } from 'node:http';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { resolve, sep } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import { RelayStore } from '../src/relay/store';
import { RelayBroker } from '../src/relay/broker';
import { startQueueRelayService } from '../src/relay/http';
import { MobileShow } from '../src/mobile/show';
import { MobileRoomAuthority } from '../src/mobile/room-authority';
import type { InternetGuestCall } from '../src/main/internet-queue-client';
import { createSingerStaticHandler } from '../src/main/remote-static';

const origin = 'https://queue.thepropervolume.com';
const { version } = JSON.parse(await readFile('package.json', 'utf8'));
const evidence = resolve('release/mobile-singer-browser-' + version);
await mkdir(evidence, { recursive: true });
const db = new DatabaseSync(':memory:');
const broker = new RelayBroker(new RelayStore(db, { publicOrigin: origin }), { pollTimeoutMs: 300, rpcTimeoutMs: 3000 });
const token = 'x'.repeat(43), slug = 'singer-rehearsal';
const relay = await startQueueRelayService({ publicOrigin: origin, owners: [{ id: crypto.randomUUID(), tokenSha256: createHash('sha256').update(token).digest('hex') }],
  broker, staticHandler: createSingerStaticHandler(resolve('dist/ui')), port: 0, closeDependencies: () => db.close(), mobileEnabled: true,
  mobileCatalog: async (_query, _signal, _fetch, filter) => {
    if (filter?.source === 'karafun') return { items: [{ id: '9217', title: 'KaraFun Recording', artist: 'Oasis' }] };
    if (filter?.source === 'partytyme') return { items: [{ id: 'PH1215', title: 'Party Tyme Pro Recording', artist: 'Oasis' }] };
    return filter?.cursor ? { items: [{ id: 'youtube_Catalog1234', title: 'Second Catalog Page', artist: 'Oasis' }], nextCursor: null } :
      { items: [{ id: 'youtube_Video123456', title: 'Wonderwall', artist: 'Oasis' }], nextCursor: 'page_two' };
  },
});
const staticRoot = resolve('dist/mobile');
const config = await readFile('deploy/queue-relay/mobile.conf', 'utf8');
const csp = /Header always set Content-Security-Policy "([^"]+)"/.exec(config)?.[1];
assert.ok(csp, 'Mobile deployment CSP is missing.');
const server = createServer((request, response) => {
  if (!request.url?.startsWith('/app/')) {
    const proxy = requestHttp({ host: '127.0.0.1', port: relay.port, path: request.url, method: request.method,
      headers: { ...request.headers, host: new URL(origin).host } }, remote => {
      response.writeHead(remote.statusCode ?? 500, remote.headers); remote.pipe(response);
    });
    proxy.on('error', () => response.destroy()); request.pipe(proxy); return;
  }
  const asset = new URL(request.url ?? '/', origin).pathname;
  const path = resolve(staticRoot, asset === '/app/' ? 'index.html' : asset.replace(/^\/app\//, ''));
  if (!path.startsWith(staticRoot + sep)) { response.writeHead(404); response.end(); return; }
  const mime: Record<string, string> = { html: 'text/html', js: 'text/javascript', css: 'text/css', png: 'image/png', webp: 'image/webp', woff2: 'font/woff2' };
  void readFile(path).then(bytes => {
    response.writeHead(200, { 'Content-Security-Policy': csp, 'Content-Type': mime[path.split('.').at(-1)!] ?? 'application/octet-stream' });
    response.end(bytes);
  }).catch(() => { response.writeHead(404); response.end(); });
});
await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
const address = server.address();
assert.ok(address && typeof address !== 'string');
const testOrigin = 'http://127.0.0.1:' + address.port;
const hostPost = async (operation: string, payload: unknown, signal?: AbortSignal) => {
  const response = await fetch(testOrigin + '/v1/relay/host/' + operation, { method: 'POST', signal,
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token, 'X-TPV-Room-Discovery': 'yes' }, body: JSON.stringify(payload) });
  assert.equal(response.status, 200, 'Host ' + operation);
  return response.json();
};
const show = new MobileShow();
show.add([
  { id: 'youtube_Video123456', provider: 'karaokenerds', videoId: 'Video123456', title: 'Wonderwall', artist: 'Oasis' },
  ...Array.from({ length: 55 }, (_, index) => {
    const videoId = 'RoomTest' + String(index).padStart(3, '0');
    return { id: 'youtube_' + videoId, provider: 'karaokenerds' as const, videoId, title: 'Room Match ' + index, artist: 'Oasis' };
  }),
]);
const authority = new MobileRoomAuthority(show);
const opened = await hostPost('open', { slug, openId: crypto.randomUUID() });
const room = { roomId: opened.roomId, generation: opened.generation };
const stopPolling = new AbortController();
let announceStage = true;
const browser = await chromium.launch({ executablePath: process.env.TPV_CHROME ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true });
const errors: string[] = [], checks: string[] = [];
const polling = (async () => {
  try {
    while (!stopPolling.signal.aborted) {
      const batch = await hostPost('poll', room, stopPolling.signal);
      const responses = (batch.requests as InternetGuestCall[]).map(call => {
        const reply = authority.dispatch(call);
        if (reply.status === 200 && reply.body && (call.operation === 'catalog' || call.operation === 'snapshot')) {
          if (call.operation === 'snapshot') {
            reply.body.sources = ['karaokenerds', 'karafun'];
            if (announceStage) {
              const snapshot = reply.body;
              const current = show.state();
              reply.body.stage = {
                nowPlaying: { title: 'Rehearsal Song', artist: 'Oasis', singer: 'House Singer', versionId: 'youtube_RoomTest001',
                  status: 'playing', source: 'karaokenerds', timing: { position: 75, duration: 240 } },
                queue: current.queue.filter(entry => entry.status === 'accepted').slice(0, 30).map((entry, index) => {
                  const song = current.songs.find(item => item.id === entry.songId)!;
                  return { title: song.title, artist: song.artist, singer: entry.singer, position: index + 1, status: 'queued',
                    ...(entry.singerId === snapshot.singerId ? { ownRequestId: entry.id } : {}) };
                }),
                queueTruncated: false,
              };
            }
          }
          const field = call.operation === 'snapshot' ? 'catalog' : 'items';
          if (Array.isArray(reply.body[field])) reply.body[field] = reply.body[field].map(song => ({
            ...song, source: 'karaokenerds', recordingId: 'youtube:' + song.id.slice('youtube_'.length),
          }));
        }
        return reply;
      });
      if (responses.length) await hostPost('reply', { ...room, responses }, stopPolling.signal);
    }
  } catch (error) { if (!stopPolling.signal.aborted) errors.push(String(error)); }
})();

try {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
  await context.route(origin + '/**', async route => {
    const request = route.request(), url = new URL(request.url());
    const reply = await fetch(testOrigin + url.pathname + url.search, { method: request.method(), headers: request.headers(), redirect: 'manual',
      ...(request.method() !== 'GET' && { body: request.postDataBuffer() }) });
    await route.fulfill({ status: reply.status, headers: Object.fromEntries(reply.headers), body: Buffer.from(await reply.arrayBuffer()) });
  });
  const login = await context.newPage();
  login.on('pageerror', error => errors.push(error.message));
  let checksForEmail = 0;
  let retryLookup: (() => void) | undefined;
  let lookupStarted!: () => void;
  const lookupPending = new Promise<void>(resolve => { lookupStarted = resolve; });
  await login.route('**/v1/mobile/account/lookup', async route => {
    const observed: { email: string } = route.request().postDataJSON();
    if (++checksForEmail === 1) { await route.fulfill({ status: 503, json: { error: 'ACCOUNT_UNAVAILABLE' } }); return; }
    if (checksForEmail === 2) await new Promise<void>(resolve => { retryLookup = resolve; lookupStarted(); });
    if (observed.email === 'new@example.test') { await route.fulfill({ json: { registered: false } }); return; }
    if (observed.email === 'website@example.test') { await route.fulfill({ json: { registered: false, method: 'website' } }); return; }
    await route.fulfill({ json: { registered: true, ...(observed.email.startsWith('legacy@') ? { passwordSet: false } : {}) } });
  });
  await login.route('**/v1/mobile/account/link', async route => {
    assert.deepEqual(route.request().postDataJSON(), { email: 'legacy@example.test', purpose: 'reset' });
    await route.fulfill({ status: 202, json: { ok: true } });
  });
  const accountFixture = { email: 'new@example.test', name: 'Test Singer' };
  const enrollmentPassword = 'fixture-only long password';
  await login.route('**/v1/mobile/account/register', async route => {
    assert.deepEqual(route.request().postDataJSON(), { ...accountFixture, password: enrollmentPassword });
    await route.fulfill({ status: 202, json: { pending: true } });
  });
  await login.route('**/v1/mobile/account/link/redeem', async route => {
    const payload = route.request().postDataJSON();
    if (payload.token === 'z'.repeat(43)) {
      assert.deepEqual(payload, { token: 'z'.repeat(43) });
      await route.fulfill({ status: 400, json: { error: 'PASSWORD_REQUIRED' } });
      return;
    }
    assert.equal(payload.token, 'p'.repeat(43));
    if (!payload.password) { await route.fulfill({ status: 400, json: { error: 'VERIFY_PASSWORD_REQUIRED' } }); return; }
    assert.equal(payload.password, enrollmentPassword);
    await route.fulfill({ json: { token: 's'.repeat(43), account: accountFixture } });
  });
  const authButton = (name: string) => login.getByRole('button', { name, exact: true });
  await login.goto(origin + '/app/');
  await authButton('Sign In / Create Account').click();
  const email = login.getByRole('textbox', { name: 'Email address', exact: true });
  await email.fill('registered@example.test');
  assert.equal(checksForEmail, 0, 'Typing an email must not make account lookups.');
  await authButton('Continue').click();
  await authButton('Try Again').click();
  await lookupPending;
  try {
    await login.waitForFunction(() => document.querySelector('.intro-form')?.getAttribute('aria-busy') === 'true');
    await authButton('Try Again').waitFor();
  }
  finally { retryLookup?.(); }
  await login.getByLabel('Password', { exact: true }).waitFor();
  assert.equal(await authButton('I Already Have a Booth Email').count(), 0);
  assert.equal(await login.getByLabel('Password', { exact: true }).evaluate(input => input === document.activeElement), true);
  await email.fill('legacy@example.test');
  await authButton('Continue').click();
  await login.getByText(/We sent a password setup link to legacy@example\.test/).waitFor();
  assert.equal(await login.getByLabel('Link from your Booth email', { exact: true }).count(), 0);
  await login.goto(origin + '/app/#accountLink=' + 'z'.repeat(43));
  await login.getByLabel('New password', { exact: true }).waitFor();
  assert.equal(new URL(login.url()).hash, '');
  let websiteLaunches = 0, websiteRedeems = 0, websiteChallenge: string | null = null;
  const websiteCode = Buffer.from(JSON.stringify({ email: 'website@example.test' })).toString('base64url') + '.' + 'x'.repeat(43);
  const differentWebsiteCode = Buffer.from(JSON.stringify({ email: 'different@example.test' })).toString('base64url') + '.' + 'x'.repeat(43);
  await login.route(/^https:\/\/thepropervolume\.com\/account\/karabooth\/\?/, async route => {
    const params = new URL(route.request().url()).searchParams;
    websiteChallenge = params.get('challenge');
    const state = params.get('state');
    assert.match(websiteChallenge ?? '', /^[A-Za-z0-9_-]{43}$/);
    assert.match(state ?? '', /^[A-Za-z0-9_-]{43}$/);
    assert.equal(params.has('email'), false);
    assert.equal(params.get('new'), ++websiteLaunches === 2 ? null : '1');
    const callback = origin + '/app/?account=1#site_code=' + (websiteLaunches === 3 ? differentWebsiteCode : websiteCode) + '&state=' + state;
    await route.fulfill({ contentType: 'text/html', body: '<!doctype html><script>location.replace(' + JSON.stringify(callback) + ')</script>' });
  });
  await login.route('**/v1/mobile/account/site/redeem', async route => {
    const { code, verifier, expectedEmail } = route.request().postDataJSON();
    websiteRedeems++;
    assert.equal(code, websiteCode);
    assert.equal(createHash('sha256').update(verifier).digest('base64url'), websiteChallenge);
    assert.equal(expectedEmail, websiteRedeems === 1 ? 'website@example.test' : undefined);
    await route.fulfill({ json: { token: 't'.repeat(43), account: { email: 'website@example.test', name: 'Website Singer' } } });
  });
  await login.goto(origin + '/app/?account=1');
  await email.fill('website@example.test');
  await authButton('Continue').click();
  await login.getByText('Website Singer', { exact: true }).waitFor({ timeout: 8_000 }).catch(async error => {
    console.error('Website sign-in rehearsal', websiteLaunches, websiteRedeems, errors, await login.locator('body').innerText());
    throw error;
  });
  assert.equal(new URL(login.url()).hash, '');
  assert.equal(new URL(login.url()).search, '');
  await login.goto(origin + '/app/?account=1&website=1');
  await login.getByText('Website Singer', { exact: true }).waitFor();
  assert.equal(websiteLaunches, 2);
  assert.equal(websiteRedeems, 2);
  assert.equal(new URL(login.url()).search, '');
  await login.goto(origin + '/app/?account=1');
  await email.fill('website@example.test');
  await authButton('Continue').click();
  const switchAccount = login.getByRole('link', { name: 'Switch Website Account', exact: true });
  await switchAccount.waitFor();
  assert.equal(await switchAccount.getAttribute('href'), 'https://thepropervolume.com/account/karabooth/switch/');
  assert.equal(websiteRedeems, 2, 'A different account must not be submitted to the relay.');
  await login.goto(origin + '/app/?account=1#site_code=' + websiteCode + '&state=' + 'y'.repeat(43));
  await login.getByText(/This website sign-in attempt expired/).waitFor();
  assert.equal(websiteRedeems, 2);
  assert.equal(new URL(login.url()).hash, '');
  await login.evaluate(() => {
    localStorage.removeItem('tpv-mobile-account-session');
    localStorage.removeItem('tpv-mobile-welcome-complete');
  });
  await login.goto(origin + '/app/');
  await authButton('Sign In / Create Account').click();
  await email.fill(accountFixture.email);
  await authButton('Continue').click();
  await login.getByRole('heading', { name: 'Create Account', exact: true }).waitFor();
  await login.getByLabel('Singer name', { exact: true }).fill(accountFixture.name);
  await login.getByLabel('Create a password', { exact: true }).fill(enrollmentPassword);
  await authButton('Create Account').click();
  await login.getByText(/We sent a verification link to new@example\.test/).waitFor();
  assert.equal(await authButton('I Already Have a Booth Email').count(), 0);
  await login.goto(origin + '/app/#accountLink=' + 'p'.repeat(43));
  await login.getByLabel('Your Booth password', { exact: true }).fill(enrollmentPassword);
  await authButton('Continue').click();
  await login.getByRole('heading', { name: 'Account', exact: true }).waitFor();
  await login.getByText(accountFixture.name, { exact: true }).waitFor();
  assert.equal(new URL(login.url()).hash, '');
  await login.evaluate(() => {
    localStorage.removeItem('tpv-mobile-account-session');
    localStorage.removeItem('tpv-mobile-welcome-complete');
  });
  await login.close();
  checks.push('Email-first onboarding keeps retry visible, routes to an existing password or first-password email, and opens Account after registration.');
  checks.push('Website onboarding and the dashboard bridge use PKCE, clear proof from the address bar, and reject mismatched email or state.');
  const singer = await context.newPage();
  singer.on('pageerror', error => errors.push(error.message));
  const landing = await fetch(testOrigin + '/', { redirect: 'manual' });
  const roomPath = landing.headers.get('location');
  assert.equal(landing.status, 302);
  assert.equal(roomPath, '/app/?rooms=1');
  await singer.goto(origin + roomPath);
  const exactButton = (name: string) => singer.getByRole('button', { name, exact: true });
  await singer.getByRole('heading', { name: 'Rooms', exact: true }).waitFor();
  assert.equal(new URL(singer.url()).searchParams.get('rooms'), '1');
  const nav = singer.getByRole('navigation', { name: 'Singer workspace' });
  const tab = async (name: string) => {
    await nav.getByRole('tab', { name, exact: true }).click();
    await nav.getByRole('tab', { name, exact: true, selected: true }).waitFor();
  };
  await nav.getByRole('tab', { name: 'Rooms', exact: true, selected: true }).waitFor();
  assert.equal(await nav.getByRole('tab').count(), 5);
  assert.equal(await singer.getByRole('button', { name: /Full Host/ }).count(), 0);
  await tab('Search');
  for (const [width, height] of [[320, 640], [390, 844], [1024, 768]]) {
    await singer.setViewportSize({ width, height });
    const search = await singer.getByRole('searchbox').boundingBox(), footer = await nav.boundingBox();
    assert.ok(search && footer && search.y >= 0 && search.y + search.height < footer.y);
    assert.ok(await singer.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  }
  await singer.setViewportSize({ width: 390, height: 844 });
  checks.push('Five workspace destinations, fits small phones and tablet, no mobile host controls.');
  const songOptions = (title: string) => exactButton('Options for ' + title);
  await singer.getByRole('searchbox').fill('Oasis');
  const searchBounds = await singer.getByRole('searchbox').boundingBox();
  const clearBounds = await singer.getByRole('button', { name: 'reset', exact: true }).boundingBox();
  assert.ok(searchBounds && clearBounds && clearBounds.y >= searchBounds.y &&
    clearBounds.y + clearBounds.height <= searchBounds.y + searchBounds.height, 'Search clear control stays inside the field under deployment CSP.');
  await singer.getByText('Wonderwall', { exact: true }).waitFor();
  await exactButton('More Karaoke Nerds Results').click();
  await singer.getByText('Second Catalog Page', { exact: true }).waitFor();
  await songOptions('Wonderwall').click();
  await exactButton('Join a Room to Queue').waitFor();
  assert.equal(await exactButton('Add to Queue').count(), 0);
  await exactButton('Save to Playlist for Wonderwall').click();
  await singer.getByLabel('New playlist name').fill('At the Show');
  await exactButton('Save Song').click();
  await singer.getByText('Song saved.', { exact: true }).waitFor();
  await exactButton('Close').click();
  checks.push('Disconnected Karaoke Nerds search pages, and results save without playback or a queue action.');
  await tab('Account');
  assert.equal(await singer.locator('.mobile-version').innerText(), version);
  await singer.getByRole('button', { name: /Singer Name/ }).click();
  await singer.getByRole('textbox', { name: 'Singer name', exact: true }).fill('Alex');
  await exactButton('Save').click();
  await singer.getByText('Alex', { exact: true }).waitFor();
  await singer.getByText('Browse Sources', { exact: true }).click();
  await singer.getByLabel('KaraFun', { exact: true }).check();
  await singer.getByLabel('Party Tyme Pro', { exact: true }).check();
  await tab('Search');
  await singer.getByText('KaraFun Recording').waitFor();
  await singer.getByText('Party Tyme Pro Recording').waitFor();
  await exactButton('Party Tyme Pro').click();
  assert.equal(await singer.getByText('Wonderwall', { exact: true }).count(), 0);
  await exactButton('All').click();
  await singer.screenshot({ path: resolve(evidence, 'browse.png') });
  checks.push('Public paid-provider metadata is searchable with no sign-in, and the device stores a profile.');

  await tab('Rooms');
  await exactButton('Join Room').click();
  assert.equal(await singer.getByRole('textbox', { name: 'Singer name', exact: true }).inputValue(), 'Alex');
  await singer.getByRole('dialog', { name: 'Join Room', exact: true }).waitFor();
  await singer.locator('ion-modal.singer-sheet').getByRole('button', { name: 'Join Room', exact: true }).click();
  await songOptions('Wonderwall').waitFor();
  assert.equal(await singer.getByText('Party Tyme Pro Recording').count(), 0);
  const roomLaterResult = songOptions('Room Match 54');
  assert.equal(await roomLaterResult.count(), 0);
  await exactButton('Load More Songs').click();
  await roomLaterResult.waitFor();
  await songOptions('Wonderwall').click();
  await exactButton('Star Wonderwall').click();
  await singer.getByRole('button', { name: 'Remove Wonderwall from starred songs', pressed: true }).waitFor();
  assert.equal(show.state().queue.length, 0);
  await exactButton('Add to Queue').click();
  await singer.getByText('Request received.', { exact: true }).waitFor();
  assert.equal(show.state().queue.length, 1);
  await singer.getByText('Your turn · #1', { exact: true }).waitFor();
  await singer.screenshot({ path: resolve(evidence, 'queue.png') });
  const stagePhoto = singer.waitForResponse(response => /playing-photo-.*\.webp$/.test(response.url()) && response.ok());
  await exactButton('Now Playing: Rehearsal Song').click();
  await stagePhoto;
  const background = await singer.locator('.singer-stage-art').evaluate(async element => {
    const match = /url\("([^"]+)"\)/.exec(getComputedStyle(element).backgroundImage);
    if (!match) return false;
    const artwork = new Image();
    artwork.src = match[1];
    await artwork.decode();
    return artwork.naturalWidth > 0;
  });
  assert.ok(background, 'Now Playing photo should be rendered from the bundled asset.');
  await singer.getByRole('heading', { name: 'Rehearsal Song' }).waitFor();
  assert.equal(await singer.getByRole('progressbar', { name: 'Song progress' }).getAttribute('value'), '75');
  assert.equal(await singer.getByText('Oasis · Sung by House Singer').count(), 1);
  assert.equal(await singer.getByRole('slider').count(), 0);
  assert.equal(await exactButton('Play').count(), 0);
  await exactButton('Save to Playlist for Rehearsal Song').click();
  await singer.getByRole('combobox').selectOption({ label: 'At the Show' });
  await exactButton('Save Song').click();
  await singer.getByText('Song saved.', { exact: true }).waitFor();
  await singer.screenshot({ path: resolve(evidence, 'playing.png') });
  await exactButton('Close Now Playing').click();
  await exactButton('Withdraw').click();
  await singer.getByText('Request withdrawn.', { exact: true }).waitFor();
  assert.equal(await singer.getByText('Your turn · #1', { exact: true }).count(), 0);
  announceStage = false;
  await tab('Rooms');
  await exactButton('Refresh').click();
  await tab('Queue');
  await singer.getByText(/Live room rotation requires a compatible/).waitFor();
  await tab('Search');
  assert.equal(await exactButton('KaraFun').count(), 1);
  checks.push('Updated room relays project the live queue and host timeline; older hosts retain request management and connected sources.');

  const roomPage = await context.newPage();
  roomPage.on('pageerror', error => errors.push(error.message));
  await roomPage.goto(origin + '/' + slug);
  await roomPage.getByLabel('Your name').fill('Browser Guest');
  await roomPage.getByRole('button', { name: 'Join the show', exact: true }).click();
  await roomPage.getByText('Hello, Browser Guest!', { exact: true }).waitFor();
  const requestsBeforeStar = show.state().queue;
  await roomPage.getByRole('button', { name: 'Star Wonderwall', exact: true }).click();
  await roomPage.getByText("Browser Guest's Starred Songs (1)", { exact: true }).waitFor();
  assert.deepEqual(show.state().queue, requestsBeforeStar);
  await roomPage.close();

  await tab('Rooms');
  await exactButton('Leave Room').click();
  await tab('Search');
  await singer.getByText('KaraFun Recording').waitFor();
  assert.equal(await singer.getByText('Party Tyme Pro Recording').count(), 0);
  checks.push('Nearby suggestion requires explicit join, match 56 is available after loading more, real relay requests reach the host, and leaving inherits room sources.');
  await singer.reload();
  await tab('Playlists');
  await singer.getByRole('button', { name: 'Starred Songs 1 song', exact: true }).waitFor();
  await singer.getByRole('button', { name: 'At the Show 2 songs' }).click();
  await singer.getByText('Wonderwall', { exact: true }).waitFor();
  await singer.getByText('Rehearsal Song', { exact: true }).waitFor();
  await tab('Rooms');
  await singer.getByLabel('Room code or invitation link').fill(origin + '/app/?room=' + slug);
  await exactButton('Go').click();
  assert.equal(await singer.getByRole('textbox', { name: 'Singer name', exact: true }).inputValue(), 'Alex');
  await singer.getByRole('dialog', { name: 'Join Room', exact: true }).waitFor();
  await singer.locator('ion-modal.singer-sheet').getByRole('button', { name: 'Join Room', exact: true }).click();
  await songOptions('Wonderwall').waitFor();
  await tab('Rooms');
  stopPolling.abort();
  await polling;
  await hostPost('close', room);
  await exactButton('Refresh').click();
  await singer.getByText(/This room ended/).waitFor();
  checks.push('Mobile and browser guests star songs without queueing. Starred playlists are scoped to the singer and persist across reload.');
  checks.push('Profile and playlists survive reload, a manual HTTPS room link works, and closed rooms return to browse mode.');
  assert.deepEqual(errors, []);
} finally {
  stopPolling.abort();
  await polling;
  await writeFile(resolve(evidence, 'result.json'), JSON.stringify({ checks, errors }, null, 2));
  await browser.close();
  await new Promise<void>(resolve => server.close(() => resolve()));
  await relay.stop();
}
console.log(JSON.stringify({ checks, errors, evidence }, null, 2));
