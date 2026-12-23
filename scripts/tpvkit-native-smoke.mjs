// Synthetic TPV Kit file/folder import, native audio, lyrics and restart rehearsal.
// npm run build && node scripts/tpvkit-native-smoke.mjs
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, realpath, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { zip } from '../tests/fixtures/tpvkit.ts';
import { waitForHostWindow } from './wait-for-host-window.mjs';
import { waitForHostCondition } from './wait-for-host-condition.mjs';

const repo = await realpath(resolve(process.argv[2] ?? '.'));
const entry = await realpath(join(repo, 'dist/main/index.cjs'));
const require = createRequire(join(repo, 'package.json'));
const { _electron: electron } = require('playwright-core');
const root = await realpath(tmpdir()), directory = await mkdtemp(join(root, 'tpv-kit-native-qa-'));
const profile = join(directory, 'profile'), library = join(directory, 'folder'), output = join(repo, 'release/tpvkit-smoke');
await mkdir(profile, { mode: 0o700 }); await mkdir(join(library, 'nested'), { recursive: true }); await mkdir(output, { recursive: true });
const canonicalProfile = await realpath(profile), bootstrap = join(directory, 'bootstrap.cjs');
const original = join(directory, 'PVOL-002 - Filename Artist - Filename Song.TPVKIT');
const copy = join(library, 'nested', 'duplicate.tpvkit'), second = join(library, 'nested', 'Second.tpvkit');
const video = join(directory, 'Fixture Artist - Prior Video.mp4');
const duration = 32, expectedGains = [0.75, 0.35, 0.4, 0.2, 0.55];
function ffmpeg(args) {
  const result = spawnSync('ffmpeg', ['-hide_banner', '-nostdin', '-v', 'error', '-y', ...args], { windowsHide: true, timeout: 60000 });
  assert.equal(result.status, 0, `Synthetic FFmpeg fixture failed: ${String(result.stderr).slice(0, 160)}`);
}
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
async function makeFixture(title) {
  const manifest = { schema: 'com.thepropervolume.karaoke-studio', version: 1, title, artist: 'QA Studio Artist', durationSeconds: duration,
    stems: [
      { id: 'instrumental', name: 'Instrumental', role: 'instrumental', voice: '', path: 'stems/01-instrumental.wav', durationSeconds: duration, volume: expectedGains[0] },
      { id: 'backing-one', name: 'Upper harmony backing vocal ensemble', role: 'backing', voice: 'Singer One', path: 'stems/02-backing-one.wav', durationSeconds: duration, volume: expectedGains[1] },
      { id: 'backing-two', name: 'Lower harmony backing vocal ensemble', role: 'backing', voice: 'Singer Two', path: 'stems/03-backing-two.wav', durationSeconds: duration, volume: expectedGains[2] },
      { id: 'lead', name: 'Guide vocals', role: 'lead', voice: 'Guide', path: 'stems/04-guide.wav', durationSeconds: duration, volume: expectedGains[3] },
      { id: 'other', name: 'Additional rhythmic percussion and arrangement accents', role: 'other', voice: '', path: 'stems/05-percussion.wav', durationSeconds: duration, volume: expectedGains[4] },
    ], lyrics: [
      { id: 'one', text: 'Sing the signal clear', singer: 1, startSeconds: 0.2, endSeconds: 15, words: [
        { text: 'Sing ', startSeconds: 0.2, endSeconds: 3 }, { text: 'the ', startSeconds: 3, endSeconds: 5 },
        { text: 'signal ', startSeconds: 5, endSeconds: 10 }, { text: 'clear', startSeconds: 10, endSeconds: 15 }] },
      { id: 'two', text: 'Keep the music going', singer: 2, startSeconds: 15, endSeconds: 31, words: [
        { text: 'Keep ', startSeconds: 15, endSeconds: 20 }, { text: 'the ', startSeconds: 20, endSeconds: 23 },
        { text: 'music ', startSeconds: 23, endSeconds: 27 }, { text: 'going', startSeconds: 27, endSeconds: 31 }] },
    ], backgroundPath: 'background/backdrop.png', backgroundLoop: true,
    singers: [{ name: 'Singer One', color: '#ff78cf' }, { name: 'Singer Two', color: '#55e0ff' }] };
  return zip([{ name: 'manifest.json', data: Buffer.from(JSON.stringify(manifest)), compression: 8 },
    { name: 'stems/01-instrumental.wav', data: await readFile(join(directory, 'instrumental.wav')) },
    { name: 'stems/02-backing-one.wav', data: await readFile(join(directory, 'guide.wav')) },
    { name: 'stems/03-backing-two.wav', data: await readFile(join(directory, 'guide.wav')) },
    { name: 'stems/04-guide.wav', data: await readFile(join(directory, 'guide.wav')) },
    { name: 'stems/05-percussion.wav', data: await readFile(join(directory, 'instrumental.wav')) },
    { name: 'background/backdrop.png', data: await readFile(join(directory, 'backdrop.png')) }]);
}

let app;
try {
  ffmpeg(['-f', 'lavfi', '-i', `sine=frequency=220:duration=${duration}`, '-ar', '24000', '-ac', '1', '-c:a', 'pcm_s16le', join(directory, 'instrumental.wav')]);
  ffmpeg(['-f', 'lavfi', '-i', `sine=frequency=440:duration=${duration}`, '-ar', '24000', '-ac', '1', '-c:a', 'pcm_s16le', join(directory, 'guide.wav')]);
  ffmpeg(['-f', 'lavfi', '-i', 'color=c=0x17243d:s=1280x720', '-frames:v', '1', '-threads', '1', join(directory, 'backdrop.png')]);
  ffmpeg(['-f', 'lavfi', '-i', 'color=c=black:s=320x180:r=15:d=5', '-f', 'lavfi', '-i', 'sine=frequency=100:duration=5', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', video]);
  const bytes = await makeFixture('Signal Check'), fingerprint = sha(bytes);
  await writeFile(original, bytes); await copyFile(original, copy); await writeFile(second, await makeFixture('Folder Encore'));
  await writeFile(join(profile, 'settings.json'), JSON.stringify({ boothName: 'TPV Kit QA', hostHandle: 'tpv-kit-qa', hostSetupPending: false,
    autoAdvance: false, autoStartQueued: false, autoBumper: false, bumperOnLaunch: false, desktopUpdateMode: 'off', masterVolume: 0,
    sharedCatalogEnabled: false, providerCatalogEnabled: false, youtubeSearchEnabled: false }));
  await writeFile(bootstrap, `const {app,dialog}=require('electron');const fs=require('node:fs');
app.setPath('userData',process.env.TPV_KIT_QA_PROFILE);app.setAppPath(process.env.TPV_KIT_QA_REPO);
if(fs.realpathSync(app.getPath('userData'))!==fs.realpathSync(process.env.TPV_KIT_QA_PROFILE))throw Error('Unsafe test profile');
const qaVersion=JSON.parse(fs.readFileSync(require('node:path').join(process.env.TPV_KIT_QA_REPO,'package.json'),'utf8')).version;app.getVersion=()=>qaVersion;
globalThis.qaSelection=[];dialog.showOpenDialog=async()=>({canceled:false,filePaths:globalThis.qaSelection});
dialog.showMessageBox=async()=>({response:0,checkboxChecked:false});
globalThis.fetch=async()=>new Response('Synthetic offline rehearsal',{status:503});
require(process.env.TPV_KIT_QA_ENTRY);`);
  const env = { ...process.env, TPV_KIT_QA_PROFILE: canonicalProfile, TPV_KIT_QA_REPO: repo, TPV_KIT_QA_ENTRY: entry,
    APPDATA: join(directory, 'appdata'), LOCALAPPDATA: join(directory, 'localappdata'), XDG_CONFIG_HOME: join(directory, 'config') };
  delete env.ELECTRON_RUN_AS_NODE;
  const launch = () => electron.launch({ executablePath: require('electron'), args: [bootstrap, `--user-data-dir=${canonicalProfile}`, '--mute-audio'], cwd: repo, env, timeout: 30000 });
  const importFiles = async (host, kind, files) => {
    await app.evaluate((_electron, paths) => { globalThis.qaSelection = paths; }, files);
    const started = await host.evaluate(kind => window.tpv.importFiles(kind), kind); assert.ok(started);
    await waitForHostCondition(host, async jobId => { const state = await window.tpv.imports.status(); return state?.jobId === jobId && state.phase === 'completed'; }, started.jobId);
    return host.evaluate(() => window.tpv.imports.status());
  };
  app = await launch();
  let host = await waitForHostWindow(app); await waitForHostCondition(host, () => !!window.tpv?.imports);
  assert.equal(await realpath(await app.evaluate(({ app }) => app.getPath('userData'))), canonicalProfile);
  assert.equal((await importFiles(host, 'files', [video])).imported, 1);
  const old = await host.evaluate(() => window.tpv.getState()); assert.equal(old.versions[0].localFormat, undefined);
  await app.close(); app = undefined;
  app = await launch(); host = await waitForHostWindow(app); await waitForHostCondition(host, () => !!window.tpv?.imports);
  const reopened = await host.evaluate(() => window.tpv.getState()); assert.equal(reopened.versions[0].id, old.versions[0].id);
  assert.equal((await importFiles(host, 'files', [original])).imported, 1);
  const folder = await importFiles(host, 'folder', [library]); assert.equal(folder.imported, 1); assert.equal(folder.duplicates, 1);
  const state = await host.evaluate(() => window.tpv.getState()), kit = state.versions.find(version => version.title === 'Signal Check');
  assert.ok(kit); assert.equal(kit.artist, 'QA Studio Artist'); assert.equal(kit.localFormat, 'tpvkit'); assert.equal(kit.localDurationSeconds, duration);
  assert.equal(state.versions.filter(version => version.localFormat === 'tpvkit').length, 2);
  assert.equal(state.versions.find(version => version.id === old.versions[0].id).localFormat, undefined);
  await host.getByRole('searchbox', { name: 'Search library', exact: true }).fill('Signal Check');
  const importedRow = host.locator('.song-option').filter({ hasText: 'Signal Check' });
  await importedRow.waitFor();
  assert.equal(await importedRow.locator('[data-field="duration"]').innerText(), '0:32');
  assert.equal(await importedRow.locator('[data-field="source"]').innerText(), 'Filesystem');
  assert.ok((await importedRow.innerText()).includes('QA Studio Artist'));
  await importedRow.click();
  await host.mouse.move(10, 10);
  await host.screenshot({ path: join(output, 'tpvkit-library.png') });
  const queued = await host.evaluate(async id => {
    const singerId = 'synthetic-singer'; const added = await window.tpv.command({ type: 'addSinger', singer: { id: singerId, name: 'QA Singer' } });
    return added.ok && (await window.tpv.command({ type: 'request', requestId: 'synthetic-request', singerId, versionId: id })).ok;
  }, kit.id); assert.ok(queued);
  await host.evaluate(() => window.tpv.openDisplay());
  await waitForHostCondition(host, async () => (await window.tpv.getState()).requests.some(request => request.status === 'staged'));
  // A large archive may still be preparing when the turn is staged.
  await waitForHostCondition(host, async () => { const result = await window.tpv.playPause(); return result.ok; }, undefined, { timeout: 90000, polling: 1000 });
  await waitForHostCondition(host, async () => { const timeline = await window.tpv.getTimeline(); return timeline.seekable && timeline.position > .2; }, undefined, { timeout: 90000 });
  const timeline = await host.evaluate(() => window.tpv.getTimeline());
  assert.ok(Math.abs(timeline.duration - duration) < 0.5, 'Native timeline follows the kit duration.');
  assert.ok(timeline.generation, 'The native timeline is bound to a playback generation.');
  const singer = app.windows().find(page => /\/display\/index\.html/.test(page.url())); assert.ok(singer);
  assert.equal(await singer.locator('#karafun-lyrics').isVisible(), true);
  await waitForHostCondition(singer, () => {
    const canvas = document.querySelector('#karafun-lyrics');
    const context = canvas.getContext('2d');
    return context.getImageData(0, 0, canvas.width, canvas.height).data.some((value, index) => index % 4 === 3 && value > 0);
  });
  const initial = await host.evaluate(() => window.tpv.karaFunMix.status());
  assert.deepEqual(initial.stems.map(stem => stem.volume), expectedGains);
  await host.getByRole('button', { name: 'Vocal Mix', exact: true }).click();
  const mixer = host.getByRole('dialog', { name: 'Vocal Mix', exact: true });
  assert.equal(await mixer.getByRole('slider').count(), expectedGains.length);
  await mixer.getByRole('slider').first().focus();
  await host.mouse.move(10, 10);
  await host.getByRole('tooltip').waitFor({ state: 'hidden' });
  await host.screenshot({ path: join(output, 'tpvkit-vocal-mix.png') });
  await singer.screenshot({ path: join(output, 'tpvkit-singer-lyrics.png') });
  await mixer.getByRole('slider').last().press('End');
  await waitForHostCondition(host, async () => (await window.tpv.karaFunMix.status()).stems.at(-1).volume === 1);
  await mixer.getByRole('button', { name: 'Reset This Song' }).click();
  await waitForHostCondition(host, async gains => (await window.tpv.karaFunMix.status()).stems.every((stem, index) => stem.volume === gains[index]), expectedGains);
  await mixer.getByRole('button', { name: 'Close Vocal Mix' }).click();
  assert.equal((await host.evaluate(generation => window.tpv.seek({ generation, position: 18 }), timeline.generation)).ok, true);
  await waitForHostCondition(host, async () => {
    const sample = await window.tpv.getTimeline();
    return !sample.seeking && sample.position >= 18 && sample.position < 25;
  });
  await waitForHostCondition(singer, () => {
    const canvas = document.querySelector('#karafun-lyrics');
    const pixels = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
    for (let index = 0; index < pixels.length; index += 4) {
      if (pixels[index + 3] > 200 && pixels[index] < 150 && pixels[index + 1] > 180 && pixels[index + 2] > 220) return true;
    }
    return false;
  });
  await singer.screenshot({ path: join(output, 'tpvkit-singer-duet.png') });
  const playing = await host.evaluate(() => window.tpv.getState()); assert.equal(playing.playback?.requestId, 'synthetic-request');
  assert.equal((await host.evaluate(() => window.tpv.command({ type: 'pause' }))).ok, true);

  // Verify the real native compact viewport with five stems and long labels.
  // Pause on the second cue so the show state remains stable during layout checks.
  const originalSize = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(window => window.webContents.getURL().includes('/renderer/')).getContentSize());
  await host.evaluate(() => window.tpv.saveSettings({ hostZoom: 140, appearance: 'day' }));
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(window => window.webContents.getURL().includes('/renderer/')).setContentSize(780, 600));
  await waitForHostCondition(host, () => document.documentElement.dataset.theme === 'day' && Math.abs(innerWidth - 780 / 1.4) < 3 && Math.abs(innerHeight - 600 / 1.4) < 3);
  const captureCompact = async name => {
    const receipt = await app.evaluate(async ({ BrowserWindow }) => {
      const window = BrowserWindow.getAllWindows().find(window => window.webContents.getURL().includes('/renderer/'));
      return { contentSize: window.getContentSize(), zoom: window.webContents.getZoomFactor(), png: (await window.capturePage()).toPNG().toString('base64') };
    });
    assert.deepEqual(receipt.contentSize, [780, 600]); assert.ok(Math.abs(receipt.zoom - 1.4) < 0.01);
    await writeFile(join(output, name), Buffer.from(receipt.png, 'base64'));
  };
  await host.getByRole('button', { name: 'Vocal Mix', exact: true }).click();
  const compact = host.getByRole('dialog', { name: 'Vocal Mix', exact: true });
  const sliders = compact.getByRole('slider'), lastSlider = sliders.last();
  const reset = compact.getByRole('button', { name: 'Reset This Song' });
  await sliders.first().focus();
  await host.mouse.move(10, 10);
  await host.getByRole('tooltip').waitFor({ state: 'hidden' });
  const geometry = await compact.evaluate(node => {
    const box = node.getBoundingClientRect();
    const labels = [...node.querySelectorAll('.karafun-mix-channel > span')].map(span => {
      const range = document.createRange();
      range.selectNodeContents(span);
      return { lines: range.getClientRects().length, fits: span.scrollWidth <= span.clientWidth + 1 };
    });
    return { bounded: box.left >= -1 && box.right <= innerWidth + 1 && box.top >= -1 && box.bottom <= innerHeight + 1,
      noHorizontalOverflow: node.scrollWidth <= node.clientWidth + 1, labels,
      scrollable: node.scrollHeight > node.clientHeight, sliderCount: node.querySelectorAll('input[type="range"]').length };
  });
  assert.equal(geometry.sliderCount, expectedGains.length);
  assert.ok(geometry.bounded && geometry.noHorizontalOverflow && geometry.labels.every(label => label.fits), JSON.stringify(geometry));
  assert.ok(geometry.labels.some(label => label.lines > 1), 'Long stem names must wrap rather than clip.');
  await captureCompact('tpvkit-vocal-mix-compact-top.png');
  const reachable = async locator => {
    await locator.scrollIntoViewIfNeeded();
    return locator.evaluate(node => {
      const box = node.getBoundingClientRect();
      return box.left >= -1 && box.right <= innerWidth + 1 && box.top >= -1 && box.bottom <= innerHeight + 1 &&
        node.contains(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2));
    });
  };
  assert.ok(await reachable(lastSlider), 'Last stem slider remains reachable at 140% zoom.');
  await lastSlider.press('End');
  await waitForHostCondition(host, async () => (await window.tpv.karaFunMix.status()).stems.at(-1).volume === 1);
  assert.ok(await reachable(reset), 'Reset remains reachable below the long stem list.');
  assert.equal(await lastSlider.getAttribute('aria-valuetext'), '100%');
  await host.mouse.move(10, 10);
  await captureCompact('tpvkit-vocal-mix-compact-bottom.png');
  await reset.click();
  await waitForHostCondition(host, async gains => (await window.tpv.karaFunMix.status()).stems.every((stem, index) => stem.volume === gains[index]), expectedGains);
  await waitForHostCondition(host, () => [...document.querySelectorAll('.karafun-mix-popover:popover-open input[type="range"]')].at(-1)?.getAttribute('aria-valuetext') === '55%');
  const close = compact.getByRole('button', { name: 'Close Vocal Mix' });
  assert.ok(await reachable(close), 'Close remains reachable after scrolling the stem list.');
  await close.click();
  await compact.waitFor({ state: 'hidden' });
  await app.evaluate(({ BrowserWindow }, [width, height]) => BrowserWindow.getAllWindows().find(window => window.webContents.getURL().includes('/renderer/')).setContentSize(width, height), originalSize);
  await host.evaluate(() => window.tpv.saveSettings({ hostZoom: 100, appearance: 'night' }));
  console.log('Compact mixer geometry: ' + JSON.stringify(geometry));
  await app.close(); app = undefined;
  const db = new DatabaseSync(join(profile, 'show.sqlite'), { readOnly: true });
  try {
    const stored = db.prepare('SELECT path, fingerprint FROM media WHERE id = ?').get(kit.id);
    assert.equal(stored.path, original); assert.equal(stored.fingerprint, fingerprint);
  } finally { db.close(); }
  app = await launch(); host = await waitForHostWindow(app); await waitForHostCondition(host, () => !!window.tpv?.imports);
  const restored = await host.evaluate(() => window.tpv.getState());
  assert.equal(restored.versions.length, 3); assert.equal(restored.playback?.status, 'paused');
  assert.equal(restored.versions.find(version => version.id === kit.id).localDurationSeconds, duration);
  assert.equal(sha(await readFile(original)), fingerprint);
  console.log('PASS: legacy profile, actual file and recursive kit import, visible duration, duplicate detection, original identity, native stems/mixer/lyrics, 780×600/140% mixer, seek and restart. Synthetic muted fixture; no real library read.');
  console.log('Screenshot directory: ' + output);
} finally {
  if (app) await app.close().catch(() => {});
  const actual = await realpath(directory);
  if (dirname(actual) !== root || !basename(actual).startsWith('tpv-kit-native-qa-')) throw new Error('Unsafe smoke cleanup path.');
  await rm(actual, { recursive: true, force: true, maxRetries: 10, retryDelay: 250 });
}
