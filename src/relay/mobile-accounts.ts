import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { canonicalAccountEmail as canonicalEmail } from '../domain/account-email';
import { canonicalAccountUsername } from '../domain/account-username';

import { EMPTY_SINGER_PROFILE, parseSingerProfileDetails, type SingerProfileDetails } from '../domain/singer-profile-details';
import type { SiteAccountAuthority, VerifiedSiteAccount } from './site-account-proof';
import { MobileDeviceSessions } from './mobile-device-sessions';
import { parsePublicProfileSafetyAction } from '../domain/public-profile-safety';
import { PublicProfileSafetyError, type PublicProfileSafety } from './public-profile-safety';
import { isSongbookPublicId, parseSongbookMutation, withoutSpotifyArtists, type PublicSingerProfile, type SingerSongbook,
  type SongbookReceipt, type SongbookSaveResult } from '../domain/singer-songbook';

const MINUTE = 60_000;
const LINK_LIFETIME = 30 * MINUTE;
const SESSION_LIFETIME = 30 * 24 * 60 * MINUTE;
const PROOF = /^[A-Za-z0-9_-]{43}$/;

export type BoothAccount = { id: number; email: string; name: string; passwordHash: string };
/** A website-created profile has no independent Booth password or recovery flow. */
export const SITE_ONLY_PASSWORD = '#website-account';
// v2 uses the same scrypt parameters as v1. It marks email chosen at signup
// without proof of inbox ownership, so it cannot establish a website identity.
export const isUnverifiedBoothPassword = (hash: string) => hash.startsWith('v2:');
export type AccountLink = { email: string; type: 'register' | 'signin' | 'reset'; name: string | null;
  passwordHash: string | null; accountId: number | null; expires: number };
export type AccountSession = { tokenHash: string; expires: number };
export type SingerProfileChanges = Partial<Pick<SingerProfileDetails, 'bio' | 'avatar'>>;
export interface AccountStore {
  profileDetails?(accountId: number): Promise<SingerProfileDetails | null>;
  saveProfileDetails?(accountId: number, details: SingerProfileDetails): Promise<void>;
  saveProfileChanges?(accountId: number, changes: SingerProfileChanges): Promise<void>;
  usernamesEnabled?: boolean;
  accountByUsername?(username: string): Promise<BoothAccount | null>;
  username?(accountId: number): Promise<string | null>;
  saveUsername?(tokenHash: string, username: string | null, now: () => number): Promise<'saved' | 'taken' | 'unauthorized'>;
  /** Optional until the account database has been upgraded and checked. */
  songbookEnabled?: boolean;
  getSongbook?(accountId: number): Promise<SongbookReceipt>;
  saveSongbook?(tokenHash: string, expectedRevision: number, data: SingerSongbook, operationId: string, now: () => number): Promise<SongbookSaveResult>;
  publicSongbook?(slug: string): Promise<PublicSingerProfile | null>;
  account(email: string): Promise<BoothAccount | null>;
  session(tokenHash: string, now: number): Promise<BoothAccount | null>;
  saveName(tokenHash: string, name: string, now: number): Promise<BoothAccount | null>;
  issueFromSession(authorizerHash: string, session: AccountSession, now: number): Promise<BoothAccount | null>;
  addSession(account: BoothAccount, session: AccountSession, now: number): Promise<boolean>;
  registerPassword(profile: Omit<BoothAccount, 'id'>, session: AccountSession): Promise<BoothAccount | null>;
  removeSession(tokenHash: string): Promise<void>;
  deleteAccount(tokenHash: string, now: () => number): Promise<boolean>;
  addLink(tokenHash: string, link: AccountLink, now: number): Promise<void>;
  removeLink(tokenHash: string): Promise<void>;
  link(tokenHash: string, now: number): Promise<AccountLink | null>;
  redeem(tokenHash: string, link: AccountLink, newPasswordHash: string | null, session: AccountSession, now: number): Promise<BoothAccount | null>;
  redeemSite?(identity: VerifiedSiteAccount, session: AccountSession, now: number): Promise<BoothAccount | null>;
}
export type AccountMailer = (email: string, type: AccountLink['type'], token: string) => Promise<void>;
type Take = (key: string, limit: number, period?: number) => boolean;
type Reply = { status: number; body: unknown };

const hash = (value: string) => createHash('sha256').update(value).digest('hex');
const mint = () => randomBytes(32).toString('base64url');
const reply = (status: number, body: unknown): Reply => ({ status, body });
const fault = (status: number, error: string) => reply(status, { error });
const profile = ({ email, name }: BoothAccount) => ({ email, name });
const sameKeys = (input: Record<string, unknown>, keys: string) => Object.keys(input).sort().join(',') === keys;
function parseProfileChanges(value: unknown): SingerProfileChanges | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const input = value as Record<string, unknown>;
  const keys = Object.keys(input);
  if (!keys.length || keys.some(key => key !== 'bio' && key !== 'avatar')) return null;
  const details = parseSingerProfileDetails({ ...EMPTY_SINGER_PROFILE, ...input });
  return details && {
    ...(Object.hasOwn(input, 'bio') ? { bio: details.bio } : {}),
    ...(Object.hasOwn(input, 'avatar') ? { avatar: details.avatar } : {}),
  };
}
const passwordUsable = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0 && [...value].length <= 128;
const passwordValid = (value: unknown): value is string => passwordUsable(value) && [...value].length >= 12;
function singerName(value: unknown): string | null {
  const name = typeof value === 'string' ? value.trim() : '';
  return name && [...name].length <= 60 && !/[\x00-\x1f\x7f]/.test(name) ? name : null;
}
const DUMMY = 'v1:' + randomBytes(16).toString('hex') + ':' + randomBytes(64).toString('hex');

// Keep concurrent memory-hard operations within the relay's systemd memory budget.
let activeProofs = 0;
function derive(password: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password, salt, 64, { N: 32768, r: 8, p: 3, maxmem: 48 * 1024 * 1024 },
      (error, key) => error ? reject(error) : resolve(key));
  });
}
async function encodePassword(password: string, version: 'v1' | 'v2' = 'v1'): Promise<string> {
  const salt = randomBytes(16);
  const derived = await derive(password, salt);
  return version + ':' + salt.toString('hex') + ':' + derived.toString('hex');
}
async function matchesPassword(password: string, encoded: string): Promise<boolean> {
  if (!/^v[12]:[0-9a-f]{32}:[0-9a-f]{128}$/.test(encoded)) throw new Error('Invalid password verifier.');
  const [, salt, expected] = encoded.split(':');
  return timingSafeEqual(await derive(password, Buffer.from(salt, 'hex')), Buffer.from(expected, 'hex'));
}
async function prove<T>(operation: () => Promise<T>): Promise<T | null> {
  if (activeProofs >= 3) return null;
  activeProofs++;
  try { return await operation(); }
  finally { activeProofs--; }
}
function issueSession(now: number) {
  const token = mint();
  return { token, record: { tokenHash: hash(token), expires: now + SESSION_LIFETIME } };
}

export class MobileAccounts {
  private readonly devices: MobileDeviceSessions;

  constructor(private readonly store: AccountStore, private readonly mail: AccountMailer, private readonly now = Date.now,
    private readonly site?: SiteAccountAuthority, private readonly publicProfiles?: PublicProfileSafety) { this.devices = new MobileDeviceSessions(store); }

  get songbookAvailable(): boolean {
    return this.store.songbookEnabled === true && !!this.store.getSongbook && !!this.store.saveSongbook;
  }

  get publicProfilesAvailable(): boolean { return this.songbookAvailable && !!this.publicProfiles; }

  get usernamesAvailable(): boolean {
    return this.store.usernamesEnabled === true && !!this.store.accountByUsername && !!this.store.username && !!this.store.saveUsername;
  }

  /** A signed-in singer's current approved public reference, never their email. */
  async publicAccountProfile(token: string): Promise<string | undefined> {
    if (!PROOF.test(token) || !this.publicProfilesAvailable || !this.publicProfiles?.reference) return undefined;
    const account = await this.store.session(hash(token), this.now());
    return account ? await this.publicProfiles.reference(account.id) : undefined;
  }

  async publicProfileReference(ownerId: number, viewerId?: number): Promise<string | undefined> {
    if (!this.publicProfilesAvailable || !this.publicProfiles?.reference) return undefined;
    return this.publicProfiles.reference(ownerId, viewerId);
  }

  async coHostAccountKey(token: string): Promise<string | undefined> {
    return (await this.roomAccount(token))?.accountKey;
  }

  async roomAccount(token: string): Promise<{ accountId: number; accountKey: string; email?: string; verifiedEmail?: string } | undefined> {
    if (!PROOF.test(token)) return undefined;
    const account = await this.store.session(hash(token), this.now());
    if (!account) return undefined;
    const email = canonicalEmail(account.email) ?? undefined;
    // Site-only accounts originate in the trusted website's verified member gateway.
    // Booth v1 verifiers come from email-link redemption; v2 signups are self-declared.
    const verified = account.passwordHash === SITE_ONLY_PASSWORD || /^v1:[0-9a-f]{32}:[0-9a-f]{128}$/.test(account.passwordHash);
    return { accountId: account.id, accountKey: hash('tpv-cohost-account-v1:' + account.id), email, ...(verified && email ? { verifiedEmail: email } : {}) };
  }

  async handle(action: string, method: string, body: unknown, bearer: string | undefined, ip: string, take: Take): Promise<Reply> {
    if (action.startsWith('public/') || action.startsWith('public-name/')) {
      const byUsername = action.startsWith('public-name/');
      const key = action.slice(byUsername ? 'public-name/'.length : 'public/'.length);
      if (method !== 'GET') return fault(405, 'METHOD_NOT_ALLOWED');
      if (byUsername ? canonicalAccountUsername(key) !== key : !isSongbookPublicId(key)) return fault(404, 'PROFILE_NOT_FOUND');
      if (!take('booth-public-profile:' + ip, 120) || !take('booth-public-profile-global', 1200)) return fault(429, 'RATE_LIMITED');
      if (!this.publicProfilesAvailable || !this.publicProfiles) return fault(503, 'PUBLIC_PROFILES_UNAVAILABLE');
      if (byUsername && (!this.usernamesAvailable || !this.publicProfiles.readPublicByUsername)) return fault(503, 'USERNAME_UNAVAILABLE');
      const viewer = bearer ? PROOF.test(bearer) && await this.store.session(hash(bearer), this.now()) : undefined;
      if (bearer && !viewer) return fault(401, 'UNAUTHORIZED');
      const found = byUsername ? await this.publicProfiles.readPublicByUsername!(key, viewer ? viewer.id : undefined) :
        await this.publicProfiles.readPublic(key, viewer ? viewer.id : undefined);
      return found ? reply(200, found) : fault(404, 'PROFILE_NOT_FOUND');
    }
    if (action === 'username') {
      if (method !== 'GET' && method !== 'POST') return fault(405, 'METHOD_NOT_ALLOWED');
      if (!this.usernamesAvailable || !this.store.username || !this.store.saveUsername) return fault(503, 'USERNAME_UNAVAILABLE');
      if (!take('booth-username-ip:' + ip, method === 'POST' ? 20 : 120)) return fault(429, 'RATE_LIMITED');
      const tokenHash = bearer && PROOF.test(bearer) ? hash(bearer) : null;
      const owner = tokenHash && await this.store.session(tokenHash, this.now());
      if (!owner || !tokenHash) return fault(401, 'UNAUTHORIZED');
      if (method === 'GET') {
        const custom = await this.store.username(owner.id);
        return reply(200, { username: custom ?? owner.email, custom: !!custom });
      }
      if (!take('booth-username-owner:' + owner.id, 12, 60 * MINUTE)) return fault(429, 'RATE_LIMITED');
      const input = body as Record<string, unknown> | null;
      if (!input || typeof input !== 'object' || Array.isArray(input) || !sameKeys(input, 'username')) return fault(400, 'INVALID_USERNAME');
      const defaultEmail = canonicalEmail(input.username) === owner.email;
      const custom = defaultEmail ? null : canonicalAccountUsername(input.username);
      if (!defaultEmail && !custom) return fault(400, 'INVALID_USERNAME');
      const result = await this.store.saveUsername(tokenHash, custom, this.now);
      if (result === 'unauthorized') return fault(401, 'UNAUTHORIZED');
      if (result === 'taken') return fault(409, 'USERNAME_TAKEN');
      return reply(200, { username: custom ?? owner.email, custom: !!custom });
    }
    if (action === 'public-safety') {
      if (method !== 'GET' && method !== 'POST') return fault(405, 'METHOD_NOT_ALLOWED');
      if (!this.publicProfilesAvailable || !this.publicProfiles) return fault(503, 'PUBLIC_PROFILES_UNAVAILABLE');
      if (!take('booth-public-safety-ip:' + ip, 120)) return fault(429, 'RATE_LIMITED');
      const tokenHash = bearer && PROOF.test(bearer) ? hash(bearer) : null;
      const owner = tokenHash && await this.store.session(tokenHash, this.now());
      if (!owner || !tokenHash) return fault(401, 'UNAUTHORIZED');
      if (!take('booth-public-safety-owner:' + method + ':' + owner.id, 120)) return fault(429, 'RATE_LIMITED');
      try {
        if (method === 'GET') return reply(200, await this.publicProfiles.status(owner.id));
        const input = parsePublicProfileSafetyAction(body);
        if (!input) return fault(400, 'INVALID_PUBLIC_SAFETY_ACTION');
        if (input.action === 'report' && (!take('booth-public-report-owner:' + owner.id, 5, 60 * MINUTE) ||
            !take('booth-public-report-global', 80, 60 * MINUTE))) return fault(429, 'RATE_LIMITED');
        const result = await this.publicProfiles.mutate(owner.id, tokenHash, input, this.now);
        return reply(200, { ok: true, ...result });
      } catch (error) {
        if (error instanceof PublicProfileSafetyError) return fault(error.status, error.code);
        throw error;
      }
    }
    if (action === 'songbook') {
      if (method !== 'GET' && method !== 'POST') return fault(405, 'METHOD_NOT_ALLOWED');
      if (!take('booth-songbook:' + method + ':' + ip, method === 'POST' ? 60 : 120)) return fault(429, 'RATE_LIMITED');
      const tokenHash = bearer && PROOF.test(bearer) ? hash(bearer) : null;
      const owner = tokenHash && await this.store.session(tokenHash, this.now());
      if (!owner || !tokenHash) return fault(401, 'UNAUTHORIZED');
      if (!this.songbookAvailable || !this.store.getSongbook || !this.store.saveSongbook) return fault(503, 'SONGBOOK_UNAVAILABLE');
      if (!take('booth-songbook-owner:' + method + ':' + owner.id, 120)) return fault(429, 'RATE_LIMITED');
      const ownerKey = hash('tpv-private-songbook-owner-v1:' + owner.id);
      if (method === 'GET') {
        const receipt = await this.store.getSongbook(owner.id);
        return reply(200, { ...receipt, data: withoutSpotifyArtists(receipt.data), ownerKey });
      }
      const mutation = parseSongbookMutation(body);
      if (!mutation) return fault(400, 'INVALID_SONGBOOK');
      const result = await this.store.saveSongbook(tokenHash, mutation.expectedRevision, mutation.data, mutation.operationId, this.now);
      if (result.kind === 'unauthorized') return fault(401, 'UNAUTHORIZED');
      const songbook = { ...result.songbook, data: withoutSpotifyArtists(result.songbook.data), ownerKey };
      return result.kind === 'saved' ? reply(200, songbook) :
        reply(409, { error: 'SONGBOOK_CONFLICT', songbook });
    }
    if (action === 'profile') {
      if (method !== 'GET' && method !== 'POST') return fault(405, 'METHOD_NOT_ALLOWED');
      if (!take('booth-profile:' + method + ':' + ip, method === 'POST' ? 12 : 80)) return fault(429, 'RATE_LIMITED');
      const account = bearer && await this.store.session(hash(bearer), this.now());
      if (!account) return fault(401, 'UNAUTHORIZED');
      if (!this.store.profileDetails || !this.store.saveProfileDetails) return fault(503, 'PROFILE_UNAVAILABLE');
      if (method === 'GET') return reply(200, { profile: await this.store.profileDetails(account.id) ?? EMPTY_SINGER_PROFILE });
      if (body && typeof body === 'object' && Object.hasOwn(body, 'changes')) {
        const input = body as Record<string, unknown>;
        const changes = sameKeys(input, 'changes') && parseProfileChanges(input.changes);
        if (!changes) return fault(400, 'INVALID_PROFILE');
        if (!this.store.saveProfileChanges) return fault(501, 'PROFILE_PATCH_UNAVAILABLE');
        await this.store.saveProfileChanges(account.id, changes);
        return reply(200, { profile: await this.store.profileDetails(account.id) ?? EMPTY_SINGER_PROFILE });
      }
      const details = parseSingerProfileDetails(body);
      if (!details) return fault(400, 'INVALID_PROFILE');
      await this.store.saveProfileDetails(account.id, details);
      return reply(200, { profile: details });
    }
    if (action === 'session' && method === 'GET') {
      if (!take('booth-session:' + ip, 120)) return fault(429, 'RATE_LIMITED');
      const account = bearer && await this.store.session(hash(bearer), this.now());
      return account ? reply(200, { account: profile(account) }) : fault(401, 'UNAUTHORIZED');
    }
    if (method !== 'POST') return fault(405, 'METHOD_NOT_ALLOWED');
    if (action === 'site/lookup' && !this.site?.authenticateLookup(bearer)) return fault(401, 'UNAUTHORIZED');
    if (!body || typeof body !== 'object' || Array.isArray(body)) return fault(400, 'INVALID_REQUEST');
    const input = body as Record<string, unknown>;
    const now = this.now();
    if (!take('booth-account-ip:' + ip, 36) || !take('booth-account-global', 360)) return fault(429, 'RATE_LIMITED');
    if (action.startsWith('device/')) {
      const parent = bearer && PROOF.test(bearer) ? hash(bearer) : undefined;
      return this.devices.handle(action, input, parent, () => issueSession(now), now);
    }
    if (action === 'logout') {
      if (!bearer || !sameKeys(input, '')) return fault(401, 'UNAUTHORIZED');
      await this.store.removeSession(hash(bearer));
      return reply(200, { ok: true });
    }
    if (action === 'delete') {
      if (!bearer || !PROOF.test(bearer)) return fault(401, 'UNAUTHORIZED');
      if (!sameKeys(input, 'confirmation') || input.confirmation !== 'DELETE') return fault(400, 'INVALID_CONFIRMATION');
      return await this.store.deleteAccount(hash(bearer), () => this.now())
        ? reply(200, { ok: true }) : fault(401, 'UNAUTHORIZED');
    }
    if (action === 'name') {
      if (!bearer || !PROOF.test(bearer)) return fault(401, 'UNAUTHORIZED');
      const name = sameKeys(input, 'name') && singerName(input.name);
      if (!name) return fault(400, 'INVALID_NAME');
      const account = await this.store.saveName(hash(bearer), name, now);
      return account ? reply(200, { account: profile(account) }) : fault(401, 'UNAUTHORIZED');
    }
    if (action === 'site/redeem') {
      if (!this.site || !this.store.redeemSite) return fault(503, 'ACCOUNT_UNAVAILABLE');
      if (!sameKeys(input, 'code,verifier') && !sameKeys(input, 'code,expectedEmail,verifier')) return fault(400, 'INVALID_LINK');
      const identity = this.site.verify(input.code, input.verifier, now);
      if (!identity || canonicalEmail(identity.email) !== identity.email) return fault(400, 'INVALID_LINK');
      if ('expectedEmail' in input && canonicalEmail(input.expectedEmail) !== identity.email) return fault(409, 'ACCOUNT_MISMATCH');
      const session = issueSession(now);
      const account = await this.store.redeemSite(identity, session.record, now);
      return account ? reply(200, { token: session.token, account: profile(account) }) : fault(400, 'INVALID_LINK');
    }
    if (action === 'link/redeem') {
      if (!(sameKeys(input, 'token') || sameKeys(input, 'password,token')) || typeof input.token !== 'string' || !PROOF.test(input.token))
        return fault(400, 'INVALID_LINK');
      const digest = hash(input.token);
      const link = await this.store.link(digest, now);
      if (!link) return fault(400, 'INVALID_LINK');
      if (!take('booth-redeem:' + digest, 8, LINK_LIFETIME)) return fault(429, 'RATE_LIMITED');
      let passwordHash: string | null = null;
      if (link.type !== 'signin' && !passwordValid(input.password)) return fault(400, link.type === 'register' ? 'VERIFY_PASSWORD_REQUIRED' : 'PASSWORD_REQUIRED');
      if (link.type === 'register' && passwordValid(input.password)) {
        const verified = await prove(() => matchesPassword(input.password as string, link.passwordHash ?? DUMMY));
        if (verified === null) return fault(429, 'RATE_LIMITED');
        if (!verified) return fault(401, 'INVALID_CREDENTIALS');
      } else if (link.type === 'reset' && passwordValid(input.password)) {
        passwordHash = await prove(() => encodePassword(input.password as string));
        if (!passwordHash) return fault(429, 'RATE_LIMITED');
      }
      const session = issueSession(this.now());
      const account = await this.store.redeem(digest, link, passwordHash, session.record, this.now());
      return account ? reply(200, { token: session.token, account: profile(account) }) : fault(400, 'INVALID_LINK');
    }
    let email = canonicalEmail(input.email);
    // Keep registration and site lookups email-only. Sign-ins and existing
    // recovery requests can resolve a custom handle within the account store.
    if (!email && ((action === 'login' || action === 'password/login') && sameKeys(input, 'email,password') && passwordUsable(input.password) ||
        action === 'link' && sameKeys(input, 'email,purpose') && (input.purpose === 'signin' || input.purpose === 'reset'))) {
      const username = canonicalAccountUsername(input.email);
      if (!username) return action === 'link' ? fault(400, 'INVALID_EMAIL') : fault(401, 'INVALID_CREDENTIALS');
      if (!take('booth-username-lookup-ip:' + ip, 30)) return fault(429, 'RATE_LIMITED');
      const account = this.usernamesAvailable ? await this.store.accountByUsername?.(username) : null;
      if (!account) {
        if (action === 'link') return this.canSend(ip, hash(username), take) ? reply(202, { ok: true }) : fault(429, 'RATE_LIMITED');
        if (!take('booth-login-ip:' + ip, 12) || !take('booth-login-email:' + hash(username), 10, 15 * MINUTE)) return fault(429, 'RATE_LIMITED');
        const verified = await prove(() => matchesPassword(input.password as string, DUMMY));
        return verified === null ? fault(429, 'RATE_LIMITED') : fault(401, 'INVALID_CREDENTIALS');
      }
      email = canonicalEmail(account.email);
    }
    if (!email) return fault(400, 'INVALID_EMAIL');
    const identity = hash(email);
    if (action === 'site/lookup' && sameKeys(input, 'email')) {
      if (!take('booth-site-lookup:' + ip, 30)) return fault(429, 'RATE_LIMITED');
      const account = await this.store.account(email);
      return reply(200, { registered: Boolean(account && account.passwordHash !== SITE_ONLY_PASSWORD &&
        !isUnverifiedBoothPassword(account.passwordHash)) });
    }
    if (action === 'password/lookup' && sameKeys(input, 'email')) {
      if (!take('booth-lookup:' + ip, 12) || !take('booth-lookup-hour:' + ip, 60, 60 * MINUTE))
        return fault(429, 'RATE_LIMITED');
      const account = await this.store.account(email);
      if (account) return reply(200, { registered: true });
      try { return reply(200, { registered: await this.site?.lookup(email) ?? false }); }
      catch { return fault(503, 'ACCOUNT_UNAVAILABLE'); }
    }
    if (action === 'password/register' && sameKeys(input, 'email,name,password')) {
      return this.registerPassword(input, email, identity, ip, take);
    }
    if (action === 'lookup' && (sameKeys(input, 'email') || sameKeys(input, 'email,siteSignIn') && input.siteSignIn === true)) {
      if (!take('booth-lookup:' + ip, 12) || !take('booth-lookup-hour:' + ip, 60, 60 * MINUTE))
        return fault(429, 'RATE_LIMITED');
      const account = await this.store.account(email);
      const legacyAccount = account && account.passwordHash !== SITE_ONLY_PASSWORD ? account : null;
      if (input.siteSignIn === true && this.site) {
        try {
          const registered = await this.site.lookup(email);
          if (registered || !account) return reply(200, { registered, method: 'website' });
          if (!legacyAccount) return fault(503, 'ACCOUNT_UNAVAILABLE');
        } catch {
          if (!legacyAccount) return fault(503, 'ACCOUNT_UNAVAILABLE');
        }
      }
      // Legacy accounts may have no verifier yet. They use the reset flow
      // to prove email ownership before setting their first password.
      return reply(200, { registered: Boolean(account), ...(account && !account.passwordHash ? { passwordSet: false } : {}) });
    }
    if ((action === 'login' || action === 'password/login') && sameKeys(input, 'email,password') && passwordUsable(input.password)) {
      if (!take('booth-login-ip:' + ip, 12) || !take('booth-login-email:' + identity, 10, 15 * MINUTE))
        return fault(429, 'RATE_LIMITED');
      const account = await this.store.account(email);
      const verifier = account?.passwordHash !== SITE_ONLY_PASSWORD ? account?.passwordHash : undefined;
      const password = input.password;
      if (action === 'password/login' && this.site && !verifier) {
        return this.signInWithWebsitePassword(email, password);
      }
      const verified = await prove(() => matchesPassword(password, verifier || DUMMY));
      if (verified === null) return fault(429, 'RATE_LIMITED');
      if (!verified || !account || !verifier) {
        // An independent legacy Booth password stays usable even if the website is down.
        if (action === 'password/login' && this.site && verifier && !isUnverifiedBoothPassword(verifier)) {
          try {
            if (await this.site.lookup(email)) return await this.signInWithWebsitePassword(email, password);
          } catch { return fault(503, 'ACCOUNT_UNAVAILABLE'); }
        }
        return fault(401, 'INVALID_CREDENTIALS');
      }
      const session = issueSession(this.now());
      if (!await this.store.addSession(account, session.record, this.now())) return fault(401, 'INVALID_CREDENTIALS');
      return reply(200, { token: session.token, account: profile(account) });
    }
    if (action === 'register' && sameKeys(input, 'email,name,password')) {
      const name = singerName(input.name);
      if (!name) return fault(400, 'INVALID_NAME');
      if (!passwordValid(input.password)) return fault(400, 'INVALID_PASSWORD');
      if (!this.canSend(ip, identity, take)) return fault(429, 'RATE_LIMITED');
      if (await this.store.account(email)) return fault(409, 'EMAIL_REGISTERED');
      const passwordHash = await prove(() => encodePassword(input.password as string));
      if (!passwordHash) return fault(429, 'RATE_LIMITED');
      await this.send({ email, name, passwordHash, type: 'register', accountId: null, expires: now + LINK_LIFETIME }, now);
      return reply(202, { pending: true });
    }
    if (action === 'link' && sameKeys(input, 'email,purpose') && (input.purpose === 'signin' || input.purpose === 'reset')) {
      if (!this.canSend(ip, identity, take)) return fault(429, 'RATE_LIMITED');
      const account = await this.store.account(email);
      if (account && account.passwordHash !== SITE_ONLY_PASSWORD && !isUnverifiedBoothPassword(account.passwordHash))
        await this.send({ email, type: input.purpose, accountId: account.id, name: null, passwordHash: null, expires: now + LINK_LIFETIME }, now);
      return reply(202, { ok: true });
    }
    return fault(400, 'INVALID_REQUEST');
  }

  private async registerPassword(input: Record<string, unknown>, email: string, identity: string, ip: string, take: Take) {
    const name = singerName(input.name);
    if (!name) return fault(400, 'INVALID_NAME');
    const password = input.password;
    if (!passwordValid(password)) return fault(400, 'INVALID_PASSWORD');
    if (!take('booth-register-ip:' + ip, 8, 60 * MINUTE) ||
        !take('booth-register-email:' + identity, 4, 60 * MINUTE)) return fault(429, 'RATE_LIMITED');
    if (await this.store.account(email)) return fault(409, 'EMAIL_REGISTERED');
    try {
      if (await this.site?.lookup(email)) return fault(409, 'EMAIL_REGISTERED');
    } catch { return fault(503, 'ACCOUNT_UNAVAILABLE'); }
    const passwordHash = await prove(() => encodePassword(password, 'v2'));
    if (!passwordHash) return fault(429, 'RATE_LIMITED');
    const session = issueSession(this.now());
    const account = await this.store.registerPassword({ email, name, passwordHash }, session.record);
    return account ? reply(200, { token: session.token, account: profile(account) }) : fault(409, 'EMAIL_REGISTERED');
  }

  private async signInWithWebsitePassword(email: string, password: string) {
    if (!this.site?.authenticatePassword || !this.store.redeemSite) return fault(503, 'ACCOUNT_UNAVAILABLE');
    let identity: Awaited<ReturnType<NonNullable<SiteAccountAuthority['authenticatePassword']>>>;
    try { identity = await this.site.authenticatePassword(email, password, this.now()); }
    catch { return fault(503, 'ACCOUNT_UNAVAILABLE'); }
    if (identity === 'rate-limited') return fault(429, 'RATE_LIMITED');
    if (!identity || identity.email !== email) return fault(401, 'INVALID_CREDENTIALS');
    const now = this.now();
    const session = issueSession(now);
    const account = await this.store.redeemSite(identity, session.record, now);
    return account ? reply(200, { token: session.token, account: profile(account) }) : fault(401, 'INVALID_CREDENTIALS');
  }

  private canSend(ip: string, identity: string, take: Take): boolean {
    return take('booth-mail-ip:' + ip, 8, 60 * MINUTE) && take('booth-mail-email:' + identity, 4, 60 * MINUTE) &&
      take('booth-mail-global', 90, 60 * MINUTE);
  }

  private async send(link: AccountLink, now: number) {
    const token = mint();
    const digest = hash(token);
    await this.store.addLink(digest, link, now);
    try { await this.mail(link.email, link.type, token); }
    catch (error) {
      await this.store.removeLink(digest);
      throw error;
    }
  }
}
