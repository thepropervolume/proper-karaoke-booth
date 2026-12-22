import { canonicalAccountEmail } from '../domain/account-email';
import { parseSongbookReceipt, scrubLegacySpotifyField } from '../domain/singer-songbook';
import { emptySongbookCache, type SongbookCache } from './songbook-operations';

const databaseName = 'tpv-account-songbook-v1';
const storeName = 'songbooks';
const maxPending = 100;
const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);
const deletedProofs = new Map<string, Promise<string>>();

export async function songbookTokenProof(token: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}

async function checkDeletedSession(scope: string, proof?: string): Promise<void> {
  const deleted = deletedProofs.get(scope);
  if (deleted && proof && await deleted === proof) throw new Error('This account has been deleted.');
}

/** Remove provider data from legacy cache records, including archived records.
 * Do this independently of whole-cache validity so a damaged unrelated field
 * does not prevent private provider data from being removed or destroy other saves. */
export function scrubSongbookCache(value: unknown): unknown {
  if (!record(value)) return value;
  let receipt = value.receipt, pending = value.pending;
  if (record(receipt)) {
    const data = scrubLegacySpotifyField(receipt.data);
    if (data !== receipt.data) receipt = { ...receipt, data };
  }
  if (Array.isArray(pending)) {
    const kept = pending.filter(item => !(record(item) && record(item.operation) && item.operation.type === 'spotify-artists'));
    if (kept.length !== pending.length) pending = kept;
  }
  return receipt === value.receipt && pending === value.pending ? value : { ...value, receipt, pending };
}

async function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(databaseName, 2);
    request.onupgradeneeded = event => {
      if (event.oldVersion === 0) {
        request.result.createObjectStore(storeName);
      } else {
        const store = request.transaction!.objectStore(storeName);
        const scan = store.openCursor();
        scan.onsuccess = () => {
          const cursor = scan.result;
          if (!cursor) return;
          const stored = cursor.value;
          const scrubbed = scrubSongbookCache(stored);
          if (scrubbed !== stored) cursor.update(scrubbed);
          cursor.continue();
        };
      }
    };
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => db.close();
      resolve(db);
    };
    request.onerror = () => reject(new Error('Songbook storage is unavailable.'));
  });
}

/** Upgrade old caches even when no account is signed in on app startup. */
export async function prepareSongbookStorage(): Promise<void> {
  const db = await openDatabase();
  db.close();
}

function readCache(value: unknown): SongbookCache {
  if (value === undefined) return emptySongbookCache();
  const cache = scrubSongbookCache(value) as Partial<SongbookCache> | null;
  const receipt = cache?.receipt === null ? null : parseSongbookReceipt(cache?.receipt);
  if (!cache || cache.format !== 1 || cache.receipt !== null && !receipt || !Array.isArray(cache.pending) || cache.pending.length > maxPending ||
      cache.pending.some(item => !item || typeof item.id !== 'string' || !item.operation) ||
      (cache.tokenProof !== undefined && !/^[a-f0-9]{64}$/.test(cache.tokenProof)) ||
      (cache.deviceImportSignature !== undefined && !/^[a-f0-9]{64}$/.test(cache.deviceImportSignature))) throw new Error('Saved Songbook data could not be read. It has been preserved.');
  return { format: 1, receipt, pending: cache.pending, tokenProof: cache.tokenProof, deviceImportSignature: cache.deviceImportSignature };
}

export async function cacheTransaction(scope: string, update?: (cache: SongbookCache, archive: () => void) => SongbookCache, tokenProof?: string): Promise<SongbookCache> {
  await checkDeletedSession(scope, tokenProof);
  const db = await openDatabase();
  try {
    // Once deletion is confirmed, stale same-view transactions must not recreate the cache.
    await checkDeletedSession(scope, tokenProof);
    return await new Promise((resolve, reject) => {
      const transaction = db.transaction(storeName, update ? 'readwrite' : 'readonly');
      const store = transaction.objectStore(storeName);
      const request = store.get(scope);
      let result: SongbookCache, failure: unknown;
      transaction.oncomplete = () => resolve(result);
      transaction.onerror = transaction.onabort = () => reject(failure ?? new Error('Songbook changes could not be saved on this device.'));
      request.onsuccess = () => {
        try {
          const saved = readCache(request.result);
          result = update ? readCache(update(saved, () => { store.put(saved, scope + ':prior:' + crypto.randomUUID()); })) : saved;
          if (update) store.put(result, scope);
        } catch (error) { failure = error; transaction.abort(); }
      };
    });
  } finally { db.close(); }
}

/** Clear the current and all archived caches of the confirmed deleted account. */
export async function clearDeletedSongbook(email: string, token?: string): Promise<void> {
  const scope = canonicalAccountEmail(email);
  if (!scope) throw new Error('The local Songbook account could not be verified.');
  if (token) deletedProofs.set(scope, songbookTokenProof(token));
  const db = await openDatabase();
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction(storeName, 'readwrite');
      const store = transaction.objectStore(storeName);
      store.delete(scope);
      // Valid account emails cannot include ':', and archive keys use this exact prefix.
      const prefix = scope + ':prior:';
      store.delete(IDBKeyRange.bound(prefix, prefix + '\uffff'));
      transaction.oncomplete = () => resolve();
      transaction.onerror = transaction.onabort = () => reject(new Error('The local Songbook cache could not be cleared.'));
    });
  } finally { db.close(); }
}
