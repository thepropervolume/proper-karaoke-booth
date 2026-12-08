// Live public metadata, actual packaged application, disposable muted profile.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve, sep } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { waitForHostWindow } from './wait-for-host-window.mjs';
const repo = await realpath(resolve('.')), require = createRequire(join(repo, 'package.json'));
const { _electron: electron } = require('playwright-core');
if (process.argv.length < 3 || process.argv.length > 4) throw Error('Usage: node scripts/provider-catalog-smoke.mjs <executable> [screenshots-directory]');
const executablePath = await realpath(resolve(process.argv[2]));
const parent = await realpath(tmpdir()), temp = await mkdtemp(join(parent, 'tpv-provider-smoke-'));
const profile = join(temp, 'profile'); await mkdir(profile);
const canonicalProfile = await realpath(profile);
await writeFile(join(profile, 'settings.json'), JSON.stringify({ sharedCatalogEnabled: false, providerCatalogEnabled: true }));
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('TPV_') && key !== 'ELECTRON_RUN_AS_NODE'));
Object.assign(env, { APPDATA: join(temp, 'appdata'), LOCALAPPDATA: join(temp, 'localappdata'), XDG_CONFIG_HOME: join(temp, 'config'), XDG_DATA_HOME: join(temp, 'data') });
let app;
try {
  app = await electron.launch({ executablePath, args: [`--user-data-dir=${canonicalProfile}`, '--mute-audio'], env, cwd: temp });
  const identity = await app.evaluate(({ app }) => ({ profile: app.getPath('userData'), packaged: app.isPackaged, version: app.getVersion() }));
  assert.equal(await realpath(identity.profile), canonicalProfile); assert.equal(identity.packaged, true);
  assert.equal(identity.version, JSON.parse(await readFile(join(repo, 'package.json'), 'utf8')).version);
  let page = await waitForHostWindow(app); await page.waitForFunction(() => !!window.tpv);
  await page.getByRole('searchbox', { name: 'Search library', exact: true }).fill('Radiohead');
  const publicCatalogs = await page.evaluate(() => window.tpv.searchProviderCatalog('Radiohead'));
  for (const provider of ['karafun', 'partytyme']) assert.ok(publicCatalogs.find(result => result.provider === provider)?.songs.length);
  assert.equal(await page.getByRole('region', { name: 'Service catalog matches', exact: true }).count(), 0);
  const state = await page.evaluate(() => window.tpv.getState()); assert.equal(state.playback, null); assert.equal(state.versions.length, 0); assert.equal(state.requests.length, 0);
  await page.getByRole('searchbox', { name: 'Search library', exact: true }).fill('SF1124621');
  const store = (await page.evaluate(() => window.tpv.searchProviderCatalog('SF1124621'))).find(result => result.provider === 'sunfly');
  assert.equal(store.status, 'ok'); assert.equal(store.songs.length, 1);
  const recording = store.songs[0];
  assert.equal(recording.id, 'store:553'); assert.equal(recording.providerSku, 'SF1124621'); assert.equal(recording.title, 'Our Song');
  assert.equal(recording.webUrl, 'https://www.sunflykaraoke.com/karaoke/anne-marie/our-song/');
  if (recording.artist === null) {
    assert.match(store.message, /details could not be verified/);
  } else { assert.ok(recording.artist.includes('Anne-Marie')); }
  assert.equal(await page.locator('[data-provider="sunfly"], [data-provider="stingray"]').count(), 0);
  console.log(`Sunfly Store live artist enrichment: ${recording.artist === null ? 'unavailable; explicit unknown metadata verified' : 'verified against the exact SKU'}.`);
  const shots = process.argv[3] ? resolve(process.argv[3]) : null;
  if (shots) { await mkdir(shots, { recursive: true }); await page.screenshot({ path: join(shots, 'library-service-search.png') }); }
  await page.getByRole('button', { name: 'Sources', exact: true }).click();
  const services = page.locator('.sources-panel');
  await services.getByRole('heading', { name: 'Party Tyme', exact: true }).waitFor();
  assert.doesNotMatch(await services.innerText(), /Sunfly|Stingray|Karaoke On Demand/);
  const statuses = await page.evaluate(() => window.tpv.getProviderCatalogStatus());
  assert.deepEqual(statuses.map(s => s.provider), ['karafun', 'partytyme']);
  assert.ok(statuses.every(s => !s.playbackAvailable));
  if (shots) await page.screenshot({ path: join(shots, 'sources-playable-services.png') });
  await page.evaluate(() => window.tpv.saveSettings({ providerCatalogEnabled: false }));
  assert.ok((await page.evaluate(() => window.tpv.searchProviderCatalog('Radiohead'))).every(r => r.songs.length === 0));
  await page.evaluate(() => window.tpv.saveSettings({ providerCatalogEnabled: true }));
  const fakeProfiles = { karafun: '', partytyme: '', sunfly: join(canonicalProfile, 'private-sunfly.key'), stingray: join(canonicalProfile, 'private-stingray.json') };
  await writeFile(fakeProfiles.sunfly, 'synthetic-developer-fixture-not-real', { mode: 0o600 });
  await page.evaluate(profiles => window.tpv.saveSettings({ localControlEnabled: true, providerCatalogProfiles: profiles }), fakeProfiles);
  const cli = await app.evaluate(({ app }) => ({ executable: process.execPath, appPath: app.getAppPath() }));
  const cliBundle = join(dirname(cli.appPath), 'control', 'cli.cjs');
  const runCli = async (extra = []) => JSON.parse((await promisify(execFile)(cli.executable, [cliBundle, '--json', '--profile-dir', canonicalProfile, 'settings', ...extra], { env: { ...env, ELECTRON_RUN_AS_NODE: '1' }, windowsHide: true, timeout: 15_000 })).stdout);
  const normal = await runCli();
  assert.deepEqual(normal.result.settings.providerCatalogProfiles, { karafun: '', partytyme: '', sunfly: '', stingray: '' });
  assert.ok(normal.result.redactedFields.includes('providerCatalogProfiles.sunfly'));
  const explicit = await runCli(['--include-private-paths']);
  assert.deepEqual(explicit.result.settings.providerCatalogProfiles, fakeProfiles);
  assert.deepEqual((await page.evaluate(() => window.tpv.getSettings())).settings.providerCatalogProfiles, fakeProfiles);
  await page.evaluate(() => window.tpv.clearProviderCatalogProfile('sunfly'));
  assert.equal(await readFile(fakeProfiles.sunfly, 'utf8'), 'synthetic-developer-fixture-not-real');
  assert.equal((await page.evaluate(() => window.tpv.getSettings())).settings.providerCatalogProfiles.sunfly, '');
  await page.evaluate(() => window.tpv.saveSettings({ localControlEnabled: false }));
  // Policy editing is not an exposed host command. Restore a private policy
  // fixture only while its app is closed, as in the existing policy rehearsal.
  await app.close(); app = undefined;
  const db = new DatabaseSync(join(canonicalProfile, 'show.sqlite'));
  try {
    const saved = JSON.parse(db.prepare('SELECT value FROM show_state WHERE id = 1').get().value);
    saved.policy.ageRestricted = true;
    db.prepare('UPDATE show_state SET value = ? WHERE id = 1').run(JSON.stringify(saved));
  } finally { db.close(); }
  app = await electron.launch({ executablePath, args: [`--user-data-dir=${canonicalProfile}`, '--mute-audio'], env, cwd: temp });
  assert.equal(await realpath(await app.evaluate(({ app }) => app.getPath('userData'))), canonicalProfile);
  page = await waitForHostWindow(app); await page.waitForFunction(() => !!window.tpv);
  assert.ok((await page.evaluate(() => window.tpv.searchProviderCatalog('Radiohead'))).every(r => r.songs.length === 0));
  assert.equal((await page.evaluate(() => window.tpv.getState())).playback, null);
  console.log(`PASS: packaged ${identity.version} live KaraFun/Party Tyme and Sunfly Store SKU metadata search, inactive Stingray, no queue/play promotion, toggle/policy guards, CLI private-path redaction and clearing a profile without deleting its file; empty private show stays stopped.`);
} finally {
  if (app) await app.close();
  const actual = await realpath(temp);
  if (dirname(actual) !== parent || !actual.startsWith(parent + sep) || !actual.split(sep).at(-1)?.startsWith('tpv-provider-smoke-')) throw Error('Unsafe provider QA cleanup path.');
  await rm(actual, { recursive: true, force: true });
}
