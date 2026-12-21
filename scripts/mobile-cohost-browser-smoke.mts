/** Co-host rehearsal with the real mobile renderer and a synthetic desktop connection. */
import assert from 'node:assert/strict';
import { accessSync, mkdirSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { chromium, type Page, type Locator } from 'playwright-core';
import { build } from 'vite';
import { MobileRoomAuthority } from '../src/mobile/room-authority';
import { MobileShow } from '../src/mobile/show';
import type { CohostAction, CohostState } from '../src/mobile/cohost-connection';
import type {} from '../tests/mobile/fixtures/cohost-workspace';

const repo = resolve(import.meta.dirname, '..');
const origin = 'https://queue.thepropervolume.com';
const roomId = '93307890-df8f-489c-a664-eb111293acde';
const generation = 'fe933109-0be9-4e52-9fe7-371f1da55508';
const slug = 'cohost-rehearsal';
const screenshotDir = process.env.TPV_QA_COHOST_REFERENCE_DIR;
if (screenshotDir) mkdirSync(screenshotDir, { recursive: true });
const referenceLibrary = [
  { id: 'first-song', title: 'First Song', brand: 'Practice Studio' },
  { id: 'first-song-alternative', title: 'First Song', brand: 'Alternate Arrangement' },
  { id: 'second-song', title: 'Second Song', brand: 'Practice Studio' },
  { id: 'stage-version-one', title: 'On the Stage', brand: 'Studio One' },
  { id: 'stage-version-two', title: 'On the Stage', brand: 'Studio Two' },
];
const paths = process.platform === 'win32'
  ? [join(process.env.PROGRAMFILES ?? 'C:/Program Files', 'Google/Chrome/Application/chrome.exe'),
    join(process.env['PROGRAMFILES(X86)'] ?? 'C:/Program Files (x86)', 'Microsoft/Edge/Application/msedge.exe')]
  : process.platform === 'darwin' ? ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome']
  : ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser'];
const executablePath = process.env.TPV_CHROME ?? paths.find(path => {
  try { accessSync(path); return true; } catch { return false; }
});

const fixture = await build({
  configFile: false, root: repo, base: './', logLevel: 'warn',
  define: { 'process.env.NODE_ENV': JSON.stringify('production') },
  build: {
    write: false, cssCodeSplit: false, reportCompressedSize: false,
    lib: { entry: resolve(repo, 'tests/mobile/fixtures/cohost-workspace.tsx'), formats: ['es'], fileName: 'cohost-fixture' },
  },
});
const output = (Array.isArray(fixture) ? fixture : [fixture]).flatMap(bundle => {
  assert.ok('output' in bundle);
  return bundle.output;
});
const script = output.find(file => file.type === 'chunk' && file.isEntry);
const css = output.find(file => file.fileName.endsWith('.css'));
assert.ok(script && css);
const html = '<!doctype html><html lang="en"><meta charset="utf-8"><title>KaraBooth co-host rehearsal</title>' +
  '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">' +
  `<link rel="stylesheet" href="./${css.fileName}"><div id="root"></div><script type="module" src="./${script.fileName}"></script></html>`;

const browser = await chromium.launch({
  executablePath, headless: true,
  args: process.platform !== 'win32' && process.getuid?.() === 0 ? ['--no-sandbox'] : [],
});
const checks: string[] = [];
const errors: string[] = [];

async function openWorkspace(platform: 'web' | 'ios') {
  const show = new MobileShow();
  show.add([{ id: 'youtube_Practice123', provider: 'karaokenerds', videoId: 'Practice123', title: 'Guest Song', artist: 'Practice Band' }]);
  show.add(referenceLibrary.map(({ id, title }) => ({ id, title, artist: 'The Practice Band', provider: 'local', fileName: `${id}.mp4` })));
  show.loadLocalCopies(referenceLibrary.map(song => song.id));
  const authority = new MobileRoomAuthority(show);
  const context = await browser.newContext({ viewport: { width: 320, height: 640 }, isMobile: true, hasTouch: true, serviceWorkers: 'block' });
  await context.addInitScript(platform => {
    if (platform !== 'ios') return;
    // Simulate the shell's HTTP and discovery bridge while rendering the same MobileApp entry.
    const webkit = { messageHandlers: { bridge: { postMessage() {} }, tpvLaunchReady: { postMessage() {} } } };
    const Capacitor = {
      PluginHeaders: [{ name: 'CapacitorHttp', methods: [{ name: 'request', rtype: 'promise' }] },
        { name: 'TPVRoomDiscovery', methods: [{ name: 'discover', rtype: 'promise' }] }],
      async nativePromise(plugin: string, _method: string, request: { url: string; method: string; headers?: Record<string, string>; data?: unknown }) {
        if (plugin === 'TPVRoomDiscovery') return { rooms: [] };
        const reply = await fetch(request.url, { method: request.method, headers: request.headers,
          ...(request.data === undefined ? {} : { body: JSON.stringify(request.data) }) });
        return { status: reply.status, data: await reply.json() };
      },
    };
    Object.assign(window, { webkit, Capacitor });
  }, platform);
  await context.route(origin + '/**', async route => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path === '/app/') return route.fulfill({ contentType: 'text/html', body: html });
    const file = output.find(item => path === '/app/' + item.fileName);
    if (file) return route.fulfill({
      contentType: file.type === 'chunk' ? 'text/javascript' : 'text/css',
      body: file.type === 'chunk' ? file.code : typeof file.source === 'string' ? file.source : Buffer.from(file.source),
    });
    if (path === '/v1/mobile/nearby') return route.fulfill({ json: { rooms: [] } });
    if (path === '/v1/relay/lookup/' + slug) return route.fulfill({
      json: { roomId, generation, slug, online: true, expiresAt: Date.now() + 60_000 },
    });
    const guestEndpoint = `/v1/relay/rooms/${roomId}/${generation}/guest/`;
    if (path.startsWith(guestEndpoint)) {
      const reply = authority.dispatch({
        requestId: crypto.randomUUID(), operation: path.slice(guestEndpoint.length), payload: request.postDataJSON(),
        session: request.headers().authorization?.replace(/^Bearer /, ''),
      });
      if (path === guestEndpoint + 'catalog' && reply.status === 200) {
        const body = reply.body as { items: { id: string; title: string; artist: string }[] };
        return route.fulfill({ status: reply.status, json: { ...body, items: body.items.map(song => {
          const recording = referenceLibrary.find(item => item.id === song.id);
          return recording ? { ...song, source: 'local', metadata: { brand: recording.brand } } : song;
        }) } });
      }
      return route.fulfill({ status: reply.status, json: reply.body });
    }
    return route.fulfill({ status: 404, json: { error: 'Not available in the rehearsal.' } });
  });
  const page = await context.newPage();
  page.setDefaultTimeout(7000);
  page.on('pageerror', error => errors.push(`${platform}: ${error.message}`));
  await page.goto(origin + '/app/?rooms=1#view=playback');
  await page.waitForFunction(() => !!window.cohostFixture);
  assert.equal(await page.evaluate(() => window.cohostFixture.platform), platform);
  assert.deepEqual(await page.evaluate(() => window.cohostFixture.rooms), []);
  return { page, context, show };
}

const button = (page: Page | Locator, name: string) => page.getByRole('button', { name, exact: true });
const tab = (page: Page, name: string) => page.getByRole('tab', { name, exact: true });
const nav = (page: Page) => page.getByRole('tablist');
const publish = (page: Page, kind: CohostState['kind']) => page.evaluate(kind => window.cohostFixture.publish(kind), kind);
const commands = (page: Page) => page.evaluate(() => window.cohostFixture.commands);

async function assertTabs(page: Page, expected: string[]) {
  assert.deepEqual((await nav(page).getByRole('tab').allTextContents()).map(label => label.trim()), expected);
}

async function joinRoom(page: Page, capture: boolean) {
  await page.getByLabel('Room code or invitation link').fill(slug);
  await button(page, 'Go').click();
  const roomSheet = page.locator('ion-modal.singer-sheet').filter({ has: page.getByRole('heading', { name: 'Join Room' }) });
  await roomSheet.getByRole('textbox', { name: 'Singer name' }).fill('Marin');
  await page.getByRole('checkbox', { name: 'I agree to the Room Rules', exact: true }).check();
  const submit = button(roomSheet, 'Join Room');
  await submit.scrollIntoViewIfNeeded();
  const bounds = await submit.boundingBox();
  const viewport = page.viewportSize();
  assert.ok(bounds && viewport && bounds.y >= 0 && bounds.y + bounds.height <= viewport.height + 1,
    'The room consent form must expose its Join Room button at the narrow phone viewport.');
  if (capture && process.env.TPV_QA_JOIN_SCREENSHOT) {
    await page.screenshot({ path: process.env.TPV_QA_JOIN_SCREENSHOT });
  }
  await submit.click();
  await tab(page, 'Queue').waitFor();
  await page.waitForFunction(() => window.cohostFixture.rooms.length > 0);
  const connections = await page.evaluate(() => window.cohostFixture.rooms);
  assert.ok(connections.every(room => room.id === roomId && room.generation === generation && room.slug === slug));
}

async function expectCommand(page: Page, action: CohostAction, perform: () => Promise<void>) {
  const before = await page.evaluate(() => ({ count: window.cohostFixture.commands.length, revision: window.cohostFixture.revision }));
  await perform();
  await page.waitForFunction(previous => window.cohostFixture.commands.length > previous, before.count);
  const after = await commands(page);
  assert.deepEqual(after.slice(before.count), [{ action, revision: before.revision }]);
}

async function verifyRecordingActions(page: Page, show: MobileShow, platform: 'web' | 'ios') {
  const stage = button(page, 'Song details for On the Stage by The Practice Band');
  const first = button(page, 'Song details for First Song by The Practice Band');
  const back = button(page, 'Back to Playback');
  const queue = button(page, 'Add to Queue');
  const versions = page.getByRole('list', { name: 'Available versions' });
  const before = await commands(page);
  const revision = await page.evaluate(() => window.cohostFixture.revision);
  const capture = async (name: string) => {
    if (platform === 'web' && screenshotDir) await page.screenshot({ path: join(screenshotDir, name + '.png') });
  };
  async function assertControllerRestored(opener: Locator) {
    await tab(page, 'Playback').and(page.locator('[aria-selected="true"]')).waitFor();
    await button(page, 'Pause').waitFor();
    assert.ok(await button(page, 'Pause').isEnabled());
    assert.equal(await page.evaluate(() => window.cohostFixture.revision), revision);
    assert.deepEqual(await commands(page), before);
    await opener.waitFor();
    assert.ok(await opener.evaluate(element => element === document.activeElement));
  }

  await stage.waitFor();
  await capture('cohost-playing-320');
  await stage.click();
  await page.getByRole('heading', { name: 'On the Stage', exact: true }).waitFor();
  await versions.waitFor();
  assert.equal(await versions.getByRole('button').count(), 2);
  assert.equal(await queue.count(), 0, 'The on-stage title alone must not implicitly select either recording.');
  await capture('cohost-stage-versions-320');
  await versions.getByRole('button', { name: /Studio Two/ }).click();
  await queue.waitFor();
  assert.ok(await queue.isEnabled());
  await page.goBack();
  await assertControllerRestored(stage);

  await first.click();
  await page.getByRole('heading', { name: 'First Song', exact: true }).waitFor();
  await queue.waitFor();
  assert.equal(await versions.count(), 0, 'A confirmed room-scoped queue version should be directly requestable.');
  await capture('cohost-queue-song-320');
  await back.click();
  await assertControllerRestored(first);

  await first.click();
  await queue.waitFor();
  await queue.click();
  await tab(page, 'Queue').and(page.locator('[aria-selected="true"]')).waitFor();
  assert.deepEqual(show.state().queue.map(row => row.songId), ['first-song']);
  await tab(page, 'Playback').click();
  await stage.click();
  await versions.getByRole('button', { name: /Studio Two/ }).click();
  await queue.click();
  await tab(page, 'Queue').and(page.locator('[aria-selected="true"]')).waitFor();
  assert.deepEqual(show.state().queue.map(row => row.songId), ['first-song', 'stage-version-two']);
  assert.deepEqual(await commands(page), before, 'Guest requests must not send a co-host command.');
  await tab(page, 'Playback').click();
  await button(page, 'Pause').waitFor();
}

async function openSkipConfirmation(page: Page) {
  await button(page, 'Skip Song').click();
  const sheet = page.locator('ion-modal.singer-sheet').filter({
    has: page.getByRole('heading', { name: 'Skip this performance?' }),
  });
  await sheet.getByText('This uses the singer’s turn.', { exact: true }).waitFor();
  return sheet;
}

// Use the same DOM events as a committed range change, without synthesizing a device pointer.
async function setSlider(slider: Locator, value: number) {
  await slider.locator('xpath=self::input[not(@disabled)]').waitFor();
  await slider.evaluate((element: HTMLInputElement, value) => {
    element.value = String(value);
    element.dispatchEvent(new Event('input', { bubbles: true }));
    element.dispatchEvent(new Event('change', { bubbles: true }));
  }, value);
}

async function editQueue(page: Page) {
  const editor = page.locator('ion-modal.singer-sheet');
  const rows = page.getByRole('list', { name: 'Upcoming songs' }).getByRole('listitem');
  await button(page, 'Edit First Song').click();
  await editor.getByRole('heading', { name: 'Edit Queue Item' }).waitFor();
  await expectCommand(page, { type: 'move-request', requestId: 'request-0', anchorId: 'request-1', position: 'after' },
    () => button(editor, 'Move down').click());
  await rows.first().getByText('Second Song', { exact: true }).waitFor();
  await button(editor, 'Swap song').click();
  await editor.getByRole('searchbox', { name: 'Search host library' }).fill('Replacement');
  await button(editor, 'Search').click();
  const paidChoice = editor.getByRole('radio', { name: /KaraFun Replacement/ });
  await paidChoice.check();
  assert.equal(await editor.getByRole('radio', { name: /Party Tyme Replacement|Unknown Replacement/ }).count(), 0);
  await page.evaluate(() => window.cohostFixture.setSubscribedSources([]));
  await paidChoice.waitFor({ state: 'detached' });
  await editor.getByText('The replacement is unavailable. The original song is selected.', { exact: true }).waitFor();
  assert.equal(await button(editor, 'Save queue item').isEnabled(), false);
  await page.evaluate(() => window.cohostFixture.setSubscribedSources());
  await editor.getByText('Update the desktop host to search for replacement songs.', { exact: true }).waitFor();
  assert.equal(await button(editor, 'Swap song').isEnabled(), false);
  await page.evaluate(() => window.cohostFixture.setSubscribedSources([]));
  await editor.getByRole('radio', { name: /Replacement Song/ }).check();
  const partnerIds = ['singer-1', 'singer-2', 'singer-3', 'singer-4', 'singer-5'];
  for (const id of partnerIds) await editor.getByLabel('Add another singer').selectOption(id);
  assert.equal(await editor.getByLabel('Add another singer').count(), 0);
  await expectCommand(page, { type: 'edit-request', requestId: 'request-0', versionId: 'replacement-song', partnerIds },
    () => button(editor, 'Save queue item').click());
  await editor.waitFor({ state: 'hidden' });
  await rows.last().getByText('Replacement Song', { exact: true }).waitFor();
  await rows.last().getByText('Marin & Riley & Devon & Sam & Lee & Avery', { exact: true }).waitFor();

  await button(page, 'Rename Marin').click();
  await editor.getByRole('heading', { name: 'Rename Singer' }).waitFor();
  await editor.getByRole('textbox', { name: 'Singer name' }).fill('Marin Stage');
  await expectCommand(page, { type: 'rename-singer', singerId: 'singer-0', name: 'Marin Stage' },
    () => button(editor, 'Save name').click());
  await editor.waitFor({ state: 'hidden' });
  await button(page, 'Rename Marin Stage').waitFor();

  await button(page, 'Edit Second Song').click();
  const beforeRemove = await commands(page);
  await button(editor, 'Remove from queue').click();
  await editor.getByRole('heading', { name: 'Remove Song' }).waitFor();
  await button(editor, 'Cancel').click();
  assert.deepEqual(await commands(page), beforeRemove);
  await button(editor, 'Remove from queue').click();
  await expectCommand(page, { type: 'remove-request', requestId: 'request-1' }, () => button(editor, 'Remove song').click());
  await editor.waitFor({ state: 'hidden' });
  await rows.first().getByText('Replacement Song', { exact: true }).waitFor();
  assert.equal(await rows.count(), 1);
}

async function switchLiveQueue(page: Page) {
  const editor = page.locator('ion-modal.singer-sheet');
  const liveQueue = page.getByRole('region', { name: 'Live Queue' });
  const before = await commands(page);
  await button(liveQueue, 'Turn On').click();
  await editor.getByRole('heading', { name: 'Turn On Live Queue?' }).waitFor();
  assert.deepEqual(await commands(page), before);
  await button(editor, 'Close').click();
  await editor.waitFor({ state: 'hidden' });
  assert.deepEqual(await commands(page), before);
  await button(liveQueue, 'Turn On').click();
  await expectCommand(page, { type: 'live-queue', enabled: true }, () => button(editor, 'Turn On Live Queue').click());
  await editor.waitFor({ state: 'hidden' });
  await button(liveQueue, 'Turn Off').click();
  await editor.getByText('Singers won’t be able to join or use Live Queue. Connected co-hosts can still control playback.', { exact: true }).waitFor();
  await expectCommand(page, { type: 'live-queue', enabled: false }, () => button(editor, 'Turn Off Live Queue').click());
  await editor.waitFor({ state: 'hidden' });
}

try {
  for (const platform of ['web', 'ios'] as const) {
    const { page, context, show } = await openWorkspace(platform);
    try {
      await tab(page, 'Rooms').waitFor();
      // A bookmarked controller route never grants access to an ordinary singer.
      await assertTabs(page, ['Rooms', 'Playlists', 'Account', 'Search']);
      await joinRoom(page, platform === 'web');
      await assertTabs(page, ['Queue', 'Playlists', 'Account', 'Search']);
      assert.deepEqual(await commands(page), []);
      await publish(page, 'ready');
      await tab(page, 'Playback').waitFor();
      await assertTabs(page, ['Playback', 'Queue', 'Playlists', 'Account', 'Search']);
      const tabWidths = await nav(page).getByRole('tab').evaluateAll(els => els.map(el => {
        const rect = el.getBoundingClientRect();
        return { width: rect.width, height: rect.height, left: rect.left, right: rect.right };
      }));
      assert.ok(tabWidths.every(rect => rect.width >= 44 && rect.height >= 44 && rect.left >= 0 && rect.right <= 320),
        'All five tabs fit the 320px viewport and provide at least a 44×44 hit area.');
      await tab(page, 'Playback').click();
      await page.getByText('On the Stage', { exact: true }).waitFor();
      checks.push(`${platform}: joining and desktop grant add Playback as the first tab; guests still get the original four tabs.`);

      await verifyRecordingActions(page, show, platform);
      checks.push(`${platform}: opening the current song requires an explicit recording choice; a trusted queue ID opens the exact recording. App Back and browser Back preserve Playback controls/focus, and both songs can be requested safely.`);

      await expectCommand(page, { type: 'pause', requestId: 'playing-request' }, () => button(page, 'Pause').click());
      await expectCommand(page, { type: 'resume', requestId: 'playing-request' }, () => button(page, 'Resume').click());
      await expectCommand(page, { type: 'seek', requestId: 'playing-request', seconds: 75 },
        () => setSlider(page.getByRole('slider', { name: 'Playback Position' }), 75));
      await expectCommand(page, { type: 'volume', volume: .65 },
        () => setSlider(page.getByRole('slider', { name: 'Output Volume' }), 65));
      await page.getByText('Vocal Mix', { exact: true }).click();
      await expectCommand(page, { type: 'stem-volume', requestId: 'playing-request', stemId: 'guide-vocal', volume: .3 },
        () => setSlider(page.getByRole('slider', { name: 'Guide vocal Volume' }), 30));
      const beforeSkip = await commands(page);
      const skipSheet = await openSkipConfirmation(page);
      assert.deepEqual(await commands(page), beforeSkip);
      await button(skipSheet, 'Cancel').click();
      await skipSheet.waitFor({ state: 'hidden' });
      assert.deepEqual(await commands(page), beforeSkip);
      await openSkipConfirmation(page);
      await expectCommand(page, { type: 'skip', requestId: 'playing-request' }, () => button(skipSheet, 'Skip Performance').click());
      await skipSheet.waitFor({ state: 'hidden' });
      await expectCommand(page, { type: 'play' }, () => button(page, 'Play Next').click());
      await page.getByText('Next on Stage', { exact: true }).waitFor();
      assert.equal(await page.getByRole('slider', { name: 'Guide vocal Volume' }).count(), 0);
      checks.push(`${platform}: transport sends ready revisions, absolute seek, normalized output and supported stem levels.`);

      const beforeRestart = await commands(page);
      await openSkipConfirmation(page);
      await page.evaluate(() => window.cohostFixture.restartPerformance('restarted-request'));
      await skipSheet.getByText('The current performance changed.', { exact: true }).waitFor();
      await button(skipSheet, 'Skip Performance').and(page.locator('button:disabled')).waitFor();
      await button(skipSheet, 'Cancel').click();
      await skipSheet.waitFor({ state: 'hidden' });
      assert.deepEqual(await commands(page), beforeRestart);
      checks.push(`${platform}: cancel sends nothing, confirmed skip applies once, and an open confirmation cannot skip a new attempt.`);

      await editQueue(page);
      checks.push(`${platform}: co-hosts reorder, swap songs, add five partners, rename singers and confirm removals.`);
      checks.push(`${platform}: replacement search requires a compatible host. It hides unverified results and restores the original after paid access ends.`);
      await switchLiveQueue(page);
      checks.push(`${platform}: turning Live Queue on or off requires a separate confirmation. Closing the sheet sends nothing.`);

      const beforeDisconnect = await commands(page);
      await publish(page, 'stale');
      assert.equal(await tab(page, 'Playback').isVisible(), true);
      const reconnecting = page.getByText('Reconnecting to the host. Controls are paused.', { exact: true });
      await reconnecting.waitFor();
      await button(page, 'Pause').and(page.locator('button:disabled')).waitFor();
      await button(page, 'Edit Replacement Song').and(page.locator('button:disabled')).waitFor();
      assert.deepEqual(await commands(page), beforeDisconnect);
      await publish(page, 'ready');
      await reconnecting.waitFor({ state: 'detached' });
      await expectCommand(page, { type: 'pause', requestId: 'restarted-request' }, () => button(page, 'Pause').click());

      await button(page, 'Edit Replacement Song').click();
      const editor = page.locator('ion-modal.singer-sheet');
      await editor.getByRole('heading', { name: 'Edit Queue Item' }).waitFor();
      const beforeRevocation = await commands(page);
      await publish(page, 'unavailable');
      await editor.waitFor({ state: 'detached' });
      await tab(page, 'Playback').waitFor({ state: 'detached' });
      assert.equal(await tab(page, 'Queue').getAttribute('aria-selected'), 'true');
      assert.equal(await page.getByText('Next on Stage', { exact: true }).count(), 0);
      await assertTabs(page, ['Queue', 'Playlists', 'Account', 'Search']);
      assert.deepEqual(await commands(page), beforeRevocation);
      checks.push(`${platform}: reconnecting disables commands, and revocation closes the editor and returns to the guest queue.`);
    } finally {
      await context.close();
    }
  }
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
  console.log(JSON.stringify({ checks, errors }, null, 2));
}
