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
  }, 'next_page');
  assert.deepEqual(parseBrowsePage(result, 'karaokenerds'), {
    items: [{ id: 'youtube_Video123456', title: 'Wonderwall', artist: 'Oasis', source: 'karaokenerds', recordingId: 'youtube:Video123456',
      brand: 'A-Brand', metadata: { brand: 'A-Brand', djCode: 'ABC', catalogNumber: 'ABC-0123', trackNumber: '0123',
        dateAdded: '2026-11-01', uploadDate: '2024-05-12' } }], nextCursor: 'another_page',
  });
});

test('standalone search drops old paid-source preferences and rejects their catalog IDs', () => {
  assert.deepEqual(chooseBrowseSources(['local', 'karafun', 'partytyme', 'karaokenerds']), ['karaokenerds']);
  for (const id of ['12345', 'PH12345']) {
    assert.throws(() => parseBrowsePage({ items: [{ id, title: 'Hello', artist: 'Adele' }] }, 'karaokenerds'), /Invalid catalog song/);
  }
});
