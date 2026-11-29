import { Capacitor, registerPlugin } from '@capacitor/core';
import { MOBILE_ORIGIN } from './api';

const WEBSITE_SIGN_IN = 'https://thepropervolume.com/account/karabooth/';
export const WEBSITE_ACCOUNT_SWITCH = WEBSITE_SIGN_IN + 'switch/';
const nativeBrowser = registerPlugin<{ open(options: { url: string }): Promise<void> }>('Browser');
const pendingKey = 'tpv-website-sign-in';
const MAX_PENDING_AGE = 30 * 60_000;
const opaque = /^[A-Za-z0-9_-]{43}$/;
const textEncoder = new TextEncoder();
type Pending = { state: string; verifier: string; started: number; expectedEmail?: string };
export type WebsiteAccountReturn = { code: string; verifier: string; expectedEmail?: string } | { error: 'expired' | 'mismatch' };

function base64url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

export function requiresWebsiteBrowser(): boolean {
  return Capacitor.isNativePlatform();
}

export async function openWebsiteBrowser(): Promise<void> {
  if (!requiresWebsiteBrowser() || !Capacitor.isPluginAvailable('Browser')) throw new Error('Browser is unavailable.');
  await nativeBrowser.open({ url: MOBILE_ORIGIN + '/app/?account=1&website=1' });
}

export async function startWebsiteSignIn(newAccount = false, expectedEmail?: string): Promise<void> {
  if (requiresWebsiteBrowser()) throw new Error('Open sign-in in your browser.');
  const verifier = base64url(crypto.getRandomValues(new Uint8Array(32)));
  const state = base64url(crypto.getRandomValues(new Uint8Array(32)));
  const challenge = base64url(new Uint8Array(await crypto.subtle.digest('SHA-256', textEncoder.encode(verifier))));
  sessionStorage.setItem(pendingKey, JSON.stringify({ state, verifier, started: Date.now(), expectedEmail: expectedEmail?.trim().toLowerCase() }));
  const url = new URL(WEBSITE_SIGN_IN);
  url.searchParams.set('challenge', challenge);
  url.searchParams.set('state', state);
  if (newAccount) url.searchParams.set('new', '1');
  location.assign(url);
}

export function takeWebsiteAccountReturn(): WebsiteAccountReturn | undefined {
  if (location.origin !== MOBILE_ORIGIN || location.pathname !== '/app/' || !location.hash.startsWith('#site_code=')) return;
  const callback = new URLSearchParams(location.search).get('account') === '1';
  const params = new URLSearchParams(location.hash.slice(1));
  const code = params.get('site_code'), state = params.get('state');
  history.replaceState(null, '', location.pathname + location.search);
  try {
    const pending = JSON.parse(sessionStorage.getItem(pendingKey) ?? 'null') as Pending | null;
    if (!callback || !code || code.length > 2048 || !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}$/.test(code) ||
        [...params].length !== 2 || !state || !opaque.test(state) || pending?.state !== state ||
        !opaque.test(pending.verifier) || !Number.isFinite(pending.started) ||
        pending.expectedEmail !== undefined && (typeof pending.expectedEmail !== 'string' || pending.expectedEmail.length > 254) ||
        Date.now() - pending.started > MAX_PENDING_AGE || Date.now() < pending.started) return { error: 'expired' };
    sessionStorage.removeItem(pendingKey);
    if (pending.expectedEmail) {
      // An early UI check avoids an unnecessary round trip. The relay authenticates
      // the signed payload and independently checks the same email before linking.
      const segment = code.split('.')[0].replaceAll('-', '+').replaceAll('_', '/');
      const bytes = Uint8Array.from(atob(segment), character => character.charCodeAt(0));
      const claims = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) as { email?: unknown } | null;
      if (claims?.email !== pending.expectedEmail) return { error: 'mismatch' };
    }
    return { code, verifier: pending.verifier, expectedEmail: pending.expectedEmail };
  } catch { return { error: 'expired' }; }
}

export function takeWebsiteLaunch(): boolean {
  if (location.origin !== MOBILE_ORIGIN || location.pathname !== '/app/') return false;
  const url = new URL(location.href);
  if (url.searchParams.get('account') !== '1' || url.searchParams.get('website') !== '1') return false;
  url.searchParams.delete('website');
  history.replaceState(null, '', url.pathname + url.search + url.hash);
  return true;
}
