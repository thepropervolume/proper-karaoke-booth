import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { ROOM_RULES_VERSION } from '../../src/domain/room-rules';
import { createInitialState, type ShowState } from '../../src/domain';
import { DEFAULT_SETTINGS } from '../../src/domain/settings';
import { RemoteAuthorityCoordinator } from '../../src/main/remote-authority-coordinator';
import { RemoteCatalog, type RemoteCatalogTrack } from '../../src/main/remote-catalog';
import { RemoteRelayScope } from '../../src/main/remote-relay-scope';
import { Store } from '../../src/main/store';

const recording: RemoteCatalogTrack = { title: 'Track', artist: 'Artist', rating: 'clean', discoveryOrigin: 'karaokenerds',
  source: { provider: 'youtube', videoId: 'abcdefghijk', brandSlug: 'TPV' } };
const localId = 'local-track-0123';
const remoteId = 'remote-track-0123';
const resumeSecret = () => randomBytes(32).toString('base64url');

function fixture(includeRemote: boolean) {
  const store = new Store<ShowState>(':memory:');
  const settings = structuredClone(DEFAULT_SETTINGS);
  const state = createInitialState('show-room', 'host-epoch');
  state.versions.push({ id: localId, title: recording.title, artist: recording.artist, rating: 'clean', djCode: 'PVOL', trackNumber: '0123' });
  if (includeRemote) state.versions.push({ ...recording, id: remoteId });
  store.save(state);
  const catalog = new RemoteCatalog({
    sources: () => (['local', 'karaokenerds'] as const).filter(source => settings.sourceVisibility[source]),
    generation: () => 'active',
    search: async () => [recording],
  }, Date.now);
  let replacement: string | undefined = localId;
  const resolutions: string[] = [];
  const coordinator = new RemoteAuthorityCoordinator(store, () => settings, () => {}, undefined, undefined, catalog, undefined, remote => {
    resolutions.push(remote.id);
    return replacement;
  });
  const queue = coordinator.getAuthority();
  const request = (versionId: string) => {
    const { showId, hostEpoch, revision } = store.load()!;
    return { commandId: randomUUID(), showId, hostEpoch, expectedRevision: revision, versionId };
  };
  return { store, queue, request, settings, resolutions, setReplacement: (versionId: string | undefined) => { replacement = versionId; } };
}

test('LAN guest requests use the local recording and keep their original receipt on retry', async () => {
  const f = fixture(false);
  try {
    const invite = f.queue.createInvitation(30_000);
    const guest = f.queue.join(invite, randomUUID(), resumeSecret(), 'Singer', f.store.load()!.revision);
    const search = await f.queue.searchCatalog(guest.session, 0, 50, 'Track');
    const remote = search.items.find(item => item.source === 'karaokenerds');
    assert.ok(remote);
    const request = f.request(remote.id);
    const result = f.queue.submit(guest.session, request);
    assert.equal(result.ok, true);
    const saved = f.store.load()!;
    assert.deepEqual(saved.requests.map(item => [item.versionId, item.singerId]), [[localId, guest.singerId]]);
    const savedRemote = saved.versions.find(item => item.source?.provider === 'youtube');
    assert.ok(savedRemote);
    assert.deepEqual(savedRemote.source, recording.source);
    assert.deepEqual(f.resolutions, [savedRemote.id]);

    f.setReplacement(undefined);
    assert.deepEqual(f.queue.submit(guest.session, request), result);
    assert.deepEqual(f.queue.outcome(guest.session, request.commandId), result);
    assert.deepEqual(f.resolutions, [savedRemote.id]);
    const conflict = f.queue.submit(guest.session, { ...request, versionId: localId });
    assert.equal(conflict.ok, false);
    if (!conflict.ok) assert.equal(conflict.code, 'COMMAND_ID_REUSED');
    assert.equal(f.store.load()!.requests.length, 1);
  } finally { f.store.close(); }
});

test('internet guest requests use a saved local recording only when both selections are available', () => {
  const f = fixture(true);
  try {
    const relay = new RemoteRelayScope(f.queue);
    const invite = relay.createInvitation(30_000);
    const guest = relay.authority.join(invite, randomUUID(), resumeSecret(), 'Singer', relay.authority.admissionInfo(invite).revision,
      undefined, { roomRulesVersion: ROOM_RULES_VERSION });
    const state = f.store.load()!;
    state.policy.excludeVersionIds = [remoteId];
    f.store.save(state);
    assert.equal(relay.authority.submit(guest.session, f.request(remoteId)).ok, false);
    assert.deepEqual(f.resolutions, []);

    const current = f.store.load()!;
    current.policy.excludeVersionIds = [localId];
    f.store.save(current);
    assert.equal(relay.authority.submit(guest.session, f.request(remoteId)).ok, true);
    assert.deepEqual(f.store.load()!.requests.map(item => item.versionId), [remoteId]);

    const next = f.store.load()!;
    next.policy.excludeVersionIds = [];
    f.store.save(next);
    f.settings.sourceVisibility.local = false;
    assert.equal(relay.authority.submit(guest.session, f.request(remoteId)).ok, true);
    assert.deepEqual(f.store.load()!.requests.map(item => item.versionId), [remoteId, remoteId]);

    f.settings.sourceVisibility.local = true;
    assert.equal(relay.authority.submit(guest.session, f.request(remoteId)).ok, true);
    assert.deepEqual(f.store.load()!.requests.map(item => item.versionId), [remoteId, remoteId, localId]);
    assert.deepEqual(f.resolutions, [remoteId, remoteId, remoteId]);
  } finally { f.store.close(); }
});
