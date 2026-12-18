import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createInitialState, type ShowState } from '../../src/domain';
import { DEFAULT_SETTINGS, parseSettings } from '../../src/domain/settings';
import { DropboxApi } from '../../src/main/dropbox-api';
import { DropboxCloud, parseDropboxConnection } from '../../src/main/dropbox-cloud';
import { indexDropboxFolder } from '../../src/main/dropbox-library';

const appKey = 'fixtureKey12345';
const access = 'fixture_access_token_001';
const refresh = 'fixture_refresh_token_001';
const folder = { '.tag': 'folder', id: 'id:shared', name: 'Karaoke', path_lower: '/shared/karaoke', path_display: '/Shared/Karaoke' };
const videoBytes = Buffer.alloc(4 * 1024 * 1024 + 15, 42);
const sha = (bytes: Buffer) => createHash('sha256').update(bytes).digest();
const video = { '.tag': 'file', id: 'id:track', name: 'Demo Artist - Demo Song.mp4',
  path_lower: '/shared/karaoke/demo artist - demo song.mp4', path_display: '/Shared/Karaoke/Demo Artist - Demo Song.mp4',
  rev: 'a12345', size: videoBytes.length, content_hash: sha(Buffer.concat([sha(videoBytes.subarray(0, 4 * 1024 * 1024)),
    sha(videoBytes.subarray(4 * 1024 * 1024))])).toString('hex'), server_modified: '2026-11-12T20:00:00Z' };

test('Dropbox indexes metadata, preserves versions and retains prepared queued media', async t => {
  const profile = await mkdtemp(join(tmpdir(), 'tpv-dropbox-test-'));
  t.after(() => rm(profile, { recursive: true, force: true }));
  let state: ShowState = createInitialState('test-show', 'test-epoch');
  let includeVideo = true, moved = false, corrupt = false;
  let downloads = 0, refreshes = 0;
  let record: ReturnType<typeof parseDropboxConnection> | null = null;
  const vault = { load: async () => record, save: async (next: NonNullable<typeof record>) => { record = next; return true; },
    clear: async () => { record = null; } };
  const fetcher: typeof fetch = async (url, init) => {
    const target = new URL(String(url)), headers = new Headers(init?.headers);
    assert.equal(init?.method, 'POST');
    assert.equal(init?.redirect, 'error');
    if (target.pathname === '/oauth2/token') {
      assert.equal(target.origin, 'https://api.dropboxapi.com');
      const data = new URLSearchParams(String(init?.body));
      assert.equal(data.get('client_id'), appKey);
      assert.equal(data.has('client_secret'), false);
      if (data.get('grant_type') === 'refresh_token') {
        assert.equal(data.get('refresh_token'), refresh);
        refreshes++;
        return Response.json({ access_token: access, expires_in: 3600 });
      }
      assert.equal(data.get('redirect_uri'), 'http://localhost:48272/dropbox/callback');
      assert.equal(data.get('code_verifier'), 'fixture-verifier');
      return Response.json({ access_token: access, refresh_token: refresh, account_id: 'dbid:example', expires_in: 3600 });
    }
    assert.equal(headers.get('authorization'), 'Bearer ' + access);
    if (target.pathname === '/2/files/download') {
      assert.equal(target.origin, 'https://content.dropboxapi.com');
      assert.deepEqual(JSON.parse(headers.get('Dropbox-API-Arg')!), { path: 'rev:' + video.rev });
      downloads++;
      const payload = corrupt ? Buffer.alloc(videoBytes.length, 31) : videoBytes;
      const stream = new ReadableStream<Uint8Array>({ start(out) {
        out.enqueue(payload.subarray(0, 2048)); out.enqueue(payload.subarray(2048)); out.close();
      } });
      return new Response(stream, { headers: { 'Dropbox-API-Result': JSON.stringify(video) } });
    }
    assert.equal(target.origin, 'https://api.dropboxapi.com');
    const arg = JSON.parse(String(init?.body));
    if (target.pathname === '/2/files/get_metadata') return Response.json(arg.path === folder.id ? folder :
      moved ? { ...video, path_lower: '/elsewhere/demo.mp4' } : video);
    if (target.pathname === '/2/files/list_folder') {
      assert.equal(arg.include_mounted_folders, true);
      assert.equal(arg.path, arg.recursive ? folder.id : '');
      return Response.json(arg.recursive ? { entries: [], cursor: 'page2', has_more: true } : { entries: [folder], has_more: false });
    }
    assert.equal(target.pathname, '/2/files/list_folder/continue');
    assert.equal(arg.cursor, 'page2');
    return Response.json({ entries: includeVideo ? [video, { ...video, id: 'id:audio', name: 'Demo.mp3' }] : [], has_more: false });
  };
  const options = { profile, key: appKey, api: new DropboxApi(fetcher), vault,
    authorize: async () => ({ code: 'fixture-code', verifier: 'fixture-verifier', redirect: 'http://localhost:48272/dropbox/callback' }),
    versions: () => state.versions, openBrowser: async () => {}, changed: () => {} };
  const cloud = new DropboxCloud(options);
  t.after(() => cloud.shutdown());
  await cloud.connect();
  assert.deepEqual(cloud.connectionStatus(), { state: 'connected', folderSelected: false });
  assert.deepEqual(await cloud.folders(null), [{ id: folder.id, name: folder.name, path: folder.path_display }]);
  const select = () => cloud.select(folder.id, (selected, owner, videos) => {
    state = indexDropboxFolder(state, selected.id, owner, videos, DEFAULT_SETTINGS);
  });
  await select();
  assert.deepEqual(cloud.connectionStatus(), { state: 'connected', folderSelected: true });
  const [song] = state.versions;
  assert.equal(song.title, 'Demo Song');
  assert.equal(song.artist, 'Demo Artist');
  assert.equal(song.source?.provider, 'dropbox');
  assert.equal(downloads, 0);
  assert.deepEqual(await readdir(profile), []);
  song.title = 'Locally edited title';
  await select();
  assert.equal(state.versions.length, 1);
  assert.equal(state.versions[0].id, song.id);
  assert.equal(state.versions[0].title, song.title);
  assert.equal(downloads, 0);
  assert.deepEqual(cloud.status().availableVersionIds, [song.id]);
  assert.doesNotMatch(JSON.stringify(cloud.status()), /fixture_(access|refresh)|dbid|accountScope/);
  if (song.source?.provider !== 'dropbox') throw new Error('Expected a Dropbox source.');
  const signal = new AbortController().signal;
  moved = true;
  await assert.rejects(cloud.prepare(song.id, song.source, signal), /find this item/);
  assert.equal(downloads, 0);
  moved = false; corrupt = true;
  await assert.rejects(cloud.prepare(song.id, song.source, signal), /integrity check/);
  corrupt = false;
  const media = await cloud.prepare(song.id, song.source, signal);
  assert.equal(media.fingerprint, sha(videoBytes).toString('hex'));
  assert.deepEqual(await readFile(media.path), videoBytes);
  assert.equal(downloads, 2);
  cloud.prune(undefined, new Set([song.id]));
  assert.equal(cloud.mediaFor(song.id), media);
  assert.deepEqual(await readFile(media.path), videoBytes);
  cloud.prune();
  assert.equal(cloud.mediaFor(song.id), undefined);
  includeVideo = false;
  await select();
  assert.deepEqual(cloud.status().availableVersionIds, []);
  includeVideo = true;
  await select();
  assert.equal(state.versions[0].id, song.id);
  assert.deepEqual(cloud.status().availableVersionIds, [song.id]);
  await cloud.shutdown();
  const restarted = new DropboxCloud(options);
  await restarted.restore();
  assert.equal(refreshes, 1);
  assert.deepEqual(restarted.status().availableVersionIds, [song.id]);
  await restarted.disconnect();
  assert.deepEqual(restarted.status().availableVersionIds, []);
  assert.equal(await vault.load(), null);
  await restarted.shutdown();
});

test('pre-Dropbox settings are accepted and preserve existing source choices', () => {
  const { dropbox: _dropbox, ...old } = DEFAULT_SETTINGS.sourceVisibility;
  const read = parseSettings({ ...DEFAULT_SETTINGS, sourceVisibility: { ...old, youtube: false },
    librarySourceOrder: DEFAULT_SETTINGS.librarySourceOrder.filter(id => id !== 'dropbox') });
  assert.equal(read.sourceVisibility.dropbox, true);
  assert.equal(read.sourceVisibility.youtube, false);
  assert.ok(read.librarySourceOrder.includes('dropbox'));
});
