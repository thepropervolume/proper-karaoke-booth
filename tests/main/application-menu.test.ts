import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { MenuItemConstructorOptions } from 'electron';
import { applicationMenu, INITIAL_WORKSPACE_MENU_CONTEXT, liveQueueMenu, type ApplicationMenuAction } from '../../src/main/application-menu';
import { DEFAULT_SETTINGS } from '../../src/domain/settings';

const children = (item: MenuItemConstructorOptions) => item.submenu as MenuItemConstructorOptions[];
const named = (menu: MenuItemConstructorOptions[], label: string) => {
  const item = menu.find(item => item.label === label);
  assert.ok(item, `Missing ${label} menu item`);
  return item;
};

test('native menus route desktop actions and mark saved View selections', () => {
  const actions: ApplicationMenuAction[] = [];
  const menu = applicationMenu({ ...DEFAULT_SETTINGS, appearance: 'day', accentColor: 'purple', fontFamily: 'serif', layout: 'library' },
    action => actions.push(action), 'linux', { ...INITIAL_WORKSPACE_MENU_CONTEXT, canPlay: true, canStop: true, performanceActive: true, canSeek: true }, true);
  assert.deepEqual(menu.map(item => item.label), ['File', 'Edit', 'View', 'Playback', 'Window', 'Help']);
  for (const [top, labels] of [
    ['File', ['Import Video…', 'Import Folder…', 'Import CD+G / LRC / ZIP…', 'Save Session As…', 'Load Session…', 'Import Configuration…', 'Export Current Configuration…']],
    ['Edit', ['Find Song', 'Preferences…']],
    ['View', ['Zoom In', 'Zoom Out', 'Reset Zoom']],
    ['Playback', ['Play / Pause', 'Stop', 'Restart Current Song', 'Skip Song…', 'Rewind 10 Seconds', 'Forward 10 Seconds']],
    ['Window', ['Show Host Window', 'Toggle Host Full Screen', 'Open Singer Display', 'Toggle Singer Display Full Screen']],
    ['Help', ['Documentation', 'Keyboard Shortcuts', "What's New", 'Check for Updates', 'Get KaraBooth for Mobile…', 'About', 'About The Proper Volume']],
  ] as const) {
    for (const label of labels) {
      const item = named(children(named(menu, top)), label);
      assert.ok(item.enabled !== false);
      assert.ok(item.click);
      item.click(null as never, null as never, null as never);
    }
  }
  assert.deepEqual(actions, ['importVideo', 'importDirectory', 'importCdg', 'backupShow', 'restoreShow', 'importConfiguration', 'exportConfiguration', 'search', 'preferences',
    'zoomIn', 'zoomOut', 'resetZoom',
    'playPause', 'stop', 'previous', 'skip', 'seekBackward', 'seekForward', 'showHostWindow', 'toggleHostFullscreen',
    'singerDisplay', 'toggleFullscreen', 'documentation', 'keybindings', 'whatsNew', 'checkDesktopUpdate', 'getMobileApp', 'about', 'aboutPublisher']);

  const view = children(named(menu, 'View'));
  for (const [submenu, selection, action] of [
    ['Appearance', 'Day', 'appearance:day'], ['Choose Accent Color', 'Purple', 'accent:purple'], ['Font', 'Serif', 'font:serif'],
    ['Layout', 'Wide Song Library', 'layoutLibrary'],
  ] as const) {
    const items = children(named(view, submenu));
    const checked = items.filter(item => item.checked);
    assert.deepEqual(checked.map(item => item.label), [selection]);
    checked[0].click?.(null as never, null as never, null as never);
    assert.equal(actions.at(-1), action);
  }
});

test('native menus respect the picker, modal, transport and singer window availability', () => {
  const context = { ...INITIAL_WORKSPACE_MENU_CONTEXT, modal: true, canPlay: true, canStop: true, canSeek: true };
  const menu = applicationMenu(DEFAULT_SETTINGS, () => {}, 'win32', context);
  const item = (top: string, label: string) => named(children(named(menu, top)), label);
  assert.equal(item('File', 'Import Video…').enabled, false);
  assert.equal(item('File', 'Save Session As…').enabled, false);
  assert.equal(item('View', 'Font').enabled, true);
  assert.equal(item('Playback', 'Play / Pause').enabled, false);
  assert.equal(item('Playback', 'Stop').enabled, true);
  assert.equal(item('Playback', 'Rewind 10 Seconds').enabled, false);
  assert.equal(item('Window', 'Toggle Singer Display Full Screen').enabled, false);
  assert.notEqual(item('Window', 'Toggle Host Full Screen').enabled, false);
  assert.equal(item('Help', 'Check for Updates').enabled, false);
  assert.equal(item('Help', 'Get KaraBooth for Mobile…').enabled, false);
  assert.equal(item('Help', 'About').enabled, false);
  assert.equal(item('Help', 'About The Proper Volume').enabled, false);

  const indexing = applicationMenu(DEFAULT_SETTINGS, () => {}, 'linux', { ...INITIAL_WORKSPACE_MENU_CONTEXT, videoImportBlocked: true });
  const file = children(named(indexing, 'File'));
  assert.equal(named(file, 'Import Video…').enabled, false);
  assert.equal(named(file, 'Import Folder…').enabled, false);
  assert.equal(named(file, 'Import CD+G / LRC / ZIP…').enabled, true);
  assert.equal(named(children(named(indexing, 'Playback')), 'Restart Current Song').enabled, false);
});

test('macOS keeps app-menu Preferences and puts native Quit there once', () => {
  const actions: ApplicationMenuAction[] = [];
  const menu = applicationMenu(DEFAULT_SETTINGS, action => actions.push(action), 'darwin');
  assert.equal(named(children(menu[0]), 'Preferences…').label, 'Preferences…');
  assert.equal(named(children(named(menu, 'Edit')), 'Preferences…').label, 'Preferences…');
  assert.equal(menu.flatMap(children).filter(item => item.role === 'quit').length, 1);
  named(children(menu[0]), 'About KaraBooth').click?.(null as never, null as never, null as never);
  named(children(named(menu, 'Help')), 'About').click?.(null as never, null as never, null as never);
  named(children(named(menu, 'Help')), 'About The Proper Volume').click?.(null as never, null as never, null as never);
  assert.deepEqual(actions, ['about', 'about', 'aboutPublisher']);
});

test('Window Panels checkboxes reflect the current workspace and dispatch each toggle', () => {
  const actions: ApplicationMenuAction[] = [];
  const visibility = { navigation: false, library: true, queue: false, preview: true, playback: false };
  const menu = applicationMenu({ ...DEFAULT_SETTINGS, hostVisiblePanels: visibility }, action => actions.push(action));
  const submenu = children(named(children(named(menu, 'Window')), 'Panels'));
  const labels = ['Navigation Sidebar', 'Library Explorer', 'Song Queue', 'Preview Container', 'Playback Controls'];
  for (const [index, label] of labels.entries()) {
    const item = named(submenu, label);
    assert.equal(item.type, 'checkbox');
    assert.equal(item.checked, Object.values(visibility)[index]);
    item.click?.(null as never, null as never, null as never);
  }
  named(submenu, 'Choose Visible Panels…').click?.(null as never, null as never, null as never);
  named(submenu, 'Reset Visible Panels').click?.(null as never, null as never, null as never);
  named(submenu, 'Save Current View…').click?.(null as never, null as never, null as never);
  assert.deepEqual(actions, [
    ...Object.keys(visibility).map(id => ({ type: 'togglePanel', id })), 'chooseVisiblePanels', 'resetVisiblePanels', 'saveWorkspaceView',
  ]);
});

test('Live Queue actions follow the current room and QR visibility', () => {
  const actions: ApplicationMenuAction[] = [];
  const context = { available: true, active: false, busy: false, shareable: false, showQr: true };
  const dispatch = (action: ApplicationMenuAction) => actions.push(action);
  const menu = applicationMenu(DEFAULT_SETTINGS, dispatch, 'win32', undefined, false, context);
  const submenu = children(named(children(named(menu, 'View')), 'Live Queue'));
  assert.deepEqual(submenu.map(item => item.enabled), [true, false, false, false]);
  assert.equal(named(submenu, 'Enable Live Queue Mode').checked, false);

  const active = { ...context, active: true, shareable: true };
  const qrMenu = liveQueueMenu(active, dispatch);
  assert.equal(named(qrMenu, 'Enable Live Queue Mode').type, 'checkbox');
  assert.equal(named(qrMenu, 'Enable Live Queue Mode').checked, true);
  assert.equal(named(qrMenu, 'Show QR Code').checked, true);
  const copy = children(named(qrMenu, 'Copy to Clipboard'));
  assert.deepEqual(copy.map(item => item.label), ['QR Code Image', 'Live Queue URL']);
  for (const item of [...qrMenu, ...copy]) item.click?.(null as never, null as never, null as never);
  const hidden = liveQueueMenu({ ...active, showQr: false }, dispatch);
  assert.equal(named(hidden, 'Show QR Code').checked, false);
  assert.equal(named(hidden, 'Show QR Code').enabled, true);
  assert.deepEqual(actions.map(action => typeof action === 'object' && action.type === 'liveQueue' && action.action),
    ['toggle', 'toggleQr', 'openLink', 'copyQr', 'copyLink']);
});

test('Window indicators and Playback queue controls follow current application state', () => {
  const actions: ApplicationMenuAction[] = [];
  const menu = applicationMenu({ ...DEFAULT_SETTINGS, autoApprove: false }, action => actions.push(action), 'win32',
    { ...INITIAL_WORKSPACE_MENU_CONTEXT, canMoveQueueDown: true }, true, undefined, undefined, true);
  const windows = children(named(menu, 'Window'));
  assert.equal(named(windows, 'Open Singer Display').checked, true);
  assert.equal(named(windows, 'Show Event Logs').checked, true);
  named(windows, 'Show Event Logs').click?.(null as never, null as never, null as never);
  named(children(named(menu, 'Help')), 'View Logs').click?.(null as never, null as never, null as never);
  const controls = children(named(children(named(menu, 'Playback')), 'Queue Controls'));
  assert.equal(named(controls, 'Auto-Approve Requests').checked, false);
  assert.equal(named(controls, 'Move Up').enabled, false);
  assert.equal(named(controls, 'Move Down').enabled, true);
  assert.equal(named(controls, 'Move to Front').enabled, false);
  named(controls, 'Auto-Approve Requests').click?.(null as never, null as never, null as never);
  named(controls, 'Move Down').click?.(null as never, null as never, null as never);
  assert.deepEqual(actions, ['toggleEventLogs', 'viewEventLogs', 'toggleAutoApprove', 'queueMoveDown']);
});

test('Queue Display commands are placed after Singer Display and respect each visible surface', () => {
  const actions: ApplicationMenuAction[] = [];
  const dispatch = (action: ApplicationMenuAction) => actions.push(action);
  const getWindow = (availability: { visible: boolean; canMove: boolean; canPage?: boolean }, modal = false) =>
    children(named(applicationMenu(DEFAULT_SETTINGS, dispatch, 'win32',
      { ...INITIAL_WORKSPACE_MENU_CONTEXT, modal }, false, undefined, availability), 'Window'));

  const window = getWindow({ visible: false, canMove: true });
  const item = named(window, 'Queue Display');
  assert.ok(window.indexOf(item) > window.indexOf(named(window, 'Toggle Singer Display Full Screen')));
  assert.deepEqual(children(item).filter(entry => entry.label).map(entry => [entry.label, entry.enabled]), [
    ['Open Queue Display', true], ['Move to Display…', false], ['Toggle Full Screen', false], ['Previous Page', false], ['Next Page', false],
  ]);

  const primary = children(named(getWindow({ visible: false, canMove: false, canPage: true }), 'Queue Display'));
  assert.equal(named(primary, 'Previous Page').enabled, true);
  assert.equal(named(primary, 'Next Page').enabled, true);
  assert.equal(named(primary, 'Move to Display…').enabled, false);
  assert.equal(named(primary, 'Toggle Full Screen').enabled, false);

  const venue = children(named(getWindow({ visible: true, canMove: true, canPage: true }), 'Queue Display'));
  for (const command of venue.filter(entry => entry.label)) {
    assert.equal(command.enabled, true);
    command.click?.(null as never, null as never, null as never);
  }
  assert.deepEqual(actions, ['open', 'move', 'toggleFullscreen', 'previousPage', 'nextPage'].map(action => ({ type: 'queueDisplay', action })));
  assert.equal(named(children(named(getWindow({ visible: true, canMove: false }), 'Queue Display')), 'Move to Display…').enabled, false);
  assert.equal(named(getWindow({ visible: true, canMove: true, canPage: true }, true), 'Queue Display').enabled, false);
});
