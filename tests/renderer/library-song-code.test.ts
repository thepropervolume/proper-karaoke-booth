import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { readContainerMetadata } from '../../src/main/library-media-metadata';
import { brandForLibraryResult, catalogNumberForLibraryResult, djCodeForLibraryResult, trackNumberForLibraryResult } from '../../src/renderer/library-song-code';
import type { SongResult } from '../../src/renderer/unified-song-results';

const local: SongResult = {
  id: 'local-1', title: 'A Praise Chorus', artist: 'Jimmy Eat World', rating: 'unrated', persisted: true, resultProvider: 'local',
  djCode: 'OLD', trackNumber: '0428',
};

test('local DJ codes prefer CATALOGNUMBER, then currently configured filename templates, then import data', () => {
  const tags = readContainerMetadata({ format: { tags: { CatalogNumber: ' PVOL-0428 ' } } });
  assert.equal(djCodeForLibraryResult(local, { ...tags, filenameDjCode: 'FILENAME-0428' }), 'PVOL');
  assert.equal(trackNumberForLibraryResult(local, tags), '0428');
  assert.equal(catalogNumberForLibraryResult(local, tags), 'PVOL-0428');
  assert.equal(brandForLibraryResult(local, tags), 'The Proper Volume');
  assert.equal(djCodeForLibraryResult(local, { filenameDjCode: 'PVOL-0428' }), 'PVOL');
  assert.equal(djCodeForLibraryResult(local), 'OLD');
});

test('online display separates DJ prefixes from canonical catalog numbers and unknown codes', () => {
  const karaFun: SongResult = { ...local, resultProvider: 'karafun', source: { provider: 'karafun', catalog: 'catalog', songId: '12543' } };
  assert.equal(djCodeForLibraryResult(karaFun), 'KV');
  assert.equal(brandForLibraryResult(karaFun), 'KaraFun');
  assert.equal(trackNumberForLibraryResult(karaFun), '12543');
  assert.equal(catalogNumberForLibraryResult(karaFun), 'KV-12543');
  assert.equal(catalogNumberForLibraryResult({ ...karaFun, source: { provider: 'karafun', catalog: 'community', songId: '12543' } }), '');
  assert.equal(djCodeForLibraryResult({ ...karaFun, source: { provider: 'karafun', catalog: 'community', songId: '428' } }), 'KV');
  const videoId = 'a1b2c3d4E5f';
  const karaokeNerds: SongResult = { ...local, resultProvider: 'karaokenerds', catalogBrandCode: 'pvol', source: { provider: 'youtube', videoId } };
  assert.equal(djCodeForLibraryResult(karaokeNerds), 'PVOL');
  assert.equal(trackNumberForLibraryResult(karaokeNerds), '');
  assert.equal(catalogNumberForLibraryResult(karaokeNerds), '');
  const verified = { ...karaokeNerds, catalogNumber: 'PVOL-0123' };
  assert.equal(trackNumberForLibraryResult(verified), '0123');
  assert.equal(catalogNumberForLibraryResult(verified), 'PVOL-0123');
  assert.equal(djCodeForLibraryResult({ ...local, resultProvider: 'youtube', source: { provider: 'youtube', videoId } }), '');
  assert.equal(djCodeForLibraryResult({ ...local, resultProvider: 'partytyme', source: { provider: 'partytyme', catalog: 'consumer', videoId: '428' } }), 'PT');
  assert.equal(djCodeForLibraryResult({ ...local, resultProvider: 'sunfly',
    catalogOnly: { provider: 'sunfly', id: 'store:428', providerSku: 'SF-428', durationSeconds: null, language: null, webUrl: null, playbackAvailable: false, title: local.title, artist: local.artist },
  }), 'SF');
});
