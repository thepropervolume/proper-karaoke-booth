// Real host/display IPC with an isolated build/profile and synthetic providers.
// No real account, provider request, media download or existing show is accessed.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { mkdtemp, mkdir, realpath, writeFile, readFile, rename, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname, resolve, basename, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { waitForHostCondition } from './wait-for-host-condition.mjs';

const repo = await realpath(resolve(dirname(fileURLToPath(import.meta.url)), '..'));
const require = createRequire(join(repo, 'package.json')), { build } = require('esbuild');
const { _electron: electron } = require('playwright-core');
const { build: buildUi } = await import(pathToFileURL(require.resolve('vite')).href);
const temporaryRoot = await realpath(tmpdir()), temp = await mkdtemp(join(temporaryRoot, 'tpv-search-workspace-'));
const profile = join(temp, 'profile'), stage = join(temp, 'app');
await mkdir(profile); await mkdir(join(stage, 'main'), { recursive: true });
const canonicalProfile = await realpath(profile);
const screenshots = resolve(process.argv[2] ?? join(repo, 'release/qa/search-workspace'));
await mkdir(screenshots, { recursive: true });
const fixture = join(temp, 'PVOL-0428 - Synthetic Artist - Local Search Song.mp4'), logo = join(temp, 'synthetic-logo.png');
const secondDirectory = join(temp, 'Synth Pop');
await mkdir(secondDirectory);
const secondFixture = join(secondDirectory, 'A-002 - A Second Artist - Zulu Search Song.mp4');
const metadata = JSON.parse(await readFile(join(repo, 'package.json'), 'utf8'));
const community = Array.from({ length: 20 }, (_, index) => ({ artist: 'Synthetic Artist', title: `Community Search Song ${String(index).padStart(2, '0')}`,
  brandSlug: 'SyntheticBrand', brandCode: 'QA', youtubeId: `knqa${String(index).padStart(7, '0')}`, uploadDate: null }));
const artistEncore = { artist: 'Synthetic Artist', title: 'Late Night Encore', brandSlug: 'DifferentBrand', brandCode: 'DB', youtubeId: 'knqa0000088', uploadDate: null };
const brandEncore = { artist: 'Another Performer', title: 'Midnight Finale', brandSlug: 'SyntheticBrand', brandCode: 'QA', youtubeId: 'knqa0000089', uploadDate: null };
const youtube = Array.from({ length: 5 }, (_, index) => ({ provider: 'youtube', videoId: `ytqa${String(index).padStart(7, '0')}`,
  title: `YouTube Search Song ${index}`, artist: index === 4 ? null : 'Synthetic Artist', videoTitle: `Synthetic Artist - Search Song ${index} Karaoke`,
  watchUrl: `https://www.youtube.com/watch?v=ytqa${String(index).padStart(7, '0')}`, channelId: 'UC' + 'A'.repeat(22),
  channelHandle: '@synthetic-karaoke', channelName: 'Synthetic Karaoke', channelUrl: 'https://www.youtube.com/channel/UC' + 'A'.repeat(22),
  durationSeconds: 180, dateAdded: '2024-04-15', channelApproval: 'karaoke-hint', metadataSource: 'youtube-metadata' }));
const catalogs = ['partytyme', 'sunfly', 'stingray'].map(provider => ({ provider, label: provider, status: 'ok', message: '', songs: [
  { provider, id: 'synthetic-1', title: `${provider} Search Song`, artist: 'Synthetic Artist', durationSeconds: 180,
    language: 'en', webUrl: null, playbackAvailable: false },
] }));
const mocks = {
  auth: 'exports.authenticateKaraFunAccount=async()=>({sessionKey:"synthetic-search-session"});',
  youtube: `exports.YouTubeSearchService=class {async search(query){globalThis.searchWorkspaceQa.youtubeQueries.push(query);return {provider:'youtube',status:'ok',searchId:'synthetic-youtube-search',songs:${JSON.stringify(youtube)},counts:{examined:5,returned:5,invalid:0,duplicate:0,live:0,duration:0,notKaraoke:0,channelNotApproved:0,blockedChannel:0,blockedSong:0,restricted:0},message:'',qualityNote:''};}cancel(){}lookup(){return null;}};`,
  catalogs: `exports.lookupKaraFunCatalogDuets=async()=>new Map();exports.ProviderCatalogService=class {async status(){return ${JSON.stringify(catalogs)}.map(value=>({provider:value.provider,label:value.label,configured:true,searchAvailable:true,playbackAvailable:false,catalogMode:'public',message:'Synthetic catalog'}));}async search(){return ${JSON.stringify(catalogs)};}url(){return null;}};`,
};
let app, host;
const pageErrors = [];
try {
  for (const [file, color, seconds] of [[fixture, 'navy', 2], [secondFixture, 'maroon', 3]]) {
    const media = spawnSync('ffmpeg', ['-hide_banner', '-nostdin', '-v', 'error', '-f', 'lavfi', '-i', `color=c=${color}:s=320x180:r=10:d=${seconds}`,
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-an',
      ...(file === fixture ? ['-movflags', 'use_metadata_tags', '-metadata', 'CATALOGNUMBER=STUDIO-014'] : []), file], { windowsHide: true });
    assert.equal(media.status, 0, 'Synthetic local-media rehearsal needs FFmpeg.');
  }
  const image = spawnSync('ffmpeg', ['-hide_banner', '-nostdin', '-v', 'error', '-f', 'lavfi', '-i', 'color=c=0xd5167a:s=120x80', '-frames:v', '1', logo], { windowsHide: true });
  assert.equal(image.status, 0, 'Synthetic logo generation failed.');
  await build({ entryPoints: [join(repo, 'src/main/index.ts')], outfile: join(stage, 'main/index.cjs'), bundle: true,
    platform: 'node', format: 'cjs', target: 'node24', external: ['electron'], plugins: [{ name: 'synthetic-search-providers', setup(builder) {
      builder.onResolve({ filter: /(?:karafun-account-auth|provider-catalog-service|youtube-search)$/ }, args => {
        const name = args.path === './karafun-account-auth' ? 'auth' : /[\\/]src[\\/]main[\\/]index\.ts$/.test(args.importer) &&
          args.path === './provider-catalog-service' ? 'catalogs' : /[\\/]src[\\/]main[\\/]index\.ts$/.test(args.importer) && args.path === './youtube-search' ? 'youtube' : null;
        return name ? { path: name, namespace: 'tpv-search-qa' } : null;
      });
      builder.onLoad({ filter: /.*/, namespace: 'tpv-search-qa' }, args => ({ contents: mocks[args.path], loader: 'js' }));
    } }] });
  await build({ entryPoints: [join(repo, 'src/preload/index.ts')], outfile: join(stage, 'preload/index.cjs'), bundle: true,
    platform: 'node', format: 'cjs', target: 'node24', external: ['electron'] });
  await buildUi({ root: repo, configFile: join(repo, 'vite.config.mts'), build: { outDir: join(stage, 'ui'), emptyOutDir: true }, logLevel: 'warn' });
  const bootstrap = join(temp, 'bootstrap.cjs');
  await writeFile(join(profile, 'settings.json'), JSON.stringify({ appearance: 'day', sharedCatalogEnabled: true,
    metadataTemplates: ['${DJ Code}-${Track Number} - ${Artist} - ${Title}'],
    providerCatalogEnabled: true, showUnavailableSources: true, youtubeSearchEnabled: true, showDisplayLogo: false, masterVolume: 0,
    autoBumper: false, bumperOnLaunch: false, autoAdvance: false, localControlEnabled: false,
    singerDisplayFullscreen: false }));
  await writeFile(join(profile, 'catalog-connection.json'), JSON.stringify({ baseUrl: 'https://catalog.example.test', token: 'synthetic-catalog-read-token-123456789' }), { mode: 0o600 });
  await writeFile(bootstrap, `const {app,dialog,session,shell}=require('electron');const fs=require('node:fs');
app.setPath('userData',process.env.TPV_SEARCH_QA_PROFILE);app.setAppPath(process.env.TPV_SEARCH_QA_REPO);app.getVersion=()=>${JSON.stringify(metadata.version)};
if(fs.realpathSync(app.getPath('userData'))!==fs.realpathSync(process.env.TPV_SEARCH_QA_PROFILE))throw Error('Unsafe rehearsal profile');
globalThis.searchWorkspaceQa={unexpectedFetches:0,downloads:0,youtubeQueries:[],nextOpenFile:null,dialogs:[]};
dialog.showOpenDialog=async()=>{const file=searchWorkspaceQa.nextOpenFile;searchWorkspaceQa.nextOpenFile=null;return file?{canceled:false,filePaths:[file]}:{canceled:true,filePaths:[]};};
dialog.showMessageBox=async(_parent,value)=>{searchWorkspaceQa.dialogs.push(value?.message||'');return{response:0};};
shell.openExternal=async()=>{throw Error('External browsers are disabled in this rehearsal');};
globalThis.fetch=async(input,options)=>{const url=new URL(String(input));const xml=body=>new Response('<response status="ok">'+body+'</response>',{headers:{'Content-Type':'application/xml'}});
if(url.origin==='https://catalog.example.test'&&url.pathname==='/v1/catalog/tracks'){
  const artist=url.searchParams.get('artist'),brand=url.searchParams.get('brand'),query=url.searchParams.get('q');
  const catalog=${JSON.stringify(community)};
  const items=artist?[...catalog,${JSON.stringify(artistEncore)}].filter(item=>item.artist===artist):
    brand?[...catalog,${JSON.stringify(brandEncore)}].filter(item=>item.brandCode===brand||item.brandSlug===brand):
    catalog.filter(item=>[item.title,item.artist].some(value=>value.toLowerCase().includes(query.toLowerCase())));
  return new Response(JSON.stringify({items,nextCursor:null,metadata:{revision:'1',lastSuccess:null,lastAttempt:null}}),{headers:{'content-type':'application/json'}});
}
if(url.hostname==='api.karafun.com')switch(url.pathname){case'/session/info':return xml('<session/>');case'/search/top':return xml('<list><song id="6229"/></list>');case'/song/info':return xml('<song id="6229"><title>KaraFun Search Song</title><artist>Synthetic Artist</artist><len>180</len><explicit>0</explicit></song>');case'/song/request':searchWorkspaceQa.downloads++;throw Error('No media downloads are allowed in this rehearsal');}
searchWorkspaceQa.unexpectedFetches++;throw Error('Unexpected network request blocked');};
app.whenReady().then(()=>session.defaultSession.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*']},(_details,callback)=>callback({cancel:true})));
require(process.env.TPV_SEARCH_QA_ENTRY);`);
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('TPV_') && key !== 'ELECTRON_RUN_AS_NODE'));
  Object.assign(env, { TPV_SEARCH_QA_PROFILE: canonicalProfile, TPV_SEARCH_QA_REPO: repo, TPV_SEARCH_QA_ENTRY: join(stage, 'main/index.cjs'),
    APPDATA: join(temp, 'appdata'), LOCALAPPDATA: join(temp, 'localappdata'), XDG_CONFIG_HOME: join(temp, 'config'), XDG_DATA_HOME: join(temp, 'data') });
  const args = [bootstrap, `--user-data-dir=${canonicalProfile}`, '--mute-audio', '--disable-background-networking'];
  if (process.env.TPV_TEST_NO_SANDBOX === '1') args.push('--no-sandbox');
  const launch = async () => {
    app = await electron.launch({ executablePath: require('electron'), args, env, cwd: repo, timeout: 30000 });
    assert.equal(await realpath(await app.evaluate(({ app }) => app.getPath('userData'))), canonicalProfile);
    const deadline = performance.now() + 15000;
    do {
      host = app.windows().find(page => page.url().replaceAll('\\', '/').includes('/src/renderer/index.html'));
      if (!host) await new Promise(resolve => setTimeout(resolve, 30));
    } while (!host && performance.now() < deadline);
    assert.ok(host, 'Select the host by its renderer URL, not the first (possibly hidden singer) window.');
    host.on('pageerror', error => pageErrors.push(error.message));
    await host.waitForFunction(() => !!window.tpv?.getSettings);
  };
  await launch();
  await waitForHostCondition(host, async () => (await window.tpv.getState()).playback === null);
  const search = host.getByRole('searchbox', { name: 'Search library', exact: true });
  const missingReview = host.getByRole('button', { name: 'Review Missing Files', exact: true });
  assert.equal(await missingReview.count(), 0);
  await host.getByRole('combobox', { name: 'Sort songs', exact: true }).waitFor();
  assert.equal(await host.getByRole('combobox', { name: 'Sort songs', exact: true }).inputValue(), 'date-desc');
  assert.equal(await host.getByRole('button', { name: 'Remove Folder...', exact: true }).count(), 0);
  const toolbar = host.getByRole('group', { name: 'Song Library controls', exact: true });
  const bounds = await toolbar.locator('select, button').evaluateAll(nodes => nodes
    .filter(node => node.getBoundingClientRect().width)
    .map(node => ({ top: node.getBoundingClientRect().top, height: node.getBoundingClientRect().height })));
  assert.ok(bounds.length >= 5);
  assert.ok(bounds.every(box => Math.abs(box.height - bounds[0].height) <= 1), 'Toolbar controls share one height.');
  for (const section of ['Sources', 'Singers', 'Collections']) {
    await host.getByRole('button', { name: section, exact: true }).click();
    assert.equal(await search.isVisible(), true, `Global search must stay visible in ${section}.`);
    if (section === 'Collections') {
      const layout = await host.locator('.collections-nav').evaluate(nav => {
        const buttons = [...nav.querySelectorAll('button')].map(button => ({ rect: button.getBoundingClientRect().toJSON(), radius: getComputedStyle(button).borderRadius }));
        return { gap: parseFloat(getComputedStyle(nav).columnGap), buttons };
      });
      assert.ok(layout.gap >= 6, 'Collection navigation needs visible space between buttons.');
      assert.ok(layout.buttons.every(button => button.rect.height >= 30 && parseFloat(button.radius) <= 4), 'Collection buttons remain accessible and use compact corners.');
      assert.equal(await host.getByRole('searchbox', { name: 'Find a playlist', exact: true }).isVisible(), true, 'Playlists provide a visible search field.');
      const picker = await host.locator('.playlist-browser__list').evaluate(list => {
        const probe = list.cloneNode(false);
        probe.style.width = '260px';
        for (let i = 0; i < 2; i++) { const button = document.createElement('button'); button.className = 'playlist-browser__item'; button.textContent = `Playlist ${i}`; probe.append(button); }
        list.after(probe);
        const parent = probe.getBoundingClientRect(), boxes = [...probe.children].map(child => child.getBoundingClientRect());
        const result = { gap: parseFloat(getComputedStyle(probe).gap), fits: boxes.every(box => box.right <= parent.right + 1 && box.height >= 42) };
        probe.remove(); return result;
      });
      assert.ok(picker.gap >= 8 && picker.fits, 'Playlist buttons need spaced, accessible targets even in a narrow picker.');
    }
    await host.keyboard.press('Control+f');
    assert.equal(await search.evaluate(node => document.activeElement === node), true);
    assert.equal(await host.getByRole('button', { name: 'Library', exact: true }).getAttribute('aria-current'), 'page');
  }
  await host.getByRole('button', { name: 'Preferences', exact: true }).click();
  const preferences = host.getByRole('dialog', { name: 'Preferences', exact: true }); await preferences.waitFor();
  await host.keyboard.press('Control+f');
  assert.equal(await preferences.getByRole('searchbox', { name: 'Search preferences', exact: true })
    .evaluate(node => document.activeElement === node), true);
  await preferences.locator('summary').filter({ hasText: /^Library & Sources$/ }).click();
  await preferences.getByRole('checkbox', { name: 'Show Karaoke Nerds in search', exact: true }).waitFor();
  await preferences.getByRole('checkbox', { name: 'Show YouTube in search', exact: true }).waitFor();
  await preferences.getByRole('checkbox', { name: 'Show KaraFun in search', exact: true }).uncheck();
  assert.equal(await preferences.locator('.settings-groups > details > summary').last().innerText(), 'Advanced Settings');
  await preferences.getByRole('button', { name: 'Save preferences', exact: true }).click();
  await preferences.waitFor({ state: 'hidden' });

  await app.evaluate(({ dialog }, fixture) => { globalThis.searchWorkspaceQa.nextOpenFile = fixture; }, fixture);
  await host.getByRole('button', { name: 'Import Songs', exact: true }).click();
  await waitForHostCondition(host, async () => (await window.tpv.getState()).versions.length === 1);
  await app.evaluate(({ dialog }, fixture) => { globalThis.searchWorkspaceQa.nextOpenFile = fixture; }, secondFixture);
  await host.getByRole('button', { name: 'Manage library files and folders', exact: true }).click();
  const manager = host.getByRole('dialog', { name: 'Manage Library Files and Folders', exact: true });
  await manager.getByRole('list', { name: 'Imported songs' }).getByText('Local Search Song', { exact: true }).waitFor();
  await manager.getByRole('button', { name: 'Add Files…', exact: true }).click();
  await manager.getByRole('list', { name: 'Imported songs' }).getByText('Zulu Search Song', { exact: true }).waitFor();
  await manager.getByRole('button', { name: 'Folders (2)', exact: true }).click();
  await manager.getByRole('list', { name: 'Source folders' }).getByText(secondDirectory, { exact: true }).waitFor();
  await manager.getByRole('button', { name: 'Close', exact: true }).click();
  assert.equal(await missingReview.count(), 0);
  await host.getByRole('button', { name: 'Preferences', exact: true }).click();
  const preferencesSearch = preferences.getByRole('searchbox', { name: 'Search preferences', exact: true });
  await preferencesSearch.fill('Latest Tracks');
  const latestTrackDays = preferences.getByLabel('Days a track stays new');
  const savedDays = await latestTrackDays.inputValue();
  const draftDays = String(Number(savedDays) + 1);
  await latestTrackDays.fill(draftDays);
  await preferencesSearch.fill('filename template');
  const patterns = preferences.locator('textarea').filter({ visible: true });
  const savedPatterns = await patterns.inputValue();
  const genrePattern = '${Genre}/${DJ Code}-${Track Number} - ${Artist} - ${Track Name}';
  await patterns.fill(genrePattern + '\n' + savedPatterns);
  const metadataPreview = preferences.getByRole('button', { name: 'Preview filename metadata changes', exact: true });
  await preferences.getByText('Save the metadata patterns before previewing changes to imported songs.').waitFor();
  assert.equal(await metadataPreview.isDisabled(), true);
  await preferences.getByRole('button', { name: 'Save metadata patterns', exact: true }).click();
  await preferences.getByText('Metadata patterns saved.', { exact: true }).waitFor();
  assert.equal(await preferences.isVisible(), true);
  const afterPatternSave = await host.evaluate(async () => (await window.tpv.getSettings()).settings);
  assert.equal(afterPatternSave.metadataTemplates[0], genrePattern);
  assert.equal(afterPatternSave.latestTrackDays, Number(savedDays));
  await metadataPreview.click();
  const metadataTable = preferences.getByRole('table');
  await metadataTable.getByRole('row').filter({ hasText: /Genre.*Synth Pop.*Changed/ }).waitFor();
  await metadataTable.getByRole('checkbox', { name: /Update .*Zulu Search Song/ }).check();
  await preferences.getByRole('button', { name: 'Apply 1 selected', exact: true }).click();
  await preferences.getByText('1 song updated.', { exact: true }).waitFor();
  const updatedVersion = await host.evaluate(async () =>
    (await window.tpv.getState()).versions.find(item => item.title === 'Zulu Search Song'));
  assert.deepEqual(updatedVersion.metadataFields, [{ name: 'Genre', value: 'Synth Pop' }]);
  await preferencesSearch.fill('Latest Tracks');
  assert.equal(await latestTrackDays.inputValue(), draftDays);
  await preferences.getByRole('button', { name: 'Cancel', exact: true }).click();
  await preferences.waitFor({ state: 'hidden' });
  const songs = host.getByRole('listbox', { name: 'Songs', exact: true });
  assert.equal(await songs.getByRole('option').count(), 0, 'Unfiltered library stays blank until the host searches or selects a source.');
  const sourceFilter = host.getByRole('button', { name: 'Filter Sources', exact: true });
  const sourceOptions = host.getByRole('group', { name: 'Filter Sources', exact: true });
  await sourceFilter.click();
  await sourceOptions.getByText('Drag sources to set their priority.', { exact: true }).waitFor();
  await host.keyboard.press('Escape');
  assert.equal(await host.getByRole('tooltip').count(), 0);
  await sourceFilter.click();
  await sourceOptions.getByRole('button', { name: 'Reorder Filesystem', exact: true }).press('ArrowDown');
  await host.waitForFunction(async () => (await window.tpv.getSettings()).settings.librarySourceOrder[0] !== 'local');
  await sourceOptions.getByRole('button', { name: 'Reset to Default', exact: true }).click();
  await host.waitForFunction(async () => (await window.tpv.getSettings()).settings.librarySourceOrder[0] === 'local');
  await sourceOptions.getByRole('checkbox', { name: 'Filesystem', exact: true }).click();
  await songs.getByText('Local Search Song', { exact: true }).waitFor();
  assert.equal(await songs.getByRole('option').count(), 2);
  assert.deepEqual(JSON.parse(await readFile(join(profile, 'settings.json'), 'utf8')).librarySourceFilters, ['local']);
  await sourceOptions.getByRole('button', { name: 'Show all Sources', exact: true }).click();
  await songs.getByText('Local Search Song', { exact: true }).waitFor({ state: 'detached' });
  await host.keyboard.press('Escape');
  const saved = await host.evaluate(() => window.tpv.addYouTube({ url: 'knqa0000000', title: 'Saved Metadata Override', artist: 'Synthetic Artist', brandSlug: 'SyntheticBrand' }));
  assert.equal(saved.ok, true);
  await host.getByRole('button', { name: 'Sources', exact: true }).click();
  await host.getByRole('button', { name: 'Sign In to KaraFun', exact: true }).click();
  await waitForHostCondition(host, async () => (await window.tpv.karaFun.status()).state === 'connected');
  await waitForHostCondition(host, async () => (await window.tpv.getSettings()).settings.sourceVisibility.karafun);
  await host.keyboard.press('Control+f'); await search.fill('Search');
  await songs.getByText('KaraFun Search Song', { exact: true }).waitFor();
  await songs.getByText('YouTube Search Song 0', { exact: true }).waitFor();
  await songs.getByText('Community Search Song 01', { exact: true }).waitFor();
  await songs.getByText('Saved Metadata Override', { exact: true }).waitFor();
  assert.equal(await songs.getByText('Community Search Song 00', { exact: true }).count(), 0, 'Stored host metadata must win over exact catalog duplicates.');
  const headers = host.locator('.song-list__columns .song-column-label');
  assert.deepEqual(await headers.allTextContents(), ['Name / Title', 'Artist', 'Duration', 'Source', 'DJ Code', 'Brand', 'Date Added']);
  const localRows = songs.locator('[data-provider="local"]');
  const localRow = localRows.filter({ hasText: 'Local Search Song' });
  await localRow.getByText('0:02', { exact: true }).waitFor();
  assert.equal(await localRow.locator('[data-field="source"]').textContent(), 'Filesystem');
  assert.equal(await songs.getByText('YouTube Search Song 4', { exact: true }).count(), 0);
  const sourceBadges = await songs.locator('.song-option__source').evaluateAll(badges => badges.map(badge => ({
    provider: badge.closest('[data-provider]').dataset.provider,
    label: badge.textContent,
    ink: getComputedStyle(badge).backgroundColor,
    rowInk: getComputedStyle(badge.closest('[data-provider]')).borderLeftColor,
  })));
  assert.ok(sourceBadges.length > 4);
  assert.ok(sourceBadges.every(badge => badge.ink === badge.rowInk));
  assert.ok(sourceBadges.some(badge => badge.provider === 'youtube' && badge.label === 'YouTube' && badge.ink === 'rgb(48, 7, 13)'));
  await localRow.locator('[data-field="code"]').filter({ hasText: /^STUDIO$/ }).waitFor();
  await localRows.filter({ hasText: 'Zulu Search Song' }).getByText('A', { exact: true }).waitFor();
  await localRow.locator('[data-field="date"]').getByText(/\S/).waitFor();
  assert.match(await localRows.first().textContent(), /Zulu Search Song/, 'Newest imports go first when Date Added ties.');
  await songs.locator('[data-provider="karaokenerds"]').filter({ hasText: 'Community Search Song 01' }).getByText('QA', { exact: true }).waitFor();
  await songs.locator('[data-provider="karafun"]').first().getByText('KV', { exact: true }).waitFor();
  const freshKaraFun = songs.locator('[data-provider="karafun"]').filter({ hasText: 'KaraFun Search Song' });
  await freshKaraFun.getByRole('button', { name: 'Browse songs from KV', exact: true }).click();
  await host.getByText('Brand · KaraFun', { exact: true }).waitFor();
  assert.equal(await search.inputValue(), '');
  await freshKaraFun.getByText('KaraFun Search Song', { exact: true }).waitFor();
  await freshKaraFun.click({ button: 'right' });
  assert.equal(await host.getByRole('menuitem', { name: 'Play Song Now', exact: true }).isEnabled(), true);
  await host.keyboard.press('Escape');
  const filter = host.getByRole('combobox', { name: 'Filter songs', exact: true });
  for (const value of ['clean', 'explicit', 'unrated', 'uncertain', 'review', 'missing-artist', 'duets']) {
    await filter.selectOption(value);
    await freshKaraFun.waitFor({ state: 'detached' });
    assert.equal(await search.inputValue(), '', 'Filtering keeps the current browse.');
    await filter.selectOption('all');
    await freshKaraFun.waitFor();
  }
  await search.click();
  await search.fill('Search Song');
  await search.fill('Search');
  const communityRow = songs.locator('[data-provider="karaokenerds"]').filter({ hasText: 'Community Search Song 01' });
  await communityRow.waitFor();
  assert.equal(await songs.locator('[data-provider="sunfly"], [data-provider="stingray"], [data-provider="partytyme"]').count(), 0);
  await communityRow.getByRole('button', { name: 'Browse songs from QA', exact: true }).click();
  await host.getByText('Brand · SyntheticBrand', { exact: true }).waitFor();
  assert.equal(await search.inputValue(), '');
  await communityRow.getByText('Community Search Song 01', { exact: true }).waitFor();
  await songs.getByText('Midnight Finale', { exact: true }).waitFor();
  assert.equal(await songs.getByText('Late Night Encore', { exact: true }).count(), 0);
  const reset = host.getByRole('button', { name: 'Reset search, filters and sort', exact: true });
  await reset.hover();
  await host.getByRole('tooltip').getByText('Reset all search terms and filters.', { exact: true }).waitFor();
  await reset.click();
  assert.equal(await search.inputValue(), '');
  await search.fill('Search');
  await communityRow.getByRole('button', { name: 'Browse songs from SyntheticBrand', exact: true }).click();
  await host.getByText('Brand · SyntheticBrand', { exact: true }).waitFor();
  assert.equal(await search.inputValue(), '');
  await songs.getByText('Midnight Finale', { exact: true }).waitFor();
  await search.fill('Local Search Song');
  await host.getByRole('combobox', { name: 'Filter songs', exact: true }).selectOption('unrated');
  await sourceFilter.click();
  await sourceOptions.getByRole('checkbox', { name: 'Filesystem', exact: true }).click();
  await host.keyboard.press('Escape');
  await localRow.getByRole('button', { name: 'Browse songs by Synthetic Artist', exact: true }).click();
  await host.getByText('Artist · Synthetic Artist', { exact: true }).waitFor();
  assert.equal(await search.inputValue(), '');
  assert.equal(await host.getByRole('combobox', { name: 'Filter songs', exact: true }).inputValue(), 'all');
  await songs.getByText('Late Night Encore', { exact: true }).waitFor();
  await freshKaraFun.getByText('KaraFun Search Song', { exact: true }).waitFor();
  assert.equal(await songs.getByText('Midnight Finale', { exact: true }).count(), 0);
  assert.equal(await songs.getByText('Zulu Search Song', { exact: true }).count(), 0);
  await sourceFilter.click();
  await sourceOptions.getByRole('checkbox', { name: 'Karaoke Nerds', exact: true }).click();
  await localRow.waitFor({ state: 'detached' });
  await host.keyboard.press('Escape');
  await search.fill('Search');
  await songs.getByText('Local Search Song', { exact: true }).waitFor();
  assert.deepEqual(JSON.parse(await readFile(join(profile, 'settings.json'), 'utf8')).librarySourceFilters, ['local']);
  assert.equal(await communityRow.count(), 0);
  await reset.click();
  await search.fill('Community Search Song 01');
  await communityRow.click({ button: 'right' });
  await host.getByRole('menuitem', { name: 'From the Same Brand', exact: true }).click();
  assert.equal(await search.inputValue(), '');
  await songs.getByText('Midnight Finale', { exact: true }).waitFor();
  await search.fill('Community Search Song 01');
  await communityRow.click({ button: 'right' });
  await host.getByRole('menuitem', { name: 'From the Same Artist', exact: true }).click();
  assert.equal(await search.inputValue(), '');
  await songs.getByText('Late Night Encore', { exact: true }).waitFor();
  await reset.click();
  await search.fill('Search');
  await songs.getByText('KaraFun Search Song', { exact: true }).waitFor();
  const titleHeader = host.locator('[data-sort-field="title"]');
  await titleHeader.click();
  assert.equal(await titleHeader.getAttribute('data-direction'), 'asc');
  assert.equal(await songs.locator('.song-option__title strong').first().textContent(), 'Community Search Song 01');
  await titleHeader.click();
  assert.equal(await titleHeader.getAttribute('data-direction'), 'desc');
  assert.equal(await songs.locator('.song-option__title strong').first().textContent(), 'Zulu Search Song');
  await titleHeader.click();
  assert.equal(await titleHeader.getAttribute('data-direction'), 'off');
  assert.equal(await songs.locator('.song-option__title strong').first().textContent(), 'Local Search Song');
  const sort = host.getByRole('combobox', { name: 'Sort songs', exact: true });
  await sort.selectOption('filename-asc');
  assert.equal(await songs.locator('.song-option__title strong').first().textContent(), 'Zulu Search Song');
  await sort.selectOption('filename-desc');
  assert.equal(await songs.locator('.song-option__title strong').first().textContent(), 'Local Search Song');
  const durationHeader = host.locator('[data-sort-field="duration"]');
  await durationHeader.click();
  assert.equal(await songs.locator('.song-option__title strong').first().textContent(), 'Local Search Song');
  assert.equal(await songs.locator('.song-option__title strong').nth(1).textContent(), 'Zulu Search Song');
  await sort.selectOption('import-oldest');
  await sourceFilter.click();
  await sourceOptions.getByRole('checkbox', { name: 'YouTube', exact: true }).click();
  await songs.getByText('YouTube Search Song 0', { exact: true }).waitFor();
  await sourceOptions.getByRole('checkbox', { name: 'Filesystem', exact: true }).click();
  await songs.getByText('Local Search Song', { exact: true }).waitFor();
  assert.equal(await songs.locator('[data-provider]:not([data-provider="youtube"]):not([data-provider="local"])').count(), 0);
  assert.deepEqual(JSON.parse(await readFile(join(profile, 'settings.json'), 'utf8')).librarySourceFilters, ['local', 'youtube']);
  const youtubeRow = songs.locator('[data-provider="youtube"]').first();
  assert.equal(await youtubeRow.locator('[data-field="source"]').textContent(), 'YouTube');
  assert.ok(await youtubeRow.locator('[data-field="date"]').textContent());
  await sourceOptions.getByRole('button', { name: 'Show all Sources', exact: true }).click();
  await host.keyboard.press('Escape');
  await songs.getByText('KaraFun Search Song', { exact: true }).waitFor();
  const columns = host.getByRole('group', { name: 'Choose result columns', exact: true });
  await titleHeader.click({ button: 'right' });
  await columns.getByRole('checkbox', { name: 'Genre', exact: true }).click();
  await songs.locator('[data-field="custom:genre"]').filter({ hasText: 'Synth Pop' }).waitFor();
  await waitForHostCondition(host, async () => (await window.tpv.getSettings()).settings.libraryResultFields.includes('custom:genre'));
  await columns.getByRole('checkbox', { name: 'Duration', exact: true }).click();
  await waitForHostCondition(host, async () => !(await window.tpv.getSettings()).settings.libraryResultFields.includes('duration'));
  await host.keyboard.press('Escape');
  await columns.waitFor({ state: 'hidden' });
  await host.getByRole('button', { name: 'Choose result columns', exact: true }).click();
  await columns.getByRole('button', { name: 'Restore Defaults', exact: true }).click();
  await waitForHostCondition(host, async () => (await window.tpv.getSettings()).settings.libraryResultFields.includes('duration'));
  await host.keyboard.press('Escape');
  const colors = { local: 'rgb(96, 28, 233)', karafun: 'rgb(213, 22, 122)', karaokenerds: 'rgb(0, 123, 255)', youtube: 'rgb(48, 7, 13)' };
  for (const [provider, color] of Object.entries(colors)) {
    const row = songs.locator(`[data-provider="${provider}"]`).first(); await row.waitFor();
    const actual = await row.evaluate(node => ({ color: getComputedStyle(node).borderLeftColor, width: parseFloat(getComputedStyle(node).borderLeftWidth) }));
    assert.equal(actual.color, color); assert.ok(actual.width >= 2 && actual.width <= 3, `${provider} border: ${JSON.stringify(actual)}`);
  }
  const compact = await songs.locator('[data-provider="local"]').first().evaluate(node => {
    const style = getComputedStyle(node);
    return { height: node.getBoundingClientRect().height, radius: style.borderRadius };
  });
  assert.ok(compact.height >= 34 && compact.height <= 50 && parseFloat(compact.radius) === 0, `Song results must be compact, accessible flat rows: ${JSON.stringify(compact)}`);
  for (const provider of Object.keys(colors)) {
    const row = songs.locator(`[data-provider="${provider}"]`).first(); await row.scrollIntoViewIfNeeded(); await row.click({ button: 'right' });
    const menu = host.getByRole('menu').filter({ has: host.getByRole('menuitem', { name: 'Add to Queue', exact: true }) });
    await menu.waitFor();
    const menuBox = await menu.evaluate(node => ({ top: node.getBoundingClientRect().top, bottom: node.getBoundingClientRect().bottom, viewport: innerHeight }));
    assert.ok(menuBox.top >= 0 && menuBox.bottom <= menuBox.viewport + 1, `The ${provider} context menu must fit the viewport: ${JSON.stringify(menuBox)}`);
    assert.equal(await menu.getByRole('menuitem', { name: 'Add to Queue', exact: true }).isEnabled(), true);
    assert.equal(await menu.getByRole('menuitem', { name: 'Edit Metadata', exact: true }).isEnabled(), ['local'].includes(provider) || provider === 'karaokenerds' && await row.getByText('Saved Metadata Override', { exact: true }).count() === 1);
    await menu.getByRole('menuitem', { name: 'Add to Queue', exact: true }).click();
    const request = host.getByRole('dialog', { name: 'Add to Queue', exact: true }); await request.waitFor();
    await request.getByRole('button', { name: 'Cancel', exact: true }).click(); await request.waitFor({ state: 'hidden' });
  }
  const karaFunRow = songs.locator('[data-provider="karafun"]').first();
  await karaFunRow.scrollIntoViewIfNeeded(); await karaFunRow.click({ button: 'right' });
  await host.screenshot({ path: join(screenshots, 'unified-karafun-context-menu.png') });
  await host.keyboard.press('Control+f');
  assert.equal(await karaFunRow.getByRole('button', { name: /^Rate / }).count(), 0);
  await karaFunRow.getByRole('button', { name: 'Star KaraFun Search Song in KJ Picks', exact: true }).click();
  await karaFunRow.getByRole('button', { name: 'Remove KaraFun Search Song from KJ Picks', pressed: true }).waitFor();
  const savedPick = await host.evaluate(async () => {
    const state = await window.tpv.getState();
    const version = state.versions.find(song => song.source?.provider === 'karafun');
    return { source: version?.source, queued: state.requests.length, onPlaylist: (await window.tpv.getCollections()).items
      .some(item => item.playlistId === 'kj-picks' && item.versionId === version?.id) };
  });
  assert.deepEqual(savedPick, { source: { provider: 'karafun', catalog: 'catalog', songId: '6229' }, queued: 0, onPlaylist: true });
  await host.locator('.library-results').evaluate(node => { node.scrollTop = 0; });
  const geometry = await host.evaluate(() => {
    const results = document.querySelector('.library-results').getBoundingClientRect(), workspace = document.querySelector('.main-panel').getBoundingClientRect();
    const transport = document.querySelector('.transport').getBoundingClientRect();
    return { results: results.height, workspace: workspace.height, transportTop: transport.top, transportBottom: transport.bottom, viewport: innerHeight, page: document.documentElement.scrollHeight };
  });
  const geometryProblems = [];
  if (geometry.results < geometry.workspace * .4) geometryProblems.push(`Search results must dominate the workspace: ${JSON.stringify(geometry)}`);
  if (!(geometry.transportTop >= 0 && geometry.transportBottom <= geometry.viewport + 1 && geometry.page <= geometry.viewport + 1)) geometryProblems.push(`Transport must fit: ${JSON.stringify(geometry)}`);
  await host.mouse.move(5, 5);
  await host.screenshot({ path: join(screenshots, 'search-workspace-day.png') });
  const previousPreviewImage = await host.getByAltText('Live singer display preview', { exact: true }).getAttribute('src');

  await host.getByRole('button', { name: 'Preferences', exact: true }).click(); await preferences.waitFor();
  await preferences.locator('summary').filter({ hasText: /^Displays$/ }).click();
  const showLogo = preferences.getByLabel('Show custom logo', { exact: true }); assert.equal(await showLogo.isChecked(), false);
  await app.evaluate((_electron, file) => { globalThis.searchWorkspaceQa.nextOpenFile = file; }, logo);
  await preferences.getByRole('button', { name: 'Choose Logo…', exact: true }).click();
  const preview = preferences.getByAltText('Selected singer display logo', { exact: true }); await preview.waitFor();
  assert.match(await preview.getAttribute('src'), /^data:image\/png;base64,/);
  assert.equal(await showLogo.isChecked(), false, 'Choosing a logo still previews it while display visibility is disabled.');
  await preferences.getByRole('button', { name: 'Remove Logo', exact: true }).click(); await preview.waitFor({ state: 'hidden' });
  await app.evaluate((_electron, file) => { globalThis.searchWorkspaceQa.nextOpenFile = file; }, logo);
  await preferences.getByRole('button', { name: 'Choose Logo…', exact: true }).click(); await preview.waitFor();
  await preview.scrollIntoViewIfNeeded(); await preferences.screenshot({ path: join(screenshots, 'logo-preview-settings.png') });
  await preferences.getByLabel('Booth Name', { exact: true }).fill('Synthetic Search Booth');
  const size = preferences.getByRole('slider', { name: 'Logo Size', exact: true });
  await size.focus(); await size.press('Home'); for (let index = 0; index < 65; index++) await size.press('ArrowRight');
  await showLogo.check();
  await preferences.getByLabel('Show scrolling banner', { exact: true }).check();
  await preferences.getByLabel('Banner Message', { exact: true }).fill('Welcome, synthetic singers!');
  await preferences.getByLabel('Banner Position', { exact: true }).selectOption('top');
  const expiry = new Date(Date.now() + 3_600_000); expiry.setSeconds(0, 0);
  const localTime = new Date(expiry.getTime() - expiry.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
  await preferences.getByLabel('Banner Stop Time', { exact: true }).fill(localTime);
  await preferences.screenshot({ path: join(screenshots, 'singer-branding-settings.png') });
  await preferences.getByRole('button', { name: 'Save preferences', exact: true }).click(); await preferences.waitFor({ state: 'hidden' });
  const settings = (await host.evaluate(() => window.tpv.getSettings())).settings;
  assert.equal(settings.boothName, 'Synthetic Search Booth'); assert.equal(settings.displayLogoSize, 75);
  assert.equal(settings.bannerText, 'Welcome, synthetic singers!'); assert.equal(settings.bannerPosition, 'top');
  assert.equal(Date.parse(settings.bannerExpiresAt), expiry.getTime(), 'Local banner time must persist as the same UTC instant.');
  await host.waitForFunction(() => document.querySelector('.topbar__identity h1')?.textContent === 'Synthetic Search Booth');
  await host.waitForFunction(previous => document.querySelector('img[alt="Live singer display preview"]')?.getAttribute('src') !== previous, previousPreviewImage);
  await waitForHostCondition(host, async () => !!await window.tpv.singerScreens.preview());
  const windows = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map(window => ({ url: window.webContents.getURL(), visible: window.isVisible() })));
  const display = windows.find(window => window.url.replaceAll('\\', '/').includes('/src/display/index.html'));
  assert.ok(display); assert.equal(display.visible, false, 'The preview must render without a visible singer window.');
  const singer = app.windows().find(page => page.url().replaceAll('\\', '/').includes('/src/display/index.html'));
  assert.ok(singer); await singer.locator('#idle-booth-name').filter({ hasText: 'Synthetic Search Booth' }).waitFor({ state: 'attached' });
  assert.equal(await singer.locator('#booth-banner-text').textContent(), 'Welcome, synthetic singers!');
  assert.equal(await singer.locator('#booth-banner').getAttribute('data-position'), 'top');
  const brandingState = await singer.evaluate(() => ({ logoWidth: getComputedStyle(document.querySelector('#idle-logo')).width,
    bannerVisible: !document.querySelector('#booth-banner').hidden }));
  assert.equal(brandingState.bannerVisible, true); assert.ok(parseFloat(brandingState.logoWidth) > 500, 'A 75vw logo must exceed the old 500px cap on this display.');
  await host.evaluate(() => window.tpv.saveSettings({ appearance: 'night' }));
  await host.waitForFunction(() => document.documentElement.dataset.theme === 'night');
  await host.mouse.move(5, 5);
  await host.screenshot({ path: join(screenshots, 'search-workspace-night.png') });
  const state = await host.evaluate(() => window.tpv.getState()); assert.equal(state.requests.length, 0); assert.equal(state.playback, null);
  const counters = await app.evaluate(() => ({ unexpectedFetches: searchWorkspaceQa.unexpectedFetches, downloads: searchWorkspaceQa.downloads }));
  assert.deepEqual(counters, { unexpectedFetches: 0, downloads: 0 }); assert.deepEqual(pageErrors, []);
  assert.deepEqual(geometryProblems, []);
  await host.getByRole('button', { name: 'Preferences', exact: true }).click();
  await preferences.locator('summary').filter({ hasText: /^Library & Sources$/ }).click();
  await preferences.getByRole('combobox', { name: 'Default song sort', exact: true }).selectOption('artist-asc');
  await preferences.getByRole('button', { name: 'Save preferences', exact: true }).click();
  await preferences.waitFor({ state: 'hidden' });
  assert.equal(await sort.inputValue(), 'artist-asc');
  await host.evaluate(() => window.tpv.saveSettings({ librarySourceFilters: ['local', 'karaokenerds'] }));
  await app.close();
  await launch();
  const restoredSongs = host.getByRole('listbox', { name: 'Songs', exact: true });
  await restoredSongs.getByText('Local Search Song', { exact: true }).waitFor();
  await restoredSongs.getByText('Saved Metadata Override', { exact: true }).waitFor();
  assert.equal(await restoredSongs.getByRole('option').count(), 3);
  assert.equal(await host.getByRole('searchbox', { name: 'Search library', exact: true }).inputValue(), '');
  const restoredSettings = (await host.evaluate(() => window.tpv.getSettings())).settings;
  assert.deepEqual(restoredSettings.librarySourceFilters, ['local', 'karaokenerds']);
  assert.equal(restoredSettings.libraryDefaultSort, 'artist-asc');
  assert.equal(await host.getByRole('combobox', { name: 'Sort songs', exact: true }).inputValue(), 'artist-asc');
  await host.getByRole('button', { name: 'Manage library files and folders', exact: true }).click();
  const restoredManager = host.getByRole('dialog', { name: 'Manage Library Files and Folders', exact: true });
  await restoredManager.getByRole('button', { name: 'Folders (2)', exact: true }).click();
  await restoredManager.getByRole('button', { name: `Remove folder ${secondDirectory} from library`, exact: true }).click();
  await restoredManager.getByText('1 song removed from the library. Files were kept.', { exact: true }).waitFor();
  assert.ok((await readFile(secondFixture)).length > 0, 'Removing a folder keeps its original files.');
  await restoredManager.getByRole('button', { name: 'Close', exact: true }).click();
  await rename(fixture, fixture + '.moved');
  await host.getByRole('button', { name: 'Sources', exact: true }).click();
  await host.getByRole('button', { name: 'Library', exact: true }).click();
  await host.getByRole('button', { name: 'Review Missing Files', exact: true }).waitFor();
  assert.deepEqual(pageErrors, []);
  console.log(`PASS ${metadata.version}: global search, unified providers, source activation, artist and brand browsing, column sorting, multiple sources restored on restart, KaraFun KJ Picks, fixed transport, branding and hidden singer preview. Screenshots: ${screenshots}`);
} catch (error) {
  if (host) { await host.screenshot({ path: join(screenshots, 'failure.png') }).catch(() => {}); console.error((await host.locator('body').ariaSnapshot().catch(() => '')).slice(-12000)); }
  throw error;
} finally {
  if (app) await app.close().catch(() => {});
  const actual = await realpath(temp);
  if (dirname(actual) !== temporaryRoot || !actual.startsWith(temporaryRoot + sep) || !basename(actual).startsWith('tpv-search-workspace-')) throw Error('Unsafe search rehearsal cleanup path.');
  await rm(actual, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
