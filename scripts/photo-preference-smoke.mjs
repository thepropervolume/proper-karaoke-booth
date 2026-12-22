// Disposable Electron host, loopback TLS guest API, persistent photo preferences and conditional Reports.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { request } from 'node:https';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { waitForHostWindow } from './wait-for-host-window.mjs';

const repo = await realpath(resolve('.'));
const version = JSON.parse(await readFile(join(repo, 'package.json'), 'utf8')).version;
const require = createRequire(join(repo, 'package.json'));
const { _electron: electron } = require('playwright-core');
const parent = await realpath(tmpdir());
const temp = await mkdtemp(join(parent, 'tpv-photo-preferences-'));
const profile = join(temp, 'profile');
await mkdir(profile);
await writeFile(join(profile, 'settings.json'), JSON.stringify({ hostHandle: 'photo-qa', boothName: 'KaraBooth Photo QA',
  desktopUpdateMode: 'off', sharedCatalogEnabled: false, providerCatalogEnabled: false, youtubeSearchEnabled: false,
  mobileRoomDiscovery: false, autoStartQueued: false, bumperOnLaunch: false, appearance: 'night', localControlEnabled: false }));
const certPath = await realpath(join(repo, 'tests/fixtures/tls/test-only.crt'));
const keyPath = await realpath(join(repo, 'tests/fixtures/tls/test-only.key'));
const ca = await readFile(certPath);
const bootstrap = join(temp, 'bootstrap.cjs');
await writeFile(bootstrap, `const { app, dialog } = require('electron');
dialog.showErrorBox = (title, detail) => { console.error(title, detail); app.exit(2); };
const fs = require('node:fs'), os = require('node:os'), dns = require('node:dns/promises'), net = require('node:net'), tls = require('node:tls');
const fakeAddress = '192.168.42.31';
os.networkInterfaces = () => ({ 'Isolated QA': [{ address: fakeAddress, family: 'IPv4', internal: false, netmask: '255.255.255.0', cidr: fakeAddress + '/24', mac: '00:00:00:00:00:00' }] });
const realLookup = dns.lookup;
dns.lookup = (name, options) => name === 'localhost' ? Promise.resolve([{address: fakeAddress, family: 4}]) : realLookup(name, options);
const realListen = net.Server.prototype.listen;
net.Server.prototype.listen = function(options, ...rest) { if (options && typeof options === 'object' && options.host === fakeAddress) options = { ...options, host: '127.0.0.1' }; return realListen.call(this, options, ...rest); };
const realConnect = tls.connect;
tls.connect = function(options, ...rest) { if (options && typeof options === 'object' && options.host === fakeAddress) options = { ...options, host: '127.0.0.1', ca: fs.readFileSync(process.env.TPV_QA_CERT) }; return realConnect.call(this, options, ...rest); };
globalThis.fetch = async () => { throw Error('External fetch disabled in isolated QA'); };
app.setPath('userData', process.env.TPV_QA_PROFILE);
app.setAppPath(process.env.TPV_QA_REPO);
app.getVersion = () => process.env.TPV_QA_VERSION;
if (fs.realpathSync(app.getPath('userData')) !== fs.realpathSync(process.env.TPV_QA_PROFILE)) throw new Error('Unsafe profile');
require(process.env.TPV_QA_ENTRY);
`);
const reservation = createServer();
await new Promise((resolve, reject) => { reservation.once('error', reject); reservation.listen(0, '127.0.0.1', resolve); });
const port = reservation.address().port;
await new Promise((resolve, reject) => reservation.close(error => error ? reject(error) : resolve()));
const origin = `https://localhost:${port}`;
const headers = { 'x-tpv-photo-review': '1', 'x-tpv-photo-live': '1' };
function api(path, data, session, additionalHeaders = {}) {
  const body = JSON.stringify(data);
  return new Promise((resolve, reject) => {
    const req = request({ hostname: '127.0.0.1', port, servername: 'localhost', ca, method: 'POST', path, agent: false,
      headers: { host: `localhost:${port}`, origin, 'content-type': 'application/json', 'content-length': Buffer.byteLength(body),
        ...(session ? { authorization: `Bearer ${session}` } : {}), ...additionalHeaders } }, response => {
      const chunks = [];
      response.on('data', chunk => chunks.push(chunk));
      response.on('end', () => { try { resolve({ status: response.statusCode, body: JSON.parse(Buffer.concat(chunks)) }); } catch (error) { reject(error); } });
    });
    req.on('error', reject); req.end(body);
  });
}
const output = resolve(process.argv[2] ?? 'release/photo-preferences-qa');
await mkdir(output, { recursive: true });
const env = { ...process.env, TPV_QA_PROFILE: profile, TPV_QA_ENTRY: join(repo, 'dist/main/index.cjs'), TPV_QA_CERT: certPath, TPV_QA_REPO: repo, TPV_QA_VERSION: version,
  XDG_CONFIG_HOME: join(temp, 'config'), XDG_DATA_HOME: join(temp, 'data'), APPDATA: join(temp, 'appdata'), LOCALAPPDATA: join(temp, 'localappdata') };
delete env.ELECTRON_RUN_AS_NODE;
let app;
const screenshot = (host, name) => host.screenshot({ path: join(output, name + '.png') });
const nativeScreenshot = async name => {
  const compact = await app.evaluate(async ({ BrowserWindow }) => {
    const window = BrowserWindow.getAllWindows().find(window => window.webContents.getURL().includes('/renderer/'));
    return (await window.webContents.capturePage()).toPNG().toString('base64');
  });
  await writeFile(join(output, name + '.png'), Buffer.from(compact, 'base64'));
};
const resizeHost = async (host, width, height, hostZoom) => {
  await app.evaluate(({ BrowserWindow }, { width, height }) => BrowserWindow.getAllWindows()
    .find(window => window.webContents.getURL().includes('/renderer/')).setContentSize(width, height), { width, height });
  await host.evaluate(zoom => window.tpv.saveSettings({ hostZoom: zoom }), hostZoom);
  await host.waitForFunction(({ width, hostZoom }) => Math.abs(window.innerWidth - width / (hostZoom / 100)) < 5, { width, hostZoom });
};
const nextPaint = host => host.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
const verifyNoticePlacement = async host => {
  const value = await host.evaluate(() => {
    const stack = document.querySelector('.photo-review-notices'), main = document.querySelector('.main-panel');
    const nav = document.querySelector('.sidebar'), transport = document.querySelector('.host-playback-rail');
    const rect = element => { const { left, right, top, bottom } = element.getBoundingClientRect(); return { left, right, top, bottom }; };
    const stackRect = rect(stack), mainRect = rect(main);
    const navRect = rect(nav), transportRect = rect(transport);
    const intersects = (first, second) => first.left < second.right && first.right > second.left && first.top < second.bottom && first.bottom > second.top;
    const icon = stack.querySelector('.host-notice > svg').getBoundingClientRect();
    const action = stack.querySelector('.host-notice__primary').firstElementChild.getBoundingClientRect();
    const compact = window.innerWidth <= 850;
    const queue = document.querySelector('.host-queue-panel');
    const queueRect = rect(queue);
    const clearMain = compact ? stackRect.top >= mainRect.bottom + 11 && queueRect.top >= stackRect.bottom + 11
      : stackRect.top >= mainRect.top + 11 && stackRect.bottom <= mainRect.bottom - 11;
    return { stackRect, mainRect, navRect, transportRect, queueRect, grid: getComputedStyle(document.querySelector('.app')).gridTemplateRows, stackRow: getComputedStyle(stack).gridRow, queueRow: getComputedStyle(queue).gridRow,
      correct: stackRect.left >= mainRect.left + 11 && stackRect.right <= mainRect.right - 11 &&
        clearMain &&
        !intersects(stackRect, navRect) && !intersects(stackRect, transportRect) &&
        action.left - icon.right <= 15 };
  });
  assert.equal(value.correct, true, JSON.stringify(value));
};

async function launch() {
  app = await electron.launch({ executablePath: require('electron'), args: [bootstrap, `--user-data-dir=${profile}`, '--mute-audio'],
    cwd: repo, env, timeout: 30000 });
  assert.equal(await realpath(await app.evaluate(({ app }) => app.getPath('userData'))), await realpath(profile));
  await app.evaluate(({ dialog }, paths) => {
    dialog.showOpenDialog = async (_window, options) => ({ canceled: false, filePaths: [options?.title === 'Choose TLS certificate' ? paths.cert : paths.key] });
  }, { cert: certPath, key: keyPath });
  const host = await waitForHostWindow(app);
  await host.waitForFunction(() => !!window.tpv?.photoReview && !!document.querySelector('.nav-item'));
  return host;
}
const button = (host, name) => host.getByRole('button', { name, exact: true });
const liveQueue = host => host.locator('.nav-item[aria-label="Live Queue"]').click();
const views = host => host.getByRole('group', { name: 'Live Queue views' });
const photos = host => views(host).getByRole('button', { name: /^Photos/ });
const reports = host => views(host).getByRole('button', { name: 'Reports', exact: true });
const mode = (host, required) => host.getByRole('region', { name: 'Photo Review', exact: true }).getByRole('radio', { name: required ? 'Review before display' : 'Allow live photos', exact: true });
const savedMode = async () => JSON.parse(await readFile(join(profile, 'settings.json'), 'utf8')).photoReviewRequired;
const privateState = async host => await host.evaluate(async () => window.tpv.photoReview.list((await window.tpv.getState()).showId));
const verifyMode = async (host, required) => {
  await host.waitForFunction(async expected => (await window.tpv.getSettings()).settings.photoReviewRequired === expected &&
    (await window.tpv.photoReview.list((await window.tpv.getState()).showId)).reviewRequired === expected, required);
  assert.equal(await savedMode(), required);
};
try {
  let host = await launch();
  await host.waitForFunction(async () => (await window.tpv.getSettings()).settings.photoReviewRequired === true);
  await liveQueue(host);
  await views(host).waitFor();
  assert.equal(await reports(host).count(), 0);
  await screenshot(host, 'no-reports-night');
  await photos(host).click();
  await mode(host, true).waitFor();
  await host.waitForFunction(() => !!document.querySelector('input[name="photo-review-mode"]:checked'));
  assert.equal(await mode(host, true).isChecked(), true);
  await mode(host, false).click();
  await verifyMode(host, false);
  await host.evaluate(() => window.tpv.saveSettings({ appearance: 'day' }));
  await button(host, 'Preferences').click();
  const dialog = host.getByRole('dialog');
  await dialog.getByRole('searchbox').fill('Photo Display');
  await dialog.getByRole('radio', { name: 'Allow live photos', exact: true }).waitFor();
  assert.equal(await dialog.getByRole('radio', { name: 'Allow live photos', exact: true }).isChecked(), true);
  await screenshot(host, 'preferences-day-live');
  await resizeHost(host, 780, 600, 140);
  const verifyPreferenceSpacing = async () => {
    const gap = await host.evaluate(() => {
      const search = document.querySelector('.settings-search').getBoundingClientRect();
      const body = document.querySelector('.settings-groups').getBoundingClientRect();
      const actions = document.querySelector('.settings-actions').getBoundingClientRect();
      return [body.top - search.bottom, actions.top - body.bottom];
    });
    assert.ok(gap.every(distance => distance >= 9), JSON.stringify(gap));
  };
  await verifyPreferenceSpacing();
  await nativeScreenshot('preferences-day-live-compact-top');
  await dialog.locator('.settings-groups').evaluate(element => { element.scrollTop = Math.max(0, element.scrollHeight - element.clientHeight - 22); });
  await host.waitForFunction(() => {
    const input = document.querySelector('input[name="photo-display-preference"]:checked');
    const body = document.querySelector('.settings-groups');
    if (!input || !body) return false;
    const radio = input.getBoundingClientRect(), panel = body.getBoundingClientRect();
    return panel.top <= radio.top && radio.bottom <= panel.bottom;
  });
  await nextPaint(host);
  await verifyPreferenceSpacing();
  await nativeScreenshot('preferences-day-live-compact');
  await resizeHost(host, 1424, 815, 100);
  await dialog.getByRole('radio', { name: 'Review before display', exact: true }).check();
  await dialog.getByRole('button', { name: 'Save preferences', exact: true }).click();
  await verifyMode(host, true); await dialog.waitFor({ state: 'hidden' });
  assert.equal(await mode(host, true).isChecked(), true);
  await host.evaluate(() => window.tpv.saveSettings({ appearance: 'night' }));

  const status = await host.evaluate(() => window.tpv.remote.status());
  assert.equal(status.available, true);
  const certificate = await host.evaluate(() => window.tpv.remote.chooseCertificate());
  const key = await host.evaluate(() => window.tpv.remote.choosePrivateKey());
  await host.evaluate(input => window.tpv.remote.openLan(input), { interfaceId: status.interfaces[0].id, hostname: 'localhost', port, certificateToken: certificate.token, privateKeyToken: key.token });
  const link = await host.evaluate(() => window.tpv.remote.createInvitation(300));
  const invite = new URLSearchParams(new URL(link).hash.slice(1)).get('invite');
  const joinGuest = async name => {
    const info = await api('/api/v1/admission', { invitation: invite });
    assert.equal(info.status, 200);
    const joined = await api('/api/v1/join', { invitation: invite, joinId: randomUUID(), resumeSecret: randomBytes(32).toString('base64url'), name, expectedRevision: info.body.revision },
      undefined, { 'x-tpv-room-rules-accepted': '2026-12-14' });
    assert.equal(joined.status, 200, JSON.stringify(joined.body));
    return joined.body;
  };
  const first = await joinGuest('QA Singer One'), second = await joinGuest('QA Singer Two'), third = await joinGuest('QA Singer Three');
  const snapshot = async guest => {
    const value = await api('/api/v1/snapshot', {}, guest.session, headers);
    assert.equal(value.status, 200);
    return value.body;
  };
  const original = await snapshot(first);
  assert.equal(original.photoReviewRequired, true);
  const dataUrl = await host.evaluate(() => {
    const canvas = document.createElement('canvas'); canvas.width = 320; canvas.height = 180;
    const ctx = canvas.getContext('2d'); ctx.fillStyle = '#20264a'; ctx.fillRect(0, 0, 320, 180);
    ctx.fillStyle = '#89ddc9'; ctx.font = 'bold 32px sans-serif'; ctx.fillText('SYNTHETIC QA', 30, 101);
    return canvas.toDataURL('image/jpeg', .8);
  });
  const submit = async guest => {
    const view = await snapshot(guest);
    const command = { commandId: randomUUID(), showId: view.showId, hostEpoch: view.hostEpoch, expectedRevision: view.revision, dataUrl };
    const result = await api('/api/v1/photo', { command }, guest.session);
    assert.equal(result.body.ok, true, JSON.stringify(result.body));
    return command;
  };
  await button(host, 'Library').click();
  const firstCommand = await submit(first);
  const alerts = host.locator('.photo-review-notices');
  await alerts.getByRole('region', { name: 'Photo from QA Singer One' }).waitFor();
  await submit(second);
  await alerts.getByRole('region', { name: 'Photo from QA Singer Two' }).waitFor();
  await verifyNoticePlacement(host);
  await screenshot(host, 'two-pending-notices-night');
  await resizeHost(host, 780, 600, 140);
  await alerts.getByRole('region', { name: '2 photos waiting for review', exact: true }).waitFor();
  assert.equal(await alerts.locator('.host-notice').count(), 1);
  // Navigation remains clickable with two pending photos, and the summary
  // occupies its own compact row below the main workspace.
  for (const name of ['Requests', 'Singers', 'Live Queue', 'Library']) {
    await host.locator(`.nav-item[aria-label="${name}"]`).click();
    assert.equal(await host.locator(`.nav-item[aria-label="${name}"]`).getAttribute('aria-current'), 'page');
  }
  await host.evaluate(() => {
    const stack = document.querySelector('.photo-review-notices').getBoundingClientRect();
    const rail = document.querySelector('.host-playback-rail').getBoundingClientRect();
    const app = document.querySelector('.app');
    app.scrollTop += Math.max(0, stack.bottom - rail.top + 12);
  });
  await nextPaint(host);
  await verifyNoticePlacement(host);
  const controls = host.getByRole('group', { name: 'Song Library controls', exact: true });
  const filter = controls.getByRole('button', { name: 'Filter Sources', exact: true });
  assert.ok(await host.getByRole('heading', { name: /^Song Library/ }).isVisible());
  for (const label of ['Sort songs', 'Filter songs']) {
    const input = controls.getByRole('combobox', { name: label });
    assert.ok(await input.evaluate(element => {
      const rect = element.getBoundingClientRect();
      return document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2) === element;
    }));
  }
  await filter.click();
  await host.keyboard.press('Escape');
  await nextPaint(host);
  await verifyNoticePlacement(host);
  await nativeScreenshot('two-pending-notices-night-compact');
  await alerts.getByRole('button', { name: 'Dismiss 2 photos waiting for review', exact: true }).click();
  assert.equal((await privateState(host)).pending.length, 2);
  await alerts.waitFor({ state: 'hidden' });
  assert.equal((await api('/api/v1/photo', { command: firstCommand }, first.session)).body.ok, true);
  assert.equal(await alerts.count(), 0);
  await submit(third);
  await alerts.getByRole('region', { name: '1 photo waiting for review', exact: true }).waitFor();
  await host.waitForFunction(() => Array.from(document.querySelectorAll('[aria-live="polite"]'))
    .some(element => element.textContent.includes('QA Singer Three submitted a photo for review.')));
  assert.equal((await privateState(host)).pending.length, 3);
  await alerts.getByRole('button', { name: 'Review Photos', exact: true }).click();
  await host.getByRole('heading', { name: 'Photo Review', exact: true }).waitFor();
  await resizeHost(host, 1424, 815, 100);
  await mode(host, false).click();
  await verifyMode(host, false);
  const after = await privateState(host);
  assert.equal(after.pending.length, 3); assert.equal(after.showing, false); assert.equal(after.presenting, false);
  assert.equal((await snapshot(first)).photoLive, true);
  await screenshot(host, 'live-allowed-pending-review-night');

  const newReport = { commandId: randomUUID(), showId: original.showId, hostEpoch: original.hostEpoch,
    action: 'report', target: { kind: 'singer', id: second.singerId }, reason: 'spam' };
  const report = await api('/api/v1/moderation', { command: newReport }, first.session);
  assert.equal(report.status, 200, JSON.stringify(report.body)); assert.ok(report.body.receipt);
  await reports(host).waitFor({ timeout: 8000 });
  await reports(host).click();
  await host.getByText('Singer · QA Singer Two', { exact: true }).waitFor();
  await host.getByRole('button', { name: 'Mark resolved: Singer · QA Singer Two', exact: true }).click();
  await host.getByText('Resolved', { exact: true }).waitFor();
  assert.equal(await reports(host).count(), 1);
  await alerts.getByRole('button', { name: 'Dismiss Photo from QA Singer Three', exact: true }).click();
  await screenshot(host, 'resolved-report-night');

  await app.close(); app = undefined;
  host = await launch();
  await verifyMode(host, false);
  await liveQueue(host); await photos(host).click();
  assert.equal(await mode(host, false).isChecked(), true);
  assert.equal((await privateState(host)).pending.length, 0);
  await reports(host).waitFor({ timeout: 8000 });
  console.log('PASS: disposable pre-existing settings, synchronized photo selectors and disk persistence across restart, three actual guest submissions including a new receipt after compact group dismissal, no duplicate retry, conditional reports with real guest report and resolution. TLS loopback only.');
} finally {
  if (app) await app.close().catch(() => {});
  const actual = await realpath(temp);
  if (dirname(actual) === parent && basename(actual).startsWith('tpv-photo-preferences-'))
    await rm(actual, { recursive: true, force: true, maxRetries: 10, retryDelay: 250 });
}
