import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const repo = await realpath(resolve('.'));
const requireFromRepo = createRequire(join(repo, 'package.json'));
const { _electron: electron } = requireFromRepo('playwright-core');
const executablePath = process.env.TPV_QA_ELECTRON || requireFromRepo('electron');
const output = resolve('release/desktop-songbook-qa');
await mkdir(output, { recursive: true });
const tempRoot = await realpath(tmpdir());
const temporary = await mkdtemp(join(tempRoot, 'tpv-account-songbook-qa-'));
const profile = join(temporary, 'profile');
await mkdir(profile);
const song = join(temporary, 'silent-rehearsal.mp4');
const generated = spawnSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=blue:s=320x180:r=25', '-t', '2',
  '-c:v', 'libx264', '-pix_fmt', 'yuv420p', song], { windowsHide: true });
assert.equal(generated.status, 0, generated.stderr?.toString());
const fingerprint = createHash('sha256').update(await readFile(song)).digest('hex');
const firstName = 'Alex Singer';
const secondName = 'Taylor Singer';
const accountA = { name: firstName, email: 'alex@example.test' }, accountB = { name: secondName, email: 'taylor@example.test' };
const record = { title: 'Satellite Rehearsal', artist: 'The Example Band', source: 'local', recordingKey: 'sha256:' + fingerprint };
const video = { youtubeId: 'studioQa001', title: 'Night on the Coast', artist: 'June Static' };
const publicSong = { source: 'karaokenerds', title: video.title, artist: video.artist, recordingKey: 'youtube:' + video.youtubeId };
const partBody = {version:1, catalogRevision:'37', songs:[{ id:'video-one', artist:video.artist,title:video.title,
  recordings:[video], genres:['Rock'],styles:[],moods:[] }]};
const part = JSON.stringify(partBody);
const hash = createHash('sha256').update(part).digest('hex');
const catalog = {version:1, metadataRevision:hash, catalogRevision:'37',generatedAt:'2026-12-29T06:00:00Z',
  parts:[{file:'discover-'+hash+'.json', sha256:hash, bytes:Buffer.byteLength(part)}],
  coverage:{songs:1,recordings:1,genres:1,styles:0,moods:0,unclassified:0}};
const receipt = { ownerKey: 'a'.repeat(64), revision: 1, publicSlug: null, publicPlaylists: [], receiptHistoryStartRevision: 0,
  data: { format: 1, playlists: [
    { id: 'favorites', name: 'Starred Songs', kind: 'starred', recordings: [record, publicSong, { title: 'Across the Room', artist: 'Example Artist', id: 'private-source-id', roomId: 'other-room' }] },
    { id: 'friday', name: 'Friday Set', recordings: [record] },
  ], history: [], preferences: [], favoriteArtists: [], spotifyArtists: [], favoriteRooms: [],
  visibility: { publicProfile: false, artists: false, history: false, playlists: [] } } };
const bootstrap = join(temporary, 'qa.cjs');
await writeFile(bootstrap, `
const { app, session } = require('electron');
const fs = require('node:fs');
app.setPath('userData', process.env.TPV_SONGBOOK_QA_PROFILE);
app.getVersion = () => ${JSON.stringify(requireFromRepo('./package.json').version)};
if (fs.realpathSync(app.getPath('userData')) !== process.env.TPV_SONGBOOK_QA_PROFILE) throw new Error('Unsafe profile');
const origin = 'https://queue.thepropervolume.com/v1/mobile/account/';
const accounts = [${JSON.stringify(accountA)}, ${JSON.stringify(accountB)}];
const tokens = ['a'.repeat(43), 'b'.repeat(43)];
const receipt = ${JSON.stringify(receipt)};
globalThis.fetch = async (input, options) => {
  const url = String(input);
  if (url==='https://apps.thepropervolume.com/v1/catalog/discover-manifest-v1.json') return Response.json(${JSON.stringify(catalog)});
  if (url==='https://apps.thepropervolume.com/v1/catalog/discover-${hash}.json') return new Response(${JSON.stringify(part)});
  if (!url.startsWith(origin)) throw new Error('Network disabled for account rehearsal');
  const action = url.slice(origin.length);
  if (action === 'password/login') {
    const input = JSON.parse(options.body), index = accounts.findIndex(account => account.email === input.email);
    if (index < 0 || input.password !== 'fixture account password') return Response.json({}, {status:401});
    return Response.json({ account:accounts[index], token:tokens[index] });
  }
  const index = tokens.indexOf(new Headers(options.headers).get('Authorization')?.slice(7));
  if (index < 0) return Response.json({}, {status:401});
  if (action === 'songbook') {
    if (options.method === 'POST') {
      const write = JSON.parse(options.body);
      if (index || receipt.revision !== write.expectedRevision || !write.operationId) return Response.json({}, {status:409});
      receipt.data = write.data;
      receipt.revision++;
    }
    return Response.json(index ? {...receipt, ownerKey:'b'.repeat(64), data:{...receipt.data, playlists:[]}} : receipt);
  }
  if (action === 'session') return Response.json({ account:accounts[index] });
  if (action === 'logout') return Response.json({ ok:true });
  throw new Error('Unexpected account path');
};
app.whenReady().then(() => session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (_details, done) => done({ cancel:true })));
require(process.env.TPV_SONGBOOK_QA_ENTRY);
`);
await writeFile(join(profile, 'settings.json'), JSON.stringify({
  appearance: 'day', autoApprove: false, autoStartQueued: false, librarySourceFilters: ['local'],
  bumperOnLaunch: false, sharedCatalogEnabled: false, providerCatalogEnabled: false, youtubeSearchEnabled: false, singerScreenEnabled: false,
}));
const env = { ...process.env, TPV_SONGBOOK_QA_PROFILE: await realpath(profile),
  TPV_SONGBOOK_QA_ENTRY: await realpath(join(repo, 'dist/main/index.cjs')),
  XDG_CONFIG_HOME: join(temporary, 'xdg-config'), XDG_DATA_HOME: join(temporary, 'xdg-data'),
  APPDATA: join(temporary, 'appdata'), LOCALAPPDATA: join(temporary, 'localappdata'),
};
delete env.ELECTRON_RUN_AS_NODE;
const args = [bootstrap, `--user-data-dir=${env.TPV_SONGBOOK_QA_PROFILE}`, '--mute-audio'];
if (process.env.TPV_TEST_NO_SANDBOX === '1') args.push('--no-sandbox');

async function hostWindow(app) {
  for (let attempt = 0; attempt < 350; attempt++) {
    const host = app.windows().find(window => /\/renderer\/index\.html$/.test(window.url().replaceAll('\\', '/')));
    if (host) { await host.waitForFunction(() => !!window.tpv); return host; }
    await new Promise(resolve => setTimeout(resolve, 75));
  }
  throw new Error('Desktop host window unavailable');
}
let app;
try {
  app = await electron.launch({ executablePath, args, cwd: repo, env, timeout: 30_000 });
  await hostWindow(app);
  await app.close();
  app = undefined;
  const db = new DatabaseSync(join(profile, 'show.sqlite'));
  try {
    const data = JSON.parse(db.prepare('SELECT value FROM show_state WHERE id = 1').get().value);
    data.versions.push({ id: 'matching-library-version', title: record.title, artist: record.artist, rating: 'clean' });
    data.singers.push({ id: 'fixture-singer', name: firstName });
    db.prepare('INSERT INTO media (id, path, fingerprint) VALUES (?, ?, ?)').run('matching-library-version', song, fingerprint);
    db.prepare('UPDATE show_state SET value = ? WHERE id = 1').run(JSON.stringify(data));
  } finally { db.close(); }
  app = await electron.launch({ executablePath, args, cwd: repo, env, timeout: 30_000 });
  assert.equal(await realpath(await app.evaluate(({ app }) => app.getPath('userData'))), env.TPV_SONGBOOK_QA_PROFILE);
  const page = await hostWindow(app);
  const issues = [];
  page.on('pageerror', error => issues.push(error.message));
  await page.getByRole('button', {name:'Collections', exact:true}).click();
  await page.getByRole('button', {name:'Account Songbook', exact:true}).click();
  const panel = page.getByRole('region', {name:'Account Songbook', exact:true});
  const signIn = async email => {
    await panel.getByLabel('Email or username').fill(email);
    await panel.getByLabel('Password', {exact:true}).fill('fixture account password');
    await panel.getByRole('button', {name:'Sign In', exact:true}).click();
  };
  const window = await app.browserWindow(page);
  await window.evaluate(win => { win.setContentSize(1280, 930); win.webContents.setZoomFactor(1); });
  await panel.getByRole('button', {name:'Sign In', exact:true}).waitFor();
  await page.mouse.move(5, 40);
  await panel.getByLabel('Email or username').focus();
  await page.getByRole('tooltip').waitFor({state:'hidden', timeout:4000});
  await page.screenshot({path: join(output,'account-songbook-signin-day.png')});
  const catalogPage = await page.evaluate(() => window.tpv.getCatalogDiscover({
    sort:'title',filters:{genres:[],styles:[],moods:[],unclassified:false},offset:0,libraryOnly:false,
  }));
  assert.equal(catalogPage.status,'ready');
  assert.equal(catalogPage.page.source,'current');
  await signIn(accountA.email);
  await panel.getByText(firstName, {exact:true}).waitFor();
  const queue = panel.getByRole('button', {name:`Add ${record.title} to Queue`,exact:true});
  await queue.waitFor();
  assert.equal(await panel.getByRole('button',{name:'Find Across the Room in Library',exact:true}).count(),1);
  await page.screenshot({path: join(output,'account-songbook-playlists-day.png')});
  await page.evaluate(async () => {
    const { settings } = await window.tpv.getSettings();
    await window.tpv.saveSettings({ hostVisiblePanels: { ...settings.hostVisiblePanels, preview: false, queue: false } });
  });
  await window.evaluate(win => { win.setContentSize(1000, 720); win.webContents.setZoomFactor(1); });
  await panel.getByRole('heading').scrollIntoViewIfNeeded();
  await queue.click({trial:true});
  assert.equal(await queue.evaluate(element => element.getBoundingClientRect().right <= window.innerWidth - 4), true);
  assert.equal(await panel.evaluate(element => element.scrollWidth <= element.clientWidth + 1), true);
  await page.screenshot({path: join(output,'account-songbook-playlists-compact.png')});
  await panel.getByRole('button', {name:'Sign Out',exact:true}).click();
  await panel.getByLabel('Email or username').waitFor();
  assert.equal(await panel.getByLabel('Email or username').inputValue(),'');
  assert.equal(await panel.getByLabel('Password', {exact:true}).inputValue(),'');
  await signIn(accountA.email);
  await queue.waitFor();
  // A prior unrelated search must not suppress the exact saved version.
  const search = page.getByRole('searchbox', {name:'Search library'});
  await search.fill('not-in-this-catalog');
  const returnToSongbook = async () => {
    await page.getByRole('button', {name:'Collections', exact:true}).click();
    await page.getByRole('button', {name:'Account Songbook', exact:true}).click();
    await queue.waitFor({timeout:8000});
  };
  await returnToSongbook();
  await panel.getByRole('button', {name:record.title, exact:true}).click();
  const restored = page.getByRole('list', {name:'Songs'}).getByRole('listitem').filter({hasText:record.title});
  await restored.waitFor({timeout:5000});
  assert.equal(await restored.getAttribute('aria-current'),'true');
  assert.equal(await search.inputValue(),'');
  await returnToSongbook();
  await panel.getByRole('button',{name:'Find Across the Room in Library',exact:true}).click();
  await page.waitForFunction(() => document.querySelector('[aria-label="Search library"]')?.value === 'Across the Room');
  await returnToSongbook();
  // Exercise the real context menu, dialog and authenticated main process IPC
  // against only the in-memory server above. Keep the account and show isolated.
  const save = page.getByRole('dialog', {name:'Add to Playlist'});
  const fromAccount = async () => {
    await panel.getByRole('button', {name:record.title, exact:true}).click({button:'right'});
    await page.getByRole('menuitem', {name:'Add to Playlist', exact:true}).click({timeout:5000});
    await save.getByRole('combobox').locator('option').filter({hasText:'Friday Set'}).waitFor({state:'attached',timeout:5000});
  };
  await fromAccount();
  const choices = save.getByRole('combobox');
  await choices.selectOption({label:firstName+' · Favorites'});
  await save.getByRole('button',{name:'Add Song', exact:true}).click();
  await save.waitFor({state:'hidden',timeout:5000});
  const local = await page.evaluate(() => window.tpv.getCollections());
  const favorites = local.playlists.find(p=>p.name==='Favorites' && p.singerId==='fixture-singer');
  assert.ok(favorites && local.items.some(i=>i.playlistId===favorites.id && i.versionId==='matching-library-version'));
  // A legacy saved local reference should also deduplicate when the new
  // desktop writer would use an account-private reference for the same media.
  await fromAccount();
  await choices.selectOption({label:'Friday Set (1)'});
  await save.getByRole('button',{name:'Add Song',exact:true}).click();
  await save.waitFor({state:'hidden',timeout:5000});
  const reread = await page.evaluate(() => window.tpv.desktopSongbookRefresh());
  assert.equal(reread.playlists.find(p=>p.id==='friday').tracks.length,1);
  await fromAccount();
  await save.getByRole('button',{name:'New playlist…'}).click();
  await choices.selectOption({label:'Account Songbook · '+firstName});
  await save.getByRole('textbox',{name:'Playlist name'}).fill('Open Mic');
  await save.screenshot({path:join(output,'account-songbook-create.png')});
  await save.getByRole('button',{name:'Create and Add'}).click();
  await save.waitFor({state:'hidden',timeout:5000});
  const picker = panel.getByRole('combobox',{name:'Playlist',exact:true});
  await picker.selectOption({label:'Open Mic (1)'},{timeout:5000});
  await queue.waitFor({timeout:5000});
  assert.equal((await page.evaluate(() => window.tpv.getCollections())).playlists.some(p=>p.name==='Open Mic'),false);
  await picker.selectOption({label:'Starred Songs (3)'});
  await queue.click();
  const dialog = page.getByRole('dialog',{name:'Add to Queue'});
  await dialog.getByText(record.title, {exact:true}).waitFor();
  await dialog.getByRole('combobox').first().selectOption('fixture-singer');
  await dialog.getByRole('button', {name:'Add to Queue', exact:true}).click();
  await dialog.waitFor({state:'hidden'});
  const show = await page.evaluate(() => window.tpv.getState());
  assert.equal(show.requests.at(-1).versionId, 'matching-library-version');
  assert.equal(show.requests.at(-1).singerId, 'fixture-singer');
  assert.equal(show.playback, null);
  assert.deepEqual((await page.evaluate(() => window.tpv.getCollections())).playlists.every(list => list.name !== 'Friday Set'), true);
  const publicQueue = panel.getByRole('button',{name:'Add '+video.title+' to Queue',exact:true});
  await publicQueue.click({timeout:5000});
  await dialog.getByText(video.title, {exact:true}).waitFor({timeout:5000});
  await dialog.getByRole('combobox').first().selectOption('fixture-singer');
  await dialog.getByRole('button', {name:'Add to Queue',exact:true}).click();
  await dialog.waitFor({state:'hidden',timeout:5000});
  const after = await page.evaluate(() => window.tpv.getState());
  assert.equal(after.versions.find(row=>row.id===after.requests.at(-1).versionId)?.source?.videoId,video.youtubeId);
  assert.equal(after.playback,null);
  await panel.getByRole('button', {name:'Sign Out',exact:true}).click();
  await signIn(accountB.email);
  await panel.getByText(secondName, {exact:true}).waitFor();
  assert.equal(await panel.getByText(record.title, {exact:true}).count(),0);
  await panel.getByText(/No playlists yet/).waitFor();
  assert.deepEqual(issues, []);
  console.log('PASS actual desktop sign-in, account playlist creation, singer Favorites, compact layout, exact local and saved catalog queue entries, local playlist isolation and account switching.');
} catch (error) {
  console.error(error);
  throw error;
} finally {
  if (app) await app.close().catch(() => {});
  const resolved = await realpath(temporary);
  assert.equal(dirname(resolved), tempRoot);
  assert.ok(basename(resolved).startsWith('tpv-account-songbook-qa-'));
  await rm(resolved, { recursive: true, force: true, maxRetries: 8, retryDelay: 150 });
}
