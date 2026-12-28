import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readSettings, writeSettings } from '../../src/main/settings';
import { nextAccentColor, SETTINGS_VERSION, parseSettings } from '../../src/domain/settings';
import { DEFAULT_LIBRARY_RESULT_FIELDS } from '../../src/domain/library-result-fields';

test('the installer API default seeds a new profile without enabling queue writes or overriding an existing choice', () => {
  const directory = mkdtempSync(join(tmpdir(), 'tpv-installer-settings-'));
  const path = join(directory, 'settings.json');
  try {
    const defaults = readSettings(path, true);
    assert.equal(defaults.localControlEnabled, true);
    assert.equal(defaults.localQueueControlEnabled, false);
    assert.equal(defaults.localPlaybackControlEnabled, false);
    writeSettings(path, { ...defaults, localControlEnabled: false });
    assert.equal(readSettings(path, true).localControlEnabled, false);
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test('v3 settings gain Brand beside DJ Code once and keep the other choices', () => {
  const old = parseSettings({ settingsVersion: 3, libraryResultFields: ['title', 'code', 'filename'], autoBumperTrackId: 'custom-bumper' });
  assert.deepEqual(old.libraryResultFields, ['title', 'code', 'brand', 'filename']);
  assert.equal(old.autoBumperTrackId, 'custom-bumper');
  assert.deepEqual(parseSettings({ ...old, libraryResultFields: ['title', 'code', 'custom:my-version'] }).libraryResultFields,
    ['title', 'code', 'custom:my-version']);
  assert.throws(() => parseSettings({ ...old, libraryResultFields: ['title', 'custom:brand'] }), /Invalid library result fields/);
});

test('the saved Live Queue code survives reopening preferences and keeps the original host handle', () => {
  const directory = mkdtempSync(join(tmpdir(), 'tpv-room-code-'));
  const path = join(directory, 'settings.json');
  try {
    writeFileSync(path, JSON.stringify({ hostHandle: 'my-karaoke' }));
    const legacy = readSettings(path);
    assert.equal(legacy.liveQueueRoomCode, '');
    const saved = writeSettings(path, { ...legacy, liveQueueRoomCode: 'friday-karaoke' });
    assert.throws(() => writeSettings(path, { ...saved, liveQueueRoomCode: 'https://example.test' }), /Invalid saved Live Queue room code/);
    assert.equal(readSettings(path).liveQueueRoomCode, 'friday-karaoke');
    assert.equal(readSettings(path).hostHandle, 'my-karaoke');
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test('Live Queue startup and recovery remain off for existing profiles and persist only explicit Boolean choices', () => {
  const directory = mkdtempSync(join(tmpdir(), 'tpv-room-recovery-settings-'));
  const path = join(directory, 'settings.json');
  try {
    writeFileSync(path, JSON.stringify({ hostHandle: 'my-karaoke' }));
    let current = readSettings(path);
    assert.equal(current.autoEnableLiveQueue, false);
    assert.equal(current.smartLiveQueueRecovery, false);
    current = writeSettings(path, { ...current, autoEnableLiveQueue: true, smartLiveQueueRecovery: true });
    assert.equal(readSettings(path).autoEnableLiveQueue, true);
    assert.equal(readSettings(path).smartLiveQueueRecovery, true);
    const before = readFileSync(path, 'utf8');
    for (const key of ['autoEnableLiveQueue', 'smartLiveQueueRecovery']) {
      for (const value of [null, 0, 1, 'true', [], {}]) {
        assert.throws(() => writeSettings(path, { ...current, [key]: value }), /Live Queue startup and recovery/);
        assert.equal(readFileSync(path, 'utf8'), before);
      }
    }
    writeSettings(path, { ...current, autoEnableLiveQueue: false, smartLiveQueueRecovery: false });
    assert.equal(readSettings(path).autoEnableLiveQueue, false);
    assert.equal(readSettings(path).smartLiveQueueRecovery, false);
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test('custom library columns persist while older settings get defaults', () => {
  const directory = mkdtempSync(join(tmpdir(), 'tpv-library-columns-'));
  const path = join(directory, 'settings.json');
  try {
    writeFileSync(path, '{}');
    const defaults = readSettings(path);
    assert.deepEqual(defaults.libraryResultFields, DEFAULT_LIBRARY_RESULT_FIELDS);
    assert.deepEqual(defaults.librarySourceFilters, []);
    const saved = writeSettings(path, { ...defaults, libraryResultFields: ['filename', 'title', 'source'], librarySourceFilters: ['youtube', 'local'] });
    assert.deepEqual(readSettings(path).libraryResultFields, ['title', 'source', 'filename']);
    assert.deepEqual(readSettings(path).librarySourceFilters, ['local', 'youtube']);
    assert.throws(() => writeSettings(path, { ...saved, libraryResultFields: ['artist'] }), /title field/);
    assert.throws(() => writeSettings(path, { ...saved, librarySourceFilters: ['local', 'local'] }), /selected source once/);
    assert.throws(() => writeSettings(path, { ...saved, librarySourceFilters: ['other' as never] }), /selected source once/);
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test('volume persists, upgrades older preferences, and rejects invalid edits without overwriting', () => {
  const directory = mkdtempSync(join(tmpdir(), 'tpv-settings-test-'));
  const path = join(directory, 'settings.json');
  try {
    writeFileSync(path, JSON.stringify({ appearance: 'day', autoApprove: false }));
    const upgraded = readSettings(path);
    assert.equal(upgraded.masterVolume, 1);
    const saved = writeSettings(path, { ...upgraded, masterVolume: 0.35 });
    assert.equal(saved.masterVolume, 0.35);
    assert.equal(readSettings(path).masterVolume, 0.35);
    const before = readFileSync(path, 'utf8');
    assert.throws(() => writeSettings(path, { ...saved, masterVolume: 2 }));
    assert.equal(readFileSync(path, 'utf8'), before);
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test('accent color defaults for older settings, cycles and persists, and rejects invalid values', () => {
  const directory = mkdtempSync(join(tmpdir(), 'tpv-accent-test-'));
  const path = join(directory, 'settings.json');
  try {
    writeFileSync(path, JSON.stringify({ appearance: 'day' }));
    let current = readSettings(path);
    assert.equal(current.accentColor, 'blue');
    for (const color of ['pink', 'purple', 'blue'] as const) {
      current = writeSettings(path, { ...current, accentColor: nextAccentColor(current.accentColor) });
      assert.equal(current.accentColor, color);
      assert.equal(readSettings(path).accentColor, color);
      assert.equal(current.appearance, 'day');
    }
    const before = readFileSync(path, 'utf8');
    assert.throws(() => writeSettings(path, { ...current, accentColor: 'orange' }), /accent color/i);
    assert.equal(readFileSync(path, 'utf8'), before);
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test('font preference preserves the default for older settings, persists each choice and rejects arbitrary CSS', () => {
  const directory = mkdtempSync(join(tmpdir(), 'tpv-appearance-font-'));
  const path = join(directory, 'settings.json');
  try {
    writeFileSync(path, JSON.stringify({ settingsVersion: 2 }));
    assert.equal(readSettings(path).fontFamily, 'default');
    for (const fontFamily of ['system-sans', 'serif', 'monospace', 'default'] as const) {
      writeSettings(path, { ...readSettings(path), fontFamily });
      assert.equal(readSettings(path).fontFamily, fontFamily);
    }
    const before = readFileSync(path, 'utf8');
    assert.throws(() => writeSettings(path, { ...readSettings(path), fontFamily: 'url(https://example.test/font)' }), /invalid font/i);
    assert.equal(readFileSync(path, 'utf8'), before);
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test('automatic bumper migrates old defaults and a subsequent deliberate opt-out persists', () => {
  const directory = mkdtempSync(join(tmpdir(), 'tpv-bumper-settings-'));
  try {
    const path = join(directory, 'settings.json');
    writeFileSync(path, JSON.stringify({ appearance: 'day' }));
    const old = readSettings(path);
    assert.equal(old.autoBumper, true); assert.equal(old.autoBumperTrackId, 'builtin-de-sofa');
    writeSettings(path, { ...old, autoBumper: true, autoBumperTrackId: 'custom-track-id' });
    assert.equal(readSettings(path).autoBumper, true); assert.equal(readSettings(path).autoBumperTrackId, 'custom-track-id');
    writeSettings(path, { ...readSettings(path), autoBumper: false, bumperOnLaunch: false });
    assert.equal(readSettings(path).autoBumper, false); assert.equal(readSettings(path).bumperOnLaunch, false);
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test('retired built-in tracks migrate to Bumper De Sofá and other choices are preserved', () => {
  const directory = mkdtempSync(join(tmpdir(), 'tpv-builtin-bumper-settings-'));
  const path = join(directory, 'settings.json');
  try {
    for (const [input, expected] of [
      [{ settingsVersion: 2, autoBumperTrackId: 'builtin-ambient' }, 'builtin-de-sofa'],
      [{ settingsVersion: 2, includeBuiltInBumpers: false, autoBumperTrackId: 'builtin-ambient' }, 'builtin-de-sofa'],
      [{ settingsVersion: 2, autoBumperTrackId: 'custom-track-id' }, 'custom-track-id'],
      [{ settingsVersion: 2, autoBumperTrackId: 'builtin-sunset' }, 'builtin-de-sofa'],
      [{ settingsVersion: 3, autoBumperTrackId: 'builtin-ambient' }, 'builtin-de-sofa'],
      [{ settingsVersion: SETTINGS_VERSION, includeBuiltInBumpers: false, autoBumperTrackId: 'builtin-zen' }, 'builtin-de-sofa'],
      [{ settingsVersion: SETTINGS_VERSION, autoBumperTrackId: 'builtin-de-television' }, 'builtin-de-television'],
      [{ settingsVersion: SETTINGS_VERSION, autoBumperTrackId: 'builtin-de-luna' }, 'builtin-de-luna'],
    ] as const) {
      writeFileSync(path, JSON.stringify(input));
      const read = readSettings(path);
      assert.equal(read.autoBumperTrackId, expected);
      assert.equal(read.settingsVersion, SETTINGS_VERSION);
      assert.equal(read.includeBuiltInBumpers, 'includeBuiltInBumpers' in input ? input.includeBuiltInBumpers : true);
      writeSettings(path, read);
      assert.equal(readSettings(path).autoBumperTrackId, expected);
    }
  } finally { rmSync(directory, { recursive: true, force: true }); }
});
