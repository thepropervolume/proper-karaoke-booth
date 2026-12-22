import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { join, resolve } from 'node:path';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { build } from 'esbuild';
import { LocalControlServer } from '../../src/control/server';
import { DEFAULT_SETTINGS } from '../../src/domain/settings';
import { DEFAULT_SHORTCUTS } from '../../src/domain/shortcuts';
import { privateFixture } from './fixtures';
const exec=promisify(execFile);

test('a bundled standalone Node CLI reaches the real loopback adapter using native owner-only discovery',async()=>privateFixture(async profile=>{
  const entry=join(profile,'tpv-control.cjs');
  await build({entryPoints:[resolve('src/control/entry.ts')],outfile:entry,bundle:true,platform:'node',format:'cjs',target:'node22',logLevel:'silent'});
  const help=await exec(process.execPath,[entry,'--help','--quiet'],{windowsHide:true,timeout:15000});assert.match(help.stdout,/off by default/);
  let opened=0;
  const server=new LocalControlServer({profileDirectory:profile,enabled:true,adapter:{getState:()=>({showId:'compiled-cli-synthetic'}),getSettings:()=>DEFAULT_SETTINGS,getShortcuts:()=>DEFAULT_SHORTCUTS,openSettings:()=>{opened++;}}});
  try{
    await server.start();
    const state=await exec(process.execPath,[entry,'--json','--profile-dir',profile,'state'],{windowsHide:true,timeout:15000});
    assert.equal(JSON.parse(state.stdout).result.showId,'compiled-cli-synthetic');assert.equal(state.stderr,'');
    const openedResult=await exec(process.execPath,[entry,'--json','--profile-dir',profile,'--settings'],{windowsHide:true,timeout:15000});
    assert.deepEqual(JSON.parse(openedResult.stdout).result,{action:'settings',opened:true});assert.equal(opened,1);
  }finally{await server.stop();}
}));

test('Windows setup changes only the current account’s consent after an explicit choice', { skip: process.platform !== 'win32' }, async () => privateFixture(async appData => {
  const entry = join(appData, 'tpv-control.cjs');
  await build({ entryPoints: [resolve('src/control/entry.ts')], outfile: entry, bundle: true, platform: 'node', format: 'cjs', target: 'node22', logLevel: 'silent' });
  const path = join(appData, 'proper-karaoke-booth', 'local-show-presence.json');
  const env = { ...process.env, APPDATA: appData, KARABOOTH_PROFILE_DIR: join(appData, 'other-profile') };
  const setup = (...args: string[]) => exec(process.execPath, [entry, '--setup-local-show-activity', ...args], { env, windowsHide: true, timeout: 15000 });
  await setup('0', '0');
  assert.equal(existsSync(path), false);
  await setup('0', '1');
  assert.deepEqual(JSON.parse(readFileSync(path, 'utf8')), { version: 1, enabled: true });
  await assert.rejects(setup('0', '1'));
  await setup('1', '0');
  assert.deepEqual(JSON.parse(readFileSync(path, 'utf8')), { version: 1, enabled: false });
  writeFileSync(path, '{');
  await assert.rejects(setup('0', '1'));
  assert.equal(readFileSync(path, 'utf8'), '{');
  await assert.rejects(setup('yes', '1'));
  assert.equal(existsSync(join(appData, 'other-profile')), false);
}));
