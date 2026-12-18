// Standalone browser rehearsal of the account panel and re-authentication alert.
// Run: node scripts/karafun-account-panel-smoke.mjs <repo> <screenshot-directory>
// The bridge uses synthetic status objects and never calls KaraFun or Electron.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const repo = await realpath(resolve(process.argv[2] ?? '.'));
const screenshots = resolve(process.argv[3] ?? 'output/karafun-account-panel-smoke');
const fromRepo = createRequire(join(repo, 'package.json'));
const { build } = fromRepo('esbuild');
const sass = fromRepo('sass');
const { chromium } = fromRepo('playwright-core');
const executablePath = process.env.TPV_QA_CHROME ?? (process.platform === 'win32' ? 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe' : undefined);
if (!executablePath) throw new Error('Set TPV_QA_CHROME to a Chromium executable.');
const width = 780, height = 600;
const directory = await mkdtemp(join(tmpdir(), 'tpv-karafun-account-panel-'));
let browser;
try {
  const harness = `import React from 'react';
    import { createRoot } from 'react-dom/client';
    import { KaraFunPanel, useKaraFunAccount } from './src/renderer/KaraFunPanel';
    import { ProviderReauthenticationNotice } from './src/renderer/ProviderReauthenticationNotice';
    let status = { state: 'connected', revision: 1, persistence: 'os-protected' };
    const listeners = new Set();
    window.signIns = 0;
    window.emitAccount = value => {
      status = value;
      for (const listener of listeners) listener(value);
    };
    const bridge = {
      status: async () => status,
      subscribe: callback => { listeners.add(callback); return () => listeners.delete(callback); },
      preparations: async () => [],
      signIn: async () => {
        window.signIns++;
        window.emitAccount({ state: 'connecting', revision: status.revision + 1, persistence: 'memory-only', reauthenticationRequired: true });
        window.emitAccount({ state: 'connected', revision: status.revision + 1, persistence: 'os-protected' });
        return status;
      },
      retrySavedSignIn: async () => status,
      signInWithCredentials: async () => status,
      signOut: async () => status,
      retry: async () => {}
    };
    const partyTymeStatus = { state: 'disconnected', revision: 0, persistence: 'memory-only' };
    function App() {
      const account = useKaraFunAccount(bridge);
      return <div className="fixture">
        <main className="main-panel">
          <div className="sources-panel">
            <h2>Sources</h2>
            <KaraFunPanel bridge={bridge} status={account} versions={[]} />
          </div>
        </main>
        <div className="host-playback-rail">
          <ProviderReauthenticationNotice karaFun={bridge} karaFunStatus={account}
            partyTymeStatus={partyTymeStatus} enabled={{ karafun: true, partytyme: false }} />
        </div>
      </div>;
    }
    createRoot(document.getElementById('root')).render(<App />);`;
  const bundled = await build({ stdin: { contents: harness, resolveDir: repo, sourcefile: 'karafun-account-panel-harness.jsx', loader: 'jsx' },
    bundle: true, write: false, platform: 'browser', format: 'iife', loader: { '.scss': 'empty' }, define: { 'process.env.NODE_ENV': '"production"' } });
  await writeFile(join(directory, 'app.js'), bundled.outputFiles[0].contents);
  const styles = ['main.scss', 'tooltip.scss', 'host-panels.scss', 'host-notices.scss'].map(file => sass.compile(join(repo, 'src/styles', file)).css);
  styles.push('.fixture { display: flex; flex-direction: column; height: 100%; } .fixture > main { flex: 1; } .fixture > .host-playback-rail { padding: 0 20px 22px; }');
  await writeFile(join(directory, 'styles.css'), styles.join('\n'));
  await writeFile(join(directory, 'index.html'), '<!doctype html><html data-accent="purple"><head><meta charset="utf-8"><link rel="stylesheet" href="styles.css"></head><body><div id="root"></div><script src="app.js"></script></body></html>');
  await mkdir(screenshots, { recursive: true });
  browser = await chromium.launch({ executablePath, headless: true });
  const connected = revision => ({ state: 'connected', revision, persistence: 'os-protected' });
  const attention = revision => ({ ...connected(revision), reauthenticationRequired: true,
    message: 'KaraFun rejected playback authorization. Re-authenticate KaraFun in Sources and retry the recording.' });
  const reconnectAvailable = revision => ({ ...connected(revision), playbackReconnectAvailable: true,
    message: 'KaraFun accepted the sign-in but declined authorization for a recording. Check recording availability or re-authenticate if the problem continues.' });
  for (const theme of ['day', 'night']) {
    const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1, reducedMotion: 'reduce' });
    const errors = [], externalRequests = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route(/^https?:\/\//, route => { externalRequests.push(route.request().url()); return route.abort(); });
    await page.goto(pathToFileURL(join(directory, 'index.html')).href);
    await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme);
    const capture = async state => {
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      await page.screenshot({ path: join(screenshots, `karafun-${state}-${theme}.png`), animations: 'disabled' });
    };
    const panel = page.getByRole('region', { name: 'KaraFun account' });
    const notice = page.getByRole('region', { name: 'Source sign-in' });
    const signIn = panel.getByRole('button', { name: 'Sign In to KaraFun', exact: true });
    const reauthenticate = panel.getByRole('button', { name: 'Re-authenticate KaraFun', exact: true });
    const checkmark = panel.locator('.provider-catalog__check');
    await panel.getByText('Signed In', { exact: true }).waitFor();
    assert.equal(await panel.getAttribute('data-connected'), 'true');
    assert.equal(await signIn.isDisabled(), true);
    assert.equal(await signIn.evaluate(element => getComputedStyle(element).cursor), 'not-allowed');
    assert.equal(await checkmark.isVisible(), true);
    assert.notEqual(await panel.evaluate(element => getComputedStyle(element).boxShadow), 'none');
    assert.equal(await notice.count(), 0);
    await capture('signed-in');

    // Playback can be denied while the saved session is still accepted.
    // The next status retains its account revision.
    await page.evaluate(value => window.emitAccount(value), attention(1));
    await panel.getByText('Playback Sign-In Required', { exact: true }).waitFor();
    await notice.getByRole('alert').waitFor();
    assert.equal(await panel.getAttribute('data-connected'), null);
    assert.equal(await checkmark.count(), 0);
    await page.waitForFunction(() => getComputedStyle(document.querySelector('.provider-catalog')).boxShadow === 'none');
    assert.equal(await panel.evaluate(element => getComputedStyle(element).boxShadow), 'none');
    assert.equal(await reauthenticate.isEnabled(), true);
    assert.equal(await panel.getByRole('button', { name: 'Sign Out' }).isEnabled(), true);
    assert.equal(await notice.evaluate(element => {
      const style = getComputedStyle(element);
      const icon = getComputedStyle(element.querySelector(':scope > svg'));
      return element.classList.contains('host-notice--error') &&
        style.borderInlineStartWidth === '4px' && style.borderInlineStartColor === icon.color &&
        style.backgroundImage !== 'none' && getComputedStyle(element.querySelector('strong')).color === icon.color;
    }), true);
    await capture('playback-sign-in');

    await notice.getByRole('button', { name: 'Dismiss Source sign-in' }).click();
    await notice.waitFor({ state: 'detached' });
    await page.evaluate(value => window.emitAccount(value), attention(1));
    // Wait for this React update without using a wall-clock delay.
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    assert.equal(await notice.count(), 0);
    await reauthenticate.click();
    await panel.getByText('Signed In', { exact: true }).waitFor();
    assert.equal(await page.evaluate(() => window.signIns), 1);
    assert.equal(await notice.count(), 0);
    await page.evaluate(value => window.emitAccount(value), attention(3));
    await notice.getByRole('alert').waitFor();
    await notice.getByRole('button', { name: 'Re-authenticate KaraFun' }).click();
    await panel.getByText('Signed In', { exact: true }).waitFor();
    assert.equal(await page.evaluate(() => window.signIns), 2);
    await notice.waitFor({ state: 'detached' });
    // The account can also recover without a new revision if later playback
    // authorization succeeds. That closes the first incident.
    await page.evaluate(value => window.emitAccount(value), attention(5));
    await notice.getByRole('alert').waitFor();
    await notice.getByRole('button', { name: 'Dismiss Source sign-in' }).click();
    await notice.waitFor({ state: 'detached' });
    await page.evaluate(value => window.emitAccount(value), connected(5));
    await panel.getByText('Signed In', { exact: true }).waitFor();
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await page.evaluate(value => window.emitAccount(value), attention(5));
    await notice.getByRole('alert').waitFor();
    await page.evaluate(value => window.emitAccount(value), {
      state: 'expired', revision: 6, persistence: 'memory-only', reauthenticationRequired: true,
      message: 'Your KaraFun session needs attention. Sign in again in Sources.'
    });
    await panel.getByText('Sign-In Expired', { exact: true }).waitFor();
    await notice.getByRole('alert').waitFor();
    assert.equal(await signIn.isEnabled(), true);
    assert.equal(await panel.getAttribute('data-connected'), null);
    assert.equal(await checkmark.count(), 0);
    await page.waitForFunction(() => getComputedStyle(document.querySelector('.provider-catalog')).boxShadow === 'none');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
    await capture('expired');
    await signIn.click();
    await panel.getByText('Signed In', { exact: true }).waitFor();
    assert.equal(await page.evaluate(() => window.signIns), 3);
    await page.evaluate(value => window.emitAccount(value), reconnectAvailable(8));
    await panel.getByText(reconnectAvailable(8).message, { exact: false }).waitFor();
    assert.equal(await panel.getAttribute('data-connected'), 'true');
    assert.equal(await checkmark.isVisible(), true);
    assert.equal(await signIn.isDisabled(), true);
    assert.equal(await reauthenticate.isEnabled(), true);
    assert.equal(await notice.count(), 0);
    await capture('recording-denied');
    await reauthenticate.click();
    await reauthenticate.waitFor({ state: 'detached' });
    assert.equal(await page.evaluate(() => window.signIns), 4);
    assert.deepEqual(errors, []);
    assert.deepEqual(externalRequests, []);
    await page.close();
    console.log(`PASS: ${theme} ${width}x${height}: healthy sign-in, playback rejection, red alert, dismissal, changed-revision and same-revision recovery, expiry, optional direct reconnect; no external requests.`);
  }
} finally {
  if (browser) await browser.close().catch(() => {});
  await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 250 });
}
