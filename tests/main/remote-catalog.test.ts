import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createInitialState, type ShowState } from '../../src/domain';
import { DEFAULT_SETTINGS } from '../../src/domain/settings';
import { GUEST_SUBSCRIBED_CATALOG_HEADER } from '../../src/domain/guest-sources';
import { GUEST_CATALOG_SOURCE_FILTER_HEADER } from '../../src/domain/guest-catalog-search';
import { projectGuestResponse } from '../../src/relay/protocol';
import { parseGuestCatalog, parseGuestSnapshot } from '../../src/remote/guest-response';
import { dispatchInternetGuestCallAsync } from '../../src/main/internet-queue-client';
import { LocalCommunityBrowser } from '../../src/main/karaokenerds-local-browser';
import { guestCatalogSong, guestKaraokeNerdsPage, RemoteCatalog, type RemoteCatalogProviders, type RemoteCatalogTrack } from '../../src/main/remote-catalog';
import { createGuestApiHandler } from '../../src/main/remote-guest-api';
import type { RemoteStageTelemetry } from '../../src/main/remote-queue';
import { RemoteRelayScope } from '../../src/main/remote-relay-scope';
import { Store } from '../../src/main/store';

const resumeSecret = () => randomBytes(32).toString('base64url');
const karaokeNerds: RemoteCatalogTrack = { title: 'Wonderwall', artist: 'Oasis', rating: 'unrated', discoveryOrigin: 'karaokenerds',
  metadata: { djCode: 'PVOL', brand: 'The Proper Volume', trackNumber: '0428', catalogNumber: 'PVOL-0428', uploadDate: '2025-05-18' },
  source: { provider: 'youtube', videoId: 'abcdefghijk', brandSlug: 'TPV' } };
const karaFun: RemoteCatalogTrack = { title: 'Wonderwall', artist: 'Oasis', rating: 'clean',
  source: { provider: 'karafun', catalog: 'catalog', songId: '178' } };
const partyTyme: RemoteCatalogTrack = { title: 'Wonderwall', artist: 'Oasis', rating: 'unrated',
  source: { provider: 'partytyme', catalog: 'consumer', videoId: '123' } };

function fixture(lookup?: RemoteCatalogProviders['search'], withYouTube = false, pageKaraokeNerds?: RemoteCatalogProviders['pageKaraokeNerds'],
  stageTelemetry?: RemoteStageTelemetry) {
  const store = new Store<ShowState>(':memory:'), settings = structuredClone(DEFAULT_SETTINGS);
  const initial = createInitialState('show-room', 'host-epoch');
  initial.versions.push({ id: 'local-song', title: 'Wonderwall', artist: 'Oasis', rating: 'clean' });
  store.save(initial);
  const sourceGenerations = { karaokenerds: 0, karafun: 0, partytyme: 0, youtube: 0 };
  const paid = { karafun: true, partytyme: true };
  let now = 1000;
  const remote = new RemoteCatalog({
    sources: () => (['local', 'karaokenerds', 'karafun', 'partytyme', 'youtube'] as const)
      .filter(source => settings.sourceVisibility[source] && (source !== 'youtube' || withYouTube) &&
        (source !== 'karafun' && source !== 'partytyme' || paid[source])),
    generation: source => String(sourceGenerations[source]),
    search: lookup ?? (async source => source === 'karaokenerds' ? [karaokeNerds] : source === 'karafun' ? [karaFun] : [partyTyme]),
    pageKaraokeNerds,
  }, () => now);
  const queue = store.openRemoteQueue(() => settings, () => {}, () => now, undefined, undefined, undefined, remote, stageTelemetry);
  const join = (name: string) => queue.join(queue.createInvitation(30000), randomUUID(), resumeSecret(), name, store.load()!.revision);
  const request = (session: string, versionId: string) => {
    const { showId, hostEpoch, revision } = queue.snapshot(session);
    return { commandId: randomUUID(), showId, hostEpoch, expectedRevision: revision, versionId };
  };
  return { queue, store, settings, sourceGenerations, paid, join, request, advance: (ms: number) => { now += ms; } };
}

test('authenticated room search returns private-library and exact public identities and rejects another guest’s selections', async () => {
  const f = fixture();
  try {
    const singer = f.join('Singer'), other = f.join('Other singer');
    const snapshot = parseGuestSnapshot(f.queue.snapshot(singer.session));
    assert.deepEqual(snapshot.sources, ['local', 'karaokenerds', 'karafun', 'partytyme']);
    assert.deepEqual(snapshot.catalog, [{ id: 'local-song', title: 'Wonderwall', artist: 'Oasis', source: 'local', metadata: { explicit: false } }]);
    await assert.rejects(f.queue.searchCatalog('invalid', 0, 50, 'Wonderwall'));
    const search = parseGuestCatalog(await f.queue.searchCatalog(singer.session, 0, 3, 'Wonderwall'), 0, 3);
    const next = parseGuestCatalog(await f.queue.searchCatalog(singer.session, search.nextOffset!, 3, 'Wonderwall'), 3, 3);
    assert.deepEqual([...search.items, ...next.items].map(({ source, recordingId }) => ({ source, recordingId })), [
      { source: 'local', recordingId: undefined }, { source: 'karaokenerds', recordingId: 'youtube:abcdefghijk' },
      { source: 'karafun', recordingId: 'karafun:catalog:178' }, { source: 'partytyme', recordingId: 'partytyme:consumer:123' },
    ]);
    const result = search.items[1];
    assert.deepEqual(result.metadata, karaokeNerds.metadata);
    assert.equal(f.queue.submit(other.session, f.request(other.session, result.id)).ok, false);
    assert.equal(f.store.load()!.versions.length, 1);
    const request = f.request(singer.session, result.id);
    const accepted = f.queue.submit(singer.session, request);
    assert.equal(accepted.ok, true);
    assert.deepEqual(f.queue.submit(singer.session, request), accepted);
    const state = f.store.load()!;
    assert.equal(state.versions.length, 2);
    assert.deepEqual(state.versions[1].source, karaokeNerds.source);
    assert.equal(state.requests.length, 1);
    assert.equal(state.requests[0].singerId, singer.singerId);
    assert.equal(state.requests[0].versionId, state.versions[1].id);
    assert.equal(parseGuestSnapshot(f.queue.snapshot(singer.session)).requests[0].title, 'Wonderwall');
    const deduplicated = await f.queue.searchCatalog(singer.session, 0, 50, 'Wonderwall');
    assert.equal(deduplicated.items.filter(item => item.recordingId === 'youtube:abcdefghijk').length, 1);
    assert.deepEqual(deduplicated.items.find(item => item.recordingId === 'youtube:abcdefghijk')?.metadata, karaokeNerds.metadata);
  } finally { f.store.close(); }
});

test('source-scoped requests search before paging and queue only available recordings from that source', async () => {
  const providerCalls: string[] = [], regularYouTube: RemoteCatalogTrack = { title: 'Wonderwall', artist: 'Oasis',
    rating: 'unrated', source: { provider: 'youtube', videoId: 'abcdefghijl' } };
  const f = fixture(async source => {
    providerCalls.push(source);
    return source === 'karafun' ? [karaFun] : source === 'partytyme' ? [partyTyme] : [regularYouTube];
  }, true, async () => { throw new Error('the unrelated community catalog is unavailable'); });
  try {
    const state = f.store.load()!;
    for (let index = 0; index < 60; index++) state.versions.push({
      id: 'library-' + index, title: 'Wonderwall ' + index, artist: 'Oasis', rating: 'clean',
    });
    f.store.save(state);
    const singer = f.join('Singer');
    assert.equal(parseGuestSnapshot(f.queue.snapshot(singer.session)).catalogSourceFilter, true);
    const library = await f.queue.searchCatalog(singer.session, 0, 10, 'Wonderwall', '', 'local');
    assert.equal(library.items.length, 10); assert.equal(library.nextOffset, 10);
    assert.ok(library.items.every(song => song.source === 'local'));
    assert.deepEqual(providerCalls, []);
    const paid = await f.queue.searchCatalog(singer.session, 0, 10, 'Wonderwall', '', 'karafun');
    assert.deepEqual(paid.items.map(song => song.source), ['karafun']);
    assert.deepEqual(providerCalls, ['karafun']);
    const youtube = await f.queue.searchCatalog(singer.session, 0, 10, 'Wonderwall', '', 'youtube');
    assert.deepEqual(youtube.items.map(song => song.source), ['youtube']);
    assert.deepEqual(providerCalls, ['karafun', 'youtube']);
    assert.equal(f.queue.submit(singer.session, f.request(singer.session, paid.items[0].id)).ok, true);
    assert.equal(f.store.load()!.versions.at(-1)?.source?.provider, 'karafun');
    f.paid.karafun = false;
    assert.deepEqual((await f.queue.searchCatalog(singer.session, 0, 10, 'Wonderwall', '', 'karafun')).items, []);
  } finally { f.store.close(); }
});

test('combined search returns available independent matches when Karaoke Nerds paging fails', async () => {
  let failures = 2;
  const f = fixture(async source => source === 'partytyme' ? [partyTyme] : [], false,
    async () => {
      if (failures-- > 0) throw new Error('private failure');
      return { tracks: [karaokeNerds], nextCursor: null };
    });
  try {
    const singer = f.join('Singer');
    const first = await f.queue.searchCatalog(singer.session, 0, 50, 'Wonderwall');
    assert.deepEqual(parseGuestCatalog(first, 0, 50).items.map(song => song.source), ['local', 'partytyme']);
    assert.equal(first.nextOffset, null);
    await assert.rejects(f.queue.searchCatalog(singer.session, 0, 50, 'Wonderwall', '', 'karaokenerds'));
    const recovered = await f.queue.searchCatalog(singer.session, 0, 50, 'Wonderwall', '', 'karaokenerds');
    assert.deepEqual(recovered.items.map(song => song.source), ['karaokenerds']);
  } finally { f.store.close(); }
});

test('the host library includes connected cloud and FTP recordings and Dropbox has an independent scope', async () => {
  const store = new Store<ShowState>(':memory:'), settings = structuredClone(DEFAULT_SETTINGS);
  const state = createInitialState('show-room', 'host-epoch');
  const hash = 'a'.repeat(64);
  for (const provider of ['google-drive', 'ftp'] as const) state.versions.push({
    id: 'remote-' + provider, title: 'Cloud Track', artist: 'Singer', rating: 'clean',
    source: { provider, libraryId: hash, fileId: hash, contentRevision: hash },
  });
  state.versions.push({ id: 'local-track', title: 'Cloud Track', artist: 'Singer', rating: 'clean' },
    { id: 'dropbox-track', title: 'Cloud Track', artist: 'Singer', rating: 'clean',
      source: { provider: 'dropbox', fileId: 'id:fixture-file', folderId: 'id:fixture-folder', accountScope: hash } });
  store.save(state);
  const remote = new RemoteCatalog({ sources: () => ['local', 'dropbox'], generation: () => '1',
    search: async () => { throw new Error('A host library query should not invoke a remote catalog.'); } }, () => 1000);
  const queue = store.openRemoteQueue(() => ({ ...settings, versionAvailable: () => true }), () => {}, () => 1000,
    undefined, undefined, undefined, remote);
  try {
    const singer = queue.join(queue.createInvitation(30000), randomUUID(), resumeSecret(), 'Singer', state.revision);
    const local = await queue.searchCatalog(singer.session, 0, 50, 'Cloud Track', '', 'local');
    assert.deepEqual(local.items.map(song => song.id).sort(), ['local-track', 'remote-ftp', 'remote-google-drive']);
    const dropbox = await queue.searchCatalog(singer.session, 0, 50, 'Cloud Track', '', 'dropbox');
    assert.deepEqual(dropbox.items.map(song => song.id), ['dropbox-track']);
    const aggregateVersion = queue.snapshot(singer.session).catalogVersion;
    const firstBrowse = queue.catalog(singer.session, 0, 1, '', '', 'local');
    const dropboxBrowse = queue.catalog(singer.session, 0, 1, '', '', 'dropbox');
    assert.ok(firstBrowse.catalogVersion); assert.ok(dropboxBrowse.catalogVersion);
    assert.notEqual(firstBrowse.catalogVersion, aggregateVersion);
    assert.notEqual(firstBrowse.catalogVersion, dropboxBrowse.catalogVersion);
    assert.equal(queue.catalog(singer.session, 1, 1, '', '', 'local').catalogVersion, firstBrowse.catalogVersion);
    assert.equal(queue.snapshot(singer.session).catalogVersion, aggregateVersion);
    assert.doesNotMatch(JSON.stringify([...local.items, ...dropbox.items]), /fixture-file|fixture-folder|libraryId|fileId|accountScope|contentRevision/);
    for (const song of [...local.items, ...dropbox.items]) {
      const { showId, hostEpoch, revision } = queue.snapshot(singer.session);
      settings.maxFutureRequestsPerSinger = 10;
      assert.equal(queue.submit(singer.session, { showId, hostEpoch, expectedRevision: revision, commandId: randomUUID(), versionId: song.id }).ok, true);
    }
    settings.sourceVisibility.ftp = false;
    assert.ok(!(await queue.searchCatalog(singer.session, 0, 50, 'Cloud Track', '', 'local')).items.some(song => song.id === 'remote-ftp'));
  } finally { store.close(); }
});

test('host imports project catalog codes and supported detail fields without exposing their private captured fields', () => {
  const version = { id: 'local-song', title: 'Popular', artist: 'Nada Surf', rating: 'clean' as const, djCode: 'PVOL-0428',
    releaseDate: '2026-07-01', localAddedDate: '2026-07-03', metadataFields: [{ name: 'Filename', value: '/private/library/track.mp4' }] };
  const song = guestCatalogSong(version, { durationSeconds: 220, bpm: 157, musicalKey: 'G major' });
  assert.deepEqual(song.metadata, {
    djCode: 'PVOL', brand: 'The Proper Volume', trackNumber: '0428', catalogNumber: 'PVOL-0428',
    durationSeconds: 220, bpm: 157, musicalKey: 'G major', dateAdded: '2026-07-03', releaseDate: '2026-07-01', explicit: false,
  });
  assert.ok(!JSON.stringify(song).includes('/private/'));
});

test('TPV Kit stays a requestable Filesystem song and advertises its native adjustment limit', () => {
  const f = fixture();
  try {
    const state = f.store.load()!;
    state.versions.push({ id: 'local-kit', title: 'Signal Check', artist: 'Fixture Studio', rating: 'clean',
      localFormat: 'tpvkit', localDurationSeconds: 32 });
    f.store.save(state);
    const singer = f.join('Singer');
    const page = f.queue.catalog(singer.session, 0, 50, '', '', 'local');
    const projected = parseGuestCatalog(projectGuestResponse('catalog', 200, page)?.body, 0, 50);
    const kit = projected.items.find(song => song.id === 'local-kit');
    assert.equal(kit?.source, 'local');
    assert.equal(kit?.metadata?.durationSeconds, 32);
    assert.equal(kit?.metadata?.requestAdjustmentsUnavailable, true);
    assert.equal(f.queue.submit(singer.session, { ...f.request(singer.session, 'local-kit'), adjustments: { key: 2 } }).ok, false);
    assert.equal(f.queue.submit(singer.session, f.request(singer.session, 'local-kit')).ok, true);
  } finally { f.store.close(); }
});

test('legacy imported names cannot invalidate an entire guest snapshot or catalog page', async () => {
  const f = fixture();
  try {
    const state = f.store.load()!;
    const title = 'Wonderwall\x00\ufffd ' + 'T'.repeat(600), artist = 'Oasis\nGuest';
    state.versions.push({ id: 'legacy-song', title, artist, rating: 'clean' },
      { id: 'short', title: 'Unqueueable legacy identity', artist: '', rating: 'clean' });
    f.store.save(state);
    const singer = f.join('Singer');
    const malformed = f.store.load()!, malformedSinger = malformed.singers.find(row => row.id === singer.singerId)!;
    malformedSinger.name = '\ufffd\x00';
    f.store.save(malformed);
    const snapshot = parseGuestSnapshot(projectGuestResponse('snapshot', 200, f.queue.snapshot(singer.session))?.body);
    assert.equal(snapshot.singerName, 'Singer');
    assert.equal(f.store.load()!.singers.find(row => row.id === singer.singerId)?.name, '\ufffd\x00');
    const item = snapshot.catalog.find(song => song.id === 'legacy-song')!;
    assert.ok(item.title.startsWith('Wonderwall'));
    assert.equal(item.title.length, 500);
    assert.equal(item.artist, 'Oasis Guest');
    assert.equal(snapshot.catalog.some(song => song.id === 'short'), false);
    const page = await f.queue.searchCatalog(singer.session, 0, 50, 'Wonderwall', '', 'local');
    assert.equal(parseGuestCatalog(page, 0, 50).items.find(song => song.id === item.id)?.title, item.title);
    assert.equal(f.queue.submit(singer.session, f.request(singer.session, item.id)).ok, true);
    assert.equal(f.store.load()!.versions.find(version => version.id === item.id)?.title, title);
  } finally { f.store.close(); }
});

test('losing the paid entitlement hides catalog rows and rejects new requests without hiding a committed performance', async () => {
  const f = fixture(undefined, false, undefined, () => ({
    timeline: { generation: 'fixture-generation', position: 12, duration: 180, seekable: true, seeking: false },
    preparingVersionIds: new Set(),
  }));
  try {
    const guest = f.join('Singer');
    const state = f.store.load()!;
    f.store.save({ ...state, versions: [...state.versions, {
      ...partyTyme, id: 'saved-party-tyme', source: { provider: 'partytyme', catalog: 'consumer', videoId: '124' },
    }] });
    const eligible = f.queue.snapshot(guest.session);
    assert.deepEqual(eligible.subscribedSources, ['karafun', 'partytyme']);
    assert.ok(eligible.catalog.some(song => song.id === 'saved-party-tyme'));
    const search = await f.queue.searchCatalog(guest.session, 0, 50, 'Wonderwall');
    const cached = search.items.find(song => song.recordingId === 'partytyme:consumer:123')!;
    assert.ok(cached);
    assert.equal(f.queue.submit(guest.session, f.request(guest.session, 'saved-party-tyme')).ok, true);
    const committed = f.store.load()!;
    const performance = committed.requests[0];
    performance.status = 'playing';
    committed.playback = { requestId: performance.id, generationId: 'fixture-generation', status: 'playing' };
    f.store.save(committed);

    f.paid.partytyme = false;
    f.paid.karafun = false;
    const restricted = f.queue.snapshot(guest.session);
    assert.deepEqual(restricted.subscribedSources, []);
    assert.deepEqual(restricted.sources, ['local', 'karaokenerds']);
    assert.ok(restricted.catalog.every(song => song.source !== 'partytyme' && song.source !== 'karafun'));
    assert.equal(restricted.stage?.nowPlaying?.title, 'Wonderwall');
    assert.deepEqual(restricted.requests, [{ id: performance.id, versionId: 'saved-party-tyme', status: 'playing',
      title: 'Wonderwall', artist: 'Oasis' }]);
    assert.deepEqual((await f.queue.searchCatalog(guest.session, 0, 50, 'Wonderwall')).items.map(song => song.source), ['local', 'karaokenerds']);
    assert.equal(f.queue.catalogItem(guest.session, 'saved-party-tyme'), null);
    for (const versionId of ['saved-party-tyme', cached.id]) {
      assert.equal(f.queue.submit(guest.session, f.request(guest.session, versionId)).ok, false);
    }
    assert.equal(f.store.load()!.requests.length, 1);
  } finally { f.store.close(); }
});

test('account generation, host flags, show policy and singer limits are enforced at request time', async () => {
  const f = fixture();
  try {
    const singer = f.join('Singer');
    const result = async (source: 'karafun' | 'partytyme' | 'karaokenerds') =>
      (await f.queue.searchCatalog(singer.session, 0, 50, 'Wonderwall')).items.find(song => song.source === source)!;
    const staleKaraFun = await result('karafun');
    f.sourceGenerations.karafun++;
    assert.equal(f.queue.submit(singer.session, f.request(singer.session, staleKaraFun.id)).ok, false);
    const stalePartyTyme = await result('partytyme');
    f.settings.sourceVisibility.partytyme = false;
    assert.equal(f.queue.submit(singer.session, f.request(singer.session, stalePartyTyme.id)).ok, false);
    assert.equal(await result('partytyme'), undefined);
    assert.ok(!f.queue.snapshot(singer.session).sources?.includes('partytyme'));
    const staleKaraokeNerds = await result('karaokenerds');
    const state = f.store.load()!;
    f.store.save({ ...state, policy: { ...state.policy, ageRestricted: true } });
    assert.equal(f.queue.submit(singer.session, f.request(singer.session, staleKaraokeNerds.id)).ok, false);
    assert.equal(await result('karaokenerds'), undefined);
    f.settings.maxFutureRequestsPerSinger = 1;
    assert.equal(f.queue.submit(singer.session, f.request(singer.session, 'local-song')).ok, true);
    const freshKaraFun = await result('karafun');
    const rejected = f.queue.submit(singer.session, f.request(singer.session, freshKaraFun.id));
    assert.equal(rejected.ok, false);
    if (!rejected.ok) assert.equal(rejected.code, 'LIMIT');
    assert.equal(f.store.load()!.versions.length, 1, 'a rejected request must not add a recording');
    const expiring = await result('karafun');
    f.advance(601_000);
    assert.equal(f.queue.submit(singer.session, f.request(singer.session, expiring.id)).ok, false);
  } finally { f.store.close(); }
});

test('the internet relay preserves authorized search results and provider failures stay private', async () => {
  const f = fixture(async source => {
    if (source === 'partytyme') throw new Error('private account failure');
    return [source === 'karafun' ? karaFun : karaokeNerds];
  });
  try {
    const scope = new RemoteRelayScope(f.queue), invitation = scope.createInvitation(30000);
    const guest = scope.authority.join(invitation, randomUUID(), resumeSecret(), 'Singer', 0);
    const call = { requestId: randomUUID(), operation: 'catalog', payload: { offset: 0, limit: 50, query: 'Wonderwall' }, session: guest.session };
    const response = await dispatchInternetGuestCallAsync(scope.authority, call, () => invitation);
    assert.equal(response.status, 200);
    const relayed = parseGuestCatalog(projectGuestResponse('catalog', response.status, response.body)?.body, 0, 50);
    assert.deepEqual(relayed.items.map(song => song.source), ['local', 'karaokenerds', 'karafun']);
    const scoped = await dispatchInternetGuestCallAsync(scope.authority, { ...call, requestId: randomUUID(), payload: { ...call.payload, source: 'karafun' } }, () => invitation);
    assert.equal(scoped.status, 200);
    assert.deepEqual(parseGuestCatalog(projectGuestResponse('catalog', scoped.status, scoped.body)?.body, 0, 50).items.map(song => song.source), ['karafun']);
    assert.doesNotMatch(JSON.stringify(response.body), /private account failure|brandSlug|session/);
    scope.close();
    assert.equal((await dispatchInternetGuestCallAsync(scope.authority, call, () => invitation)).status, 400);
  } finally { f.store.close(); }
});

test('the direct room HTTP handler uses external search and rejects a missing guest session', async () => {
  let providerCalls = 0;
  const f = fixture(async source => {
    providerCalls++;
    return source === 'karaokenerds' ? [karaokeNerds] : [];
  });
  const handler = createGuestApiHandler(f.queue);
  const server = createServer((req, res) => { void handler(req, res); });
  try {
    const guest = f.join('Local singer');
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    assert.ok(address && typeof address === 'object');
    const post = (session?: string, source?: string) => fetch(`http://127.0.0.1:${address.port}/api/v1/catalog`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(session ? { Authorization: `Bearer ${session}` } : {}) },
      body: JSON.stringify({ offset: 0, limit: 50, query: 'Wonderwall', ...(source ? { source } : {}) }),
    });
    assert.equal((await post()).status, 400);
    assert.equal(providerCalls, 0);
    const response = await post(guest.session);
    assert.equal(response.status, 200);
    const result = parseGuestCatalog(await response.json(), 0, 50);
    assert.deepEqual(result.items.map(song => song.source), ['local', 'karaokenerds']);
    const scoped = await post(guest.session, 'local');
    assert.equal(scoped.status, 200);
    assert.deepEqual(parseGuestCatalog(await scoped.json(), 0, 50).items.map(song => song.source), ['local']);
    assert.equal((await post(guest.session, 'invalid')).status, 400);
    const snapshot = (negotiated: boolean) => fetch(`http://127.0.0.1:${address.port}/api/v1/snapshot`, {
      method: 'POST', body: '{}',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${guest.session}`,
        ...(negotiated ? { [GUEST_SUBSCRIBED_CATALOG_HEADER]: '1', [GUEST_CATALOG_SOURCE_FILTER_HEADER]: '1' } : {}) },
    }).then(response => response.json());
    assert.equal(Object.hasOwn(await snapshot(false), 'subscribedSources'), false);
    assert.equal(Object.hasOwn(await snapshot(false), 'catalogSourceFilter'), false);
    assert.deepEqual((await snapshot(true)).subscribedSources, ['karafun', 'partytyme']);
    assert.equal((await snapshot(true)).catalogSourceFilter, true);
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
    f.store.close();
  }
});

test('in-flight lookup cannot restore a source after a host reconnects or disables it', async () => {
  let release = () => {};
  const blocked = new Promise<void>(resolve => { release = resolve; });
  const f = fixture(async source => {
    if (source === 'karaokenerds') { await blocked; return [karaokeNerds]; }
    if (source === 'karafun') { await blocked; return [karaFun]; }
    return [partyTyme];
  });
  try {
    const singer = f.join('Singer');
    const search = f.queue.searchCatalog(singer.session, 0, 50, 'Wonderwall');
    f.sourceGenerations.karafun++;
    f.settings.sourceVisibility.karaokenerds = false;
    release();
    assert.deepEqual((await search).items.map(song => song.source), ['local', 'partytyme']);
  } finally { f.store.close(); }
});

test('room search uses desktop song matching to keep generic YouTube as fallback', async () => {
  const regularYouTube: RemoteCatalogTrack = { title: 'Wonderwall', artist: 'Oasis', rating: 'unrated',
    source: { provider: 'youtube', videoId: 'abcdefghijl' } };
  const reverseGuess: RemoteCatalogTrack = { title: 'Oasis', artist: 'Wonderwall', rating: 'unrated', reverseTitleGuess: true,
    source: { provider: 'youtube', videoId: 'abcdefghijm' } };
  const uniqueYouTube: RemoteCatalogTrack = { title: 'Wonderwall Live', artist: 'Oasis', rating: 'unrated',
    source: { provider: 'youtube', videoId: 'abcdefghijn' } };
  const f = fixture(async source => source === 'karaokenerds' ? [karaokeNerds] :
    source === 'youtube' ? [regularYouTube, reverseGuess, uniqueYouTube] : [], true);
  try {
    const state = f.store.load()!;
    state.versions.push({ id: 'saved-youtube', title: 'Wonderwall!', artist: 'Oasis', rating: 'unrated',
      source: { provider: 'youtube', videoId: 'abcdefghijo' } });
    f.store.save(state);
    const singer = f.join('Singer');
    const response = await f.queue.searchCatalog(singer.session, 0, 50, 'Wonderwall');
    assert.deepEqual(response.items.map(song => [song.title, song.source]), [
      ['Wonderwall', 'local'], ['Wonderwall', 'karaokenerds'], ['Wonderwall Live', 'youtube'],
    ]);
    assert.ok(f.store.load()!.versions.some(version => version.id === 'saved-youtube'), 'filtering leaves the library recording intact');
  } finally { f.store.close(); }
});

test('an absent local Karaoke Nerds catalog leaves saved and other provider matches searchable', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'booth-guest-catalog-'));
  const browser = new LocalCommunityBrowser(join(directory, 'community.sqlite'));
  const youtube: RemoteCatalogTrack = { title: 'Wonderwall Live', artist: 'Oasis', rating: 'unrated',
    source: { provider: 'youtube', videoId: 'abcdefghijk' } };
  const f = fixture(async source => source === 'partytyme' ? [partyTyme] : source === 'youtube' ? [youtube] : [], true,
    async (query, cursor) => guestKaraokeNerdsPage(browser.search(query, cursor), cursor));
  f.settings.sharedCatalogEnabled = false;
  const scope = new RemoteRelayScope(f.queue);
  try {
    const invitation = scope.createInvitation(30000);
    const guest = scope.authority.join(invitation, randomUUID(), resumeSecret(), 'Singer', 0);
    assert.ok(scope.authority.snapshot(guest.session).sources?.includes('karaokenerds'));
    const catalog = (offset: number) => dispatchInternetGuestCallAsync(scope.authority, {
      requestId: randomUUID(), operation: 'catalog', session: guest.session,
      payload: { query: 'Wonderwall', offset, limit: 2 },
    }, () => invitation);
    const first = await catalog(0);
    assert.equal(first.status, 200);
    const parsedFirst = parseGuestCatalog(projectGuestResponse('catalog', first.status, first.body)?.body, 0, 2);
    assert.deepEqual(parsedFirst.items.map(song => song.source), ['local', 'partytyme']);
    assert.equal(parsedFirst.nextOffset, 2);
    const last = await catalog(2);
    assert.equal(last.status, 200);
    const parsedLast = parseGuestCatalog(projectGuestResponse('catalog', last.status, last.body)?.body, 2, 2);
    assert.deepEqual(parsedLast.items.map(song => song.source), ['youtube']);
    assert.equal(parsedLast.nextOffset, null);
    const missing = browser.search('Wonderwall');
    assert.equal(missing.status, 'missing');
    assert.throws(() => guestKaraokeNerdsPage(missing, 'local-previous-page'), /Karaoke Nerds search is unavailable/);
    assert.throws(() => guestKaraokeNerdsPage({ status: 'timed-out', tracks: [], limited: false, lastSuccess: null }, null),
      /Karaoke Nerds search is unavailable/);
  } finally {
    scope.close();
    f.store.close();
    browser.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

const pagedTrack = (index: number): RemoteCatalogTrack => ({
  title: `Wonderwall Version ${index}`, artist: 'Oasis', rating: 'unrated', discoveryOrigin: 'karaokenerds',
  source: { provider: 'youtube', videoId: `paged${String(index).padStart(6, '0')}` },
});

test('connected search pages every Karaoke Nerds match and suppresses late YouTube duplicates', async () => {
  const directRows = Array.from({ length: 141 }, (_unused, index) => pagedTrack(index));
  const fallback: RemoteCatalogTrack = { title: 'Wonderwall Version 140', artist: 'Oasis', rating: 'unrated', source: { provider: 'youtube', videoId: 'abcdefghijk' } };
  const unique: RemoteCatalogTrack = { ...fallback, title: 'Wonderwall Live', source: { provider: 'youtube', videoId: 'abcdefghijl' } };
  const cursors: (string | null)[] = [];
  const f = fixture(async source => source === 'youtube' ? [fallback, unique] : [],
    true, async (query, cursor) => {
      assert.equal(query, 'Wonderwall');
      cursors.push(cursor);
      const index = cursor ? Number(cursor) : 0;
      return { tracks: directRows.slice(index, index + 50), nextCursor: index + 50 < directRows.length ? String(index + 50) : null };
    });
  try {
    const show = f.store.load()!;
    // This already-queued recording should preserve its library identity
    // without consuming two spots in the combined search results.
    show.versions.push({ id: 'cached-community', ...pagedTrack(50) });
    f.store.save(show);
    const singer = f.join('Singer'), other = f.join('Other singer');
    await assert.rejects(f.queue.searchCatalog(singer.session, 1000000, 50, 'Wonderwall'));
    assert.deepEqual(cursors, []);
    const first = parseGuestCatalog(await f.queue.searchCatalog(singer.session, 0, 50, 'Wonderwall'), 0, 50);
    assert.equal(first.nextOffset, 50);
    assert.deepEqual(cursors, [null]);
    await assert.rejects(f.queue.searchCatalog(other.session, 50, 50, 'Wonderwall'));
    const second = parseGuestCatalog(await f.queue.searchCatalog(singer.session, 50, 50, 'Wonderwall'), 50, 50);
    assert.equal(second.nextOffset, 100);
    assert.deepEqual(await f.queue.searchCatalog(singer.session, 50, 50, 'Wonderwall'), second);
    assert.deepEqual(cursors, [null, '50']);
    const third = parseGuestCatalog(await f.queue.searchCatalog(singer.session, 100, 50, 'Wonderwall'), 100, 50);
    const visible = [...first.items, ...second.items, ...third.items];
    assert.equal(third.nextOffset, null);
    assert.equal(visible.filter(row => row.source === 'karaokenerds').length, 141);
    assert.equal(new Set(visible.map(row => row.recordingId ?? row.id)).size, visible.length);
    assert.deepEqual(visible.filter(row => row.source === 'youtube').map(row => row.title), ['Wonderwall Live']);
    assert.deepEqual(cursors, [null, '50', '100']);
    const late = third.items.find(row => row.title === 'Wonderwall Version 140' && row.source === 'karaokenerds')!;
    assert.equal(f.queue.submit(other.session, f.request(other.session, late.id)).ok, false);
    assert.equal(f.queue.submit(singer.session, f.request(singer.session, late.id)).ok, true);
    assert.equal(f.queue.snapshot(singer.session).requests[0].title, 'Wonderwall Version 140');
  } finally { f.store.close(); }
});

test('paging resumes after a temporary failure and rejects data after the host disables its source', async () => {
  const positions: (string | null)[] = [];
  let interrupts = 1;
  const f = fixture(async () => [], false, async (_query, cursor) => {
    positions.push(cursor);
    if (cursor === null) return { tracks: [pagedTrack(0)], nextCursor: '1' };
    if (interrupts-- > 0) throw new Error('Temporary provider failure');
    return { tracks: [pagedTrack(1), pagedTrack(2), pagedTrack(3)], nextCursor: '4' };
  });
  try {
    const singer = f.join('Singer');
    await assert.rejects(f.queue.searchCatalog(singer.session, 0, 2, 'Wonderwall', '', 'karaokenerds'));
    const first = await f.queue.searchCatalog(singer.session, 0, 2, 'Wonderwall', '', 'karaokenerds');
    assert.equal(first.nextOffset, 2);
    assert.deepEqual(first.items.map(row => row.title), ['Wonderwall Version 0', 'Wonderwall Version 1']);
    assert.deepEqual(positions, [null, '1', '1']);
    f.settings.sourceVisibility.karaokenerds = false;
    await assert.rejects(f.queue.searchCatalog(singer.session, 2, 2, 'Wonderwall', '', 'karaokenerds'));
    const disabled = await f.queue.searchCatalog(singer.session, 0, 2, 'Wonderwall');
    assert.deepEqual(disabled.items.map(row => row.source), ['local']);
    assert.deepEqual(positions, [null, '1', '1']);
  } finally { f.store.close(); }
});

test('the next catalog page returns the latest revision after changes to the show', async () => {
  let calls = 0;
  const f = fixture(async () => [], false, async () => {
    calls++;
    return { tracks: [pagedTrack(0), pagedTrack(1)], nextCursor: '2' };
  });
  try {
    const singer = f.join('Singer');
    const first = await f.queue.searchCatalog(singer.session, 0, 2, 'Wonderwall');
    f.join('New singer');
    const changed = await f.queue.searchCatalog(singer.session, 2, 2, 'Wonderwall');
    assert.equal(changed.revision, first.revision + 1);
    assert.deepEqual(changed.items, []);
    assert.equal(changed.nextOffset, null);
    assert.equal(calls, 1);
  } finally { f.store.close(); }
});


test('Singa is never a declared guest catalog source and saved metadata does not include its browser URL', () => {
  const remote = new RemoteCatalog({ sources: () => ['local', 'singa', 'karaokenerds'],
    generation: () => '1', search: async () => [] }, () => 1000);
  assert.deepEqual(remote.sources(), ['local', 'karaokenerds']);
  const version = { id: 'singa-song-1', title: 'Song', artist: 'Artist', rating: 'unrated' as const,
    source: { provider: 'singa' as const, songUrl: 'https://singa.com/artists/artist/song/Ab12/' } };
  const song = remote.savedSong(version);
  assert.equal(song.source, undefined);
  assert.equal(song.recordingId, undefined);
  assert.doesNotMatch(JSON.stringify(song), /singa\.com|songUrl|Ab12/);
});
