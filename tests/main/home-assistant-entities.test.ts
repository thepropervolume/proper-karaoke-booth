import {test} from 'node:test';
import {strict as assert} from 'node:assert';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {mkdtemp,readFile,link,rm,writeFile} from 'node:fs/promises';
import {DEFAULT_SETTINGS} from '../../src/domain/settings';
import {HomeAssistantEntities, defaultEntityYaml, parseEntityOptions} from '../../src/main/home-assistant-entities';
import {parseControlOperation} from '../../src/control/operations';
const snapshot = {
  settings:{...DEFAULT_SETTINGS,hostHandle:'not-for-the-broker',roomQrUrl:'https://private.invalid',boothName:'Not public'},
  device:'Front booth', key:-2, tempo:110, position:19, duration:100, recovery:true, invalid:4, incidents:6,
};
test('complete YAML catalog maps all defaults to unique controls and sensors without private settings', () => {
  const opts = new HomeAssistantEntities('unused');
  const parsed = parseEntityOptions(defaultEntityYaml());
  assert.equal(parsed.size,opts.list().length);
  assert.ok(parsed.size > 150 && parsed.size <= 256);
  for (const v of parsed.values()) assert.equal(v.enabled,true);
  const {entities,legacy_entities} = opts.project(snapshot,true,true);
  assert.equal(entities.length + Object.keys(legacy_entities).length,parsed.size);
  assert.equal(legacy_entities.live_queue,'Live Queue');
  assert.equal(entities.find(x=>x.id==='key')?.value,-2);
  assert.equal(entities.find(x=>x.id==='device_name')?.value,'Front booth');
  assert.equal(entities.find(x=>x.id==='tempo')?.value,110);
  assert.ok(Buffer.byteLength(JSON.stringify(entities)) < 60000);
  assert.doesNotMatch(JSON.stringify(entities),/not-for-the-broker|private\.invalid|Not public/i);
  assert.ok(opts.project(snapshot,false).entities.every(x=>x.type==='sensor'));
  for (const entity of entities) {
    if (entity.type==='sensor') continue;
    const raw = entity.type==='button' ? 'press' : String(entity.value);
    const command=opts.command(entity.id,raw,true);
    if ('operation' in command) assert.deepEqual(parseControlOperation(command.operation),command.operation);
  }
});
test('Discover refresh is an independent, configurable host button without room permissions', async t => {
  const dir = await mkdtemp(join(tmpdir(),'booth-ha-discover-'));
  t.after(() => rm(dir,{force:true,recursive:true}));
  const file = join(dir,'home-assistant.yaml');
  const opts = new HomeAssistantEntities(file);
  const id = 'refresh_discover_metadata';
  const button = (allow: boolean) => opts.project(snapshot,allow,false).entities.find(e => e.id === id);
  const old = defaultEntityYaml().replace(/    refresh_discover_metadata:\s+- name: "Refresh Discover Metadata"\s+enabled: true\n/, '');
  assert.doesNotMatch(old, /refresh_discover_metadata/);
  await writeFile(file,old);
  await opts.load();
  assert.equal(button(false),undefined);
  assert.equal(button(true)?.type,'button');
  assert.equal(button(true)?.name,'Refresh Discover Metadata');
  assert.deepEqual(opts.command(id,'press'),{operation:{operation:'library.refresh'}});
  assert.deepEqual(opts.command('refresh_local_library','press'),{operation:{operation:'library.refresh-local'}});
  assert.throws(() => opts.command(id,'true'));
  await writeFile(file,defaultEntityYaml().replace(/(refresh_discover_metadata:\s+- name: "Refresh Discover Metadata"\s+enabled: )true/,'$1false'));
  await opts.load();
  assert.equal(button(true),undefined);
  assert.throws(() => opts.command(id,'press'));
});

test('room links are fixed host actions fenced by both permissions and YAML', async t => {
  const dir = await mkdtemp(join(tmpdir(),'booth-ha-links-'));
  t.after(() => rm(dir,{force:true,recursive:true}));
  const file = join(dir,'home-assistant.yaml');
  const opts = new HomeAssistantEntities(file);
  for (const id of ['resume_live_queue','open_queue_link','copy_queue_link','copy_queue_qr']) {
    assert.equal(opts.project(snapshot,true,false).entities.some(e => e.id === id),false);
    assert.equal(opts.project(snapshot,false,true).entities.some(e => e.id === id),false);
    assert.throws(() => opts.command(id,'press',false));
    assert.throws(() => opts.command(id,'https://example.invalid/',true));
  }
  assert.deepEqual(opts.command('copy_queue_qr','press',true),{share:'copyQr'});
  await writeFile(file,defaultEntityYaml().replace(/(live_queue:\s+- name: "Live Queue"\s+enabled: )true/,'$1false'));
  await opts.load();
  assert.throws(() => opts.command('copy_queue_qr','press',true));
  assert.deepEqual(opts.command('resume_live_queue','press',true),{resume:true});
});

test('seek and host preference shortcuts use existing desktop actions', () => {
  const opts = new HomeAssistantEntities('unused');
  assert.deepEqual(opts.command('copy_controller_url','press'),{operation:{operation:'controller.copy-url'}});
  assert.throws(() => opts.command('view_live_controller','https://example.invalid/'));
  for (const action of ['status','settings','open','copy-url']) {
    assert.throws(() => parseControlOperation({operation:'controller.' + action, url:'https://example.invalid/'}));
  }
  assert.throws(() => parseControlOperation({operation:'controller.reveal-password'}));
  assert.deepEqual(opts.command('playback_seek','42'), {operation:{operation:'playback.seek',position:42}});
  for (const value of ['-1','86401','x','+5']) assert.throws(() => opts.command('playback_seek',value));
  for (const [id,section] of [
    ['edit_room_qr_url','queue'],['edit_retain_remote_media','library'],['edit_yt_dlp_cookies_file','library'],
    ['edit_singer_screen_port','singer-display'],['edit_rating_profile_config_file','ratings'],
    ['edit_karaoke_nerds_brands','karaoke-nerds-cache'],['controller_preferences','remote-host'],
    ['home_assistant_preferences','home-assistant'],
  ]) assert.deepEqual(opts.command(id,'press'),{menu:'settings:'+section});
  assert.throws(() => opts.command('settings_version','press'));
});

test('editing never overwrites an existing YAML, rejected reload preserves the last good config and a disabled control cannot run', async t => {
  const dir=await mkdtemp(join(tmpdir(),'booth-ha-'));
  t.after(()=>rm(dir,{force:true,recursive:true}));
  const file=join(dir,'home-assistant.yaml');
  const host=new HomeAssistantEntities(file);
  await host.load(true);
  const yaml=await readFile(file,'utf8');
  const changes=yaml.replace('Live Queue"','Floor show"').replace(/(playback_play:\s+- name: "Play"\s+enabled: )true/,'$1false');
  await writeFile(file,changes);
  await host.load(true);
  assert.equal(await readFile(file,'utf8'),changes);
  await host.load();
  assert.equal(host.project(snapshot,true).legacy_entities.live_queue,'Floor show');
  assert.equal(host.enabled('playback_play'),false);
  assert.throws(()=>host.command('playback_play','press'));
  await writeFile(file,'entities: {}');
  await assert.rejects(host.load());
  assert.equal(host.enabled('playback_play'),false);
  await link(file,join(dir,'other'));
  await assert.rejects(host.load(true));
});
test('host controls are explicit, with validated values and no secrets or consent by network command', () => {
  const opts=new HomeAssistantEntities('unused');
  assert.deepEqual(opts.command('tempo','110'),{operation:{operation:'tempo.set',value:110}});
  assert.deepEqual(opts.command('master_volume','80'),{setting:'masterVolume',value:0.8});
  assert.deepEqual(opts.command('auto_advance','false'),{setting:'autoAdvance',value:false});
  assert.deepEqual(opts.command('end_show','press'),{menu:'endShow'});
  assert.deepEqual(opts.command('edit_share_incidents','press'),{menu:'settings:updates'});
  for(const [id,value] of [['unknown','press'],['playback_play','on'],['key','1.2'],['tempo','126'],['key','+1'],
    ['share_incidents','true'],['allow_everyone_queue_management','true'],['show_room_qr','yes'],['appearance','file:bad']])
    assert.throws(()=>opts.command(id,value));
  for(const action of ['entities','edit','reload']) {
    assert.ok(parseControlOperation({operation:'home-assistant.'+action}));
    assert.throws(()=>parseControlOperation({operation:'home-assistant.'+action,path:'anywhere'}));
  }
});
test('YAML has strict bounded structure and no aliases or arbitrary control names', () => {
  for(const bad of ['x'.repeat(65537),'entities: { controls: {}, sensors: {}, extra: true }',
    'entities: { controls: {}, sensors: {}, sensors: {} }',
    'entities: { controls: &items {}, sensors: *items }',
    'entities: { controls: {exec: [{name: Test, enabled: true}]}, sensors: {} }',
    'entities: { controls: {playback: [{name: Test, enabled: yes}]}, sensors: {} }',
    'entities: { controls: {playback: [{name: Test, enabled: true, cmd: nope}]}, sensors: {} }'])
    assert.throws(()=>parseEntityOptions(bad));
});
