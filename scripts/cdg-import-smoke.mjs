// Synthetic sources, muted playback, isolated profile; never touches a real show.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtemp, mkdir, realpath, readdir, rename, rm, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { spawnSync } from 'node:child_process';
import { waitForHostWindow } from './wait-for-host-window.mjs';
const repo = await realpath(resolve('.')), root = await realpath(tmpdir());
if (process.argv.length > 3) throw new Error('Usage: node scripts/cdg-import-smoke.mjs [packaged-executable]');
const packagedExecutable = process.argv[2] ? await realpath(resolve(process.argv[2])) : undefined;
const require = createRequire(join(repo, 'package.json'));
const { _electron: electron } = require('playwright-core');
const temp = await mkdtemp(join(root, 'tpv-cdg-smoke-')), profile = join(temp, 'profile'); await mkdir(profile);
const source = join(temp, 'Artist - CDG Smoke.cdg'), audio = join(temp, 'Artist - CDG Smoke.mp3');
const data = Buffer.alloc(24 * 300 * 4); for (let i = 0; i < data.length; i += 24) { data[i] = 9; data[i + 1] = 1; }
await writeFile(source, data);
assert.equal(spawnSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=4', '-c:a', 'libmp3lame', audio], { windowsHide: true }).status, 0);
const originalAudio = await readFile(audio);
await writeFile(join(profile, 'settings.json'), JSON.stringify({ hostHandle: 'cdg-qa', hostSetupPending: false }));
const customBackdrop = join(temp, 'custom-backdrop.mp4');
assert.equal(spawnSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=navy:s=640x360:r=25:d=1', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', customBackdrop], { windowsHide: true }).status, 0);
const bootstrap = join(temp, 'bootstrap.cjs');
await writeFile(bootstrap, `const {app,dialog}=require('electron'); const fs=require('node:fs'); app.setPath('userData',process.env.TPV_QA_PROFILE); app.setAppPath(process.env.TPV_QA_REPO); if(fs.realpathSync(app.getPath('userData'))!==fs.realpathSync(process.env.TPV_QA_PROFILE))throw Error('Unsafe profile'); dialog.showOpenDialog=async()=>({canceled:false,filePaths:[process.env.TPV_QA_SOURCE]}); require(process.env.TPV_QA_ENTRY);`);
const env = { ...process.env, TPV_QA_REPO: repo, TPV_QA_PROFILE: await realpath(profile), TPV_QA_SOURCE: source, TPV_QA_ENTRY: await realpath(join(repo, 'dist/main/index.cjs')), APPDATA: join(temp, 'appdata'), LOCALAPPDATA: join(temp, 'localappdata'), XDG_CONFIG_HOME: join(temp, 'config'), XDG_DATA_HOME: join(temp, 'data') }; delete env.ELECTRON_RUN_AS_NODE;
let app;
try {
  const launch = async () => {
    app = await electron.launch({ executablePath: packagedExecutable ?? require('electron'), args: [...(packagedExecutable ? [] : [bootstrap]), `--user-data-dir=${profile}`, '--mute-audio'], cwd: repo, env });
    assert.equal(await realpath(await app.evaluate(({app})=>app.getPath('userData'))), await realpath(profile));
    if (packagedExecutable) {
      const identity = await app.evaluate(({ app }) => ({ packaged: app.isPackaged, version: app.getVersion() }));
      assert.equal(identity.packaged, true);
      assert.equal(identity.version, JSON.parse(await readFile(join(repo, 'package.json'), 'utf8')).version);
    }
    const host = await waitForHostWindow(app); await host.waitForFunction(() => !!window.tpv); return host;
  };
  const openBackdropPreferences = async host => {
    await host.getByRole('button', { name: 'Preferences', exact: true }).click();
    await host.locator('summary').filter({ hasText: /^Displays$/ }).click();
    return host.getByLabel('Lyric Backdrop', { exact: true });
  };
  const savePreferences = async host => {
    await host.getByRole('button', { name: 'Save preferences', exact: true }).click();
    await host.getByRole('dialog', { name: 'Preferences', exact: true }).waitFor({ state: 'hidden' });
  };
  let host = await launch();
  assert.equal((await host.evaluate(() => window.tpv.getSettings())).settings.lyricBackdrop, 'default');
  const preference = await openBackdropPreferences(host); assert.equal(await preference.inputValue(), 'default');
  await preference.selectOption('custom');
  await app.evaluate(({ dialog }, file) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] }); }, customBackdrop);
  await host.getByRole('button', { name: 'Choose Backdrop Video…', exact: true }).click();
  await host.waitForFunction(file => [...document.querySelectorAll('input')].some(input => input.value === file), customBackdrop);
  assert.equal(await host.getByLabel('Custom Backdrop MP4', { exact: true }).inputValue(), customBackdrop);
  await savePreferences(host);
  await app.close(); app = undefined; host = await launch();
  let saved = (await host.evaluate(() => window.tpv.getSettings())).settings;
  assert.equal(saved.lyricBackdrop, 'custom'); assert.equal(saved.lyricBackdropFile, customBackdrop);
  await (await openBackdropPreferences(host)).selectOption('none'); await savePreferences(host);
  await app.close(); app = undefined; host = await launch();
  assert.equal((await host.evaluate(() => window.tpv.getSettings())).settings.lyricBackdrop, 'none');
  await (await openBackdropPreferences(host)).selectOption('default'); await savePreferences(host);
  await app.evaluate(({ dialog }, file) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] }); }, source);
  await host.evaluate(() => window.tpv.cdg.start());
  const deadline = Date.now() + 60000;
  while (true) {
    const progress = await host.evaluate(() => window.tpv.cdg.status());
    if (progress?.phase === 'completed') break;
    assert.notEqual(progress?.phase, 'failed', progress?.message);
    assert.ok(Date.now() < deadline, 'CDG import timed out');
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  const state = await host.evaluate(()=>window.tpv.getState());
  assert.equal(state.versions.length, 1, JSON.stringify(await host.evaluate(() => window.tpv.cdg.status()))); assert.equal(state.versions[0].title, 'CDG Smoke'); assert.equal(state.versions[0].artist, 'Artist');
  await host.getByRole('searchbox').first().fill('CDG Smoke');
  await host.getByText('CDG Smoke', { exact: true }).first().waitFor();
  assert.equal(state.versions[0].localFormat, 'cdg');
  assert.equal((await readdir(profile)).includes('cdg-library'), false, 'A CDG pair plays from its original files.');
  // Relink needs both files of the pair in their new folder.
  const moved = join(temp, 'moved'), movedSource = join(moved, 'Artist - CDG Smoke.cdg'), movedAudio = join(moved, 'Artist - CDG Smoke.mp3'); await mkdir(moved);
  await rename(source, movedSource);
  const relink = async () => {
    await app.evaluate(({ dialog }, file) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] }); }, movedSource);
    return host.evaluate(id => window.tpv.relinkMedia(id), state.versions[0].id);
  };
  const incomplete = await relink(); assert.equal(incomplete.ok, false); assert.match(incomplete.error, /MP3 in the same folder/);
  await rename(audio, movedAudio);
  assert.deepEqual(await relink(), { ok: true, notice: 'Song file relinked.' });
  await rename(movedSource, source); await rename(movedAudio, audio);
  assert.deepEqual(await readFile(source), data); assert.deepEqual(await readFile(audio), originalAudio);
  console.log(`${packagedExecutable ? 'Packaged app: ' : ''}CD+G persisted default/custom/solid preferences, direct pair import, relink, library metadata and original sources verified in an isolated muted profile.`);
} finally {
  if (app) await app.close();
  if (temp.startsWith(root + sep) && await realpath(temp) === temp) await rm(temp, { recursive: true, force: true });
}
