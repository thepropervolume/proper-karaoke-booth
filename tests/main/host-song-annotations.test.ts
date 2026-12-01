import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { applyCommand, createInitialState, type Command, type ShowState, type Version } from '../../src/domain';
import { MAX_HOST_SONG_NOTES_LENGTH, MAX_HOST_SONG_TAG_LENGTH, MAX_HOST_SONG_TAGS, parseHostSongAnnotations } from '../../src/domain/host-song-annotations';
import { libraryView } from '../../src/domain/library-view';
import { unifiedLibrary } from '../../src/domain/unified-library';
import { DEFAULT_SETTINGS } from '../../src/domain/settings';
import { DEFAULT_SHORTCUTS } from '../../src/domain/shortcuts';
import { makeConfiguration, mergeConfiguration } from '../../src/main/booth-configuration';
import { Store } from '../../src/main/store';
import { projectControlLibrary } from '../../src/control/library';
import { libraryTagOptions, matchesLibraryTag } from '../../src/renderer/LibraryTagFilter';

const song: Version = { id: 'local-song', title: 'Night Song', artist: 'Local Artist', rating: 'unrated' };
const annotations = { tags: ['Warm Up', 'Late Show'], notes: 'Microphone check\n♫ Move to stage left.' };

function edit(state: ShowState, patch: Partial<Extract<Command, { type: 'editVersion' }>> = {}, role: 'host' | 'singer' = 'host') {
  return applyCommand(state, { commandId: randomUUID(), showId: state.showId, hostEpoch: state.hostEpoch, expectedRevision: state.revision,
    actor: { role, id: 'user-1' }, command: { type: 'editVersion', id: song.id, title: song.title, artist: song.artist, ...patch } });
}

test('host annotations normalize multiple phrases, preserve note paragraphs and reject malformed fields', () => {
  assert.deepEqual(parseHostSongAnnotations({ tags: [' Warm  Up ', 'warm up', 'Late Show'], notes: 'Microphone check\r\n♫ Move to stage left.' }), annotations);
  for (const value of [
    { tags: ['  '], notes: '' },
    { tags: ['one,two'], notes: '' },
    { tags: Array(MAX_HOST_SONG_TAGS + 1).fill('tag'), notes: '' },
    { tags: ['x'.repeat(MAX_HOST_SONG_TAG_LENGTH + 1)], notes: '' },
    { tags: [], notes: 'x'.repeat(MAX_HOST_SONG_NOTES_LENGTH + 1) },
    { tags: [], notes: 'invalid\0data' },
    { tags: [], notes: '', unexpected: true },
  ]) assert.equal(parseHostSongAnnotations(value), null);
});

test('only hosts annotate Filesystem songs and tags participate only in host library search', () => {
  const state = createInitialState('show', 'host-epoch');
  state.versions = [song, { ...song, id: 'remote-song', source: { provider: 'karafun', catalog: 'catalog', songId: '2300' } }];
  assert.equal(edit(state, { hostAnnotations: annotations }, 'singer').outcome.ok, false);
  assert.equal(edit(state, { id: 'remote-song', hostAnnotations: annotations }).outcome.ok, false);
  const updated = edit(state, { hostAnnotations: annotations });
  assert.equal(updated.outcome.ok, true);
  assert.deepEqual(updated.state.versions[0].hostAnnotations, annotations);
  const queries = (query: string) => unifiedLibrary(updated.state, query, {}, 'import-oldest', 'all', []).map(item => item.id);
  assert.deepEqual(queries('WARM up'), [song.id]);
  assert.deepEqual(queries('stage left'), []);
  assert.deepEqual(libraryView(updated.state.versions, 'warm up', {}, 'import-oldest', 'all'), []);
  const tags = libraryTagOptions(updated.state.versions);
  assert.deepEqual(tags, [{ key: 'late show', label: 'Late Show' }, { key: 'warm up', label: 'Warm Up' }]);
  assert.equal(matchesLibraryTag(updated.state.versions[0], 'warm up'), true);
  assert.equal(matchesLibraryTag(updated.state.versions[0], 'warm'), false);
  assert.equal(matchesLibraryTag(updated.state.versions[1], 'warm up'), false);
});

test('annotations survive another edit, verified relink, reopen and private configuration, and stay out of guests’ data', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'tpv-private-annotations-'));
  const db = join(dir, 'show.sqlite');
  const original = { id: song.id, path: join(dir, 'old.mp4'), fingerprint: 'a'.repeat(64) };
  const linked = join(dir, 'new.mp4');
  let store: Store<ShowState> | undefined;
  try {
    store = await Store.openForHost(db);
    const state = createInitialState('show', 'host-epoch');
    state.versions = [song];
    store.save(state, [original]);
    const annotated = edit(state, { hostAnnotations: annotations });
    assert.equal(annotated.outcome.ok, true);
    store.save(annotated.state);
    const edited = edit(annotated.state, { title: 'Edited title', isDuet: true });
    assert.equal(edited.outcome.ok, true);
    store.save(edited.state);
    assert.equal(store.relinkMedia(original, linked), true);
    store.close(); store = undefined;
    store = await Store.openForHost(db);
    let current = store.load()!;
    assert.equal(store.media(song.id)?.path, linked);
    assert.equal(current.versions[0].title, 'Edited title');
    assert.deepEqual(current.versions[0].hostAnnotations, annotations);

    const exported = makeConfiguration(DEFAULT_SETTINGS, DEFAULT_SHORTCUTS, current.versions, id => store!.media(id));
    assert.deepEqual(exported.localRecordings[0].version.hostAnnotations, annotations);
    const legacy = makeConfiguration(DEFAULT_SETTINGS, DEFAULT_SHORTCUTS, [song], id => store!.media(id));
    assert.deepEqual(mergeConfiguration(current, legacy, id => store!.media(id)).state.versions[0].hostAnnotations, annotations);

    const cliLibrary = (text: string) => projectControlLibrary(current, current.versions, { text, cursor: null, limit: 50 }).items;
    assert.deepEqual(cliLibrary(''), [{ id: song.id, title: 'Edited title', artist: song.artist, rating: 'unrated', source: 'local' }]);
    assert.deepEqual(cliLibrary('warm up'), []);

    const remote = store.openRemoteQueue(() => DEFAULT_SETTINGS, next => { current = next; });
    const invite = remote.createInvitation(10000);
    const guest = remote.join(invite, 'guest-join-1', randomBytes(32).toString('base64url'), 'Guest', current.revision);
    assert.deepEqual(remote.snapshot(guest.session).catalog, [{ id: song.id, title: 'Edited title', artist: song.artist }]);
    assert.deepEqual(remote.catalog(guest.session, 0, 50, 'warm up').items, []);
    assert.deepEqual(remote.catalog(guest.session, 0, 50, 'Microphone check').items, []);
    const cleared = edit(current, { hostAnnotations: { tags: [], notes: '' } });
    assert.equal(cleared.outcome.ok, true);
    assert.deepEqual(cleared.state.versions[0].hostAnnotations, { tags: [], notes: '' });
  } finally {
    store?.close();
    rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  }
});
