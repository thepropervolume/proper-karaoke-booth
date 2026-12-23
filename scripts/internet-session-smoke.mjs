import { waitForHostCondition } from './wait-for-host-condition.mjs';
import { waitForHostWindow } from './wait-for-host-window.mjs';
// Deterministic full UI rehearsal. Public relay URLs are intercepted only inside
// disposable test processes and routed to the loopback contract fixture below.
// Build desktop and mobile first. Use a synthetic MP4 long enough for room join and applause.
// node --import tsx scripts/internet-session-smoke.mjs <repo> <synthetic-mp4>
import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { createRequire } from 'node:module';
import { appendFile, copyFile, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { get } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';

const [repoArg, fixtureArg] = process.argv.slice(2);
if (!repoArg || !fixtureArg) throw new Error('Usage: node --import tsx scripts/internet-session-smoke.mjs <repository> <synthetic-mp4>');
const repo = await realpath(resolve(repoArg)), fixture = await realpath(resolve(fixtureArg));
const entry = await realpath(join(repo, 'dist/main/index.cjs'));
const mobileRoot = await realpath(join(repo, 'dist/mobile'));
const mobileConfig = await readFile(join(repo, 'deploy/queue-relay/mobile.conf'), 'utf8');
const mobileCsp = /Header always set Content-Security-Policy "([^"]+)"/.exec(mobileConfig)?.[1];
assert.ok(mobileCsp, 'Missing deployment CSP for the mobile app.');
const mobileTypes = { html: 'text/html', js: 'text/javascript', css: 'text/css', json: 'application/json',
  svg: 'image/svg+xml', png: 'image/png', webp: 'image/webp', woff: 'font/woff', woff2: 'font/woff2', webmanifest: 'application/manifest+json' };
const { createSingerStaticHandler } = await import(pathToFileURL(join(repo, 'src/main/remote-static.ts')).href);
const staticHandler = createSingerStaticHandler(join(repo, 'dist/ui'));
const requireFromRepo = createRequire(join(repo, 'package.json'));
const { _electron: electron, chromium, webkit } = requireFromRepo('playwright-core'), executablePath = requireFromRepo('electron');
const testWebKit = process.env.TPV_QA_BROWSER === 'webkit';
const testCoHosts = process.env.TPV_QA_COHOST === 'yes';
const publicOrigin = 'https://queue.thepropervolume.com', ownerToken = randomBytes(32).toString('base64url');
const managed = process.env.TPV_QA_AUTOMATIC_ROOM === 'yes';
const slug = `qa-${randomBytes(5).toString('hex')}`;
const hostHandle = managed && !testCoHosts ? `${slug}-host` : slug;
const temporary = await mkdtemp(join(tmpdir(), 'tpv-internet-qa-'));
const profile = join(temporary, 'profile'); await mkdir(profile);
const canonicalProfile = await realpath(profile);
const video = join(temporary, 'Artist - Internet Sample.mp4'); await copyFile(fixture, video);
if (!managed) await writeFile(join(profile, 'remote-queue-connection.json'), JSON.stringify({ baseUrl: publicOrigin, ownerToken }), { mode: 0o600 });
await writeFile(join(profile, 'settings.json'), JSON.stringify({ settingsVersion: 2, desktopUpdateMode: 'off', sharedCatalogEnabled: false,
  hostHandle, hostSetupPending: false,
  sourceVisibility: { local: true, karaokenerds: false, youtube: false, karafun: false, partytyme: false, sunfly: false, stingray: false },
  providerCatalogEnabled: false, youtubeSearchEnabled: false, singerScreenEnabled: false, autoBumper: false, bumperOnLaunch: false,
  autoAdvance: false, autoStartQueued: false, mobileRoomDiscovery: false, masterVolume: 0 }));
const { RelayStore } = await import(pathToFileURL(join(repo, 'src/relay/store.ts')).href);
const { RelayBroker } = await import(pathToFileURL(join(repo, 'src/relay/broker.ts')).href);
const { startQueueRelayService } = await import(pathToFileURL(join(repo, 'src/relay/http.ts')).href);
const { MobileAccounts } = await import(pathToFileURL(join(repo, 'src/relay/mobile-accounts.ts')).href);
const qaAccountToken = randomBytes(32).toString('base64url');
const qaAccountHash = createHash('sha256').update(qaAccountToken).digest('hex');
const qaAccounts = new MobileAccounts({ session: async hash => hash === qaAccountHash
  ? { id: 1, name: 'QA Account', email: 'cohost@example.test' } : null }, async () => { throw new Error('QA does not send mail.'); });
const relayDb = new DatabaseSync(':memory:');
const relayStore = new RelayStore(relayDb, { publicOrigin });
const relayBroker = new RelayBroker(relayStore);
const relay = await startQueueRelayService({ publicOrigin, owners: [{ id: randomUUID(), tokenSha256: createHash('sha256').update(ownerToken).digest('hex') }],
  broker: relayBroker, staticHandler, mobileEnabled: true, mobileAccounts: testCoHosts ? qaAccounts : undefined,
  port: 0, closeDependencies: () => relayDb.close() });
const loopback = `http://127.0.0.1:${relay.port}`;
const bootstrap = join(temporary, 'bootstrap.cjs');
await writeFile(bootstrap, `const { app, clipboard, dialog, session } = require('electron');
dialog.showErrorBox = (title, detail) => { console.error(title, detail); app.exit(2); };
const fs = require('node:fs');
const http = require('node:http');
let copied = '';
let copiedImage = null;
clipboard.writeText = value => { copied = value; };
clipboard.readText = () => copied;
clipboard.write = async items => { copiedImage = await items[0].getType('image/png'); };
clipboard.has = async type => type === 'image/png' && copiedImage?.size > 0;
clipboard.read = async () => copiedImage ? [{ getType: async () => copiedImage }] : [];
app.whenReady().then(() => session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (_details, done) => done({ cancel: true })));
globalThis.fetch = (input, options) => {
  const url = new URL(String(input));
  if (url.origin !== process.env.TPV_QA_PUBLIC) return Promise.reject(new Error('External networking is disabled for the internet room rehearsal.'));
  const headers = Object.fromEntries(new Headers(options?.headers)); headers.host = url.host;
  if (process.env.TPV_QA_COHOST !== 'yes') delete headers['x-tpv-cohost-mode'];
  return new Promise((resolve, reject) => {
    const request = http.request(process.env.TPV_QA_LOOPBACK + url.pathname + url.search,
      {method:options?.method ?? 'GET',headers,signal:options?.signal}, response => {
        const chunks=[];response.on('data',chunk=>chunks.push(chunk));response.on('error',reject);
        response.on('end',()=>resolve(new Response(Buffer.concat(chunks),{status:response.statusCode,headers:response.headers})));
      });
    request.on('error',reject);request.end(options?.body);
  });
};
app.setPath('userData', process.env.TPV_QA_PROFILE);
app.setAppPath(process.env.TPV_QA_REPO);
if (fs.realpathSync(app.getPath('userData')) !== fs.realpathSync(process.env.TPV_QA_PROFILE)) throw new Error('Unsafe test profile');
require(process.env.TPV_QA_ENTRY);
`);
let app, browser, host, mobile;
const env = { ...process.env, TPV_QA_PUBLIC: publicOrigin, TPV_QA_LOOPBACK: loopback, TPV_QA_PROFILE: canonicalProfile, TPV_QA_ENTRY: entry,
  TPV_QA_REPO: repo, XDG_CONFIG_HOME: join(temporary, 'config'), XDG_DATA_HOME: join(temporary, 'data'),
  APPDATA: join(temporary, 'appdata'), LOCALAPPDATA: join(temporary, 'localappdata') };
delete env.ELECTRON_RUN_AS_NODE;

async function rehearseCoHosts(context, link, controllerLink) {
  mobile = await context.newPage();
  mobile.setDefaultTimeout(15000);
  const landing = await new Promise((resolve, reject) => {
    get(loopback + new URL(link).pathname, { headers: { host: new URL(publicOrigin).host } }, response => {
      response.resume();
      resolve({ status: response.statusCode, location: response.headers.location });
    }).once('error', reject);
  });
  assert.deepEqual(landing, { status: 302, location: '/app/?room=' + slug });
  assert.equal(controllerLink, publicOrigin + landing.location);
  await mobile.goto(controllerLink);
  await mobile.waitForURL(url => url.pathname === '/app/' && url.searchParams.get('room') === slug);
  const join = mobile.locator('ion-modal.singer-sheet');
  await mobile.getByRole('textbox', { name: 'Singer name', exact: true }).fill('Co-Host QA Singer');
  await mobile.getByRole('checkbox', { name: 'I agree to the Room Rules', exact: true }).check();
  await join.getByRole('button', { name: 'Join Room', exact: true }).click();
  const nav = mobile.getByRole('navigation', { name: 'Singer workspace' });
  await nav.getByRole('tab', { name: 'Queue', exact: true }).waitFor();
  const playback = nav.getByRole('tab', { name: 'Playback', exact: true });
  assert.equal(await playback.count(), 0);
  await host.getByRole('button', { name: 'Singers', exact: true }).click();
  const activeSingers = host.getByRole('region', { name: /^Active Singers\b/ });
  await activeSingers.getByText('Using Live Queue', { exact: true }).waitFor();
  await activeSingers.getByRole('button', { name: 'Grant Co-Host…', exact: true }).click();
  const grant = host.getByRole('dialog', { name: 'Co-host access for Co-Host QA Singer' });
  assert.equal(await grant.getByRole('button', { name: 'Grant Permanent Access' }).count(), 0);
  await grant.getByRole('button', { name: 'Grant for This Room', exact: true }).click();
  await grant.waitFor({ state: 'detached' });
  const actions = host.getByRole('menu', { name: 'Co-Host QA Singer actions' });
  await playback.waitFor();
  assert.equal((await nav.getByRole('tab').allTextContents())[0], 'Playback');
  const { singers, versions } = await host.evaluate(() => window.tpv.getState());
  const singerId = singers.find(item => item.name === 'Co-Host QA Singer').id;
  const secondSinger = { id: randomUUID(), name: 'QA Partner' };
  assert.equal((await host.evaluate(singer => window.tpv.command({ type: 'addSinger', singer }), secondSinger)).ok, true);
  const requestId = randomUUID();
  const alternateId = randomUUID();
  assert.equal((await host.evaluate(data => window.tpv.command({ type: 'request', ...data }),
    { singerId, requestId, versionId: versions[0].id })).ok, true);
  assert.equal((await host.evaluate(data => window.tpv.command({ type: 'request', ...data }),
    { singerId: secondSinger.id, requestId: alternateId, versionId: versions[1].id })).ok, true);
  await playback.click();
  await mobile.getByRole('button', { name: 'Edit ' + versions[1].title, exact: true }).click();
  await join.getByRole('button', { name: 'Move up', exact: true }).click();
  await waitForHostCondition(host, async id => (await window.tpv.getState()).manualQueueOrder?.[0] === id, alternateId);
  await join.getByRole('button', { name: 'Remove from queue', exact: true }).click();
  await join.getByRole('button', { name: 'Remove song', exact: true }).click();
  await waitForHostCondition(host, async id => (await window.tpv.getState()).requests.some(item =>
    item.id === id && item.status === 'removed'), alternateId);
  await mobile.getByRole('button', { name: 'Edit ' + versions[0].title, exact: true }).click();
  await join.getByRole('button', { name: 'Swap song', exact: true }).click();
  await join.getByLabel('Search host library').fill(versions[1].title);
  await join.getByRole('button', { name: 'Search', exact: true }).click();
  await join.getByRole('radio', { name: new RegExp(versions[1].title, 'i') }).check();
  await join.getByLabel('Add another singer').selectOption(secondSinger.id);
  await join.getByRole('button', { name: 'Save queue item', exact: true }).click();
  await waitForHostCondition(host, async data => (await window.tpv.getState()).requests.some(item =>
    item.id === data.requestId && item.versionId === data.versionId && item.coSingerId === data.partner),
  { requestId, versionId: versions[1].id, partner: secondSinger.id });
  await mobile.getByRole('button', { name: 'Rename QA Partner', exact: true }).click();
  await join.getByRole('textbox', { name: 'Singer name', exact: true }).fill('QA Duet Partner');
  await join.getByRole('button', { name: 'Save name', exact: true }).click();
  await waitForHostCondition(host, async id => (await window.tpv.getState()).singers.some(item =>
    item.id === id && item.name === 'QA Duet Partner'), secondSinger.id);
  await mobile.getByRole('button', { name: 'Play Next', exact: true }).click();
  await waitForHostCondition(host, async () => (await window.tpv.getState()).playback?.status === 'playing');
  await mobile.getByRole('button', { name: 'Pause', exact: true }).click();
  await waitForHostCondition(host, async () => (await window.tpv.getState()).playback?.status === 'paused');
  const seek = mobile.getByRole('slider', { name: 'Playback Position' });
  await seek.locator('xpath=self::input[not(@disabled)]').waitFor();
  await seek.evaluate(element => { element.value = '12'; element.dispatchEvent(new Event('change', { bubbles: true })); });
  await waitForHostCondition(host, async () => Math.abs((await window.tpv.getTimeline()).position - 12) < 0.2);
  const volume = mobile.getByRole('slider', { name: 'Output Volume' });
  await volume.locator('xpath=self::input[not(@disabled)]').waitFor();
  await volume.evaluate(element => { element.value = '37'; element.dispatchEvent(new Event('change', { bubbles: true })); });
  await waitForHostCondition(host, async () => (await window.tpv.getSettings()).settings.masterVolume === 0.37);
  const roomToggle = mobile.getByRole('region', { name: 'Live Queue' });
  await roomToggle.getByRole('button', { name: 'Turn Off', exact: true }).click();
  await join.getByRole('button', { name: 'Turn Off Live Queue', exact: true }).click();
  await waitForHostCondition(host, async () => (await window.tpv.internetSessions.status()).admissionsOpen === false);
  await roomToggle.getByRole('button', { name: 'Turn On', exact: true }).click();
  await join.getByRole('button', { name: 'Turn On Live Queue', exact: true }).click();
  await waitForHostCondition(host, async () => (await window.tpv.internetSessions.status()).admissionsOpen === true);
  await mobile.getByRole('button', { name: 'Resume', exact: true }).click();
  await waitForHostCondition(host, async () => (await window.tpv.getState()).playback?.status === 'playing');
  await mobile.getByRole('button', { name: 'Skip Song', exact: true }).click();
  await join.getByRole('button', { name: 'Skip Performance', exact: true }).click();
  await waitForHostCondition(host, async id => (await window.tpv.getState()).requests.some(item =>
    item.id === id && item.status === 'skipped'), requestId);
  await host.getByRole('button', { name: 'Actions for Co-Host QA Singer' }).click();
  await actions.getByRole('menuitem', { name: 'Revoke Co-Host Access' }).click();
  await playback.waitFor({ state: 'detached' });
  await mobile.evaluate(value => {
    localStorage.setItem('tpv-mobile-account-session', value);
    window.dispatchEvent(new StorageEvent('storage', { key: 'tpv-mobile-account-session' }));
  }, qaAccountToken);
  await waitForHostCondition(host, async id => (await window.tpv.internetSessions.status()).coHosts.singers
    .some(item => item.singerId === id && item.canMakePermanent), singerId, { timeout: 25000 });
  await host.getByRole('button', { name: 'Actions for Co-Host QA Singer' }).click();
  await actions.getByRole('menuitem', { name: 'Promote to Permanent Co-Host' }).click();
  await playback.waitFor();
  await host.getByRole('region', { name: 'Manage Co-Hosts', exact: true }).getByRole('button', { name: 'Revoke', exact: true }).click();
  await playback.waitFor({ state: 'detached' });
  await host.getByRole('button', { name: 'Live Queue', exact: true }).click();
  await host.getByRole('button', { name: 'End Session', exact: true }).click();
  await waitForHostCondition(host, async () => (await window.tpv.internetSessions.status()).state === 'stopped');
  assert.equal(relayStore.lookup(slug)?.active, false);
  console.log('PASS: real desktop and mobile web verified room and account grants, revocation, queue edits, transport, seek, volume and Live Queue.');
}

try {
  app = await electron.launch({ executablePath, args: [bootstrap, `--user-data-dir=${canonicalProfile}`, '--mute-audio'], cwd: repo, env, timeout: 30000 });
  assert.equal(await realpath(await app.evaluate(({ app }) => app.getPath('userData'))), canonicalProfile);
  const imports = [video];
  if (testCoHosts) {
    const replacement = join(temporary, 'Artist - Replacement Sample.mp4');
    await copyFile(fixture, replacement);
    // Use a valid empty MP4 free box to give the second file a distinct fingerprint.
    await appendFile(replacement, Buffer.from([0, 0, 0, 8, 0x66, 0x72, 0x65, 0x65]));
    imports.push(replacement);
  }
  await app.evaluate(({ dialog }, paths) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: paths }); }, imports);
  host = await waitForHostWindow(app); await host.waitForFunction(() => !!window.tpv?.internetSessions);
  assert.equal((await host.evaluate(() => window.tpv.internetSessions.status())).state, 'stopped'); assert.equal(relayDb.prepare('SELECT COUNT(*) AS count FROM relay_leases').get().count, 0);
  await host.evaluate(() => window.tpv.importFiles('files'));
  await waitForHostCondition(host, async expected => (await window.tpv.getState()).versions.length === expected, imports.length);
  const roomToggle = host.getByRole('button', { name: 'Toggle Live Queue', exact: true });
  let controllerLink;
  if (testCoHosts) {
    await host.getByRole('button', { name: 'Preferences', exact: true }).click();
    const preferences = host.getByRole('dialog', { name: 'Preferences', exact: true });
    await preferences.getByRole('searchbox', { name: 'Search preferences', exact: true }).fill('remote host controller');
    const queueSettings = preferences.getByText('Queue & Rooms', { exact: true });
    if (!await queueSettings.evaluate(element => element.closest('details')?.open)) await queueSettings.click();
    const controller = preferences.locator('[data-settings-section="remote-host"]');
    await controller.getByRole('heading', { name: 'Remote Host Controller', exact: true }).waitFor();
    assert.equal(await controller.getByLabel('Private network address', { exact: true }).isVisible(), false);
    assert.equal(await controller.getByRole('button', { name: 'Choose TLS Certificate…', exact: true }).isVisible(), false);
    await controller.getByRole('button', { name: 'Start Live Queue', exact: true }).click();
    controllerLink = await controller.getByLabel('Room link', { exact: true }).inputValue();
    await controller.getByRole('button', { name: 'Copy Room Link', exact: true }).click();
    await controller.getByText('Room link copied.', { exact: true }).waitFor();
    assert.equal(await app.evaluate(({ clipboard }) => clipboard.readText()), controllerLink);
    await app.evaluate(({ shell }) => { shell.openExternal = async url => { globalThis.tpvLastOpenedExternal = url; }; });
    await controller.getByRole('button', { name: 'Open Room', exact: true }).click();
    await waitForHostCondition(app, () => typeof globalThis.tpvLastOpenedExternal === 'string');
    assert.equal(await app.evaluate(() => globalThis.tpvLastOpenedExternal), controllerLink);
    await controller.getByRole('button', { name: 'Manage Co-Hosts…', exact: true }).click();
    await host.getByRole('heading', { name: 'Manage Co-Hosts', exact: true }).waitFor();
    await host.getByRole('button', { name: 'Live Queue', exact: true }).click();
  } else if (managed) {
    // Managed relay access reserves one name. Check the handle suggestion
    // before using that reservation for the custom code.
    await host.getByRole('button', { name: 'Live Queue', exact: true }).click();
    const address = host.getByLabel('Session address');
    await waitForHostCondition(address, (input, expected) => input.value === expected, hostHandle);
    await address.fill(slug);
    await host.getByRole('button', { name: 'Start Session', exact: true }).click();
  } else {
    await host.getByRole('button', { name: 'Live Queue', exact: true }).click();
    await host.getByLabel('Session address').fill(slug);
    await host.getByRole('button', { name: 'Start Session', exact: true }).click();
  }
  await host.getByText('Session online. Share the singer link to invite your guests.', { exact: true }).waitFor();
  assert.equal(await roomToggle.textContent(), '');
  assert.equal(await roomToggle.getAttribute('aria-pressed'), 'true');
  const link = await host.getByLabel('Singer link').inputValue(); assert.equal(link, `${publicOrigin}/${slug}`);
  await host.getByRole('button', { name: 'Copy Link', exact: true }).click();
  assert.equal(await app.evaluate(({ clipboard }) => clipboard.readText()), link);
  const qr = host.getByRole('button', { name: 'Open Live Queue URL', exact: true });
  await qr.locator('img[src^="data:image/svg+xml"]').waitFor();
  assert.equal(await qr.textContent(), '');
  const idleDisplay = app.windows().find(page => page.url().replaceAll('\\', '/').includes('/display/index.html'));
  assert.ok(idleDisplay, 'The singer renderer is available.');
  const audienceQr = idleDisplay.locator('#singer-room-qr:not([hidden]) img[src^="data:image/svg+xml"]');
  await audienceQr.waitFor();
  await app.evaluate(({ Menu, shell }) => {
    shell.openExternal = async url => { globalThis.tpvLastOpenedExternal = url; };
    Menu.prototype.popup = function () { globalThis.tpvLastQrMenu = this.items; };
  });
  const openedUrl = () => app.evaluate(() => globalThis.tpvLastOpenedExternal);
  const contextAction = (...path) => app.evaluate((_electron, path) => {
    let items = globalThis.tpvLastQrMenu, item;
    for (const label of path) {
      item = items.find(entry => entry.label === label);
      items = item?.submenu?.items ?? [];
    }
    if (!item?.enabled) throw new Error('QR menu item is unavailable.');
    item.click();
  }, path);
  const nativeAction = (path) => app.evaluate(({ Menu }, path) => {
    let items = Menu.getApplicationMenu().items, item;
    for (const label of path) {
      item = items.find(candidate => candidate.label === label);
      items = item?.submenu?.items ?? [];
    }
    if (!item?.enabled) throw new Error('Native menu item is unavailable.');
    item.click();
  }, path);
  await qr.click();
  assert.equal(await openedUrl(), `${publicOrigin}/join/${slug}`);
  const custom = 'https://example.test/open-mic';
  await host.evaluate(roomQrUrl => window.tpv.saveSettings({ roomQrUrl }), custom);
  await qr.click();
  assert.equal(await openedUrl(), custom);
  await qr.click({ button: 'right' });
  assert.deepEqual(await app.evaluate(() => globalThis.tpvLastQrMenu.map(item => item.label)), [
    'Enable Live Queue Mode', 'Show QR Code', 'Open URL', 'Copy to Clipboard',
  ]);
  await contextAction('Copy to Clipboard', 'Live Queue URL');
  await host.getByText('Live Queue URL copied.', { exact: true }).waitFor();
  assert.equal(await app.evaluate(({ clipboard }) => clipboard.readText()), custom);
  await contextAction('Copy to Clipboard', 'QR Code Image');
  await host.getByText('Live Queue QR code copied.', { exact: true }).waitFor();
  assert.equal(await app.evaluate(({ clipboard }) => clipboard.has('image/png')), true);
  const expectedColor = (selector, root, ink) => root.waitForFunction(({ selector, ink }) => {
    const src = document.querySelector(selector)?.getAttribute('src') ?? '';
    return decodeURIComponent(src).includes('fill="' + ink + '"');
  }, { selector, ink });
  const assertTheme = async ink => {
    await expectedColor('.room-share-card img', host, ink);
    await expectedColor('#singer-room-qr img', idleDisplay, ink);
  };
  await host.evaluate(() => window.tpv.saveSettings({ appearance: 'day' }));
  await assertTheme('#131457');
  assert.equal(await app.evaluate(({ nativeTheme }) => { nativeTheme.themeSource = 'dark'; return nativeTheme.shouldUseDarkColors; }), true);
  await host.evaluate(() => window.tpv.saveSettings({ appearance: 'system' }));
  await assertTheme('#090E18');
  assert.equal(await host.evaluate(() => getComputedStyle(document.body).backgroundColor), 'rgb(9, 14, 24)');
  await contextAction('Copy to Clipboard', 'QR Code Image');
  await host.getByText('Live Queue QR code copied.', { exact: true }).waitFor();
  assert.equal(await app.evaluate(async ({ clipboard, nativeImage }) => {
    const [item] = await clipboard.read();
    const png = await item.getType('image/png');
    const pixels = nativeImage.createFromBuffer(Buffer.from(await png.arrayBuffer())).toBitmap();
    return pixels.includes(Buffer.from([24, 14, 9, 255]));
  }), true);
  await app.evaluate(({ nativeTheme }) => { nativeTheme.themeSource = 'light'; });
  await assertTheme('#131457');
  await app.evaluate(({ nativeTheme }) => { nativeTheme.themeSource = 'system'; });
  const existingSize = await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows().find(window => window.webContents.getURL().includes('/renderer/index.html')).getContentSize());
  const setSize = size => app.evaluate(({ BrowserWindow }, [width, height]) =>
    BrowserWindow.getAllWindows().find(window => window.webContents.getURL().includes('/renderer/index.html'))
      .setContentSize(width, height), size);
  for (const size of [[1060, 740], [1060, 620], [810, 740]]) {
    await setSize(size);
    await host.waitForFunction(([width, height]) => innerWidth === width && innerHeight === height, size);
    const coordinates = await host.evaluate(async () => {
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const box = selector => document.querySelector(selector).getBoundingClientRect();
      const side = box('.sidebar'), qr = box('.room-share-card img'), workspace = box('.sidebar__workspace'), right = box('.sidebar__host');
      const center = (a, b) => (a + b) / 2;
      const targetY = innerWidth > 850 ? center(workspace.bottom, right.top) : center(workspace.top, workspace.bottom);
      return { x: center(qr.left, qr.right), y: center(qr.top, qr.bottom), targetX: center(side.left, side.right), targetY };
    });
    assert.ok(Math.abs(coordinates.x - coordinates.targetX) <= 1 && Math.abs(coordinates.y - coordinates.targetY) <= 1,
      `Sidebar QR wasn't centered at ${size.join(' × ')}: ${JSON.stringify(coordinates)}`);
  }
  await setSize(existingSize);
  await contextAction('Show QR Code');
  await qr.waitFor({ state: 'detached' });
  await audienceQr.waitFor({ state: 'detached' });
  assert.equal((await host.evaluate(() => window.tpv.internetSessions.status())).state, 'online');
  await nativeAction(['View', 'Live Queue', 'Show QR Code']);
  await qr.waitFor();
  await audienceQr.waitFor();
  await host.evaluate(() => window.tpv.saveSettings({ roomQrUrl: '' }));

  await nativeAction(['Window', 'Panels', 'Choose Visible Panels…']);
  const panelsDialog = host.getByRole('dialog', { name: 'Choose Visible Panels' });
  await panelsDialog.getByLabel('Navigation Sidebar').click();
  await waitForHostCondition(host, async () => !(await window.tpv.getSettings()).settings.hostVisiblePanels.navigation);
  await panelsDialog.getByLabel('Preview Container').click();
  await waitForHostCondition(host, async () => !(await window.tpv.getSettings()).settings.hostVisiblePanels.preview);
  await panelsDialog.getByRole('button', { name: 'Reset Visible Panels' }).click();
  await waitForHostCondition(host, async () => Object.values((await window.tpv.getSettings()).settings.hostVisiblePanels).every(Boolean));
  assert.equal(await panelsDialog.getByLabel('Navigation Sidebar').isChecked(), true);
  assert.equal(await panelsDialog.getByLabel('Preview Container').isChecked(), true);
  await panelsDialog.getByRole('button', { name: 'Done' }).click();
  await panelsDialog.waitFor({ state: 'detached' });
  const chrome = process.env.TPV_QA_CHROME ?? (process.platform === 'win32' ? 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe' : undefined);
  if (!testWebKit && !chrome) throw new Error('Set TPV_QA_CHROME to a Chromium executable.');
  browser = testWebKit ? await webkit.launch({ headless: true }) : await chromium.launch({ executablePath: chrome, headless: true });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
  let probingLegacyOrigin = false;
  await context.route('**/*', async route => {
    const request = route.request();
    const headers = await request.allHeaders();
    assert.notEqual(headers.authorization, `Bearer ${ownerToken}`);
    const url = new URL(request.url());
    if (url.origin !== publicOrigin) { await route.abort(); return; }
    if (url.pathname.startsWith('/app/')) {
      const asset = resolve(mobileRoot, url.pathname === '/app/' ? 'index.html' : url.pathname.slice(5));
      const contentType = mobileTypes[asset.split('.').at(-1)];
      if (!asset.startsWith(mobileRoot + sep) || !contentType) { await route.fulfill({ status: 404 }); return; }
      try {
        await route.fulfill({ body: await readFile(asset), contentType, headers: { 'Content-Security-Policy': mobileCsp } });
      } catch { await route.fulfill({ status: 404 }); }
      return;
    }
    if (request.method() === 'POST' && url.pathname.startsWith('/v1/')) {
      // Keep the browser's Origin intact, so regressions such as WebKit's null Origin reach the real relay guard.
      assert.equal(headers.origin, probingLegacyOrigin && url.pathname.endsWith('/guest/admission') ? 'null' : publicOrigin);
      assert.ok(!headers.referer || headers.referer === publicOrigin + '/', 'The room page URL must not be sent in the referrer.');
    }
    const local = await route.fetch({ url: loopback + url.pathname + url.search, headers: { ...headers, host: new URL(publicOrigin).host }, maxRedirects: 0 });
    await route.fulfill({ response: local });
  });
  if (testCoHosts) await rehearseCoHosts(context, link, controllerLink);
  else {
  const singer = await context.newPage(); await singer.goto(link, { waitUntil: 'domcontentloaded' });
  if (testWebKit) {
    probingLegacyOrigin = true;
    const legacy = await singer.evaluate(async code => {
      const room = await (await fetch('/v1/relay/lookup/' + code)).json();
      const response = await fetch('/v1/relay/rooms/' + room.roomId + '/' + room.generation + '/guest/admission', {
        method: 'POST', mode: 'same-origin', referrerPolicy: 'no-referrer', headers: { 'Content-Type': 'application/json' }, body: '{}',
      });
      return { status: response.status, code: (await response.json()).error };
    }, slug);
    probingLegacyOrigin = false;
    assert.deepEqual(legacy, { status: 403, code: 'ORIGIN_DENIED' }, 'Reproduce the old WebKit admission failure before exercising the fixed page.');
  }
  await singer.getByLabel('Your name').fill('Internet QA Singer');
  await singer.getByRole('checkbox', { name: 'I agree to the Room Rules', exact: true }).check();
  await singer.getByRole('button', { name: 'Join the show', exact: true }).click();
  await singer.getByText('Hello, Internet QA Singer!', { exact: true }).waitFor();
  assert.equal(await singer.getByRole('button', { name: 'Request', exact: true }).count(), 0, 'Joining leaves the library empty.');
  await singer.getByRole('button', { name: 'Browse Host Library', exact: true }).click();
  await singer.getByRole('button', { name: 'Request', exact: true }).click(); await singer.getByText('Queued', { exact: true }).waitFor();
  assert.equal((await host.evaluate(() => window.tpv.getState())).requests.length, 1);
  assert.equal((await host.evaluate(() => window.tpv.getState())).playback, null, 'requests cannot start playback');
  await singer.getByRole('button', { name: 'Withdraw', exact: true }).click(); await singer.getByText('withdrawn', { exact: true }).waitFor();
  await singer.getByLabel('Minutes away').fill('5'); await singer.getByRole('button', { name: 'Mark me unavailable', exact: true }).click();
  await singer.getByText('Availability updated.', { exact: true }).waitFor();
  await singer.getByRole('button', { name: "I'm back", exact: true }).click();
  await singer.getByLabel('Song title', { exact: true }).fill('Internet Missing Song'); await singer.getByRole('button', { name: 'Send to host', exact: true }).click();
  await singer.getByText('Missing-song request sent to the host.', { exact: true }).waitFor();
  assert.ok((await host.evaluate(() => window.tpv.getMissingSongRequests())).some(item => item.title === 'Internet Missing Song'));

  mobile = await context.newPage();
  mobile.setDefaultTimeout(10000);
  const landing = await new Promise((resolve, reject) => {
    get(loopback + '/', { headers: { host: new URL(publicOrigin).host } }, response => {
      response.resume();
      resolve({ status: response.statusCode, location: response.headers.location });
    }).once('error', reject);
  });
  const roomPath = landing.location;
  assert.equal(landing.status, 302);
  assert.equal(roomPath, '/app/?rooms=1');
  await mobile.goto(publicOrigin + roomPath);
  await mobile.getByRole('heading', { name: 'Rooms', exact: true }).waitFor();
  await mobile.getByLabel('Room code or invitation link').fill(slug.toUpperCase());
  await mobile.getByRole('button', { name: 'Go', exact: true }).click();
  await mobile.getByRole('textbox', { name: 'Singer name', exact: true }).fill('Mobile QA Listener');
  await mobile.getByRole('dialog', { name: 'Join Room', exact: true }).waitFor();
  await mobile.getByRole('checkbox', { name: 'I agree to the Room Rules', exact: true }).check();
  await mobile.locator('ion-modal.singer-sheet').getByRole('button', { name: 'Join Room', exact: true }).click();
  const nav = mobile.getByRole('navigation', { name: 'Singer workspace' });
  await mobile.getByRole('heading', { name: 'Search', exact: true }).waitFor();
  const openRoomDetails = async () => {
    await mobile.getByRole('button', { name: 'Room and account actions' }).click();
    await mobile.getByRole('button', { name: 'Room Details' }).click();
  };
  await openRoomDetails();
  await mobile.getByRole('button', { name: 'Leave Room', exact: true }).waitFor();
  const before = await host.evaluate(() => window.tpv.getState());
  const performer = before.singers.find(row => row.name === 'Internet QA Singer');
  const listener = before.singers.find(row => row.name === 'Mobile QA Listener');
  const version = before.versions[0];
  assert.ok(performer && listener && version);
  const listenerAccount = state => state.points.accounts.find(row => row.singerId === listener.id);
  const performerAccount = state => state.points.accounts.find(row => row.singerId === performer.id);
  const queued = await host.evaluate(data => window.tpv.command({ type: 'request', ...data }),
    { requestId: randomUUID(), singerId: performer.id, versionId: version.id });
  assert.equal(queued.ok, true, JSON.stringify(queued));
  const played = await host.evaluate(() => window.tpv.playPause());
  assert.equal(played.ok, true, JSON.stringify(played));
  await waitForHostCondition(host, async () => (await window.tpv.getTimeline()).position > 0);
  const active = await host.evaluate(() => window.tpv.getState());
  const performance = active.points.performances.find(row => row.generationId === active.playback.generationId);
  assert.deepEqual(performance.eligibleListeners, [listener.id]);
  await mobile.getByRole('button', { name: 'Refresh', exact: true }).click();
  await nav.getByRole('tab', { name: 'Queue', exact: true }).click();
  await mobile.getByRole('button', { name: `Open Now Playing: ${version.title}`, exact: true }).click();
  const display = app.windows().find(page => /\/display\/index\.html$/.test(page.url()));
  assert.ok(display, 'Expected the actual desktop singer renderer.');
  const playingQr = display.locator('#singer-room-qr:not([hidden]) img[src^="data:image/svg+xml"]');
  await playingQr.waitFor();
  assert.equal(await playingQr.evaluate(image => {
    const bounds = image.getBoundingClientRect();
    return bounds.left < window.innerWidth / 4 && bounds.top > window.innerHeight * .6 && bounds.bottom < window.innerHeight;
  }), true, 'The live room QR stays in the lower-left corner during playback.');
  const badge = display.locator('#applause-overlay .applause-badge');
  assert.equal(await badge.count(), 0);
  await mobile.getByRole('button', { name: 'Applaud (3)', exact: true }).click();
  await Promise.all([badge.waitFor(), mobile.locator('.singer-applause').waitFor({ state: 'attached' }),
    mobile.getByRole('button', { name: 'Applaud (2)', exact: true }).waitFor()]);
  const applauded = await host.evaluate(() => window.tpv.getState());
  assert.equal(applauded.playback.generationId, active.playback.generationId);
  assert.equal(applauded.playback.status, 'playing');
  assert.equal(listenerAccount(applauded).credits, 2);
  assert.equal(listenerAccount(applauded).points - listenerAccount(active).points, 8);
  assert.equal(performerAccount(applauded).points - performerAccount(active).points, 60);
  await badge.waitFor({ state: 'detached' });
  await host.evaluate(() => window.tpv.command({ type: 'stop' }));

  const claimant = await context.newPage();
  claimant.setDefaultTimeout(12000);
  await claimant.goto(link);
  await claimant.getByLabel('Your name').fill('Third QA Singer');
  await claimant.getByRole('checkbox', { name: 'I agree to the Room Rules', exact: true }).check();
  await claimant.getByRole('button', { name: 'Join the show', exact: true }).click();
  await claimant.getByText('Hello, Third QA Singer!', { exact: true }).waitFor();
  await mobile.getByRole('button', { name: 'Close Now Playing', exact: true }).click();
  await openRoomDetails();
  await mobile.getByRole('button', { name: 'Refresh', exact: true }).click();
  await nav.getByRole('tab', { name: 'Search', exact: true }).click();
  await mobile.getByRole('searchbox', { name: 'Song or artist', exact: true }).fill(version.title);
  await mobile.getByRole('button', { name: 'Options for ' + version.title, exact: true }).click();
  await mobile.getByRole('button', { name: 'Request for a singer', exact: true }).click();
  await mobile.getByLabel('Choose a singer').selectOption({ label: 'Internet QA Singer' });
  await mobile.getByRole('button', { name: 'Send offer', exact: true }).click();
  await mobile.getByText('Offer sent to Internet QA Singer.', { exact: true }).waitFor();
  await claimant.getByRole('button', { name: 'Refresh', exact: true }).click();
  assert.equal(await claimant.getByRole('heading', { name: 'Open Requests', exact: true }).count(), 0);
  assert.equal(await claimant.getByText('Mobile QA Listener requested this song for you.', { exact: false }).count(), 0);
  await singer.getByRole('button', { name: 'Refresh', exact: true }).click();
  await singer.getByRole('heading', { name: 'Requests for you', exact: true }).waitFor();
  await singer.getByText('Mobile QA Listener requested this song for you.', { exact: false }).waitFor();
  await singer.getByRole('button', { name: 'Decline', exact: true }).click();
  await singer.getByRole('heading', { name: 'Open Requests', exact: true }).waitFor();
  await claimant.getByRole('button', { name: 'Refresh', exact: true }).click();
  await claimant.getByRole('heading', { name: 'Open Requests', exact: true }).waitFor();
  await claimant.getByRole('button', { name: 'Claim request', exact: true }).click();
  await waitForHostCondition(host, async () => {
    const state = await window.tpv.getState();
    const singer = state.singers.find(item => item.name === 'Third QA Singer');
    const requests = state.requests.filter(item => item.singerId === singer?.id);
    return requests.length === 1 && ['accepted', 'staged'].includes(requests[0].status);
  });
  await singer.getByRole('button', { name: 'Refresh', exact: true }).click();
  await singer.getByRole('button', { name: 'Claim request', exact: true }).waitFor({ state: 'detached' });
  console.log('PASS: private phone-browser song offer, direct-link decline, and exclusive claim added one desktop request.');

  if (managed) await roomToggle.click();
  else await host.getByRole('button', { name: 'End Session', exact: true }).click();
  await waitForHostCondition(host, async () => (await window.tpv.internetSessions.status()).state === 'stopped');
  assert.equal(relayStore.lookup(slug)?.active, false);
  await audienceQr.waitFor({ state: 'detached' });
  const endedNotice = singer.getByText('This session ended or changed. Check with the host before joining again.', { exact: true });
  await Promise.race([
    endedNotice.waitFor(),
    singer.getByRole('button', { name: 'Refresh', exact: true }).click(),
  ]);
  await endedNotice.waitFor();
  await host.getByRole('button', { name: 'Live Queue', exact: true }).click();
  await host.getByRole('button', { name: 'Start Session', exact: true }).click();
  await host.getByLabel('Singer link').waitFor(); assert.equal(relayStore.lookup(slug)?.active, true);
  await browser.close(); browser = undefined;
  await app.close(); app = undefined; assert.equal(relayStore.lookup(slug)?.active, false, 'application shutdown must close its internet session');
  if (managed) {
    app = await electron.launch({ executablePath, args: [bootstrap, `--user-data-dir=${canonicalProfile}`, '--mute-audio'], cwd: repo, env, timeout: 30000 });
    host = await waitForHostWindow(app);
    const restored = await host.evaluate(() => window.tpv.internetSessions.status());
    assert.equal(restored.state, 'stopped', 'remembering a room code must not reopen the room');
    assert.equal(restored.suggestedSlug, slug);
    assert.equal(relayStore.lookup(slug)?.active, false);
    await host.getByRole('button', { name: 'Live Queue', exact: true }).click();
    const address = host.getByLabel('Session address');
    await waitForHostCondition(address, (input, expected) => input.value === expected, slug);
    const occupiedSlug = `${slug}-occupied`, otherOwner = randomUUID();
    const occupied = relayStore.open(otherOwner, { slug: occupiedSlug, openId: randomUUID() });
    try {
      await address.fill(occupiedSlug);
      await host.getByRole('button', { name: 'Start Session', exact: true }).click();
      await host.getByText('That session name is already in use. Choose another name.', { exact: true }).waitFor();
      assert.equal((await host.evaluate(() => window.tpv.internetSessions.status())).suggestedSlug, slug);
      const saved = JSON.parse(await readFile(join(profile, 'settings.json'), 'utf8'));
      assert.equal(saved.hostHandle, hostHandle);
      assert.equal(saved.liveQueueRoomCode, slug);
    } finally { relayStore.close(otherOwner, occupied); }
    const relaunchedToggle = host.getByRole('button', { name: 'Toggle Live Queue', exact: true });
    await relaunchedToggle.click();
    await waitForHostCondition(host, () => document.querySelector('.room-toggle')?.getAttribute('aria-pressed') === 'true');
    assert.equal((await host.evaluate(() => window.tpv.internetSessions.status())).joinUrl, link);
    await app.close(); app = undefined;
    assert.equal(relayStore.lookup(slug)?.active, false, 'relaunched application must also close its room');
    console.log('PASS: managed device provisioning, successful room code reuse across app restart, and recovery after a conflicting code.');
  }
  console.log('PASS: desktop room lifecycle, share QR and clipboard, singer requests, mobile applause, both visual cues, credits and points. Synthetic video was muted and the relay ran on loopback.');
  }
} catch (error) {
  if (host && !host.isClosed()) console.error('Host session diagnostic:', JSON.stringify(await host.evaluate(() => window.tpv?.internetSessions.status()).catch(() => null)));
  if (mobile && !mobile.isClosed()) console.error('Mobile view diagnostic:', (await mobile.locator('body').innerText({ timeout: 1000 }).catch(() => '')).slice(0, 2000));
  throw error;
} finally {
  if (browser) await browser.close().catch(() => {});
  if (app) await app.close().catch(() => {});
  await relay.stop();
  assert.ok(resolve(temporary).startsWith(resolve(tmpdir()) + sep));
  await rm(temporary, { recursive: true, force: true, maxRetries: 10, retryDelay: 250 });
}
