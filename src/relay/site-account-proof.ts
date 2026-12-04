import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

export const SITE_ACCOUNT_ISSUER = 'https://thepropervolume.com';
const AUDIENCE = 'https://queue.thepropervolume.com';
const MAX_AGE = 180;
const hash = (value: string) => createHash('sha256').update(value).digest();

export type VerifiedSiteAccount = { subject: string; email: string; name: string; nonceHash: string; expiresAt: number };
export type SiteAccountAuthority = {
  lookup(email: string): Promise<boolean>;
  authenticatePassword?(email: string, password: string, now: number): Promise<VerifiedSiteAccount | 'rate-limited' | null>;
  authenticateLookup(bearer: string | undefined): boolean;
  verify(code: unknown, verifier: unknown, now: number): VerifiedSiteAccount | null;
};

export function siteSecret(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{43}$/.test(value) &&
    Buffer.from(value, 'base64url').toString('base64url') === value;
}

export function createSiteAccountAuthority(
  lookupToken: string,
  assertionKey: string,
  lookup: SiteAccountAuthority['lookup'],
  passwordLogin?: (email: string, password: string) => Promise<unknown>,
): SiteAccountAuthority {
  if (!siteSecret(lookupToken) || !siteSecret(assertionKey) || lookupToken === assertionKey)
    throw new Error('Invalid private website account configuration.');
  const key = Buffer.from(assertionKey, 'base64url');
  const lookupHash = hash(lookupToken);
  return {
    lookup,
    authenticatePassword: passwordLogin && (async (email, password, now) => {
      const identity = await passwordLogin(email, password);
      if (identity === null || identity === 'rate-limited') return identity;
      if (!identity || typeof identity !== 'object' || Array.isArray(identity) ||
          Object.keys(identity).sort().join(',') !== 'email,name,subject') throw new Error('Invalid website account response.');
      const { subject, email: verifiedEmail, name } = identity as Record<string, unknown>;
      if (verifiedEmail !== email || typeof subject !== 'string' || !/^[1-9][0-9]{0,19}$/.test(subject) ||
          typeof name !== 'string' || name !== name.trim() || !name || [...name].length > 60 || /[\x00-\x1f\x7f]/.test(name)) {
        throw new Error('Invalid website account response.');
      }
      // Only the private password gateway can vouch for this identity.
      return { subject, email, name, nonceHash: randomBytes(32).toString('hex'), expiresAt: now + 30_000 };
    }),
    authenticateLookup: bearer => siteSecret(bearer) && timingSafeEqual(hash(bearer), lookupHash),
    verify: (code, verifier, now) => verifySiteAccountCode(code, verifier, key, now),
  };
}

export function verifySiteAccountCode(code: unknown, verifier: unknown, key: Buffer, now: number): VerifiedSiteAccount | null {
  if (typeof code !== 'string' || code.length > 2048 || !siteSecret(verifier)) return null;
  const segments = /^([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]{43})$/.exec(code);
  if (!segments || !siteSecret(segments[2])) return null;
  const [, encoded, signature] = segments;
  const expected = createHmac('sha256', key).update(encoded, 'ascii').digest();
  if (!timingSafeEqual(expected, Buffer.from(signature, 'base64url'))) return null;
  let value: unknown;
  try {
    const data = Buffer.from(encoded, 'base64url');
    if (data.toString('base64url') !== encoded) return null;
    value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(data));
  } catch { return null; }
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      Object.keys(value).sort().join(',') !== 'aud,challenge,email,exp,iat,iss,name,nonce,state,sub') return null;
  const { aud, challenge, email, exp, iat, iss, name, nonce, state, sub } = value as Record<string, unknown>;
  const seconds = Math.floor(now / 1000);
  if (aud !== AUDIENCE || iss !== SITE_ACCOUNT_ISSUER || !siteSecret(nonce) || !siteSecret(state) ||
      challenge !== hash(verifier).toString('base64url') || typeof sub !== 'string' || !/^[1-9][0-9]{0,19}$/.test(sub) ||
      typeof email !== 'string' || typeof name !== 'string' || name !== name.trim() || !name ||
      [...name].length > 60 || /[\x00-\x1f\x7f]/.test(name) ||
      typeof iat !== 'number' || typeof exp !== 'number' || !Number.isSafeInteger(iat) || !Number.isSafeInteger(exp) ||
      iat > seconds + 15 || exp <= seconds || exp <= iat || exp - iat > MAX_AGE) return null;
  return { subject: sub, email, name, expiresAt: exp * 1000, nonceHash: hash(nonce).toString('hex') };
}
