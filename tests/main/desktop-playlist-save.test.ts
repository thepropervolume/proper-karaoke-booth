import assert from 'node:assert/strict';
import test from 'node:test';
import { EMPTY_SONGBOOK, parseSongbookMutation, type SongbookReceipt } from '../../src/domain/singer-songbook';
import { DesktopSongbook } from '../../src/main/desktop-songbook';
import type { Version } from '../../src/domain';

const song: Version = { id: 'private', title: 'Practice', artist: 'Test', rating: 'clean' };
const fixture = (): SongbookReceipt => ({ data: { ...EMPTY_SONGBOOK, favoriteArtists: ['Saved Artist'] },
  ownerKey: 'b'.repeat(64), revision: 6, receiptHistoryStartRevision: 0, publicSlug: null, publicPlaylists: [] });

async function setup(post: (body: unknown) => Promise<Response>, initial = fixture()) {
  const host = new DesktopSongbook({ load: async () => null, save: async () => true, clear: async () => {} }, async (url, init) => {
    if (String(url).endsWith('/password/login')) return Response.json({ account: { name: 'Singer' }, token: 'a'.repeat(43) });
    if (String(url).endsWith('/logout')) return Response.json({});
    assert.ok(String(url).endsWith('/songbook'));
    return init?.method === 'POST' ? post(JSON.parse(String(init.body))) : Response.json(initial);
  });
  await host.signIn({ identifier: 'test', password: 'fixture password', remember: false });
  const view = host.view();
  assert.equal(view.state, 'ready');
  assert.ok(view.accountKey);
  assert.notEqual(view.accountKey, fixture().ownerKey);
  return { host, accountKey: view.accountKey };
}

test('new account playlists and missing Starred Songs use a confirmed receipt for each write', async () => {
  let writes = 0;
  const { host, accountKey } = await setup(async body => {
    const mutation = parseSongbookMutation(body);
    assert.ok(mutation);
    assert.equal(mutation.expectedRevision, 6 + writes++);
    assert.deepEqual(mutation.data.favoriteArtists, ['Saved Artist']);
    assert.doesNotMatch(JSON.stringify(body), /private|test-show|sha256|ownerKey/);
    return Response.json({ ...fixture(), revision: 6 + writes, data: mutation.data });
  });
  await host.addRecordings({ kind: 'new-account', name: 'Practice List', accountKey }, [song], 'test-show');
  await host.addRecordings({ kind: 'account-starred', accountKey }, [song], 'test-show');
  await host.addRecordings({ kind: 'account-starred', accountKey }, [song], 'test-show');
  assert.equal(writes, 2);
  const view = host.view();
  assert.equal(view.state, 'ready');
  assert.deepEqual(view.playlists.map(p => [p.name, p.starred, p.tracks.length]), [
    ['Practice List', false, 1], ["Singer's Starred Songs", true, 1],
  ]);
  for (const show of ['test-show', 'other-show']) {
    const current = host.view([song], new Map(), undefined, undefined, show);
    assert.equal(current.state, 'ready');
    assert.equal(current.playlists[0].tracks[0].versionId, show === 'test-show' ? song.id : undefined);
  }
});

test('account destinations reject other owners, missing playlists and oversized batches before any network write', async () => {
  let writes = 0;
  const { host, accountKey } = await setup(async () => { writes++; return Response.json({}); });
  const target = { kind: 'account-starred' as const, accountKey };
  await assert.rejects(host.addRecordings({ ...target, accountKey: 'c'.repeat(64) }, [song], 'show'), /current account/);
  await assert.rejects(host.addRecordings({ kind: 'account', id: 'retired', accountKey }, [song], 'show'), /no longer/);
  const many = Array.from({ length: 301 }, (_, index) => ({ ...song, id: 'track-' + index }));
  await assert.rejects(host.addRecordings(target, many, 'show'), /300 recordings/);
  assert.equal(writes, 0);
  assert.equal(host.status().playlistCount, 0);
});

test('a conflict with a mobile edit blocks further account writes until the host has refreshed', async () => {
  let writes = 0;
  const { host, accountKey } = await setup(async () => { writes++; return Response.json({}, { status: 409 }); });
  const target = { kind: 'account-starred' as const, accountKey };
  await assert.rejects(host.addRecordings(target, [song], 'show'), /changed on another device/);
  await assert.rejects(host.addRecordings(target, [song], 'show'), /Refresh/);
  assert.equal(host.view().state, 'offline');
  await host.refresh();
  assert.equal(host.view().state, 'ready');
  assert.equal(writes, 1);
});

test('legacy local keys and current room IDs are recognized without adding duplicate desktop references', async () => {
  const initial = fixture();
  initial.data.playlists = [{ id: 'earlier', name: 'Earlier', recordings: [
    { title: 'Older title', artist: '', recordingKey: `sha256:${'d'.repeat(64)}` },
    { title: 'Another', artist: '', id: 'second', roomId: 'current' },
  ] }];
  let writes = 0;
  const { host, accountKey } = await setup(async () => { writes++; return Response.json({}); }, initial);
  await host.addRecordings({ kind: 'account', id: 'earlier', accountKey }, [song, { ...song, id: 'second' }], 'show', {
    roomId: 'current', fingerprint: id => id === song.id ? 'd'.repeat(64) : undefined,
  });
  assert.equal(writes, 0);
});

test('a mismatched owner, wrong revision or incomplete write response is unconfirmed and never replayed', async () => {
  for (const override of [{ ownerKey: 'f'.repeat(64) }, { revision: 6 }, { data: EMPTY_SONGBOOK }]) {
    let writes = 0;
    const { host, accountKey } = await setup(async body => {
      writes++;
      return Response.json({ ...fixture(), revision: 7, data: parseSongbookMutation(body)?.data, ...override });
    });
    const dest = { kind: 'new-account' as const, name: 'Practice', accountKey };
    await assert.rejects(host.addRecordings(dest, [song], 'test-show'), /confirm/);
    assert.equal(host.view().state, 'offline');
    await assert.rejects(host.addRecordings(dest, [song], 'test-show'), /Refresh/);
    assert.equal(writes, 1);
    assert.equal(host.status().playlistCount, 0);
  }
});

test('a sign-out during save cannot restore the old account, even after a valid late response', async () => {
  let complete!: () => void;
  const { host, accountKey } = await setup(body => new Promise(resolve => {
    complete = () => resolve(Response.json({ ...fixture(), revision: 7, data: parseSongbookMutation(body)?.data }));
  }));
  const pending = host.addRecordings({ kind: 'new-account', name: 'Practice', accountKey }, [song], 'test-show');
  await host.signOut();
  complete();
  await assert.rejects(pending, /changed/);
  assert.equal(host.view().state, 'signed-out');
});
