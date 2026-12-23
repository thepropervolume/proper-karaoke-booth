import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyCommand, createInitialState, type Command, type ShowState } from '../../src/domain';
import { singaFinishCommand, singaRecording, singaTransportError } from '../../src/domain/singa-browser';

const shared = 'https://singa.com/en/artists/sample-artist/signal-check/abc12/';
function fixture() {
  let state = createInitialState('show', 'host');
  const act = (command: Command, role: 'host' | 'engine' = 'host') => {
    const result = applyCommand(state, {
      showId: state.showId, hostEpoch: state.hostEpoch, expectedRevision: state.revision,
      actor: { role, id: role }, commandId: 'test-' + state.revision, command,
    });
    assert.equal(result.outcome.ok, true, JSON.stringify(result.outcome));
    state = result.state;
  };
  act({type:'addSinger',singer:{id:'singer',name:'Demo Singer'}});
  state.versions.push({id:'singa-track',title:'Signal Check',artist:'Sample Artist',rating:'unrated',source:{provider:'singa',songUrl:shared}});
  state.requests.push({id:'singa-request',singerId:'singer',versionId:'singa-track',status:'staged',round:1,order:1});
  state.stagedRequestId = 'singa-request';
  const active = (generationId: string) => {
    state.stagedRequestId = null;
    state.requests[0].status = 'playing';
    state.playback = { requestId:'singa-request', generationId, status:'paused' };
    state.usedGenerationIds.push(generationId);
  };
  return { act, active, state: (): ShowState => state };
}

test('ordinary transport never claims native Singa playback and the exact active generation fences manual completion', () => {
  const show=fixture();
  assert.equal(singaRecording(show.state(),'singa-request')?.source.songUrl,shared);
  assert.ok(singaTransportError(show.state(),{type:'start',generationId:'g1'}));
  assert.ok(singaTransportError(show.state(),{type:'playNow',versionId:'singa-track',requestId:'new-request',generationId:'g2'}));
  assert.equal(singaTransportError(show.state(),{type:'release'}),null);
  show.active('g1');
  for(const command of [
    {type:'pause'}, {type:'resume'}, {type:'stop'}, {type:'complete',generationId:'g1'},
    {type:'skip',generationId:'g1',confirmed:true},
    {type:'playNow',versionId:'local',requestId:'new-request',generationId:'g2'},
  ] satisfies Command[]) assert.ok(singaTransportError(show.state(),command));
  assert.equal(singaFinishCommand(show.state(),{generationId:'wrong',outcome:'complete'}),null);
  assert.equal(singaFinishCommand(show.state(),{generationId:'g1',outcome:'arbitrary'}),null);
  const finish=singaFinishCommand(show.state(),{generationId:'g1',outcome:'complete'});
  assert.deepEqual(finish,{type:'complete',generationId:'g1'});
  show.act(finish!,'engine');
  assert.equal(show.state().requests.find(item=>item.id==='singa-request')?.status,'completed');
  assert.equal(singaFinishCommand(show.state(),{generationId:'g1',outcome:'complete'}),null);
});

test('returning a browser performance preserves the singer’s turn, and a confirmed skip consumes it', () => {
  const show=fixture();
  show.active('g1');
  const returnTurn=singaFinishCommand(show.state(),{generationId:'g1',outcome:'return'});
  assert.deepEqual(returnTurn,{type:'stop'});
  show.act(returnTurn!);
  assert.equal(show.state().requests.find(item=>item.id==='singa-request')?.status,'accepted');
  const separate = fixture(); separate.active('g2');
  const skip=singaFinishCommand(separate.state(),{generationId:'g2',outcome:'skip'});
  assert.deepEqual(skip,{type:'skip',generationId:'g2',confirmed:true});
  separate.act(skip!);
  assert.equal(separate.state().requests.find(item=>item.id==='singa-request')?.status,'skipped');
});
