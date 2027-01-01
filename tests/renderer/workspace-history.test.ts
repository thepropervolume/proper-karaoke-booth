import assert from 'node:assert/strict';
import { test } from 'node:test';
import { WorkspaceHistory, navigationKey } from '../../src/renderer/workspace-history';
import { playbackOverlayIsOpen } from '../../src/shared/desktop-playback-keys';

test('typing bursts make one destination, distinct searches and navigation branch independently', () => {
  const history = new WorkspaceHistory<{ screen: string; search: string }>();
  const screen = 'library';
  history.record({ screen, search: '' }, {}, 0);
  history.record({ screen, search: 'F' }, {}, 20);
  history.record({ screen, search: 'Fo' }, {}, 200);
  history.record({ screen, search: 'Foregone' }, {}, 280);
  history.record({ screen, search: 'Foregone' }, {}, 300);
  history.record({ screen, search: 'Foregone II' }, {}, 1800);
  history.record({ screen, search: 'Neil' }, {}, 1900);
  assert.equal(history.move(-1)?.route.search, 'Foregone II');
  assert.equal(history.move(-1)?.route.search, 'Foregone');
  assert.equal(history.move(-1)?.route.search, '');
  assert.equal(history.canGoBack, false);
  assert.equal(history.move(-1), undefined);
  assert.equal(history.move(1)?.route.search, 'Foregone');
  history.record({ screen: 'playlists', search: 'Foregone' }, {}, 2000);
  assert.equal(history.canGoForward, false);
  assert.equal(history.move(-1)?.route.screen, 'library');
  assert.equal(history.move(1)?.route.screen, 'playlists');
});

test('typing from another workspace or replacing a query avoids a stray one-letter destination', () => {
  const history = new WorkspaceHistory<{ screen: string; search: string }>();
  history.record({ screen: 'playlists', search: '' }, {}, 0);
  history.record({ screen: 'library', search: 'F' }, {}, 10);
  history.record({ screen: 'library', search: 'Foregone' }, {}, 100);
  history.record({ screen: 'library', search: 'N' }, {}, 140);
  history.record({ screen: 'library', search: 'Neil' }, {}, 320);
  assert.equal(history.move(-1)?.route.search, 'Foregone');
  assert.equal(history.move(-1)?.route.screen, 'playlists');
});

test('track details, collections, nested filters, preference groups and scroll survive both directions', () => {
  const history = new WorkspaceHistory<Record<string, unknown>>();
  const collection = { screen: 'playlists', view: 'history' };
  const playlist = { historySinger: 'singer-1', historySearch: 'Song' };
  history.record(collection, {});
  history.record(collection, playlist);
  history.current.position.workspace = 310;
  history.record({ ...collection, trackId: 'id2' }, playlist);
  history.record({ ...collection, settingsOpen: true }, playlist);
  history.record({ ...collection, settingsOpen: true }, { ...playlist, preferenceGroups: { appearance: true } });
  assert.equal(history.move(-1)?.route.settingsOpen, true);
  assert.equal(history.move(-1)?.route.trackId, 'id2');
  const prior = history.move(-1);
  assert.equal(prior?.position.workspace, 310);
  assert.deepEqual(prior?.fields, playlist);
  assert.equal(history.move(1)?.route.trackId, 'id2');
  assert.equal(history.move(1)?.route.settingsOpen, true);
  assert.deepEqual(history.move(1)?.fields.preferenceGroups, { appearance: true });
});

test('loading or refreshing the same account preserves history, switching or signing out clears both directions', () => {
  const history = new WorkspaceHistory<{ view: string }>();
  history.record({ view: 'library' }, {});
  assert.equal(history.bindAccount(undefined), false);
  assert.equal(history.bindAccount('key1'), false);
  history.record({ view: 'account-songbook' }, { accountPlaylist: 'one' });
  history.record({ view: 'track' }, {});
  history.move(-1);
  assert.equal(history.bindAccount(undefined), false);
  assert.equal(history.bindAccount('key1'), false);
  assert.ok(history.canGoBack && history.canGoForward);
  assert.equal(history.bindAccount('key2'), true);
  assert.equal(history.current, undefined);
  assert.ok(!history.canGoBack && !history.canGoForward);
  history.record({ view: 'account-songbook' }, { accountPlaylist: 'two' });
  assert.equal(history.bindAccount(''), true);
  assert.equal(history.current, undefined);
});

test('navigation retains at most the last 200 entries', () => {
  const history = new WorkspaceHistory<{ index: number }>();
  for (let index = 0; index < 400; index++) history.record({ index }, {});
  while (history.canGoBack) history.move(-1);
  assert.equal(history.current.route.index, 200);
});

test('only unmodified Alt + horizontal arrows request navigation', () => {
  const key = { code: 'ArrowLeft', altKey: true, ctrlKey: false, metaKey: false, shiftKey: false };
  assert.equal(navigationKey(key), -1);
  assert.equal(navigationKey({ ...key, code: 'ArrowRight' }), 1);
  for (const change of [{ altKey: false }, { shiftKey: true }, { ctrlKey: true }, { metaKey: true }, { code: 'ArrowDown' }])
    assert.equal(navigationKey({ ...key, ...change }), undefined);
});

test('a mounted but closed audio adjustment menu cannot consume workspace seeks', () => {
  const document = (overlay: boolean, menus: boolean[]) => ({
    querySelector: () => overlay ? {} : null,
    querySelectorAll: () => menus.map(visible => ({ getClientRects: () => visible ? [{}] : [] })),
  } as unknown as ParentNode);
  assert.equal(playbackOverlayIsOpen(document(false, [false, false])), false);
  assert.equal(playbackOverlayIsOpen(document(false, [false, true])), true);
  assert.equal(playbackOverlayIsOpen(document(true, [])), true);
});
