import assert from 'node:assert/strict';
import test from 'node:test';
import { createInitialState, type ShowState, type Version } from '../../src/domain';
import { DEFAULT_SETTINGS } from '../../src/domain/settings';
import { Store } from '../../src/main/store';
import { planPlaylistSave } from '../../src/main/playlist-save';

const song = (id: string): Version => ({ id, title: 'Title ' + id, artist: 'Example', rating: 'clean' });
const fixture = (): ShowState => ({
  ...createInitialState('show', 'host'),
  singers: [{ id: 'singer', name: 'Singer' }, { id: 'former', name: 'Former', archived: true }],
  versions: [song('a'), song('b')],
});

test('batch favorites are created on demand for active singers and reused without duplicates', t => {
  const state = fixture();
  const db = new Store<ShowState>(':memory:');
  t.after(() => db.close());
  db.save(state);
  const destination = { kind: 'favorites' as const, singerId: 'singer' };
  db.savePlaylistSelection(state, destination, ['a', 'b', 'a'], false);
  db.savePlaylistSelection(state, destination, ['a'], false);
  const lists = db.collections.snapshot();
  assert.deepEqual(lists.playlists.map(p => p.name), ['KJ Picks', 'Favorites']);
  assert.equal(lists.playlists[1].singerId, 'singer');
  assert.deepEqual(lists.items.map(item => item.versionId), ['a', 'b']);
  assert.throws(() => db.savePlaylistSelection(state, { ...destination, singerId: 'former' }, ['a'], false), /active singer/);
  db.savePlaylistSelection(state, { kind: 'new', name: ' Duets ', singerId: null }, ['b'], false);
  assert.equal(db.collections.snapshot().playlists[2].name, 'Duets');
  assert.throws(() => db.savePlaylistSelection(state, { kind: 'new', name: 'duets', singerId: null }, ['a'], false), /different/);
  assert.equal(db.collections.snapshot().items.length, 3);
});

test('playlist saves resolve discoveries once by provider identity and roll back stale destinations', t => {
  const db = new Store<ShowState>(':memory:');
  t.after(() => db.close());
  const state = fixture();
  db.save(state);
  const discovery: Version = { ...song('verified'), source: { provider: 'youtube', videoId: 'ABCDEFGHIJK' } };
  const request = { target: { kind: 'new', name: 'My Picks', singerId: 'singer' },
    tracks: ['b', { kind: 'youtube', videoId: 'ABCDEFGHIJK', searchId: 'receipt' }, { kind: 'youtube', videoId: 'ABCDEFGHIJK', searchId: 'receipt' }] };
  const planned = planPlaylistSave(request, state, DEFAULT_SETTINGS, () => discovery);
  assert.equal(planned.next.versions.length, 3);
  assert.deepEqual(planned.versions.map(v => v.id), ['b', 'verified']);
  assert.throws(() => db.savePlaylistSelection(planned.next, { kind: 'playlist', id: 'missing' }, ['b', 'verified'], true), /available/);
  assert.deepEqual(db.load(), state);
  assert.equal(db.collections.snapshot().items.length, 0);
  assert.equal(planned.target.kind, 'new');
  db.savePlaylistSelection(planned.next, planned.target, ['b', 'verified'], true);
  assert.deepEqual(db.load(), planned.next);
  assert.deepEqual(db.collections.snapshot().items.map(row => row.versionId), ['b', 'verified']);
  assert.equal(planPlaylistSave(request, planned.next, DEFAULT_SETTINGS, () => discovery).next, planned.next);
  const blocked = { ...planned.next, policy: { ...state.policy, excludeVersionIds: ['verified'] } };
  assert.throws(() => planPlaylistSave(request, blocked, DEFAULT_SETTINGS, () => discovery), /unavailable/);
});

test('batch misdirected to imported playlist rolls back earlier moves', t => {
  const db = new Store<ShowState>(':memory:');
  t.after(() => db.close());
  const state = fixture();
  db.saveImportedMedia(state, [{ id: 'a', path: 'sample.mp4', fingerprint: 'a'.repeat(64) }]);
  const id = 'imported-custom-12345678-abcd-abcd-abcd-123456789abc';
  db.collections.mutate({ type: 'create-imported', id, name: 'Originals' }, state.singers, state.versions);
  const before = db.collections.snapshot().imported.items;
  assert.throws(() => db.savePlaylistSelection(state, { kind: 'imported', id }, ['a', 'b'], false), /filesystem/);
  assert.deepEqual(db.collections.snapshot().imported.items, before);
  db.savePlaylistSelection(state, { kind: 'imported', id }, ['a'], false);
  assert.deepEqual(db.collections.snapshot().imported.items.map(row => ({ ...row })), [{ playlistId: id, versionId: 'a' }]);
});

test('invalid destinations, missing IDs, oversized batches and extra private fields are rejected', () => {
  const state = fixture();
  const plan = (target: unknown, tracks: unknown = ['a']) => planPlaylistSave({ target, tracks }, state, DEFAULT_SETTINGS, () => song('invalid'));
  const local = { kind: 'playlist', id: 'kj-picks' };
  for (const invalid of [null, {}, { kind: 'account', id: 'list' }, { ...local, token: 'token' },
    { kind: 'new', singerId: null, name: ' ' }, { kind: 'new', singerId: 'singer', name: 'a'.repeat(101) }]) {
    assert.throws(() => plan(invalid));
  }
  for (const tracks of [[], ['missing'], ['a', 'missing'], Array(1001).fill('a'), [{}]]) assert.throws(() => plan(local, tracks));
});
