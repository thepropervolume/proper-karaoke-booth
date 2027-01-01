import assert from 'node:assert/strict';
import { createHash, createHmac, randomBytes, randomUUID, webcrypto } from 'node:crypto';
import { request } from 'node:http';
import { DesktopSongbook } from '../../src/main/desktop-songbook';
import { INTERNET_QUEUE_ORIGIN } from '../../src/remote/internet-session-control';
import { applySongbookOperation } from '../../src/mobile/songbook-operations';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { RelayBroker } from '../../src/relay/broker';
import { RelayRateLimits, startQueueRelayService } from '../../src/relay/http';
import { MobileAccounts, SITE_ONLY_PASSWORD, type AccountLink, type AccountSession, type AccountStore, type BoothAccount } from '../../src/relay/mobile-accounts';
import { createSiteAccountAuthority, type VerifiedSiteAccount } from '../../src/relay/site-account-proof';
import type { SingerProfileDetails } from '../../src/domain/singer-profile-details';
import { RelayStore } from '../../src/relay/store';
import { boothDeviceMessage } from '../../src/domain/booth-device-proof';
import { EMPTY_SONGBOOK, MAX_SONGBOOK_BODY_BYTES, type SingerSongbook, type SongbookSaveResult } from '../../src/domain/singer-songbook';
import { advanceSongbook, publicSongbookProfile, readStoredSongbook, songbookReceipt } from '../../src/relay/songbook';
import { PUBLIC_PROFILE_RULES_VERSION, type PublicProfileSafetyAction } from '../../src/domain/public-profile-safety';
import { PublicProfileSafetyError, publicProfileDigest, type PublicProfileSafety } from '../../src/relay/public-profile-safety';

class MemoryAccounts implements AccountStore {
  usernamesEnabled = false;
  private readonly customUsernames = new Map<number, string>();
  async accountByUsername(username: string) {
    return [...this.accounts.values()].find(account => this.customUsernames.get(account.id) === username) ?? null;
  }
  async username(accountId: number) { return this.customUsernames.get(accountId) ?? null; }
  async saveUsername(tokenHash: string, username: string | null, now: () => number): Promise<'saved' | 'taken' | 'unauthorized'> {
    const account = await this.session(tokenHash, now());
    if (!account) return 'unauthorized';
    const other = username && await this.accountByUsername(username);
    if (other && other.id !== account.id) return 'taken';
    if (username) this.customUsernames.set(account.id, username);
    else this.customUsernames.delete(account.id);
    return 'saved';
  }
  redeemSite?: AccountStore['redeemSite'];
  profileDetails?: AccountStore['profileDetails'];
  saveProfileDetails?: AccountStore['saveProfileDetails'];
  saveProfileChanges?: AccountStore['saveProfileChanges'];
  constructor(private readonly accounts = new Map<string, BoothAccount>(), private readonly links = new Map<string, AccountLink>(),
    private readonly sessions = new Map<string, AccountSession & { email: string }>()) {}

  async account(email: string) { return this.accounts.get(email) ?? null; }
  async session(tokenHash: string, now: number) {
    const session = this.sessions.get(tokenHash);
    return session && session.expires > now ? this.account(session.email) : null;
  }
  async saveName(tokenHash: string, name: string, now: number) {
    const account = await this.session(tokenHash, now);
    if (!account) return null;
    const renamed = { ...account, name };
    this.accounts.set(account.email, renamed);
    return renamed;
  }
  async issueFromSession(authorizerHash: string, session: AccountSession, now: number) {
    const account = await this.session(authorizerHash, now);
    if (!account) return null;
    const existing = await this.session(session.tokenHash, now);
    if (existing && existing.id !== account.id) return null;
    await this.addSession(account, session);
    return account;
  }
  async addSession(account: BoothAccount, session: AccountSession) {
    this.sessions.set(session.tokenHash, { ...session, email: account.email });
    return true;
  }
  async registerPassword(profile: Omit<BoothAccount, 'id'>, session: AccountSession) {
    if (this.accounts.has(profile.email)) return null;
    const account = { id: this.accounts.size + 1, ...profile };
    this.accounts.set(account.email, account);
    await this.addSession(account, session);
    return account;
  }
  async removeSession(digest: string) { this.sessions.delete(digest); }
  async deleteAccount(digest: string, now: () => number) {
    const session = this.sessions.get(digest);
    if (!session || session.expires <= now() || !this.accounts.delete(session.email)) return false;
    for (const [hash, entry] of this.sessions) if (entry.email === session.email) this.sessions.delete(hash);
    for (const [hash, entry] of this.links) if (entry.email === session.email) this.links.delete(hash);
    return true;
  }
  async addLink(digest: string, link: AccountLink) { this.links.set(digest, link); }
  async removeLink(digest: string) { this.links.delete(digest); }
  async link(digest: string, now: number) {
    const link = this.links.get(digest);
    return link && link.expires > now ? link : null;
  }
  async redeem(digest: string, link: AccountLink, newHash: string | null, session: AccountSession, now: number) {
    if (await this.link(digest, now) !== link) return null;
    if (link.type === 'register') {
      if (this.accounts.has(link.email) || !link.name || !link.passwordHash) return null;
      this.accounts.set(link.email, { id: this.accounts.size + 1, email: link.email, name: link.name, passwordHash: link.passwordHash });
    }
    const account = await this.account(link.email);
    if (!account) return null;
    if (newHash) {
      account.passwordHash = newHash;
      for (const [hash, entry] of this.sessions) if (entry.email === link.email) this.sessions.delete(hash);
      for (const [hash, entry] of this.links) if (entry.email === link.email) this.links.delete(hash);
    }
    this.links.delete(digest);
    await this.addSession(account, session);
    return account;
  }
}

test('custom usernames are private email defaults, uniquely canonical and accepted alongside email on sign-in and recovery', async () => {
  const store = new MemoryAccounts();
  const sent: string[] = [];
  const links: string[] = [];
  const service = new MobileAccounts(store, async (email, _type, token) => { sent.push(email); links.push(token); });
  const call = (action: string, body?: unknown, token?: string) =>
    service.handle(action, body === undefined ? 'GET' : 'POST', body, token, 'loopback', () => true);
  const password = 'synthetic fixture password';
  const register = async (email: string) => (await call('password/register', { email, name: 'Test', password })).body as { token: string };
  assert.equal((await call('register', { email: 'first@example.test', name: 'Test', password })).status, 202);
  const first = (await call('link/redeem', { token: links.at(-1), password })).body as { token: string };
  const second = await register('second@example.test');
  assert.equal((await call('username', undefined, first.token)).status, 503, 'Older schemas retain email login.');
  assert.equal((await call('password/login', { email: 'first@example.test', password })).status, 200);
  store.usernamesEnabled = true;
  assert.equal((await call('username')).status, 401);
  assert.deepEqual((await call('username', undefined, first.token)).body, { username: 'first@example.test', custom: false });
  for (const username of ['', 'ab', 'another@example.test', 'abc\n', '-bad', 'ⓐlias', 'a'.repeat(31)]) {
    assert.equal((await call('username', { username }, first.token)).status, 400);
  }
  assert.deepEqual((await call('username', { username: 'Quiet-Singer' }, first.token)).body, { username: 'quiet-singer', custom: true });
  assert.equal((await call('username', { username: 'QUIET-SINGER' }, second.token)).status, 409);
  for (const email of ['quiet-singer', 'QUIET-SINGER', 'first@example.test']) {
    const result = await call('password/login', { email, password });
    assert.equal(result.status, 200);
    assert.deepEqual((result.body as { account: unknown }).account, { email: 'first@example.test', name: 'Test' });
  }
  assert.equal((await call('password/login', { email: 'not-taken', password })).status, 401);
  assert.equal((await call('password/login', { email: 'quiet-singer', password: 'wrong' })).status, 401);
  assert.equal((await call('link', { email: 'QUIET-SINGER', purpose: 'reset' })).status, 202);
  assert.equal(sent.at(-1), 'first@example.test');
  assert.deepEqual((await call('username', { username: 'first@example.test' }, first.token)).body, { username: 'first@example.test', custom: false });
  assert.equal((await call('password/login', { email: 'quiet-singer', password })).status, 401);
  assert.deepEqual((await call('username', { username: 'Quiet-Singer' }, second.token)).body, { username: 'quiet-singer', custom: true });
});

test('an authenticated name edit becomes the account name returned on later devices', async () => {
  const email = 'name@example.test', name = 'Before', password = 'synthetic fixture password';
  const service = new MobileAccounts(new MemoryAccounts(), async () => {});
  const call = (action: string, input: unknown, token?: string) =>
    service.handle(action, input === undefined ? 'GET' : 'POST', input, token, 'loopback', () => true);
  const signup = (await call('password/register', { email, name, password })).body as { token: string };
  assert.equal((await call('name', { name: 'Evening Singer' })).status, 401);
  assert.equal((await call('name', { name: '   ' }, signup.token)).status, 400);
  assert.deepEqual((await call('name', { name: ' Evening Singer ' }, signup.token)).body,
    { account: { email, name: 'Evening Singer' } });
  assert.deepEqual((await call('session', undefined, signup.token)).body, { account: { email, name: 'Evening Singer' } });
  const next = (await call('password/login', { email, password })).body as { account: unknown };
  assert.deepEqual(next.account, { email, name: 'Evening Singer' });
  await call('logout', {}, signup.token);
  assert.equal((await call('name', { name: 'After Logout' }, signup.token)).status, 401);
});

test('one device proof restores an expired bearer and forgetting the device revokes restoration', async () => {
  const email = 'device@example.test', name = 'Festival Singer', password = 'synthetic fixture password';
  let now = Date.now();
  const store = new MemoryAccounts();
  let service = new MobileAccounts(store, async () => {}, () => now);
  const call = (action: string, input: unknown, token?: string) =>
    service.handle(action, input === undefined ? 'GET' : 'POST', input, token, 'loopback', () => true);
  const signup = (await call('password/register', { email, name, password })).body as { token: string };
  const pair = await webcrypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign', 'verify']);
  const key = Buffer.from(await webcrypto.subtle.exportKey('spki', pair.publicKey)).toString('base64url');
  const device = { id: randomBytes(32).toString('base64url'), key };
  const sign = async (challenge: string, purpose: 'restore' | 'forget') => ({ ...device, challenge,
    signature: Buffer.from(await webcrypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, pair.privateKey,
      Buffer.from(boothDeviceMessage(purpose, challenge)))).toString('base64url') });
  const challenge = async () => ((await call('device/challenge', device)).body as { challenge: string }).challenge;
  assert.equal((await call('device/remember', device)).status, 401);
  assert.equal((await call('device/remember', device, signup.token)).status, 200);
  assert.equal((await call('device/remember', device, signup.token)).status, 200, 'retry preserves the same enrolled key');
  now += 5 * 365 * 24 * 60 * 60_000;
  service = new MobileAccounts(store, async () => {}, () => now);
  assert.equal((await call('session', undefined, signup.token)).status, 401);
  assert.equal((await call('device/remember', { ...device, id: randomBytes(32).toString('base64url') }, signup.token)).status, 401);

  const expiredProof = await sign(await challenge(), 'restore');
  now += 3 * 60_000;
  assert.equal((await call('device/restore', expiredProof)).status, 409);
  const proof = await sign(await challenge(), 'restore');
  assert.equal((await call('device/forget', proof)).status, 401, 'a restore proof cannot authorize revocation');
  const attempts = await Promise.all([call('device/restore', proof), call('device/restore', proof)]);
  assert.deepEqual(attempts.map(item => item.status).sort(), [200, 409]);
  const renewed = attempts.find(item => item.status === 200)!.body as { token: string; account: unknown };
  assert.deepEqual(renewed.account, { name, email });
  assert.notEqual(renewed.token, signup.token);
  assert.equal((await call('session', undefined, renewed.token)).status, 200);

  const outstanding = await sign(await challenge(), 'restore');
  assert.equal((await call('device/forget', await sign(await challenge(), 'forget'))).status, 200);
  assert.equal((await call('device/restore', outstanding)).status, 401, 'revocation fences outstanding challenges');
  assert.equal((await call('device/challenge', device)).status, 401);
  assert.equal((await call('logout', {}, renewed.token)).status, 200);
  assert.equal((await call('session', undefined, renewed.token)).status, 401);
});

test('website routing preserves legacy accounts and rejects unknown signups when its lookup is unavailable', async () => {
  const email = 'legacy@example.test', website = 'site@example.test';
  const store = new MemoryAccounts(new Map([[email, { email, id: 1, name: 'Legacy', passwordHash: '' }]]));
  const gateway = randomBytes(32).toString('base64url');
  let available = true, lookups = 0;
  const authority = createSiteAccountAuthority(gateway, randomBytes(32).toString('base64url'), async input => {
    lookups++;
    if (!available) throw new Error('Gateway unavailable');
    return input === website;
  });
  const service = new MobileAccounts(store, async () => { throw new Error('No mail expected'); }, Date.now, authority);
  const call = (action: string, body: unknown, bearer?: string) => service.handle(action, 'POST', body, bearer, 'loopback', () => true);
  assert.deepEqual((await call('lookup', { email: website })).body, { registered: false });
  assert.equal(lookups, 0, 'legacy clients retain their exact original classification');
  assert.deepEqual((await call('lookup', { email: website, siteSignIn: true })).body, { registered: true, method: 'website' });
  assert.deepEqual((await call('lookup', { email: 'fresh@example.test', siteSignIn: true })).body, { registered: false, method: 'website' });
  assert.deepEqual((await call('lookup', { email, siteSignIn: true })).body, { registered: true, passwordSet: false });
  assert.equal((await call('site/lookup', { email })).status, 401);
  assert.deepEqual((await call('site/lookup', { email }, gateway)).body, { registered: true });
  assert.deepEqual((await call('site/lookup', { email: website }, gateway)).body, { registered: false });
  assert.equal((await call('site/lookup', { email, password: 'unexpected' }, gateway)).status, 400);
  available = false;
  assert.equal((await call('lookup', { email: website, siteSignIn: true })).status, 503);
  assert.deepEqual((await call('lookup', { email, siteSignIn: true })).body, { registered: true, passwordSet: false });
});

test('password signup creates a Booth-only account and session without email', async () => {
  const email = 'direct@example.test', name = 'New Singer', password = 'a long sample password';
  const website = 'website@example.test';
  const gateway = randomBytes(32).toString('base64url');
  let available = true;
  const authority = createSiteAccountAuthority(gateway, randomBytes(32).toString('base64url'), async input => {
    if (!available) throw new Error('Website lookup failed');
    return input === website;
  });
  const store = new MemoryAccounts();
  const service = new MobileAccounts(store, async () => { throw new Error('Password signup must not send mail'); }, Date.now, authority);
  const call = (action: string, body: unknown, bearer?: string) => service.handle(action, 'POST', body, bearer, 'loopback', () => true);
  assert.deepEqual((await call('password/lookup', { email })).body, { registered: false });
  assert.deepEqual((await call('password/lookup', { email: website })).body, { registered: true });
  assert.equal((await call('password/register', { email: website, name, password })).status, 409);
  const [first, second] = await Promise.all([call('password/register', { email, name, password }),
    call('password/register', { email, name, password })]);
  assert.deepEqual([first.status, second.status].sort(), [200, 409]);
  const session = [first, second].find(item => item.status === 200)!.body as { token: string; account: unknown };
  assert.deepEqual(session.account, { email, name });
  assert.match((await store.account(email))!.passwordHash, /^v2:/);
  assert.equal((await service.handle('session', 'GET', undefined, session.token, 'loopback', () => true)).status, 200);
  assert.equal((await call('password/login', { email, password: 'incorrect' })).status, 401);
  assert.equal((await call('password/login', { email, password })).status, 200);
  assert.deepEqual((await call('site/lookup', { email }, gateway)).body, { registered: false });
  assert.equal((await call('link', { email, purpose: 'reset' })).status, 202);
  available = false;
  assert.equal((await call('password/register', { email: 'other@example.test', name, password })).status, 503);
});

test('an existing website account signs in using only the verified website password identity', async () => {
  const email = 'website@example.test', name = 'Website Singer';
  const store = new MemoryAccounts();
  let proofs = 0;
  store.redeemSite = async (verified, session, now) => {
    assert.equal(verified.subject, '42');
    assert.equal(verified.email, email);
    assert.match(verified.nonceHash, /^[0-9a-f]{64}$/);
    assert.ok(verified.expiresAt > now);
    proofs++;
    return store.registerPassword({ email, name, passwordHash: SITE_ONLY_PASSWORD }, session);
  };
  const authority = createSiteAccountAuthority(randomBytes(32).toString('base64url'), randomBytes(32).toString('base64url'),
    async input => input === email, async (_, password) => {
      if (password === 'upstream limited') return 'rate-limited';
      if (password === 'upstream down') throw new Error('Out of service');
      if (password === 'wrong address') return { subject: '42', email: 'other@example.test', name };
      if (password === 'correct website password') return { subject: '42', email, name };
      return null;
    });
  const service = new MobileAccounts(store, async () => { throw new Error('No email expected'); }, Date.now, authority);
  const login = (password: string) => service.handle('password/login', 'POST', { email, password }, undefined, 'loopback', () => true);
  assert.equal((await login('untrusted')).status, 401);
  assert.equal((await login('upstream limited')).status, 429);
  assert.equal((await login('upstream down')).status, 503);
  assert.equal((await login('wrong address')).status, 503);
  assert.equal(proofs, 0);
  const signed = await login('correct website password');
  assert.equal(signed.status, 200);
  assert.equal(proofs, 1);
  assert.deepEqual((signed.body as { account: unknown }).account, { email, name });
});

test('a website assertion requires its issuer, audience, PKCE verifier and a fresh unused nonce', async () => {
  const now = 1_795_900_000_000, seconds = now / 1000;
  const email = 'verified@example.test', name = 'Verified Singer';
  const verifier = randomBytes(32).toString('base64url'), key = randomBytes(32);
  const password = { id: 1, email, name, passwordHash: SITE_ONLY_PASSWORD };
  const store = new MemoryAccounts(new Map([[email, password]]));
  const spent = new Set<string>();
  store.redeemSite = async (identity: VerifiedSiteAccount, session) => {
    if (spent.has(identity.nonceHash)) return null;
    spent.add(identity.nonceHash);
    assert.deepEqual({ subject: identity.subject, email: identity.email, name: identity.name }, { subject: '42', email, name });
    await store.addSession(password, session);
    return password;
  };
  const service = new MobileAccounts(store, async () => { throw new Error('Website-only accounts cannot request Booth mail'); }, () => now,
    createSiteAccountAuthority(randomBytes(32).toString('base64url'), key.toString('base64url'), async () => true));
  const claims = { iss: 'https://thepropervolume.com', aud: 'https://queue.thepropervolume.com', sub: '42', email, name,
    iat: seconds, exp: seconds + 60, challenge: createHash('sha256').update(verifier).digest('base64url'),
    nonce: randomBytes(32).toString('base64url'), state: randomBytes(32).toString('base64url') };
  function signed(overrides = {}, signingKey = key): string {
    const payload = Buffer.from(JSON.stringify({ ...claims, ...overrides })).toString('base64url');
    return payload + '.' + createHmac('sha256', signingKey).update(payload).digest('base64url');
  }
  const call = (code: string, proof = verifier) => service.handle('site/redeem', 'POST', { code, verifier: proof }, undefined, 'loopback', () => true);
  assert.equal((await call(signed(), randomBytes(32).toString('base64url'))).status, 400);
  assert.equal((await call(signed({}, randomBytes(32)))).status, 400);
  for (const bad of [{ iss: 'https://untrusted.example.test' }, { aud: 'admin' }, { exp: seconds }, { exp: seconds + 181 },
    { iat: seconds + 30 }, { sub: '0' }, { admin: true }, { email: 'Verified@example.test' }])
    assert.equal((await call(signed(bad))).status, 400);
  assert.equal(spent.size, 0);
  const code = signed();
  assert.deepEqual(await service.handle('site/redeem', 'POST', { code, verifier, expectedEmail: 'different@example.test' },
    undefined, 'loopback', () => true), { status: 409, body: { error: 'ACCOUNT_MISMATCH' } });
  assert.equal(spent.size, 0, 'A different account cannot claim a profile or consume this proof.');
  const result = await call(code);
  assert.equal(result.status, 200);
  const { token, account } = result.body as { token: string; account: unknown };
  assert.deepEqual(account, { email, name });
  assert.equal((await service.handle('session', 'GET', undefined, token, 'loopback', () => true)).status, 200);
  assert.equal((await call(code)).status, 400);
  assert.equal((await service.handle('login', 'POST', { email, password: 'arbitrary booth password' }, undefined, 'loopback', () => true)).status, 401);
  assert.equal((await service.handle('link', 'POST', { email, purpose: 'reset' }, undefined, 'loopback', () => true)).status, 202);
});

test('Booth sign-up verifies ownership, link sign-in is single use, reset revokes old sessions', async () => {
  const store = new MemoryAccounts();
  const mail: { email: string; type: AccountLink['type']; token: string }[] = [];
  let now = 1;
  const limits = new RelayRateLimits(() => now);
  const service = new MobileAccounts(store, async (email, type, token) => { mail.push({ email, type, token }); }, () => now);
  const call = (action: string, body?: unknown, token?: string) => service.handle(action, body ? 'POST' : 'GET',
    body, token, '127.0.0.1', (key, count, period) => limits.take(key, count, period));
  const email = 'singer@example.test', name = 'Guest Singer', password = 'test-only long password';
  assert.deepEqual((await call('lookup', { email })).body, { registered: false });
  const register = await call('register', { email: email.toUpperCase(), name, password });
  assert.equal(register.status, 202);
  assert.deepEqual(register.body, { pending: true });
  assert.equal((await call('login', { email, password })).status, 401);
  assert.equal(await store.account(email), null);
  assert.equal(mail[0].email, email);
  assert.equal(mail[0].type, 'register');
  assert.match(mail[0].token, /^[A-Za-z0-9_-]{43}$/);
  assert.deepEqual((await call('link/redeem', { token: mail[0].token })).body, { error: 'VERIFY_PASSWORD_REQUIRED' });
  assert.equal((await call('link/redeem', { token: mail[0].token, password: 'incorrect long password' })).status, 401);
  const signedIn = await call('link/redeem', { token: mail[0].token, password });
  assert.equal(signedIn.status, 200);
  const first = signedIn.body as { token: string; account: { name: string; email: string } };
  assert.deepEqual(first.account, { name, email });
  const unavailableWebsite = new MobileAccounts(store, async () => { throw new Error('No mail expected'); }, () => now,
    createSiteAccountAuthority(randomBytes(32).toString('base64url'), randomBytes(32).toString('base64url'),
      async () => { throw new Error('Website unavailable'); }));
  assert.equal((await unavailableWebsite.handle('password/login', 'POST', { email, password },
    undefined, 'loopback', () => true)).status, 200);
  assert.notEqual((await store.account(email))?.passwordHash, password);
  assert.deepEqual((await call('lookup', { email })).body, { registered: true });
  assert.deepEqual((await call('session', undefined, first.token)).body, { account: { name, email } });
  assert.equal((await call('link/redeem', { token: mail[0].token, password })).status, 400);

  assert.equal((await call('link', { email, purpose: 'signin' })).status, 202);
  const signInProof = mail[1].token;
  assert.equal((await call('link/redeem', { token: signInProof })).status, 200);
  assert.equal((await call('link/redeem', { token: signInProof })).status, 400);
  assert.equal((await call('link', { email, purpose: 'reset' })).status, 202);
  const resetProof = mail[2].token;
  assert.deepEqual((await call('link/redeem', { token: resetProof })).body, { error: 'PASSWORD_REQUIRED' });
  assert.equal((await call('link/redeem', { token: resetProof, password: 'new secured password' })).status, 200);
  assert.equal((await call('session', undefined, first.token)).status, 401);
  assert.equal((await call('login', { email, password })).status, 401);
  const latest = await call('login', { email, password: 'new secured password' });
  assert.equal(latest.status, 200);
  const lastToken = (latest.body as { token: string }).token;
  assert.equal((await call('logout', {}, lastToken)).status, 200);
  assert.equal((await call('session', undefined, lastToken)).status, 401);

  now += 60 * 60_000;
  await call('link', { email, purpose: 'signin' });
  now += 30 * 60_000;
  assert.equal((await call('link/redeem', { token: mail[3].token })).status, 400);
  assert.deepEqual((await call('link', { email: 'absent@example.test', purpose: 'signin' })).body, { ok: true });
  assert.equal(mail.length, 4);
});

test('an account without a verifier can set its first password through a single-use email link', async () => {
  const email = 'legacy@example.test', password = 'test legacy account password';
  const store = new MemoryAccounts(new Map([[email, { email, id: 1, name: 'Legacy Singer', passwordHash: '' }]]));
  const mail: string[] = [];
  const service = new MobileAccounts(store, async (_, kind, token) => { assert.equal(kind, 'reset'); mail.push(token); });
  const call = (action: string, body: unknown) => service.handle(action, 'POST', body, undefined, '127.0.0.1', () => true);
  assert.deepEqual((await call('lookup', { email })).body, { registered: true, passwordSet: false });
  assert.equal((await call('login', { email, password })).status, 401);
  assert.equal((await call('link', { email, purpose: 'reset' })).status, 202);
  assert.deepEqual((await call('link/redeem', { token: mail[0] })).body, { error: 'PASSWORD_REQUIRED' });
  assert.equal((await call('link/redeem', { token: mail[0], password })).status, 200);
  assert.equal((await call('link/redeem', { token: mail[0], password })).status, 400);
  assert.deepEqual((await call('lookup', { email })).body, { registered: true });
  assert.equal((await call('login', { email, password })).status, 200);
});

test('account HTTP routes allow exact native origins without widening the room origin boundary', async () => {
  const origin = 'https://queue.example.test';
  const roomDb = new DatabaseSync(':memory:');
  const broker = new RelayBroker(new RelayStore(roomDb, { publicOrigin: origin }));
  const ownerHash = createHash('sha256').update('owner').digest('hex');
  const siteToken = randomBytes(32).toString('base64url');
  const site = createSiteAccountAuthority(siteToken, randomBytes(32).toString('base64url'), async () => false);
  const account = { id: 1, name: 'Delete Test', email: 'delete@example.test', passwordHash: SITE_ONLY_PASSWORD };
  const token = randomBytes(32).toString('base64url');
  const store = new MemoryAccounts(new Map([[account.email, account]]));
  await store.addSession(account, { tokenHash: createHash('sha256').update(token).digest('hex'), expires: Date.now() + 60_000 });
  const relay = await startQueueRelayService({ port: 0, publicOrigin: origin, owners: [{ id: randomUUID(), tokenSha256: ownerHash }],
    staticHandler: async () => false, mobileAccounts: new MobileAccounts(store, async () => {}, Date.now, site), mobileEnabled: true,
    broker, closeDependencies: () => roomDb.close() });
  async function call(path: string, method: string, caller?: string, token?: string, input: unknown = { email: 'new@example.test' }) {
    const body = method === 'POST' ? JSON.stringify(input) : undefined;
    return new Promise<{ status?: number; allow: string | string[] | undefined; body: string }>((resolve, reject) => {
      const message = request({ host: '127.0.0.1', port: relay.port, path, method, headers: { Host: 'queue.example.test',
        ...(body ? { 'Content-Type': 'application/json' } : {}), ...(caller ? { Origin: caller } : {}),
        ...(token ? { Authorization: 'Bearer ' + token } : {}) } }, response => {
        let bytes = '';
        response.setEncoding('utf8').on('data', chunk => { bytes += chunk; }).on('end', () => {
          resolve({ status: response.statusCode, allow: response.headers['access-control-allow-origin'], body: bytes });
        });
      });
      message.on('error', reject).end(body);
    });
  }
  try {
    assert.deepEqual(JSON.parse((await call('/v1/mobile/account/status', 'GET')).body), {
      enabled: true, capabilities: { deleteAccount: true },
    });
    assert.equal((await call('/v1/mobile/account/session', 'GET')).status, 401);
    for (const native of ['capacitor://localhost', 'https://localhost']) {
      const preflight = await call('/v1/mobile/account/lookup', 'OPTIONS', native);
      assert.equal(preflight.status, 204);
      assert.equal(preflight.allow, native);
      const lookup = await call('/v1/mobile/account/lookup', 'POST', native);
      assert.equal(lookup.status, 200);
      assert.equal(lookup.allow, native);
      assert.deepEqual(JSON.parse(lookup.body), { registered: false });
      for (const action of ['lookup', 'login', 'register']) {
        const endpoint = '/v1/mobile/account/password/' + action;
        const passwordPreflight = await call(endpoint, 'OPTIONS', native);
        assert.equal(passwordPreflight.status, 204);
        assert.equal(passwordPreflight.allow, native);
        assert.equal((await call(endpoint, 'POST', 'https://bad.example.test')).status, 403);
      }
      const passwordLookup = await call('/v1/mobile/account/password/lookup', 'POST', native);
      assert.deepEqual(JSON.parse(passwordLookup.body), { registered: false });
      assert.equal((await call('/v1/mobile/catalog', 'POST', native)).status, 403);
    }
    for (const denied of ['https://localhost.evil.test', 'http://localhost', 'null', undefined])
      assert.equal((await call('/v1/mobile/account/lookup', 'POST', denied)).status, 403);
    const siteLookup = '/v1/mobile/account/site/lookup';
    assert.equal((await call(siteLookup, 'POST')).status, 401);
    assert.equal((await call(siteLookup, 'POST', origin, siteToken)).status, 403);
    assert.equal((await call(siteLookup, 'OPTIONS', 'https://localhost', siteToken)).status, 403);
    assert.deepEqual(JSON.parse((await call(siteLookup, 'POST', undefined, siteToken)).body), { registered: false });
    assert.equal((await call('/v1/mobile/account/site/redeem', 'POST')).status, 403);
    const remove = '/v1/mobile/account/delete', confirmation = { confirmation: 'DELETE' };
    assert.equal((await call(remove, 'OPTIONS', 'capacitor://localhost')).status, 204);
    assert.equal((await call(remove, 'POST', 'https://elsewhere.example.test', token, confirmation)).status, 403);
    assert.equal((await call(remove, 'POST', origin, undefined, confirmation)).status, 401);
    assert.equal((await call(remove, 'POST', origin, token, { confirmation: 'CANCEL' })).status, 400);
    assert.equal(await store.account(account.email), account);
    const deleted = await call(remove, 'POST', 'https://localhost', token, confirmation);
    assert.equal(deleted.status, 200);
    assert.equal(deleted.allow, 'https://localhost');
    assert.deepEqual(JSON.parse(deleted.body), { ok: true });
    assert.equal(await store.account(account.email), null);
  } finally { await relay.stop(); }
});

test('account songbook HTTP stays private, negotiates capability, handles a stale revision, and serves only explicit public content', async () => {
  const origin = 'https://queue.example.test', db = new DatabaseSync(':memory:');
  const broker = new RelayBroker(new RelayStore(db, { publicOrigin: origin }));
  const account = { id: 1, name: 'First Singer', email: 'owner@example.test', passwordHash: SITE_ONLY_PASSWORD };
  const other = { id: 2, name: 'Second Singer', email: 'other@example.test', passwordHash: SITE_ONLY_PASSWORD };
  const proof = randomBytes(32).toString('base64url'), second = randomBytes(32).toString('base64url');
  const memory = new MemoryAccounts(new Map([[account.email, account], [other.email, other]]));
  for (const [user, token] of [[account, proof], [other, second]] as const)
    await memory.addSession(user, { tokenHash: createHash('sha256').update(token).digest('hex'), expires: Date.now() + 60_000 });
  const rows = new Map<number, ReturnType<typeof readStoredSongbook>>();
  const store = Object.assign(memory, {
    songbookEnabled: true,
    async getSongbook(accountId: number) { return songbookReceipt(rows.get(accountId) ?? readStoredSongbook()); },
    async saveSongbook(tokenHash: string, expectedRevision: number, data: SingerSongbook, operationId: string, now: () => number): Promise<SongbookSaveResult> {
      assert.deepEqual(data.spotifyArtists, [], 'Legacy clients cannot pass imported provider artists to the account store.');
      const caller = await memory.session(tokenHash, now());
      if (!caller) return { kind: 'unauthorized' };
      const current = rows.get(caller.id) ?? readStoredSongbook();
      if (current.operations.includes(operationId)) return { kind: 'saved', songbook: songbookReceipt(current) };
      if (current.revision !== expectedRevision) return { kind: 'conflict', songbook: songbookReceipt(current) };
      const next = advanceSongbook(current, data, operationId);
      rows.set(caller.id, next);
      return { kind: 'saved', songbook: songbookReceipt(next) };
    },
    async publicSongbook(slug: string) {
      for (const [accountId, row] of rows) {
        const owner = accountId === account.id ? await memory.account(account.email) : await memory.account(other.email);
        if (owner && row.publicSlug === slug) return publicSongbookProfile(row, owner.name, 'Shared bio');
      }
      return null;
    },
  });
  const consent = new Set<number>();
  let approved = '', captured: { actor: number; input: PublicProfileSafetyAction } | undefined;
  const safety: PublicProfileSafety = {
    async readPublic(slug, viewer) {
      const projected = await store.publicSongbook(slug);
      if (!projected || !consent.has(account.id) || publicProfileDigest(projected) !== approved) return null;
      return { profile: projected, contentHash: approved, ...(viewer === account.id && { ownProfile: true as const }) };
    },
    async status(ownerId) { return { publication: approved ? 'published' : 'private', consent: consent.has(ownerId), blocked: [] }; },
    async mutate(actor, _token, input) {
      captured = { actor, input };
      if (input.action === 'consent') consent.add(actor);
      if (input.action === 'report') {
        if (input.contentHash !== approved) throw new PublicProfileSafetyError(409, 'PROFILE_CHANGED');
        return { receipt: 'r'.repeat(43) };
      }
      return {};
    },
  };
  const relay = await startQueueRelayService({ port: 0, publicOrigin: origin,
    owners: [{ id: randomUUID(), tokenSha256: createHash('sha256').update('owner').digest('hex') }],
    staticHandler: async () => false, mobileAccounts: new MobileAccounts(store, async () => {}, Date.now, undefined, safety), mobileEnabled: true,
    broker, closeDependencies: () => db.close() });
  const base = '/v1/mobile/account/';
  async function call(path: string, token?: string, payload?: unknown, requestOrigin = 'capacitor://localhost', declaredLength?: number) {
    const body = payload === undefined ? undefined : JSON.stringify(payload);
    const length = declaredLength ?? (body === undefined ? undefined : Buffer.byteLength(body));
    return new Promise<{ status?: number; body: Record<string, unknown> }>((resolve, reject) => {
      const message = request({ host: '127.0.0.1', port: relay.port, path: base + path, method: length === undefined ? 'GET' : 'POST',
        headers: { Host: 'queue.example.test', Origin: requestOrigin, ...(token ? { Authorization: 'Bearer ' + token } : {}),
          ...(length !== undefined ? { 'Content-Type': 'application/json', 'Content-Length': length } : {}) } }, response => {
        let bytes = '';
        response.setEncoding('utf8').on('data', chunk => { bytes += chunk; }).on('end', () => {
          resolve({ status: response.statusCode, body: JSON.parse(bytes) });
        });
      });
      message.on('error', reject).end(body);
    });
  }
  try {
    assert.deepEqual((await call('status')).body, { enabled: true, capabilities: { deleteAccount: true, songbook: true, publicProfiles: true } });
    const privateOnly = new MobileAccounts(store, async () => {});
    assert.equal(privateOnly.publicProfilesAvailable, false);
    assert.equal(privateOnly.songbookAvailable, true);
    assert.equal((await privateOnly.handle('public/' + 'p'.repeat(43), 'GET', undefined, undefined, 'loopback', () => true)).status, 503);
    assert.equal((await call('public-safety')).status, 401);
    assert.equal((await call('public-safety', proof, { action: 'consent', version: 'old' })).status, 400);
    assert.equal((await call('public-safety', proof, { action: 'consent', version: PUBLIC_PROFILE_RULES_VERSION })).status, 200);
    assert.deepEqual(captured, { actor: account.id, input: { action: 'consent', version: PUBLIC_PROFILE_RULES_VERSION } });
    assert.equal((await call('songbook')).status, 401);
    assert.equal((await call('songbook', proof, undefined, 'https://hostile.test')).status, 403);
    assert.equal((await call('songbook', proof)).body.revision, 0);
    // The server rejects an oversized declared length before reading the body.
    // Send only its headers to avoid racing the server's intentional socket close.
    const tooLarge = await call('songbook', proof, undefined, 'capacitor://localhost', MAX_SONGBOOK_BODY_BYTES + 1);
    assert.equal(tooLarge.status, 413);
    assert.deepEqual(tooLarge.body, { error: 'BODY_TOO_LARGE' });
    const data: SingerSongbook = { ...EMPTY_SONGBOOK, favoriteArtists: ['Manual artist'],
      spotifyArtists: [{ id: 'ABCDEFGHIJK0123456789L', name: 'Private Spotify name' }],
      history: [{ key: 'secret-show:secret-request', title: 'Yesterday', artist: 'Example', observedAt: 1234 }],
      playlists: [{ id: 'private-playlist-id', name: 'Share', recordings: [{ title: 'One song', artist: 'Example',
        id: 'private-source-id', roomId: 'private-room-id' }] }],
      visibility: { publicProfile: true, artists: true, history: false, playlists: ['private-playlist-id'] },
    };
    const operationId = randomUUID(), firstPayload = { operationId, expectedRevision: 0, data };
    const saved = await call('songbook', proof, firstPayload);
    assert.equal(saved.status, 200);
    assert.equal(saved.body.revision, 1);
    assert.deepEqual((saved.body.data as SingerSongbook).spotifyArtists, []);
    const slug = saved.body.publicSlug as string;
    assert.equal((await call('songbook', second)).body.revision, 0);
    const conflict = await call('songbook', proof, { ...firstPayload, operationId: randomUUID() });
    assert.equal(conflict.status, 409);
    assert.deepEqual((conflict.body.songbook as { data: SingerSongbook }).data.spotifyArtists, []);
    assert.deepEqual((await call('songbook', proof)).body, saved.body);
    assert.equal((await call('public/' + slug)).status, 404, 'Unreviewed draft is not public.');
    approved = publicProfileDigest((await store.publicSongbook(slug))!);
    const publicView = await call('public/' + slug);
    assert.equal(publicView.status, 200);
    assert.equal(publicView.body.contentHash, approved);
    assert.equal(publicView.body.ownProfile, undefined);
    assert.equal((await call('public/' + slug, proof)).body.ownProfile, true);
    assert.equal((await call('public/' + slug, 'z'.repeat(43))).status, 401);
    const report = { action: 'report', slug, contentHash: approved, requestId: randomUUID(), reason: 'spam', details: 'Fictional report' };
    assert.equal((await call('public-safety', second, { ...report, reporterId: account.id })).status, 400);
    assert.equal((await call('public-safety', second, { ...report, contentHash: 'f'.repeat(64) })).status, 409);
    assert.deepEqual((await call('public-safety', second, report)).body, { ok: true, receipt: 'r'.repeat(43) });
    assert.deepEqual(captured, { actor: other.id, input: report });
    assert.equal((await call('public-safety', second, { action: 'block', slug })).status, 200);
    assert.doesNotMatch(JSON.stringify(publicView), /owner@example|secret-|private-|spotify|1234/i);
    assert.deepEqual((publicView.body.profile as { favoriteArtists: string[] }).favoriteArtists, ['Manual artist']);
    const revoked = await call('songbook', proof, { expectedRevision: 1, operationId: randomUUID(),
      data: { ...data, visibility: { ...data.visibility, publicProfile: false } } });
    assert.equal(revoked.status, 200);
    assert.equal(revoked.body.publicSlug, null);
    assert.deepEqual((revoked.body.data as SingerSongbook).spotifyArtists, []);
    // Replay a lost receipt after another operation. It cannot republish or overwrite that later change.
    assert.deepEqual(await call('songbook', proof, firstPayload), revoked);
    assert.equal((await call('public/' + slug)).status, 404);
    store.songbookEnabled = false;
    assert.deepEqual((await call('status')).body, { enabled: true, capabilities: { deleteAccount: true } });
    assert.equal((await call('songbook', proof)).status, 503);
    assert.equal((await call('session', proof)).status, 200, 'A missing additive schema does not disable account sign-in.');
  } finally { await relay.stop(); }
});

test('account deletion validates the active bearer and confirmation, and revokes only its account', async () => {
  const token = () => randomBytes(32).toString('base64url');
  const digest = (proof: string) => createHash('sha256').update(proof).digest('hex');
  const owner = { id: 1, email: 'owner@example.test', name: 'Owner', passwordHash: SITE_ONLY_PASSWORD };
  const other = { id: 2, email: 'other@example.test', name: 'Other', passwordHash: SITE_ONLY_PASSWORD };
  const store = new MemoryAccounts(new Map([[owner.email, owner], [other.email, other]]));
  const now = 5000, first = token(), second = token(), expired = token(), unrelated = token(), pending = token();
  for (const [account, proof, expires] of [[owner, first, now + 1], [owner, second, now + 1],
    [owner, expired, now], [other, unrelated, now + 1]] as const) {
    await store.addSession(account, { tokenHash: digest(proof), expires });
  }
  await store.addLink(digest(pending), { type: 'reset', email: owner.email, accountId: owner.id,
    name: null, passwordHash: null, expires: now + 1 });
  const service = new MobileAccounts(store, async () => { throw new Error('No mail expected'); }, () => now);
  const remove = (bearer?: string, body = { confirmation: 'DELETE' }, allow = true) =>
    service.handle('delete', 'POST', body, bearer, 'loopback', () => allow);
  assert.equal((await remove(undefined)).status, 401);
  assert.equal((await remove(expired)).status, 401);
  assert.equal((await remove(first, { confirmation: 'delete' })).status, 400);
  const withUnrelatedEmail = { confirmation: 'DELETE', email: other.email };
  assert.equal((await remove(first, withUnrelatedEmail)).status, 400);
  assert.equal((await remove(first, { confirmation: 'DELETE' }, false)).status, 429);
  assert.equal(await store.account(owner.email), owner);
  assert.equal(await store.session(digest(second), now), owner);
  assert.deepEqual(await remove(first), { status: 200, body: { ok: true } });
  assert.equal((await remove(first)).status, 401);
  assert.equal(await store.account(owner.email), null);
  assert.equal(await store.session(digest(first), now), null);
  assert.equal(await store.session(digest(second), now), null);
  assert.equal(await store.link(digest(pending), now), null);
  assert.equal(await store.account(other.email), other);
  assert.equal(await store.session(digest(unrelated), now), other);
});
test('extended profile reads and photo updates require the owning authenticated account', async () => {
  const who = { id: 92, name: 'Singer', email: 'singer@example.test', passwordHash: 'fixture' };
  const token = 'a'.repeat(43);
  const rows = new Map<number, SingerProfileDetails>();
  const store = new MemoryAccounts();
  store.session = async digest => digest === createHash('sha256').update(token).digest('hex') ? who : null;
  store.profileDetails = async id => rows.get(id) ?? null;
  store.saveProfileDetails = async (id, details) => { rows.set(id, details); };
  const service = new MobileAccounts(store, async () => { throw new Error('No mail expected'); });
  const call = (method: string, body?: unknown, bearer?: string) => service.handle('profile', method, body, bearer, 'loopback', () => true);
  assert.equal((await call('GET')).status, 401);
  assert.equal((await call('POST', { pronouns: 'they/them', bio: '', avatar: null })).status, 401);
  assert.deepEqual((await call('GET', undefined, token)).body, { profile: { pronouns: '', bio: '', avatar: null } });
  assert.equal((await call('POST', { pronouns: '', bio: 'x'.repeat(161), avatar: null }, token)).status, 400);
  assert.equal((await call('POST', { pronouns: '', bio: '', avatar: 'https://example.test/image.svg' }, token)).status, 400);
  const profile = { pronouns: 'they/them', bio: 'Karaoke regular', avatar: 'data:image/jpeg;base64,/9j/2Q==' };
  assert.deepEqual((await call('POST', { ...profile, accountId: 15 }, token)).body, { profile });
  assert.deepEqual((await call('GET', undefined, token)).body, { profile });
  assert.equal(rows.size, 1);
  assert.deepEqual(rows.get(who.id), profile);
  assert.equal((await call('POST', { ...profile, avatar: null }, token)).status, 200);
  assert.equal(rows.get(who.id)?.avatar, null);
});

test('profile patches validate changed fields and preserve omitted fields', async () => {
  const who = { id: 92, name: 'Singer', email: 'singer@example.test', passwordHash: 'fixture' };
  const token = 'a'.repeat(43);
  const photo = 'data:image/jpeg;base64,/9j/2Q==';
  let saved: SingerProfileDetails = { pronouns: 'they/them', bio: 'Original bio', avatar: null };
  const store = new MemoryAccounts();
  store.session = async digest => digest === createHash('sha256').update(token).digest('hex') ? who : null;
  store.profileDetails = async () => saved;
  store.saveProfileDetails = async (_, details) => { saved = details; };
  const service = new MobileAccounts(store, async () => { throw new Error('No mail expected'); });
  const patch = (changes: unknown, bearer = token) => service.handle('profile', 'POST', { changes }, bearer, 'loopback', () => true);
  assert.equal((await patch({ bio: 'Blind write' }, 'invalid')).status, 401);
  assert.deepEqual(await patch({ bio: 'Unsupported' }), { status: 501, body: { error: 'PROFILE_PATCH_UNAVAILABLE' } });
  store.saveProfileChanges = async (id, changes) => {
    assert.equal(id, who.id);
    saved = { ...saved, ...changes };
  };
  for (const invalid of [[], {}, { bio: null }, { bio: 'x'.repeat(161) }, { avatar: false },
    { avatar: 'https://example.test/avatar.jpg' }, { pronouns: 'new value' }, { 'avatar,bio': photo }]) {
    assert.deepEqual(await patch(invalid), { status: 400, body: { error: 'INVALID_PROFILE' } });
  }
  assert.deepEqual(saved, { pronouns: 'they/them', bio: 'Original bio', avatar: null });
  assert.deepEqual(await patch({ bio: '  New bio  ' }), { status: 200, body: { profile: { pronouns: 'they/them', bio: 'New bio', avatar: null } } });
  assert.deepEqual(await patch({ avatar: photo }), { status: 200, body: { profile: { pronouns: 'they/them', bio: 'New bio', avatar: photo } } });
  assert.deepEqual(await patch({ avatar: null }), { status: 200, body: { profile: { pronouns: 'they/them', bio: 'New bio', avatar: null } } });
  assert.deepEqual(await patch({ bio: '', avatar: photo }), { status: 200, body: { profile: { pronouns: 'they/them', bio: '', avatar: photo } } });
});

test('a mobile Songbook edit reaches the authenticated desktop over loopback and remains isolated on account switch', async () => {
  const origin = 'https://queue.example.test', db = new DatabaseSync(':memory:');
  const memory = new MemoryAccounts();
  memory.usernamesEnabled = true;
  const rows = new Map<number, ReturnType<typeof readStoredSongbook>>();
  const store = Object.assign(memory, {
    songbookEnabled: true,
    async getSongbook(id: number) { return songbookReceipt(rows.get(id) ?? readStoredSongbook()); },
    async saveSongbook(digest: string, revision: number, data: SingerSongbook, operation: string, now: () => number): Promise<SongbookSaveResult> {
      const caller = await memory.session(digest, now());
      if (!caller) return { kind: 'unauthorized' };
      const current = rows.get(caller.id) ?? readStoredSongbook();
      if (current.operations.includes(operation)) return { kind: 'saved', songbook: songbookReceipt(current) };
      if (current.revision !== revision) return { kind: 'conflict', songbook: songbookReceipt(current) };
      const next = advanceSongbook(current, data, operation);
      rows.set(caller.id, next);
      return { kind: 'saved', songbook: songbookReceipt(next) };
    },
  });
  const broker = new RelayBroker(new RelayStore(db, { publicOrigin: origin }));
  const relay = await startQueueRelayService({ port: 0, publicOrigin: origin, owners: [{ id: randomUUID(), tokenSha256: createHash('sha256').update('fixture-owner').digest('hex') }], mobileEnabled: true,
    broker, staticHandler: async () => false, mobileAccounts: new MobileAccounts(store, async () => {}), closeDependencies: () => db.close() });
  const password = 'a synthetic fixture password';
  const atRelay = (path: string, init: RequestInit = {}) => new Promise<Response>((resolve, reject) => {
    const headers = new Headers(init.headers);
    headers.set('Host', 'queue.example.test');
    const body = typeof init.body === 'string' ? init.body : undefined;
    if (body !== undefined) headers.set('Content-Length', String(Buffer.byteLength(body)));
    const outgoing = request({ host: '127.0.0.1', port: relay.port, path, method: init.method ?? 'GET',
      headers: Object.fromEntries(headers), signal: init.signal ?? undefined }, response => {
      const chunks: Buffer[] = [];
      response.on('data', part => chunks.push(part)).on('error', reject).on('end', () =>
        resolve(new Response(Buffer.concat(chunks), { status: response.statusCode,
          headers: { 'Content-Type': response.headers['content-type'] ?? '' } })));
    });
    outgoing.on('error', reject).end(body);
  });
  const relayFetch: typeof fetch = (input, init) => {
    const url = new URL(String(input));
    assert.equal(url.origin, INTERNET_QUEUE_ORIGIN);
    const headers = new Headers(init?.headers);
    assert.equal(headers.get('Origin'), INTERNET_QUEUE_ORIGIN);
    headers.set('Origin', origin);
    return atRelay(url.pathname, { ...init, headers });
  };
  const mobile = async (action: string, token?: string, data?: object) => {
    const result = await atRelay('/v1/mobile/account/' + action, {
      method: data ? 'POST' : 'GET', headers: {
        Origin: 'capacitor://localhost', 'Content-Type': 'application/json', ...(token && { Authorization: 'Bearer ' + token }),
      }, ...(data && { body: JSON.stringify(data) }),
    });
    const payload = await result.json();
    assert.equal(result.status, 200, String(payload.error ?? action));
    return payload;
  };
  let remembered: { token: string; accountScope: string } | null = null;
  const vault = {
    async load() { return remembered; },
    async save(value: { token: string; accountScope: string }) { remembered = value; return true; },
    async clear(scope?: string) { if (scope === undefined || remembered?.accountScope === scope) remembered = null; },
  };
  const desktop = new DesktopSongbook(vault, relayFetch);
  try {
    const first = await mobile('password/register', undefined, { email: 'first@example.test', name: 'First Singer', password });
    const second = await mobile('password/register', undefined, { email: 'second@example.test', name: 'Second Singer', password });
    await mobile('username', first.token, { username: 'first-singer' });
    await desktop.signIn({ identifier: 'first-singer', password, remember: true });
    assert.deepEqual(desktop.status(), { signedIn: true, synced: true, playlistCount: 0 });
    const data = applySongbookOperation(EMPTY_SONGBOOK, { type: 'playlist', action: { type: 'create-playlist', playlistId: 'friday',
      name: 'Friday Favorites', recording: { title: 'Practice Song', artist: 'Example', source: 'youtube', recordingKey: 'youtube:ABCDEFGHIJK' } } }, 'First Singer');
    const operation = { operationId: randomUUID(), expectedRevision: 0, data };
    assert.deepEqual(await mobile('songbook', first.token, operation), await mobile('songbook', first.token, operation));
    assert.equal((await mobile('songbook', first.token)).data.playlists[0].recordings.length, 1);
    await desktop.refresh();
    // A second desktop process restores the same authenticated account using its own remembered bearer.
    const restored = new DesktopSongbook(vault, relayFetch);
    await restored.refresh();
    const view = restored.view([{ id: 'exact-local-entry', title: 'Practice Song', artist: 'Example', rating: 'clean',
      source: { provider: 'youtube', videoId: 'ABCDEFGHIJK' } }]);
    assert.equal(view.state, 'ready');
    assert.deepEqual(view.playlists[0].tracks, [{ title: 'Practice Song', artist: 'Example', source: 'youtube', versionId: 'exact-local-entry' }]);
    assert.doesNotMatch(JSON.stringify(view), /first@example|synthetic fixture password|youtube:ABCDEFGHIJK|accountScope/);
    assert.ok(view.accountKey);
    const destination = { kind: 'account' as const, id: 'friday', accountKey: view.accountKey };
    const local = { id: 'private-host-id', title: 'Local Song', artist: 'Example', rating: 'clean' as const };
    const cloud = { ...local, id: 'provider-id', title: 'New Song', source: { provider: 'youtube' as const, videoId: 'abcdefghijk' } };
    await restored.addRecordings(destination, [local, cloud, local], 'private-show');
    const synced = await mobile('songbook', first.token);
    assert.equal(synced.revision, 2);
    assert.equal(synced.data.playlists[0].recordings.length, 3);
    assert.equal(synced.data.playlists[0].recordings[2].recordingKey, 'youtube:abcdefghijk');
    assert.doesNotMatch(JSON.stringify(synced), /private-host-id|private-show|provider-id|sha256:/);
    const localView = restored.view([local], new Map(), undefined, undefined, 'private-show');
    assert.equal(localView.state, 'ready');
    assert.equal(localView.playlists[0].tracks[1].versionId, local.id);
    const otherView = restored.view([local], new Map(), undefined, undefined, 'other-show');
    assert.equal(otherView.state, 'ready');
    assert.equal(otherView.playlists[0].tracks[1].versionId, undefined);
    // A second desktop still holds revision 1. It must not overwrite revision 2.
    await assert.rejects(desktop.addRecordings(destination, [cloud], 'private-show'), /another device/);
    assert.equal((await mobile('songbook', first.token)).revision, 2);
    await restored.signOut();
    assert.equal(restored.view().state, 'signed-out');
    assert.equal(remembered, null);
    await restored.signIn({ identifier: 'second@example.test', password, remember: false });
    await assert.rejects(restored.addRecordings(destination, [local], 'private-show'), /current account/);
    assert.equal(restored.status().playlistCount, 0);
    assert.equal((await mobile('songbook', second.token)).data.playlists.length, 0);
    assert.equal((await mobile('songbook', first.token)).data.playlists.length, 1);
  } finally { await relay.stop(); }
});
