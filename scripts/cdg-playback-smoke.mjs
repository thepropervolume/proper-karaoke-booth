// Direct CDG playback from ZIPs and a loose pair: synthetic sources, muted output, isolated profile.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { spawnSync } from 'node:child_process';
import { waitForHostWindow } from './wait-for-host-window.mjs';
const repo = await realpath(resolve('.')), root = await realpath(tmpdir());
const require = createRequire(join(repo, 'package.json'));
const { _electron: electron } = require('playwright-core');
const temp = await mkdtemp(join(root, 'tpv-cdg-playback-')), profile = join(temp, 'profile'), songs = join(temp, 'songs');
await mkdir(profile); await mkdir(songs);
const DURATION = 240;
const run = (tool, args, cwd) => { const result = spawnSync(tool, args, { cwd, windowsHide: true }); assert.equal(result.status, 0, result.stderr?.toString()); return result.stdout; };

// One more white tile appears every second, so the picture tells the time.
const graphics = Buffer.alloc(24 * 300 * DURATION);
const packet = (index, instruction, payload) => { graphics[index * 24] = 9; graphics[index * 24 + 1] = instruction; Buffer.from(payload).copy(graphics, index * 24 + 4); };
packet(0, 30, [0, 0, 63, 63, ...Array(12).fill(0)]); packet(1, 1, [0, 0]);
for (let second = 0; second < DURATION; second++) packet(second * 300 + 2, 6, [0, 1, 1 + Math.floor(second / 48), 1 + second % 48, ...Array(12).fill(63)]);
// Between 20 and 60 seconds the author wants a faint white title. The smooth
// edge filter would otherwise turn the entire title (alpha 63) invisible.
for (const [second, transparency] of [[20, 48], [60, 0]]) {
  packet(second * 300, 28, [0, transparency]);
  packet(second * 300 + 1, 30, [0, 0, 63, 63, ...Array(12).fill(0)]);
}
// The pitch rises steadily, so the sound tells the time too. The noise makes a
// real encoder spend far more bits on the first quarter than on the rest.
const sound = `aevalsrc='0.4*sin(2*PI*(400*t+10*t*t))+if(lt(t,60),0.25*(random(0)-0.5),0)':d=${DURATION}:s=44100`;
const formats = { constant: ['-b:a', '128k'], variable: ['-q:a', '6'], 'variable without index': ['-q:a', '6', '-write_xing', '0'] };
await Promise.all(Object.entries(formats).map(async ([name, options]) => {
  // One song stays a loose pair. The others are packed as ZIPs.
  const loose = name === 'variable', directory = loose ? songs : join(temp, name); if (!loose) await mkdir(directory);
  await writeFile(join(directory, `Artist - ${name}.cdg`), graphics);
  run('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', sound, ...options, join(directory, `Artist - ${name}.mp3`)]);
  if (!loose) run(process.platform === 'win32' ? 'python' : 'python3', ['-I', '-m', 'zipfile', '-c', join(songs, `Artist - ${name}.zip`), `Artist - ${name}.cdg`, `Artist - ${name}.mp3`], directory);
}));
const originals = new Map(await Promise.all((await readdir(songs)).map(async name => [name, await readFile(join(songs, name))])));

const bootstrap = join(temp, 'bootstrap.cjs');
await writeFile(bootstrap, `const {app,dialog}=require('electron'); const fs=require('node:fs'); app.setPath('userData',process.env.TPV_QA_PROFILE); app.setAppPath(process.env.TPV_QA_REPO); if(fs.realpathSync(app.getPath('userData'))!==fs.realpathSync(process.env.TPV_QA_PROFILE))throw Error('Unsafe profile'); dialog.showOpenDialog=async()=>({canceled:false,filePaths:[process.env.TPV_QA_SOURCE]}); require(process.env.TPV_QA_ENTRY);`);
const env = { ...process.env, TPV_QA_REPO: repo, TPV_QA_PROFILE: await realpath(profile), TPV_QA_SOURCE: songs, TPV_QA_ENTRY: join(repo, 'dist/main/index.cjs'),
  APPDATA: join(temp, 'appdata'), LOCALAPPDATA: join(temp, 'localappdata'), XDG_CONFIG_HOME: join(temp, 'config'), XDG_DATA_HOME: join(temp, 'data') };
delete env.ELECTRON_RUN_AS_NODE;
let app;
const wait = ms => new Promise(done => setTimeout(done, ms));
const until = async (check, message, timeout = 15000) => { const end = Date.now() + timeout; for (;;) { const value = await check(); if (value) return value; assert.ok(Date.now() < end, message); await wait(50); } };
try {
  const launch = async () => {
    app = await electron.launch({ executablePath: require('electron'), args: [bootstrap, `--user-data-dir=${profile}`, '--mute-audio'], cwd: repo, env });
    const host = await waitForHostWindow(app); await host.waitForFunction(() => !!window.tpv);
    const display = await until(() => app.windows().find(page => /\/display\/index\.html(?:[?#]|$)/.test(page.url())), 'The singer display did not open.');
    return { host, display };
  };
  const command = async (host, value) => { const result = await host.evaluate(input => window.tpv.command(input), value); assert.equal(result.ok, true, result.error); };
  // What the audience sees and hears, against what the player reports.
  const picture = display => display.evaluate(() => {
    const canvas = document.querySelector('#cdg-graphics'), player = document.querySelector('#video');
    // xBR draws four output pixels for each CDG pixel.
    const scale = canvas.width / 300, pixels = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data, at = (x, y) => (y * scale * canvas.width + x * scale) * 4;
    let tiles = 0; for (let i = 0; i < 240; i++) if (pixels[at(9 + i % 48 * 6, 18 + Math.floor(i / 48) * 12)] === 255) tiles++;
    return { tiles, time: player.currentTime, paused: player.paused, duration: player.duration, rate: player.playbackRate, background: pixels[at(150, 150) + 3], border: pixels[3],
      visible: getComputedStyle(canvas).display, playerVisible: getComputedStyle(player).display, frame: getComputedStyle(document.querySelector('#karafun-backdrop')).display };
  });
  const heard = display => display.evaluate(async () => {
    const player = document.querySelector('#video');
    if (!window.qaAnalyser || window.qaPlayer !== player) {
      const context = new AudioContext(), analyser = context.createAnalyser(); analyser.fftSize = 32768; analyser.smoothingTimeConstant = 0;
      context.createMediaElementSource(player).connect(analyser).connect(context.destination); await context.resume();
      window.qaAnalyser = analyser; window.qaPlayer = player; window.qaRate = context.sampleRate;
    }
    await new Promise(done => setTimeout(done, 1300));
    const bins = new Float32Array(window.qaAnalyser.frequencyBinCount); window.qaAnalyser.getFloatFrequencyData(bins);
    const time = player.currentTime; let peak = 0; for (let i = 1; i < bins.length; i++) if (bins[i] > bins[peak]) peak = i;
    return { heard: (peak * window.qaRate / 32768 - 400) / 20, time };
  });

  let { host, display } = await launch();
  await host.evaluate(() => window.tpv.importFiles('folder'));
  const progress = await until(async () => { const value = await host.evaluate(() => window.tpv.imports.status()); return value?.phase === 'completed' && value; }, 'Import did not finish.');
  assert.deepEqual([progress.imported, progress.failed], [3, 0]);
  let state = await host.evaluate(() => window.tpv.getState());
  assert.ok(state.versions.every(version => version.localFormat === 'cdg' && version.artist === 'Artist' && Math.abs(version.localDurationSeconds - DURATION) < 0.2), JSON.stringify(state.versions));
  assert.equal((await readdir(profile)).includes('cdg-library'), false, 'A ZIP import makes no managed copy.');
  await command(host, { type: 'addSinger', singer: { id: 'qa', name: 'QA' } });
  const results = [];
  for (const name of Object.keys(formats)) {
    const versionId = state.versions.find(version => version.title.toLowerCase() === name).id;
    await command(host, { type: 'request', requestId: `request-${name}`, singerId: 'qa', versionId });
    await until(async () => (await host.evaluate(() => window.tpv.getState())).stagedRequestId === `request-${name}`, 'The song was not staged.');
    await until(async () => {
      const started = await host.evaluate(() => window.tpv.playPause());
      if (!started.ok) assert.match(started.error, /bumper music/);
      return started.ok;
    }, 'The song did not start.');
    let shown = await until(async () => { const value = await picture(display); return value.tiles && value.time > 0.5 && value; }, 'The graphics did not appear.');
    assert.equal(shown.visible, 'block'); assert.equal(shown.playerVisible, 'none'); assert.equal(shown.frame, 'block');
    await until(async () => { const value = await picture(display); return value.background === 0 && value.border === 0; }, 'The backdrop did not show through.');
    const baseline = await heard(display), lag = baseline.time - baseline.heard;
    const drift = {};
    for (const position of [150, 30, 200]) {
      const generation = (await host.evaluate(() => window.tpv.getState())).playback.generationId;
      const seek = await host.evaluate(input => window.tpv.seek(input), { generation, position }); assert.notEqual(seek?.ok, false, JSON.stringify(seek));
      const sample = await heard(display); shown = await picture(display);
      assert.ok(Math.abs(shown.time - position - 1.3) < 1.5, `sought to ${position}, at ${shown.time}`);
      assert.ok(Math.abs(shown.tiles - Math.floor(shown.time + 1)) <= 1, `picture ${shown.tiles} at ${shown.time}`);
      if (name === 'constant' && position === 30) {
        const ink = await display.evaluate(() => {
          const canvas = document.querySelector('#cdg-graphics');
          return [canvas.getContext('2d').getImageData(9, 18, 1, 1).data[3], getComputedStyle(canvas).filter];
        });
        assert.deepEqual(ink, [63, 'none'], 'translucent lyrics retain their authored opacity');
        if (process.argv[3]) await display.screenshot({ path: process.argv[3] });
      }
      drift[position] = Number((sample.heard + lag - sample.time).toFixed(2));
    }
    // Seeking the song must not hide the backdrop behind the song's own background.
    const hidden = await display.evaluate(async () => {
      const canvas = document.querySelector('#cdg-graphics'), context = canvas.getContext('2d'), middle = canvas.width / 2, end = performance.now() + 6000; let frames = 0;
      while (performance.now() < end) { await new Promise(requestAnimationFrame); if (context.getImageData(middle, middle, 1, 1).data[3]) frames++; }
      return frames;
    });
    assert.equal(hidden, 0, `The backdrop was hidden for ${hidden} frames.`);
    results.push({ name, duration: Number(shown.duration.toFixed(2)), lag: Number(lag.toFixed(2)), drift });
    if (name === 'constant') {
      assert.equal((await host.evaluate(() => window.tpv.playPause())).ok, true);
      const paused = await until(async () => { const value = await picture(display); return value.paused && value; }, 'Pause was ignored.');
      await wait(300); assert.equal((await picture(display)).tiles, paused.tiles, 'The picture holds while paused.');
      // A saved smoothing choice applies at once, also to a paused picture.
      for (const [cdgSmoothing, width, rendering, filter] of [['none', 300, 'pixelated', 'none'], ['smooth', 300, 'auto', 'url("#cdg-edges")'], ['xbr', 1200, 'auto', 'none']]) {
        const saved = await host.evaluate(value => window.tpv.saveSettings(value), { cdgSmoothing }); assert.notEqual(saved?.ok, false, JSON.stringify(saved));
        await until(() => display.evaluate(([width, rendering, filter]) => { const canvas = document.querySelector('#cdg-graphics'); return canvas.width === width && getComputedStyle(canvas).imageRendering === rendering && getComputedStyle(canvas).filter === filter; }, [width, rendering, filter]), `${cdgSmoothing} was not applied.`);
        await until(async () => (await picture(display)).tiles === paused.tiles, `The picture is wrong with ${cdgSmoothing}.`);
      }
      if (process.argv[2]) await display.screenshot({ path: process.argv[2] });
      // A restart restores the turn paused, then resumes from the original ZIP.
      await app.close(); app = undefined; ({ host, display } = await launch());
      await wait(1000); assert.equal((await host.evaluate(() => window.tpv.getState())).playback.status, 'paused');
      const resumed = await host.evaluate(() => window.tpv.playPause()); assert.equal(resumed.ok, true, resumed.error);
      shown = await until(async () => { const value = await picture(display); return !value.paused && value.time > 150 && value.tiles > 150 && value; }, 'The saved position was not resumed.');
    }
    await command(host, { type: 'skip', generationId: (await host.evaluate(() => window.tpv.getState())).playback.generationId, confirmed: true });
    await until(async () => (await picture(display)).visible === 'none', 'The graphics stayed after the song.');
  }
  console.log(JSON.stringify(results, null, 1));
  for (const { name, drift } of results) for (const [position, value] of Object.entries(drift)) assert.ok(Math.abs(value) < 0.25, `${name}: ${value}s apart after seeking to ${position}s`);
  // A changed ZIP, a changed MP3 beside an unchanged CDG, or a ZIP damaged behind an intact index must not play.
  const damagedZip = Buffer.from(originals.get('Artist - constant.zip')); damagedZip[damagedZip.length >> 1] ^= 1;
  for (const [title, file, data, reason] of [
    ['constant', 'Artist - constant.zip', originals.get('Artist - variable without index.zip'), /song files have changed/],
    ['constant', 'Artist - constant.zip', damagedZip, /is damaged/],
    ['variable', 'Artist - variable.mp3', originals.get('Artist - variable.mp3').subarray(0, -20000), /song files have changed/]]) {
  const changed = join(songs, file), requestId = `changed-${title}-${reason.source.length}`;
  await writeFile(changed, data);
  await command(host, { type: 'request', requestId, singerId: 'qa', versionId: state.versions.find(version => version.title.toLowerCase() === title).id });
  await until(async () => (await host.evaluate(() => window.tpv.getState())).stagedRequestId === requestId, 'The changed song was not staged.');
  const refused = await until(async () => {
    const result = await host.evaluate(() => window.tpv.playPause()); assert.equal(result.ok, false);
    return !/bumper music/.test(result.error) && result;
  }, 'The changed song was not checked.');
  assert.match(refused.error, reason);
  await writeFile(changed, originals.get(file));
  await command(host, { type: 'removeRequest', requestId });
  }
  for (const [name, data] of originals) assert.deepEqual(await readFile(join(songs, name)), data);
  console.log('Direct CDG ZIP and loose pair import, playback, seeking, pause, restart, backdrop and changed-file refusal verified in an isolated muted profile.');
} finally {
  if (app) await app.close();
  if (temp.startsWith(root + sep) && await realpath(temp) === temp) await rm(temp, { recursive: true, force: true });
}
