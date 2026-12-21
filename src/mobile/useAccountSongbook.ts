import { useCallback, useEffect, useRef, useState } from 'react';
import type { SignedInAccount } from './account';
import { MobileHttpError, mobileJson } from './api';
import { listenForNativeAppState } from './native-room-invite';
import { EMPTY_SONGBOOK, parseSingerSongbook, parseSongbookReceipt, type SongbookReceipt } from '../domain/singer-songbook';
import { applySongbookOperation, emptySongbookCache, materializeSongbook, mergeSongbookReceipt, requiresPendingReview, differentSongbookOwner,
  type SongbookCache, type SongbookOperation } from './songbook-operations';

const path = '/v1/mobile/account/songbook';
const databaseName = 'tpv-account-songbook-v1';
const storeName = 'songbooks';
const maxPending = 100;
export type SongbookSyncStatus = 'loading' | 'synced' | 'syncing' | 'offline' | 'review' | 'unavailable';

async function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(databaseName, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(storeName);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(new Error('Songbook storage is unavailable.'));
  });
}

function readCache(value: unknown): SongbookCache {
  if (value === undefined) return emptySongbookCache();
  const cache = value as Partial<SongbookCache> | null;
  const receipt = cache?.receipt === null ? null : parseSongbookReceipt(cache?.receipt);
  if (!cache || cache.format !== 1 || cache.receipt !== null && !receipt || !Array.isArray(cache.pending) || cache.pending.length > maxPending ||
      cache.pending.some(item => !item || typeof item.id !== 'string' || !item.operation) ||
      (cache.tokenProof !== undefined && !/^[a-f0-9]{64}$/.test(cache.tokenProof))) throw new Error('Saved Songbook data could not be read. It has been preserved.');
  return { format: 1, receipt, pending: cache.pending, tokenProof: cache.tokenProof };
}

async function cacheTransaction(scope: string, update?: (cache: SongbookCache, archive: () => void) => SongbookCache): Promise<SongbookCache> {
  const db = await openDatabase();
  try {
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
          result = update ? update(saved, () => { store.put(saved, scope + ':prior:' + crypto.randomUUID()); }) : saved;
          if (update) store.put(result, scope);
        } catch (error) { failure = error; transaction.abort(); }
      };
    });
  } finally { db.close(); }
}

const receiptFrom = (value: unknown): SongbookReceipt => {
  const receipt = parseSongbookReceipt(value);
  if (!receipt) throw new Error('The Songbook response could not be verified.');
  return receipt;
};

export function useAccountSongbook(session: SignedInAccount | null | undefined) {
  const scope = session?.account.email.trim().toLowerCase() ?? '';
  const token = session?.token, name = session?.account.name ?? '';
  const active = useRef({ scope, token });
  active.current = { scope, token };
  const [cacheState, setCacheState] = useState<{ scope: string; token?: string; cache: SongbookCache }>();
  const [state, setState] = useState<{ scope: string; status: SongbookSyncStatus; message?: string }>({ scope: '', status: 'loading' });
  const [wake, setWake] = useState(0);
  const retry = useCallback(() => setWake(value => value + 1), []);
  const scopeCurrent = cacheState?.scope === scope && cacheState.token === token && !!scope;
  const cache = scopeCurrent ? cacheState.cache : emptySongbookCache();
  const status = state.scope === scope ? state.status : 'loading';
  let data = structuredClone(EMPTY_SONGBOOK);
  let storageError = state.scope === scope ? state.message : undefined;
  try { data = materializeSongbook(cache, name); }
  catch (error) { storageError = error instanceof Error ? error.message : 'Saved changes require review.'; }
  const ready = scopeCurrent && !!scope;

  useEffect(() => {
    if (!scope || !token) return;
    const controller = new AbortController();
    const current = () => !controller.signal.aborted && active.current.scope === scope && active.current.token === token;
    const publish = (cache: SongbookCache, status: SongbookSyncStatus, message?: string) => {
      if (!current()) return;
      setCacheState({ scope, token, cache });
      setState({ scope, status, message });
    };
    let saved: SongbookCache | undefined;
    let canShowCached = false;
    async function sync() {
      try {
        const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
        const tokenProof = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
        saved = await cacheTransaction(scope, cache => !cache.receipt && !cache.pending.length ? { ...cache, tokenProof } : cache);
        if (!current()) return;
        canShowCached = saved.tokenProof === tokenProof;
        if (canShowCached) publish(saved, 'syncing');
        else setState({ scope, status: 'loading', message: 'Verifying this account before opening its previously saved Songbook.' });
        let remote = receiptFrom(await mobileJson(path, undefined, { token, signal: controller.signal }));
        if (!current()) return;
        saved = await cacheTransaction(scope, (cache, archive) => {
          if (differentSongbookOwner(cache, remote) || !cache.receipt && cache.pending.length > 0 && cache.tokenProof !== tokenProof) { archive(); return { ...emptySongbookCache(), receipt: remote, tokenProof }; }
          return { ...mergeSongbookReceipt(cache, remote), tokenProof };
        });
        canShowCached = true;
        publish(saved, 'syncing');
        let conflicts = 0;
        while (current() && saved.pending.length) {
          const pending = saved.pending[0];
          remote = saved.receipt ?? remote;
          if (requiresPendingReview(pending, remote)) {
            publish(saved, 'review', 'An older change could not be confirmed. Choose whether to keep it or use the cloud version.');
            return;
          }
          let data;
          try { data = applySongbookOperation(remote.data, pending.operation, name); }
          catch (error) {
            publish(saved, 'review', error instanceof Error ? error.message : 'A pending change needs review.');
            return;
          }
          // Persist the uncertain operation before network I/O. Its UUID survives a lost response.
          saved = await cacheTransaction(scope, cache => ({ ...cache, pending: cache.pending.map(item =>
            item.id === pending.id && item.firstAttempt === undefined ? { ...item, firstAttempt: remote.revision } : item) }));
          if (!current()) return;
          try {
            const result = await mobileJson(path, { expectedRevision: remote.revision, operationId: pending.id, data },
              { token, signal: controller.signal });
            if (!current()) return;
            remote = receiptFrom(result);
            saved = await cacheTransaction(scope, cache => mergeSongbookReceipt(cache, remote, pending.id));
            conflicts = 0;
            publish(saved, 'syncing');
          } catch (error) {
            if (!current()) return;
            if (!(error instanceof MobileHttpError) || error.status !== 409 || error.code !== 'SONGBOOK_CONFLICT' || ++conflicts > 8) throw error;
            // The following read is authoritative even on older HTTP adapters that discard error payloads.
            remote = receiptFrom(await mobileJson(path, undefined, { token, signal: controller.signal }));
            if (!current()) return;
            saved = await cacheTransaction(scope, cache => mergeSongbookReceipt(cache, remote));
          }
        }
        if (saved) publish(saved, 'synced');
      } catch (error) {
        if (!current()) return;
        const unavailable = error instanceof MobileHttpError && [404, 501, 503].includes(error.status);
        const invalid = error instanceof MobileHttpError && [400, 413].includes(error.status);
        if (saved && !canShowCached) setState({ scope, status: 'offline', message: 'Reconnect to confirm the account before opening the Songbook saved on this device.' });
        else if (saved && invalid) publish(saved, 'review', 'The cloud could not accept this Songbook change. Check the Songbook limits or choose to discard the pending change.');
        else if (saved) publish(saved, unavailable ? 'unavailable' : 'offline',
          unavailable ? 'Cloud Songbook is unavailable. Changes stay on this device until it is available.' : 'Changes are saved on this device. Sync will retry when the connection returns.');
        else setState({ scope, status: 'review', message: error instanceof Error ? error.message : 'Songbook storage is unavailable.' });
      }
    }
    void sync();
    const onVisible = () => { if (!document.hidden) retry(); };
    window.addEventListener('online', retry);
    document.addEventListener('visibilitychange', onVisible);
    let nativeActive: boolean | undefined;
    const stopNative = listenForNativeAppState(value => { const resumed = nativeActive === false && value; nativeActive = value; if (resumed) retry(); });
    const timer = window.setTimeout(() => { if (!document.hidden && navigator.onLine) retry(); }, 60_000);
    return () => { controller.abort(); window.clearTimeout(timer); stopNative(); window.removeEventListener('online', retry); document.removeEventListener('visibilitychange', onVisible); };
  }, [scope, token, name, wake, retry]);

  async function apply(operation: SongbookOperation): Promise<void> {
    if (!scope || !ready || !token) throw new Error('Wait for your Songbook to load.');
    const next = await cacheTransaction(scope, cache => {
      if (cache.receipt?.ownerKey && cacheState?.cache.receipt?.ownerKey && cache.receipt.ownerKey !== cacheState.cache.receipt.ownerKey) throw new Error('The account changed. Reconnect before editing your Songbook.');
      if (cache.pending.length >= maxPending) throw new Error('Sync your saved changes before adding more.');
      // Validate against all queued operations as well as the last confirmed cloud version.
      applySongbookOperation(materializeSongbook(cache, name), operation, name);
      return { ...cache, pending: [...cache.pending, { id: crypto.randomUUID(), operation }] };
    });
    if (active.current.scope === scope && active.current.token === token) {
      setCacheState({ scope, token, cache: next });
      retry();
    }
  }

  async function resolveReview(keep: boolean) {
    if (!scope || !token || !ready || status !== 'review') return;
    const next = await cacheTransaction(scope, cache => {
      if (!cache.pending.length) return cache;
      const [first, ...rest] = cache.pending;
      return { ...cache, pending: keep ? [{ id: crypto.randomUUID(), operation: first.operation }, ...rest] : rest };
    });
    if (active.current.scope === scope && active.current.token === token) { setCacheState({ scope, token, cache: next }); retry(); }
  }
  return { data: parseSingerSongbook(data) ?? structuredClone(EMPTY_SONGBOOK), receipt: cache.receipt, pending: cache.pending.length,
    ready, status, storageError, apply, retry, resolveReview };
}

export type AccountSongbook = ReturnType<typeof useAccountSongbook>;

/** Clear this account's current cache only after confirmed account deletion. */
export async function clearDeletedSongbook(email: string): Promise<void> {
  const scope = email.trim().toLowerCase();
  const db = await openDatabase();
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction(storeName, 'readwrite');
      transaction.objectStore(storeName).delete(scope);
      transaction.oncomplete = () => resolve();
      transaction.onerror = transaction.onabort = () => reject(new Error('The local Songbook cache could not be cleared.'));
    });
  } finally { db.close(); }
}
