import test from 'node:test';
import assert from 'node:assert/strict';
import { applyCommand, createInitialState, type Command, type ShowState } from '../../src/domain';
import { newPointsLedger } from '../../src/domain/points';
import { DEFAULT_SETTINGS } from '../../src/domain/settings';
import { disambiguateSingerNames } from '../../src/domain/singer-names';

function apply(state: ShowState, command: Command): ShowState {
  const result = applyCommand(state, { commandId: `command-${state.revision}`, showId: state.showId, hostEpoch: state.hostEpoch,
    expectedRevision: state.revision, actor: { role: 'host', id: 'test-host' }, command }, DEFAULT_SETTINGS, 1000);
  assert.equal(result.outcome.ok, true);
  return result.state;
}

test('legacy duplicate names are numbered in saved order without changing singer IDs or associations', () => {
  let state = createInitialState('show-00001', 'epoch-0001');
  state.singers = [
    { id: 'oldest', name: 'Big Daddy', archived: true },
    { id: 'second', name: 'BIG DADDY', accountLinked: true },
    { id: 'literal', name: 'Big Daddy #2' },
    { id: 'third', name: 'Big  Daddy' },
    { id: 'replaced', name: 'Big Daddy', archived: true, remoteReplaced: true },
  ];
  state.versions = [{ id: 'song-0001', title: 'Sing Me', artist: 'Belter', rating: 'clean' }];
  state = apply(state, { type: 'request', requestId: 'request-0001', singerId: 'second', versionId: 'song-0001' });
  state.points = { ...newPointsLedger(state.showId), accounts: [{ singerId: 'second', points: 109, credits: 5 }] };
  const original = structuredClone(state);

  disambiguateSingerNames(state);
  const expected = { ...original, revision: original.revision + 1, singers: original.singers.map(singer => ({
    ...singer, name: singer.id === 'second' ? 'Big Daddy #3' : singer.id === 'third' ? 'Big Daddy #4' : singer.name,
  })) };
  assert.deepEqual(state, expected);
  disambiguateSingerNames(state);
  assert.deepEqual(state, expected);
});

test('a host add or rename allocates a unique name even when the original singer is inactive', () => {
  let state = createInitialState('show-00001', 'epoch-0001');
  state.singers.push({ id: 'original', name: 'Big Daddy', archived: true }, { id: 'literal', name: 'Big Daddy #3' });
  state = apply(state, { type: 'addSinger', singer: { id: 'host-new', name: 'Big Daddy' } });
  state = apply(state, { type: 'renameSinger', singerId: 'literal', name: 'BIG DADDY' });
  assert.deepEqual(state.singers.map(singer => singer.name), ['Big Daddy', 'BIG DADDY #3', 'Big Daddy #2']);
  state = apply(state, { type: 'renameSinger', singerId: 'host-new', name: 'Big Daddy #2' });
  assert.equal(state.singers[2].name, 'Big Daddy #2');
});
