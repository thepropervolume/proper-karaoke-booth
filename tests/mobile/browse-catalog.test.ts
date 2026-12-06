import assert from 'node:assert/strict';
import test from 'node:test';
import { matchesCatalogQuery, normalizeGuestCatalogQuery } from '../../src/domain/guest-catalog-search';
import { chooseBrowseSources, parseBrowsePage } from '../../src/mobile/browse-catalog';
import { searchMobileCatalog } from '../../src/relay/mobile-catalog';

const json = (value: unknown) => Response.json(value);

test('copied search terms drop stray edge periods and preserve meaningful punctuation', () => {
  for (const query of ['Nashville', 'Nashville.', '.Nashville', ' .Nashville... ']) {
    assert.equal(normalizeGuestCatalogQuery(query), 'Nashville');
    assert(matchesCatalogQuery({ artist: 'Nashville Cast', title: 'A Life That’s Good' }, query));
  }
  assert.equal(normalizeGuestCatalogQuery('R.E.M.'), 'R.E.M.');
  assert.equal(normalizeGuestCatalogQuery('.38 Special'), '.38 Special');
  assert.equal(normalizeGuestCatalogQuery('St. Louis.'), 'St. Louis');
  assert.equal(normalizeGuestCatalogQuery('...'), '');
});

test('public Karaoke Nerds page retains an exact recording ID and continues the same cursor search', async () => {
  const result = await searchMobileCatalog('.Oasis.', undefined, async (input, init) => {
    assert.equal(String(input), 'http://127.0.0.1:8765/v1/catalog/public/tracks?q=Oasis&limit=50&cursor=next_page');
    assert.equal(init?.credentials, 'omit');
    return json({ items: [{ youtubeId: 'Video123456', artist: 'Oasis', title: 'Wonderwall', brandSlug: 'A-Brand', brandCode: 'ABC',
      catalogNumber: 'ABC-0123', dateAdded: '2026-11-01', uploadDate: '2024-05-12', path: '/private/video' }], nextCursor: 'another_page' });
  }, { source: 'karaokenerds', cursor: 'next_page' });
  assert.deepEqual(parseBrowsePage(result, 'karaokenerds'), {
    items: [{ id: 'youtube_Video123456', title: 'Wonderwall', artist: 'Oasis', source: 'karaokenerds', recordingId: 'youtube:Video123456',
      brand: 'A-Brand', metadata: { brand: 'A-Brand', djCode: 'ABC', catalogNumber: 'ABC-0123', trackNumber: '0123',
        dateAdded: '2026-11-01', uploadDate: '2024-05-12' } }], nextCursor: 'another_page',
  });
});

test('public paid catalogs return metadata only; a Party Tyme Pro code never becomes a consumer recording ID', async () => {
  for (const [source, id] of [['karafun', '12345'], ['partytyme', 'PH12345']] as const) {
    const result = await searchMobileCatalog('Adele.', undefined, async (input, init) => {
      assert.equal(String(input), 'http://127.0.0.1:8768/search?source=' + source + '&q=Adele');
      assert.equal(init?.redirect, 'error');
      assert.equal(new Headers(init?.headers).has('Authorization'), false);
      return json({ items: [{ id, artist: 'Adele', title: 'Hello', videoUrl: 'private', token: 'private',
        metadata: { durationSeconds: 226, isDuet: false, brand: 'https://private', catalogNumber: 'C:\\private\\file', token: 'private' } }] });
    }, { source, cursor: null });
    const row = parseBrowsePage(result, source).items[0];
    assert.equal(row.recordingId, source === 'karafun' ? 'karafun:catalog:12345' : undefined);
    assert.equal(row.metadata?.catalogNumber, source === 'karafun' ? 'KV-12345' : 'PH12345');
    assert.equal(row.metadata?.brand, source === 'karafun' ? 'KaraFun' : 'Party Tyme Karaoke');
    assert.deepEqual(result.items, [{ id, artist: 'Adele', title: 'Hello', metadata: { durationSeconds: 226, isDuet: false } }]);
  }
  assert.throws(() => parseBrowsePage({ items: [{ id: '9234', title: 'Wrong edition', artist: 'Adele' }] }, 'partytyme'), /Invalid catalog song/);
  assert.deepEqual(chooseBrowseSources(['local', 'karafun', 'karafun', 'partytyme', 'youtube']), ['karafun', 'partytyme']);
});
