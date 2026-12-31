import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pageSelection, renderedRowRanges } from '../../src/renderer/rendered-rows';

test('a short list is drawn in full', () => {
  assert.deepEqual(renderedRowRanges(5, 0, 64), [{ blankBefore: 0, start: 0, end: 5 }]);
  assert.deepEqual(renderedRowRanges(0, 0, 64), []);
});

test('a long list draws the visible rows and keeps selected rows and their neighbors in order', () => {
  assert.deepEqual(renderedRowRanges(18000, 9000, 40), [{ blankBefore: 8984, start: 8984, end: 9056 }, { blankBefore: 8944, start: 18000, end: 18000 }]);
  assert.deepEqual(renderedRowRanges(18000, 9000, 40, [3, -1, 17999]), [{ blankBefore: 2, start: 2, end: 5 }, { blankBefore: 8979, start: 8984, end: 9056 },
    { blankBefore: 8942, start: 17998, end: 18000 }]);
});

test('drawn and blank rows always add up to the whole list without overlap', () => {
  for (const total of [1, 17, 100, 5000]) for (const start of [0, 16, 96, 4992]) for (const kept of [[], [0], [start, start + 57], [total - 1, 40, 40]]) {
    let position = 0;
    for (const range of renderedRowRanges(total, start, 40, kept)) { assert.ok(range.blankBefore >= 0); assert.equal(range.start, position + range.blankBefore); position = range.end; }
    assert.equal(position, total);
  }
});

test('paging selects a visible edge first, then advances with one row of overlap', () => {
  const visible = [9, 10, 11, 12, 13];
  assert.equal(pageSelection(10, 1, visible, 50), 13);
  assert.equal(pageSelection(13, 1, visible, 50), 17);
  assert.equal(pageSelection(11, -1, visible, 50), 9);
  assert.equal(pageSelection(9, -1, visible, 50), 5);
  // Focus stays pinned when a mouse scroll leaves the old selection far away.
  assert.equal(pageSelection(1000, -1, visible, 18000), 9);
  assert.equal(pageSelection(0, 1, visible, 18000), 13);
});

test('paging in short or clipped lists always makes progress up to the boundary', () => {
  assert.equal(pageSelection(1, -1, [1, 2, 3, 4], 8), 0);
  assert.equal(pageSelection(6, 1, [3, 4, 5, 6], 8), 7);
  assert.equal(pageSelection(1, 1, [1], 3), 2);
  assert.equal(pageSelection(1, -1, [], 3), 0);
  for (const direction of [-1, 1] as const) assert.equal(pageSelection(0, direction, [0], 1), 0);
});
