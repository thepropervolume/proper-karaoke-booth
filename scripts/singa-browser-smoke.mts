// Run after npm run build: node --import tsx scripts/singa-browser-smoke.mts
// Validates legacy turn recovery in a disposable offline Electron profile. Requires FFmpeg on PATH.
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, realpath, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, dirname, sep } from 'node:path';
import { execFileSync } from 'node:child_process';
import electronPath from 'electron';
import { _electron as electron } from 'playwright-core';
import { applyCommand, createInitialState, type Command } from '../src/domain';
import { DEFAULT_SETTINGS, parseSettings } from '../src/domain/settings';
import { Store } from '../src/main/store';
import { fingerprintMedia } from '../src/main/media-verification';
import { waitForHostWindow } from './wait-for-host-window.mjs';
import { waitForHostCondition } from './wait-for-host-condition.mjs';

const repo = await realpath('.');
const out = resolve('release/singa-qa');
await mkdir(out, { recursive: true });
const scratch = await realpath(tmpdir());
const temp = await mkdtemp(join(scratch, 'tpv-singa-ui-'));
const profile = join(temp, 'profile');
await mkdir(profile);
const track = join(temp, 'local-qa.mp4');
const songUrl = 'https://singa.com/en/artists/sample-artist/signal-check/abc12/';
const title = 'Signal Check';
const artist = 'Sample Artist';
const transcript: string[] = [];
const record = (msg: string) => { console.log(msg); transcript.push(msg); };
let app;
let phase = 'fixture';
try {
  execFileSync('ffmpeg',['-v','error','-y','-f','lavfi','-i','color=c=blue:s=640x360:r=25','-f','lavfi','-i','anullsrc=r=44100:cl=stereo','-t','4','-c:v','libx264','-pix_fmt','yuv420p','-c:a','aac','-movflags','+faststart',track], {windowsHide:true, timeout:20000});
  const settings = parseSettings({ ...DEFAULT_SETTINGS, hostHandle:'singa-qa', hostSetupPending:false, desktopUpdateMode:'off',
    appearance:'night', accentColor:'purple', masterVolume:0, sharedCatalogEnabled:false, providerCatalogEnabled:false, mobileRoomDiscovery:false,
    sourceVisibility: { ...DEFAULT_SETTINGS.sourceVisibility, singa: true },
    youtubeSearchEnabled:false, showRoomQr:false, autoBumper:false, bumperOnLaunch:false, autoStartQueued:false, autoAdvance:false,
    pauseIntervalSeconds:0, singerScreenEnabled:false, lyricBackdrop:'none', bannerEnabled:false });
  await writeFile(join(profile,'settings.json'), JSON.stringify(settings));
  let show = createInitialState('qa-show','qa-host');
  const add = (command:Command) => {
    const res = applyCommand(show, {showId:show.showId,hostEpoch:show.hostEpoch,expectedRevision:show.revision,
      commandId:'qa-'+show.revision,actor:{role:'host',id:'host'},command});
    assert.ok(res.outcome.ok,JSON.stringify(res.outcome)); show=res.state;
  };
  add({type:'addVersion',version:{id:'qa-local',title:'Local Signal',artist:'Fixture Artist',rating:'clean'}});
  for (const [id,name] of [['qa-avery','Avery Lane'],['qa-morgan','Morgan Vale'],['qa-jules','Jules Park']])
    add({type:'addSinger',singer:{id,name}});
  const legacyId = 'qa-legacy-track';
  show.versions.push({ id: legacyId, title, artist, rating:'unrated', source:{ provider:'singa',songUrl } });
  show.requests.push(
    { id:'qa-legacy-active', singerId:'qa-avery', versionId:legacyId, status:'playing', round:1, order:1 },
    { id:'qa-legacy-staged', singerId:'qa-morgan', versionId:legacyId, status:'staged', round:1, order:2 },
    { id:'qa-local-next', singerId:'qa-jules', versionId:'qa-local', status:'accepted', round:1, order:3 },
  );
  show.nextOrder=4; show.stagedRequestId='qa-legacy-staged';
  show.playback={ requestId:'qa-legacy-active', generationId:'qa-old-generation', status:'playing' };
  show.usedGenerationIds.push('qa-old-generation');
  const media = await fingerprintMedia(track);
  const store = new Store(join(profile,'show.sqlite'));
  store.save(show,[{id:'qa-local',path:track,fingerprint:media.fingerprint}]); store.close();

  const bootstrap=join(temp,'bootstrap.cjs');
  const {name,version} = JSON.parse(await readFile(join(repo,'package.json'),'utf8'));
  await writeFile(join(temp,'package.json'),JSON.stringify({name,version,main:'bootstrap.cjs'}));
  await writeFile(bootstrap,`
const { app, dialog, session, shell } = require('electron'), fs = require('node:fs');
app.setPath('userData',process.env.TPV_QA_PROFILE); app.setAppPath(process.env.TPV_QA_REPO);
if (fs.realpathSync(app.getPath('userData'))!==fs.realpathSync(process.env.TPV_QA_PROFILE)) throw Error('Unsafe profile');
globalThis.singaQa={ launches:[], blockedNetwork:0, failNext:false };
globalThis.fetch=async()=>{ singaQa.blockedNetwork++; throw Error('External network blocked in Singa QA'); };
app.whenReady().then(()=>session.defaultSession.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*']},(_details,done)=>{singaQa.blockedNetwork++;done({cancel:true});}));
shell.openExternal=async(url)=>{ if (singaQa.failNext) { singaQa.failNext=false; throw Error("QA simulated browser error"); } singaQa.launches.push(url); };
dialog.showErrorBox=(title,message)=>console.error('QA app error:',title,message);
require(process.env.TPV_QA_ENTRY);`);
  const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>!k.startsWith('TPV_') && k!=='ELECTRON_RUN_AS_NODE'));
  Object.assign(env,{TPV_QA_PROFILE:profile,TPV_QA_REPO:repo,TPV_QA_ENTRY:join(repo,'dist/main/index.cjs'),APPDATA:join(temp,'appdata'),
    LOCALAPPDATA:join(temp,'localappdata'),XDG_CONFIG_HOME:join(temp,'config'),XDG_DATA_HOME:join(temp,'data')});
  phase='launch';
  app=await electron.launch({executablePath:electronPath, args:[temp,'--user-data-dir='+profile,'--mute-audio','--disable-background-networking'],cwd:repo,env});
  assert.equal(await realpath(await app.evaluate(({app})=>app.getPath('userData'))),await realpath(profile));
  const host = await waitForHostWindow(app);
  await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().find(w=>w.webContents.getURL().includes('/renderer/'))?.setContentSize(1440,810));
  await host.evaluate(()=>document.fonts.ready);
  await host.waitForFunction(()=>!!window.tpv?.singa);
  const state = () => host.evaluate(()=>window.tpv.getState());
  const history = () => host.evaluate(()=>window.tpv.getCollections()).then(value=>value.history);
  const launches = () => app.evaluate(()=>globalThis.singaQa.launches);
  const reports = () => host.evaluate(()=>window.tpv.showReports.page('all',0));
  const wait = (f,arg,timeout=12000) => waitForHostCondition(host,f,arg,{timeout});
  const capture = async(name:string) => {
    await host.evaluate(()=>document.fonts.ready);
    await host.screenshot({path:join(out,name+'.png'),animations:'disabled'});
    record('Captured '+name+'.png');
  };
  phase='sources';
  await wait(async()=>(await window.tpv.getState()).stagedRequestId==='qa-local-next');
  const before=await state();
  assert.equal(before.requests.find(item=>item.id==='qa-legacy-staged')?.status,'accepted');
  assert.equal(before.playback?.generationId,'qa-old-generation');
  assert.deepEqual(await host.evaluate(()=>Object.keys(window.tpv.singa)),['finish']);
  await host.getByRole('button',{name:'Sources',exact:true}).click();
  const sources=host.locator('.sources-panel');
  await sources.waitFor();
  assert.equal(await sources.getByRole('region',{name:'Singa',exact:true}).count(),0);
  assert.equal(await sources.getByLabel('Show Singa in search').count(),0);
  assert.equal(await sources.getByLabel('Song share link').count(),0);
  await capture('singa-retired-sources-recovering');
  await host.getByRole('button',{name:'Library',exact:true}).click();
  await host.getByRole('button',{name:'Filter Sources',exact:false}).click();
  assert.equal(await host.getByRole('checkbox',{name:'Singa',exact:true}).count(),0);
  await host.keyboard.press('Escape');
  record('PASS: source card, search toggle and source filter absent even when old visibility is true; legacy staged turn unlocked and local turn staged.');
  const invalid=await host.evaluate(async()=>await window.tpv.command({type:'request',requestId:'qa-blocked',singerId:'qa-morgan',versionId:'qa-legacy-track'}));
  assert.equal(invalid.ok,false);
  const stale=await host.evaluate(()=>window.tpv.singa.finish({generationId:'stale',outcome:'complete'}));
  assert.equal(stale.ok,false);
  const turn=host.getByRole('region',{name:'Singa performance recovery'});
  await turn.waitFor();
  assert.equal(await turn.getByRole('button',{name:'Start Singa Turn'}).count(),0);
  assert.equal(await turn.getByRole('button',{name:'Open Song in Singa'}).count(),0);
  await capture('singa-retired-recovery');
  const expected=host.waitForEvent('dialog');
  const click=turn.getByRole('button',{name:'Complete Turn',exact:true}).click();
  const confirmation=await expected;
  assert.match(confirmation.message(),/stopped playback in Singa/i);
  await confirmation.accept(); await click;
  await wait(async()=>(await window.tpv.getState()).requests.find(r=>r.id==='qa-legacy-active')?.status==='completed');
  assert.equal((await history()).filter(r=>r.versionId===legacyId&&r.outcome==='completed').length,1);
  assert.equal((await reports()).totals.tracks,1);
  assert.equal((await state()).stagedRequestId,'qa-local-next');
  await host.getByRole('button',{name:'Sources',exact:true}).click();
  await sources.waitFor();
  await host.getByRole('region',{name:'Singa performance recovery'}).waitFor({state:'hidden'});
  await capture('singa-retired-sources');
  await host.getByRole('button',{name:'Play/Pause',exact:true}).click();
  await wait(async()=>!!(await window.tpv.getState()).playback && (await window.tpv.getState()).playback!.requestId==='qa-local-next');
  record('PASS: legacy recovery completed the saved generation and recorded history; ordinary local playback started.');
  const finalLaunches=await launches();
  assert.deepEqual(finalLaunches,[]);
  assert.equal((await app.evaluate(()=>globalThis.singaQa.blockedNetwork)),0,'profile should not attempt external networking');
  await app.close(); app=undefined;
  const finalStore=new Store(join(profile,'show.sqlite'));
  try{
    assert.equal(finalStore.media(legacyId),undefined);
    assert.ok(finalStore.media('qa-local'));
    assert.ok(finalStore.load().versions.some(v=>v.id===legacyId&&v.source?.songUrl===songUrl));
  }finally{finalStore.close()}
  record('PASS: legacy records preserved and no external link launched.');
  await writeFile(join(out,'receipt.json'),JSON.stringify({status:'PASS',dimensions:[1440,810],source:'actual built Electron app',networkAttempted:0,externalOperations:finalLaunches,results:transcript},null,2)+'\n');
} catch(error) {
  console.error('Failed phase:',phase,error);
  if(app){
    const host=app.windows().find(w=>w.url().includes('/renderer/index.html'));
    if(host)await host.screenshot({path:join(out,'failure.png'),animations:'disabled'}).catch(()=>{});
  }
  throw error;
}finally{
  if(app)await app.close();
  const actual=await realpath(temp);
  assert.ok(actual.startsWith(scratch+sep)&&dirname(actual)===scratch&&actual.split(sep).at(-1)!.startsWith('tpv-singa-ui-'));
  await rm(actual,{recursive:true,force:true});
}
