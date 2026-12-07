import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { applyCommand, createInitialState, type Actor, type Command, type ShowState } from '../../src/domain';
import { performerIds } from '../../src/domain/performers';
import { DEFAULT_SETTINGS } from '../../src/domain/settings';
import { historyView } from '../../src/domain/history-view';
import { projectSingerQueue } from '../../src/main/singer-queue-projection';
import { inspectShowSnapshot } from '../../src/main/show-snapshots';
import { Store } from '../../src/main/store';
import { MobileShow, newMobileShow, restoreMobileShow } from '../../src/mobile/show';

const host: Actor = { role: 'host', id: 'host' };
const request = { type: 'request', requestId: 'group', versionId: 'track', singerId: 'alex',
  additionalSingerIds: ['jules', 'robin'] } as const;
function fixture(limit = 3) {
  let state = createInitialState('show', 'epoch');
  state.singers = ['alex', 'jules', 'robin', 'casey'].map(id => ({ id, name: id }));
  state.versions = [{ id: 'track', title: 'On Stage', artist: 'Demo', rating: 'clean' }];
  const settings = { ...DEFAULT_SETTINGS, rotationMode: 'singer' as const, maxFutureRequestsPerSinger: limit };
  let sequence = 0;
  const send = (command: Command, actor = host) => {
    const result = applyCommand(state, { showId: state.showId, hostEpoch: state.hostEpoch, commandId: 'command-' + ++sequence,
      expectedRevision: state.revision, actor, command }, settings, 1000);
    state = result.state;
    return result.outcome;
  };
  return { get state() { return state; }, settings, send };
}

test('a group shares one turn, reserves the first common fair round, and counts against all request limits', () => {
  const f = fixture(2);
  assert.ok(f.send({ ...request, requestId: 'robin-solo', singerId: 'robin', additionalSingerIds: [] }).ok);
  assert.ok(f.send(request).ok);
  assert.equal(f.state.requests[1].round, 2);
  assert.deepEqual(performerIds(f.state.requests[1]), ['alex', 'jules', 'robin']);
  assert.equal(f.send({ ...request, requestId: 'extra', singerId: 'casey' }).ok, false);
  assert.ok(f.send({ ...request, requestId: 'jules-solo', singerId: 'jules', additionalSingerIds: [] }).ok);
  assert.equal(f.state.requests[2].round, 1);
  for (const additionalSingerIds of [['robin', 'robin'], ['alex'], ['unknown'], ['a', 'b', 'c', 'd', 'e', 'f']])
    assert.equal(f.send({ ...request, requestId: 'invalid', additionalSingerIds }).ok, false);
  assert.equal(f.send({ ...request, requestId: 'guest', additionalSingerIds: ['casey'] }, { role: 'singer', id: 'alex' }).ok, false);
  assert.equal(f.send({ type: 'removeSinger', singerId: 'robin' }).ok, false);
});

test('holding a partner releases a staged turn; a completed group counts once for every performer', () => {
  const f = fixture();
  assert.ok(f.send(request).ok);
  assert.ok(f.send({ type: 'stage' }).ok);
  assert.ok(f.send({ type: 'holdSinger', singerId: 'robin' }).ok);
  assert.equal(f.state.stagedRequestId, null);
  assert.equal(f.send({ type: 'stage' }).ok, false);
  assert.ok(f.send({ type: 'setSingerAvailability', singerId: 'robin', minutes: 0 }).ok);
  assert.ok(f.send({ type: 'stage' }).ok);
  assert.ok(f.send({ type: 'start', generationId: 'turn' }).ok);
  assert.deepEqual(f.state.points?.performances[0].performers, ['alex', 'jules', 'robin']);
  assert.equal(f.send({ type: 'applause' }, { role: 'singer', id: 'robin' }).ok, false);
  assert.ok(f.send({ type: 'complete', generationId: 'turn' }, { role: 'engine', id: 'engine' }).ok);
  const view = projectSingerQueue(f.state, f.settings, 1000, { content: 'all-singers', showPoints: false, showSongsSung: true }, () => true);
  assert.equal(f.state.requests.filter(row => row.status === 'completed').length, 1);
  for (const id of performerIds(f.state.requests[0])) {
    assert.equal(view.roster.find(singer => singer.name === id)?.songsSung, 1);
    assert.equal(f.state.points?.accounts.find(account => account.singerId === id)?.credits, 4);
  }
});

test('a group keeps request adjustments until its singer assignment changes', () => {
  const f = fixture();
  const adjustments = { key: -2, tempo: 97 };
  assert.ok(f.send({ ...request, adjustments }).ok);
  const edit = { type: 'editRequest', requestId: request.requestId, versionId: request.versionId,
    singerId: request.singerId } as const;
  assert.ok(f.send(edit).ok);
  assert.deepEqual(f.state.requests[0].adjustments, adjustments);
  assert.ok(f.send({ ...edit, additionalSingerIds: ['robin', 'casey'] }).ok);
  assert.deepEqual(performerIds(f.state.requests[0]), ['alex', 'robin', 'casey']);
  assert.equal(f.state.requests[0].adjustments, undefined);
});

test('a compatible show upgrades, backs up a group, and can filter its history by a partner', async () => {
  const root = await mkdtemp(join(tmpdir(), 'tpv-group-queue-'));
  const path = join(root, 'show.sqlite');
  let store: Store<ShowState> | undefined;
  try {
    const f = fixture();
    assert.ok(f.send({ ...request, requestId: 'legacy-duet', coSingerId: 'jules', additionalSingerIds: undefined }).ok);
    store = new Store<ShowState>(path); store.save(f.state); store.close(); store = undefined;
    const older = new DatabaseSync(path);
    try { older.exec('DROP TABLE performance_singers; PRAGMA user_version = 11'); }
    finally { older.close(); }
    store = await Store.openForHost(path);
    assert.deepEqual(performerIds(store.load()!.requests[0]), ['alex', 'jules']);
    assert.ok(f.send(request).ok);
    store.save(f.state, [], { generationId: 'turn', singerId: 'alex', singerIds: ['alex', 'jules', 'robin'],
      singer: 'alex & jules & robin', versionId: 'track', title: 'On Stage', artist: 'Demo', outcome: 'completed', at: '2026-12-05T00:00:00Z' });
    const backup = join(root, 'group.sqlite');
    await store.backup(backup);
    const snapshot = new DatabaseSync(backup, { readOnly: true });
    try { assert.equal(inspectShowSnapshot(snapshot).requests, 2); }
    finally { snapshot.close(); }
    assert.equal(historyView(store.collections.snapshot().history, '', 'robin').length, 1);
  } finally { store?.close(); await rm(root, { recursive: true, force: true }); }
});

test('the offline mobile host can queue a group on a solo recording and wait for the whole group', () => {
  const model = new MobileShow(newMobileShow());
  model.add([{ id: 'demo-track', title: 'On Stage', artist: 'Demo', provider: 'youtube', videoId: 'abcdefghijk' }]);
  model.request('demo-track', 'Alex', null, 'group-turn', ['Jules', 'Robin']);
  const state = restoreMobileShow(model.state());
  const robin = state.singers.find(singer => singer.name === 'Robin')!;
  assert.equal(performerIds(state.queue[0]).length, 3);
  model.setAvailability(robin.id, 15);
  assert.equal(model.next(), null);
  model.setAvailability(robin.id, 0);
  assert.equal(model.start()?.id, 'group-turn');
  model.finish();
  assert.equal(restoreMobileShow(model.state()).history[0].singer, 'Alex & Jules & Robin');
});
