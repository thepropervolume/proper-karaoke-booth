import assert from 'node:assert/strict';
import { test } from 'node:test';
import { renderedRowRanges } from '../../src/renderer/rendered-rows';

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
