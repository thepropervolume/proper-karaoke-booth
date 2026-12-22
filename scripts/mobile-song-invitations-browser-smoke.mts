/** Actual mobile UI, relay and desktop queue authority with fictional songs and singers. */
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile } from 'node:fs/promises';
import { createServer, request as proxyRequest } from 'node:http';
import { resolve, sep } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { chromium, type Page, type Route } from 'playwright-core';
import { createInitialState, type ShowState } from '../src/domain';
import { DEFAULT_SETTINGS } from '../src/domain/settings';
import { SONG_INVITATIONS_HOST_HEADER } from '../src/domain/song-offers';
import { ROOM_RULES_HOST_HEADER } from '../src/domain/room-rules';
import { dispatchInternetGuestCall, type InternetGuestCall } from '../src/main/internet-queue-client';
import { RemoteQueue } from '../src/main/remote-queue';
import { RemoteRelayScope } from '../src/main/remote-relay-scope';
import { RelayBroker } from '../src/relay/broker';
import { startQueueRelayService } from '../src/relay/http';
import { RelayStore } from '../src/relay/store';

const origin = 'https://queue.thepropervolume.com';
const slug = 'invitation-rehearsal', hostToken = 'h'.repeat(43);
const evidence = resolve('release/mobile-song-invitations');
const browser = await chromium.launch({
  executablePath: process.env.TPV_CHROME ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true,
});
await mkdir(evidence, { recursive: true });
const relayDb = new DatabaseSync(':memory:'), showDb = new DatabaseSync(':memory:');
showDb.exec('CREATE TABLE show_state (id INTEGER PRIMARY KEY, value TEXT NOT NULL)');
const initial = createInitialState('show-invitations', 'epoch-invitations');
initial.versions.push({ id: 'version-duet-fixture', title: 'Wonderwall', artist: 'Oasis', rating: 'clean' },
  { id: 'version-challenge-fixture', title: 'Tonight', artist: 'Example Artist', rating: 'clean' });
showDb.prepare('INSERT INTO show_state (id, value) VALUES (1, ?)').run(JSON.stringify(initial));
const read = () => JSON.parse((showDb.prepare('SELECT value FROM show_state WHERE id=1').get() as { value: string }).value) as ShowState;
const queue = new RemoteQueue(showDb, () => ({ ...DEFAULT_SETTINGS, autoApprove: true }), () => {});
const scope = new RemoteRelayScope(queue), invitation = scope.createInvitation(300_000);
const broker = new RelayBroker(new RelayStore(relayDb, { publicOrigin: origin }), { pollTimeoutMs: 100, rpcTimeoutMs: 3000 });
const relay = await startQueueRelayService({
  port: 0, publicOrigin: origin, owners: [{ id: randomUUID(), tokenSha256: createHash('sha256').update(hostToken).digest('hex') }],
  broker, staticHandler: async () => false, mobileEnabled: true, closeDependencies: () => relayDb.close(),
});
const staticRoot = resolve('dist/mobile');
const csp = /Header always set Content-Security-Policy "([^"]+)"/.exec(await readFile('deploy/queue-relay/mobile.conf', 'utf8'))?.[1];
assert.ok(csp);
const server = createServer((incoming, response) => {
  if (!incoming.url?.startsWith('/app/')) {
    const proxy = proxyRequest({ host: '127.0.0.1', port: relay.port, path: incoming.url, method: incoming.method,
      headers: { ...incoming.headers, host: new URL(origin).host } }, remote => {
      response.writeHead(remote.statusCode ?? 500, remote.headers); remote.pipe(response);
    });
    proxy.on('error', () => response.destroy()); incoming.pipe(proxy); return;
  }
  const url = new URL(incoming.url, origin);
  const file = resolve(staticRoot, url.pathname === '/app/' ? 'index.html' : url.pathname.replace(/^\/app\//, ''));
  if (!file.startsWith(staticRoot + sep)) { response.writeHead(404); response.end(); return; }
  const mime: Record<string, string> = { html: 'text/html', js: 'text/javascript', css: 'text/css', png: 'image/png', webp: 'image/webp', woff2: 'font/woff2' };
  void readFile(file).then(bytes => {
    response.writeHead(200, { 'Content-Security-Policy': csp, 'Content-Type': mime[file.split('.').at(-1)!] ?? 'application/octet-stream' });
    response.end(bytes);
  }).catch(() => { response.writeHead(404); response.end(); });
});
await new Promise<void>(ready => server.listen(0, '127.0.0.1', ready));
const address = server.address();
assert.ok(address && typeof address !== 'string');
const local = 'http://127.0.0.1:' + address.port;
const post = async (operation: string, payload: unknown, signal?: AbortSignal) => {
  const response = await fetch(local + '/v1/relay/host/' + operation, { method: 'POST', signal, headers: {
    'Content-Type': 'application/json', Authorization: 'Bearer ' + hostToken,
    [SONG_INVITATIONS_HOST_HEADER]: '1', [ROOM_RULES_HOST_HEADER]: '1', 'X-TPV-Room-Discovery': 'yes',
  }, body: JSON.stringify(payload) });
  assert.equal(response.status, 200, 'Host ' + operation);
  return response.json();
};
const opened = await post('open', { slug, openId: randomUUID() });
const room = { roomId: opened.roomId, generation: opened.generation };
const stop = new AbortController(), errors: string[] = [];
const polling = (async () => {
  try {
    while (!stop.signal.aborted) {
      const result = await post('poll', room, stop.signal);
      const responses = (result.requests as InternetGuestCall[]).map(call => dispatchInternetGuestCall(scope.authority, call, () => invitation));
      if (responses.length) await post('reply', { ...room, responses }, stop.signal);
    }
  } catch (error) { if (!stop.signal.aborted) errors.push(String(error)); }
})();
async function routeLocal(route: Route) {
  const request = route.request(), url = new URL(request.url());
  const response = await fetch(local + url.pathname + url.search, { method: request.method(), redirect: 'manual',
    headers: request.headers(), ...(request.method() !== 'GET' && { body: request.postDataBuffer() }) });
  await route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers), body: Buffer.from(await response.arrayBuffer()) });
}
async function join(name: string) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
  await context.route(origin + '/**', routeLocal);
  const page = await context.newPage();
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(origin + '/app/?room=' + slug);
  const form = page.getByRole('dialog', { name: 'Join Room' });
  await form.waitFor();
  try {
    await page.getByRole('textbox', { name: 'Singer name' }).fill(name, { timeout: 7000 });
  } catch (error) {
    await page.screenshot({ path: resolve(evidence, 'join-failure.png') });
    console.error(await page.locator('body').innerText());
    throw error;
  }
  await page.getByRole('checkbox', { name: 'I agree to the Room Rules' }).check();
  await page.locator('ion-modal.singer-sheet').getByRole('button', { name: 'Join Room', exact: true }).click();
  await page.getByRole('tab', { name: 'Queue' }).waitFor();
  const tip = page.getByRole('button', { name: 'Got it', exact: true });
  if (await tip.isVisible()) await tip.click();
  return page;
}
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
async function openSong(page: Page, title: string) {
  await page.getByRole('tab', { name: 'Catalog' }).click();
  await page.getByRole('searchbox').fill(title);
  await button(page, 'Options for ' + title).click();
  await button(page, 'Invite to duet').waitFor();
}
async function refreshQueue(page: Page) {
  await page.getByRole('tab', { name: 'Queue' }).click();
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
}
try {
  const legacy = scope.authority.join(invitation, randomUUID(), 'l'.repeat(43), 'Legacy Singer', read().revision);
  scope.authority.songOffers(legacy.session);
  const sender = await join('Alex'), recipient = await join('Jamie');
  await openSong(sender, 'Wonderwall');
  await sender.screenshot({ path: resolve(evidence, 'song-invitation-actions.png') });
  await button(sender, 'Invite to duet').click();
  const composer = sender.getByRole('combobox', { name: 'Choose a singer' });
  await composer.selectOption({ label: 'Jamie' });
  assert.deepEqual(await composer.locator('option').allTextContents(), ['Select a singer', 'Jamie']);
  assert.ok(await sender.getByText('Only singers using an available, compatible KaraBooth app are listed.').isVisible());
  await button(sender, 'Send invitation').scrollIntoViewIfNeeded();
  await sender.screenshot({ path: resolve(evidence, 'duet-compatible-singers.png') });
  await sender.screenshot({ path: resolve(evidence, 'duet-invitation-composer.png') });
  await button(sender, 'Send invitation').click();
  await sender.getByRole('status').filter({ hasText: 'Duet invitation sent to Jamie.' }).waitFor();
  await refreshQueue(recipient);
  await button(recipient, 'Accept duet').waitFor();
  await recipient.screenshot({ path: resolve(evidence, 'incoming-duet-invitation.png') });
  await button(recipient, 'Accept duet').click();
  await button(recipient, 'Accept duet').waitFor({ state: 'hidden' });
  const duet = read().requests.find(item => item.status === 'accepted');
  assert.ok(duet);
  assert.equal(read().singers.find(item => item.id === duet.singerId)?.name, 'Jamie');
  assert.equal(read().singers.find(item => item.id === duet.coSingerId)?.name, 'Alex');

  await button(sender, 'Back to Catalog').click();
  await openSong(sender, 'Tonight');
  await button(sender, 'Challenge a singer').click();
  await sender.getByRole('combobox', { name: 'Choose a singer' }).selectOption({ label: 'Jamie' });
  await button(sender, 'Send challenge').scrollIntoViewIfNeeded();
  await sender.screenshot({ path: resolve(evidence, 'song-challenge-composer.png') });
  await button(sender, 'Send challenge').click();
  await sender.getByRole('status').filter({ hasText: 'Song challenge sent to Jamie.' }).waitFor();
  await refreshQueue(recipient);
  await button(recipient, 'Accept challenge').waitFor();
  await recipient.screenshot({ path: resolve(evidence, 'incoming-song-challenge.png') });
  await button(recipient, 'Decline').click();
  await button(recipient, 'Accept challenge').waitFor({ state: 'hidden' });
  assert.equal(read().songInvitations?.find(item => item.mode === 'challenge')?.status, 'closed');
  assert.equal(read().requests.length, 1);
  assert.deepEqual(errors, []);
  console.log('Native mobile web renderer, real relay and desktop queue: duet consent creates one shared turn; a declined song challenge remains private and closed.');
} finally {
  stop.abort();
  await polling;
  await browser.close();
  await new Promise<void>(done => server.close(() => done()));
  await relay.stop();
  showDb.close();
}
