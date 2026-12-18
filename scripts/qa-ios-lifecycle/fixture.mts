/** Disposable loopback TLS proxy over actual relay and desktop guest authority. */
import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { createServer as createHttpsServer } from 'node:https';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as delay } from 'node:timers/promises';
import { createInitialState, type ShowState } from '../../src/domain';
import { DEFAULT_SETTINGS } from '../../src/domain/settings';
import { ROOM_RULES_HOST_HEADER } from '../../src/domain/room-rules';
import { dispatchInternetGuestCallAsync, type InternetGuestCall } from '../../src/main/internet-queue-client';
import { RemoteCatalog } from '../../src/main/remote-catalog';
import { RemoteRelayScope } from '../../src/main/remote-relay-scope';
import { Store } from '../../src/main/store';
import { RelayBroker } from '../../src/relay/broker';
import { startQueueRelayService } from '../../src/relay/http';
import { RelayStore } from '../../src/relay/store';

const origin = 'https://native-lifecycle.invalid';
const slug = 'qa-native-lifecycle';
const port = 18443;
const [cert, key] = process.argv.slice(2);
assert.ok(cert && key);
const relayDb = new DatabaseSync(':memory:');
const broker = new RelayBroker(new RelayStore(relayDb, { publicOrigin: origin }));
const token = randomBytes(32).toString('base64url');
const relay = await startQueueRelayService({
  publicOrigin: origin,
  owners: [{ id: randomUUID(), tokenSha256: createHash('sha256').update(token).digest('hex') }],
  broker, staticHandler: async () => false, port: 0, closeDependencies: () => relayDb.close(),
  mobileEnabled: true, mobileCatalog: async () => ({ items: [], nextCursor: null }),
});
const store = new Store<ShowState>(':memory:');
const state = createInitialState(randomUUID(), randomUUID());
state.versions.push({ id: 'native-lifecycle-song', title: 'Native Resume Test', artist: 'QA Artist', rating: 'clean' });
store.save(state);
const settings = structuredClone(DEFAULT_SETTINGS);
const remote = new RemoteCatalog({ sources: () => ['local'], generation: () => 'fixture', search: async () => [] }, Date.now);
const queue = store.openRemoteQueue(() => settings, () => {}, Date.now, undefined, undefined, undefined, remote);
const scope = new RemoteRelayScope(queue);
const invitation = scope.createInvitation(3_600_000);
class HostHttpError extends Error {
  constructor(readonly status: number | undefined, operation: string, code: string) {
    super('Synthetic host ' + operation + ': ' + status + ' ' + code);
  }
}
const hostPost = (operation: string, payload: unknown, signal?: AbortSignal): Promise<any> =>
  new Promise((resolve, reject) => {
    const body = JSON.stringify(payload);
    const request = httpRequest({ hostname: '127.0.0.1', port: relay.port, path: '/v1/relay/host/' + operation, agent: false,
      method: 'POST', signal, headers: { host: new URL(origin).host, Authorization: 'Bearer ' + token,
        'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body), Connection: 'close',
        [ROOM_RULES_HOST_HEADER]: '1' } }, response => {
      const chunks: Buffer[] = [];
      response.on('data', chunk => chunks.push(chunk));
      response.once('error', reject);
      response.once('end', () => {
        try {
          const result = JSON.parse(Buffer.concat(chunks).toString('utf8'));
          if (response.statusCode !== 200) throw new HostHttpError(response.statusCode, operation,
            typeof result?.error === 'string' ? result.error : '');
          resolve(result);
        } catch (error) { reject(error); }
      });
    });
    request.once('error', reject); request.end(body);
  });
const opened = await hostPost('open', { slug, openId: randomUUID() });
const room = { roomId: opened.roomId, generation: opened.generation };
let joins = 0, resumes = 0, snapshots = 0, failures = 0, failNext = false;
let lastQuery = '';
const stopping = new AbortController();
const poll = (async () => {
  let consecutiveRetries = 0;
  while (!stopping.signal.aborted) {
    let batch;
    try {
      batch = await hostPost('poll', room, stopping.signal);
      consecutiveRetries = 0;
    } catch (error) {
      if (stopping.signal.aborted) return;
      const transient = error instanceof HostHttpError && error.status === 503 ||
        error instanceof Error && 'code' in error && ['ECONNRESET', 'EPIPE', 'ETIMEDOUT', 'ECONNREFUSED'].includes(String(error.code));
      if (!transient || ++consecutiveRetries > 12) throw error;
      console.log('Retrying transient synthetic host poll response', error instanceof Error ? error.message : String(error));
      await delay(300);
      continue;
    }
    const responses = await Promise.all((batch.requests as InternetGuestCall[]).map(async call => {
      const reply = await dispatchInternetGuestCallAsync(scope.authority, call, () => invitation);
      if (reply.status === 200) {
        if (call.operation === 'join') joins++;
        if (call.operation === 'resume') resumes++;
        if (call.operation === 'snapshot') snapshots++;
        if (call.operation === 'catalog' && typeof call.payload.query === 'string') lastQuery = call.payload.query;
        console.log('Confirmed host operation', call.operation);
      }
      return reply;
    }));
    if (responses.length) await hostPost('reply', { ...room, responses }, stopping.signal);
  }
})().catch(error => {
  if (!stopping.signal.aborted) {
    console.error('Synthetic host poll failed', error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
    server.close();
  }
});

const metrics = () => ({
  joins, resumes, snapshots, failures, lastQuery, guests: scope.guests().length,
  queued: store.load()!.requests.filter(request => request.versionId === 'native-lifecycle-song' &&
    (request.status === 'accepted' || request.status === 'pending')).length,
});
const server = createHttpsServer({ cert: readFileSync(cert), key: readFileSync(key) }, (request, response) => {
  const json = (value: unknown, status = 200) => {
    response.writeHead(status, { 'Content-Type': 'application/json' }); response.end(JSON.stringify(value));
  };
  if (request.url === '/qa/arm' && request.method === 'POST') {
    failNext = true; return json(metrics());
  }
  if (request.url === '/qa/metrics' && request.method === 'GET') return json(metrics());
  if (failNext && request.url?.endsWith('/guest/snapshot')) {
    failNext = false; failures++;
    request.resume();
    return json({ error: 'UNAVAILABLE' }, 503);
  }
  // The synthetic relay is deliberately a non-routable origin. Only this
  // private proxy rewrites the loopback test application's Origin envelope.
  const headers = { ...request.headers, host: new URL(origin).host,
    ...(request.headers.origin !== undefined && { origin }) };
  const proxy = httpRequest({ host: '127.0.0.1', port: relay.port, agent: false, method: request.method, path: request.url,
    headers: { ...headers, connection: 'close' } },
    remoteReply => { response.writeHead(remoteReply.statusCode ?? 500, remoteReply.headers); remoteReply.pipe(response); });
  proxy.on('error', () => response.destroy());
  request.pipe(proxy);
});
await new Promise<void>(resolve => server.listen(port, '127.0.0.1', resolve));
console.log('Fixture ready on loopback', port);
process.once('SIGTERM', () => {
  console.log('Final fixture counters', JSON.stringify(metrics()));
  stopping.abort();
  server.close();
  void poll.finally(async () => { scope.close(); store.close(); await relay.stop(); });
});
