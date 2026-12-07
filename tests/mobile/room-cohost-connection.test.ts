import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { CoHostCommand, CoHostReply, CoHostShow } from '../../src/domain/cohost';
import { createRoomCohostConnection } from '../../src/mobile/room-cohost-connection';

const nextTurn = () => new Promise<void>(resolve => setImmediate(resolve));
const turn = (id: string) => ({ id, versionId: 'version-' + id, title: 'Song ' + id, artist: 'Example', singerIds: ['lead'] });
const show: CoHostShow = {
  showId: 'show', hostEpoch: 'epoch', revision: 22, liveQueue: true, volume: .7,
  singers: [{ id: 'lead', name: 'Lead' }, { id: 'partner', name: 'Partner' }],
  upcoming: [turn('a'), turn('b'), turn('c')], pending: [],
  playback: { ...turn('current'), generation: 'attempt-a', status: 'playing', position: 20, duration: 180, stems: [] },
};

function roomDocument() {
  const page = Object.assign(new EventTarget(), { hidden: false });
  Object.defineProperty(globalThis, 'document', { value: page, configurable: true });
  return page;
}

test('co-host adapter keeps authority local to the joined room and fences track and queue commands', async () => {
  const page = roomDocument();
  const commands: CoHostCommand[] = [];
  let snapshot = show;
  let visible = true;
  const connection = createRoomCohostConnection({
    async coHost(account, command) {
      assert.equal(account, 'test-account');
      if (!visible) return { role: 'guest' };
      if (command) {
        commands.push(command);
        snapshot = { ...snapshot, revision: snapshot.revision + 1 };
      }
      return { role: 'permanent', show: snapshot, ...(command && { outcome: 'applied' }) };
    },
  }, 'test-account');
  const stop = connection.subscribe(() => {});
  try {
    await nextTurn();
    assert.equal(connection.getState().kind, 'ready');
    await connection.command({ type: 'move-request', requestId: 'a', anchorId: 'b', position: 'after' }, 22);
    assert.equal(commands[0].action, 'move');
    assert.equal('beforeRequestId' in commands[0] && commands[0].beforeRequestId, 'c');
    await connection.command({ type: 'edit-request', requestId: 'b', versionId: 'replacement', partnerIds: ['partner'] }, 23);
    assert.deepEqual('singerIds' in commands[1] && commands[1].singerIds, ['lead', 'partner']);
    await assert.rejects(connection.command({ type: 'skip', requestId: 'attempt-a' }, 22), /host changed/);
    snapshot = { ...snapshot, playback: { ...show.playback!, generation: 'attempt-b' } };
    page.dispatchEvent(new Event('visibilitychange'));
    await nextTurn();
    await assert.rejects(connection.command({ type: 'skip', requestId: 'attempt-a' }, 24), /host changed/);
    await connection.command({ type: 'seek', requestId: 'attempt-b', seconds: 37 }, 24);
    assert.equal('position' in commands[2] && commands[2].position, 37);
    visible = false;
    page.dispatchEvent(new Event('visibilitychange'));
    await nextTurn();
    assert.deepEqual(connection.getState(), { kind: 'unavailable' });
    await assert.rejects(connection.command({ type: 'volume', volume: 0 }, 25), /Reconnect/);
    assert.equal(commands.length, 3);
  } finally {
    stop();
    Reflect.deleteProperty(globalThis, 'document');
  }
});

test('a lost co-host command keeps the last view read-only and never retries the command', async () => {
  const page = roomDocument();
  let fail = true;
  let commands = 0;
  let finishRefresh!: (reply: CoHostReply) => void;
  const connection = createRoomCohostConnection({
    async coHost(_account, command) {
      if (command) { commands++; throw new Error('connection dropped'); }
      if (fail) return { role: 'session', show };
      return new Promise(resolve => { finishRefresh = resolve; });
    },
  });
  const stop = connection.subscribe(() => {});
  try {
    await nextTurn();
    await assert.rejects(connection.command({ type: 'live-queue', enabled: false }, 22), /could not confirm/);
    const stale = connection.getState();
    assert.equal(stale.kind, 'stale');
    assert.ok('snapshot' in stale && stale.snapshot.liveQueueEnabled);
    await assert.rejects(connection.command({ type: 'volume', volume: 0 }, 22), /Reconnect/);
    assert.equal(commands, 1);
    fail = false;
    page.dispatchEvent(new Event('visibilitychange'));
    stop();
    finishRefresh({ role: 'session', show });
    await nextTurn();
    assert.deepEqual(connection.getState(), { kind: 'unavailable' });
  } finally {
    stop();
    Reflect.deleteProperty(globalThis, 'document');
  }
});
