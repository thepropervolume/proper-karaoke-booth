import assert from 'node:assert/strict';
import test from 'node:test';
import type { Version } from '../../src/domain';
import { acceptsTracks, artistSummaries, readPins, sameLink, visiblePins, type LibraryLink } from '../../src/renderer/library-pins';

test('sidebar restore keeps destination identities, order and the Other folder without stale counts or unrelated fields', () => {
  const list: LibraryLink = { kind: 'playlist', id: 'same', label: 'Classics' };
  const source: LibraryLink = { kind: 'folder', id: 'same', label: 'Classics' };
  const other: LibraryLink = { kind: 'folder', id: '', label: 'Other' };
  assert.equal(sameLink(list, source), false);
  assert.equal(sameLink(list, { ...list, label: 'Renamed' }), true);
  const pins = readPins(JSON.stringify([{ ...list, count: 999, unrelated: 42 }, false, list, other, source, { kind: 'unknown' }]));
  assert.deepEqual(pins, [list, other, source]);
  for (const bad of [null, 'bad json', 'null', '{}', '[null, 1, {}, "foo"]']) assert.deepEqual(readPins(bad), []);
});

test('account playlist pins stay within their signed-in account and cannot collide with other saved playlists', () => {
  const base: LibraryLink = { kind: 'account', label: 'Starred', id: 'starred' };
  const a = { ...base, accountKey: 'scope-a' };
  const b = { ...base, accountKey: 'scope-b' };
  const pins = readPins(JSON.stringify([base, a, b]));
  assert.deepEqual(visiblePins(pins), []);
  assert.deepEqual(visiblePins(pins, a.accountKey), [a]);
  assert.deepEqual(visiblePins(pins, b.accountKey), [b]);
  assert.deepEqual(visiblePins(pins, 'other'), []);
  assert.equal(sameLink(a, b), false);
});

test('only editable destinations are drop targets', () => {
  for (const kind of ['account', 'favorites', 'playlist', 'imported'] as const)
    assert.ok(acceptsTracks({ kind, id: 'id', label: 'Playlist' }));
  for (const kind of ['screen', 'collection', 'source', 'folder', 'genre', 'artist'] as const)
    assert.equal(acceptsTracks({ kind, id: 'id', label: 'Destination' }), false);
});

test('artist counts group trimmed exact credits and include duet totals and all visible sources', () => {
  const base: Version = { artist: 'Artist', id: '1', title: 'Title', rating: 'clean' };
  const rows = artistSummaries([base, { ...base, artist: ' Artist ', id: '2', isDuet: true,
    source: { provider: 'youtube', videoId: 'Abcdefghijl' }, discoveryOrigin: 'karaokenerds' },
    { ...base, artist: 'Artist & Friend', id: '3' }, { ...base, id: '4', removedFromLibrary: true }, { ...base, artist: ' ', id: '5' }]);
  assert.deepEqual(rows, [
    { name: 'Artist', count: 2, duets: 1, sources: new Set(['local', 'karaokenerds']) },
    { name: 'Artist & Friend', count: 1, duets: 0, sources: new Set(['local']) },
  ]);
});
