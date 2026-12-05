// Isolated host UI regression: promotion prepares the chosen turn without starting playback.
// Run after building: node scripts/promote-request-smoke.mjs
import assert from 'node:assert/strict';
import { waitForHostCondition } from './wait-for-host-condition.mjs';
import { waitForHostWindow } from './wait-for-host-window.mjs';
import { createRequire } from 'node:module';
import { mkdtemp, mkdir, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const repo = await realpath(resolve('.'));
const requireFromRepo = createRequire(join(repo, 'package.json'));
const { _electron: electron } = requireFromRepo('playwright-core');
const executablePath = requireFromRepo('electron');
const entry = await realpath(join(repo, 'dist/main/index.cjs'));
const temp = await mkdtemp(join(tmpdir(), 'tpv-promote-ui-'));
const profile = join(temp, 'profile'); await mkdir(profile);
const canonicalProfile = await realpath(profile);
const media = join(temp, 'Synthetic Artist - Synthetic Title.mp4');
await writeFile(media, 'Synthetic file for import only; never played');
await writeFile(join(profile, 'settings.json'), JSON.stringify({ autoStartQueued: false, autoBumper: false, bumperOnLaunch: false,
  sharedCatalogEnabled: false, providerCatalogEnabled: false, youtubeSearchEnabled: false, desktopUpdateMode: 'off' }));
const bootstrap = join(temp, 'bootstrap.cjs');
await writeFile(bootstrap, `const {app}=require('electron');const fs=require('node:fs');app.setPath('userData',process.env.TPV_QA_PROFILE);if(fs.realpathSync(app.getPath('userData'))!==fs.realpathSync(process.env.TPV_QA_PROFILE))throw new Error('Unsafe profile');require(process.env.TPV_QA_ENTRY);`);
const env = { ...process.env, TPV_QA_PROFILE: canonicalProfile, TPV_QA_ENTRY: entry,
  APPDATA: join(temp, 'appdata'), LOCALAPPDATA: join(temp, 'localappdata'), XDG_CONFIG_HOME: join(temp, 'xdg-config'), XDG_DATA_HOME: join(temp, 'xdg-data') };
delete env.ELECTRON_RUN_AS_NODE;
const args = [bootstrap, `--user-data-dir=${canonicalProfile}`, '--mute-audio'];
if (process.env.TPV_TEST_NO_SANDBOX === '1') args.push('--no-sandbox');
let app;
try {
  app = await electron.launch({ executablePath, args, cwd: repo, env, timeout: 30000 });
  assert.equal(await realpath(await app.evaluate(({ app }) => app.getPath('userData'))), canonicalProfile);
  await app.evaluate(({ dialog }, file) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] }); }, media);
  let host = await waitForHostWindow(app); await host.waitForFunction(() => !!window.tpv);
  await host.evaluate(() => window.tpv.importFiles('files'));
  let initial;
  for (let n = 0; n < 200; n++) { initial = await host.evaluate(() => window.tpv.getState()); if (initial.versions.length === 1) break; await host.waitForTimeout(50); }
  assert.equal(initial.versions.length, 1, 'Synthetic import did not finish');
  const outcomes = await host.evaluate(async () => {
    const versionId = (await window.tpv.getState()).versions[0].id;
    const commands = [
      { type: 'addSinger', singer: { id: 'a', name: 'Singer Alpha' } },
      { type: 'addSinger', singer: { id: 'b', name: 'Singer Beta' } },
      { type: 'addSinger', singer: { id: 'c', name: 'Singer Charlie' } },
      { type: 'request', requestId: 'a1', singerId: 'a', versionId },
      { type: 'request', requestId: 'b1', singerId: 'b', versionId },
      { type: 'request', requestId: 'c1', singerId: 'c', versionId },
    ];
    const result = [];
    for (const command of commands) result.push(await window.tpv.command(command));
    return result;
  });
  assert.ok(outcomes.every(result => result.ok), JSON.stringify(outcomes));
  await waitForHostCondition(host, async () => (await window.tpv.getState()).stagedRequestId === 'a1');
  const rotation = host.getByRole('listbox', { name: 'Singer Rotation' });
  await rotation.getByRole('option').filter({ hasText: 'Singer Charlie' }).click();
  await host.getByRole('button', { name: 'Move Up', exact: true }).waitFor();
  await app.evaluate(({ Menu }) => {
    const playback = Menu.getApplicationMenu().items.find(item => item.label === 'Playback');
    const queue = playback.submenu.items.find(item => item.label === 'Queue Controls');
    const promote = queue.submenu.items.find(item => item.label === 'Move to Front');
    if (!promote?.enabled) throw new Error('Move to Front should be available in the application menu.');
    promote.click();
  });
  await waitForHostCondition(host, async () => (await window.tpv.getState()).stagedRequestId === 'c1');
  const verify = async () => {
    const state = await host.evaluate(() => window.tpv.getState());
    assert.equal(state.stagedRequestId, 'c1');
    assert.equal(state.promotedRequestId, 'c1');
    assert.equal(state.requests.find(request => request.id === 'a1').status, 'accepted');
    assert.equal(state.playback, null);
    const featured = host.locator('.rotation__next-card').getByRole('option', { name: /Singer Charlie/ });
    await featured.waitFor();
    assert.match(await featured.innerText(), /Next in queue/);
  };
  await verify();
  await app.close(); app = undefined;
  app = await electron.launch({ executablePath, args, cwd: repo, env, timeout: 30000 });
  assert.equal(await realpath(await app.evaluate(({ app }) => app.getPath('userData'))), canonicalProfile);
  host = await waitForHostWindow(app);
  await waitForHostCondition(host, async () => (await window.tpv.getState()).stagedRequestId === 'c1');
  await verify();
  console.log('PASS: native Move to Front prepares the chosen turn and survives restart without playback.');
} finally {
  if (app) await app.close().catch(() => {});
  await rm(temp, { recursive: true, force: true });
}
