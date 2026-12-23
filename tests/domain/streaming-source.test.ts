import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeSingaSongUrl, isSingaSource, streamingSourceLabel, validStreamingSource, youtubeIdentity } from '../../src/domain/streaming-source';
import { applyCommand, createInitialState, type Actor, type Command } from '../../src/domain';
import { recordingKeyFor } from '../../src/domain/song-rating';
import { isGuestSource, isGuestSourceList } from '../../src/domain/guest-sources';
import { sourceForVersion } from '../../src/domain/source-visibility';
import { youtubeShowPage } from '../../src/main/youtube-show-page';

test('YouTube links retain exact video identity and reject foreign hosts, credentials and malformed IDs', () => {
  for (const value of ['M7lc1UVf-VE', 'https://youtu.be/M7lc1UVf-VE?t=5', 'https://www.youtube.com/watch?v=M7lc1UVf-VE&list=example', 'https://www.youtube.com/shorts/M7lc1UVf-VE']) assert.equal(youtubeIdentity(value), 'M7lc1UVf-VE');
  for (const value of ['https://youtube.com.evil.test/watch?v=M7lc1UVf-VE', 'http://youtu.be/M7lc1UVf-VE', 'https://user@youtu.be/M7lc1UVf-VE', 'https://youtu.be/M7lc1UVf-VE/extra', 'https://youtube.com/watch?v=M7lc1UVf-VE&v=other123456', '<script>bad</script>']) assert.equal(youtubeIdentity(value), null);
});

test('streaming source metadata is narrow and preserves existing local versions', () => {
  assert.equal(validStreamingSource({ provider: 'youtube', videoId: 'M7lc1UVf-VE' }), true);
  for (const value of [{provider:'karafun',videoId:'M7lc1UVf-VE'}, {provider:'youtube',videoId:'bad'}, {provider:'youtube',videoId:'M7lc1UVf-VE',path:'/secret'}]) assert.equal(validStreamingSource(value), false);
  const original = createInitialState('show','epoch');
  const add = (source?: any) => applyCommand(original, { commandId:'c',showId:'show',hostEpoch:'epoch',expectedRevision:0,actor:{role:'host',id:'host'},command:{type:'addVersion',version:{id:'song',title:'Track',artist:'Artist',rating:'unrated',...(source?{source}: {})}} });
  assert.equal(add().outcome.ok, true);
  assert.deepEqual(add({provider:'youtube',videoId:'M7lc1UVf-VE'}).state.versions[0].source, {provider:'youtube',videoId:'M7lc1UVf-VE'});
  assert.equal(add({provider:'youtube',videoId:'bad'}).outcome.ok, false);
});

test('show player uses the official API with visible native controls, no remote show authority or unvalidated markup', () => {
  const page = youtubeShowPage('M7lc1UVf-VE','http://127.0.0.1:1234');
  assert.match(page,/https:\/\/www\.youtube\.com\/iframe_api/);
  assert.match(page,/controls:1,playsinline:1,autoplay:0/);
  assert.match(page,/textContent=value.caption/);
  assert.doesNotMatch(page,/ipcRenderer|require\(|nodeIntegration|display:none|controls:0/);
  assert.throws(()=>youtubeShowPage('<bad>','http://127.0.0.1:1234'));
  assert.throws(()=>youtubeShowPage('M7lc1UVf-VE','http://evil.test'));
});


test('Singa accepts public song-share paths and retains only canonical provider-owned URLs', () => {
  const plain = 'https://singa.com/artists/sample-artist/sample-song/Ab12/';
  const localized = 'https://singa.com/en/artists/sample-artist/sample-song/Ab12/';
  assert.equal(normalizeSingaSongUrl(plain), plain);
  assert.equal(normalizeSingaSongUrl('  ' + localized.slice(0, -1) + '?utm_source=share#player  '), localized);
  for (const bad of [
    'https://singa.com',
    'https://singa.com/songs/',
    'http://singa.com/artists/a/b/Ab12/',
    'https://singa.com.evil.test/artists/a/b/Ab12/',
    'https://singa.com@evil.test/artists/a/b/Ab12/',
    'https://anyone@singa.com/artists/a/b/Ab12/',
    'https://singa.com:443/artists/a/b/Ab12/',
    'https://singa.com/artists/a/../Ab12/',
    'https://singa.com/artists/a/%2e%2e/Ab12/',
    'https://singa.com/artists/a/%2fb/Ab12/',
    'https://singa.com/artists/a/%5cb/Ab12/',
    'https://singa.com/artists/a/%252fb/Ab12/',
    'https://singa.com/artists/a/%0Ab/Ab12/',
    'https://singa.com/artists/a/b/Ab12/extra',
    'https://singa.com\\\\artists/a/b/Ab12/',
    'https://singa.com/artists/a/b/',
    'https://singa.com/artists/a/b/Ab12%20/',
  ]) assert.equal(normalizeSingaSongUrl(bad), null, bad);
  const source = { provider: 'singa' as const, songUrl: plain };
  assert.ok(isSingaSource(source));
  assert.ok(validStreamingSource(source));
  assert.equal(isSingaSource({ ...source, songUrl: plain + '?token=private' }), false);
  assert.equal(validStreamingSource({ ...source, password: 'fixture' }), false);
  assert.equal(streamingSourceLabel(source), 'Singa');
  assert.equal(sourceForVersion({ source }), 'singa');
  assert.equal(recordingKeyFor(source), null);
  assert.equal(isGuestSource('singa'), false);
  assert.equal(isGuestSourceList(['local', 'singa']), false);
});

test('legacy Singa recordings cannot create any new host or remote turn', () => {
  let state = createInitialState('show', 'epoch');
  const host: Actor = { role: 'host', id: 'host' };
  const a: Actor = { role: 'singer', id: 'a' };
  const b: Actor = { role: 'singer', id: 'b' };
  let sequence = 0;
  const send = (command: Command, actor = host) => {
    const applied = applyCommand(state, { commandId: 'test-' + sequence++, showId: state.showId, hostEpoch: state.hostEpoch,
      actor, expectedRevision: state.revision, command });
    state = applied.state;
    return applied.outcome;
  };
  const legacy = { id: 'manual-0001', artist: 'Artist', title: 'Song', rating: 'unrated' as const,
    source: { provider: 'singa' as const, songUrl: 'https://singa.com/artists/artist/song/Ab12/' } };
  assert.equal(send({ type: 'addVersion', version: legacy }).ok, false);
  state.versions.push(legacy);
  assert.equal(send({ type: 'addSinger', singer: { id: 'a', name: 'Alice' } }).ok, true);
  assert.equal(send({ type: 'addSinger', singer: { id: 'b', name: 'Bob' } }).ok, true);
  assert.equal(send({ type: 'request', versionId: 'manual-0001', singerId: a.id, requestId: 'remote-request' }, a).ok, false);
  assert.equal(send({ type: 'offerSong', versionId: 'manual-0001', targetId: b.id, scope: 'scope', offerId: 'remote-offer' }, a).ok, false);
  assert.equal(send({ type: 'request', versionId: 'manual-0001', singerId: a.id, requestId: 'host-request' }).ok, false);
  assert.equal(send({ type: 'playNow', versionId: 'manual-0001', requestId: 'direct', generationId: 'generation' }).ok, false);
  assert.equal(state.requests.length, 0);
  assert.equal(state.versions.find(version => version.id === legacy.id)?.source?.provider, 'singa');
});
