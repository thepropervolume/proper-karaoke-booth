import { timingSafeEqual } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { SPOTIFY_ARTIST_LIMIT, SPOTIFY_ACCESS_TOKEN, SPOTIFY_CLIENT_ID, SPOTIFY_SCOPE, parseSpotifyArtists, type SpotifyArtist } from '../domain/spotify-artists';
import { SpotifyImportError, spotifyRedirectUri, type SpotifyImportProvider, type SpotifyNativeProvider, type SpotifyImportErrorCode } from './spotify-artists';

export const SPOTIFY_GATEWAY_PORT = 8775;
const SPOTIFY_GATEWAY_URL = 'http://127.0.0.1:' + SPOTIFY_GATEWAY_PORT + '/import';
const SPOTIFY_GATEWAY_NATIVE_URL = 'http://127.0.0.1:' + SPOTIFY_GATEWAY_PORT + '/native-import';
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;
const VERIFIER = /^[A-Za-z0-9._~-]{43,128}$/;
const AUTH_CODE = /^[!-~]{1,1500}$/;
const ERRORS = new Set<string>(['denied', 'spotify-unavailable', 'spotify-rate-limited', 'spotify-access-restricted']);
const timeout = (milliseconds: number, signal?: AbortSignal) =>
  signal ? AbortSignal.any([AbortSignal.timeout(milliseconds), signal]) : AbortSignal.timeout(milliseconds);

async function json(response: Response, max: number): Promise<unknown> {
  const declared = response.headers.get('content-length');
  if (!response.body || !/^application\/json(?:;|$)/i.test(response.headers.get('content-type') ?? '') ||
      declared !== null && (!/^\d+$/.test(declared) || Number(declared) > max)) {
    await response.body?.cancel().catch(() => {});
    throw new SpotifyImportError('spotify-unavailable');
  }
  const reader = response.body.getReader(), chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > max) throw new SpotifyImportError('spotify-unavailable');
      chunks.push(value);
    }
    return JSON.parse(Buffer.concat(chunks, size).toString('utf8')) as unknown;
  } finally {
    await reader.cancel().catch(() => {});
  }
}

async function providerResponse(response: Response, max: number): Promise<unknown> {
  if (response.ok) return json(response, max);
  await response.body?.cancel().catch(() => {});
  throw new SpotifyImportError(response.status === 429 ? 'spotify-rate-limited'
    : response.status === 403 ? 'spotify-access-restricted' : 'spotify-unavailable');
}

/** Only the fixed artist read is available using an SDK-supplied access token. */
export function spotifyNativeProvider(fetcher: typeof fetch = fetch): SpotifyNativeProvider {
  return async (accessToken, signal) => {
    if (!SPOTIFY_ACCESS_TOKEN.test(accessToken) || signal?.aborted) throw new SpotifyImportError('spotify-unavailable');
    const topArtistsUrl = new URL('https://api.spotify.com/v1/me/top/artists');
    topArtistsUrl.search = new URLSearchParams({
      time_range: 'medium_term', limit: String(SPOTIFY_ARTIST_LIMIT), offset: '0',
    }).toString();
    const top = await providerResponse(await fetcher(topArtistsUrl.href, {
      method: 'GET', redirect: 'error', cache: 'no-store', signal: timeout(7_000, signal),
      headers: { Accept: 'application/json', Authorization: 'Bearer ' + accessToken },
    }), 256 * 1024) as { items?: unknown } | null;
    const artists = parseSpotifyArtists(top?.items);
    if (!artists) throw new SpotifyImportError('spotify-unavailable');
    return artists;
  };
}

/** The egress service has only the fixed Spotify code exchange and artist read. */
export function spotifyProvider(clientId: string, origin: string, fetcher: typeof fetch = fetch): SpotifyImportProvider {
  if (!SPOTIFY_CLIENT_ID.test(clientId)) throw new Error('Invalid Spotify import configuration.');
  const redirectUri = spotifyRedirectUri(origin);
  const readArtists = spotifyNativeProvider(fetcher);
  return async (code, verifier, signal) => {
    if (!AUTH_CODE.test(code) || !VERIFIER.test(verifier)) throw new SpotifyImportError('spotify-unavailable');
    const tokenResponse = await providerResponse(await fetcher('https://accounts.spotify.com/api/token', {
      method: 'POST', redirect: 'error', cache: 'no-store', signal: timeout(7_000, signal),
      headers: { Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'authorization_code', client_id: clientId,
        code, redirect_uri: redirectUri, code_verifier: verifier }),
    }), 16 * 1024) as { access_token?: unknown; token_type?: unknown; scope?: unknown } | null;
    if (!tokenResponse || typeof tokenResponse.access_token !== 'string' ||
        !SPOTIFY_ACCESS_TOKEN.test(tokenResponse.access_token) ||
        typeof tokenResponse.token_type !== 'string' || tokenResponse.token_type.toLowerCase() !== 'bearer' ||
        tokenResponse.scope !== SPOTIFY_SCOPE)
      throw new SpotifyImportError('spotify-access-restricted');
    return readArtists(tokenResponse.access_token, signal);
  };
}

/** The public queue relay stays in its existing localhost-only network sandbox. */
export function spotifyGatewayProvider(token: string, fetcher: typeof fetch = fetch): SpotifyImportProvider {
  if (!TOKEN_PATTERN.test(token)) throw new Error('Invalid Spotify gateway credential.');
  return (code, verifier, signal) => gatewayRead(SPOTIFY_GATEWAY_URL, token, { code, verifier }, fetcher, signal);
}

export function spotifyGatewayNativeProvider(token: string, fetcher: typeof fetch = fetch): SpotifyNativeProvider {
  if (!TOKEN_PATTERN.test(token)) throw new Error('Invalid Spotify gateway credential.');
  return (accessToken, signal) => gatewayRead(SPOTIFY_GATEWAY_NATIVE_URL, token, { accessToken }, fetcher, signal);
}

async function gatewayRead(url: string, token: string, input: object, fetcher: typeof fetch, signal?: AbortSignal): Promise<SpotifyArtist[]> {
    const response = await fetcher(url, { method: 'POST', redirect: 'error', cache: 'no-store',
      signal: timeout(18_000, signal), headers: { Accept: 'application/json', 'Content-Type': 'application/json',
        Authorization: 'Bearer ' + token }, body: JSON.stringify(input) });
    const value = await json(response, 32 * 1024) as { artists?: unknown; reason?: unknown } | null;
    if (!response.ok) {
      const reason = value?.reason;
      throw new SpotifyImportError(typeof reason === 'string' && ERRORS.has(reason) ? reason as SpotifyImportErrorCode : 'spotify-unavailable');
    }
    const artists = parseSpotifyArtists(value?.artists);
    if (!artists) throw new SpotifyImportError('spotify-unavailable');
    return artists;
}

function countHeader(request: IncomingMessage, name: string) {
  let count = 0;
  for (let index = 0; index < request.rawHeaders.length; index += 2)
    if (request.rawHeaders[index].toLowerCase() === name) count++;
  return count;
}

function respond(response: ServerResponse, status: number, body: unknown): void {
  if (response.destroyed || response.writableEnded) return;
  const bytes = Buffer.from(JSON.stringify(body));
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store', 'Content-Length': bytes.length, 'X-Content-Type-Options': 'nosniff' });
  response.end(bytes);
}

async function readRequest(request: IncomingMessage, native: boolean): Promise<{ code: string; verifier: string } | { accessToken: string } | null> {
  if (!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(request.headers['content-type'] ?? '') ||
      request.headers['content-encoding']) return null;
  const declared = request.headers['content-length'];
  const max = native ? 8192 : 2048;
  if (declared !== undefined && (!/^\d+$/.test(declared) || Number(declared) > max)) return null;
  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const chunk of request) {
    bytes += chunk.length;
    if (bytes > max) return null;
    chunks.push(chunk);
  }
  let body: unknown;
  try { body = JSON.parse(Buffer.concat(chunks, bytes).toString('utf8')); } catch { return null; }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
  if (native) {
    const { accessToken } = body as Record<string, unknown>;
    return Object.keys(body).join(',') === 'accessToken' && typeof accessToken === 'string' && SPOTIFY_ACCESS_TOKEN.test(accessToken) ? { accessToken } : null;
  }
  if (Object.keys(body).sort().join(',') !== 'code,verifier') return null;
  const { code, verifier } = body as Record<string, unknown>;
  return typeof code === 'string' && AUTH_CODE.test(code) && typeof verifier === 'string' && VERIFIER.test(verifier) ? { code, verifier } : null;
}

export function createSpotifyGateway(token: string, provider: SpotifyImportProvider, nativeProvider?: SpotifyNativeProvider) {
  if (!TOKEN_PATTERN.test(token)) throw new Error('Invalid Spotify gateway credential.');
  let active = 0;
  const server = createServer(async (request, response) => {
    const authorization = request.headers.authorization;
    const listener = server.address();
    const localHost = listener && typeof listener !== 'string' ? '127.0.0.1:' + listener.port : '';
    const native = request.url === '/native-import' && !!nativeProvider;
    if (!['127.0.0.1', '::ffff:127.0.0.1'].includes(request.socket.remoteAddress ?? '') ||
        countHeader(request, 'host') !== 1 || request.headers.host !== localHost ||
        request.url !== '/import' && !native || request.method !== 'POST' || request.headers.origin !== undefined) {
      respond(response, 404, { reason: 'spotify-unavailable' });
      request.resume();
      return;
    }
    if (countHeader(request, 'authorization') !== 1 || typeof authorization !== 'string' ||
        !/^Bearer [A-Za-z0-9_-]{43}$/.test(authorization) || !timingSafeEqual(Buffer.from(authorization.slice(7)), Buffer.from(token))) {
      respond(response, 401, { reason: 'spotify-unavailable' });
      request.resume();
      return;
    }
    if (active >= 4) {
      respond(response, 429, { reason: 'spotify-rate-limited' });
      request.resume();
      return;
    }
    active++;
    const controller = new AbortController();
    const disconnected = () => { if (!response.writableEnded) controller.abort(); };
    response.once('close', disconnected);
    try {
      const input = await readRequest(request, native);
      if (!input) {
        respond(response, 400, { reason: 'spotify-unavailable' });
        request.resume();
        return;
      }
      if (controller.signal.aborted) return;
      const artists = parseSpotifyArtists(await ('accessToken' in input
        ? nativeProvider!(input.accessToken, controller.signal)
        : provider(input.code, input.verifier, controller.signal)));
      if (!artists) throw new SpotifyImportError('spotify-unavailable');
      respond(response, 200, { artists });
    } catch (error) {
      respond(response, 502, { reason: error instanceof SpotifyImportError ? error.reason : 'spotify-unavailable' });
    } finally {
      response.removeListener('close', disconnected);
      active--;
    }
  });
  server.requestTimeout = 5_000;
  server.headersTimeout = 5_000;
  server.timeout = 20_000;
  server.maxRequestsPerSocket = 10;
  server.maxConnections = 16;
  return server;
}
