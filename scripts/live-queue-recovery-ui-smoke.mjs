import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { createServer } from 'vite';

// Real React components and application styles, with fictional host-only
// bridges. No Electron profile, account, relay or provider is contacted.
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const fixture = resolve(root, 'release/live-queue-recovery-ui');
const output = resolve(root, process.argv[2] ?? 'release/live-queue-recovery-ui/screenshots');
await mkdir(fixture, { recursive: true });
await mkdir(output, { recursive: true });
await writeFile(resolve(fixture, 'index.html'), '<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"><title>KaraBooth synthetic Live Queue QA</title></head><body><div id="root"></div><script type="module" src="./fixture.tsx"></script></body></html>');
await writeFile(resolve(fixture, 'fixture.tsx'), `
import React, { useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource/nunito-sans/400.css';
import '@fontsource/nunito-sans/700.css';
import '/src/styles/main.scss';
import '/src/styles/tooltip.scss';
import { SettingsDialog } from '/src/renderer/SettingsDialog';
import { InternetSessionPanel } from '/src/remote/InternetSessionPanel';
import { DEFAULT_SETTINGS } from '/src/domain/settings';
import { DEFAULT_SHORTCUTS } from '/src/domain/shortcuts';
import { applySettingsPatch } from '/src/main/settings-patch';
const query = new URLSearchParams(location.search), mode = query.get('mode') ?? 'preferences';
document.documentElement.dataset.theme = query.get('theme') ?? 'night';
document.body.style.fontSize = query.get('large') === '1' ? '200%' : '100%';
const initial = { ...DEFAULT_SETTINGS, boothName: 'Midnight Sessions', hostHandle: 'midnight-sessions',
  liveQueueRoomCode: 'previous-party', appearance: query.get('theme') ?? 'night', smartLiveQueueRecovery: mode === 'workspace' };
let status = { available: true, state: 'stopped', slug: mode === 'workspace' ? 'midnight-sessions' : null,
  suggestedSlug: 'midnight-sessions', joinUrl: null, guests: [],
  message: mode === 'workspace' ? 'Your previous Live Queue is ready to resume.' : 'Live Queue is stopped.',
  recoveryAvailable: mode === 'workspace', recoveryExpiresAt: mode === 'workspace' ? Date.now() + 900000 : null };
const listeners = new Set();
const emit = next => { status = { ...status, ...next }; for (const listener of listeners) listener(status); };
window.__qa = { settings: initial, patches: [], resumed: 0, ended: 0, started: 0 };
window.__qa.failedCleanup = () => emit({ state: 'failed', recoveryAvailable: false, recoveryExpiresAt: null,
  joinUrl: null, message: 'Session cleanup is incomplete. Choose End Session again.' });
const bridge = {
  status: async () => status,
  subscribe: callback => { listeners.add(callback); return () => listeners.delete(callback); },
  start: async ({ slug }) => { window.__qa.started++; emit({ state: 'online', slug, joinUrl: 'https://queue.thepropervolume.com/' + slug }); },
  toggle: async () => {},
  resume: async () => { window.__qa.resumed++; emit({ state: 'online', recoveryAvailable: false, recoveryExpiresAt: null,
    joinUrl: 'https://queue.thepropervolume.com/midnight-sessions', message: 'Live Queue recovered.' }); },
  stop: async () => { window.__qa.ended++; emit({ state: 'stopped', recoveryAvailable: false, recoveryExpiresAt: null, joinUrl: null,
    message: 'Session ended. Internet singers no longer have access.' }); },
  copyLink: async () => {}, revokeGuest: async () => {},
};
const unavailable = async () => { throw new Error('Unavailable in this isolated fixture.'); };
window.tpv = new Proxy({ internetSessions: bridge,
  youtubeDownloads: { cacheUsage: async () => ({ bytes: 0, videos: 0, lyricKits: 0, partial: false }) },
  remoteHostController: { status: unavailable },
  queueDisplay: { status: async () => ({ singerVisible: false, visible: false }), onStatus: () => () => {} },
  localShowPresence: { get: async () => false },
  getLocalControlStatus: async () => ({ enabled: false, status: 'disabled' }),
  getDisplayLogo: async () => null, onDisplayLogo: () => () => {},
  desktopUpdateStatus: async () => ({ phase: 'disabled', message: 'Updates disabled for synthetic QA.' }), onDesktopUpdate: () => () => {},
  mediaToolStatus: async () => ({ ffmpeg: true, ffprobe: true }),
  youtubeCookiesDefaultStatus: async () => ({ available: false, path: '' }),
}, { get: (target, key) => key in target ? target[key] : String(key).startsWith('on') ? () => () => {} : unavailable });
function Fixture() {
  const [settings, setSettings] = useState(initial), [closed, setClosed] = useState(false), search = useRef(null);
  const save = async patch => { window.__qa.patches.push(patch); const next = applySettingsPatch(window.__qa.settings, patch);
    window.__qa.settings = next; setSettings(next); };
  if (mode === 'workspace') return <main style={{ maxWidth: '54rem', padding: '1.25rem', margin: 'auto' }}>
    <InternetSessionPanel bridge={bridge} preferences={settings} onSavePreferences={save} />
  </main>;
  return closed ? <p>Fictional preferences saved.</p> : <SettingsDialog value={settings} path="settings.json" shortcutsPath="keybindings.json"
    shortcuts={DEFAULT_SHORTCUTS} libraryColumns={[]} initialSection="queue" searchInput={search}
    onSaveShortcuts={async () => {}} onManageLiveQueue={() => {}} onManageCoHosts={() => {}}
    onSave={save} onClose={() => setClosed(true)} />;
}
createRoot(document.getElementById('root')).render(<Fixture />);
`);

const server = await createServer({ configFile: false, root, logLevel: 'error',
  optimizeDeps: { entries: ['release/live-queue-recovery-ui/index.html'] }, server: { host: '127.0.0.1', port: 0 } });
await server.listen();
const address = server.httpServer.address();
assert(address && typeof address === 'object');
const origin = `http://127.0.0.1:${address.port}`;
const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
const sourceFiles = [
  'src/renderer/SettingsDialog.tsx', 'src/renderer/LiveQueueAdvancedOptions.tsx', 'src/renderer/live-queue-advanced.css',
  'src/renderer/LiveQueuePreferenceActions.tsx', 'src/remote/InternetSessionPanel.tsx',
  'src/remote/internet-session-control.ts', 'src/domain/booth-workspace-settings.ts', 'src/main/settings-patch.ts',
];
const sourceInputs = await Promise.all(sourceFiles.map(async path => ({ path,
  sha256: createHash('sha256').update(await readFile(resolve(root, path))).digest('hex') })));
const receipt = { version: 1, fixture: 'Actual SettingsDialog and InternetSessionPanel with fictional host bridges',
  browser: await browser.version(), observedAt: new Date().toISOString(), sourceInputs,
  productionAccess: false, cases: [], screenshots: [] };
try {
  for (const mode of ['preferences', 'workspace']) for (const theme of ['night', 'day']) for (const { width, large } of [
    { width: 1440, large: false }, { width: 390, large: false }, { width: 1440, large: true },
  ]) {
    const page = await browser.newPage({ viewport: { width, height: width === 390 ? 960 : 1100 } });
    const errors = [], external = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.origin === origin || url.protocol === 'data:') return route.continue();
      external.push(url.origin); return route.abort();
    });
    await page.goto(origin + '/release/live-queue-recovery-ui/index.html?' + new URLSearchParams({ mode, theme, large: large ? '1' : '0' }));
    if (mode === 'preferences') {
      await page.getByRole('searchbox', { name: 'Search preferences' }).fill('live queue');
      const group = page.locator('details.settings-group[data-settings-section="queue"]');
      if (!await group.evaluate(node => node.open)) await group.locator(':scope > summary').click();
    }
    const advanced = page.locator('.live-queue-advanced > summary');
    await advanced.waitFor({ state: 'visible' });
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await advanced.focus();
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => document.querySelector('.live-queue-advanced')?.open === true);
    await page.locator('.live-queue-advanced').scrollIntoViewIfNeeded();
    const auto = page.getByRole('checkbox', { name: 'Auto-Enable Live Queue', exact: true });
    const smart = page.getByRole('checkbox', { name: 'Smart Live Queue Recovery', exact: true });
    assert.equal(await auto.isChecked(), false);
    assert.equal(await smart.isChecked(), mode === 'workspace');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    const overflow = await page.locator(mode === 'preferences' ? '.settings-groups' : '.remote-host-panel').evaluate(node => node.scrollWidth <= node.clientWidth + 1);
    assert.equal(overflow, true, mode + ' horizontal overflow at ' + width);
    const filename = 'live-queue-recovery-' + mode + '-' + theme + '-' + width + (large ? '-text-200' : '') + '.png';
    await page.screenshot({ path: resolve(output, filename), fullPage: true });
    const bytes = await readFile(resolve(output, filename));
    receipt.screenshots.push({ file: filename, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') });
    if (mode === 'preferences') {
      await page.evaluate(() => window.__qa.failedCleanup());
      await page.getByRole('button', { name: 'End Session', exact: true }).click();
      await page.waitForFunction(() => window.__qa.ended === 1);
      await auto.check(); await smart.check();
      await page.getByRole('textbox', { name: 'Host handle' }).fill('midnight-after-party');
      await page.getByRole('button', { name: 'Save preferences', exact: true }).click();
      await page.waitForFunction(() => window.__qa.settings.hostHandle === 'midnight-after-party');
      const state = await page.evaluate(() => window.__qa);
      assert.equal(state.settings.liveQueueRoomCode, 'midnight-after-party');
      assert.equal(state.settings.boothName, 'Midnight Sessions');
      assert.equal(state.settings.autoEnableLiveQueue, true); assert.equal(state.settings.smartLiveQueueRecovery, true);
      assert.equal(state.started, 0); assert.equal(state.resumed, 0);
    } else {
      assert.equal(await page.getByRole('button', { name: 'Start Session', exact: true }).count(), 0);
      assert.equal(await page.getByRole('textbox', { name: 'Session address' }).isDisabled(), true);
      await page.getByRole('button', { name: 'Resume Live Queue', exact: true }).click();
      await page.waitForFunction(() => window.__qa.resumed === 1);
      await page.getByRole('button', { name: 'End Session', exact: true }).click();
      await page.waitForFunction(() => window.__qa.ended === 1);
      assert.equal(await page.getByRole('button', { name: 'Start Session', exact: true }).isEnabled(), true);
      await auto.check();
      await page.waitForFunction(() => window.__qa.settings.autoEnableLiveQueue);
      await page.evaluate(() => window.__qa.failedCleanup());
      await page.getByRole('button', { name: 'End Session', exact: true }).click();
      await page.waitForFunction(() => window.__qa.ended === 2);
      assert.equal((await page.evaluate(() => window.__qa)).started, 0);
    }
    assert.deepEqual(errors, []); assert.deepEqual(external, []);
    receipt.cases.push({ mode, theme, width, bodyTextScalePercent: large ? 200 : 100, keyboardExpansion: true, noHorizontalOverflow: true, interactions: 'passed', failedCleanupEnd: true, pageErrors: 0, externalRequests: 0 });
    await page.close();
  }
  await writeFile(resolve(output, 'receipt.json'), JSON.stringify(receipt, null, 2) + '\n');
  console.log(JSON.stringify({ passed: receipt.cases.length, screenshots: receipt.screenshots.length }));
} finally { await browser.close(); await server.close(); }
