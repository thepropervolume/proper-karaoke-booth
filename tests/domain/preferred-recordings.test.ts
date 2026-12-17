import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyCommand, createInitialState, searchableVersions, visibleVersions, type Command, type ShowState, type Version } from '../../src/domain';
import { playlistTracks } from '../../src/domain/playlist-tracks';
import { isVersionSuperseded, supersededRecordingIds } from '../../src/domain/preferred-recordings';
import { compileSongBlacklist } from '../../src/domain/song-blacklist';
import { DEFAULT_SOURCE_VISIBILITY } from '../../src/domain/settings';
import { unifiedLibrary } from '../../src/domain/unified-library';

const recording = (id: string, extra: Partial<Version> = {}): Version => ({
  id, artist: 'Sample Singer', title: 'Synthetic Pony Club', rating: 'clean', ...extra,
});

const host = (show: ShowState, command: Command) => applyCommand(show, {
  showId: show.showId, hostEpoch: show.hostEpoch, expectedRevision: show.revision,
  commandId: 'host-' + show.revision, actor: { role: 'host', id: 'host' }, command,
});

test('library search retires lower numeric tracks before filtering, while honoring DJ and provider identity', () => {
  const show = createInitialState('show', 'epoch');
  show.versions = [
    recording('older', { djCode: 'PVOL-0009', localAddedDate: '2026-12-17' }),
    recording('newer', { artist: ' Ｓample  singer ', title: 'SYNTHETIC PONY CLUB', djCode: 'pvol', trackNumber: '１０', localAddedDate: '2025-12-17' }),
    recording('other-dj', { djCode: 'XYZ-001', metadataFields: [{ name: 'Brand', value: 'Different producer' }] }),
    recording('provider', { source: { provider: 'karafun', catalog: 'catalog', songId: '40' } }),
    recording('other-title', { title: 'Something Else', djCode: 'PVOL-125' }),
    recording('removed-higher', { djCode: 'PVOL-125', removedFromLibrary: true }),
  ];
  assert.deepEqual([...supersededRecordingIds(show.versions)], ['older']);
  assert.deepEqual(searchableVersions(show).map(song => song.id), ['newer', 'other-dj', 'provider', 'other-title']);
  assert.equal(visibleVersions(show).some(song => song.id === 'older'), true);
  const query = (text: string) => unifiedLibrary(show, text, {}, 'import-oldest', 'all', []).map(song => song.id);
  assert.deepEqual(query('0009'), []);
  assert.deepEqual(query('synthetic pony'), ['newer', 'other-dj', 'provider']);
  show.policy.excludeVersionIds.push('newer');
  assert.deepEqual(query('synthetic pony'), ['other-dj', 'provider']);
  show.versions[1].removedFromLibrary = true;
  assert.deepEqual(query('synthetic pony'), ['older', 'other-dj', 'provider']);
});

test('legacy basename metadata and import order give host search and queue rules the same choice', () => {
  const show = createInitialState('show', 'epoch');
  show.versions = [
    recording('legacy', { artist: 'PVOL-127', title: 'Sample Singer - Synthetic Pony Club' }),
    recording('current'),
    recording('same-number-older', { djCode: 'pvol', trackNumber: '275', localAddedDate: '2024-12-17' }),
    recording('same-number-newer', { localAddedDate: '2026-12-17', metadataFields: [{ name: 'Catalog Number', value: 'PVOL_0275' }] }),
    recording('edited', { title: 'Intentional Alternate Take' }),
    recording('other-legacy', { artist: '', title: 'PVOL-100 - Sample Singer - Synthetic Pony Club' }),
  ];
  const filenames = { legacy: 'PVOL-127 - Sample Singer - Synthetic Pony Club.mp4',
    current: 'PVOL-275 - Sample Singer - Synthetic Pony Club.mp4',
    edited: 'PVOL-40 - Sample Singer - Synthetic Pony Club.mp4',
    'other-legacy': 'PVOL-100 - Sample Singer - Synthetic Pony Club.mp4' };
  const settings = { recordingFilenames: () => filenames };
  assert.deepEqual(supersededRecordingIds(show.versions, filenames), new Set(['legacy', 'same-number-older', 'current', 'other-legacy']));
  assert.deepEqual(searchableVersions(show, settings).map(song => song.id), ['same-number-newer', 'edited']);
  for (const song of show.versions) assert.equal(isVersionSuperseded(show.versions, song.id, settings), song.id !== 'same-number-newer' && song.id !== 'edited');
  assert.deepEqual(unifiedLibrary(show, 'synthetic pony', filenames, 'import-oldest', 'all', []).map(song => song.id), ['same-number-newer', 'edited']);
});

test('saved artist, title and track metadata own the recording after an unrelated rename', () => {
  const show = createInitialState('show', 'epoch');
  show.versions = [recording('older', { djCode: 'PVOL-0127' }), recording('winner', { djCode: 'PVOL', trackNumber: '0275' }),
    recording('different-title', { title: 'Edited Song', djCode: 'PVOL-0042' })];
  const filenames = {
    older: 'PVOL-0999 - Sample Singer - Synthetic Pony Club.mp4',
    winner: 'PVOL-0001 - Another Singer - Another Song.mp4',
    'different-title': 'PVOL-0042 - Sample Singer - Synthetic Pony Club.mp4',
  };
  assert.deepEqual(searchableVersions(show, { recordingFilenames: () => filenames }).map(song => song.id), ['winner', 'different-title']);
});

test('existing queue turns and playlists keep their original recording while new requests require the latest', () => {
  let show = createInitialState('show', 'epoch');
  show.versions.push(recording('older', { djCode: 'PVOL-127' }));
  const queued = host(show, { type: 'request', requestId: 'existing', singerId: null, versionId: 'older' });
  assert.equal(queued.outcome.ok, true);
  show = queued.state;
  show.versions.push(recording('newer', { djCode: 'PVOL-275' }));

  for (const command of [
    { type: 'request', requestId: 'stale', singerId: null, versionId: 'older' },
    { type: 'playNow', versionId: 'older', requestId: 'now', generationId: 'now-gen' },
  ] satisfies Command[]) {
    const refused = host(show, command);
    assert.equal(refused.outcome.ok, false);
    if (!refused.outcome.ok) assert.match(refused.outcome.message, /newer version/);
  }
  const reassign = host(show, { type: 'editRequest', requestId: 'existing', singerId: null, versionId: 'older' });
  assert.equal(reassign.outcome.ok, true);
  const stage = host(reassign.state, { type: 'stage', requestId: 'existing' });
  assert.equal(stage.outcome.ok, true);
  const playing = host(stage.state, { type: 'start', generationId: 'existing-gen' });
  assert.equal(playing.outcome.ok, true);
  assert.equal(playing.state.requests[0].versionId, 'older');
  const newRequest = host(playing.state, { type: 'request', requestId: 'latest', singerId: null, versionId: 'newer' });
  assert.equal(newRequest.outcome.ok, true);
  const staleEdit = host(newRequest.state, { type: 'editRequest', requestId: 'latest', singerId: null, versionId: 'older' });
  assert.equal(staleEdit.outcome.ok, false);

  const saved = playlistTracks([{ playlistId: 'saved', versionId: 'older' }], [], {
    show, availableVersions: searchableVersions(show), superseded: supersededRecordingIds(show.versions),
    missingMedia: new Set(), blacklist: compileSongBlacklist({ songBlacklist: [], artistBlacklist: [] }), sourceVisibility: DEFAULT_SOURCE_VISIBILITY,
  });
  assert.deepEqual(saved, [{ id: 'older', artist: 'Sample Singer', title: 'Synthetic Pony Club', status: 'superseded' }]);
});
