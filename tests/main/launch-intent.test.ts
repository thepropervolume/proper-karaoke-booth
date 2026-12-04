import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseLaunchIntent, sessionLaunchFile, sessionSavePath } from '../../src/main/launch-intent';

test('settings and keybindings switches work in initial and Electron second-instance argv', () => {
  assert.equal(parseLaunchIntent(['--settings']), 'settings');
  assert.equal(parseLaunchIntent(['proper-karaoke-booth.exe', '--settings']), 'settings');
  assert.equal(parseLaunchIntent(['electron', '/path/to/app', '--user-data-dir=/profile', '--keybindings']), 'keybindings');
  assert.equal(parseLaunchIntent([]), null);
});

test('the more specific keyboard section wins regardless of flag order or duplicates', () => {
  assert.equal(parseLaunchIntent(['--settings', '--keybindings']), 'keybindings');
  assert.equal(parseLaunchIntent(['--keybindings', '--settings']), 'keybindings');
  assert.equal(parseLaunchIntent(['--settings', '--settings']), 'settings');
  assert.equal(parseLaunchIntent(['--keybindings', '--keybindings']), 'keybindings');
});

test('filenames, similar switches and positional arguments do not trigger settings navigation', () => {
  for (const argument of ['--settings-backup', '--keybindings.json', '--settings=true', '--keybindings=/file', '/folder/--settings', '--SETTINGS'])
    assert.equal(parseLaunchIntent([argument]), null, argument);
  assert.equal(parseLaunchIntent(['--', '--settings', '--keybindings']), null);
  assert.equal(parseLaunchIntent(['--settings', '--', '--keybindings']), 'settings');
});

test('show save paths and desktop launch use the application-specific extension', () => {
  for (const path of ['Friday Show', 'Friday Show.pbj', 'Friday Show.json', 'Friday Show.JSON.PBJ']) {
    assert.equal(sessionSavePath(path), 'Friday Show.json.pbj');
  }
  const base = process.cwd();
  const path = resolve(base, 'Friday Show.json.pbj');
  assert.equal(sessionLaunchFile(path, base), path);
  assert.equal(sessionLaunchFile('Friday Show.json.pbj', base), path);
  assert.equal(sessionLaunchFile(pathToFileURL(path).href, base), path);
  for (const argument of ['--show=Friday.pbj', 'Friday.tpv.json', 'show.sqlite', 'file://invalid-host/Friday.pbj%zz']) {
    assert.equal(sessionLaunchFile(argument, base), undefined);
  }
});
