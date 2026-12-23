import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyCommand, createInitialState, orderedFuture, type Command } from '../../src/domain/index';
import { DEFAULT_SETTINGS, parseSettings } from '../../src/domain/settings';
import { effectiveBumperVolume } from '../../src/domain/bumper-settings';
import { searchSourceChoices, sourceSearchPatch } from '../../src/domain/source-visibility';

test('bumper volume inherits the saved song volume once and then validates independently', () => {
  assert.equal(parseSettings({ masterVolume: 0.42 }).bumperVolume, 0.42);
  const configured = parseSettings({ masterVolume: 0.42, bumperVolume: 0 });
  assert.equal(configured.masterVolume, 0.42);
  assert.equal(parseSettings({ ...configured, masterVolume: 0.8 }).bumperVolume, 0);
  for (const bumperVolume of [-0.1, 1.01, Infinity, '0.5', null]) {
    assert.throws(() => parseSettings({ bumperVolume }), /Bumper volume/);
  }
});

test('bumper mute preserves the saved level and affects only bumper output', () => {
  const settings = parseSettings({ masterVolume: 0.64, bumperVolume: 0.27 });
  assert.equal(settings.bumperMuted, false);
  assert.equal(effectiveBumperVolume(settings), 0.27);
  const muted = parseSettings({ ...settings, bumperMuted: true });
  assert.equal(effectiveBumperVolume(muted), 0);
  assert.equal(muted.bumperVolume, 0.27);
  assert.equal(muted.masterVolume, 0.64);
  assert.equal(effectiveBumperVolume(parseSettings({ ...muted, bumperMuted: false })), 0.27);
  for (const bumperMuted of ['false', 0, null]) {
    assert.throws(() => parseSettings({ bumperMuted }), /Bumper mute/);
  }
});

test('settings have validated defaults and reject malformed or misspelled values', () => {
  assert.deepEqual(parseSettings({}), DEFAULT_SETTINGS);
  assert.equal(parseSettings({ settingsVersion: 4 }).libraryDefaultSort, 'date-desc');
  assert.equal(parseSettings({ libraryDefaultSort: 'filename-asc' }).libraryDefaultSort, 'filename-asc');
  assert.equal(parseSettings({ libraryDefaultSort: 'custom:album-side-desc' }).libraryDefaultSort, 'custom:album-side-desc');
  const catalog = parseSettings({ libraryDefaultSort: 'custom:catalog number-desc', libraryResultFields: ['title', 'custom:catalog number'] });
  assert.equal(catalog.libraryDefaultSort, 'catalogNumber-desc');
  assert.deepEqual(catalog.libraryResultFields, ['title', 'catalogNumber']);
  for (const sort of ['date', 'unknown-desc', 'artist-sideways', null]) {
    assert.throws(() => parseSettings({ libraryDefaultSort: sort }), /Invalid default library sort/);
  }
  assert.equal(parseSettings({ autoApprove: false }).autoApprove, false);
  assert.equal(parseSettings({ layout: 'rotation' }).layout, 'rotation');
  assert.equal(parseSettings({ layout: 'library' }).layout, 'library');
  assert.equal(parseSettings({ masterVolume: 0 }).masterVolume, 0);
  assert.equal(parseSettings({ masterVolume: 0.42 }).masterVolume, 0.42);
  assert.deepEqual(parseSettings({ metadataTemplates: ['${Artist} - ${Title}'] }).metadataTemplates, ['${Artist} - ${Title}']);
  assert.throws(() => parseSettings({ metadataTemplates: ['${Artist}${Title}'] }));
  assert.equal(parseSettings({ showNextSingers: true }).showNextSingers, true);
  assert.throws(() => parseSettings({ showDisplayLogo: 'yes' }));
  for (const masterVolume of [-1, 1.1, '0.5', null]) assert.throws(() => parseSettings({ masterVolume }));
  assert.throws(() => parseSettings({ layout: 'unknown' }));
  assert.throws(() => parseSettings({ autoApprove: 'false' }));
  assert.throws(() => parseSettings({ autoAprove: false }));
  for (const key of ['constructor', '__proto__', 'toString']) assert.throws(() => parseSettings(JSON.parse(`{"${key}": true}`)), /Unknown settings/);
  assert.equal(parseSettings({}).audioOutputId, '');
  assert.equal(parseSettings({}).autoBumper, true);
  assert.equal(parseSettings({}).includeBuiltInBumpers, true);
  assert.equal(parseSettings({ includeBuiltInBumpers: false }).includeBuiltInBumpers, false);
  assert.throws(() => parseSettings({ includeBuiltInBumpers: 'false' }));
  assert.equal(parseSettings({}).photoReviewRequired, true);
  assert.equal(parseSettings({ settingsVersion: 4, photoReviewRequired: false }).photoReviewRequired, false);
  for (const photoReviewRequired of ['false', 0, null]) assert.throws(() => parseSettings({ photoReviewRequired }), /photo review setting/);
  assert.equal(parseSettings({}).applauseEnabled, true);
  assert.equal(parseSettings({ settingsVersion: 4, applauseEnabled: false }).applauseVolume, 0.75);
  for (const applauseVolume of [0, 0.65, 1]) assert.equal(parseSettings({ applauseVolume }).applauseVolume, applauseVolume);
  for (const applauseVolume of [-0.01, 1.01, '0.65', null, NaN]) assert.throws(() => parseSettings({ applauseVolume }), /Invalid applause volume/);
  assert.equal(parseSettings({}).pointsEnabled, true);
  assert.equal(parseSettings({ applauseEnabled: false }).applauseEnabled, false);
  assert.equal(parseSettings({ pointsEnabled: false }).pointsEnabled, false);
  assert.throws(() => parseSettings({ applauseEnabled: 'false' }), /applause or points/);
  assert.throws(() => parseSettings({ pointsEnabled: null }), /applause or points/);
  assert.equal(parseSettings({}).autoBumperTrackId, 'builtin-de-sofa');
  assert.equal(parseSettings({ autoBumper: true, autoBumperTrackId: 'chosen-track' }).autoBumperTrackId, 'chosen-track');
  for (const invalid of [{ autoBumper: 'yes' }, { autoBumperTrackId: '' }, { autoBumperTrackId: 'x'.repeat(129) }]) assert.throws(() => parseSettings(invalid));
  assert.equal(parseSettings({}).maxFutureRequestsPerSinger, 3);
  assert.equal(parseSettings({ maxFutureRequestsPerSinger: 0 }).maxFutureRequestsPerSinger, 0);
  assert.equal(parseSettings({ maxFutureRequestsPerSinger: 50 }).maxFutureRequestsPerSinger, 50);
  for (const value of [-1, 51, 1.5, null, '3']) assert.throws(() => parseSettings({ maxFutureRequestsPerSinger: value }));
  assert.equal(parseSettings({}).singerDisplayFullscreen, false);
  assert.equal(parseSettings({ singerDisplayFullscreen: true }).singerDisplayFullscreen, true);
  assert.throws(() => parseSettings({ singerDisplayFullscreen: 'yes' }));
  assert.equal(parseSettings({ audioOutputId: 'speaker-123' }).audioOutputId, 'speaker-123');
  assert.throws(() => parseSettings({ audioOutputId: 42 }));
  assert.throws(() => parseSettings({ audioOutputId: 'x'.repeat(1025) }));
});

test('YouTube cookies settings retain the default discovery and accept a selected private path', () => {
  const defaults = parseSettings({});
  assert.equal(defaults.ytDlpCookiesEnabled, true);
  assert.equal(defaults.ytDlpCookiesFile, '');
  for (const ytDlpCookiesFile of ['/private/cookies.txt', 'C:\\Private Folder\\cookies.txt']) {
    const settings = parseSettings({ ytDlpCookiesEnabled: false, ytDlpCookiesFile });
    assert.equal(settings.ytDlpCookiesFile, ytDlpCookiesFile);
    assert.equal(settings.ytDlpCookiesEnabled, false);
  }
  for (const ytDlpCookiesFile of ['cookies.txt', 'fake\ncookies.txt', null, 42])
    assert.throws(() => parseSettings({ ytDlpCookiesFile }), /YouTube cookies file/);
  assert.throws(() => parseSettings({ ytDlpCookiesEnabled: 'false' }), /YouTube cookies file/);
});

test('provider search settings migrate old files and keep secrets outside settings', () => {
  const settings = parseSettings({});
  assert.equal(settings.providerCatalogEnabled, true);
  assert.equal(settings.showUnavailableSources, false);
  assert.equal(parseSettings({ showUnavailableSources: true }).showUnavailableSources, true);
  assert.deepEqual(settings.providerCatalogProfiles, { karafun: '', partytyme: '', sunfly: '', stingray: '' });
  const profiles = { ...settings.providerCatalogProfiles, stingray: '/private/stingray.json' };
  const saved = parseSettings({ providerCatalogEnabled: false, providerCatalogProfiles: profiles });
  profiles.stingray = '/later'; assert.equal(saved.providerCatalogProfiles.stingray, '/private/stingray.json');
  assert.equal(saved.providerCatalogEnabled, false);
  for (const value of [false, {}, { ...profiles, surprise: 'secret' }, { ...profiles, sunfly: 'relative/file' }, { ...profiles, sunfly: 'bad\npath' }]) assert.throws(() => parseSettings({ providerCatalogProfiles: value }));
  assert.throws(() => parseSettings({ providerCatalogEnabled: 'yes' }));
});

test('search switches respect the legacy YouTube preference and re-enable an opted-in developer catalog', () => {
  const settings = parseSettings({
    providerCatalogEnabled: false, youtubeSearchEnabled: false,
    sourceVisibility: { ...DEFAULT_SETTINGS.sourceVisibility, sunfly: false },
  });
  const visible = searchSourceChoices(settings);
  assert.equal(visible.youtube, false);
  assert.equal(sourceSearchPatch(settings, { ...visible, local: false }).providerCatalogEnabled, false);
  const patch = sourceSearchPatch(settings, { ...visible, sunfly: true, youtube: true });
  const saved = parseSettings({ ...settings, ...patch });
  assert.equal(saved.youtubeSearchEnabled, true);
  assert.equal(saved.sourceVisibility.sunfly, true);
  assert.equal(saved.providerCatalogEnabled, true);
});

test('auto approval and queue modes determine staging while preserving the locked song', () => {
  let state = createInitialState('show', 'epoch');
  let n = 0;
  const send = (command: Command, rotationMode: 'singer' | 'fifo' = 'singer', autoApprove = true) => {
    const result = applyCommand(state, { commandId: `${++n}`, showId: 'show', hostEpoch: 'epoch', expectedRevision: state.revision, actor: { role: 'host', id: 'host' }, command }, { autoApprove, rotationMode });
    assert.equal(result.outcome.ok, true, JSON.stringify(result.outcome)); state = result.state;
  };
  send({ type: 'addVersion', version: { id: 'v', title: 'Song', artist: 'Artist', rating: 'clean' } });
  for (const id of ['a', 'b']) send({ type: 'addSinger', singer: { id, name: id } });
  for (const [id, singerId] of [['a1', 'a'], ['a2', 'a'], ['b1', 'b']]) send({ type: 'request', requestId: id, singerId, versionId: 'v' });
  assert.deepEqual(orderedFuture(state, 'singer').map(r => r.id), ['a1', 'b1', 'a2']);
  assert.deepEqual(orderedFuture(state, 'fifo').map(r => r.id), ['a1', 'a2', 'b1']);
  send({ type: 'stage' }, 'singer');
  assert.equal(orderedFuture(state, 'fifo')[0].id, 'a1');
  send({ type: 'release' });
  send({ type: 'stage' }, 'fifo');
  assert.equal(state.stagedRequestId, 'a1');
  send({ type: 'start', generationId: 'g' });
  send({ type: 'stage' }, 'fifo');
  assert.equal(state.stagedRequestId, 'a2');
  send({ type: 'request', requestId: 'b2', singerId: 'b', versionId: 'v' }, 'fifo', false);
  assert.equal(state.requests.find(r => r.id === 'b2')?.status, 'pending');
});

test('FIFO follows request time when older pending requests are approved later', () => {
  let state = createInitialState('show', 'epoch');
  let n = 0;
  const send = (command: Command) => {
    const result = applyCommand(state, { commandId: `${++n}`, showId: 'show', hostEpoch: 'epoch', expectedRevision: state.revision, actor: { role: 'host', id: 'host' }, command }, { autoApprove: false, rotationMode: 'fifo' });
    assert.equal(result.outcome.ok, true); state = result.state;
  };
  send({ type: 'addVersion', version: { id: 'v', title: 'Song', artist: '', rating: 'clean' } });
  send({ type: 'addSinger', singer: { id: 'a', name: 'A' } });
  send({ type: 'request', requestId: 'first', singerId: 'a', versionId: 'v' });
  send({ type: 'request', requestId: 'second', singerId: 'a', versionId: 'v' });
  send({ type: 'accept', requestId: 'second' });
  send({ type: 'accept', requestId: 'first' });
  // Serialized old shows already contain their requests in arrival order.
  state = JSON.parse(JSON.stringify(state));
  assert.deepEqual(orderedFuture(state, 'fifo').map(r => r.id), ['first', 'second']);
  send({ type: 'stage' });
  assert.equal(state.stagedRequestId, 'first');
});


test('source visibility defaults on for old files and validates each persisted switch', () => {
  const defaults = parseSettings({}).sourceVisibility;
  assert.deepEqual(defaults, { local: true, dropbox: true, 'google-drive': true, ftp: true, karaokenerds: true, youtube: true, karafun: true, partytyme: true, singa: false, sunfly: true, stingray: true });
  const { 'google-drive': _drive, ftp: _ftp, singa: _singa, ...previous } = defaults;
  assert.deepEqual(parseSettings({ sourceVisibility: { ...previous, local: false } }).sourceVisibility, { ...defaults, local: false });
  for (const key of Object.keys(defaults) as (keyof typeof defaults)[]) {
    const changed = { ...defaults, [key]: false };
    assert.equal(parseSettings({ sourceVisibility: changed }).sourceVisibility[key], false);
  }
  assert.throws(() => parseSettings({ sourceVisibility: { ...defaults, local: 'false' } }), /source visibility/i);
  assert.throws(() => parseSettings({ sourceVisibility: { ...defaults, unknown: true } }), /source visibility/i);
  assert.throws(() => parseSettings({ sourceVisibility: { local: false } }), /source visibility/i);
});

test('legacy files keep queue presentation and both sets of public totals off by default', () => {
  const saved = parseSettings({ settingsVersion: 4, showNextSingers: true });
  assert.equal(saved.showNextSingers, true);
  assert.equal(saved.showQueueBetweenSongs, false);
  assert.equal(saved.showIntermissionPoints, false);
  assert.equal(saved.showIntermissionSongsSung, false);
  assert.equal(saved.queueDisplayContent, 'rotation');
  assert.equal(saved.showQueueDisplayPoints, false);
  assert.equal(saved.showQueueDisplaySongsSung, false);
  assert.equal(saved.queueDisplayLargeText, false);
  assert.equal(saved.queueDisplayAutoCycle, false);

  const venue = parseSettings({ ...saved, queueDisplayContent: 'all-singers', showQueueDisplayPoints: true,
    showQueueDisplaySongsSung: true, queueDisplayLargeText: true, queueDisplayAutoCycle: true });
  assert.equal(venue.queueDisplayContent, 'all-singers');
  assert.equal(venue.showQueueDisplayPoints, true);
  assert.equal(venue.showQueueDisplaySongsSung, true);
  assert.equal(venue.queueDisplayLargeText, true);
  assert.equal(venue.queueDisplayAutoCycle, true);
  assert.equal(venue.showIntermissionPoints, false);
  assert.equal(venue.showIntermissionSongsSung, false);
  assert.deepEqual(parseSettings(JSON.parse(JSON.stringify(venue))), venue);

  assert.throws(() => parseSettings({ queueDisplayContent: 'public' }), /Queue Display content/);
  assert.throws(() => parseSettings({ showQueueBetweenSongs: 'true' }), /showQueueBetweenSongs/);
  assert.throws(() => parseSettings({ showIntermissionPoints: 1 }), /showIntermissionPoints/);
  assert.throws(() => parseSettings({ queueDisplayAutoCycle: null }), /queueDisplayAutoCycle/);
});
