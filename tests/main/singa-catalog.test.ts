import test from 'node:test';
import assert from 'node:assert/strict';
import { parseSingaSearchPage } from '../../src/main/singa-catalog';

test('Singa search maps distinct arrangements and keeps only recording metadata', () => {
  const recordings = parseSingaSearchPage({ songs: { items: [{
    id: 250, name: 'Demo Song', artists: [{ name: 'Demo Artist' }], year: 2024,
    genres: [{ name: 'Pop' }, { name: 'Rock' }, { name: 'Pop' }],
    variants: [
      { id: 71, catalog_code: 'DEMO-10', duration: 154, is_duet: false, is_explicit: true,
        available_markets: ['US', 'CA', 'US', 'undefined'], lyrics: 'private lyrics', audio: 'private media', preview: 'private preview' },
      { id: 72, catalog_code: 'DEMO-10', duration: 153, is_duet: true },
      { id: 72 }, { id: 0 },
    ],
  }] } });
  assert.deepEqual(recordings[0], {
    id: 'singa:250:71', songId: 250, variantId: 71, title: 'Demo Song', artist: 'Demo Artist', year: 2024,
    genres: ['Pop', 'Rock'], catalogCode: 'DEMO-10', durationSeconds: 154, isDuet: false, isExplicit: true, markets: ['US', 'CA'],
  });
  assert.deepEqual(recordings.map(row => row.id), ['singa:250:71', 'singa:250:72']);
  assert.equal(recordings[1].isDuet, true);
  assert.equal(recordings[1].isExplicit, null);
  assert.doesNotMatch(JSON.stringify(recordings), /private/);
});

test('Singa search rejects unrelated documents and ignores invalid recording IDs and credits', () => {
  assert.throws(() => parseSingaSearchPage({ artists: { items: [] } }), /Singa search response/);
  assert.throws(() => parseSingaSearchPage({ songs: { items: Array(101).fill(null) } }), /up to 100 songs/);
  assert.deepEqual(parseSingaSearchPage({ songs: { items: [
    { id: '250', name: 'Demo Song', artists: [{ name: 'Demo Artist' }], variants: [{ id: 71 }] },
    { id: 250, name: 'Demo Song', artists: [{ name: '' }], variants: [{ id: 71 }] },
    { id: 250, name: 'Demo Song', artists: [{ name: 'Demo Artist' }], variants: [{ id: -1 }] },
  ] } }), []);
});
