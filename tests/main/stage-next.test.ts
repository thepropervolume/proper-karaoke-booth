import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyCommand, createInitialState, orderedFuture, type Command } from '../../src/domain';
import { DEFAULT_SETTINGS } from '../../src/domain/settings';
import { stageNextApproved } from '../../src/main/stage-next';

function fixture(autoApprove = true) {
  let state = createInitialState('show', 'epoch'), sequence = 0;
  const settings = { ...DEFAULT_SETTINGS, autoApprove };
  const send = (command: Command) => {
    const result = applyCommand(state, { commandId: String(++sequence), showId: state.showId, hostEpoch: state.hostEpoch,
      expectedRevision: state.revision, actor: command.type === 'complete' ? { role: 'engine', id: 'display' } : { role: 'host', id: 'host' },
      command }, settings, 1000);
    assert.equal(result.outcome.ok, true); state = result.state;
  };
  for (const id of ['one', 'two']) send({ type: 'addSinger', singer: { id, name: id } });
  send({ type: 'addVersion', version: { id: 'song', title: 'Song', artist: 'Artist', rating: 'unrated' } });
  return { send, settings, state: () => state, install: (next: typeof state) => { state = next; } };
}

test('automatic staging prepares an approved request, never starts audio, and keeps the staged lock', () => {
  const f = fixture(); f.send({ type: 'request', requestId: 'first', singerId: 'one', versionId: 'song' });
  const staged = stageNextApproved(f.state(), f.settings, 1000); f.install(staged);
  assert.equal(staged.stagedRequestId, 'first'); assert.equal(staged.requests[0].status, 'staged'); assert.equal(staged.playback, null);
  f.send({ type: 'request', requestId: 'second', singerId: 'two', versionId: 'song' });
  assert.equal(stageNextApproved(f.state(), f.settings, 1000), f.state()); assert.equal(f.state().stagedRequestId, 'first');
});

test('moderation is respected; accepting a request prepares it, including while another singer plays', () => {
  const f = fixture(false); f.send({ type: 'request', requestId: 'first', singerId: 'one', versionId: 'song' });
  assert.equal(stageNextApproved(f.state(), f.settings, 1000), f.state());
  f.send({ type: 'accept', requestId: 'first' }); f.install(stageNextApproved(f.state(), f.settings, 1000));
  f.send({ type: 'start', generationId: 'performance' });
  f.send({ type: 'request', requestId: 'second', singerId: 'two', versionId: 'song' }); f.send({ type: 'accept', requestId: 'second' });
  const staged = stageNextApproved(f.state(), f.settings, 1000);
  assert.equal(staged.stagedRequestId, 'second'); assert.equal(staged.playback?.generationId, 'performance');
});

test('held singers and policy-blocked requests are never silently staged', () => {
  const f = fixture(); f.send({ type: 'setSingerAvailability', singerId: 'one', minutes: 5 });
  f.send({ type: 'request', requestId: 'held', singerId: 'one', versionId: 'song' });
  assert.equal(stageNextApproved(f.state(), f.settings, 1000), f.state());
  f.send({ type: 'request', requestId: 'blocked', singerId: 'two', versionId: 'song' });
  const settings = { ...f.settings, artistBlacklist: ['Artist'] };
  assert.equal(stageNextApproved(f.state(), settings, 1000), f.state());
});

test('a downloading song keeps its turn while playing and moves back one song only when its turn arrives', () => {
  for (const rotationMode of ['singer', 'fifo'] as const) {
    const f = fixture();
    const settings = { ...f.settings, rotationMode };
    f.send({ type: 'addVersion', version: { id: 'waiting', title: 'Waiting', artist: 'Artist', rating: 'unrated' } });
    f.send({ type: 'request', requestId: 'current', singerId: null, versionId: 'song' });
    f.install(stageNextApproved(f.state(), settings, 1000));
    f.send({ type: 'start', generationId: 'current-playback' });
    f.send({ type: 'request', requestId: 'waiting-turn', singerId: 'one', versionId: 'waiting' });
    f.send({ type: 'request', requestId: 'ready-turn', singerId: 'two', versionId: 'song' });
    const isReady = (id: string) => id !== 'waiting';
    f.install(stageNextApproved(f.state(), settings, 1000, isReady));
    assert.equal(f.state().stagedRequestId, 'waiting-turn');
    const playing = f.state();
    const completed = applyCommand(playing, { commandId: 'done', showId: playing.showId, hostEpoch: playing.hostEpoch,
      expectedRevision: playing.revision, actor: { role: 'engine', id: 'engine' },
      command: { type: 'complete', generationId: 'current-playback' } }, settings, 1000);
    assert.equal(completed.outcome.ok, true);
    f.install(stageNextApproved(completed.state, settings, 1000, isReady));
    assert.equal(f.state().stagedRequestId, 'ready-turn');
    assert.equal(f.state().requests.find(request => request.id === 'waiting-turn')?.status, 'accepted');
    f.send({ type: 'start', generationId: 'ready-playback' });
    f.install(stageNextApproved(f.state(), settings, 1000, isReady));
    assert.equal(f.state().stagedRequestId, 'waiting-turn');
    const next = f.state();
    const nextCompleted = applyCommand(next, { commandId: 'done2', showId: next.showId, hostEpoch: next.hostEpoch,
      expectedRevision: next.revision, actor: { role: 'engine', id: 'engine' },
      command: { type: 'complete', generationId: 'ready-playback' } }, settings, 1000);
    assert.equal(nextCompleted.outcome.ok, true);
    f.install(stageNextApproved(nextCompleted.state, settings, 1000, isReady));
    assert.equal(f.state().stagedRequestId, 'waiting-turn');
    f.install(stageNextApproved(f.state(), settings, 1000, () => true));
    assert.equal(f.state().stagedRequestId, 'waiting-turn');
  }
});

test('an unavailable download never stages ahead of a ready accepted request', () => {
  const f = fixture();
  f.send({ type: 'addVersion', version: { id: 'waiting', title: 'Waiting', artist: 'Artist', rating: 'unrated' } });
  f.send({ type: 'request', requestId: 'waiting-turn', singerId: 'one', versionId: 'waiting' });
  f.send({ type: 'request', requestId: 'ready-turn', singerId: 'two', versionId: 'song' });
  f.install(stageNextApproved(f.state(), f.settings, 1000, id => id !== 'waiting'));
  assert.equal(f.state().stagedRequestId, 'ready-turn');
  assert.equal(f.state().requests.find(request => request.id === 'waiting-turn')?.status, 'accepted');
});

test('a legacy staged Singa request is unlocked without consuming history and never starts again', () => {
  const f = fixture();
  const state = f.state();
  state.versions.push({ id: 'legacy', title: 'Old browser song', artist: 'Fixture', rating: 'unrated',
    source: { provider: 'singa', songUrl: 'https://singa.com/artists/fixture/old-song/xyz/' } });
  state.requests.push({ id: 'legacy-turn', versionId: 'legacy', singerId: 'one', status: 'staged', round: 1, order: 1 });
  state.stagedRequestId = 'legacy-turn';
  state.nextOrder = 2;
  const settings = { ...f.settings, sourceVisibility: { ...f.settings.sourceVisibility, singa: true } };
  const released = stageNextApproved(state, settings, 1000);
  assert.equal(released.stagedRequestId, null);
  assert.equal(released.requests[0].status, 'accepted');
  assert.equal(released.versions[1].source?.provider, 'singa');
  f.install(released);
  f.send({ type: 'request', requestId: 'local-turn', singerId: 'two', versionId: 'song' });
  const staged = stageNextApproved(f.state(), settings, 1000);
  assert.equal(staged.stagedRequestId, 'local-turn');
  assert.equal(staged.requests[0].status, 'accepted');
});

test('a failed staged turn moves below the preserved manual queue and stays approved', () => {
  for (const rotationMode of ['singer', 'fifo'] as const) {
    const f = fixture();
    const settings = { ...f.settings, rotationMode };
    f.send({ type: 'request', requestId: 'first', singerId: 'one', versionId: 'song' });
    f.send({ type: 'request', requestId: 'second', singerId: 'two', versionId: 'song' });
    f.send({ type: 'request', requestId: 'third', singerId: null, versionId: 'song' });
    f.send({ type: 'moveRequest', requestId: 'third', beforeRequestId: 'second' });
    f.install(stageNextApproved(f.state(), settings, 1000));
    assert.equal(f.state().stagedRequestId, 'first');
    const before = f.state().requests[0];
    const order = f.state().manualQueueOrder;
    f.send({ type: 'deferPlayback', requestId: 'first' });
    assert.deepEqual(f.state().requests[0], { ...before, status: 'accepted', playbackDeferredAt: f.state().revision });
    assert.deepEqual(f.state().manualQueueOrder, order);
    f.install(stageNextApproved(f.state(), settings, 1000));
    assert.deepEqual(orderedFuture(f.state(), rotationMode, 1000).map(request => request.id), ['third', 'second', 'first']);
    assert.equal(f.state().stagedRequestId, 'third');
    assert.equal(f.state().playback, null);
  }
});

test('a sole failed turn waits for explicit playback and can start after recovery', () => {
  const f = fixture();
  f.send({ type: 'request', requestId: 'failed', singerId: 'one', versionId: 'song' });
  f.install(stageNextApproved(f.state(), f.settings, 1000));
  f.send({ type: 'deferPlayback', requestId: 'failed' });
  assert.equal(stageNextApproved(f.state(), f.settings, 1000), f.state());
  assert.equal(f.state().stagedRequestId, null);
  assert.equal(f.state().requests[0].status, 'accepted');
  f.send({ type: 'stage' });
  f.send({ type: 'start', generationId: 'explicit-retry' });
  assert.equal(f.state().playback?.requestId, 'failed');
  assert.equal(f.state().requests[0].playbackDeferredAt, undefined);
});

test('reassigning a deferred request releases the old singer’s playback hold', () => {
  const f = fixture();
  f.send({ type: 'request', requestId: 'failed', singerId: 'one', versionId: 'song' });
  f.install(stageNextApproved(f.state(), f.settings, 1000));
  f.send({ type: 'deferPlayback', requestId: 'failed' });
  f.send({ type: 'editRequest', requestId: 'failed', singerId: 'two', versionId: 'song' });
  assert.equal(f.state().requests[0].playbackDeferredAt, undefined);
  assert.equal(stageNextApproved(f.state(), f.settings, 1000).stagedRequestId, 'failed');
});

test('deferral cannot interrupt a playing generation or bypass changed show policy', () => {
  const f = fixture();
  f.send({ type: 'request', requestId: 'playing', singerId: 'one', versionId: 'song' });
  f.install(stageNextApproved(f.state(), f.settings, 1000));
  f.send({ type: 'start', generationId: 'active' });
  f.send({ type: 'request', requestId: 'waiting', singerId: 'two', versionId: 'song' });
  f.install(stageNextApproved(f.state(), f.settings, 1000));
  const send = (settings = f.settings) => applyCommand(f.state(), {
    commandId: 'defer:' + f.state().revision, showId: f.state().showId, hostEpoch: f.state().hostEpoch,
    expectedRevision: f.state().revision, actor: { role: 'host', id: 'host' },
    command: { type: 'deferPlayback', requestId: 'waiting' },
  }, settings, 1000);
  assert.equal(send().outcome.ok, false);
  assert.equal(f.state().playback?.generationId, 'active');
  f.send({ type: 'complete', generationId: 'active' });
  assert.equal(send({ ...f.settings, artistBlacklist: ['Artist'] }).outcome.ok, false);
  assert.equal(f.state().stagedRequestId, 'waiting');
});

test('an initial decode failure can defer exactly its playing request without consuming a turn', () => {
  const f = fixture();
  f.send({ type: 'request', requestId: 'failed-decode', singerId: 'one', versionId: 'song' });
  f.install(stageNextApproved(f.state(), f.settings, 1000));
  f.send({ type: 'start', generationId: 'first-decoder' });
  f.send({ type: 'request', requestId: 'waiting', singerId: 'two', versionId: 'song' });
  f.install(stageNextApproved(f.state(), f.settings, 1000));
  const tryDefer = (requestId: string, generationId: string) => applyCommand(f.state(), {
    commandId: `defer:${requestId}:${generationId}`, showId: f.state().showId, hostEpoch: f.state().hostEpoch,
    expectedRevision: f.state().revision, actor: { role: 'host', id: 'playback-recovery' },
    command: { type: 'deferPlayback', requestId, generationId },
  }, f.settings, 1000);
  assert.equal(tryDefer('failed-decode', 'retired-generation').outcome.ok, false);
  assert.equal(tryDefer('waiting', 'first-decoder').outcome.ok, false);
  const firstLoad = f.state();
  f.send({ type: 'pause' });
  assert.equal(tryDefer('failed-decode', 'first-decoder').outcome.ok, false);
  f.install(firstLoad);
  const recovered = tryDefer('failed-decode', 'first-decoder');
  assert.equal(recovered.outcome.ok, true);
  f.install(stageNextApproved(recovered.state, f.settings, 1000));
  assert.equal(f.state().playback, null);
  assert.equal(f.state().stagedRequestId, 'waiting');
  assert.deepEqual(orderedFuture(f.state(), f.settings.rotationMode, 1000).map(item => [item.id, item.status]),
    [['waiting', 'staged'], ['failed-decode', 'accepted']]);
  assert.equal(f.state().points?.performances.find(item => item.generationId === 'first-decoder')?.finished, true);
});
