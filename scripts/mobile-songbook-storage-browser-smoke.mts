import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';
import { EMPTY_SONGBOOK } from '../src/domain/singer-songbook';
import type * as SongbookStorage from '../src/mobile/songbook-cache-storage';

const owner = 'fixture@example.test', other = 'fixture@example.test.example';
const token = 'fixture-old-session', newToken = 'fixture-new-session';
const artist = { id: 'a'.repeat(22), name: 'Legacy private fixture' };
const data = { ...structuredClone(EMPTY_SONGBOOK), spotifyArtists: [artist], favoriteArtists: ['Manual fixture'] };
const receipt = { revision: 2, data, publicSlug: null, publicPlaylists: [], receiptHistoryStartRevision: 0, ownerKey: 'b'.repeat(64) };
const pending = [
  { id: 'legacy-import', operation: { type: 'spotify-artists', artists: [artist] }, firstAttempt: 1 },
  { id: 'manual-favorite', operation: { type: 'artist', name: 'Keep favorite', selected: true }, firstAttempt: 2 },
];
const cache = { format: 1, receipt, pending, tokenProof: 'c'.repeat(64), deviceImportSignature: 'd'.repeat(64) };
const fixture = {
  [owner]: cache, [owner + ':prior:one']: cache, [owner + ':prior:two']: cache,
  [other]: cache, [other + ':prior:one']: cache,
  'damaged@example.test:prior:one': { damaged: true, receipt: { data: { spotifyArtists: ['legacy'], keep: 'unreadable field' } }, pending: [pending[0], null] },
};
const output = await build({
  stdin: { contents: "export * from './src/mobile/songbook-cache-storage';", resolveDir: process.cwd(), sourcefile: 'songbook-storage-fixture.ts' },
  bundle: true, platform: 'browser', format: 'iife', globalName: 'SongbookStorage', write: false,
});
const browser = await chromium.launch({ executablePath: process.env.TPV_CHROME ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true });
try {
  const page = await browser.newPage();
  await page.route('https://songbook-storage-fixture.test/**', route => route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Songbook storage fixture</title>' }));
  await page.goto('https://songbook-storage-fixture.test/');
  // tsx preserves function names in serialized page.evaluate callbacks.
  await page.addScriptTag({ content: 'globalThis.__name = value => value;' });
  // Seed real, old-version IndexedDB with the current record, prior archives and
  // unrelated/damaged account data before loading the migration.
  await page.evaluate(async fixture => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('tpv-account-songbook-v1', 1);
      request.onupgradeneeded = () => request.result.createObjectStore('songbooks');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction('songbooks', 'readwrite');
      for (const [key, value] of Object.entries(fixture)) transaction.objectStore('songbooks').put(value, key);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
    });
    db.close();
  }, fixture);
  await page.addScriptTag({ content: output.outputFiles[0].text });
  const migrated = await page.evaluate(async () => {
    const storage = (globalThis as unknown as { SongbookStorage: typeof SongbookStorage }).SongbookStorage;
    await storage.prepareSongbookStorage();
    async function snapshot() {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open('tpv-account-songbook-v1', 2);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      const entries = await new Promise<Record<string, unknown>>((resolve, reject) => {
        const result: Record<string, unknown> = {};
        const request = db.transaction('songbooks').objectStore('songbooks').openCursor();
        request.onsuccess = () => {
          const cursor = request.result;
          if (!cursor) { resolve(result); return; }
          result[String(cursor.key)] = cursor.value;
          cursor.continue();
        };
        request.onerror = () => reject(request.error);
      });
      db.close();
      return entries;
    }
    const afterMigration = await snapshot();
    const oldVersion = await new Promise<string>((resolve, reject) => {
      const request = indexedDB.open('tpv-account-songbook-v1', 1);
      request.onerror = () => resolve(request.error?.name ?? '');
      request.onsuccess = () => { request.result.close(); reject(new Error('Legacy writer unexpectedly reopened the old database.')); };
    });
    // Expose only this disposable origin's fixture reader for the subsequent checks.
    Object.assign(globalThis, { songbookFixtureSnapshot: snapshot });
    return { afterMigration, oldVersion };
  });
  const expectedCache = { ...cache, receipt: { ...receipt, data: { ...data, spotifyArtists: [] } }, pending: [pending[1]] };
  assert.equal(migrated.oldVersion, 'VersionError');
  assert.deepEqual(migrated.afterMigration, {
    [owner]: expectedCache, [owner + ':prior:one']: expectedCache, [owner + ':prior:two']: expectedCache,
    [other]: expectedCache, [other + ':prior:one']: expectedCache,
    'damaged@example.test:prior:one': { damaged: true, receipt: { data: { spotifyArtists: [], keep: 'unreadable field' } }, pending: [null] },
  });
  const deleted = await page.evaluate(async ({ owner, token, newToken, legacyCache }) => {
    const { SongbookStorage: storage, songbookFixtureSnapshot: snapshot } = globalThis as unknown as {
      SongbookStorage: typeof SongbookStorage; songbookFixtureSnapshot: () => Promise<Record<string, unknown>>;
    };
    const proof = await storage.songbookTokenProof(token);
    await storage.cacheTransaction(owner, (saved, archive) => { archive(); return { ...saved, receipt: legacyCache.receipt, pending: legacyCache.pending } as typeof saved; }, proof);
    const beforeDeletion = await snapshot();
    await storage.clearDeletedSongbook(owner, token);
    let staleRejected = false;
    try { await storage.cacheTransaction(owner, saved => saved, proof); }
    catch (error) { staleRejected = error instanceof Error && error.message.includes('deleted'); }
    const afterDeletion = await snapshot();
    const replacementProof = await storage.songbookTokenProof(newToken);
    const replacement = await storage.cacheTransaction(owner, saved => ({ ...saved, tokenProof: replacementProof }), replacementProof);
    return { beforeDeletion, afterDeletion, staleRejected, replacement };
  }, { owner, token, newToken, legacyCache: cache });
  assert.equal(Object.keys(deleted.beforeDeletion).filter(key => key.startsWith(owner + ':prior:')).length, 3);
  assert.doesNotMatch(JSON.stringify(deleted.beforeDeletion), /Legacy private fixture|legacy-import/);
  assert.equal(deleted.staleRejected, true);
  assert.deepEqual(deleted.afterDeletion, {
    [other]: expectedCache, [other + ':prior:one']: expectedCache,
    'damaged@example.test:prior:one': { damaged: true, receipt: { data: { spotifyArtists: [], keep: 'unreadable field' } }, pending: [null] },
  });
  assert.equal(deleted.replacement.receipt, null);
  assert.deepEqual(deleted.replacement.pending, []);
  console.log('Real Chromium IndexedDB: all current/prior records scrubbed; unrelated fields retained; stale writes rejected; account archives deleted; new session opens clean cache.');
} finally { await browser.close(); }

