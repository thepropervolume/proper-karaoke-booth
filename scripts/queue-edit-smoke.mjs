import { waitForHostCondition } from './wait-for-host-condition.mjs';
// Run after building: node scripts/queue-edit-smoke.mjs
// Initializes a disposable show, closes it, then seeds synthetic history before reopening.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtemp, mkdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const repo = await realpath(resolve('.'));
const requireFromRepo = createRequire(join(repo, 'package.json'));
const { _electron: electron } = requireFromRepo('playwright-core');
const executablePath = requireFromRepo('electron');
const tempRoot = await realpath(tmpdir());
const temp = await mkdtemp(join(tempRoot, 'tpv-queue-edit-qa-'));
const profile = join(temp, 'profile');
await mkdir(profile);
const canonicalProfile = await realpath(profile);
const bootstrap = join(temp, 'bootstrap.cjs');
await writeFile(bootstrap, `const { app, session } = require('electron');\nconst fs = require('node:fs');\napp.setPath('userData', process.env.TPV_QA_PROFILE);\nif (fs.realpathSync(app.getPath('userData')) !== fs.realpathSync(process.env.TPV_QA_PROFILE)) throw new Error('Unsafe profile');\nglobalThis.fetch = async () => { throw new Error('External networking is disabled for the queue rehearsal.'); };\napp.whenReady().then(() => session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (_details, done) => done({ cancel: true })));\nrequire(process.env.TPV_QA_ENTRY);\n`);
await writeFile(join(profile, 'settings.json'), JSON.stringify({ librarySourceFilters: ['local'], bumperOnLaunch: false, sharedCatalogEnabled: false,
  providerCatalogEnabled: false, youtubeSearchEnabled: false, singerScreenEnabled: false }));
const env = { ...process.env, TPV_QA_PROFILE: canonicalProfile, TPV_QA_ENTRY: await realpath(join(repo, 'dist/main/index.cjs')),
  XDG_CONFIG_HOME: join(temp, 'xdg-config'), XDG_DATA_HOME: join(temp, 'xdg-data'),
  APPDATA: join(temp, 'appdata'), LOCALAPPDATA: join(temp, 'localappdata') };
delete env.ELECTRON_RUN_AS_NODE;
const args = [bootstrap, `--user-data-dir=${canonicalProfile}`, '--mute-audio'];
if (process.env.TPV_TEST_NO_SANDBOX === '1') args.push('--no-sandbox');
let app;
async function hostWindow(application) {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    const page = application.windows().find(window => /\/renderer\/index\.html$/.test(window.url().replaceAll('\\', '/')));
    if (page) { await page.waitForFunction(() => !!window.tpv); return page; }
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  throw new Error('The host window did not load; a hidden singer renderer is not the host.');
}
try {
  app = await electron.launch({ executablePath, args, cwd: repo, env, timeout: 30000 });
  assert.equal(await realpath(await app.evaluate(({ app }) => app.getPath('userData'))), canonicalProfile);
  await hostWindow(app);
  await app.close(); app = undefined;
  const db = new DatabaseSync(join(profile, 'show.sqlite'));
  try {
    const state = JSON.parse(db.prepare('SELECT value FROM show_state WHERE id = 1').get().value);
    state.versions = [{ id: 'v1', title: 'First song', artist: 'One', rating: 'clean' }, { id: 'v2', title: 'Replacement song', artist: 'Two', rating: 'clean' },
      { id: 'missing-media', title: 'Missing song', artist: 'Three', rating: 'clean' }];
    const saveMedia = db.prepare('INSERT INTO media (id, path, fingerprint) VALUES (?, ?, ?)');
    for (const [id, color] of [['v1', 'blue'], ['v2', 'red']]) {
      const path = join(temp, `${id}.mp4`);
      const made = spawnSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', `color=c=${color}:s=320x180:r=25`, '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=44100',
        '-t', '60', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-movflags', '+faststart', path], { windowsHide: true });
      assert.equal(made.status, 0, made.stderr?.toString());
      saveMedia.run(id, path, createHash('sha256').update(await readFile(path)).digest('hex'));
    }
    saveMedia.run('missing-media', join(temp, 'never-created.mp4'), 'unused');
    state.singers = [{ id: 'a', name: 'Alex' }, { id: 'b', name: 'Ben' }, { id: 'c', name: 'Casey' }];
    state.requests = state.singers.map((singer, index) => ({ id: singer.id + '1', singerId: singer.id, versionId: 'v1', status: 'accepted', round: 1, order: index + 1 }));
    state.nextOrder = 4;
    db.prepare('UPDATE show_state SET value = ? WHERE id = 1').run(JSON.stringify(state));
  } finally { db.close(); }
  app = await electron.launch({ executablePath, args, cwd: repo, env, timeout: 30000 });
  assert.equal(await realpath(await app.evaluate(({ app }) => app.getPath('userData'))), canonicalProfile);
  let host = await hostWindow(app);
  let queue = host.locator('[data-queue-list]');
  await waitForHostCondition(host, async () => (await window.tpv.getState()).stagedRequestId === 'a1');
  assert.equal((await host.evaluate(() => window.tpv.getState())).playback, null, 'Preparing the queue at launch must never start a performance.');
  await host.waitForFunction(() => Array.from(document.querySelectorAll('[data-queue-list] strong')).map(e => e.textContent).join(',') === 'Alex,Ben,Casey');
  assert.equal(await queue.getByText('Next in queue', { exact: true }).count(), 1);
  assert.equal(await queue.getByText(/locked/i).count(), 0);
  await queue.getByText('Alex', { exact: true }).click();
  await host.getByRole('button', { name: 'Move Down', exact: true }).click();
  await waitForHostCondition(host, async () => (await window.tpv.getState()).stagedRequestId === 'b1');
  await host.waitForFunction(() => Array.from(document.querySelectorAll('[data-queue-list] strong')).map(e => e.textContent).join(',') === 'Ben,Alex,Casey');
  await queue.getByText('Alex', { exact: true }).click();
  await host.getByRole('button', { name: 'Move Up', exact: true }).click();
  await waitForHostCondition(host, async () => (await window.tpv.getState()).stagedRequestId === 'a1');
  assert.equal((await host.evaluate(() => window.tpv.getState())).playback, null, 'Changing the next song must never start playback.');
  await queue.getByText('Casey', { exact: true }).click();
  assert.match(await host.locator('.rotation__next-card').textContent(), /Alex/);
  assert.doesNotMatch(await host.locator('.rotation__next-card').textContent(), /Casey/);
  await host.getByRole('button', { name: 'Move Up', exact: true }).click();
  await waitForHostCondition(host, async () => (await window.tpv.getState()).manualQueueOrder?.[1] === 'c1');
  await host.waitForFunction(() => Array.from(document.querySelectorAll('[data-queue-list] strong')).map(e => e.textContent).join(',') === 'Alex,Casey,Ben');
  assert.deepEqual(await queue.locator('strong').allTextContents(), ['Alex', 'Casey', 'Ben']);
  await queue.getByText('Casey', { exact: true }).click({ button: 'right' });
  await host.getByRole('menuitem', { name: 'Edit track or singer…' }).click();
  const edit = host.getByRole('dialog', { name: 'Edit Queued Request' });
  await edit.waitFor();
  await edit.getByLabel('Singer', { exact: true }).selectOption('b');
  await edit.getByLabel('Chosen track').selectOption('v2');
  await edit.getByRole('button', { name: 'Save request' }).click();
  await waitForHostCondition(host, async () => (await window.tpv.getState()).requests.find(r => r.id === 'c1').versionId === 'v2');
  let state = await host.evaluate(() => window.tpv.getState());
  assert.equal(state.requests.find(r => r.id === 'c1').singerId, 'b');
  assert.equal(state.requests.find(r => r.id === 'c1').round, 2);
  await queue.getByText('Alex', { exact: true }).click({ button: 'right' });
  assert.equal(await host.getByRole('menuitem', { name: 'Edit track or singer…' }).isEnabled(), true, 'A prepared request remains editable before playback.');
  await host.getByRole('menuitem', { name: 'Edit track or singer…' }).click();
  await edit.waitFor();
  await edit.getByLabel('Singer', { exact: true }).selectOption('c');
  await edit.getByLabel('Chosen track').selectOption('v2');
  await edit.getByRole('button', { name: 'Save request' }).click();
  await waitForHostCondition(host, async () => {
    const current = await window.tpv.getState(), request = current.requests.find(item => item.id === 'a1');
    return current.stagedRequestId === 'a1' && request?.status === 'staged' && request.singerId === 'c' && request.versionId === 'v2';
  });
  assert.equal((await host.evaluate(() => window.tpv.getState())).playback, null);
  await app.close(); app = undefined;
  app = await electron.launch({ executablePath, args, cwd: repo, env, timeout: 30000 });
  assert.equal(await realpath(await app.evaluate(({ app }) => app.getPath('userData'))), canonicalProfile);
  host = await hostWindow(app); queue = host.locator('[data-queue-list]');
  await queue.getByText('Replacement song', { exact: true }).first().waitFor();
  state = await host.evaluate(() => window.tpv.getState());
  assert.equal(state.stagedRequestId, 'a1');
  assert.deepEqual(state.manualQueueOrder, ['a1', 'c1', 'b1']);
  assert.equal(state.requests.find(r => r.id === 'c1').versionId, 'v2');
  assert.equal(state.requests.find(r => r.id === 'a1').singerId, 'c');
  assert.equal(state.requests.find(r => r.id === 'a1').versionId, 'v2');
  assert.equal(state.requests.find(r => r.id === 'a1').status, 'staged');
  assert.equal(state.playback, null, 'Restart preserves preparation without automatic karaoke playback.');
  await waitForHostCondition(host, async () => (await window.tpv.getMissingLocalMedia())?.includes('missing-media') === true);
  await host.getByRole('listbox', { name: 'Songs' }).getByText('Missing song', { exact: true }).click({ button: 'right' });
  assert.equal(await host.getByRole('menuitem', { name: 'Add to Queue' }).isDisabled(), true);
  assert.equal(await host.getByRole('menuitem', { name: 'Play Song Now' }).isDisabled(), true);
  const missing = await host.evaluate(() => window.tpv.command({ type: 'request', requestId: 'missing-request', singerId: null, versionId: 'missing-media' }));
  assert.equal(missing.ok, false); assert.match(missing.error, /saved song file is unavailable|Relink File/);
  await host.keyboard.press('Escape');

  const display = app.windows().find(window => window.url().replaceAll('\\', '/').includes('/display/index.html'));
  assert.ok(display);
  const displayErrors = [];
  display.on('console', message => { if (message.type() === 'error') displayErrors.push(message.text()); });
  await display.evaluate(() => {
    const NativeWorklet = window.AudioWorkletNode;
    window.AudioWorkletNode = class extends NativeWorklet {
      constructor(context, ...args) {
        super(context, ...args);
        const analyser = context.createAnalyser();
        analyser.fftSize = 8192;
        this.connect(analyser);
        window.qaPitchAnalyser = analyser;
      }
    };
  });
  assert.equal((await host.evaluate(() => window.tpv.playPause())).ok, true);
  await waitForHostCondition(host, async () => (await window.tpv.getTimeline()).seekable);
  const adjustment = async () => host.evaluate(() => window.tpv.trackAdjustments.get());
  await waitForHostCondition(host, async () => (await window.tpv.trackAdjustments.get()).key.state === 'ready');
  const setAdjustment = async (kind, value) => {
    const { generation } = await adjustment();
    await host.evaluate(input => window.tpv.trackAdjustments.apply(input), { generation, kind, value });
    await waitForHostCondition(host, async ({ kind, value }) => {
      const state = (await window.tpv.trackAdjustments.get())[kind];
      return state.state === 'ready' && state.value === value;
    }, { kind, value }, { timeout: 9000 }).catch(error => {
      throw new Error(`${error.message}; display console: ${displayErrors.join(' | ')}`);
    });
  };
  await setAdjustment('tempo', 101);
  assert.equal(await display.locator('#video').evaluate(video => video.playbackRate), 1.01);
  const expectPitch = (expected) => display.waitForFunction(expected => {
    const analyser = window.qaPitchAnalyser;
    if (!analyser) return false;
    const db = new Float32Array(analyser.frequencyBinCount);
    analyser.getFloatFrequencyData(db);
    let loudest = 1;
    for (let i = 2; i < db.length; i++) if (db[i] > db[loudest]) loudest = i;
    return db[loudest] > -60 && Math.abs(loudest * analyser.context.sampleRate / analyser.fftSize - expected) < 26;
  }, expected, { timeout: 8000 });
  await setAdjustment('key', 6);
  await expectPitch(622);
  await setAdjustment('key', -6);
  await expectPitch(311);
  await setAdjustment('key', 0);
  await expectPitch(440);
  assert.equal(await display.locator('#video').evaluate(video => video.playbackRate), 1.01);
  await setAdjustment('key', 2);
  const { generation } = await adjustment();
  await host.evaluate(generation => window.tpv.trackAdjustments.save({ generation, kind: 'key', scope: 'track' }), generation);
  assert.equal((await host.evaluate(() => window.tpv.playPause())).ok, true);
  assert.equal((await host.evaluate(() => window.tpv.playPause())).ok, true);
  assert.equal((await adjustment()).key.value, 2);
  await host.getByRole('listbox', { name: 'Songs' }).getByText('First song', { exact: true }).click({ button: 'right' });
  assert.equal(await host.getByRole('menuitem', { name: /blacklist/i }).count(), 0);
  await host.getByRole('menuitem', { name: 'Play Song Now' }).click();
  await waitForHostCondition(host, async () => (await window.tpv.getState()).playback?.requestId !== 'a1');
  state = await host.evaluate(() => window.tpv.getState());
  assert.equal(state.requests.find(request => request.id === state.playback.requestId).versionId, 'v1');
  assert.equal(state.requests.find(request => request.id === 'a1').status, 'staged');
  assert.deepEqual(state.manualQueueOrder, ['a1', 'c1', 'b1']);
  await waitForHostCondition(host, async () => {
    const { key, tempo } = await window.tpv.trackAdjustments.get();
    return key.state === 'ready' && key.value === 0 && tempo.state === 'ready' && tempo.value === 100;
  });
  await queue.getByText('Casey', { exact: true }).click();
  const remove = host.getByRole('button', { name: 'Remove from Queue', exact: true });
  host.once('dialog', async dialog => {
    assert.match(dialog.message(), /Replacement song/);
    await dialog.dismiss();
  });
  await remove.click();
  assert.equal((await host.evaluate(() => window.tpv.getState())).requests.find(r => r.id === 'a1').status, 'staged');
  host.once('dialog', dialog => dialog.accept());
  await remove.click();
  await waitForHostCondition(host, async () => (await window.tpv.getState()).requests.find(r => r.id === 'a1').status === 'removed');
  console.log('Queue reorder, confirmed removal, file recovery, 1% tempo, measured video pitch shifts, and next-song reset passed with isolated media.');
} finally {
  if (app) await app.close();
  if (temp.startsWith(tempRoot + sep) && (await realpath(temp)) === temp) await rm(temp, { recursive: true, force: true });
}
