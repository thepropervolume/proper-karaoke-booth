import { MOBILE_ORIGIN, MobileHttpError, mobileJson } from './api';
import { accountDevice, enrollAccountDevice, forgetDeviceSession, proveAccountDevice } from './account-device';

export { forgetDeviceSession } from './account-device';

export type MobileAccount = { email: string; name: string };
export type SignedInAccount = { token: string; account: MobileAccount };

const root = '/v1/mobile/account/';
const passwordRoot = root + 'password/';
const sessionKey = 'tpv-mobile-account-session';
const isToken = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9_-]{43}$/.test(value);

function parseAccount(value: unknown): MobileAccount {
  const account = value as Partial<MobileAccount> | null;
  if (!account || typeof account.email !== 'string' || typeof account.name !== 'string') {
    throw new Error('Invalid account response.');
  }
  return { email: account.email, name: account.name };
}

function parseSession(value: unknown): SignedInAccount {
  const session = value as Partial<SignedInAccount> | null;
  if (!isToken(session?.token)) throw new Error('Invalid sign-in response.');
  return { token: session.token, account: parseAccount(session.account) };
}

export function knownSessionToken(): string | null {
  try {
    const token = localStorage.getItem(sessionKey);
    return isToken(token) ? token : null;
  } catch { return null; }
}

export function rememberSessionToken(token: string | null): void {
  try {
    if (token) localStorage.setItem(sessionKey, token);
    else localStorage.removeItem(sessionKey);
  } catch { /* Sessions remain usable without persistence. */ }
}

export function accountLinkToken(value: string): string | null {
  const input = value.trim();
  if (isToken(input)) return input;
  try {
    const link = new URL(input);
    if (link.origin !== MOBILE_ORIGIN || link.pathname !== '/app/' || link.username || link.password) return null;
    const token = new URLSearchParams(link.hash.slice(1)).get('accountLink');
    return isToken(token) ? token : null;
  } catch { return null; }
}

export async function lookupAccount(email: string): Promise<boolean> {
  const answer = await mobileJson(passwordRoot + 'lookup', { email }) as { registered?: unknown } | null;
  if (typeof answer?.registered !== 'boolean') throw new Error('Invalid account lookup response.');
  return answer.registered;
}

export async function signIn(email: string, password: string): Promise<SignedInAccount> {
  return parseSession(await mobileJson(passwordRoot + 'login', { email, password }));
}

export async function createAccount(email: string, name: string, password: string): Promise<SignedInAccount> {
  return parseSession(await mobileJson(passwordRoot + 'register', { email, name, password }));
}

export async function readAccount(token: string, signal: AbortSignal): Promise<MobileAccount> {
  const session = await mobileJson(root + 'session', undefined, { token, signal }) as { account?: unknown } | null;
  return parseAccount(session?.account);
}

let enrollingToken: string | null = null;

export async function rememberAccountDevice(session: SignedInAccount): Promise<void> {
  const { token, account } = session;
  if (enrollingToken === token) return;
  enrollingToken = token;
  try { await enrollAccountDevice(account.email, token, () => knownSessionToken() === token); }
  catch { /* The ordinary signed-in session still works when device storage or enrollment is unavailable. */ }
  finally { if (enrollingToken === token) enrollingToken = null; }
}

export async function restoreAccountSession(token: string | null, signal: AbortSignal): Promise<SignedInAccount | null> {
  if (!token) return null;
  try {
    const session = { token, account: await readAccount(token, signal) };
    if (!signal.aborted) void rememberAccountDevice(session);
    return session;
  } catch (error) {
    if (!(error instanceof MobileHttpError) || error.status !== 401) throw error;
  }
  const device = await accountDevice();
  if (!device) return null;
  try {
    const restored = parseSession(await proveAccountDevice(device, 'restore', signal));
    if (restored.account.email !== device.account) throw new Error('Device account does not match.');
    return restored;
  } catch (error) {
    if (!(error instanceof MobileHttpError) || (error.status !== 401 && error.status !== 404)) throw error;
    return null;
  }
}

export async function saveAccountName(token: string, name: string): Promise<MobileAccount> {
  const response = await mobileJson(root + 'name', { name }, { token }) as { account?: unknown } | null;
  return parseAccount(response?.account);
}

export async function signOut(token: string): Promise<void> {
  const device = await accountDevice();
  const current = () => knownSessionToken() === null;
  await forgetDeviceSession(current);
  await Promise.all([
    mobileJson(root + 'logout', {}, { token }),
    current() && device && proveAccountDevice(device, 'forget'),
  ]);
}

export async function supportsBoothAccountDeletion(signal: AbortSignal): Promise<boolean> {
  const status = await mobileJson(root + 'status', undefined, { signal }) as {
    enabled?: unknown; capabilities?: { deleteAccount?: unknown };
  } | null;
  return status?.enabled === true && status.capabilities?.deleteAccount === true;
}

export async function deleteBoothAccount(token: string, confirmation: string): Promise<void> {
  const result = await mobileJson(root + 'delete', { confirmation }, { token }) as { ok?: boolean } | null;
  if (result?.ok !== true) throw new Error('Invalid account deletion response.');
}

export async function redeemAccountLink(token: string, password?: string): Promise<SignedInAccount> {
  return parseSession(await mobileJson(root + 'link/redeem', { token, ...(password ? { password } : {}) }));
}

export function accountError(error: unknown, fallback: string): string {
  if (!(error instanceof MobileHttpError)) return fallback;
  if (error.status === 429) return 'Too many attempts. Wait a moment and try again.';
  if (error.status === 404 && error.code !== 'ACCOUNT_NOT_FOUND') return 'In-app sign-in is not available on this server yet. Try again later or continue as a guest.';
  if (error.status === 503) return 'The account service is temporarily unavailable. Try again later or continue as a guest.';
  if (error.status === 401) return 'Those sign-in details didn’t match. Check them and try again.';
  if (error.status === 409) return 'This email already has an account. Try signing in.';
  return fallback;
}
