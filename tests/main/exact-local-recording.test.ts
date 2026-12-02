import assert from 'node:assert/strict';
import { test } from 'node:test';
import { lstat, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { applyCommand, createInitialState, type Envelope, type Version } from '../../src/domain';
import { catalogRequest } from '../../src/domain/catalog-request';
import { DEFAULT_SETTINGS } from '../../src/domain/settings';
import { ConfirmedCommunityRecordings, exactLocalRecording } from '../../src/main/exact-local-recording';
import { LibraryMediaMetadata } from '../../src/main/library-media-metadata';
import { fingerprintMedia } from '../../src/main/media-verification';

const remote: Version = { id: 'remote', artist: 'Example Artist', title: 'Example Song', rating: 'unrated', djCode: 'PVOL',
  discoveryOrigin: 'karaokenerds', source: { provider: 'youtube', videoId: 'Abcdefghijk' } };
const local = (id: string, trackNumber: string, additions: Partial<Version> = {}): Version => ({
  id, artist: remote.artist, title: remote.title, rating: 'unrated', djCode: 'PVOL', trackNumber, ...additions,
});
const media = (id: string) => ({ path: `${id}.mp4`, catalogTag: null });

test('exact local video preserves the full number, title and availability', () => {
  const show = createInitialState('show', 'epoch');
  show.versions = [local('new', '0303'), local('old', '0086'), local('short', '303'),
    local('instrumental', '0303', { title: 'Example Song (Instrumental)' })];
  assert.equal(exactLocalRecording(show, remote, DEFAULT_SETTINGS, 'PVOL-0303', () => false, media), 'new');
  assert.equal(exactLocalRecording(show, remote, DEFAULT_SETTINGS, 'PVOL-0086', () => false, media), 'old');
  assert.equal(exactLocalRecording(show, remote, DEFAULT_SETTINGS, 'PVOL', () => false, media), undefined);
  assert.equal(exactLocalRecording(show, remote, DEFAULT_SETTINGS, 'PVOL-0303', () => true, media), undefined);
  assert.equal(exactLocalRecording(show, remote, DEFAULT_SETTINGS, 'PVOL-0303', () => false, id => id === 'new' ? undefined : media(id)), undefined);
  show.versions.push(local('duplicate', '0303'));
  assert.equal(exactLocalRecording(show, remote, DEFAULT_SETTINGS, 'PVOL-0303', () => false, media), undefined);
});

test('legacy exact filenames match, conflicting metadata and local policy do not', () => {
  const show = createInitialState('show', 'epoch');
  const candidate: Version = { id: 'legacy', artist: remote.artist, title: remote.title, rating: 'unrated' };
  const file = () => ({ path: 'PVOL-0303 - Example Artist - Example Song.mp4', catalogTag: null });
  show.versions = [candidate];
  const resolve = () => exactLocalRecording(show, remote, DEFAULT_SETTINGS, 'PVOL-0303', () => false, file);
  assert.equal(resolve(), 'legacy');
  candidate.metadataFields = [{ name: 'Catalog Number', value: 'PVOL-0086' }];
  assert.equal(resolve(), undefined);
  delete candidate.metadataFields;
  show.policy.excludeVersionIds = ['legacy'];
  assert.equal(resolve(), undefined);
  assert.equal(exactLocalRecording(show, remote, { ...DEFAULT_SETTINGS, sourceVisibility: { ...DEFAULT_SETTINGS.sourceVisibility, local: false } },
    'PVOL-0303', () => false, file), undefined);
});

test('the catalog binding is scoped to a fresh authoritative search and exact video', () => {
  const catalog = new ConfirmedCommunityRecordings();
  const track = { youtubeId: 'Abcdefghijk', artist: remote.artist, title: remote.title, catalogNumber: 'PVOL-0303' };
  catalog.remember('one', [track], 0);
  assert.equal(catalog.numberFor('one', remote, 1), 'PVOL-0303');
  assert.equal(catalog.numberFor('two', remote, 1), undefined);
  assert.equal(catalog.numberFor('one', { ...remote, title: remote.title + ' (Lower Key)' }, 1), undefined);
  assert.equal(catalog.numberFor('one', { ...remote, source: { provider: 'youtube', videoId: 'abcdefghijk' } }, 1), undefined);
  assert.equal(catalog.numberFor('one', remote, 16 * 60_000), undefined);
  catalog.remember('one', [{ ...track, catalogNumber: undefined }], 2);
  assert.equal(catalog.numberFor('one', remote, 3), undefined);
  catalog.remember('one', [track, { ...track, catalogNumber: 'PVOL-0086' }], 4);
  assert.equal(catalog.numberFor('one', remote, 4), undefined);
});

test('a fresh catalog request substitutes without adding a remote version and replays after resolver changes', () => {
  const show = createInitialState('show', 'epoch');
  show.versions = [local('local', '0303')];
  const input = { track: { youtubeId: 'Abcdefghijk', artist: remote.artist, title: remote.title, brandCode: 'PVOL' },
    singerId: null, requestId: 'request' };
  const ids = { versionId: 'remote', commandId: 'command' };
  const resolve = () => 'local';
  const planned = catalogRequest(show, input, DEFAULT_SETTINGS, ids, 1, undefined, 'karaokenerds', resolve);
  assert.equal(planned.result.versionId, 'local');
  assert.deepEqual(planned.state.versions, show.versions);
  assert.equal(planned.state.requests[0].versionId, 'local');
  assert.equal(planned.state.playback, null);
  const restored = JSON.parse(JSON.stringify(planned.state));
  const replay = catalogRequest(restored, input, DEFAULT_SETTINGS, ids, 2);
  assert.equal(replay.state, restored);
  assert.equal(replay.result.versionId, 'local');
  assert.equal(catalogRequest(restored, { ...input, track: { ...input.track, youtubeId: 'otherVideo1' } }, DEFAULT_SETTINGS, ids, 2).result.ok, false);
  show.policy.includeVersionIds = ['local'];
  assert.equal(catalogRequest(show, input, DEFAULT_SETTINGS, ids, 2, undefined, 'karaokenerds', resolve).result.ok, false);
});

test('saved desktop and control requests retain the caller receipt and respect policy and duets', () => {
  const show = createInitialState('show', 'epoch');
  const duet = { ...remote, isDuet: true };
  show.versions = [duet, local('local', '0303')];
  show.singers = [{ id: 'one', name: 'One' }, { id: 'two', name: 'Two' }];
  const command: Envelope = { commandId: 'add', showId: show.showId, hostEpoch: show.hostEpoch, expectedRevision: show.revision,
    actor: { role: 'host', id: 'local-cli' }, command: { type: 'request', requestId: 'request', singerId: 'one', versionId: remote.id } };
  const added = applyCommand(show, command, DEFAULT_SETTINGS, 1, undefined, () => 'local');
  assert.equal(added.state.requests[0].versionId, 'local');
  const replayed = applyCommand(added.state, command, DEFAULT_SETTINGS, 2, undefined, () => { throw new Error('Replay must not look up media'); });
  assert.equal(replayed.state, added.state);
  assert.deepEqual(replayed.outcome, added.outcome);
  assert.equal(applyCommand(show, { ...command, command: { type: 'request', requestId: 'request',
    singerId: 'one', coSingerId: 'two', versionId: remote.id } },
    DEFAULT_SETTINGS, 1, undefined, () => 'local').state.requests[0].versionId, remote.id);
  show.policy.excludeVersionIds = [remote.id];
  assert.equal(applyCommand(show, command, DEFAULT_SETTINGS, 1, undefined, () => 'local').outcome.ok, false);
});

test('embedded catalog identity is required and must agree with the claimed local code', async t => {
  const folder = await mkdtemp(join(tmpdir(), 'tpv-catalog-evidence-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const path = join(folder, 'PVOL-0303 - Example Artist - Example Song.mp4');
  await writeFile(path, 'original synthetic recording');
  const { fingerprint } = await fingerprintMedia(path);
  const file = { id: 'local', path, fingerprint };
  const show = { ...createInitialState('show', 'epoch'), versions: [local(file.id, '0303')] };
  const resolve = async (metadata: LibraryMediaMetadata) => {
    const evidence = metadata.catalogTagFor(file, await lstat(path));
    return exactLocalRecording(show, remote, DEFAULT_SETTINGS, 'PVOL-0303', () => false, () => ({ ...file, ...evidence }));
  };
  const verify = (metadata: LibraryMediaMetadata) => metadata.verifyCatalogFiles([file], AbortSignal.timeout(2000));

  const mismatch = new LibraryMediaMetadata(async () => ({ format: { tags: { CATALOGNUMBER: 'PVOL-8888' } } }));
  await verify(mismatch);
  assert.equal((await lstat(path)).isFile(), true);
  assert.deepEqual(mismatch.catalogTagFor(file, await lstat(path)), { catalogTag: 'PVOL-8888' });
  assert.equal(await resolve(mismatch), undefined);

  const unavailable = new LibraryMediaMetadata(async () => { throw new Error('Probe unavailable'); });
  await verify(unavailable);
  assert.equal(unavailable.catalogTagFor(file, await lstat(path)), undefined);
  assert.equal(await resolve(unavailable), undefined);

  const duplicateTags = new LibraryMediaMetadata(async () => ({ format: { tags: { CATALOGNUMBER: 'PVOL-0303', catalognumber: 'PVOL-8888' } } }));
  await verify(duplicateTags);
  assert.equal(await resolve(duplicateTags), undefined);

  const absent = new LibraryMediaMetadata(async () => ({ format: {} }));
  await verify(absent);
  assert.deepEqual(absent.catalogTagFor(file, await lstat(path)), { catalogTag: null });
  assert.equal(await resolve(absent), 'local');

  const matching = new LibraryMediaMetadata(async () => ({ format: { tags: { CATALOGNUMBER: 'PVOL-0303' } } }));
  await verify(matching);
  assert.equal(await resolve(matching), 'local');

  await writeFile(path, 'different bytes with another size');
  assert.equal(await resolve(matching), undefined);
  await verify(matching);
  assert.equal(matching.catalogTagFor(file, await lstat(path)), undefined);
  assert.equal(await resolve(matching), undefined);
});
