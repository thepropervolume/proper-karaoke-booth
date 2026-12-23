import { createHash, createPublicKey, randomBytes, verify, type KeyObject } from 'node:crypto';
import { boothDeviceMessage } from '../domain/booth-device-proof';
import type { AccountSession, AccountStore } from './mobile-accounts';

const tokenFormat = /^[A-Za-z0-9_-]{43}$/;
const publicKeyFormat = /^[A-Za-z0-9_-]{122}$/;
const proofFormat = /^[A-Za-z0-9_-]{86}$/;
const challengeLifetime = 2 * 60_000;
const maxChallenges = 1024;
// The existing store uses a required unsigned millisecond expiration column.
// Grant digests occupy a separate namespace and cannot be used as API bearers.
const deviceExpiration = Number.MAX_SAFE_INTEGER;

function deviceKey(input: Record<string, unknown>): { digest: string; publicKey: KeyObject } | null {
  const { id, key } = input;
  if (typeof id !== 'string' || !tokenFormat.test(id) || typeof key !== 'string' || !publicKeyFormat.test(key)) return null;
  try {
    const publicKey = createPublicKey({ key: Buffer.from(key, 'base64url'), format: 'der', type: 'spki' });
    if (publicKey.asymmetricKeyType !== 'ec' || publicKey.asymmetricKeyDetails?.namedCurve !== 'prime256v1') return null;
    if (publicKey.export({ format: 'der', type: 'spki' }).toString('base64url') !== key) return null;
    const digest = createHash('sha256').update('tpv-booth-device-v1:' + id + ':' + key).digest('hex');
    return { digest, publicKey };
  } catch { return null; }
}

export class MobileDeviceSessions {
  private readonly challenges = new Map<string, { device: string; expires: number }>();

  constructor(private readonly store: AccountStore) {}

  async handle(action: string, input: Record<string, unknown>, parent: string | undefined, session: () =>
    { token: string; record: AccountSession }, now: number): Promise<{ status: number; body: unknown }> {
    const fault = (status: number, error: string) => ({ status, body: { error } });
    const device = deviceKey(input);
    const keys = Object.keys(input).sort().join(',');
    if (!device) return fault(400, 'INVALID_DEVICE_PROOF');

    if (action === 'device/remember' && keys === 'id,key') {
      if (!parent) return fault(401, 'UNAUTHORIZED');
      const enrolled = await this.store.issueFromSession(parent, { tokenHash: device.digest, expires: deviceExpiration }, now);
      return enrolled ? { status: 200, body: { ok: true } } : fault(401, 'UNAUTHORIZED');
    }
    if (action === 'device/challenge' && keys === 'id,key') {
      if (!await this.store.session(device.digest, now)) return fault(401, 'UNAUTHORIZED');
      for (const [nonce, challenge] of this.challenges) {
        if (challenge.expires <= now) this.challenges.delete(nonce);
      }
      if (this.challenges.size >= maxChallenges) return fault(429, 'RATE_LIMITED');
      const challenge = randomBytes(32).toString('base64url');
      this.challenges.set(challenge, { device: device.digest, expires: now + challengeLifetime });
      return { status: 200, body: { challenge } };
    }
    if (keys !== 'challenge,id,key,signature' || (action !== 'device/restore' && action !== 'device/forget')) {
      return fault(400, 'INVALID_DEVICE_PROOF');
    }
    const { challenge, signature } = input;
    if (typeof challenge !== 'string' || !tokenFormat.test(challenge) ||
      typeof signature !== 'string' || !proofFormat.test(signature)) return fault(400, 'INVALID_DEVICE_PROOF');
    const saved = this.challenges.get(challenge);
    if (!saved || saved.device !== device.digest || saved.expires <= now) return fault(409, 'DEVICE_CHALLENGE_UNAVAILABLE');
    const purpose = action === 'device/restore' ? 'restore' : 'forget';
    if (!verify('sha256', Buffer.from(boothDeviceMessage(purpose, challenge)),
      { key: device.publicKey, dsaEncoding: 'ieee-p1363' }, Buffer.from(signature, 'base64url'))) {
      return fault(401, 'UNAUTHORIZED');
    }
    this.challenges.delete(challenge);
    if (purpose === 'forget') {
      await this.store.removeSession(device.digest);
      return { status: 200, body: { ok: true } };
    }
    const { token, record } = session();
    const account = await this.store.issueFromSession(device.digest, record, now);
    return account ? { status: 200, body: { token, account: { email: account.email, name: account.name } } }
      : fault(401, 'UNAUTHORIZED');
  }
}
