/** Optional operator-only loopback listener. Never mounted on the public relay handler. */
import { createHash, timingSafeEqual } from 'node:crypto';
import { closeSync, constants, fstatSync, openSync, readFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { isAbsolute } from 'node:path';
import type { RelayBroker } from './broker';
import type { LocalShowPresence } from './local-presence';

export type RelayAdminActivityConfig = { port: number; tokenSha256: string };
type Options = RelayAdminActivityConfig & { broker: RelayBroker; localPresence?: LocalShowPresence; isReady?: () => boolean; onFailure?: () => void };
const ROUTE = '/v1/admin/booth/sessions';
const V2_ROUTE = '/v2/admin/booth/sessions';
const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

/** Both variables absent disables the listener. Partial/unsafe configuration fails startup. */
export function relayAdminActivityConfig(env: NodeJS.ProcessEnv = process.env): RelayAdminActivityConfig | undefined {
  const port = env.TPV_QUEUE_ADMIN_ACTIVITY_PORT, file = env.TPV_QUEUE_ADMIN_ACTIVITY_TOKEN_FILE;
  if (port === undefined && file === undefined) return;
  if (!port || !/^[1-9][0-9]{0,4}$/.test(port) || Number(port) > 65535 || !file || !isAbsolute(file) || /[\x00-\x1f\x7f]/.test(file))
    throw new Error('Invalid relay activity configuration.');
  let descriptor: number | undefined;
  try {
    descriptor = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const info = fstatSync(descriptor);
    if (!info.isFile() || info.size < 43 || info.size > 45 || (info.mode & 0o077) !== 0) throw new Error();
    const token = readFileSync(descriptor, 'utf8').replace(/\r?\n$/, '');
    if (!/^[A-Za-z0-9_-]{43}$/.test(token)) throw new Error();
    return { port: Number(port), tokenSha256: createHash('sha256').update(token).digest('hex') };
  } catch { throw new Error('Invalid relay activity credential.'); }
  finally { if (descriptor !== undefined) closeSync(descriptor); }
}

function count(request: IncomingMessage, name: string): number {
  let result = 0;
  for (let index = 0; index < request.rawHeaders.length; index += 2) if (request.rawHeaders[index].toLowerCase() === name) result++;
  return result;
}
function respond(response: ServerResponse, status: number, value: unknown): void {
  const bytes = Buffer.from(JSON.stringify(value));
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': bytes.length,
    'Cache-Control': 'no-store', 'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'", 'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer', 'X-Frame-Options': 'DENY', 'Cross-Origin-Resource-Policy': 'same-origin',
    ...(status === 401 ? { 'WWW-Authenticate': 'Bearer' } : {}) });
  response.end(bytes);
}

export function createRelayAdminActivityHandler(options: Omit<Options, 'port'>) {
  if (!/^[a-f0-9]{64}$/.test(options.tokenSha256)) throw new Error('Invalid relay activity configuration.');
  const expected = Buffer.from(options.tokenSha256, 'hex');
  return (request: IncomingMessage, response: ServerResponse): void => {
    try {
      if (!LOOPBACK.has(request.socket.remoteAddress ?? '') || count(request, 'host') !== 1 ||
          request.headers.host !== `127.0.0.1:${request.socket.localPort}`) { respond(response, 403, { error: 'FORBIDDEN' }); return; }
      if (request.url !== ROUTE && request.url !== V2_ROUTE) { respond(response, 404, { error: 'NOT_FOUND' }); return; }
      if (request.headers.origin !== undefined || count(request, 'origin') !== 0) { respond(response, 403, { error: 'ORIGIN_DENIED' }); return; }
      if (request.method !== 'GET') { respond(response, 405, { error: 'METHOD_NOT_ALLOWED' }); return; }
      const authorization = request.headers.authorization;
      if (count(request, 'authorization') !== 1 || typeof authorization !== 'string' || !/^Bearer [A-Za-z0-9_-]{43}$/.test(authorization) ||
          !timingSafeEqual(createHash('sha256').update(authorization.slice(7)).digest(), expected)) { respond(response, 401, { error: 'UNAUTHORIZED' }); return; }
      if (request.headers['transfer-encoding'] !== undefined || request.headers['content-length'] !== undefined && request.headers['content-length'] !== '0') {
        response.setHeader('Connection', 'close'); request.resume(); respond(response, 400, { error: 'INVALID_REQUEST' }); return;
      }
      if (options.isReady && !options.isReady()) { respond(response, 503, { error: 'UNAVAILABLE' }); return; }
      respond(response, 200, request.url === V2_ROUTE ? options.broker.activitySnapshotV2(options.localPresence) : options.broker.activitySnapshot());
    } catch { respond(response, 503, { error: 'UNAVAILABLE' }); }
  };
}

export async function startRelayAdminActivityService(options: Options) {
  if (!Number.isSafeInteger(options.port) || options.port < 0 || options.port > 65535) throw new Error('Invalid relay activity port.');
  const handler = createRelayAdminActivityHandler(options);
  const server = createServer(handler);
  server.maxConnections = 8; server.headersTimeout = 3_000; server.requestTimeout = 3_000; server.keepAliveTimeout = 1_000;
  await new Promise<void>((resolve, reject) => {
    const failed = (error: Error) => { server.removeListener('listening', ready); reject(error); };
    const ready = () => { server.removeListener('error', failed); resolve(); };
    server.once('error', failed); server.once('listening', ready); server.listen(options.port, '127.0.0.1');
  });
  const address = server.address();
  if (!address || typeof address === 'string' || address.address !== '127.0.0.1') { server.close(); throw new Error('Invalid relay activity listener.'); }
  let stopping: Promise<void> | undefined;
  const stop = () => stopping ??= new Promise<void>((resolve, reject) => {
    server.close(error => error ? reject(error) : resolve()); server.closeAllConnections();
  });
  server.on('error', () => { try { options.onFailure?.(); } catch {} void stop().catch(() => {}); });
  return { port: address.port, stop };
}
