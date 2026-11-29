import { test } from 'node:test';
import assert from 'node:assert/strict';
import { activeLibrarySort, compareLibrarySortValues, cycleLibrarySort, DEFAULT_LIBRARY_RESULT_FIELDS, libraryColumns, parseLibraryResultFields } from '../../src/domain/library-result-fields';

test('result headers cycle ascending, descending and off, and moving columns restarts ascending', () => {
  const ascending = cycleLibrarySort('import-oldest', 'filename');
  assert.deepEqual(activeLibrarySort(ascending), { field: 'filename', direction: 'asc' });
  const descending = cycleLibrarySort(ascending, 'filename');
  assert.deepEqual(activeLibrarySort(descending), { field: 'filename', direction: 'desc' });
  assert.equal(activeLibrarySort(cycleLibrarySort(descending, 'filename')), null);
  assert.equal(cycleLibrarySort(descending, 'source'), 'source-asc');
});

test('discovered custom columns persist and support hyphenated names in the sort key', () => {
  const fields = libraryColumns([
    { metadataFields: [{ name: 'Album-Side', value: 'B' }, { name: 'Brand', value: 'KaraFun' }] },
    { metadataFields: [{ name: 'ALBUM-SIDE', value: 'A' }] },
  ], ['title', 'custom:edition']);
  assert.deepEqual(fields.filter(field => field.id.startsWith('custom:')), [
    { id: 'custom:album-side', label: 'Album-Side' }, { id: 'custom:edition', label: 'edition' },
  ]);
  assert.deepEqual(activeLibrarySort(cycleLibrarySort('import-oldest', 'custom:album-side')), { field: 'custom:album-side', direction: 'asc' });
});

test('sorting compares real values naturally and keeps unknown fields at the end in either direction', () => {
  assert.ok(compareLibrarySortValues('Track 2.mp4', 'Track 12.mp4', 'asc') < 0);
  assert.ok(compareLibrarySortValues('2024-10-01', '2024-02-01', 'asc') > 0);
  assert.ok(compareLibrarySortValues(119, 120, 'asc') < 0);
  assert.ok(compareLibrarySortValues(119, 120, 'desc') > 0);
  for (const direction of ['asc', 'desc'] as const) {
    assert.ok(compareLibrarySortValues(undefined, 120, direction) > 0);
    assert.ok(compareLibrarySortValues(' ', 'Known filename', direction) > 0);
    assert.equal(compareLibrarySortValues(null, undefined, direction), 0);
  }
});


test('BPM and Key are optional library fields while saved selections are preserved', () => {
  assert.ok(!DEFAULT_LIBRARY_RESULT_FIELDS.includes('bpm') && !DEFAULT_LIBRARY_RESULT_FIELDS.includes('key'));
  assert.deepEqual(parseLibraryResultFields(['title', 'bpm', 'key']), ['title', 'bpm', 'key']);
});
