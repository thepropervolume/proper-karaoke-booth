import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { createInitialState, type ShowState } from '../../src/domain';
import { DEFAULT_SETTINGS, type SourceId } from '../../src/domain/settings';
import { GUEST_CATALOG_SOURCE_FILTER_HEADER } from '../../src/domain/guest-catalog-search';
import { GUEST_CATALOG_HEADER, GUEST_CATALOG_WITH_SOURCES, GUEST_SUBSCRIBED_CATALOG_HEADER } from '../../src/domain/guest-sources';
import { ROOM_RULES_VERSION } from '../../src/domain/room-rules';
import { InternetQueueClient } from '../../src/main/internet-queue-client';
import { KaraFunAccount } from '../../src/main/karafun-account';
import { RemoteAuthorityCoordinator } from '../../src/main/remote-authority-coordinator';
import { RemoteCatalog, type RemoteCatalogTrack } from '../../src/main/remote-catalog';
import { Store } from '../../src/main/store';
import { RelayBroker } from '../../src/relay/broker';
import { startQueueRelayService } from '../../src/relay/http';
import { RelayStore } from '../../src/relay/store';
import { parseGuestCatalog, parseGuestSnapshot } from '../../src/remote/guest-response';
import { INTERNET_QUEUE_ORIGIN } from '../../src/remote/internet-session-control';
import { internetGuestTransport, lookupInternetSingerRoom } from '../../src/remote/internet-transport';

const ownerToken = () => randomBytes(32).toString('base64url');
const envelope = (xml: string) => new Response(`<response status="ok">${xml}</response>`, { headers: { 'Content-Type': 'application/xml' } });
// The longer rehearsal reproduces an actual mobile background interval while
// ordinary CI exercises the same host, relay and permit checks without waiting.
const backgroundPause = process.env.TPV_ROOM_IDLE_QA === '1' ? 65_000 : 0;

test('the real relay keeps room snapshots responsive and scopes catalog searches to enabled, licensed host sources', { timeout: backgroundPause + 20_000 }, async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'tpv-catalog-live-test-'));
  const configurationFile = join(scratch, 'owner.json');
  const token = ownerToken(), slug = 'qa-catalog-scope';
  await writeFile(configurationFile, JSON.stringify({ baseUrl: INTERNET_QUEUE_ORIGIN, ownerToken: token }), { mode: 0o600 });
  const relayDb = new DatabaseSync(':memory:');
  const broker = new RelayBroker(new RelayStore(relayDb, { publicOrigin: INTERNET_QUEUE_ORIGIN }), { pollTimeoutMs: 200, rpcTimeoutMs: 3_000 });
  const server = await startQueueRelayService({ publicOrigin: INTERNET_QUEUE_ORIGIN, owners: [{ id: randomUUID(),
    tokenSha256: createHash('sha256').update(token).digest('hex') }], broker, port: 0, staticHandler: async () => false,
    closeDependencies: () => relayDb.close() });

  // Redirect only the exact first-party relay origin to the disposable local HTTP server.
  const loopback: typeof fetch = (input, init) => {
    const url = new URL(String(input));
    assert.equal(url.origin, INTERNET_QUEUE_ORIGIN);
    const headers = { ...Object.fromEntries(new Headers(init?.headers)), host: url.host };
    return new Promise<Response>((resolve, reject) => {
      const req = request({ host: '127.0.0.1', port: server.port, path: url.pathname + url.search, method: init?.method ?? 'GET',
        headers, signal: init?.signal ?? undefined }, response => {
        const chunks: Buffer[] = [];
        response.on('data', chunk => chunks.push(chunk)); response.on('error', reject);
        response.on('end', () => resolve(new Response(Buffer.concat(chunks), { status: response.statusCode, headers: response.headers as HeadersInit })));
      });
      req.on('error', reject);
      req.end(init?.body as string | undefined);
    });
  };
  const guestFetch: typeof fetch = (input, init) => loopback(input, { ...init,
    headers: { ...Object.fromEntries(new Headers(init?.headers)), Origin: INTERNET_QUEUE_ORIGIN } });

  const settings = structuredClone(DEFAULT_SETTINGS);
  settings.maxFutureRequestsPerSinger = 0;
  settings.autoStartQueued = false;
  const store = new Store<ShowState>(':memory:');
  const initial = createInitialState('qa-catalog-show', 'qa-catalog-epoch');
  for (let index = 0; index < 60; index++) initial.versions.push({
    id: `local-archive-${index}`, title: `Midnight Archive ${index}`, artist: 'Example Band', rating: 'clean',
  });
  initial.versions.push(
    { id: 'drive-recording', title: 'Midnight Drive', artist: 'Example Band', rating: 'clean',
      source: { provider: 'google-drive', libraryId: 'a'.repeat(64), fileId: 'b'.repeat(64), contentRevision: 'c'.repeat(64) } },
    { id: 'transfer-recording', title: 'Midnight Transfer', artist: 'Example Band', rating: 'clean',
      source: { provider: 'ftp', libraryId: 'a'.repeat(64), fileId: 'd'.repeat(64), contentRevision: 'c'.repeat(64) } },
    { id: 'dropbox-recording', title: 'Midnight Dropbox', artist: 'Example Band', rating: 'clean',
      source: { provider: 'dropbox', fileId: 'id:private-fixture-file', folderId: 'id:private-fixture-folder', accountScope: 'e'.repeat(64) } },
  );
  store.save(initial);

  let plan = 'S', playbackRejected = false;
  const account = new KaraFunAccount({ authenticate: async () => ({ sessionKey: 'synthetic-session-key' }), fetch: async input => {
    const url = new URL(String(input));
    assert.equal(url.origin, 'https://api.karafun.com');
    if (url.pathname === '/session/info') return envelope(`<session><key>synthetic-session-key</key><user_id>123</user_id><plan>${plan}</plan></session>`);
    if (url.pathname === '/search/top') return envelope('<list><song id="123"/></list>');
    if (url.pathname === '/song/request' && playbackRejected) return new Response(null, { status: 401 });
    assert.equal(url.pathname, '/song/info');
    return envelope('<song id="123" len="180" explicit="0"><title>Midnight Premium</title><artist>Example Band</artist></song>');
  } });
  const party: RemoteCatalogTrack = { title: 'Midnight Party', artist: 'Example Band', rating: 'clean',
    source: { provider: 'partytyme', catalog: 'consumer', videoId: '456' } };
  const web: RemoteCatalogTrack = { title: 'Midnight Web', artist: 'Example Band', rating: 'clean',
    source: { provider: 'youtube', videoId: 'WebVideo123' } };
  const nerds: RemoteCatalogTrack = { title: 'Midnight Nerds', artist: 'Example Band', rating: 'clean', discoveryOrigin: 'karaokenerds',
    source: { provider: 'youtube', videoId: 'NerdVideo12', brandSlug: 'TPV' } };
  let slowStarted!: () => void, finishSlow!: () => void;
  const started = new Promise<void>(resolve => { slowStarted = resolve; });
  const slow = new Promise<void>(resolve => { finishSlow = resolve; });
  const catalog = new RemoteCatalog({
    sources: () => (['local', 'dropbox', 'karaokenerds', 'karafun', 'partytyme', 'youtube'] as SourceId[])
      .filter(source => settings.sourceVisibility[source] && (source !== 'karafun' || account.guestPremiumAvailable())),
    generation: source => source === 'karafun' ? JSON.stringify([account.revision(), account.guestPremiumGeneration()]) : 'fixture',
    search: async (source, query, signal) => {
      if (source === 'karafun') {
        const songs = await account.guestSearch(query, signal);
        return songs.map(song => ({ title: song.title, artist: song.artist, rating: 'clean',
          source: { provider: 'karafun', catalog: song.catalog, songId: song.songId } }));
      }
      return source === 'partytyme' ? [party] : source === 'youtube' ? [web] : [];
    },
    pageKaraokeNerds: async query => {
      if (query === 'Midnight Slow') { slowStarted(); await slow; return { tracks: [nerds], nextCursor: null }; }
      if (query === 'Midnight') throw new Error('private synthetic provider failure');
      return { tracks: [nerds], nextCursor: null };
    },
  }, Date.now);
  const coordinator = new RemoteAuthorityCoordinator(store, () => ({ ...settings, versionAvailable: () => true }), () => {},
    undefined, undefined, catalog);
  const host = new InternetQueueClient({ configurationFile, coordinator, fetch: loopback, reconnectDelayMs: 1 });
  let pendingSearch: Promise<unknown> | undefined;
  try {
    assert.equal((await account.connect()).state, 'connected');
    assert.ok(account.guestPremiumAvailable());
    await host.start({ slug });
    let room = await lookupInternetSingerRoom(slug, loopback);
    for (let attempt = 0; !room.online && attempt < 40; attempt++) {
      await new Promise(resolve => setTimeout(resolve, 50));
      room = await lookupInternetSingerRoom(slug, loopback);
    }
    assert.ok(room.online);
    const legacy = internetGuestTransport(room, { fetch: guestFetch, rotation: true });
    const admission = await legacy.admission('');
    const joined = await legacy.join('', randomUUID(), ownerToken(), 'Synthetic Singer', admission.revision, undefined, ROOM_RULES_VERSION);
    const base = `${INTERNET_QUEUE_ORIGIN}/v1/relay/rooms/${room.roomId}/${room.generation}/guest/`;
    const call = async (operation: string, payload: unknown, modern = true) => {
      const response = await guestFetch(base + operation, { method: 'POST', body: JSON.stringify(payload),
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${joined.session}`,
          [GUEST_CATALOG_HEADER]: GUEST_CATALOG_WITH_SOURCES, [GUEST_SUBSCRIBED_CATALOG_HEADER]: '1',
          ...(modern ? { [GUEST_CATALOG_SOURCE_FILTER_HEADER]: '1' } : {}) }, signal: AbortSignal.timeout(5_000) });
      assert.equal(response.status, 200, operation);
      return response.json();
    };
    const snapshot = async () => parseGuestSnapshot(await call('snapshot', {}));
    assert.equal((await call('snapshot', {}, false)).catalogSourceFilter, undefined, 'legacy client must not receive the new field');
    const first = await snapshot();
    assert.equal(first.catalogSourceFilter, true);
    assert.deepEqual(first.subscribedSources, ['karafun', 'partytyme']);
    assert.doesNotMatch(JSON.stringify(first), /synthetic-session-key|private-fixture-file|private-fixture-folder/);

    if (backgroundPause) {
      // There are no guest requests for this interval. The host keeps its
      // relay poll alive independently, and the same bearer resumes the room.
      await new Promise(resolve => setTimeout(resolve, backgroundPause));
      const currentRoom = await lookupInternetSingerRoom(slug, loopback);
      assert.equal(currentRoom.online, true);
      assert.equal(currentRoom.generation, room.generation);
      const foreground = await snapshot();
      assert.equal(foreground.singerId, first.singerId);
      assert.equal(foreground.hostEpoch, first.hostEpoch);
    }

    // A separate long catalog request must not hold a later authenticated snapshot hostage.
    pendingSearch = call('catalog', { offset: 0, limit: 10, query: 'Midnight Slow', source: 'karaokenerds' });
    void pendingSearch.catch(() => {});
    await Promise.race([started, pendingSearch.then(() => { throw new Error('The slow source did not start.'); })]);
    assert.equal((await snapshot()).singerId, joined.singerId);
    assert.equal(host.status().state, 'online');
    finishSlow();
    await pendingSearch;

    // The failed Karaoke Nerds branch must leave otherwise available aggregate results usable.
    const aggregate = await call('catalog', { offset: 0, limit: 100, query: 'Midnight' });
    assert.ok(aggregate.items.some((song: { id: string }) => song.id === 'local-archive-0'));
    assert.ok(aggregate.items.some((song: { source: string }) => song.source === 'karafun'));
    assert.ok(aggregate.items.some((song: { source: string }) => song.source === 'partytyme'));
    const cases = [
      ['local', 'Midnight Archive 0', 'local-archive-0'],
      ['local', 'Midnight Drive', 'drive-recording'],
      ['local', 'Midnight Transfer', 'transfer-recording'],
      ['dropbox', 'Midnight Dropbox', 'dropbox-recording'],
      ['karafun', 'Midnight Premium', 'karafun:catalog:123'],
      ['partytyme', 'Midnight Party', 'partytyme:consumer:456'],
      ['youtube', 'Midnight Web', 'youtube:WebVideo123'],
      ['karaokenerds', 'Midnight Nerds', 'youtube:NerdVideo12'],
    ] as const;
    for (const [source, query, expected] of cases) {
      const page = parseGuestCatalog(await call('catalog', { offset: 0, limit: 10, query, source }), 0, 10);
      assert.ok(page.items.every(song => song.source === source), `Filtered ${source}`);
      const song = page.items.find(item => item.id === expected || item.recordingId === expected);
      assert.ok(song, `Missing ${source} result`);
      const current = await snapshot();
      const receipt = await call('request', { command: { commandId: randomUUID(), showId: current.showId, hostEpoch: current.hostEpoch,
        expectedRevision: current.revision, versionId: song.id } });
      assert.equal(receipt.ok, true, `Queue ${source}: ${JSON.stringify(receipt)}`);
    }
    assert.equal(store.load()!.requests.length, cases.length);
    assert.equal(store.load()!.playback, null);

    const paidSelection = parseGuestCatalog(await call('catalog', { offset: 0, limit: 10, query: 'Midnight Premium', source: 'karafun' }), 0, 10).items[0];
    // The search/session endpoint may continue to accept a subscription while
    // playback authorization has ceased to work. The same room must withdraw
    // that source and refuse a selection issued before the rejection.
    playbackRejected = true;
    await assert.rejects(account.requestMedia({ catalog: 'catalog', songId: '123' }), { code: 'playback-authorization' });
    assert.equal(account.status().state, 'connected');
    assert.equal(account.status().reauthenticationRequired, true);
    const authorizationLost = await snapshot();
    assert.ok(!authorizationLost.sources?.includes('karafun'));
    const denied = await call('request', { command: { commandId: randomUUID(), showId: authorizationLost.showId, hostEpoch: authorizationLost.hostEpoch,
      expectedRevision: authorizationLost.revision, versionId: paidSelection.id } });
    assert.equal(denied.ok, false);
    playbackRejected = false;
    assert.equal((await account.connect()).reauthenticationRequired, undefined);
    const authorizationRestored = await snapshot();
    assert.ok(authorizationRestored.subscribedSources?.includes('karafun'));
    assert.equal(authorizationRestored.singerId, first.singerId);
    assert.equal(store.load()!.requests.length, cases.length);

    await account.disconnect();
    plan = 'F';
    await account.connect();
    assert.equal(account.guestPremiumAvailable(), false);
    const revoked = await snapshot();
    assert.ok(!revoked.subscribedSources?.includes('karafun'));
    assert.ok(!revoked.sources?.includes('karafun'));
    const refused = await call('request', { command: { commandId: randomUUID(), showId: revoked.showId, hostEpoch: revoked.hostEpoch,
      expectedRevision: revoked.revision, versionId: paidSelection.id } });
    assert.equal(refused.ok, false, 'An old paid selection cannot be queued after entitlement loss');
    assert.equal(store.load()!.requests.length, cases.length);
  } finally {
    finishSlow();
    await pendingSearch?.catch(() => {});
    try { if (host.needsShutdownWait()) await host.stop(); } finally {
      await server.stop(); await account.disconnect(); store.close();
      const actual = await realpath(scratch);
      assert.equal(dirname(actual), await realpath(tmpdir()));
      assert.ok(basename(actual).startsWith('tpv-catalog-live-test-'));
      await rm(actual, { recursive: true, force: true });
    }
  }
});
