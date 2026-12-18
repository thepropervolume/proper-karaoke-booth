import assert from 'node:assert/strict';
import { test } from 'node:test';
import { montereyAvailable, montereyBuildsEnd } from '../../scripts/mac-compatibility.mjs';

test('Monterey builds stop at the Electron 43 support cutoff', () => {
  const cutoff = Date.parse(montereyBuildsEnd);
  assert.equal(montereyAvailable(cutoff - 1), true);
  assert.equal(montereyAvailable(cutoff), false);
  assert.equal(montereyAvailable(cutoff + 1), false);
});
