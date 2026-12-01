import { INTERNET_QUEUE_ORIGIN } from '../remote/internet-session-control';
import { PresenceWriterExpired, type LocalPresenceTransport } from './local-show-presence';

export type LocalPresenceIdentity = { deviceProof: string } | { ownerToken: string };
const SECRET = /^[A-Za-z0-9_-]{43}$/;
const MAX_RESPONSE = 512;
const MAX_CLOCK_SKEW = 5 * 60_000;

const unavailable = () => new Error('The show activity service is unavailable.');
function exact(value: unknown, keys: string[]): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === keys.length &&
    keys.every(key => Object.hasOwn(value, key));
}

async function readReceipt(response: Response, signal: AbortSignal): Promise<unknown> {
  if (!response.body || !/^application\/json(?:\s*;|$)/i.test(response.headers.get('content-type') ?? '') ||
      Number(response.headers.get('content-length') ?? 0) > MAX_RESPONSE) {
    void response.body?.cancel().catch(() => {});
    throw unavailable();
  }
  const reader = response.body.getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  const cancel = () => { void reader.cancel().catch(() => {}); };
  signal.addEventListener('abort', cancel, { once: true });
  try {
    signal.throwIfAborted();
    for (;;) {
      const item = await reader.read();
      if (item.done) break;
      size += item.value.byteLength;
      if (size > MAX_RESPONSE) throw unavailable();
      parts.push(item.value);
    }
    signal.throwIfAborted();
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(parts, size))) as unknown;
  } finally {
    signal.removeEventListener('abort', cancel);
    cancel();
    reader.releaseLock();
  }
}

export function createLocalPresenceTransport(identity: () => Promise<LocalPresenceIdentity>, fetcher: typeof fetch = fetch,
  now = Date.now): LocalPresenceTransport {
  async function post(action: 'enroll' | 'heartbeat' | 'close', signal: AbortSignal, body: object, bearer?: string): Promise<unknown> {
    try {
      signal.throwIfAborted();
      if (bearer !== undefined && !SECRET.test(bearer)) throw unavailable();
      const response = await fetcher(INTERNET_QUEUE_ORIGIN + '/v1/presence/' + action, {
        method: 'POST', headers: { Accept: 'application/json', 'Content-Type': 'application/json',
          ...(bearer !== undefined ? { Authorization: 'Bearer ' + bearer } : {}) },
        body: JSON.stringify(body), signal, credentials: 'omit', cache: 'no-store', redirect: 'error', referrerPolicy: 'no-referrer',
      });
      if (!response.ok) {
        void response.body?.cancel().catch(() => {});
        if (action === 'heartbeat' && [401, 403, 410].includes(response.status)) throw new PresenceWriterExpired();
        throw unavailable();
      }
      return await readReceipt(response, signal);
    } catch (error) {
      if (error instanceof PresenceWriterExpired) throw error;
      throw unavailable();
    }
  }

  function expiry(value: unknown): number {
    const time = now();
    if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= time || value > time + MAX_CLOCK_SKEW) throw unavailable();
    return value;
  }

  return {
    async enroll(signal) {
      signal.throwIfAborted();
      let credentials: unknown;
      try { credentials = await identity(); } catch { throw unavailable(); }
      let access: unknown;
      if (exact(credentials, ['ownerToken']) && typeof credentials.ownerToken === 'string' && SECRET.test(credentials.ownerToken))
        access = await post('enroll', signal, {}, credentials.ownerToken);
      else if (exact(credentials, ['deviceProof']) && typeof credentials.deviceProof === 'string' && SECRET.test(credentials.deviceProof))
        access = await post('enroll', signal, { deviceProof: credentials.deviceProof });
      else throw unavailable();
      if (!exact(access, ['token', 'expiresAt']) || typeof access.token !== 'string' || !SECRET.test(access.token)) throw unavailable();
      return { token: access.token, expiresAt: expiry(access.expiresAt) };
    },
    async heartbeat(writer, signal) {
      if (typeof writer?.token !== 'string' || !SECRET.test(writer.token)) throw unavailable();
      const result = await post('heartbeat', signal, {}, writer.token);
      if (!exact(result, ['ok', 'expiresAt']) || result.ok !== true) throw unavailable();
      return expiry(result.expiresAt);
    },
    async close(writer, signal) {
      if (typeof writer?.token !== 'string' || !SECRET.test(writer.token)) throw unavailable();
      const result = await post('close', signal, {}, writer.token);
      if (!exact(result, ['ok']) || result.ok !== true) throw unavailable();
    },
  };
}
