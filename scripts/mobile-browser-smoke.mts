/** Browser rehearsal for the singer app over the real relay with synthetic catalogs. */
import { createServer, request as requestHttp } from 'node:http';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { resolve, sep } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { chromium, type Route } from 'playwright-core';
import assert from 'node:assert/strict';
import { RelayStore } from '../src/relay/store';
import { RelayBroker } from '../src/relay/broker';
import { startQueueRelayService } from '../src/relay/http';
import { MobileShow } from '../src/mobile/show';
import { MobileRoomAuthority } from '../src/mobile/room-authority';
import type { SubscribedCatalogSource } from '../src/domain/guest-sources';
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
  mobileCatalog: async (query, _signal, _fetch, cursor, recent) => {
    if (!query && recent) return cursor
      ? { items: [{ id: 'youtube_Catalog1234', provider: 'karaokenerds', videoId: 'Catalog1234', title: 'Older Public Arrangement', artist: 'Oasis',
        metadata: { dateAdded: '2025-01-02' } }], nextCursor: null, order: 'recent' }
      : { items: [{ id: 'youtube_Video123456', provider: 'karaokenerds', videoId: 'Video123456', title: 'Wonderwall', artist: 'Oasis',
        metadata: { dateAdded: '2026-12-01' } }], nextCursor: 'page_two', order: 'recent' };
    return cursor ? { items: [{ id: 'youtube_Catalog1234', title: 'Second Catalog Page', artist: 'Oasis' }], nextCursor: null } :
      { items: [{ id: 'youtube_Video123456', title: 'Wonderwall', artist: 'Oasis', metadata: {
        djCode: 'TPV', brand: 'The Proper Volume', durationSeconds: 252, catalogNumber: 'TPV-08',
      } }], nextCursor: 'page_two' };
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
  { id: 'youtube_DuplicateA1', provider: 'karaokenerds', videoId: 'DuplicateA1', title: 'Ambiguous Song', artist: 'Example Singer' },
  { id: 'youtube_DuplicateB2', provider: 'karaokenerds', videoId: 'DuplicateB2', title: 'Ambiguous Song', artist: 'Example Singer' },
  ...Array.from({ length: 55 }, (_, index) => {
    const videoId = 'RoomTest' + String(index).padStart(3, '0');
    return { id: 'youtube_' + videoId, provider: 'karaokenerds' as const, videoId, title: index === 1 ? 'Rehearsal Song' : 'Room Match ' + index, artist: 'Oasis' };
  }),
]);
let recordedApplause = 0;
let recordedPhotos = 0;
let recordedAdjustments: unknown;
const songOffers: unknown[] = [];
const authority = new MobileRoomAuthority(show, undefined, async () => { recordedApplause++; }, {
  submit: () => { recordedPhotos++; }, clear: () => {},
});
const opened = await hostPost('open', { slug, openId: crypto.randomUUID() });
const room = { roomId: opened.roomId, generation: opened.generation };
const stopPolling = new AbortController();
let announceStage = true;
let announceArtwork = false;
let announceIncomingOffer = false;
let ambiguousStage = false;
let stageStatus: 'playing' | 'paused' = 'playing';
let subscribedSources: SubscribedCatalogSource[] | undefined;
let allSourceAdjustments = false;
const browser = await chromium.launch({ executablePath: process.env.TPV_CHROME ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true });
const errors: string[] = [], checks: string[] = [];
const polling = (async () => {
  try {
    while (!stopPolling.signal.aborted) {
      const batch = await hostPost('poll', room, stopPolling.signal);
      const responses = await Promise.all((batch.requests as InternetGuestCall[]).map(async call => {
        if (call.operation === 'applause') return authority.dispatchApplause(call);
        if (call.operation === 'photo') return authority.dispatchPhoto(call);
        if (call.operation === 'song-offers') {
          const { command } = call.payload as { command?: { action: string; versionId: string; targetId: string } };
          if (command) {
            songOffers.push({ action: command.action, versionId: command.versionId, targetId: command.targetId });
            return { requestId: call.requestId, status: 200, body: songOffers.length === 1
              ? { ok: false, revision: show.revision, code: 'FIXTURE_RETRY', message: 'The host could not accept the offer. Try again.' }
              : { ok: true, revision: show.revision } };
          }
          return { requestId: call.requestId, status: 200, body: { revision: show.revision, pointsEnabled: false,
            singers: [{ id: 'fixture-singer', name: 'House Singer' }],
            offers: announceIncomingOffer ? [{ id: 'fixture-incoming-offer', title: 'Rehearsal Song', artist: 'Oasis',
              requester: 'House Singer', status: 'offered', direction: 'incoming' }] : [] } };
        }
        if (call.operation === 'request') {
          const { adjustments, ...command } = (call.payload as { command: Record<string, unknown> }).command;
          recordedAdjustments = adjustments;
          // The fixture's mobile host queues the song. Desktop authority tests cover how it applies these settings.
          return authority.dispatch({ ...call, payload: { command } });
        }
        const reply = authority.dispatch(call);
        if (reply.status === 200 && reply.body && (call.operation === 'catalog' || call.operation === 'snapshot')) {
          if (call.operation === 'snapshot') {
            reply.body.sources = ['karaokenerds', 'karafun', 'partytyme'];
            if (subscribedSources) reply.body.subscribedSources = subscribedSources;
            if (announceStage) {
              reply.body.requestAdjustments = true;
              if (allSourceAdjustments) reply.body.requestAdjustmentsAllSources = true;
              reply.body.songOffersEnabled = true;
              const snapshot = reply.body;
              const current = show.state();
              reply.body.stage = {
                nowPlaying: { title: 'Rehearsal Song', artist: 'Oasis', singer: 'House Singer', versionId: 'youtube_RoomTest001',
                  status: stageStatus, source: 'karaokenerds', timing: { position: 75, duration: 240 },
                  ...(announceArtwork && { recordingId: 'youtube:RoomTest001' }) },
                queue: current.queue.filter(entry => entry.status === 'accepted').slice(0, 30).map((entry, index) => {
                  const song = current.songs.find(item => item.id === entry.songId)!;
                  return { title: song.title, artist: song.artist, singer: entry.singer, position: index + 1, status: 'queued',
                    ...(entry.singerId === snapshot.singerId ? { ownRequestId: entry.id } : {}) };
                }),
                queueTruncated: false,
              };
              if (ambiguousStage) reply.body.stage.queue.push({ title: 'Ambiguous Song', artist: 'Example Singer',
                singer: 'Guest Performer', position: reply.body.stage.queue.length + 1, status: 'queued' });
            }
          }
          const field = call.operation === 'snapshot' ? 'catalog' : 'items';
          if (Array.isArray(reply.body[field])) reply.body[field] = reply.body[field].map(song => ({
            ...song, source: 'karaokenerds', recordingId: 'youtube:' + song.id.slice('youtube_'.length),
          }));
          if (call.operation === 'catalog' && (call.payload as { query?: string }).query === 'Catalog Fixture') {
            reply.body.items = [
              { id: 'youtube_Catalog1234', title: 'Catalog Fixture', artist: 'Example Singer', source: 'karaokenerds', recordingId: 'youtube:Catalog1234' },
              { id: 'sample-kara-fun', title: 'KaraFun Recording', artist: 'Example Singer', source: 'karafun', recordingId: 'karafun:catalog:9217' },
              { id: 'sample-party-tyme', title: 'Party Tyme Recording', artist: 'Example Singer', source: 'partytyme', recordingId: 'partytyme:consumer:1215' },
            ];
            reply.body.nextOffset = null;
          }
        }
        return reply;
      }));
      if (responses.length) await hostPost('reply', { ...room, responses }, stopPolling.signal);
    }
  } catch (error) { if (!stopPolling.signal.aborted) errors.push(String(error)); }
})();

const useLocalRelay = async (route: Route) => {
  const request = route.request(), url = new URL(request.url());
  const reply = await fetch(testOrigin + url.pathname + url.search, { method: request.method(), headers: request.headers(), redirect: 'manual',
    ...(request.method() !== 'GET' && { body: request.postDataBuffer() }) });
  await route.fulfill({ status: reply.status, headers: Object.fromEntries(reply.headers), body: Buffer.from(await reply.arrayBuffer()) });
};

try {
  // Exercise the real mobile workspace through its native app-state and
  // ActivityKit bridge contracts without contacting any external provider.
  const activityContext = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
  await activityContext.addInitScript({ content: `(() => {
    const calls = [];
    const listeners = new Map();
    let active = true, id = 0;
    const methods = names => names.map(name => ({ name, rtype: name === 'addListener' ? 'callback' : 'promise' }));
    localStorage.setItem('tpv-singer-lock-screen', 'yes');
    Object.assign(window, { webkit: { messageHandlers: { bridge: { postMessage() {} }, tpvLaunchReady: { postMessage() {} } } },
      activityQA: { calls, active(value) { active = value; for (const entry of listeners.values())
        if (entry.eventName === 'appStateChange') entry.callback({ isActive: value }); } },
      Capacitor: { PluginHeaders: [
        { name: 'App', methods: methods(['addListener', 'removeListener', 'getState', 'getLaunchUrl']) },
        { name: 'CapacitorHttp', methods: methods(['request']) },
        { name: 'TPVRoomDiscovery', methods: methods(['discover']) },
        { name: 'TPVLiveActivity', methods: methods(['status', 'update', 'clear', 'haptic']) },
      ],
      nativeCallback(_plugin, _method, options, callback) {
        const key = String(++id); listeners.set(key, { eventName: options.eventName, callback }); return key;
      },
      async nativePromise(plugin, method, request) {
        if (plugin === 'App') {
          if (method === 'removeListener' && request.callbackId) listeners.delete(request.callbackId);
          return method === 'getState' ? { isActive: active } : {};
        }
        if (plugin === 'TPVRoomDiscovery') return { rooms: [] };
        if (plugin === 'TPVLiveActivity') { if (method !== 'status') calls.push(method); return { status: 'available' }; }
        const reply = await fetch(request.url, { method: request.method, headers: request.headers,
          ...(request.data === undefined ? {} : { body: JSON.stringify(request.data) }) });
        return { status: reply.status, data: await reply.json() };
      } },
    });
  })();` });
  await activityContext.route(origin + '/**', useLocalRelay);
  const activityPage = await activityContext.newPage();
  activityPage.on('pageerror', error => errors.push(error.message));
  await activityPage.goto(origin + '/app/');
  await activityPage.getByRole('button', { name: 'Continue as Guest' }).click();
  await activityPage.getByRole('textbox', { name: 'Room code or invitation link' }).fill(slug);
  await activityPage.getByRole('button', { name: 'Go', exact: true }).click();
  await activityPage.getByRole('textbox', { name: 'Singer name', exact: true }).fill('Live Activity Rehearsal');
  await activityPage.getByRole('checkbox', { name: 'I agree to the Room Rules' }).check();
  await activityPage.locator('ion-modal.singer-sheet').getByRole('button', { name: 'Join Room', exact: true }).click();
  await activityPage.waitForFunction(() => (window as any).activityQA.calls.includes('update'));
  await activityPage.evaluate(() => { (window as any).activityQA.calls.length = 0; (window as any).activityQA.active(false); });
  await activityPage.waitForTimeout(150);
  assert.deepEqual(await activityPage.evaluate(() => (window as any).activityQA.calls), [], 'Suspension must keep the last confirmed native activity without refreshing it.');
  let releaseSnapshot!: () => void;
  let snapshotStarted!: () => void;
  const startedSnapshot = new Promise<void>(resolve => { snapshotStarted = resolve; });
  const heldSnapshot = new Promise<void>(resolve => { releaseSnapshot = resolve; });
  const snapshotPattern = '**/guest/snapshot';
  const holdSnapshot = async (route: Route) => { snapshotStarted(); await heldSnapshot; await useLocalRelay(route); };
  await activityPage.route(snapshotPattern, holdSnapshot);
  await activityPage.evaluate(() => (window as any).activityQA.active(true));
  await startedSnapshot;
  assert.deepEqual(await activityPage.evaluate(() => (window as any).activityQA.calls), [], 'Foreground waiting for an authoritative read must retain the last native snapshot.');
  releaseSnapshot();
  await activityPage.waitForFunction(() => (window as any).activityQA.calls.includes('update'));
  assert.ok(!(await activityPage.evaluate(() => (window as any).activityQA.calls)).includes('clear'), 'Fresh foreground recovery updates an existing activity.');
  await activityPage.unroute(snapshotPattern, holdSnapshot);
  await activityPage.evaluate(() => { (window as any).activityQA.calls.length = 0; (window as any).activityQA.active(false); });
  await activityPage.route(snapshotPattern, route => route.fulfill({ status: 503, json: { error: 'UNAVAILABLE' } }));
  await activityPage.evaluate(() => (window as any).activityQA.active(true));
  await activityPage.waitForFunction(() => (window as any).activityQA.calls.includes('clear'));
  await activityContext.close();
  checks.push('Native activity status survives deliberate suspension and pending foreground recovery, refreshes from an authoritative snapshot, and clears on confirmed failure.');

  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
  await context.route(origin + '/**', useLocalRelay);
  const login = await context.newPage();
  login.on('pageerror', error => errors.push(error.message));
  let checksForEmail = 0;
  let loginAttempts = 0;
  const accountFixture = { email: 'new@example.test', name: 'Test Singer' };
  const returningAccount = { email: 'registered@example.test', name: 'Returning Singer' };
  const enrollmentPassword = 'fixture-only long password';
  const existingSession = 's'.repeat(43);
  const newSession = 'n'.repeat(43);
  let browserHandoffs = 0;
  let issuedLinkReads = 0;
  let restoredSessions = 0;
  await login.route('https://thepropervolume.com/account/karabooth/**', async route => {
    browserHandoffs++;
    await route.abort();
  });
  await login.route('**/v1/mobile/account/password/lookup', async route => {
    checksForEmail++;
    await route.fulfill({ status: 404, json: { error: 'NOT_FOUND' } });
  });
  await login.route('**/v1/mobile/account/password/login', async route => {
    const body = route.request().postDataJSON();
    assert.deepEqual(Object.keys(body), ['email', 'password']);
    assert.equal(body.email, returningAccount.email);
    if (++loginAttempts === 1) {
      await route.fulfill({ status: 404, json: { error: 'NOT_FOUND' } });
      return;
    }
    if (body.password !== enrollmentPassword) {
      await route.fulfill({ status: 401, json: { error: 'INVALID_CREDENTIALS' } });
      return;
    }
    await route.fulfill({ json: { token: existingSession, account: returningAccount } });
  });
  await login.route('**/v1/mobile/account/password/register', async route => {
    assert.deepEqual(route.request().postDataJSON(), { ...accountFixture, password: enrollmentPassword });
    await route.fulfill({ status: 201, json: { token: newSession, account: accountFixture } });
  });
  await login.route('**/v1/mobile/account/session', async route => {
    const account = route.request().headers().authorization === 'Bearer ' + existingSession ? returningAccount : accountFixture;
    restoredSessions++;
    await route.fulfill({ json: { account } });
  });
  await login.route('**/v1/mobile/account/link/redeem', async route => {
    assert.deepEqual(route.request().postDataJSON(), { token: 'p'.repeat(43) });
    issuedLinkReads++;
    await route.fulfill({ json: { token: newSession, account: accountFixture } });
  });

  const authButton = (name: string) => login.getByRole('button', { name, exact: true });
  await login.goto(origin + '/app/');
  await authButton('Sign In / Create Account').click();
  const email = login.getByRole('textbox', { name: 'Username or email address', exact: true });
  const passwordField = login.getByLabel('Password', { exact: true });
  await passwordField.waitFor();
  assert.equal(await email.getAttribute('autocomplete'), 'username');
  assert.equal(await passwordField.getAttribute('autocomplete'), 'current-password');
  await login.screenshot({ path: resolve(evidence, 'sign-in-autofill-ready.png') });
  const fillCredentials = async (password: string) => {
    // Credential providers may fill both DOM inputs without React input events.
    await login.locator('form.intro-form').evaluate((form, credentials) => {
      (form.querySelector('input[name=email]') as HTMLInputElement).value = credentials.email;
      (form.querySelector('input[name=password]') as HTMLInputElement).value = credentials.password;
    }, { email: returningAccount.email, password });
  };
  await fillCredentials('incorrect test password');
  await authButton('Sign In').click();
  await login.getByText(/In-app sign-in is not available on this server yet/).waitFor();
  assert.equal(await email.inputValue(), returningAccount.email);
  assert.equal(await passwordField.inputValue(), '');
  assert.equal(await authButton('Email me a sign-in link').count(), 0);
  assert.equal(await authButton('Open in Browser').count(), 0);
  await passwordField.fill('incorrect test password');
  await authButton('Sign In').click();
  await login.getByText(/sign-in details didn’t match/).waitFor();
  await fillCredentials(enrollmentPassword);
  await authButton('Sign In').click();
  await login.waitForFunction(token => localStorage.getItem('tpv-mobile-account-session') === token, existingSession);
  await Promise.all([
    login.waitForResponse(response => response.url() === origin + '/v1/mobile/account/session'),
    login.reload(),
  ]);
  await login.waitForFunction(token => localStorage.getItem('tpv-mobile-account-session') === token, existingSession);
  assert.equal(restoredSessions, 1);
  assert.equal(checksForEmail, 0, 'A manager can fill both fields without an account lookup or second screen.');
  assert.equal(new URL(login.url()).pathname, '/app/');

  await login.evaluate(() => {
    localStorage.removeItem('tpv-mobile-account-session');
    localStorage.removeItem('tpv-mobile-welcome-complete');
  });
  await login.goto(origin + '/app/?account=1&website=1');
  await email.fill(accountFixture.email);
  await authButton('Create an Account').click();
  await login.getByRole('heading', { name: 'Create Account', exact: true }).waitFor();
  await login.getByLabel('Singer name', { exact: true }).fill(accountFixture.name);
  await login.getByLabel('Create a password', { exact: true }).fill(enrollmentPassword);
  await authButton('Create Account').click();
  await login.getByRole('heading', { name: 'Account', exact: true }).waitFor();
  await login.getByRole('heading', { name: accountFixture.name, exact: true }).waitFor();
  await login.waitForFunction(token => localStorage.getItem('tpv-mobile-account-session') === token, newSession);
  assert.equal(browserHandoffs, 0);
  assert.equal(issuedLinkReads, 0, 'New registration must not use an email link.');
  assert.equal(new URL(login.url()).origin, origin);

  await login.evaluate(() => {
    localStorage.removeItem('tpv-mobile-account-session');
    localStorage.removeItem('tpv-mobile-welcome-complete');
  });
  await login.goto(origin + '/app/#accountLink=' + 'p'.repeat(43));
  await login.waitForFunction(token => localStorage.getItem('tpv-mobile-account-session') === token, newSession);
  assert.equal(issuedLinkReads, 1);
  assert.equal(new URLSearchParams(new URL(login.url()).hash.slice(1)).has('accountLink'), false);
  // Start the guest rehearsal without the fake account session from the login fixture.
  await login.evaluate(() => localStorage.removeItem('tpv-mobile-account-session'));
  await login.close();
  checks.push('Email and password sign-in and immediate registration stay inside the app and restore the device session after reload.');
  checks.push('An older relay shows a retryable in-app error. An already-issued link can still be used on the web.');
  const singer = await context.newPage();
  await singer.addInitScript(() => {
    if (!sessionStorage.getItem('fixture-source-preferences')) {
      localStorage.setItem('tpv-mobile-browse-sources-v1', JSON.stringify(['karaokenerds', 'karafun', 'partytyme']));
      sessionStorage.setItem('fixture-source-preferences', 'true');
    }
  });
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
  assert.deepEqual(await nav.getByRole('tab').allInnerTexts(), ['Rooms', 'My Music', 'Account', 'Catalog']);
  const openRoomDetails = async () => {
    await exactButton('Room and account actions').click();
    await exactButton('Room Details').click();
    await singer.getByRole('heading', { name: 'Rooms', exact: true }).waitFor();
  };
  assert.equal(await singer.getByRole('button', { name: /Full Host/ }).count(), 0);
  await tab('Catalog');
  for (const [width, height] of [[320, 640], [390, 844], [1024, 768]]) {
    await singer.setViewportSize({ width, height });
    const search = await singer.getByRole('searchbox').boundingBox(), footer = await nav.boundingBox();
    assert.ok(search && footer && search.y >= 0 && search.y + search.height < footer.y);
    assert.ok(await singer.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  }
  await singer.setViewportSize({ width: 390, height: 844 });
  checks.push('Four workspace destinations fit small phones and tablets, with Catalog last.');
  console.log('QA checkpoint: compact dock and ordinary resize with an active search field');

  const iphone = await browser.newContext({ isMobile: true, hasTouch: true, colorScheme: 'light', serviceWorkers: 'block' });
  await iphone.route(origin + '/**', useLocalRelay);
  await iphone.addInitScript(() => localStorage.setItem('tpv-mobile-theme', 'day'));
  const phone = await iphone.newPage();
  phone.on('pageerror', error => errors.push(error.message));
  const device = await iphone.newCDPSession(phone);
  const phoneNav = phone.getByRole('navigation', { name: 'Singer workspace' });
  for (const size of [{ width: 320, height: 568, top: 20, bottom: 0 }, { width: 402, height: 874, top: 62, bottom: 34 }]) {
    await phone.setViewportSize({ width: size.width, height: size.height });
    await device.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: size.top, bottom: size.bottom } });
    await phone.goto(origin + roomPath);
    await phone.getByRole('heading', { name: 'Rooms', exact: true }).waitFor();
    const appearance = await phone.evaluate(() => ({
      systemLight: matchMedia('(prefers-color-scheme: light)').matches,
      obsoleteTheme: localStorage.getItem('tpv-mobile-theme'),
      colorScheme: getComputedStyle(document.documentElement).colorScheme,
      pageBackground: getComputedStyle(document.body).backgroundColor,
    }));
    assert.deepEqual(appearance, { systemLight: true, obsoleteTheme: 'day', colorScheme: 'dark', pageBackground: 'rgb(9, 14, 24)' },
      'A saved Day selection on a light system must still render the dark app.');
    const content = await phone.locator('.singer-workspace-main').boundingBox();
    assert.ok(content && content.y >= size.top, 'Scrollable content begins below the status bar.');
    assert.deepEqual(await phoneNav.getByRole('tab').allInnerTexts(), ['Rooms', 'My Music', 'Account', 'Catalog']);
    const tabBar = await phoneNav.boundingBox();
    assert.ok(tabBar && tabBar.x > 0 && tabBar.x + tabBar.width < size.width, 'The compact navigation floats inside the side margins.');
    const bottomGap = size.height - size.bottom - (tabBar.y + tabBar.height);
    assert.ok(bottomGap >= 3 && bottomGap <= 12, 'The navigation sits just above the device safe bottom.');
    await phone.screenshot({ path: resolve(evidence, 'compact-mobile-dock-' + size.width + '.png') });
    for (const name of ['Catalog', 'My Music', 'Account', 'Rooms']) {
      const button = phoneNav.getByRole('tab', { name, exact: true });
      const hitArea = await button.evaluate((tab, inset) => {
        const label = tab.querySelector('span');
        const range = document.createRange();
        if (label) range.selectNodeContents(label);
        const lines = Array.from(range.getClientRects());
        const bounds = tab.getBoundingClientRect();
        const viewportWidth = visualViewport?.width ?? innerWidth;
        const viewportBottom = (visualViewport?.height ?? innerHeight) - inset;
        // Probe both edges of each rendered line so overflow clipping or a covering dock is visible to this check.
        const showsLabel = lines.length > 0 && lines.every(line => {
          const x = line.x + line.width / 2;
          return line.width > 0 && line.height > 0 && line.left >= bounds.left && line.right <= bounds.right &&
            line.top >= bounds.top && line.bottom <= bounds.bottom &&
            [line.top + 1, line.bottom - 1].every(y => tab.contains(document.elementFromPoint(x, y)));
        });
        return {
          width: bounds.width, height: bounds.height, showsLabel,
          insideSafeViewport: bounds.left >= 0 && bounds.right <= viewportWidth && bounds.top >= 0 && bounds.bottom <= viewportBottom,
        };
      }, size.bottom);
      const description = name + ' tab at ' + size.width + '×' + size.height;
      assert.ok(hitArea.insideSafeViewport && hitArea.showsLabel, description + ' must fit with its complete label inside the safe viewport.');
      assert.ok(hitArea.width >= 44 && hitArea.height >= 44, description + ' must have at least a 44×44 touch target.');
      await button.tap();
      await phoneNav.getByRole('tab', { name, exact: true, selected: true }).waitFor();
    }
  }
  await phone.getByRole('button', { name: 'Room and account actions', exact: true }).tap();
  await phone.getByRole('dialog', { name: 'Room & Account' }).getByRole('button', { name: 'View Profile', exact: true }).tap();
  const phoneSettings = phone.locator('ion-list.singer-settings-list');
  const themeRow = phoneSettings.getByRole('button', { name: /^Theme\b/ });
  await themeRow.tap();
  const theme = phone.getByRole('radiogroup', { name: 'Theme color' });
  assert.ok(await theme.getByRole('radio', { name: 'Pink' }).isChecked());
  for (const [color, accent] of [['Purple', 'rgb(172, 131, 255)'], ['Blue', 'rgb(14, 183, 255)']]) {
    await theme.getByRole('radio', { name: color }).tap();
    await theme.getByRole('radio', { name: color, checked: true }).waitFor();
    assert.equal(await phoneNav.getByRole('tab', { name: 'Account' }).evaluate(tab => getComputedStyle(tab).color), accent);
  }
  await phoneNav.getByRole('tab', { name: 'Catalog', exact: true }).tap();
  await phone.reload();
  const searchTab = phoneNav.getByRole('tab', { name: 'Catalog', selected: true });
  await searchTab.waitFor();
  assert.equal(await searchTab.evaluate(tab => getComputedStyle(tab).color), 'rgb(14, 183, 255)');
  assert.equal(await phone.evaluate(() => getComputedStyle(document.body).backgroundColor), 'rgb(9, 14, 24)');
  await phone.evaluate(() => localStorage.setItem('tpv-mobile-vibe', 'unknown'));
  await phone.reload();
  await searchTab.waitFor();
  assert.equal(await searchTab.evaluate(tab => getComputedStyle(tab).color), 'rgb(255, 128, 186)');
  await phone.setViewportSize({ width: 390, height: 844 });
  await phone.getByRole('button', { name: 'Room and account actions', exact: true }).tap();
  await phone.getByRole('dialog', { name: 'Room & Account' }).getByRole('button', { name: 'View Profile', exact: true }).tap();
  await themeRow.tap();
  const appearanceGroup = phone.getByRole('radiogroup', { name: 'Appearance' });
  await appearanceGroup.getByRole('radio', { name: 'Light appearance' }).tap();
  await phone.waitForFunction(() => document.documentElement.dataset.mobileAppearance === 'light');
  assert.equal(await phone.evaluate(() => getComputedStyle(document.body).backgroundColor), 'rgb(248, 248, 245)');
  // Capture the Settings section itself without clipping the sign-in action.
  // Explicit scrolling also lets the light-theme repaint settle before capture.
  for (const size of [{ width: 390, height: 844, top: 62, bottom: 34 }, { width: 320, height: 700, top: 20, bottom: 0 }]) {
    await phone.setViewportSize({ width: size.width, height: size.height });
    await device.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: size.top, bottom: size.bottom } });
    const main = phone.locator('.singer-workspace-main');
    await main.evaluate(element => {
      const heading = element.querySelector('#singer-settings-heading')!;
      element.scrollTop += heading.getBoundingClientRect().top - element.getBoundingClientRect().top - 8;
    });
    const bounds = await main.evaluate(element => {
      const heading = element.querySelector('#singer-settings-heading')!.getBoundingClientRect();
      const list = element.querySelector('.singer-settings-list')!.getBoundingClientRect();
      const signIn = element.querySelector('.singer-account-view > ion-button')!.getBoundingClientRect();
      return { top: element.getBoundingClientRect().top, headingTop: heading.top, headingBottom: heading.bottom,
        listTop: list.top, signInBottom: signIn.bottom };
    });
    assert.ok(bounds.headingTop >= bounds.top && bounds.headingTop - bounds.top <= 10);
    assert.ok(bounds.signInBottom <= bounds.top && bounds.listTop > bounds.headingBottom);
    await phone.waitForTimeout(350);
    await phone.screenshot({ path: resolve(evidence, 'theme-light-' + size.width + '.png') });
  }
  await phone.setViewportSize({ width: 390, height: 844 });
  await device.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: 62, bottom: 34 } });
  await phoneNav.getByRole('tab', { name: 'Catalog', exact: true }).tap();
  const lightDrawer = phone.locator('.singer-side-drawer[data-side="menu"]');
  await phone.getByRole('button', { name: 'Room and account actions', exact: true }).tap();
  await lightDrawer.waitFor();
  await phone.waitForTimeout(400);
  await phone.screenshot({ path: resolve(evidence, 'global-right-menu-light-390.png') });
  await lightDrawer.getByRole('button', { name: 'Close', exact: true }).tap();
  await phone.setViewportSize({ width: 320, height: 700 });
  await device.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: 20, bottom: 0 } });
  await phone.evaluate(() => { document.documentElement.style.fontSize = '200%'; });
  await phone.getByRole('button', { name: 'Room and account actions', exact: true }).tap();
  await lightDrawer.waitFor();
  const lightBody = lightDrawer.locator('.singer-side-drawer-body');
  assert.ok(await lightBody.evaluate(element => element.scrollWidth <= element.clientWidth + 1), 'The light drawer does not horizontally overflow at 320px and 200% text.');
  await lightBody.evaluate(element => { element.scrollTop = element.scrollHeight; });
  const enlargedClose = await lightDrawer.getByRole('button', { name: 'Close', exact: true }).boundingBox();
  const enlargedIcon = await lightDrawer.getByRole('button', { name: 'Close', exact: true }).locator('ion-icon').boundingBox();
  assert.ok(enlargedClose && enlargedClose.y >= 20 && enlargedClose.y + enlargedClose.height < 700);
  assert.ok(enlargedClose && enlargedIcon && enlargedIcon.x >= enlargedClose.x && enlargedIcon.x + enlargedIcon.width <= enlargedClose.x + enlargedClose.width &&
    Math.abs(enlargedIcon.x + enlargedIcon.width / 2 - enlargedClose.x - enlargedClose.width / 2) <= 2,
    'The close glyph stays centered inside its touch target at 200% text.');
  await phone.waitForTimeout(400);
  await phone.screenshot({ path: resolve(evidence, 'global-right-menu-light-320-200.png') });
  await lightDrawer.getByRole('button', { name: 'Close', exact: true }).tap();
  await phone.evaluate(() => { document.documentElement.style.removeProperty('font-size'); });
  await phone.setViewportSize({ width: 390, height: 844 });
  await device.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: 62, bottom: 34 } });
  console.log('QA checkpoint: Light menu and 320px/200% fixed Close');
  await phone.getByRole('searchbox').fill('Oasis');
  const touchRow = phone.locator('.singer-search-swipe-row').filter({ hasText: 'Wonderwall' });
  await touchRow.waitFor();
  const touchBounds = await touchRow.boundingBox();
  assert.ok(touchBounds);
  const touch = await iphone.newCDPSession(phone);
  const touchY = touchBounds.y + touchBounds.height / 2;
  const touchX = touchBounds.x + touchBounds.width * .75;
  await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: touchX, y: touchY }] });
  for (const dx of [15, 35, 60, 100]) {
    await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: touchX - dx, y: touchY }] });
  }
  await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await touch.detach();
  await touchRow.getByRole('button', { name: 'Star Wonderwall', exact: true }).waitFor();
  await phone.screenshot({ path: resolve(evidence, 'song-swipe-light-390.png') });
  await phone.waitForTimeout(400);
  await touchRow.getByRole('button', { name: 'Star Wonderwall', exact: true }).tap();
  try {
    await touchRow.getByRole('button', { name: 'Remove Wonderwall from starred songs', exact: true }).waitFor({ timeout: 5000 });
  } catch (error) {
    console.error('Swipe action result:', await touchRow.innerText());
    await phone.screenshot({ path: resolve(evidence, 'song-swipe-debug.png') });
    throw error;
  }
  await phone.setViewportSize({ width: 320, height: 700 });
  await phone.screenshot({ path: resolve(evidence, 'song-swipe-light-320.png') });
  await touchRow.getByRole('button', { name: 'Done', exact: true }).tap();
  await phone.reload();
  await phone.waitForFunction(() => document.documentElement.dataset.mobileAppearance === 'light');
  assert.equal(await phone.evaluate(() => getComputedStyle(document.body).backgroundColor), 'rgb(248, 248, 245)');
  await iphone.close();
  checks.push('Light appearance retains the selected color and stays saved on reload; a real mobile-touch horizontal swipe reveals Star and room actions without queueing.');
  checks.push('The iPhone singer app stays dark on a light system despite a saved Day theme. All four complete tab labels fit and respond to touch on small and home-indicator displays.');
  checks.push('Theme applies the selected accent throughout the app, preserves the saved choice on reload, and falls back to Pink for an unknown saved value.');

  const songOptions = (title: string) => exactButton('Options for ' + title);
  await singer.getByRole('searchbox').fill('Oasis');
  const searchBounds = await singer.getByRole('searchbox').boundingBox();
  const clearBounds = await exactButton('Clear search').boundingBox();
  assert.ok(searchBounds && clearBounds && clearBounds.y >= searchBounds.y &&
    clearBounds.y + clearBounds.height <= searchBounds.y + searchBounds.height, 'Search clear control stays inside the field under deployment CSP.');
  await singer.getByText('Wonderwall', { exact: true }).waitFor();
  await singer.getByText('Oasis · TPV', { exact: true }).waitFor();
  await exactButton('More Karaoke Nerds Results').click();
  await singer.getByText('Second Catalog Page', { exact: true }).waitFor();
  await songOptions('Wonderwall').click();
  await exactButton('Join a Room to Queue').waitFor();
  await singer.locator('.singer-song-details .singer-artwork').waitFor();
  await singer.locator('.singer-song-details').getByText('The Proper Volume', { exact: true }).waitFor();
  await singer.locator('.singer-song-details').getByText('4:12', { exact: true }).waitFor();
  assert.equal(await exactButton('Add to Queue').count(), 0);
  await exactButton('Save to Playlist for Wonderwall').click();
  await singer.getByLabel('New playlist name').fill('At the Show');
  await exactButton('Save Song').click();
  await singer.getByText('Song saved.', { exact: true }).waitFor();
  await exactButton('Back to Catalog').click();
  checks.push('Disconnected Karaoke Nerds search pages, and results save without playback or a queue action.');
  await tab('Account');
  const settings = singer.locator('ion-list.singer-settings-list');
  const singerNameRow = settings.locator('ion-item').filter({ has: singer.getByText('Singer Name', { exact: true }) });
  assert.equal(await singer.locator('.mobile-version').innerText(), version);
  assert.equal(await singer.locator('.singer-version-label').evaluate(label => getComputedStyle(label).textAlign), 'center');
  await singer.getByRole('link', { name: 'Help & Support (opens in a new page)', exact: true }).waitFor();
  assert.match(await singerNameRow.innerText(), /Not set/);
  await singerNameRow.getByRole('button', { name: /^Singer Name\b/ }).click();
  await singer.getByRole('textbox', { name: 'Singer name', exact: true }).fill('Alex');
  await exactButton('Save').click();
  await singerNameRow.getByText('Alex', { exact: true }).waitFor();
  await settings.scrollIntoViewIfNeeded();
  await singer.screenshot({ path: resolve(evidence, 'account-settings.png') });
  const sourcesRow = settings.getByRole('button', { name: 'Browse Sources', exact: true });
  await sourcesRow.click();
  const nerdsSwitch = settings.getByRole('switch', { name: 'Karaoke Nerds', exact: true });
  assert.ok(await nerdsSwitch.isChecked());
  await nerdsSwitch.click();
  await settings.getByRole('switch', { name: 'Karaoke Nerds', checked: false }).waitFor();
  await nerdsSwitch.click();
  await settings.getByRole('switch', { name: 'Karaoke Nerds', checked: true }).waitFor();
  assert.equal(await settings.getByRole('switch', { name: 'KaraFun', exact: true }).count(), 0);
  assert.equal(await settings.getByRole('switch', { name: 'Party Tyme Karaoke', exact: true }).count(), 0);
  await sourcesRow.click();
  const notificationsRow = settings.getByRole('button', { name: 'Notification Settings', exact: true });
  await notificationsRow.click();
  await settings.getByText('Device alerts require the installed Booth app for iPhone or Android.').waitFor();
  await notificationsRow.click();
  await tab('Catalog');
  await singer.getByText('Wonderwall', { exact: true }).waitFor();
  await exactButton('Room and account actions').locator('img').waitFor();
  assert.equal(await singer.getByRole('group', { name: 'Filter by source' }).count(), 0);
  await singer.screenshot({ path: resolve(evidence, 'browse.png') });
  await exactButton('Clear search').click();
  const recentSearches = singer.getByRole('list', { name: 'Recent Searches' });
  const recentOasis = recentSearches.getByRole('button', { name: 'Oasis', exact: true });
  await recentOasis.waitFor();
  const recentWidth = await recentOasis.boundingBox();
  const listWidth = await recentSearches.boundingBox();
  assert.ok(recentWidth && listWidth && recentWidth.width >= listWidth.width - 1, 'Recent searches use the full result row.');
  await recentOasis.press('Enter');
  await singer.getByText('Wonderwall', { exact: true }).waitFor();
  assert.equal(await singer.getByRole('searchbox').inputValue(), 'Oasis');
  assert.ok(await singer.locator('.singer-result-count').evaluate(count => count === document.activeElement));
  checks.push('The Account rows show the saved singer name, open notification and source settings, and keep the support link and version centered.');
  checks.push('Outside a room, saved paid-provider preferences do not add paid providers to search or Account settings.');

  await tab('Rooms');
  await exactButton('Join Room').click();
  assert.equal(await singer.getByRole('textbox', { name: 'Singer name', exact: true }).inputValue(), 'Alex');
  await singer.getByRole('dialog', { name: 'Join Room', exact: true }).waitFor();
  const agreement = singer.getByRole('checkbox', { name: 'I agree to the Room Rules', exact: true });
  const joinRoom = singer.locator('ion-modal.singer-sheet').getByRole('button', { name: 'Join Room', exact: true });
  assert.equal(await agreement.isChecked(), false);
  assert.equal(await joinRoom.isEnabled(), false);
  await agreement.check();
  await joinRoom.click();
  await nav.getByRole('tab', { name: 'Queue', exact: true }).waitFor();
  assert.deepEqual(await nav.getByRole('tab').allInnerTexts(), ['Queue', 'My Music', 'Account', 'Catalog']);
  const firstRoomTip = singer.getByText('Tap the microphone in the header to open Room & Account.', { exact: true });
  await firstRoomTip.waitFor();
  await singer.screenshot({ path: resolve(evidence, 'first-room-tip.png') });
  await exactButton('Got it').press('Enter');
  await firstRoomTip.waitFor({ state: 'hidden' });
  assert.ok(await exactButton('Room and account actions').evaluate(button => button === document.activeElement));
  await tab('Account');
  await settings.getByRole('button', { name: 'Room Tips', exact: true }).click();
  await singer.getByText('Use Queue to see who’s singing and where your request stands.').waitFor();
  await tab('Catalog');

  const refreshSearchRoom = async () => {
    const response = singer.waitForResponse(result => result.url().endsWith('/guest/snapshot') && result.ok());
    await singer.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await response;
  };
  const idleRoomSearch = async () => {
    await exactButton('Browse Host Library').waitFor();
    assert.equal(await singer.locator('.singer-result-count').textContent(), '');
    assert.equal(await singer.getByRole('group', { name: 'Filter by source' }).count(), 0);
    assert.equal(await singer.locator('.singer-result-row').count(), 0);
    assert.equal(await exactButton('Load More Songs').count(), 0);
  };
  const inbox = singer.locator('.singer-notification-center');
  const accountNotifications = settings.locator('ion-item').filter({ has: singer.getByText('Notifications', { exact: true }) });
  await tab('Account');
  await accountNotifications.click();
  await inbox.waitFor();
  const markAllRead = inbox.getByRole('button', { name: 'Mark All Read', exact: true });
  if (await markAllRead.count()) await markAllRead.click();
  await singer.locator('ion-modal.singer-sheet').getByRole('button', { name: 'Close', exact: true }).click();
  await inbox.waitFor({ state: 'hidden' });
  await tab('Catalog');
  announceIncomingOffer = true;
  show.settings({ name: show.state().name });
  await refreshSearchRoom();
  const offerToast = singer.locator('.singer-notification-toast');
  await offerToast.getByText('Song Request Received', { exact: true }).waitFor();
  await offerToast.getByText('House Singer requested Rehearsal Song.', { exact: true }).waitFor();
  const unreadBadge = exactButton('Room and account actions').locator('.singer-notification-badge');
  await unreadBadge.waitFor();
  assert.equal(await unreadBadge.textContent(), '1');
  await singer.screenshot({ path: resolve(evidence, 'mobile-notification-toast-390.png') });
  await offerToast.getByRole('button', { name: 'Dismiss notification', exact: true }).click();
  await offerToast.waitFor({ state: 'hidden' });
  await unreadBadge.waitFor();
  await singer.screenshot({ path: resolve(evidence, 'mobile-notification-badge-390.png') });
  await tab('Account');
  await singer.evaluate(() => document.addEventListener('ionModalDidPresent', event => {
    (event.target as HTMLElement).dataset.qaPresented = 'true';
  }, { once: true }));
  await accountNotifications.click();
  await singer.locator('ion-modal.singer-sheet[data-qa-presented="true"]').waitFor();
  await inbox.getByRole('button', { name: /Mark as read.*Song Request Received.*Rehearsal Song/ }).waitFor();
  await singer.screenshot({ path: resolve(evidence, 'mobile-inbox-offer-390.png') });
  await singer.setViewportSize({ width: 320, height: 700 });
  await singer.screenshot({ path: resolve(evidence, 'mobile-inbox-offer-320.png') });
  await singer.setViewportSize({ width: 390, height: 844 });
  await markAllRead.click();
  await inbox.getByText('You’re all caught up.', { exact: true }).waitFor();
  await singer.locator('ion-modal.singer-sheet').getByRole('button', { name: 'Close', exact: true }).click();
  await unreadBadge.waitFor({ state: 'detached' });
  await exactButton('Room and account actions').click();
  await singer.locator('.singer-side-drawer').getByRole('button', { name: 'Notifications', exact: true }).click();
  await inbox.getByRole('button', { name: /Song Request Received.*Rehearsal Song/ }).waitFor();
  assert.equal(await markAllRead.count(), 0, 'The same read notification persists in the menu entry.');
  await singer.locator('ion-modal.singer-sheet').getByRole('button', { name: 'Close', exact: true }).click();
  announceIncomingOffer = false;
  show.settings({ name: show.state().name });
  await tab('Catalog');
  await refreshSearchRoom();
  checks.push('A genuine incoming offer from a compatible older host appears immediately across tabs with an unread count and remains in the same Notifications center from Account and the global menu.');
  console.log('QA checkpoint: received offer toast, badge, Account and menu inbox');
  await idleRoomSearch();
  assert.equal(await singer.getByRole('searchbox').inputValue(), '');
  await refreshSearchRoom();
  await idleRoomSearch();
  const drawerMenu = singer.locator('.singer-side-drawer[data-side="menu"]:modal');
  const drawerQueue = singer.locator('.singer-side-drawer[data-side="queue"]:modal');
  const drawerPreview = singer.locator('.singer-side-drawer[data-preview]');
  const gestureDevice = await context.newCDPSession(singer);
  await gestureDevice.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 });
  const y = 340;
  const touchStart = (x: number) => gestureDevice.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
  const touchMove = (x: number, nextY = y) => gestureDevice.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: nextY }] });
  const touchFinish = (type: 'touchEnd' | 'touchCancel' = 'touchEnd') =>
    gestureDevice.send('Input.dispatchTouchEvent', { type, touchPoints: [] });
  async function dragDrawer(side: 'menu' | 'queue') {
    await singer.getByRole('heading', { name: 'Catalog', exact: true }).click();
    const width = singer.viewportSize()!.width;
    const start = side === 'menu' ? width - 8 : 8, direction = side === 'menu' ? -1 : 1;
    const routeBeforeDrag = await singer.evaluate(() => history.state);
    await touchStart(start);
    await touchMove(start + direction * 24);
    for (const distance of [76, 210]) {
      await touchMove(start + direction * distance);
      await singer.waitForFunction(({ side, width, distance }) => {
        const preview = document.querySelector<HTMLDialogElement>('dialog[data-preview]');
        const rect = preview?.getBoundingClientRect();
        if (!rect || !preview?.inert || preview.matches(':modal')) return false;
        const visible = side === 'menu' ? width - rect.left : rect.right;
        return Math.abs(visible - distance) <= 2;
      }, { side, width, distance });
    }
    assert.deepEqual(await singer.evaluate(() => history.state), routeBeforeDrag,
      'The drawer follows the touch before committing navigation.');
    await singer.screenshot({ path: resolve(evidence, `global-${side}-dragging-390.png`) });
    await touchFinish();
  }
  const width = singer.viewportSize()!.width;
  const routeBeforeCancel = await singer.evaluate(() => history.state);
  await touchStart(width - 8);
  await touchMove(width - 32);
  await touchMove(width - 46);
  await drawerPreview.waitFor();
  await touchFinish();
  await drawerPreview.waitFor({ state: 'hidden' });
  assert.deepEqual(await singer.evaluate(() => history.state), routeBeforeCancel,
    'A short release leaves the underlying route untouched.');
  await touchStart(8);
  await touchMove(32);
  await touchMove(168);
  await drawerPreview.waitFor();
  await touchFinish('touchCancel');
  await drawerPreview.waitFor({ state: 'hidden' });
  assert.deepEqual(await singer.evaluate(() => history.state), routeBeforeCancel,
    'An interrupted drag never opens the drawer.');
  await touchStart(width - 8);
  await touchMove(width - 12, y - 80);
  await touchFinish();
  assert.equal(await drawerPreview.count(), 0, 'Scrolling near the edge does not reveal a drawer.');
  await dragDrawer('menu');
  await drawerMenu.waitFor();
  await drawerMenu.getByRole('button', { name: 'Close', exact: true }).and(singer.locator(':focus')).waitFor();
  await drawerMenu.getByRole('button', { name: 'Room Details', exact: true }).waitFor();
  await drawerMenu.getByRole('button', { name: 'View Profile', exact: true }).waitFor();
  await drawerMenu.getByRole('button', { name: 'My Playlists', exact: true }).waitFor();
  await drawerMenu.getByRole('button', { name: /Invite a Friend/i }).waitFor();
  await drawerMenu.getByRole('button', { name: 'Leave Room', exact: true }).waitFor();
  const menuRect = await drawerMenu.boundingBox();
  assert.ok(menuRect && menuRect.x > 0 && menuRect.x + menuRect.width >= 389, 'Global menu anchors to the right side.');
  await singer.screenshot({ path: resolve(evidence, 'global-right-menu-390.png') });
  await singer.keyboard.press('Escape');
  await drawerMenu.waitFor({ state: 'hidden' });
  await dragDrawer('queue');
  await drawerQueue.waitFor();
  await drawerQueue.getByRole('heading', { name: 'Coming Up', exact: true }).waitFor();
  await drawerQueue.getByRole('button', { name: 'Song details for Rehearsal Song', exact: true }).waitFor();
  const queueDrawerRect = await drawerQueue.boundingBox();
  assert.ok(queueDrawerRect && Math.abs(queueDrawerRect.x) < 1 && queueDrawerRect.width < 390, 'Global queue anchors to the left side.');
  await singer.screenshot({ path: resolve(evidence, 'global-left-queue-390.png') });
  await touchStart(280);
  await touchMove(256);
  await touchMove(190);
  await singer.waitForFunction(() => {
    const panel = document.querySelector('dialog[data-side="queue"]:modal');
    if (!panel) return false;
    const alpha = getComputedStyle(panel, '::backdrop').backgroundColor;
    return Math.abs(panel.getBoundingClientRect().left + 90) <= 2 &&
      alpha !== 'rgba(0, 0, 0, 0.56)' && alpha !== 'rgba(0, 0, 0, 0)';
  });
  await touchMove(100);
  await touchFinish();
  await drawerQueue.waitFor({ state: 'hidden' });
  await singer.setViewportSize({ width: 320, height: 700 });
  await exactButton('Room and account actions').click();
  await drawerMenu.waitFor();
  const initialClose = await drawerMenu.getByRole('button', { name: 'Close', exact: true }).boundingBox();
  await drawerMenu.getByRole('button', { name: 'Leave Room', exact: true }).scrollIntoViewIfNeeded();
  const scrolledClose = await drawerMenu.getByRole('button', { name: 'Close', exact: true }).boundingBox();
  assert.ok(initialClose && scrolledClose && Math.abs(initialClose.y - scrolledClose.y) <= 1 && scrolledClose.y >= 0,
    'Close remains pinned while scrolling to the last mobile menu action.');
  await singer.screenshot({ path: resolve(evidence, 'global-right-menu-320.png') });
  await drawerMenu.getByRole('button', { name: 'Close', exact: true }).click();
  await drawerMenu.waitFor({ state: 'hidden' });
  await singer.setViewportSize({ width: 390, height: 844 });
  await gestureDevice.send('Emulation.setTouchEmulationEnabled', { enabled: false });
  await gestureDevice.detach();
  checks.push('The right menu and left Queue track touch before release, cancel short/interrupted swipes, leave vertical scroll alone, and close by outward swipe, Escape or button.');
  console.log('QA checkpoint: actual left and right touch gestures with sticky drawer header');
  await singer.getByRole('button', { name: /Now Playing:? Rehearsal Song/ }).first().click();
  // Use a synthetic image fixture for the canonical artwork URL; never contact a real provider.
  await singer.route('https://i.ytimg.com/vi/RoomTest001/hqdefault.jpg', route =>
    route.fulfill({ status: 200, contentType: 'image/webp', path: resolve('assets/branding/mobile/playing-photo.webp') }));
  announceArtwork = true;
  await refreshSearchRoom();
  await exactButton('View full-screen song artwork').waitFor();
  await exactButton('View full-screen song artwork').click();
  const fullArtwork = singer.getByRole('dialog', { name: 'Artwork for Rehearsal Song' });
  await fullArtwork.waitFor();
  const modalImage = singer.locator('ion-modal.singer-artwork-modal img[alt="Video thumbnail for Rehearsal Song"]');
  await modalImage.waitFor({ state: 'visible' });
  assert.ok(await modalImage.evaluate(async image => {
    await (image as HTMLImageElement).decode();
    return (image as HTMLImageElement).naturalWidth > 0;
  }));
  await singer.screenshot({ path: resolve(evidence, 'now-playing-full-artwork-390.png') });
  await exactButton('Close artwork').click();
  await fullArtwork.waitFor({ state: 'hidden' });
  checks.push('Now Playing uses the bundled fallback until a canonical public song thumbnail is available, then opens full-screen artwork.');
  announceArtwork = false;
  await refreshSearchRoom();
  await exactButton('Close Now Playing').click();
  await tab('Catalog');
  const connectedMark = exactButton('Room and account actions').locator('.singer-connected-mark');
  await connectedMark.waitFor();
  const playingWave = connectedMark.locator('.singer-playing-wave');
  for (const section of ['Queue', 'My Music', 'Account', 'Catalog']) {
    await tab(section);
    await playingWave.waitFor();
    await singer.locator('.singer-workspace-dock .singer-now-mini').waitFor();
    assert.ok(await exactButton('Room and account actions').getAttribute('aria-describedby'));
    assert.equal(await playingWave.locator('span').count(), 5);
    assert.equal(await connectedMark.evaluate(mark => getComputedStyle(mark).animationName), 'singer-playing-glow');
  }
  await singer.screenshot({ path: resolve(evidence, 'playing-mark-search.png') });
  await singer.emulateMedia({ reducedMotion: 'reduce' });
  assert.equal(await connectedMark.evaluate(mark => getComputedStyle(mark).animationName), 'none');
  assert.equal(await playingWave.locator('span').first().evaluate(bar => getComputedStyle(bar).animationName), 'none');
  await singer.screenshot({ path: resolve(evidence, 'playing-mark-reduced-motion.png') });
  await singer.emulateMedia({ reducedMotion: 'no-preference' });
  stageStatus = 'paused';
  await refreshSearchRoom();
  await playingWave.waitFor({ state: 'detached' });
  assert.equal(await connectedMark.evaluate(mark => getComputedStyle(mark).animationName), 'none');
  assert.equal(await exactButton('Room and account actions').getAttribute('aria-describedby'), null);
  await singer.screenshot({ path: resolve(evidence, 'playing-mark-paused.png') });
  stageStatus = 'playing';
  await refreshSearchRoom();
  await playingWave.waitFor();
  assert.ok(await singer.locator('.singer-now-mini .singer-playing-wave').isVisible());
  checks.push('The header mark animates in every singer tab during confirmed playback, stays visible without motion when requested, and stops when the host pauses.');
  for (const [name, accent] of [['Purple', 'rgb(172, 131, 255)'], ['Blue', 'rgb(14, 183, 255)'], ['Pink', 'rgb(255, 128, 186)']]) {
    await tab('Account');
    const theme = singer.getByRole('radiogroup', { name: 'Theme color' });
    if (!await theme.isVisible()) await settings.getByRole('button', { name: /^Theme\b/ }).click();
    await theme.getByRole('radio', { name }).click();
    await tab('Catalog');
    await singer.getByRole('heading', { name: 'Catalog', exact: true }).click();
    const style = await connectedMark.evaluate(mark => {
      const glyph = getComputedStyle(mark, '::before');
      return { accent: glyph.backgroundColor, mask: glyph.maskImage, glow: getComputedStyle(mark).filter };
    });
    assert.equal(style.accent, accent);
    assert.match(style.mask, /data:image\/svg\+xml/);
    assert.match(style.glow, /drop-shadow/);
    await singer.screenshot({ path: resolve(evidence, 'connected-mark-' + name.toLowerCase() + '.png') });
  }
  await singer.setViewportSize({ width: 320, height: 640 });
  await singer.screenshot({ path: resolve(evidence, 'room-search-idle-320.png') });
  await singer.getByRole('searchbox').fill('..');
  await idleRoomSearch();
  await exactButton('Browse Host Library').click();
  assert.equal(await singer.getByRole('searchbox').inputValue(), '');
  await songOptions('Room Match 0').waitFor();
  await singer.getByText('Host Library · A–Z by title', { exact: true }).waitFor();
  assert.equal(await exactButton('Browse Host Library').getAttribute('aria-pressed'), 'true');
  await singer.screenshot({ path: resolve(evidence, 'room-search-host-library-320.png') });
  const lastSavedSong = songOptions('Room Match 54');
  assert.equal(await lastSavedSong.count(), 0);
  await exactButton('Load More Songs').click();
  await lastSavedSong.waitFor();
  await tab('Queue');
  await tab('Catalog');
  await lastSavedSong.waitFor();
  await exactButton('Browse Host Library').click();
  await idleRoomSearch();
  await exactButton('Browse Karaoke Nerds').click();
  await songOptions('Wonderwall').waitFor();
  await singer.getByText('Karaoke Nerds · Recently added', { exact: true }).waitFor();
  assert.equal(await exactButton('Browse Karaoke Nerds').getAttribute('aria-pressed'), 'true');
  await singer.screenshot({ path: resolve(evidence, 'room-search-karaoke-nerds-320.png') });
  await exactButton('More Karaoke Nerds Results').click();
  await songOptions('Older Public Arrangement').waitFor();
  await songOptions('Wonderwall').click();
  await exactButton('Add to Queue').waitFor();
  await exactButton('Back to Catalog').click();
  await singer.getByRole('searchbox').fill('Wonderwall');
  await songOptions('Wonderwall').waitFor();
  assert.equal(await singer.getByRole('searchbox').inputValue(), 'Wonderwall');
  await exactButton('Clear search').click();
  await idleRoomSearch();
  await singer.setViewportSize({ width: 390, height: 844 });
  checks.push('Joined Search starts empty and stays empty when cleared or refreshed. Explicit host and Karaoke Nerds browse choices have correct sort labels, paginate, and lead into room search.');

  await singer.getByRole('searchbox').fill('Catalog Fixture');
  await songOptions('Catalog Fixture').waitFor();
  assert.equal(await songOptions('KaraFun Recording').count(), 0);
  assert.equal(await songOptions('Party Tyme Recording').count(), 0);
  await singer.screenshot({ path: resolve(evidence, 'room-no-subscription.png') });
  subscribedSources = ['karafun'];
  await refreshSearchRoom();
  await songOptions('KaraFun Recording').waitFor();
  await exactButton('KaraFun').waitFor();
  assert.equal(await exactButton('Party Tyme Karaoke').count(), 0);
  assert.equal(await songOptions('Party Tyme Recording').count(), 0);
  await singer.screenshot({ path: resolve(evidence, 'room-karafun-subscription.png') });
  await songOptions('KaraFun Recording').click();
  const paidSongDetails = singer.getByRole('region', { name: 'KaraFun Recording', exact: true });
  await paidSongDetails.waitFor();
  await exactButton('Add to Queue').waitFor();
  const karaokeKey = paidSongDetails.getByRole('group', { name: 'Key', exact: true });
  assert.equal(await karaokeKey.count(), 0);
  await singer.screenshot({ path: resolve(evidence, 'kara-fun-legacy-host-390.png') });
  // Force a fresh read even when the preceding snapshot was less than a second ago.
  const refreshAdjustmentCapability = async () => {
    const response = singer.waitForResponse(result => result.url().endsWith('/guest/snapshot') && result.ok());
    await singer.evaluate(() => window.dispatchEvent(new Event('online')));
    const snapshot = await (await response).json();
    assert.equal(snapshot.requestAdjustmentsAllSources, allSourceAdjustments ? true : undefined);
  };
  allSourceAdjustments = true;
  await refreshAdjustmentCapability();
  await karaokeKey.waitFor();
  await exactButton('Increase key').click();
  await exactButton('Decrease tempo').click();
  await paidSongDetails.getByText('+1 st', { exact: true }).waitFor();
  await paidSongDetails.getByText('95%', { exact: true }).waitFor();
  await singer.screenshot({ path: resolve(evidence, 'kara-fun-key-tempo-390.png') });
  allSourceAdjustments = false;
  await refreshAdjustmentCapability();
  await karaokeKey.waitFor({ state: 'hidden' });
  assert.equal(await exactButton('Add to Queue').isEnabled(), true);
  allSourceAdjustments = true;
  subscribedSources = ['partytyme'];
  await refreshAdjustmentCapability();
  await paidSongDetails.waitFor({ state: 'hidden' });
  assert.equal(await exactButton('KaraFun').count(), 0);
  assert.equal(await songOptions('KaraFun Recording').count(), 0);
  await exactButton('Party Tyme Karaoke').waitFor();
  await songOptions('Party Tyme Recording').waitFor();
  await singer.setViewportSize({ width: 320, height: 700 });
  await songOptions('Party Tyme Recording').click();
  const partyTymeDetails = singer.getByRole('region', { name: 'Party Tyme Recording', exact: true });
  await partyTymeDetails.getByRole('group', { name: 'Key', exact: true }).waitFor();
  await partyTymeDetails.getByRole('group', { name: 'Tempo', exact: true }).waitFor();
  await exactButton('Decrease key').click();
  await exactButton('Increase tempo').click();
  await partyTymeDetails.getByText('-1 st', { exact: true }).waitFor();
  await partyTymeDetails.getByText('105%', { exact: true }).waitFor();
  await singer.screenshot({ path: resolve(evidence, 'party-tyme-key-tempo-320.png') });
  await exactButton('Back to Catalog').click();
  await singer.setViewportSize({ width: 390, height: 844 });
  checks.push('KaraFun and Party Tyme expose Key and Tempo only with the all-source snapshot capability. A live downgrade removes the controls while ordinary queueing stays available.');
  await singer.getByRole('searchbox').fill('Oasis');
  await songOptions('Room Match 0').waitFor();
  checks.push('Legacy hosts hide both providers. Each paid access flag unlocks only its own provider and revoking access closes an already-open paid song screen.');

  await exactButton('Room and account actions').click();
  await singer.getByRole('button', { name: /^Applause/ }).click();
  await singer.getByText('Applause sent.', { exact: true }).waitFor();
  assert.equal(recordedApplause, 1);
  await openRoomDetails();
  const roomOptions = singer.getByRole('region', { name: 'Room Options' });
  await roomOptions.getByRole('button', { name: 'Favorite This Room', exact: true }).click();
  await roomOptions.getByRole('button', { name: 'Remove Favorite Room', exact: true }).waitFor();
  await roomOptions.getByRole('button', { name: 'Copy Invitation', exact: true }).waitFor();
  await roomOptions.getByRole('button', { name: 'Availability', exact: true }).press('Enter');
  await roomOptions.getByRole('spinbutton', { name: 'Minutes away' }).waitFor();
  await roomOptions.getByRole('button', { name: 'Availability', exact: true }).press('Enter');
  await roomOptions.getByRole('spinbutton', { name: 'Minutes away' }).waitFor({ state: 'hidden' });
  await exactButton('Leave Room').focus();
  await exactButton('Leave Room').scrollIntoViewIfNeeded();
  const joinedMain = await singer.locator('.singer-workspace-main').boundingBox();
  const roomDock = await singer.locator('.singer-workspace-dock').boundingBox();
  const leaveRoom = await exactButton('Leave Room').boundingBox();
  assert.ok(joinedMain && roomDock && leaveRoom && joinedMain.y + joinedMain.height <= roomDock.y + 1 &&
    leaveRoom.y + leaveRoom.height <= joinedMain.y + joinedMain.height, 'The last room option scrolls fully clear of the mini-player.');
  assert.equal(await exactButton('Cast Photo').count(), 0, 'A host without photo review cannot receive photos from the mobile app.');
  assert.equal(recordedPhotos, 0);
  await tab('Catalog');
  checks.push('Joined Rooms groups options, supports keyboard disclosure, reaches Leave Room above the mini-player, and hides Cast Photo for legacy hosts.');
  assert.equal(await singer.getByText('Party Tyme Recording').count(), 0);
  const roomLaterResult = songOptions('Room Match 54');
  assert.equal(await roomLaterResult.count(), 0);
  await exactButton('Load More Songs').click();
  await roomLaterResult.waitFor();
  await songOptions('Wonderwall').click();
  const songDetails = singer.locator('.singer-song-screen');
  const songIdentity = songDetails.locator('.singer-song-identity');
  await songIdentity.getByText('Oasis', { exact: true }).waitFor();
  await songIdentity.getByText('Karaoke Nerds', { exact: true }).waitFor();
  await songIdentity.locator('.singer-artwork').waitFor();
  const queueTrack = songDetails.getByRole('button', { name: 'Add to Queue', exact: true });
  const requestForSinger = songDetails.getByRole('button', { name: 'Request for a singer', exact: true });
  const starTrack = songDetails.getByRole('button', { name: 'Star Wonderwall', exact: true });
  const saveTrack = songDetails.getByRole('button', { name: 'Save to Playlist for Wonderwall', exact: true });
  await queueTrack.waitFor();
  await singer.locator('.singer-workspace-dock .singer-now-mini').waitFor();
  await requestForSinger.waitFor();
  await songDetails.getByRole('heading', { name: 'Wonderwall', exact: true }).and(singer.locator(':focus')).waitFor();
  assert.equal(await singer.locator('ion-modal').count(), 0, 'Song actions do not depend on presenting an overlay.');
  assert.equal(await singer.getByRole('searchbox').count(), 0, 'Search is hidden on the details screen.');
  await singer.screenshot({ path: resolve(evidence, 'song-actions.png') });
  const favoriteArtist = songDetails.getByRole('button', { name: 'Favorite Artist', exact: true });
  await favoriteArtist.waitFor();
  const [queueRect, offerRect, starRect, saveRect, favoriteRect] = await Promise.all([
    queueTrack.boundingBox(), requestForSinger.boundingBox(), starTrack.boundingBox(), saveTrack.boundingBox(), favoriteArtist.boundingBox(),
  ]);
  assert.ok(queueRect && offerRect && starRect && saveRect && favoriteRect);
  assert.ok(starRect.y - queueRect.y - queueRect.height >= 8, 'The queue and save actions need a visible vertical gap.');
  assert.ok(offerRect.y - favoriteRect.y - favoriteRect.height >= 8, 'Request for a singer follows favorite artist with a clear gap.');
  assert.ok(Math.abs(offerRect.width - queueRect.width) <= 1 && Math.abs(offerRect.x - queueRect.x) <= 1,
    'Request for a singer is a full-width secondary action aligned with Add to Queue.');
  assert.ok(favoriteRect.y - saveRect.y - saveRect.height >= 8, 'Favorite artist follows the save actions.');
  assert.ok(saveRect.x - starRect.x - starRect.width >= 8 && Math.abs(starRect.height - saveRect.height) <= 2,
    'Star and Save to Playlist need matching heights and a visible horizontal gap.');
  assert.equal(await queueTrack.evaluate(element => getComputedStyle(element).backgroundColor), 'rgb(19, 120, 58)');
  assert.equal(await requestForSinger.evaluate(element => getComputedStyle(element).backgroundColor), 'rgb(7, 9, 13)');
  assert.equal(await favoriteArtist.evaluate(element => getComputedStyle(element).backgroundColor), 'rgb(98, 24, 235)');
  await favoriteArtist.click();
  const removeArtist = songDetails.getByRole('button', { name: 'Remove Favorite Artist', exact: true });
  await removeArtist.waitFor();
  assert.equal(await removeArtist.evaluate(element => getComputedStyle(element).backgroundColor), 'rgb(245, 197, 66)');
  await songDetails.getByText('Favorite artists updated.', { exact: true }).waitFor();
  await singer.screenshot({ path: resolve(evidence, 'song-actions-favorite.png') });
  await removeArtist.click();
  await favoriteArtist.waitFor();
  const roomScroll = singer.locator('.singer-workspace-main');
  const originalViewport = singer.viewportSize();
  assert.ok(originalViewport);
  await singer.setViewportSize({ width: 320, height: 400 });
  await queueTrack.scrollIntoViewIfNeeded();
  assert.ok(await queueTrack.isEnabled());
  await saveTrack.scrollIntoViewIfNeeded();
  const lastAction = await saveTrack.boundingBox();
  assert.ok(lastAction && lastAction.y >= 0 && lastAction.y + lastAction.height <= 401,
    'The details screen should scroll its actions into a short viewport.');
  await singer.screenshot({ path: resolve(evidence, 'song-actions-short.png') });
  await singer.setViewportSize(originalViewport);
  checks.push('The joined song details screen opens without a modal, focuses its heading, and scrolls the actions into a short viewport.');
  await requestForSinger.click();
  assert.equal(await requestForSinger.getAttribute('aria-expanded'), 'true');
  const singerPicker = songDetails.getByRole('combobox', { name: 'Choose a singer' });
  const sendOffer = songDetails.getByRole('button', { name: 'Send offer', exact: true });
  await singerPicker.selectOption({ label: 'House Singer' });
  await sendOffer.scrollIntoViewIfNeeded();
  await singer.screenshot({ path: resolve(evidence, 'song-offer-expanded.png') });
  await songDetails.getByRole('button', { name: 'Cancel', exact: true }).click();
  await requestForSinger.and(singer.locator(':focus')).waitFor();
  assert.equal(await requestForSinger.getAttribute('aria-expanded'), 'false');
  assert.deepEqual(songOffers, []);
  await requestForSinger.click();
  await singerPicker.selectOption({ label: 'House Singer' });
  await sendOffer.click();
  await songDetails.getByRole('alert').filter({ hasText: 'The host could not accept the offer.' }).waitFor();
  assert.equal(await singerPicker.inputValue(), 'fixture-singer');
  await sendOffer.click();
  await songDetails.getByRole('status').filter({ hasText: 'Offer sent to House Singer.' }).waitFor();
  assert.deepEqual(songOffers, Array.from({ length: 2 }, () => ({
    action: 'offer', versionId: 'youtube_Video123456', targetId: 'fixture-singer',
  })));
  checks.push('The full-width singer offer expands in place, cancels back to the opener, and preserves the selected singer through a rejected offer and retry.');
  console.log('QA checkpoint: song action hierarchy and retryable singer offer');
  await exactButton('Star Wonderwall').click();
  await singer.getByRole('button', { name: 'Remove Wonderwall from starred songs', pressed: true }).waitFor();
  assert.equal(show.state().queue.length, 0);
  await exactButton('Back to Catalog').click();
  await songOptions('Wonderwall').and(singer.locator(':focus')).waitFor();
  await singer.getByRole('searchbox').focus();
  await roomLaterResult.scrollIntoViewIfNeeded();
  const laterScroll = await roomScroll.evaluate(element => element.scrollTop);
  assert.ok(laterScroll > 0);
  await roomLaterResult.click();
  const laterDetails = singer.getByRole('region', { name: 'Room Match 54', exact: true });
  await laterDetails.waitFor();
  await singer.setViewportSize({ width: 390, height: 540 });
  const laterQueue = laterDetails.getByRole('button', { name: 'Add to Queue', exact: true });
  await laterQueue.scrollIntoViewIfNeeded();
  const resizedQueue = await laterQueue.boundingBox();
  assert.ok(resizedQueue && resizedQueue.y >= 0 && resizedQueue.y + resizedQueue.height <= 541,
    'Queue remains reachable after a simulated keyboard resize.');
  await singer.setViewportSize(originalViewport);
  await singer.keyboard.press('Escape');
  await laterDetails.waitFor({ state: 'hidden' });
  await roomLaterResult.and(singer.locator(':focus')).waitFor();
  assert.ok(Math.abs(await roomScroll.evaluate(element => element.scrollTop) - laterScroll) <= 2,
    'Returning from song details restores the Search scroll position.');
  await roomLaterResult.click();
  await laterDetails.waitFor();
  await singer.screenshot({ path: resolve(evidence, 'song-actions-scrolled.png') });
  show.registerSinger(crypto.randomUUID(), 'Another Rehearsal Singer');
  const refreshed = singer.waitForResponse(response => response.url().endsWith('/guest/snapshot') && response.ok());
  await singer.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await refreshed;
  await laterDetails.waitFor();
  assert.ok(await exactButton('Add to Queue').isEnabled(), 'The page-two song remains queueable after a background refresh.');
  await exactButton('Back to Catalog').click();
  await roomLaterResult.and(singer.locator(':focus')).waitFor();
  assert.equal(await roomScroll.locator('.singer-result-row').count(), 56);
  assert.ok(Math.abs(await roomScroll.evaluate(element => element.scrollTop) - laterScroll) <= 2,
    'Room refresh keeps the loaded pages and Search scroll anchor.');
  await roomLaterResult.click();
  await laterDetails.waitFor();
  await exactButton('Increase key').click();
  await exactButton('Increase key').click();
  await exactButton('Decrease tempo').click();
  await singer.getByText('+2 st', { exact: true }).waitFor();
  await singer.getByText('95%', { exact: true }).waitFor();
  const keyGroup = laterDetails.getByRole('group', { name: 'Key', exact: true });
  const tempoGroup = laterDetails.getByRole('group', { name: 'Tempo', exact: true });
  const [keyBounds, tempoBounds] = await Promise.all([keyGroup.boundingBox(), tempoGroup.boundingBox()]);
  assert.ok(keyBounds && tempoBounds && Math.abs(keyBounds.y - tempoBounds.y) <= 1 &&
    tempoBounds.x >= keyBounds.x + keyBounds.width, 'Key and Tempo use the same row on a standard phone.');
  await singer.screenshot({ path: resolve(evidence, 'song-key-tempo-actions-390.png') });
  await singer.setViewportSize({ width: 320, height: 700 });
  await keyGroup.scrollIntoViewIfNeeded();
  const [compactKey, compactTempo] = await Promise.all([keyGroup.boundingBox(), tempoGroup.boundingBox()]);
  assert.ok(compactKey && compactTempo && Math.abs(compactKey.y - compactTempo.y) <= 1 &&
    compactTempo.x >= compactKey.x + compactKey.width, 'Key and Tempo use the same row at 320px with normal text.');
  for (const group of [keyGroup, tempoGroup]) {
    const fits = await group.evaluate(element => {
      const steppers = element.querySelector('.singer-adjustment-stepper')!;
      const [minus, output, plus] = Array.from(steppers.children).map(child => child.getBoundingClientRect());
      const bounds = element.getBoundingClientRect();
      return minus.width >= 44 && plus.width >= 44 && minus.height >= 44 && plus.height >= 44 &&
        minus.left >= bounds.left && plus.right <= bounds.right + 1 && output.left >= minus.right &&
        output.right <= plus.left && steppers.scrollWidth <= steppers.clientWidth + 1;
    });
    assert.ok(fits, 'Both compact adjustment controls retain 44px targets, independent readable values and no horizontal overflow.');
  }
  await singer.locator('.singer-workspace-dock .singer-now-mini').waitFor();
  await singer.screenshot({ path: resolve(evidence, 'song-key-tempo-actions-320.png') });
  const compactRequest = laterDetails.getByRole('button', { name: 'Request for a singer', exact: true });
  await compactRequest.scrollIntoViewIfNeeded();
  await singer.locator('.singer-workspace-main').evaluate(element => element.scrollBy(0, 20));
  const [requestBounds, dockBounds] = await Promise.all([compactRequest.boundingBox(), singer.locator('.singer-workspace-dock').boundingBox()]);
  assert.ok(requestBounds && dockBounds && requestBounds.y + requestBounds.height <= dockBounds.y - 10,
    'The last song action scrolls clear of the fixed mini-player and navigation with breathing room at 320px.');
  await singer.screenshot({ path: resolve(evidence, 'song-key-tempo-actions-320-scrolled.png') });
  await singer.setViewportSize(originalViewport);
  assert.equal(await exactButton('Remember Key & Speed').count(), 0);
  await singer.getByText('Key and tempo remembered.', { exact: true }).waitFor();
  await exactButton('Back to Catalog').click();
  await roomLaterResult.click();
  await singer.getByText('+2 st', { exact: true }).waitFor();
  await singer.getByText('95%', { exact: true }).waitFor();
  await exactButton('Add to Queue').click();
  await singer.getByText('Request received.', { exact: true }).waitFor();
  assert.equal(show.state().queue.length, 1);
  assert.equal(show.state().queue[0].songId, 'youtube_RoomTest054');
  assert.deepEqual(recordedAdjustments, { key: 2, tempo: 95 });
  await singer.getByText('Your turn · #1', { exact: true }).waitFor();
  const myTurnCard = singer.getByRole('region', { name: 'My Turn' });
  await myTurnCard.getByText('~3 min', { exact: true }).waitFor();
  assert.equal(await myTurnCard.getByRole('progressbar', { name: 'Progress of the current performance' }).getAttribute('value'), '75');
  await singer.screenshot({ path: resolve(evidence, 'my-turn-390.png') });
  await singer.setViewportSize({ width: 320, height: 700 });
  await singer.screenshot({ path: resolve(evidence, 'my-turn-320.png') });
  await singer.setViewportSize(originalViewport);
  await singer.screenshot({ path: resolve(evidence, 'queue.png') });
  const queueSong = singer.locator('.singer-queue-row').getByRole('button', { name: 'Song details for Room Match 54', exact: true });
  const requestSong = singer.locator('.singer-request-song').filter({ hasText: 'Room Match 54' });
  for (const opener of [singer.locator('.singer-turn-song'), queueSong, requestSong]) {
    await opener.click();
    await exactButton('Add to Queue').waitFor();
    await exactButton('Back to Queue').click();
    await opener.and(singer.locator(':focus')).waitFor();
  }
  const stageSong = singer.locator('.singer-now-song');
  await stageSong.click();
  await exactButton('Add to Queue').waitFor();
  await singer.screenshot({ path: resolve(evidence, 'queue-now-playing-song-details.png') });
  await exactButton('Back to Queue').click();
  await stageSong.and(singer.locator(':focus')).waitFor();
  ambiguousStage = true;
  await singer.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  const unknownSong = singer.getByRole('button', { name: 'Song details for Ambiguous Song', exact: true });
  await unknownSong.click();
  const versions = singer.getByRole('list', { name: 'Available versions' });
  await versions.waitFor();
  assert.equal(await versions.getByRole('button').count(), 2);
  assert.equal(await exactButton('Add to Queue').count(), 0, 'A title-only reference needs explicit version selection.');
  await singer.screenshot({ path: resolve(evidence, 'ambiguous-queue-versions.png') });
  await versions.getByRole('button').nth(1).click();
  await exactButton('Add to Queue').waitFor();
  await exactButton('Back to Queue').click();
  ambiguousStage = false;
  await singer.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  checks.push('Queue, own turn and requests, the now-playing card, and title-only rotation entries open shared details with verified or explicitly selected versions.');
  console.log('QA checkpoint: automatic key and tempo persistence and exact recording queue');
  await singer.getByRole('button', { name: /Now Playing:? Rehearsal Song/ }).first().click();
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
  await singer.locator('.singer-playing-title').getByRole('button').click();
  await exactButton('Add to Queue').waitFor();
  await exactButton('Back to Now Playing').click();
  await singer.locator('.singer-playing-next').getByRole('button').click();
  await exactButton('Add to Queue').waitFor();
  await exactButton('Back to Now Playing').click();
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
  await tab('My Music');
  await singer.getByRole('button', { name: 'At the Show 2 songs' }).click();
  const playlistSong = singer.getByRole('button', { name: /^Song details for Wonderwall/ });
  await singer.screenshot({ path: resolve(evidence, 'joined-playlist-song-rows.png') });
  await playlistSong.click();
  await exactButton('Add to Queue').waitFor();
  await singer.screenshot({ path: resolve(evidence, 'joined-playlist-song-details.png') });
  await exactButton('Back to At the Show').click();
  await playlistSong.and(singer.locator(':focus')).waitFor();
  await playlistSong.click();
  await exactButton('Add to Queue').click();
  await singer.getByText('Request received.', { exact: true }).waitFor();
  assert.equal(show.state().queue.filter(entry => entry.status === 'accepted').at(-1)?.songId, 'youtube_Video123456');
  assert.equal(show.start()?.songId, 'youtube_Video123456');
  show.finish();
  await singer.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await tab('My Music');
  await exactButton('Back to My Music').click();
  const completedSong = singer.getByRole('region', { name: 'Performance history' }).getByRole('button', { name: /^Song details for Wonderwall/ });
  await completedSong.waitFor();
  await singer.screenshot({ path: resolve(evidence, 'performance-history-song.png') });
  await completedSong.click();
  await exactButton('Add to Queue').waitFor();
  await exactButton('Back to My Music').click();
  await completedSong.and(singer.locator(':focus')).waitFor();
  await tab('Catalog');
  await singer.locator('#singer-mini-song').click();
  await exactButton('Add to Queue').waitFor();
  await exactButton('Back to Catalog').click();
  await singer.locator('#singer-mini-song').and(singer.locator(':focus')).waitFor();
  assert.equal(await singer.getByRole('searchbox').inputValue(), 'Oasis', 'Playlist lookup preserves the independent search.');
  checks.push('Saved playlist tracks, completed performance history, and the mini-player open shared details, restore focus on Back, and request the exact host recording without changing Search.');
  console.log('QA checkpoint: playlist/history/mini-player navigation and exact queue recording');
  // A failed snapshot must mark the cached view stale without dropping the singer or replaying a command.
  await openRoomDetails();
  const snapshotRoute = '**/guest/snapshot';
  const offlineSnapshot = (route: Route) => route.fulfill({ status: 503, json: { error: 'Room offline' } });
  await singer.route(snapshotRoute, offlineSnapshot);
  await exactButton('Refresh').click();
  await singer.getByText(/Reconnecting to this room automatically\./).waitFor();
  assert.equal(await singer.getByText('Connected', { exact: true }).count(), 0);
  assert.equal(await singer.locator('.singer-badge-live').count(), 0);
  await connectedMark.waitFor({ state: 'detached' });
  assert.equal(await singer.locator('.singer-playing-wave').count(), 0, 'Playback indicators must not animate when the room snapshot is stale.');
  await exactButton('Room and account actions').locator('img').waitFor();
  await singer.locator('.singer-workspace-main').evaluate(main => main.scrollTo(0, 0));
  await singer.screenshot({ path: resolve(evidence, 'reconnecting-mark.png') });
  await singer.getByText(/Last updated at/).waitFor();
  await singer.unroute(snapshotRoute, offlineSnapshot);
  await exactButton('Reconnect').click();
  await singer.getByText('Connected', { exact: true }).waitFor();
  await connectedMark.waitFor();
  checks.push('The header mark uses the selected accent while connected, restores the full-color mark while stale, and glows again after reconnecting.');
  assert.equal(show.state().queue.filter(entry => ['accepted', 'playing'].includes(entry.status)).length, 0);
  checks.push('Foreground refresh preserves page-two scroll and the open song grant. Snapshot loss shows stale status and reconnect does not replay requests.');
  announceStage = false;
  await exactButton('Refresh').click();
  await tab('Queue');
  await singer.getByText(/Live room rotation requires a compatible/).waitFor();
  await tab('Catalog');
  assert.equal(await exactButton('Party Tyme Karaoke').count(), 1);
  checks.push('The host subscription gate is independent of live stage support; older room projections retain request management.');

  const roomPage = await context.newPage();
  roomPage.on('pageerror', error => errors.push(error.message));
  await roomPage.goto(origin + '/' + slug);
  await roomPage.getByLabel('Your name').fill('Browser Guest');
  await roomPage.getByRole('checkbox', { name: 'I agree to the Room Rules', exact: true }).check();
  await roomPage.getByRole('button', { name: 'Join the show', exact: true }).click();
  await roomPage.getByText('Hello, Browser Guest!', { exact: true }).waitFor();
  assert.equal(await roomPage.locator('.singer-songs').first().count(), 0);
  await roomPage.getByLabel('Search host library').fill('Wonderwall');
  const requestsBeforeStar = show.state().queue;
  await roomPage.getByRole('button', { name: 'Star Wonderwall', exact: true }).click();
  await roomPage.getByText("Browser Guest's Starred Songs (1)", { exact: true }).waitFor();
  assert.deepEqual(show.state().queue, requestsBeforeStar);
  await roomPage.close();

  await openRoomDetails();
  await exactButton('Leave Room').click();
  await singer.getByRole('heading', { name: 'Favorite Rooms', exact: true }).waitFor();
  await singer.screenshot({ path: resolve(evidence, 'favorite-rooms-390.png') });
  await tab('Catalog');
  assert.equal(await singer.getByRole('searchbox').inputValue(), '');
  await singer.getByRole('searchbox').fill('Oasis');
  await singer.getByText('Wonderwall', { exact: true }).waitFor();
  assert.equal(await exactButton('KaraFun').count(), 0);
  assert.equal(await exactButton('Party Tyme Karaoke').count(), 0);
  checks.push('Nearby suggestion requires explicit join, match 56 is available after loading more, real relay requests reach the host, and public search resumes after leaving without inheriting room sources.');
  checks.push('Room actions send applause through the relay, and the song screen forwards key and speed with the selected recording.');
  await singer.reload();
  await tab('My Music');
  await singer.getByRole('button', { name: 'Starred Songs 1 song', exact: true }).waitFor();
  await singer.getByRole('button', { name: 'At the Show 2 songs' }).click();
  const tracks = singer.locator('ion-reorder-group.singer-playlist-tracks > ion-item-sliding');
  const wonderwall = tracks.filter({ hasText: 'Wonderwall' });
  const rehearsalSong = tracks.filter({ hasText: 'Rehearsal Song' });
  const swipeActions = wonderwall.locator('ion-item-options.singer-playlist-swipe-actions');
  const deleteWonderwall = swipeActions.locator('ion-item-option');
  const orderIs = async (first: string, second: string) => {
    await tracks.nth(0).locator('.singer-copy').getByText(first, { exact: true }).waitFor();
    await tracks.nth(1).locator('.singer-copy').getByText(second, { exact: true }).waitFor();
    assert.equal(await tracks.count(), 2);
  };
  const chooseTrackAction = async (title: string, action: string) => {
    await singer.evaluate(() => document.addEventListener('ionActionSheetDidPresent', event => {
      (event.target as HTMLElement).dataset.qaPresented = 'true';
    }, { once: true }));
    await exactButton('Options for ' + title).press('Enter');
    const actions = singer.locator('ion-action-sheet.singer-playlist-track-actions[data-qa-presented="true"]');
    await actions.getByRole('button', { name: action, exact: true }).press('Enter', { timeout: 5000 });
    await actions.waitFor({ state: 'hidden', timeout: 5000 });
  };
  await orderIs('Wonderwall', 'Rehearsal Song');
  const offlineTrack = singer.getByRole('button', { name: /^Song details for Wonderwall/ });
  await offlineTrack.click();
  await exactButton('Join a Room to Queue').waitFor();
  await singer.screenshot({ path: resolve(evidence, 'offline-playlist-song-details.png') });
  await exactButton('Back to At the Show').click();
  await offlineTrack.and(singer.locator(':focus')).waitFor();
  assert.equal(await exactButton('Delete Playlist').count(), 0, 'Opening a playlist must not expose a destructive playlist action.');
  assert.equal(await exactButton('Delete Wonderwall').count(), 0, 'Closed rows must not expose a destructive song action.');
  assert.equal(await deleteWonderwall.count(), 1);
  assert.equal(await swipeActions.evaluate(element => (element as HTMLIonItemOptionsElement).side), 'end',
    'A left swipe reveals Delete on the trailing side.');
  assert.equal(await deleteWonderwall.isVisible(), false, 'The swipe action should be visually hidden on entry.');
  await chooseTrackAction('Wonderwall', 'Move Down');
  await orderIs('Rehearsal Song', 'Wonderwall');

  const rename = singer.getByRole('textbox', { name: 'Playlist name', exact: true });
  assert.equal(await rename.count(), 0, 'The name remains a title until edit mode is requested.');
  const title = exactButton('Rename At the Show');
  const headingStyle = () => {
    const style = getComputedStyle(document.querySelector('header.singer-playlist-heading h1')!);
    return [style.fontFamily, style.fontSize, style.fontWeight, style.lineHeight, style.letterSpacing, style.color];
  };
  const normalTitleStyle = await singer.evaluate(headingStyle);
  const assertSelectedTitle = async () => {
    await rename.and(singer.locator(':focus')).waitFor();
    const editor = await rename.evaluate(element => {
      const style = getComputedStyle(element);
      const selection = element.ownerDocument.getSelection();
      return {
        heading: element.closest('header.singer-playlist-heading h1') !== null,
        editable: (element as HTMLElement).isContentEditable,
        selected: selection?.toString(),
        insideEditor: element.contains(selection?.anchorNode ?? null) && element.contains(selection?.focusNode ?? null),
        typography: [style.fontFamily, style.fontSize, style.fontWeight, style.lineHeight, style.letterSpacing, style.color],
      };
    });
    assert.deepEqual(editor, {
      heading: true, editable: true, selected: 'At the Show', insideEditor: true, typography: normalTitleStyle,
    }, 'The title stays styled as a heading and selects its own text on entry.');
  };
  await title.press('Enter');
  await assertSelectedTitle();
  await singer.keyboard.insertText('Discard this edit');
  assert.equal(await rename.textContent(), 'Discard this edit');
  await rename.press('Escape');
  await title.and(singer.locator(':focus')).waitFor();
  await title.click();
  await assertSelectedTitle();
  await singer.keyboard.insertText('After the Show');
  assert.equal(await rename.textContent(), 'After the Show');
  await rename.press('Enter');
  await exactButton('Rename After the Show').and(singer.locator(':focus')).waitFor();
  await singer.reload();
  await singer.getByRole('button', { name: 'After the Show 2 songs', exact: true }).click();
  await orderIs('Rehearsal Song', 'Wonderwall');
  await singer.screenshot({ path: resolve(evidence, 'playlist-reordered.png') });

  await chooseTrackAction('Wonderwall', 'Delete');
  await wonderwall.waitFor({ state: 'detached' });
  await rehearsalSong.waitFor();
  await singer.reload();
  await exactButton('After the Show 1 song').click();
  await rehearsalSong.waitFor();
  assert.equal(await tracks.count(), 1);
  await exactButton('Playlist options').click();
  const playlistOptions = singer.locator('ion-modal.singer-sheet');
  await playlistOptions.getByRole('heading', { name: 'Playlist Options', exact: true }).waitFor({ timeout: 5000 });
  await playlistOptions.getByText('Delete After the Show from this device?', { exact: true }).waitFor({ timeout: 5000 });
  await playlistOptions.getByRole('button', { name: 'Cancel', exact: true }).click();
  await playlistOptions.waitFor({ state: 'hidden' });
  assert.equal(await tracks.count(), 1);
  await exactButton('Playlist options').click();
  await playlistOptions.getByRole('button', { name: 'Delete Playlist', exact: true }).click();
  await exactButton('Starred Songs 1 song').click();
  await singer.getByRole('button', { name: /^Rename .*Starred Songs$/ }).click();
  await rename.fill('Favorites for the Show');
  await rename.press('Enter');
  await exactButton('Rename Favorites for the Show').waitFor();
  await singer.reload();
  await exactButton('Favorites for the Show 1 song').waitFor();
  assert.equal(await exactButton('After the Show 1 song').count(), 0);
  checks.push('Playlist actions start hidden and reveal Delete on the trailing side. Keyboard reorder and deletion survive reload. Title editing selects the heading text, retains heading styling, and supports Escape and persistent custom and Starred renames.');
  console.log('QA checkpoint: reconnection and local playlist editing/reload');
  await tab('Rooms');
  await singer.getByRole('region', { name: 'Recently Joined', exact: true }).getByRole('button', { name: slug, exact: true }).click();
  const returningSheet = singer.locator('ion-modal.singer-sheet');
  await returningSheet.getByRole('link', { name: 'Room Rules', exact: true }).waitFor();
  const returningName = returningSheet.getByRole('textbox', { name: 'Singer name', exact: true });
  assert.equal(await returningName.inputValue(), 'Alex');
  assert.equal(await agreement.count(), 0);
  await returningSheet.locator('ion-button[type=submit] button:enabled').waitFor();
  await returningName.fill('Visiting Singer');
  await agreement.waitFor();
  assert.equal(await agreement.isChecked(), false);
  await returningSheet.locator('ion-button[type=submit] button:disabled').waitFor();
  await returningName.fill('Alex');
  await returningSheet.getByRole('link', { name: 'Room Rules', exact: true }).waitFor();
  await returningSheet.getByRole('button', { name: 'Close', exact: true }).click();
  await returningSheet.waitFor({ state: 'hidden' });
  await singer.getByLabel('Room code or invitation link').fill(origin + '/app/?room=' + slug);
  await exactButton('Go').click();
  await returningSheet.getByRole('link', { name: 'Room Rules', exact: true }).waitFor();
  assert.equal(await agreement.count(), 0);
  await joinRoom.click();
  checks.push('Recently Joined and manual HTTPS links remember the current Room Rules for the same singer after reload. A different guest name prompts for agreement.');
  await tab('Catalog');
  await idleRoomSearch();
  await openRoomDetails();
  stopPolling.abort();
  await polling;
  await hostPost('close', room);
  await exactButton('Refresh').click();
  await singer.getByRole('main').getByText('This show is no longer available.', { exact: true }).waitFor();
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
