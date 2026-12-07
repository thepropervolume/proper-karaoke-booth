// Run after npm run build. Uses the native host, an isolated show profile,
// and a synthetic HTTPS response. No provider login, downloads or playback.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { waitForHostCondition } from './wait-for-host-condition.mjs';
import { waitForHostWindow } from './wait-for-host-window.mjs';

const repo = await realpath(resolve(dirname(fileURLToPath(import.meta.url)), '..'));
const require = createRequire(join(repo, 'package.json'));
const { _electron: electron } = require('playwright-core');
const metadata = JSON.parse(await readFile(join(repo, 'package.json'), 'utf8'));
const executablePath = process.env.TPV_TEST_ELECTRON_EXE ?? require('electron');
const artifactSetting = process.env.TPV_TEST_ARTIFACT_DIR;
const output = artifactSetting ? await realpath(artifactSetting) : undefined;
const temporaryRoot = await realpath(tmpdir());
const temp = await mkdtemp(join(temporaryRoot, 'tpv-discover-window-'));
const profile = join(temp, 'profile');
const exactVideo = 'discovery02';
const track = (youtubeId, title, brandCode = 'DEMO') => ({ youtubeId, title, artist: 'Synthetic Artist', brandCode });
const songs = [
  {
    id: 'variant-song', title: 'A Clean Take', artist: 'Synthetic Artist', genres: ['Rock', 'Pop'], styles: ['Indie'], moods: ['Upbeat'],
    releaseYear: 2002, originalBpm: 124, originalKeys: ['G major'], popularity: { listeners: 900, listens: 2400, observedAt: '2026-12-06T12:00:00.000Z' },
    recordings: [track('discovery01', 'A Clean Take'), { ...track(exactVideo, 'A Clean Take (Duet)', 'DUET'), catalogNumber: 'DUET-64', durationSeconds: 239, arrangementBpm: 120, arrangementKeys: ['F major'] }],
  },
  {
    id: 'rock-song', title: 'B Sunday Lights', artist: 'Synthetic Artist', genres: ['Rock'], styles: ['Indie'], moods: ['Upbeat'],
    popularity: { listeners: 300, listens: 900, observedAt: '2026-12-06T12:00:00.000Z' }, recordings: [track('discovery03', 'B Sunday Lights')],
  },
  {
    id: 'pop-song', title: 'C Painted Sky', artist: 'Synthetic Artist', genres: ['Pop'], styles: ['Indie'], moods: ['Upbeat'],
    popularity: { listeners: 200, listens: 500, observedAt: '2026-12-06T12:00:00.000Z' }, recordings: [track('discovery04', 'C Painted Sky')],
  },
  ...Array.from({ length: 18 }, (_, index) => {
    const title = 'Rehearsal ' + String(index).padStart(2, '0');
    return { id: 'rehearsal-' + index, title, artist: 'Synthetic Artist', genres: ['Rock'], styles: ['Indie'], moods: ['Quiet'],
      recordings: [track('fixture' + String(index).padStart(4, '0'), title)] };
  }),
  { id: 'unclassified', title: 'One Untagged Song', artist: 'Synthetic Artist', genres: [], styles: [], moods: [],
    recordings: [track('discovery05', 'One Untagged Song')] },
];

let app;
try {
  await mkdir(profile, { mode: 0o700 });
  await writeFile(join(temp, 'package.json'), JSON.stringify({ name: metadata.name, version: metadata.version, main: 'bootstrap.cjs' }));
  await writeFile(join(profile, 'settings.json'), JSON.stringify({
    appearance: 'day', masterVolume: 0, autoApprove: false, autoAdvance: false, autoStartQueued: false, bumperOnLaunch: false,
    sharedCatalogEnabled: false, providerCatalogEnabled: false, youtubeSearchEnabled: false,
    ratingProfileConfigFile: join(temp, 'unused-ratings.json'),
  }));
  await writeFile(join(temp, 'bootstrap.cjs'), [
    "const {app,session}=require('electron');",
    'app.setPath("userData",process.env.TPV_QA_PROFILE);app.setAppPath(process.env.TPV_QA_REPO);',
    'globalThis.fetch=async input=>{',
    '  if(String(input)!=="https://apps.thepropervolume.com/v1/catalog/discover-v1.json")throw new Error("Network disabled for Discover rehearsal");',
    '  return new Response('+JSON.stringify(JSON.stringify({ version: 1, catalogRevision: '16', songs }))+',{headers:{"content-type":"application/json"}});',
    '};',
    'app.whenReady().then(()=>session.defaultSession.webRequest.onBeforeRequest({urls:["http://*/*","https://*/*"]},(_details,done)=>done({cancel:true})));',
    'require(process.env.TPV_QA_ENTRY);',
  ].join('\n'));
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('TPV_') && key !== 'ELECTRON_RUN_AS_NODE'));
  Object.assign(env, { TPV_QA_PROFILE: await realpath(profile), TPV_QA_REPO: repo, TPV_QA_ENTRY: join(repo, 'dist/main/index.cjs'),
    APPDATA: join(temp, 'appdata'), LOCALAPPDATA: join(temp, 'localappdata'), XDG_CONFIG_HOME: join(temp, 'config'), XDG_DATA_HOME: join(temp, 'data') });
  const args = [temp, '--user-data-dir=' + profile, '--mute-audio', '--disable-background-networking'];
  if (process.env.TPV_TEST_NO_SANDBOX === '1') args.push('--no-sandbox');
  app = await electron.launch({ executablePath, args, cwd: repo, env, timeout: 30000 });
  assert.equal(await realpath(await app.evaluate(({ app }) => app.getPath('userData'))), await realpath(profile));
  const host = await waitForHostWindow(app);
  const window = await app.browserWindow(host);
  await window.evaluate(handle => { handle.unmaximize(); handle.setContentSize(780, 600); });
  await waitForHostCondition(host, () => innerWidth === 780 && innerHeight === 600);
  await host.getByRole('button', { name: 'Collections', exact: true }).click();
  await host.getByRole('button', { name: 'Discover', exact: true }).click();
  const discover = host.getByRole('region', { name: 'Discover', exact: true });
  const summary = name => discover.locator('summary').filter({ hasText: new RegExp('^' + name + '$') });
  const sort = discover.getByRole('combobox', { name: 'Sort' });
  const rows = discover.locator('article');
  await discover.getByText('A Clean Take', { exact: true }).waitFor();
  await discover.getByRole('button', { name: /^Pop, / }).click();
  assert.equal(await rows.count(), 2);
  await summary('Genres').click();
  await discover.getByRole('button', { name: /^Rock, / }).click();
  assert.equal(await rows.count(), 21);
  await summary('Genres').click();
  await summary('Style and mood').click();
  await discover.getByRole('button', { name: 'Indie', exact: true }).click();
  await discover.getByRole('button', { name: 'Upbeat', exact: true }).click();
  await discover.locator('summary').filter({ hasText: 'Style and mood' }).click();
  assert.equal(await rows.count(), 3);
  await sort.selectOption('listened');
  assert.match(await rows.first().innerText(), /900 listeners/);
  await host.evaluate(() => {
    document.querySelector('.main-panel').scrollTop = 0;
    document.querySelector('.app').scrollTop = 0;
  });
  const measure = () => host.evaluate(() => {
    const panel = document.querySelector('.main-panel').getBoundingClientRect();
    const transport = document.querySelector('.transport').getBoundingClientRect();
    const rows = [...document.querySelectorAll('.discover-song')].map(row => row.getBoundingClientRect());
    return { width: innerWidth, height: innerHeight, theme: document.documentElement.dataset.theme,
      complete: rows.filter(row => row.top >= panel.top && row.bottom <= Math.min(panel.bottom, transport.top)).length,
      transportVisible: transport.top >= 0 && transport.bottom <= innerHeight + 1,
      horizontalOverflow: document.documentElement.scrollWidth > innerWidth };
  });
  const compactDay = await measure();
  if (output) await host.screenshot({ path: join(output, 'desktop-discover-day-780x600.png') });
  assert.equal(compactDay.complete, 3, JSON.stringify(compactDay));
  assert.equal(compactDay.transportVisible, true);
  assert.equal(compactDay.horizontalOverflow, false);
  assert.equal(compactDay.theme, 'day');

  await discover.getByText('2 recordings', { exact: true }).click();
  const duelChoice = discover.getByRole('button', { name: 'A Clean Take (Duet) · DUET', exact: true });
  assert.match(await duelChoice.innerText(), /DUET-64 · 3:59 · Karaoke arrangement · 120 BPM · F major/);
  await duelChoice.focus();
  await duelChoice.press('Enter');
  const library = host.getByRole('listbox', { name: 'Songs' });
  const exactRow = library.getByRole('option', { name: /A Clean Take \(Duet\)/ });
  await exactRow.waitFor();
  assert.equal(await library.getByRole('option').count(), 1);
  assert.equal(await exactRow.getAttribute('aria-selected'), 'true');
  await exactRow.focus();
  await exactRow.press('Enter');
  const dialog = host.getByRole('dialog', { name: 'Add to Queue' });
  await dialog.waitFor();
  await dialog.getByRole('combobox').selectOption('__new__');
  await dialog.getByLabel('New singer name', { exact: true }).fill('Discover Rehearsal Singer');
  await dialog.getByRole('button', { name: 'Add to Queue', exact: true }).click();
  await dialog.waitFor({ state: 'detached' });
  await waitForHostCondition(host, async () => (await window.tpv.getState()).requests.length === 1);
  const state = await host.evaluate(() => window.tpv.getState());
  assert.equal(state.versions.find(version => version.id === state.requests[0].versionId)?.source.videoId, exactVideo);
  assert.equal(state.playback, null);
  await host.getByRole('button', { name: 'Back to Discover', exact: true }).click();
  await discover.getByText('A Clean Take', { exact: true }).waitFor();
  assert.equal(await sort.inputValue(), 'listened');
  assert.equal(await host.evaluate(() => document.activeElement.textContent), '2 recordings');
  assert.equal(await rows.count(), 3);
  assert.equal(await discover.getByRole('button', { name: 'Remove Rock genre' }).count(), 1);
  assert.equal(await discover.getByRole('button', { name: 'Remove Pop genre' }).count(), 1);
  const dismissNotice = host.getByRole('button', { name: 'Dismiss message', exact: true });
  if (await dismissNotice.isVisible()) await dismissNotice.click();

  await host.evaluate(() => window.tpv.saveSettings({ appearance: 'night' }));
  await waitForHostCondition(host, () => document.documentElement.dataset.theme === 'night');
  const compactNight = await measure();
  assert.equal(compactNight.complete, 3);
  assert.equal(compactNight.transportVisible, true);
  if (output) await host.screenshot({ path: join(output, 'desktop-discover-night-780x600.png') });

  await discover.getByRole('button', { name: 'Clear filters', exact: true }).click();
  await discover.getByRole('button', { name: 'Unclassified', exact: true }).click();
  assert.equal(await rows.count(), 1);
  await discover.getByRole('button', { name: 'Clear filters', exact: true }).click();
  await sort.selectOption('sung');
  const rehearsal = discover.getByRole('button', { name: 'Find Rehearsal 06 in Library', exact: true });
  await rehearsal.scrollIntoViewIfNeeded();
  const mainPanel = host.locator('main.main-panel');
  await waitForHostCondition(host, () => document.querySelector('.main-panel').scrollTop > 80);
  const before = await mainPanel.evaluate(panel => panel.scrollTop);
  await rehearsal.click();
  await host.getByRole('button', { name: 'Back to Discover', exact: true }).click();
  await discover.getByText('Rehearsal 06', { exact: true }).waitFor();
  assert.equal(await sort.inputValue(), 'sung');
  const after = await mainPanel.evaluate(panel => panel.scrollTop);
  assert.ok(Math.abs(after - before) < 24, 'Discover scroll moved from ' + before + ' to ' + after + ' on return from Song Library');
  await window.evaluate(handle => handle.webContents.setZoomFactor(1.4));
  await waitForHostCondition(host, () => innerWidth < 600);
  const enlarged = await measure();
  assert.equal(enlarged.transportVisible, true);
  assert.equal(enlarged.horizontalOverflow, false);
  console.log(JSON.stringify({ compactDay, compactNight, enlarged, exactRecording: exactVideo, queueCommitted: true, playback: false, restoredScroll: after }));
} finally {
  if (app) await app.close();
  if (temp.startsWith(temporaryRoot + sep) && await realpath(temp) === temp) await rm(temp, { recursive: true, force: true });
}
