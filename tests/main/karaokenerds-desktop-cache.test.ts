import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { planDesktopCache, DesktopBulkCache } from '../../src/main/karaokenerds-desktop-cache';
import type { SharedCatalogSearchResult, SharedCatalogTrack } from '../../src/main/shared-catalog-client';

const track = (youtubeId: string, title: string, dates: Partial<SharedCatalogTrack> = {}): SharedCatalogTrack =>
  ({ youtubeId, artist: 'Nada Surf', title, brandSlug: '', uploadDate: null, ...dates });
const page = (items: SharedCatalogTrack[], nextCursor: string | null = null, revision = '1'): SharedCatalogSearchResult =>
  ({ status: 'ready', source: 'remote', revision, nextCursor, items, lastSuccess: null, lastAttempt: null, fetchedAt: 1,
    stale: true, cachePersisted: false, offlineReason: null });
const signal = () => new AbortController().signal;
const noDelay = async () => {};
const older = track('aaaaaaaaaaa', 'Popular', { publicationDate: '2025-01-01', uploadDate: '2025-04-01' });
const newer = track('bbbbbbbbbbb', 'Popular');
const solo = track('ccccccccccc', 'Amateur');

test('unions all brand recordings with the newest artist recording across every page', async () => {
  const calls: unknown[] = [], inspected: string[] = [];
  const result = await planDesktopCache({ brands: ['TheProperVolume'], artists: ['Nada Surf'] }, async query => {
    calls.push(query);
    return query.brandSlug ? page([older]) : query.cursor ? page([newer, solo]) : page([older], 'more');
  }, async id => { inspected.push(id); return '2025-03-01'; }, signal(), noDelay);
  assert.deepEqual(calls, [{ brandSlug: 'PVOL', query: '', cursor: null, limit: 100 },
    { artist: 'Nada Surf', query: '', cursor: null, limit: 100 }, { artist: 'Nada Surf', query: '', cursor: 'more', limit: 100 }]);
  assert.deepEqual(inspected, [newer.youtubeId]);
  assert.deepEqual(result.tracks.map(item => item.youtubeId).sort(), [older.youtubeId, newer.youtubeId, solo.youtubeId]);
  assert.equal(result.tracks.find(item => item.youtubeId === newer.youtubeId)?.uploadDate, '2025-03-01');
  assert.equal(result.unresolved, 0);
  const artistOnly = await planDesktopCache({ brands: [], artists: ['Nada Surf'] }, async () => page([older, newer, solo]),
    async () => '2025-03-01', signal(), noDelay);
  assert.deepEqual(artistOnly.tracks.map(item => item.youtubeId).sort(), [newer.youtubeId, solo.youtubeId]);
});

test('skips undated alternatives and refuses to choose across an incomplete catalog revision', async () => {
  const selections = { brands: [], artists: ['Nada Surf'] };
  const incomplete = await planDesktopCache(selections, async () => page([older, newer, solo]), async () => null, signal(), noDelay);
  assert.deepEqual(incomplete.tracks.map(item => item.youtubeId), [solo.youtubeId]);
  assert.equal(incomplete.unresolved, 1);
  await assert.rejects(planDesktopCache(selections, async ({ cursor }) => cursor ? page([newer], null, '2') : page([older], 'more'),
    async () => null, signal(), noDelay), /changed during planning/);
  await assert.rejects(planDesktopCache(selections, async () => ({ status: 'rate-limited' }), async () => null,
    signal(), noDelay), /catalog is unavailable/);
});

test('stops after the current acquisition and does not engage another batch on unchanged settings', async () => {
  let unlock!: () => void;
  const acquired: string[] = [];
  const cache = new DesktopBulkCache({
    openSearch: async () => async () => page([solo, newer]),
    readDate: async () => null,
    acquire: async item => { acquired.push(item.youtubeId); await new Promise<void>(resolve => { unlock = resolve; }); return 'saved'; },
  });
  const selections = { brands: ['TheProperVolume'], artists: [] };
  cache.configure('selection', selections);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(acquired, [solo.youtubeId]);
  assert.equal(cache.stop(), true);
  unlock();
  await new Promise(resolve => setImmediate(resolve));
  cache.configure('selection', selections);
  assert.equal(cache.snapshot()?.phase, 'stopped');
  assert.deepEqual(acquired, [solo.youtubeId]);
});
