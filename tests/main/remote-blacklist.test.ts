import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { createInitialState, type ShowState } from '../../src/domain';
import { parseSettings } from '../../src/domain/settings';
import { ROOM_RULES_VERSION } from '../../src/domain/room-rules';
import { RemoteAuthorityCoordinator } from '../../src/main/remote-authority-coordinator';
import { createGuestApiHandler } from '../../src/main/remote-guest-api';
import { RemoteRelayScope } from '../../src/main/remote-relay-scope';
import { Store } from '../../src/main/store';

const secret = () => randomBytes(32).toString('base64url');
async function http(authority: Parameters<typeof createGuestApiHandler>[0]) {
  const handler = createGuestApiHandler(authority), server = createServer((request, response) => { void handler(request, response); });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address(); assert.ok(address && typeof address === 'object');
  const origin = `http://127.0.0.1:${address.port}`;
  return { post: async (path: string, value: unknown, session: string) => {
    const response = await fetch(origin + path, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session}` }, body: JSON.stringify(value) });
    assert.equal(response.status, 200); return response.json();
  }, close: async () => { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); } };
}

test('LAN HTTP and relay authority hide blacklisted metadata and reject stale guest requests without sticky exclusions', async () => {
  const store = new Store<ShowState>(':memory:'); let lan: Awaited<ReturnType<typeof http>> | undefined, internet: typeof lan;
  let relay: RemoteRelayScope | undefined;
  try {
    let state = createInitialState('show-00001', 'epoch-0001');
    state.versions.push({ id: 'version-first', artist: 'Nada Surf', title: 'Amateur', rating: 'clean' },
      { id: 'version-second', artist: 'NADA SURF', title: 'AMATEUR', rating: 'clean' },
      { id: 'version-other', artist: 'Other Artist', title: 'Amateur', rating: 'clean' }); store.save(state);
    const settings = parseSettings({}), originalPolicy = structuredClone(state.policy);
    const coordinator = new RemoteAuthorityCoordinator(store, () => settings, value => { state = value; });
    const queue = coordinator.getAuthority();
    const lanGuest = queue.join(queue.createInvitation(60_000), 'lan-join-0001', secret(), 'LAN Singer', state.revision);
    relay = new RemoteRelayScope(queue);
    const relayGuest = relay.authority.join(relay.createInvitation(60_000), 'relay-join-0001', secret(), 'Remote Singer', state.revision,
      undefined, { roomRulesVersion: ROOM_RULES_VERSION });
    lan = await http(queue); internet = await http(relay.authority);
    const before = queue.snapshot(lanGuest.session), oldRequest = { commandId: 'old-request-0001', showId: before.showId,
      hostEpoch: before.hostEpoch, expectedRevision: before.revision, versionId: 'version-first' };
    assert.equal((await lan.post('/api/v1/request', { command: oldRequest }, lanGuest.session)).ok, true);
    settings.artistBlacklist = ['Nada Surf'];
    for (const [api, guest, authority] of [[lan, lanGuest, queue], [internet, relayGuest, relay.authority]] as const) {
      const projection = await api.post('/api/v1/snapshot', {}, guest.session);
      assert.deepEqual(projection.catalog.map((version: { id: string }) => version.id), ['version-other']);
      assert.deepEqual((await api.post('/api/v1/catalog', { offset: 0, limit: 50, query: 'Nada' }, guest.session)).items, []);
      assert.deepEqual((await api.post('/api/v1/catalog', { offset: 0, limit: 50, query: 'other amateur' }, guest.session)).items.map((version: {id:string}) => version.id), ['version-other']);
      assert.deepEqual(projection.requests, []);
      if ('catalogItem' in authority) {
        assert.equal(authority.catalogItem(guest.session, 'version-first'), null);
        assert.equal(authority.catalogItem(guest.session, 'version-second'), null);
      }
      const command = { commandId: 'blocked-request-1', showId: projection.showId, hostEpoch: projection.hostEpoch,
        expectedRevision: projection.revision, versionId: 'version-second' };
      const outcome = await api.post('/api/v1/request', { command }, guest.session);
      assert.equal(outcome.ok, false); assert.equal(outcome.code, 'NOT_AVAILABLE');
      assert.doesNotMatch(JSON.stringify(outcome), /Nada|Amateur|private|token/i);
      const missing = await api.post('/api/v1/missing-request', { command: { commandId: 'blocked-missing-1', title: 'Another Song', artist: 'Nada Surf' } }, guest.session);
      assert.equal(missing.ok, false); assert.equal(missing.code, 'NOT_AVAILABLE');
    }
    assert.equal(state.requests.length, 1, 'The existing request is retained without accepting a new blocked request.');
    assert.deepEqual(store.missingSongRequests(), []); assert.deepEqual(store.load()!.policy, originalPolicy);
    // Prior acknowledgments stay immutable; retrying one never creates another request.
    assert.equal((await lan.post('/api/v1/request', { command: oldRequest }, lanGuest.session)).ok, true);
    assert.equal(state.requests.length, 1);
    settings.artistBlacklist = [];
    const unblocked = await lan.post('/api/v1/snapshot', {}, lanGuest.session);
    assert.equal(unblocked.catalog.length, 3); assert.equal(unblocked.requests.length, 1);
    assert.equal((await lan.post('/api/v1/request', { command: { commandId: 'new-unblocked-01', showId: unblocked.showId,
      hostEpoch: unblocked.hostEpoch, expectedRevision: unblocked.revision, versionId: 'version-second' } }, lanGuest.session)).ok, true);
    assert.deepEqual(store.load()!.policy, originalPolicy);
  } finally { if (lan) await lan.close(); if (internet) await internet.close(); relay?.close(); store.close(); }
});

test('LAN and relay catalog retire a replaced DJ recording while the original request stays visible', async () => {
  const store = new Store<ShowState>(':memory:');
  let lan: Awaited<ReturnType<typeof http>> | undefined, internet: typeof lan;
  let relay: RemoteRelayScope | undefined;
  try {
    let state = createInitialState('show-00001', 'epoch-0001');
    const song = { artist: 'Synthetic Artist', title: 'Testing Tonight', rating: 'clean' as const };
    state.versions.push({ ...song, id: 'version-first' }, { ...song, id: 'version-other', djCode: 'ALT-002' });
    store.save(state);
    const settings = parseSettings({}), filenames = { 'version-first': 'PVOL-0127 - Synthetic Artist - Testing Tonight.mp4',
      'version-current': 'PVOL-0275 - Synthetic Artist - Testing Tonight.mp4' };
    const coordinator = new RemoteAuthorityCoordinator(store, () => ({ ...settings, recordingFilenames: () => filenames }), value => { state = value; });
    const queue = coordinator.getAuthority();
    const lanGuest = queue.join(queue.createInvitation(60_000), 'lan-join-0001', secret(), 'LAN Singer', state.revision);
    relay = new RemoteRelayScope(queue);
    const relayGuest = relay.authority.join(relay.createInvitation(60_000), 'relay-join-0001', secret(), 'Remote Singer', state.revision,
      undefined, { roomRulesVersion: ROOM_RULES_VERSION });
    lan = await http(queue); internet = await http(relay.authority);
    const before = queue.snapshot(lanGuest.session);
    const original = { commandId: 'old-request-0001', showId: before.showId, hostEpoch: before.hostEpoch,
      expectedRevision: before.revision, versionId: 'version-first' };
    assert.equal((await lan.post('/api/v1/request', { command: original }, lanGuest.session)).ok, true);
    state.versions.push({ ...song, id: 'version-current' }); state.revision++; store.save(state);
    assert.equal(queue.catalogItem(lanGuest.session, 'version-first'), null);
    assert.equal(queue.snapshot(lanGuest.session).requests[0].versionId, 'version-first');
    for (const [api, guest] of [[lan, lanGuest], [internet, relayGuest]] as const) {
      const projection = await api.post('/api/v1/snapshot', {}, guest.session);
      assert.deepEqual(projection.catalog.map((entry: { id: string }) => entry.id).sort(), ['version-current', 'version-other']);
      const matches = await api.post('/api/v1/catalog', { offset: 0, limit: 50, query: 'Testing Tonight' }, guest.session);
      assert.deepEqual(matches.items.map((entry: { id: string }) => entry.id).sort(), ['version-current', 'version-other']);
      const rejected = await api.post('/api/v1/request', { command: { ...original, commandId: 'stale-request-0002',
        expectedRevision: projection.revision } }, guest.session);
      assert.equal(rejected.ok, false); assert.equal(rejected.code, 'NOT_AVAILABLE');
      assert.match(rejected.message, /newer version/);
    }
    assert.equal((await lan.post('/api/v1/request', { command: original }, lanGuest.session)).ok, true);
    assert.equal(state.requests.length, 1);
    state.policy.excludeVersionIds.push('version-current'); state.revision++; store.save(state);
    assert.deepEqual(queue.catalog(lanGuest.session).items.map(item => item.id), ['version-other']);
    state.policy.excludeVersionIds = []; state.revision++; store.save(state);
    const current = { ...original, commandId: 'current-request-01', expectedRevision: state.revision, versionId: 'version-current' };
    assert.equal((await internet.post('/api/v1/request', { command: current }, relayGuest.session)).ok, true);
    assert.equal(state.requests.at(-1)?.versionId, 'version-current');
  } finally { if (lan) await lan.close(); if (internet) await internet.close(); relay?.close(); store.close(); }
});
