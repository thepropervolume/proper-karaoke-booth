import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, realpath, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { execFileSync } from 'node:child_process';
import electronPath from 'electron';
import { _electron as electron } from 'playwright-core';
import { applyCommand, createInitialState, type Command, type Version } from '../src/domain';
import { DEFAULT_SETTINGS, parseSettings } from '../src/domain/settings';
import { Store } from '../src/main/store';
import { fingerprintMedia } from '../src/main/media-verification';
import { waitForHostWindow } from './wait-for-host-window.mjs';

const root = await realpath('.');
const { name, version } = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
const out = resolve(process.argv[2] ?? 'release/screenshots');
assert.ok(out.startsWith(join(root, 'release') + sep), 'Capture under the checkout’s ignored release directory.');
await mkdir(out, { recursive: true });
const scratch = await realpath(tmpdir());
const temp = await mkdtemp(join(scratch, 'tpv-booth-gallery-'));
const profile = join(temp, 'profile');
await mkdir(profile);
const banner = 'WELCOME TO THE MIDNIGHT SESSIONS  •  PICK A SONG AND TAKE THE STAGE!';
const settings = { ...DEFAULT_SETTINGS, appearance: 'night', accentColor: 'purple', masterVolume: 0,
  desktopUpdateMode: 'off', autoBumper: false, sharedCatalogEnabled: false, providerCatalogEnabled: false,
  youtubeSearchEnabled: false, showRoomQr: true, roomQrUrl: 'https://thepropervolume.com/',
  showNextSingers: true, bannerEnabled: true, bannerOnLaunch: true, bannerText: banner,
  autoStartQueued: false, bumperOnLaunch: false, librarySourceFilters: ['local'] };
const rows: [string, string, Version['source']?][] = [
  ['Midnight Satellites', 'June Static'],
  ['Midnight Signals', 'Northern Lines'],
  ['Midnight in Color', 'The Neon Years'],
  ['Midnight Weather', 'Rae June'],
  ['Midnight Afterglow', 'Bright Arcade'],
  ['Midnight City Lights', 'Luna Lane'],
  ['Midnight Drive', 'Salt & Silver'],
  ['Midnight Blue', 'The Palisades'],
  ['Midnight on the Coast', 'Blair Moon'],
  ['Midnight Radio', 'Violet Mile'],
];
const stage = join(temp, 'Midnight Satellites.ass');
const track = join(temp, 'Midnight Satellites.mp4');
const ass = '[Script Info]\nScriptType: v4.00+\nPlayResX: 1280\nPlayResY: 720\n\n[V4+ Styles]\nFormat: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\nStyle: Lyrics,Arial,56,&H00FFFFFF,&H00FFFFFF,&H00230E1A,&H88000000,-1,0,0,0,100,100,1,0,1,3,2,5,45,45,26,1\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\nDialogue: 0,0:00:00.00,0:00:28.00,Lyrics,,0,0,0,,{\\c&H00F2C5&}WE ARE MIDNIGHT SATELLITES\\N{\\c&HFFFFFF&}LIGHTING UP THE SKY AGAIN\n';
let app;
try {
  await writeFile(stage, ass);
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-stream_loop', '-1',
    '-i', join(root, 'assets/backdrops/tpv-karaoke-v3.mp4'), '-t', '28',
    '-vf', "scale=1280:720,eq=brightness=-0.18,ass='Midnight Satellites.ass'", '-an',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', track], { cwd: temp, timeout: 120000 });
  await writeFile(join(profile, 'settings.json'), JSON.stringify(parseSettings(settings)));
  const versions = rows.map(([title, artist, source], index): Version => ({
    id: 'demo-track-' + index, title, artist, rating: 'clean',
    ...(source ? { source } : { localAddedDate: '2026-12-01' }),
    ...(source?.provider === 'youtube' ? { discoveryOrigin: 'karaokenerds' as const } : {}),
  }));
  let show = createInitialState('demo-show', 'demo-host');
  const add = (command: Command) => {
    const result = applyCommand(show, { showId: show.showId, hostEpoch: show.hostEpoch,
      expectedRevision: show.revision, actor: { role: 'host', id: 'host' }, commandId: 'demo-' + show.revision, command });
    assert.ok(result.outcome.ok, JSON.stringify(result.outcome));
    show = result.state;
  };
  versions.forEach(version => add({ type: 'addVersion', version }));
  for (const [index, name] of ['Avery Lane', 'Morgan Vale', 'Jules Park'].entries()) {
    const id = 'demo-singer-' + index;
    add({ type: 'addSinger', singer: { id, name } });
    add({ type: 'request', requestId: 'demo-request-' + index, singerId: id, versionId: versions[index].id });
  }
  const store = new Store(join(profile, 'show.sqlite'));
  const { fingerprint } = await fingerprintMedia(track);
  store.save(show, versions.map(version => ({ id: version.id, path: track, fingerprint })));
  store.close();
  const bootstrap = join(temp, 'bootstrap.cjs');
  await writeFile(join(temp, 'package.json'), JSON.stringify({ name, version, main: 'bootstrap.cjs' }));
  await writeFile(bootstrap, "const { app, dialog } = require('electron'); dialog.showErrorBox = (title, message) => console.error(title, message); app.setAppPath(process.env.TPV_QA_REPO); app.setPath('userData', process.env.TPV_QA_PROFILE); require(process.env.TPV_QA_ENTRY);");
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('TPV_') && key !== 'ELECTRON_RUN_AS_NODE'));
  Object.assign(env, { TPV_QA_PROFILE: profile, TPV_QA_REPO: root, TPV_QA_ENTRY: join(root, 'dist/main/index.cjs'),
    APPDATA: join(temp, 'appdata'), LOCALAPPDATA: join(temp, 'localappdata'),
    XDG_CONFIG_HOME: join(temp, 'config'), XDG_DATA_HOME: join(temp, 'data') });
  app = await electron.launch({ executablePath: electronPath as string, args: [temp, '--mute-audio', '--user-data-dir=' + profile], cwd: root, env });
  assert.equal(await realpath(await app.evaluate(({ app }) => app.getPath('userData'))), await realpath(profile));
  const host = await waitForHostWindow(app);
  assert.equal(await host.evaluate(() => window.tpv.getAppVersion()), version);
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(window => window.webContents.getURL().includes('/renderer/'))?.setContentSize(1440, 810));
  const search = host.getByRole('searchbox', { name: 'Search library' });
  await search.fill('Midnight');
  await host.getByText('Midnight Satellites', { exact: true }).first().waitFor();
  await host.evaluate(() => document.fonts.ready);
  await host.evaluate(() => window.tpv.openDisplay());
  const display = app.windows().find(window => window.url().includes('/display/index.html'))
    ?? await app.waitForEvent('window', { predicate: window => window.url().includes('/display/index.html') });
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(window => window.webContents.getURL().includes('/display/index.html'))?.setContentSize(1440, 810));
  await display.waitForFunction(() => !!window.tpv);
  await host.evaluate(async () => {
    const result = await window.tpv.command({ type: 'start' });
    if (!result.ok) throw new Error(result.message ?? JSON.stringify(result));
  });
  await display.waitForFunction(() => [...document.querySelectorAll('video')].some(video => video.currentTime > 1 && video.readyState >= 2));
  await host.waitForFunction(() => document.body.textContent.includes('On stage') && document.body.textContent.includes('Avery Lane'));
  await host.getByAltText('Live singer display preview').waitFor();
  await host.screenshot({ path: join(out, 'screenshot-booth-desktop-host.png'), animations: 'disabled' });
  await display.screenshot({ path: join(out, 'screenshot-booth-desktop-singer.png'), animations: 'disabled' });
  await host.evaluate(async () => {
    const values = await window.tpv.getSettings();
    await window.tpv.saveSettings({ ...values.settings, appearance: 'day' });
  });
  await host.getByRole('button', { name: 'Preferences', exact: true }).click();
  const preferences = host.getByRole('dialog', { name: 'Preferences' });
  await preferences.getByRole('searchbox', { name: 'Search preferences' }).fill('remote queueing');
  const queueSettings = preferences.locator('details[data-settings-section="queue"]');
  if (!await queueSettings.getAttribute('open').then(value => value !== null)) await queueSettings.locator('summary').click();
  await preferences.getByLabel('Custom QR destination', { exact: true }).waitFor();
  await host.screenshot({ path: join(out, 'screenshot-booth-desktop-preferences.png'), animations: 'disabled' });
} finally {
  if (app) await app.close();
  const actual = await realpath(temp);
  assert.equal(actual, join(scratch, actual.split(sep).at(-1)!));
  assert.ok(actual.split(sep).at(-1)!.startsWith('tpv-booth-gallery-'));
  await rm(actual, { recursive: true, force: true });
}
