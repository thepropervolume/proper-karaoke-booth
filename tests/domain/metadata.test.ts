import { test } from 'node:test';
import assert from 'node:assert/strict';
import { metadataFromFilename, metadataFromPath } from '../../src/domain/metadata';
import { applyCommand, createInitialState, type Command } from '../../src/domain/index';

test('filename formats and incomplete names are interpreted predictably', () => {
  assert.deepEqual(metadataFromFilename('Artist - Song - Mix', 'artist-title'), { artist: 'Artist', title: 'Song - Mix' });
  assert.deepEqual(metadataFromFilename('Song - Artist', 'title-artist'), { artist: 'Artist', title: 'Song' });
  assert.deepEqual(metadataFromFilename('Artist - Song', 'filename'), { artist: '', title: 'Artist - Song' });
  assert.deepEqual(metadataFromFilename('Song', 'artist-title'), { artist: '', title: 'Song' });
  assert.deepEqual(metadataFromFilename('Artist - ', 'artist-title'), { artist: '', title: 'Artist -' });
});

test('TPV Kit filename metadata uses the same DJ and track templates as video files', () => {
  const template = '{djCode}-{trackNumber} - {artist} - {title}';
  assert.deepEqual(metadataFromPath('PVOL-275 - Artist - Song.TPVKIT', [template], 'filename'),
    metadataFromPath('PVOL-275 - Artist - Song.mp4', [template], 'filename'));
  assert.equal(metadataFromPath('Artist - Song.tpvkit', [], 'artist-title').title, 'Song');
});

test('a valid TPV Kit version is local and its manifest duration survives metadata edits', () => {
  let state = createInitialState('show', 'epoch'); let n = 0;
  const send = (command: Command) => {
    const result = applyCommand(state, { commandId: `${++n}`, showId: 'show', hostEpoch: 'epoch', expectedRevision: state.revision, actor: { role: 'host', id: 'host' }, command });
    state = result.state; return result.outcome;
  };
  assert.equal(send({ type: 'addVersion', version: { id: 'kit', title: 'Signal Check', artist: '', rating: 'unrated', localFormat: 'tpvkit', localDurationSeconds: 32.5 } }).ok, true);
  assert.equal(send({ type: 'editVersion', id: 'kit', title: 'New title', artist: '' }).ok, true);
  assert.equal(state.versions[0].localFormat, 'tpvkit'); assert.equal(state.versions[0].localDurationSeconds, 32.5);
  const base = { id: 'bad', title: 'Bad', artist: '', rating: 'unrated' as const, localFormat: 'tpvkit' as const };
  assert.equal(send({ type: 'addVersion', version: base }).ok, false);
  assert.equal(send({ type: 'addVersion', version: { ...base, localDurationSeconds: 3601 } }).ok, false);
  assert.equal(send({ type: 'addVersion', version: { ...base, localDurationSeconds: 1, source: { provider: 'youtube', videoId: 'abcdefghijk' } } }).ok, false);
});

test('host metadata edits persist in state, validate input and are not allowed to singers', () => {
  let state = createInitialState('show', 'epoch'); let n = 0;
  const send = (command: Command, role: 'host' | 'singer' = 'host') => {
    const result = applyCommand(state, { commandId: `${++n}`, showId: 'show', hostEpoch: 'epoch', expectedRevision: state.revision, actor: { role, id: 'a' }, command });
    state = result.state; return result.outcome;
  };
  send({ type: 'addVersion', version: { id: 'v', title: 'Old', artist: '', rating: 'unrated' } });
  assert.equal(send({ type: 'editVersion', id: 'v', title: '  New  ', artist: ' Artist ' }).ok, true);
  assert.deepEqual(JSON.parse(JSON.stringify(state)).versions[0], { id: 'v', title: 'New', artist: 'Artist', rating: 'unrated' });
  assert.equal(send({ type: 'editVersion', id: 'v', title: ' ', artist: 'Artist' }).ok, false);
  assert.equal(send({ type: 'editVersion', id: 'v', title: 'Bad', artist: 'Artist' }, 'singer').ok, false);
});

test('a manual correction clears an ambiguous import without losing its source fields', () => {
  let state = createInitialState('show', 'epoch'); let n = 0;
  const send = (command: Command) => {
    const result = applyCommand(state, { commandId: `${++n}`, showId: 'show', hostEpoch: 'epoch', expectedRevision: state.revision, actor: { role: 'host', id: 'host' }, command });
    assert.equal(result.outcome.ok, true); state = result.state;
  };
  send({ type: 'addVersion', version: { id: 'v', title: 'Popular', artist: 'Nada Surf', rating: 'unrated', djCode: 'DJID-002', trackNumber: '03', metadataAmbiguous: true, metadataTemplate: '${DJ Code} - ${Artist} - ${Title}' } });
  send({ type: 'editVersion', id: 'v', title: 'Popular', artist: 'Nada Surf' });
  assert.equal(state.versions[0].metadataAmbiguous, false);
  assert.equal(state.versions[0].djCode, 'DJID-002');
  assert.equal(state.versions[0].trackNumber, '03');
});
