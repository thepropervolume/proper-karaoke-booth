import { boothDeviceMessage } from '../domain/booth-device-proof';
import { MobileHttpError, mobileJson } from './api';

export type AccountDevice = {
  id: string;
  key: string;
  signer: CryptoKey;
  account: string;
  enrolled: boolean;
};

const root = '/v1/mobile/account/device/';
const databaseName = 'tpv-booth-account-device';
const storeName = 'device';
const entry = 'current';
const proofToken = /^[A-Za-z0-9_-]{43}$/;

function base64url(value: Uint8Array): string {
  return btoa(String.fromCharCode(...value)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

function deviceStore<T>(mode: IDBTransactionMode, use: (objectStore: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(databaseName, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(storeName);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const database = request.result;
      try {
        const transaction = database.transaction(storeName, mode);
        const result = use(transaction.objectStore(storeName));
        transaction.oncomplete = () => { database.close(); resolve(result.result); };
        transaction.onabort = () => { database.close(); reject(transaction.error); };
      } catch (error) { database.close(); reject(error); }
    };
  });
}

export async function accountDevice(): Promise<AccountDevice | undefined> {
  return await deviceStore<AccountDevice | undefined>('readonly', store => store.get(entry)).catch(() => undefined);
}

export async function forgetDeviceSession(current = () => true): Promise<void> {
  await deviceStore('readwrite', store => current() ? store.delete(entry) : store.get(entry)).catch(() => {});
}

export async function enrollAccountDevice(account: string, token: string, current: () => boolean): Promise<void> {
  let device = await accountDevice();
  if (!current() || device?.account === account && device.enrolled) return;
  if (device?.account !== account) {
    const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign', 'verify']);
    const bytes = await crypto.subtle.exportKey('spki', pair.publicKey);
    device = { id: base64url(crypto.getRandomValues(new Uint8Array(32))), key: base64url(new Uint8Array(bytes)),
      signer: pair.privateKey, account, enrolled: false };
    if (!current()) return;
    // Store the non-exportable key before enrollment so a lost reply can be retried.
    await deviceStore('readwrite', store => current() ? store.put(device, entry) : store.get(entry));
  }
  if (!current()) return;
  const { id, key } = device;
  const result = await mobileJson(root + 'remember', { id, key }, { token }) as { ok?: unknown } | null;
  if (result?.ok !== true) throw new Error('Invalid device enrollment response.');
  if (current() && (await accountDevice())?.id === id && current()) {
    await deviceStore('readwrite', store => current() ? store.put({ ...device, enrolled: true }, entry) : store.get(entry));
  }
}

export async function proveAccountDevice(device: AccountDevice, purpose: 'restore' | 'forget', signal?: AbortSignal): Promise<unknown> {
  const { id, key } = device;
  for (let attempt = 0; attempt < 2; attempt++) {
    const reply = await mobileJson(root + 'challenge', { id, key }, { signal }) as { challenge?: unknown } | null;
    if (typeof reply?.challenge !== 'string' || !proofToken.test(reply.challenge)) throw new Error('Invalid device challenge.');
    const challenge = reply.challenge;
    const message = new TextEncoder().encode(boothDeviceMessage(purpose, challenge));
    const bytes = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, device.signer, message);
    const signature = base64url(new Uint8Array(bytes));
    try { return await mobileJson(root + purpose, { id, key, challenge, signature }, { signal }); }
    catch (error) {
      if (attempt || !(error instanceof MobileHttpError) || error.code !== 'DEVICE_CHALLENGE_UNAVAILABLE') throw error;
    }
  }
}
