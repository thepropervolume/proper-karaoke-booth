import { useCallback, useEffect, useRef, useState } from 'react';
import type { SignedInAccount } from './account';
import { MobileHttpError, mobileJson } from './api';
import { listenForNativeAppState } from './native-room-invite';
import { EMPTY_SONGBOOK, parseSingerSongbook, parseSongbookReceipt, type SongbookReceipt } from '../domain/singer-songbook';
import { applySongbookOperation, coalescePreferences, emptySongbookCache, materializeSongbook, mergeSongbookReceipt, missingDevicePlaylists, requiresPendingReview, differentSongbookOwner,
  type SongbookCache, type SongbookOperation } from './songbook-operations';
import { cacheTransaction, prepareSongbookStorage, songbookTokenProof } from './songbook-cache-storage';
export { clearDeletedSongbook } from './songbook-cache-storage';

const path = '/v1/mobile/account/songbook';
const maxPending = 100;
export type SongbookSyncStatus = 'loading' | 'synced' | 'syncing' | 'offline' | 'review' | 'unavailable';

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
    // Account sync itself reports a storage failure. Also migrate signed-out devices.
    void prepareSongbookStorage().catch(() => {});
  }, []);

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
        const tokenProof = await songbookTokenProof(token!);
        saved = await cacheTransaction(scope, cache => !cache.receipt && !cache.pending.length ? { ...cache, tokenProof } : cache, tokenProof);
        if (!current()) return;
        canShowCached = saved.tokenProof === tokenProof;
        if (canShowCached) publish(saved, 'syncing');
        else setState({ scope, status: 'loading', message: 'Verifying this account before opening its previously saved Songbook.' });
        let remote = receiptFrom(await mobileJson(path, undefined, { token, signal: controller.signal }));
        if (!current()) return;
        saved = await cacheTransaction(scope, (cache, archive) => {
          if (differentSongbookOwner(cache, remote) || !cache.receipt && cache.pending.length > 0 && cache.tokenProof !== tokenProof) { archive(); return { ...emptySongbookCache(), receipt: remote, tokenProof }; }
          return { ...mergeSongbookReceipt(cache, remote), tokenProof };
        }, tokenProof);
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
            item.id === pending.id && item.firstAttempt === undefined ? { ...item, firstAttempt: remote.revision } : item) }), tokenProof);
          if (!current()) return;
          // A newly saved preference may supersede an operation before its attempt was recorded.
          // Never dispatch a superseded operation after an asynchronous cache transaction.
          if (!saved.pending.some(item => item.id === pending.id)) continue;
          try {
            const result = await mobileJson(path, { expectedRevision: remote.revision, operationId: pending.id, data },
              { token, signal: controller.signal });
            if (!current()) return;
            remote = receiptFrom(result);
            saved = await cacheTransaction(scope, cache => mergeSongbookReceipt(cache, remote, pending.id), tokenProof);
            conflicts = 0;
            publish(saved, 'syncing');
          } catch (error) {
            if (!current()) return;
            if (!(error instanceof MobileHttpError) || error.status !== 409 || error.code !== 'SONGBOOK_CONFLICT' || ++conflicts > 8) throw error;
            // The following read is authoritative even on older HTTP adapters that discard error payloads.
            remote = receiptFrom(await mobileJson(path, undefined, { token, signal: controller.signal }));
            if (!current()) return;
            saved = await cacheTransaction(scope, cache => mergeSongbookReceipt(cache, remote), tokenProof);
          }
        }
        if (saved) publish(saved, 'synced');
      } catch (error) {
        if (!current()) return;
        const unavailable = error instanceof MobileHttpError && ([404, 501].includes(error.status) || error.code === 'SONGBOOK_UNAVAILABLE');
        const invalid = error instanceof MobileHttpError && [400, 413].includes(error.status);
        if (saved && !canShowCached) setState({ scope, status: 'offline', message: 'Reconnect to confirm the account before opening the Songbook saved on this device.' });
        else if (saved && invalid) publish(saved, 'review', 'The cloud could not accept this Songbook change. Check the Songbook limits or choose to discard the pending change.');
        else if (saved) publish(saved, unavailable ? 'unavailable' : 'offline',
          unavailable ? 'Account sync is not available on this server yet. Your saved changes are kept on this device.' : 'Changes are saved on this device. Sync will retry when the connection returns.');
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
    if (operation.type === 'spotify-artists') return;
    if (!scope || !ready || !token) throw new Error('Wait for your Songbook to load.');
    if (operation.type === 'import' && (status !== 'synced' || !cache.receipt || cache.pending.length))
      throw new Error('Wait for a successful account sync before importing device playlists.');
    const tokenProof = await songbookTokenProof(token);
    const next = await cacheTransaction(scope, cache => {
      if (cache.tokenProof !== cacheState?.cache.tokenProof) throw new Error('The account changed. Reconnect before editing your Songbook.');
      if (cache.receipt?.ownerKey && cacheState?.cache.receipt?.ownerKey && cache.receipt.ownerKey !== cacheState.cache.receipt.ownerKey) throw new Error('The account changed. Reconnect before editing your Songbook.');
      if (operation.type === 'import' && (!cache.receipt || cache.pending.length || cache.receipt.revision !== cacheState?.cache.receipt?.revision))
        throw new Error('Account sync is in progress. Try importing after it finishes.');
      const remaining = coalescePreferences(cache.pending, operation);
      if (remaining.length >= maxPending) throw new Error('Sync your saved changes before adding more.');
      // Validate against all queued operations as well as the last confirmed cloud version.
      const original = materializeSongbook({ ...cache, pending: remaining }, name);
      const changed = applySongbookOperation(original, operation, name);
      if (operation.type === 'import' && operation.deviceSignature && JSON.stringify(original.playlists) === JSON.stringify(changed.playlists))
        return { ...cache, deviceImportSignature: operation.deviceSignature };
      return { ...cache, pending: [...remaining, { id: crypto.randomUUID(), operation }] };
    }, tokenProof);
    if (active.current.scope === scope && active.current.token === token) {
      setCacheState({ scope, token, cache: next });
      retry();
    }
  }

  async function resolveReview(keep: boolean) {
    if (!scope || !token || !ready || status !== 'review') return;
    const tokenProof = await songbookTokenProof(token);
    const next = await cacheTransaction(scope, cache => {
      if (!cache.pending.length) return cache;
      const [first, ...rest] = cache.pending;
      return { ...cache, pending: keep ? [{ id: crypto.randomUUID(), operation: first.operation }, ...rest] : rest };
    }, tokenProof);
    if (active.current.scope === scope && active.current.token === token) { setCacheState({ scope, token, cache: next }); retry(); }
  }

  /** Recognize device playlists already imported by an older app, using the current account receipt. */
  async function rememberImportedDevice(playlists: SongbookReceipt['data']['playlists'], signature: string): Promise<void> {
    if (!scope || !token || !ready || status !== 'synced' || !cache.receipt || cache.pending.length) return;
    const tokenProof = await songbookTokenProof(token);
    const next = await cacheTransaction(scope, saved => {
      if (saved.tokenProof !== cache.tokenProof || !saved.receipt || saved.pending.length ||
          saved.receipt.revision !== cache.receipt?.revision || saved.receipt.ownerKey !== cache.receipt.ownerKey ||
          missingDevicePlaylists(playlists, saved.receipt.data.playlists) > 0) return saved;
      return { ...saved, deviceImportSignature: signature };
    }, tokenProof);
    if (active.current.scope === scope && active.current.token === token) setCacheState({ scope, token, cache: next });
  }
  return { data: parseSingerSongbook(data) ?? structuredClone(EMPTY_SONGBOOK), receipt: cache.receipt, pending: cache.pending.length,
    ready, status, storageError, apply, retry, resolveReview, rememberImportedDevice,
    tokenProof: cache.tokenProof, deviceImportSignature: cache.deviceImportSignature,
    deviceImportPending: cache.pending.some(item => item.operation.type === 'import') };
}

export type AccountSongbook = ReturnType<typeof useAccountSongbook>;
