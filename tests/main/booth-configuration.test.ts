import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createInitialState, type Version } from '../../src/domain';
import { DEFAULT_SETTINGS, parseSettings } from '../../src/domain/settings';
import { DEFAULT_SHORTCUTS } from '../../src/domain/shortcuts';
import { makeConfiguration, mergeConfiguration, parseConfiguration, readConfiguration, saveConfiguration } from '../../src/main/booth-configuration';
import { roomShareUrl } from '../../src/domain/booth-workspace-settings';
import type { InternetSessionStatus } from '../../src/remote/internet-session-control';

test('configuration retains preferences and local metadata and merges identical recordings without duplication', () => {
  const directory = mkdtempSync(join(tmpdir(), 'karabooth-config-test-'));
  try {
    const version: Version = { id: 'one', title: 'Edited title', artist: 'Artist', rating: 'unrated', djCode: 'TPV', localLyricPairFormat: 'lrc-flac' };
    const source = { id: version.id, path: join(directory, 'song.mp4'), fingerprint: 'a'.repeat(64) };
    const privateCookiePath = join(directory, 'private-cookie-export.txt');
    const bundle = makeConfiguration({ ...DEFAULT_SETTINGS, hostZoom: 120,
      ytDlpCookiesFile: privateCookiePath, ytDlpCookiesEnabled: false }, DEFAULT_SHORTCUTS, [version], () => source);
    const file = join(directory, 'backup.json');
    saveConfiguration(file, bundle);
    assert.throws(() => saveConfiguration(file, bundle), /already exists|EEXIST/i);
    const imported = readConfiguration(file);
    assert.equal(imported.preferences.hostZoom, 120);
    assert.equal(imported.preferences.ytDlpCookiesFile, '');
    assert.equal(imported.preferences.ytDlpCookiesEnabled, DEFAULT_SETTINGS.ytDlpCookiesEnabled);
    assert.equal(imported.localRecordings[0].media.path, source.path);
    assert.equal(imported.localRecordings[0].version.localLyricPairFormat, 'lrc-flac');
    const first = mergeConfiguration(createInitialState('show', 'host'), imported, () => undefined);
    const second = mergeConfiguration(first.state, imported, () => first.media[0]);
    assert.equal(second.state.versions.length, 1);
    assert.equal(second.state.versions[0].title, 'Edited title');
    const legacy = parseConfiguration({ ...bundle, localRecordings: [{ version: { ...version, localLyricPairFormat: undefined }, media: source }] });
    assert.equal(mergeConfiguration(first.state, legacy, () => first.media[0]).state.versions[0].localLyricPairFormat, 'lrc-flac');
    assert.deepEqual(second.media, []);
    assert.throws(() => parseConfiguration({ ...bundle, localRecordings: [
      { version: { ...version, localLyricPairFormat: 'lrc-unknown' }, media: source },
    ] }), /invalid local/i);
    assert.throws(() => parseConfiguration({ ...bundle, localRecordings: [
      { version, media: { ...source, path: 'relative.mp4' } },
    ] }), /invalid local/i);
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test('portable configuration preserves TPV Kit source format and duration', () => {
  const directory = mkdtempSync(join(tmpdir(), 'karabooth-kit-config-'));
  try {
    const version: Version = { id: 'kit', title: 'Signal Check', artist: 'Fixture', rating: 'unrated', localFormat: 'tpvkit', localDurationSeconds: 45.5 };
    const media = { id: version.id, path: join(directory, 'fixture.TPVKIT'), fingerprint: 'a'.repeat(64) };
    const bundle = makeConfiguration(DEFAULT_SETTINGS, DEFAULT_SHORTCUTS, [version], () => media);
    const restored = mergeConfiguration(createInitialState('show', 'host'), parseConfiguration(bundle), () => undefined);
    assert.equal(restored.state.versions[0].localFormat, 'tpvkit'); assert.equal(restored.state.versions[0].localDurationSeconds, 45.5);
    assert.equal(restored.media[0].path, media.path);
    assert.throws(() => parseConfiguration({ ...bundle, localRecordings: [{ version: { ...version, localDurationSeconds: 0 }, media }] }), /invalid local/i);
    assert.throws(() => parseConfiguration({ ...bundle, localRecordings: [{ version, media: { ...media, path: join(directory, 'fixture.mp4') } }] }), /invalid local/i);
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test('portable configuration keeps directly played CDG songs linked to a ZIP or CDG', () => {
  const version: Version = { id: 'cdg', title: 'Song', artist: 'Fixture', rating: 'unrated', localFormat: 'cdg', localDurationSeconds: 200.5 };
  const media = { id: version.id, path: join(tmpdir(), 'fixture.ZIP'), fingerprint: 'a'.repeat(64) };
  const bundle = makeConfiguration(DEFAULT_SETTINGS, DEFAULT_SHORTCUTS, [version], () => media);
  const restored = mergeConfiguration(createInitialState('show', 'host'), parseConfiguration(bundle), () => undefined);
  assert.equal(restored.state.versions[0].localFormat, 'cdg'); assert.equal(restored.state.versions[0].localDurationSeconds, 200.5);
  assert.throws(() => parseConfiguration({ ...bundle, localRecordings: [{ version, media: { ...media, path: join(tmpdir(), 'fixture.tpvkit') } }] }), /invalid local/i);
  assert.doesNotThrow(() => parseConfiguration({ ...bundle, localRecordings: [{ version, media: { ...media, path: join(tmpdir(), 'fixture.cdg') } }] }));
});

test('QRs only share a live public room and validated custom destinations', () => {
  const online: InternetSessionStatus = {
    available: true, state: 'online', suggestedSlug: 'test-show', slug: 'test-show',
    joinUrl: 'https://queue.thepropervolume.com/test-show', guests: [], message: '',
  };
  assert.equal(roomShareUrl(online, ''), 'https://queue.thepropervolume.com/join/test-show');
  assert.equal(roomShareUrl(online, 'https://example.com/karaoke'), 'https://example.com/karaoke');
  assert.equal(roomShareUrl({ ...online, state: 'reconnecting' }, ''), null);
  assert.throws(() => parseSettings({ roomQrUrl: 'https://user:private@example.com' }), /public HTTP/i);
  assert.throws(() => parseSettings({ hostHandle: 'api' }), /host handle/i);
});
