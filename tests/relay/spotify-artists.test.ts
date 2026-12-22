import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { createHash, randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { request as httpRequest } from 'node:http';
import { SpotifyArtistImports, spotifyFlowBinding } from '../../src/relay/spotify-artists';
import { createSpotifyGateway, spotifyGatewayProvider, spotifyProvider } from '../../src/relay/spotify-artists-gateway';
import { SPOTIFY_CALLBACK_PATH, SPOTIFY_NATIVE_CALLBACK_PATH, parseSpotifyArtists } from '../../src/domain/spotify-artists';
import { MobileAccounts, SITE_ONLY_PASSWORD, type AccountStore } from '../../src/relay/mobile-accounts';
import { RelayBroker } from '../../src/relay/broker';
import { RelayStore } from '../../src/relay/store';
import { startQueueRelayService } from '../../src/relay/http';

const origin = 'https://queue.example.test';
const clientId = 'a'.repeat(32);
const owner = 'first-session';
const artist = { id: 'A'.repeat(22), name: 'Fictional Band' };
const artists = [artist];

function stateOf(started: NonNullable<ReturnType<SpotifyArtistImports['start']>>): string {
  return new URL(started.authorizationUrl).searchParams.get('state')!;
}

test('Spotify import uses separate one-time state and PKCE, and exchanges only after its bound account polls', async () => {
  let calls = 0, receivedVerifier = '';
  let complete!: () => void;
  const pending = new Promise<void>(resolve => { complete = resolve; });
  const imports = new SpotifyArtistImports(clientId, origin, async (code, verifier) => {
    calls++;
    assert.equal(code, 'example-code');
    receivedVerifier = verifier;
    await pending;
    return artists;
  });
  const started = imports.start(owner)!;
  const url = new URL(started.authorizationUrl);
  assert.equal(url.origin, 'https://accounts.spotify.com');
  assert.equal(url.pathname, '/authorize');
  assert.equal(url.searchParams.get('scope'), 'user-top-read');
  assert.equal(url.searchParams.get('redirect_uri'), origin + SPOTIFY_CALLBACK_PATH);
  assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
  assert.notEqual(started.flowId, stateOf(started));
  assert.equal(url.searchParams.has('code_verifier'), false);
  assert.deepEqual(await imports.result(owner, started.flowId), { status: 'pending' });
  assert.equal(await imports.result('another-session', started.flowId), null);
  assert.equal(imports.acceptCallback(new URLSearchParams({ state: 'x'.repeat(43), code: 'example-code' })), false);
  const query = new URLSearchParams({ state: stateOf(started), code: 'example-code' });
  assert.equal(imports.acceptCallback(query), true);
  assert.equal(imports.acceptCallback(query), false);
  assert.equal(calls, 0);
  const result = imports.result(owner, started.flowId);
  assert.deepEqual(await imports.result(owner, started.flowId), { status: 'pending' });
  assert.equal(calls, 1);
  assert.equal(createHash('sha256').update(receivedVerifier).digest('base64url'), url.searchParams.get('code_challenge'));
  complete();
  assert.deepEqual(await result, { status: 'ready', artists });
  assert.deepEqual(await imports.result(owner, started.flowId), { status: 'ready', artists });
  assert.equal(imports.cancel('another-session', started.flowId), false);
  assert.equal(imports.cancel(owner, started.flowId), true);
  assert.equal(await imports.result(owner, started.flowId), null);
  assert.equal(calls, 1);
});

test('expiry, denied consent, new import and cancel fence old callbacks and in-flight work', async () => {
  let now = 1_000, complete!: () => void;
  let calls = 0;
  const imports = new SpotifyArtistImports(clientId, origin, async () => {
    calls++;
    await new Promise<void>(resolve => { complete = resolve; });
    return artists;
  }, () => now);
  const first = imports.start(owner)!;
  const second = imports.start(owner)!;
  assert.equal(imports.acceptCallback(new URLSearchParams({ state: stateOf(first), code: 'old' })), false);
  assert.equal(imports.acceptCallback(new URLSearchParams({ state: stateOf(second), error: 'access_denied' })), true);
  assert.deepEqual(await imports.result(owner, second.flowId), { status: 'failed', reason: 'denied' });
  const third = imports.start(owner)!;
  const reused = new URLSearchParams({ state: stateOf(third), code: 'new' });
  reused.append('state', stateOf(third));
  assert.equal(imports.acceptCallback(reused), false);
  assert.equal(imports.acceptCallback(new URLSearchParams({ state: stateOf(third), code: 'new' })), true);
  const pending = imports.result(owner, third.flowId);
  assert.equal(imports.cancel(owner, third.flowId), true);
  complete();
  assert.equal(await pending, null);
  const expired = imports.start(owner)!;
  now += 600_001;
  assert.equal(imports.acceptCallback(new URLSearchParams({ state: stateOf(expired), code: 'expired' })), false);
  assert.equal(await imports.result(owner, expired.flowId), null);
  assert.equal(calls, 1);
  assert.notEqual(spotifyFlowBinding('account', 'one'), spotifyFlowBinding('account', 'two'));
});

test('the provider uses only the fixed token and top-artists routes and strips unrelated data', async () => {
  const verifier = 'a'.repeat(43);
  const seen: string[] = [];
  const provider = spotifyProvider(clientId, origin, async (input, init) => {
    const url = String(input);
    seen.push(url);
    assert.equal(init?.redirect, 'error');
    if (seen.length === 1) {
      assert.equal(url, 'https://accounts.spotify.com/api/token');
      const form = new URLSearchParams(init?.body as URLSearchParams);
      assert.deepEqual(Object.fromEntries(form), { grant_type: 'authorization_code', client_id: clientId,
        code: 'example-code', redirect_uri: origin + SPOTIFY_CALLBACK_PATH, code_verifier: verifier });
      assert.equal(Object.hasOwn(init?.headers ?? {}, 'Authorization'), false);
      return Response.json({ access_token: 'fake-access-token', refresh_token: 'fake-refresh-token', token_type: 'Bearer', scope: 'user-top-read' });
    }
    assert.equal(url, 'https://api.spotify.com/v1/me/top/artists?time_range=medium_term&limit=20&offset=0');
    assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer fake-access-token');
    return Response.json({ items: [{ ...artist, images: ['ignored'], href: 'https://ignored.example' }] });
  });
  assert.deepEqual(await provider('example-code', verifier), artists);
  assert.equal(seen.length, 2);
  const forbidden = spotifyProvider(clientId, origin, async () => Response.json({ reason: 'QUOTA_EXCEEDED' }, { status: 429 }));
  await assert.rejects(forbidden('example-code', verifier), { reason: 'spotify-rate-limited' });
  let deniedCalls = 0;
  const denied = spotifyProvider(clientId, origin, async () => {
    deniedCalls++;
    return Response.json({ access_token: 'fake-access-token', token_type: 'Bearer', scope: 'user-read-email' });
  });
  await assert.rejects(denied('example-code', verifier), { reason: 'spotify-access-restricted' });
  assert.equal(deniedCalls, 1);
  assert.equal(parseSpotifyArtists([artist, artist]), null);
});

test('the private gateway denies other origins, unauthenticated clients and arbitrary operations', async () => {
  const token = 'T'.repeat(43);
  let calls = 0;
  const server = createSpotifyGateway(token, async () => { calls++; return artists; });
  await new Promise<void>((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  const bound = server.address();
  assert.ok(bound && typeof bound !== 'string');
  const base = 'http://127.0.0.1:' + bound.port;
  const body = JSON.stringify({ code: 'fake-code', verifier: 'V'.repeat(43) });
  const headers = { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' };
  const call = (path: string, current = headers, value = body) => fetch(base + path, { method: 'POST', body: value, headers: current });
  try {
    assert.equal((await call('/elsewhere')).status, 404);
    assert.equal((await call('/import', { ...headers, Origin: origin } as typeof headers)).status, 404);
    assert.equal((await call('/import', { ...headers, Authorization: 'Bearer ' + 'U'.repeat(43) })).status, 401);
    assert.equal((await call('/import', headers, JSON.stringify({ code: 'fake-code', verifier: 'V'.repeat(43), target: 'https://bad.example' }))).status, 400);
    const reply = await call('/import');
    assert.deepEqual(await reply.json(), { artists });
    assert.equal(calls, 1);
    const relayAdapter = spotifyGatewayProvider(token, async (url, init) => {
      assert.equal(String(url), 'http://127.0.0.1:8775/import');
      assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer ' + token);
      return Response.json({ artists });
    });
    assert.deepEqual(await relayAdapter('fake-code', 'V'.repeat(43)), artists);
  } finally { await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())); }
});

test('public relay allows only the dedicated query callback and keeps imports session-bound', async () => {
  const first = 'A'.repeat(43), other = 'B'.repeat(43);
  let valid = true, calls = 0;
  const store = {
    session: async (hash: string) => valid && hash === createHash('sha256').update(first).digest('hex') ? {
      id: 1, name: 'Synthetic Singer', email: 'synthetic@example.test', passwordHash: SITE_ONLY_PASSWORD,
    } : hash === createHash('sha256').update(other).digest('hex') ? {
      id: 2, name: 'Different Singer', email: 'other@example.test', passwordHash: SITE_ONLY_PASSWORD,
    } : null,
  } as unknown as AccountStore;
  const accounts = new MobileAccounts(store, async () => {});
  const imports = new SpotifyArtistImports(clientId, origin, async () => { calls++; return artists; });
  const db = new DatabaseSync(':memory:');
  const broker = new RelayBroker(new RelayStore(db, { publicOrigin: origin }));
  const options = { publicOrigin: origin,
    owners: [{ id: randomUUID(), tokenSha256: createHash('sha256').update('owner').digest('hex') }],
    broker, port: 0, mobileAccounts: accounts, spotifyArtists: imports, spotifyNativeAuth: false, mobileEnabled: true,
    staticHandler: async () => false, closeDependencies: () => db.close() };
  const relay = await startQueueRelayService(options);
  const path = '/v1/mobile/account/spotify/';
  function call(route: string, body?: unknown, options: { token?: string; origin?: string; method?: string } = {}) {
    return new Promise<{ status: number | undefined; body: string; location: string | undefined; allow: string | undefined }>((resolve, reject) => {
      const request = httpRequest({ host: '127.0.0.1', port: relay.port, path: route,
        method: options.method ?? (body === undefined ? 'GET' : 'POST'),
        headers: { Host: 'queue.example.test', ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
          ...(options.token ? { Authorization: 'Bearer ' + options.token } : {}), ...(options.origin ? { Origin: options.origin } : {}) } },
      response => {
        let output = '';
        response.setEncoding('utf8'); response.on('data', part => { output += part; });
        response.once('end', () => resolve({ status: response.statusCode, body: output,
          location: response.headers.location, allow: response.headers['access-control-allow-origin'] }));
      });
      request.once('error', reject).end(body === undefined ? undefined : JSON.stringify(body));
    });
  }
  try {
    assert.deepEqual(JSON.parse((await call(path + 'status')).body), { enabled: true });
    assert.deepEqual(JSON.parse((await call(path + 'status', undefined, { origin: 'capacitor://localhost', token: first })).body),
      { enabled: true });
    assert.equal((await call(SPOTIFY_NATIVE_CALLBACK_PATH + '?code=native-fake')).status, 404);
    options.spotifyNativeAuth = true;
    assert.deepEqual(JSON.parse((await call(path + 'status', undefined, { origin, token: first })).body), { enabled: true, nativeAuth: true });
    assert.deepEqual(JSON.parse((await call(path + 'status', undefined, { origin: 'capacitor://localhost', token: first })).body),
      { enabled: true, nativeAuth: true });
    assert.deepEqual(JSON.parse((await call(path + 'status', undefined, { origin: 'https://localhost', token: 'Z'.repeat(43) })).body),
      { enabled: true });
    assert.equal((await call(path + 'start', {}, { origin })).status, 401);
    assert.equal((await call(path + 'start', {}, { origin: 'https://evil.example', token: first })).status, 403);
    assert.equal((await call('/v1/mobile/account/session?code=fake', undefined, { token: first })).status, 400);
    const preflight = await call(path + 'start', undefined, { method: 'OPTIONS', origin: 'capacitor://localhost' });
    assert.equal(preflight.status, 204);
    assert.equal(preflight.allow, 'capacitor://localhost');
    const start = JSON.parse((await call(path + 'start', {}, { origin: 'capacitor://localhost', token: first })).body);
    const state = new URL(start.authorizationUrl).searchParams.get('state');
    // A code that accidentally reaches the native browser fallback must be discarded,
    // never consumed by the separate server-owned import or exposed in a response.
    const nativeCallback = await call(SPOTIFY_NATIVE_CALLBACK_PATH + '?state=' + state + '&code=native-fake');
    assert.equal(nativeCallback.status, 303);
    assert.equal(nativeCallback.location, SPOTIFY_NATIVE_CALLBACK_PATH);
    assert.equal(nativeCallback.body, '');
    assert.equal((await call(SPOTIFY_NATIVE_CALLBACK_PATH)).status, 200);
    assert.equal((await call(SPOTIFY_NATIVE_CALLBACK_PATH + '/other?code=fake')).status, 400);
    assert.equal((await call(SPOTIFY_NATIVE_CALLBACK_PATH, {}, { origin })).status, 405);
    assert.equal(calls, 0);
    assert.equal((await call(SPOTIFY_CALLBACK_PATH + '?state=' + 'x'.repeat(43) + '&code=fake')).status, 400);
    const callback = await call(SPOTIFY_CALLBACK_PATH + '?state=' + state + '&code=fake');
    assert.equal(callback.status, 303);
    assert.equal(callback.location, SPOTIFY_CALLBACK_PATH);
    assert.equal(callback.body, '');
    assert.equal(calls, 0);
    assert.equal((await call(path + 'result', { flowId: start.flowId }, { origin, token: other })).status, 404);
    assert.deepEqual(JSON.parse((await call(path + 'result', { flowId: start.flowId }, { origin, token: first })).body), {
      status: 'ready', artists,
    });
    assert.equal(calls, 1);
    valid = false;
    assert.deepEqual(JSON.parse((await call(path + 'status', undefined, { origin: 'https://localhost', token: first })).body),
      { enabled: true });
    assert.equal((await call(path + 'result', { flowId: start.flowId }, { origin, token: first })).status, 401);
  } finally { await relay.stop(); }
});
