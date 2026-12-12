import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { VideoDurationCache } from '../../src/main/video-duration-cache';

test('recording durations are durable, bounded, and isolated by exact YouTube ID', async () => {
  const profile = await mkdtemp(join(tmpdir(), 'tpv-video-duration-'));
  const file = join(profile, 'video-durations.sqlite');
  try {
    const cache = new VideoDurationCache(file);
    try {
      cache.remember('abcdefghijk', 180.75);
      cache.remember('ABCDEFGHIJK', 192);
      for (const bad of [undefined, null, 0, 86401, Infinity, NaN]) cache.remember('abcdefghijk', bad);
      cache.remember('wrong ID', 190);
    } finally { cache.close(); }
    const reopened = new VideoDurationCache(file);
    try {
      assert.equal(reopened.duration('abcdefghijk'), 180.75);
      assert.equal(reopened.duration('ABCDEFGHIJK'), 192);
      assert.equal(reopened.duration('unknown _id'), undefined);
      reopened.remember('abcdefghijk', 181);
      assert.equal(reopened.duration('abcdefghijk'), 181);
    } finally { reopened.close(); }
  } finally { await rm(profile, { force: true, recursive: true }); }
});
