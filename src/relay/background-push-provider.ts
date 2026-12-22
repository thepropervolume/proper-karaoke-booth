import { createSign, timingSafeEqual } from 'node:crypto';
import { connect } from 'node:http2';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { BACKGROUND_ALERT_TTL_SECONDS, isInboxPushKind, parsePushDelivery, pushAlertMessage, type PushDelivery } from '../domain/background-alerts';
import type { PushProvider } from './background-alerts';

export const PUSH_GATEWAY_PORT = 8776;
const TOPIC = 'com.thepropervolume.karaoke';
const CREDENTIAL = /^[A-Za-z0-9_-]{43}$/;
const b64 = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
const error = () => new Error('Background notification provider unavailable.');

function jwt(header: object, claims: object, key: string, algorithm: 'RS256' | 'ES256'): string {
  const text = b64(header) + '.' + b64(claims);
  const signer = createSign('SHA256').update(text);
  return text + '.' + signer.sign(algorithm === 'ES256' ? { key, dsaEncoding: 'ieee-p1363' } : key).toString('base64url');
}

export type FcmConfig = { projectId: string; clientEmail: string; privateKey: string };
export function parseFcmConfig(value: unknown): FcmConfig {
  const row = value as Record<string, unknown> | null;
  if (!row || row.type !== 'service_account' || typeof row.project_id !== 'string' || !/^[a-z0-9-]{6,63}$/.test(row.project_id) ||
      typeof row.client_email !== 'string' || !/^[A-Za-z0-9._-]+@[A-Za-z0-9.-]+\.iam\.gserviceaccount\.com$/.test(row.client_email) ||
      typeof row.private_key !== 'string' || row.private_key.length > 8192 || !row.private_key.startsWith('-----BEGIN PRIVATE KEY-----')) throw error();
  return { projectId: row.project_id, clientEmail: row.client_email, privateKey: row.private_key };
}

async function boundedJson(response: Response, max = 16 * 1024): Promise<unknown> {
  if (!response.body || Number(response.headers.get('content-length') ?? '0') > max) {
    await response.body?.cancel(); throw error();
  }
  const reader = response.body.getReader(), chunks: Uint8Array[] = [];
  let bytes = 0;
  try {
    for (;;) {
      const part = await reader.read(); if (part.done) break;
      bytes += part.value.length; if (bytes > max) throw error();
      chunks.push(part.value);
    }
    return JSON.parse(Buffer.concat(chunks, bytes).toString('utf8'));
  } finally { await reader.cancel().catch(() => {}); }
}

/** FCM v1 alert payload lets the installed Android app/OS present while suspended. */
export function fcmMessage(delivery: PushDelivery) {
  const tag = isInboxPushKind(delivery.kind) ? delivery.eventKey : delivery.kind;
  return { message: { token: delivery.deviceToken, notification: pushAlertMessage(delivery.kind),
    data: { kind: delivery.kind, ...(delivery.ownerKey ? { eventKey: delivery.eventKey, ownerKey: delivery.ownerKey } : {}) },
    android: { ttl: BACKGROUND_ALERT_TTL_SECONDS + 's', priority: 'HIGH',
      restricted_package_name: TOPIC, collapse_key: tag, notification: { tag, channel_id: 'tpv-room-alerts' } } } };
}

export function fcmPushProvider(config: FcmConfig, fetcher: typeof fetch = fetch, now = Date.now): PushProvider {
  let cached: { token: string; expiry: number } | undefined;
  let refreshing: Promise<string> | undefined;
  async function access(): Promise<string> {
    if (cached && cached.expiry > now() + 60_000) return cached.token;
    if (refreshing) return refreshing;
    refreshing = (async () => {
      const seconds = Math.floor(now() / 1000);
      const assertion = jwt({ alg: 'RS256', typ: 'JWT' }, { iss: config.clientEmail,
        scope: 'https://www.googleapis.com/auth/firebase.messaging', aud: 'https://oauth2.googleapis.com/token',
        iat: seconds, exp: seconds + 3600 }, config.privateKey, 'RS256');
      const response = await fetcher('https://oauth2.googleapis.com/token', { method: 'POST', redirect: 'error',
        signal: AbortSignal.timeout(7_000), headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }) });
      const result = await boundedJson(response) as { access_token?: unknown; expires_in?: unknown } | null;
      if (!response.ok || typeof result?.access_token !== 'string' || !/^[!-~]{1,4096}$/.test(result.access_token) ||
          typeof result.expires_in !== 'number' || !Number.isFinite(result.expires_in) || result.expires_in <= 0) throw error();
      cached = { token: result.access_token, expiry: now() + Math.min(3600, result.expires_in) * 1000 };
      return cached.token;
    })();
    try { return await refreshing; } finally { refreshing = undefined; }
  }
  return async delivery => {
    if (delivery.platform !== 'android') throw error();
    const token = await access();
    const response = await fetcher('https://fcm.googleapis.com/v1/projects/' + config.projectId + '/messages:send', {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(7_000),
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: JSON.stringify(fcmMessage(delivery)),
    });
    const result = await boundedJson(response) as { error?: { details?: unknown } };
    if (response.ok) return 'sent';
    if (response.status === 401) cached = undefined;
    if (response.status === 404 && Array.isArray(result?.error?.details) &&
        result.error.details.some((value: { errorCode?: unknown; '@type'?: unknown } | null) =>
          value?.['@type'] === 'type.googleapis.com/google.firebase.fcm.v1.FcmError' && value.errorCode === 'UNREGISTERED')) return 'gone';
    throw error();
  };
}

export type ApnsConfig = { teamId: string; keyId: string; privateKey: string; sandbox: boolean };
export function apnsPayload(delivery: PushDelivery) {
  return { aps: { alert: pushAlertMessage(delivery.kind), sound: 'default' }, kind: delivery.kind,
    ...(delivery.ownerKey ? { eventKey: delivery.eventKey, ownerKey: delivery.ownerKey } : {}) };
}
export function apnsPushProvider(config: ApnsConfig, connector = connect, now = Date.now): PushProvider {
  if (!/^[A-Z0-9]{10}$/.test(config.teamId) || !/^[A-Z0-9]{10}$/.test(config.keyId) || !config.privateKey.startsWith('-----BEGIN PRIVATE KEY-----')) throw error();
  let cached: { token: string; issued: number } | undefined;
  return async delivery => {
    if (delivery.platform !== 'ios') throw error();
    const seconds = Math.floor(now() / 1000);
    if (!cached || seconds - cached.issued >= 45 * 60) cached = {
      issued: seconds, token: jwt({ alg: 'ES256', kid: config.keyId }, { iss: config.teamId, iat: seconds }, config.privateKey, 'ES256'),
    };
    const authority = config.sandbox ? 'https://api.sandbox.push.apple.com' : 'https://api.push.apple.com';
    return new Promise<'sent' | 'gone'>((resolve, reject) => {
      const client = connector(authority);
      let settled = false;
      const finish = (value?: 'sent' | 'gone') => {
        if (settled) return; settled = true; clearTimeout(timer); client.destroy();
        if (value) resolve(value); else reject(error());
      };
      const timer = setTimeout(() => finish(), 7_000);
      client.once('error', () => finish());
      let status = 0, bytes = 0;
      const stream = client.request({ ':method': 'POST', ':path': '/3/device/' + delivery.deviceToken,
        authorization: 'bearer ' + cached!.token, 'apns-push-type': 'alert', 'apns-topic': TOPIC,
        'apns-expiration': String(seconds + BACKGROUND_ALERT_TTL_SECONDS), 'apns-priority': '10',
        'apns-collapse-id': isInboxPushKind(delivery.kind) ? delivery.eventKey : delivery.kind, 'content-type': 'application/json' });
      stream.once('response', headers => { status = Number(headers[':status']); });
      stream.on('data', chunk => { bytes += chunk.length; if (bytes > 4096) finish(); });
      stream.once('error', () => finish());
      stream.once('end', () => finish(status === 200 ? 'sent' : status === 410 ? 'gone' : undefined));
      stream.end(JSON.stringify(apnsPayload(delivery)));
    });
  };
}

/** Relay-facing adapter uses one fixed authenticated loopback endpoint. */
export function gatewayPushProvider(token: string, fetcher: typeof fetch = fetch): PushProvider {
  if (!CREDENTIAL.test(token)) throw error();
  return async delivery => {
    const response = await fetcher('http://127.0.0.1:' + PUSH_GATEWAY_PORT + '/send', { method: 'POST', redirect: 'error',
      signal: AbortSignal.timeout(16_000), headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: JSON.stringify(delivery) });
    const result = await boundedJson(response, 1024) as { status?: unknown };
    if (!response.ok || result?.status !== 'sent' && result?.status !== 'gone') throw error();
    return result.status;
  };
}
function respond(response: ServerResponse, status: number, value: unknown) {
  if (response.destroyed || response.writableEnded) return;
  const bytes = Buffer.from(JSON.stringify(value));
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store',
    'Content-Length': bytes.length, 'X-Content-Type-Options': 'nosniff' }).end(bytes);
}
function countHeader(request: IncomingMessage, name: string) {
  let count = 0;
  for (let index = 0; index < request.rawHeaders.length; index += 2)
    if (request.rawHeaders[index].toLowerCase() === name) count++;
  return count;
}
export function createPushGateway(token: string, provider: PushProvider) {
  if (!CREDENTIAL.test(token)) throw error();
  let active = 0;
  const server = createServer(async (request, response) => {
    const address = server.address(), host = address && typeof address !== 'string' ? '127.0.0.1:' + address.port : '';
    const authorization = request.headers.authorization;
    if (request.socket.remoteAddress !== '127.0.0.1' || countHeader(request, 'host') !== 1 || request.headers.host !== host ||
        request.headers.origin !== undefined || request.url !== '/send' || request.method !== 'POST') {
      respond(response, 404, { status: 'unavailable' }); request.resume(); return;
    }
    if (!authorization || countHeader(request, 'authorization') !== 1 || !/^Bearer [A-Za-z0-9_-]{43}$/.test(authorization) ||
        !timingSafeEqual(Buffer.from(authorization.slice(7)), Buffer.from(token))) {
      respond(response, 401, { status: 'unavailable' }); request.resume(); return;
    }
    if (!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(request.headers['content-type'] ?? '') ||
        request.headers['content-encoding'] || Number(request.headers['content-length'] ?? 0) > 2048) {
      respond(response, 400, { status: 'unavailable' }); request.resume(); return;
    }
    if (active >= 4) { respond(response, 429, { status: 'unavailable' }); request.resume(); return; }
    active++;
    try {
      const chunks: Buffer[] = []; let bytes = 0;
      for await (const chunk of request) {
        bytes += chunk.length;
        if (bytes > 2048) { respond(response, 400, { status: 'unavailable' }); return; }
        chunks.push(chunk);
      }
      const delivery = parsePushDelivery(JSON.parse(Buffer.concat(chunks, bytes).toString('utf8')));
      if (!delivery) { respond(response, 400, { status: 'unavailable' }); return; }
      respond(response, 200, { status: await provider(delivery) });
    } catch { respond(response, 503, { status: 'unavailable' }); }
    finally { active--; }
  });
  server.maxConnections = 16; server.headersTimeout = 5000; server.requestTimeout = 5000; server.timeout = 18_000;
  return server;
}
