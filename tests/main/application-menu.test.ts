import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { MenuItemConstructorOptions } from 'electron';
import { applicationMenu, INITIAL_WORKSPACE_MENU_CONTEXT, liveQueueMenu, type ApplicationMenuAction } from '../../src/main/application-menu';
import { DEFAULT_SETTINGS } from '../../src/domain/settings';
import { DEFAULT_SHORTCUTS } from '../../src/domain/shortcuts';

const children = (item: MenuItemConstructorOptions) => item.submenu as MenuItemConstructorOptions[];
const named = (menu: MenuItemConstructorOptions[], label: string) => {
  const item = menu.find(item => item.label === label);
  assert.ok(item, `Missing ${label} menu item`);
  return item;
};

test('Show offers private-controller preferences and gates both URL actions on the active controller', () => {
  const actions: ApplicationMenuAction[] = [];
  for (const controllerAvailable of [false, true]) {
    const menu = applicationMenu(DEFAULT_SETTINGS, action => actions.push(action), 'win32', undefined, false,
      undefined, undefined, false, {controllerAvailable});
    const controller = children(named(children(named(menu,'Show')),'Private-Network Controller'));
    for (const item of controller) {
      if (item.label !== 'Controller Preferences…') assert.equal(item.enabled,controllerAvailable);
      if (item.enabled !== false) item.click?.(undefined as never, undefined, undefined as never);
    }
  }
  assert.deepEqual(actions,['settings:remote-host','settings:remote-host','copyControllerUrl','viewLiveController']);
});

test('Window history offers Back and Forward through the host even inside Preferences', () => {
  const actions: ApplicationMenuAction[] = [];
  const windows = (back = false, forward = false, busy = false) => children(named(applicationMenu(
    DEFAULT_SETTINGS, action => actions.push(action), 'win32',
    { ...INITIAL_WORKSPACE_MENU_CONTEXT, modal: true, busy, canNavigateBack: back, canNavigateForward: forward }), 'Window'));
  for (const [label, accelerator] of [['Back', 'Alt+Left'], ['Forward', 'Alt+Right']]) {
    assert.equal(named(windows(), label).enabled, false);
    assert.equal(named(windows(true, true, true), label).enabled, false);
    const item = named(windows(label === 'Back', label === 'Forward'), label);
    assert.equal(item.enabled, true);
    assert.equal(item.accelerator, accelerator);
    assert.equal(item.registerAccelerator, false);
    item.click!(null as never, null as never, null as never);
  }
  assert.deepEqual(actions, ['navigateBack', 'navigateForward']);
});

test('native menus route desktop actions and mark saved View selections', () => {
  const actions: ApplicationMenuAction[] = [];
  const menu = applicationMenu({ ...DEFAULT_SETTINGS, appearance: 'day', accentColor: 'purple', fontFamily: 'serif', layout: 'library' },
    action => actions.push(action), 'linux', { ...INITIAL_WORKSPACE_MENU_CONTEXT, canPlay: true, canStop: true, performanceActive: true, canSeek: true }, true);
  assert.deepEqual(menu.map(item => item.label), ['File', 'Edit', 'Show', 'View', 'Playback', 'Window', 'Help']);
  for (const [top, labels] of [
    ['File', ['Import Files…', 'Import Folder…', 'Import CD+G / LRC / ZIP…', 'Manage Files and Folders…', 'Remove Folder…', 'Refresh Local Library', 'Refresh Discover Metadata', 'Save Session As…', 'Load Session…', 'Import Configuration…', 'Export Current Configuration…']],
    ['Edit', ['Find Song', 'Preferences…']],
    ['View', ['My Sources', 'Account Songbook', 'Discover', 'Zoom In', 'Zoom Out', 'Reset Zoom']],
    ['Playback', ['Play / Pause', 'Stop', 'Restart Current Song', 'Skip Song…', 'Toggle Mute', 'Volume Up', 'Volume Down',
      'Rewind 10 Seconds', 'Forward 10 Seconds', 'Rewind 60 Seconds', 'Forward 60 Seconds']],
    ['Window', ['Show Host Window', 'Toggle Host Full Screen', 'Open Singer Display', 'Toggle Singer Display Full Screen', 'Singer Display Preferences…']],
    ['Help', ['Documentation', 'Keyboard Shortcuts', "What's New", 'Check for Updates', 'About', 'About The Proper Volume']],
  ] as const) {
    for (const label of labels) {
      const item = named(children(named(menu, top)), label);
      assert.ok(item.enabled !== false);
      assert.ok(item.click);
      item.click(null as never, null as never, null as never);
    }
  }
  const resources = children(named(children(named(menu, 'Help')), 'Resources'));
  for (const label of ['Download Mobile App', 'Download KaraStudio Desktop App'])
    named(resources, label).click!(null as never, null as never, null as never);
  assert.deepEqual(actions, ['importVideo', 'importDirectory', 'importCdg', 'manageFiles', 'removeFolder', 'refreshLocalLibrary', 'refreshDiscover', 'backupShow', 'restoreShow', 'importConfiguration', 'exportConfiguration', 'search', 'preferences',
    'showSources', 'showAccountSongbook', 'showDiscover', 'zoomIn', 'zoomOut', 'resetZoom',
    'playPause', 'stop', 'previous', 'skip', 'mute', 'volumeUp', 'volumeDown', 'seekBackward', 'seekForward', 'seekBackwardMinute', 'seekForwardMinute',
    'showHostWindow', 'toggleHostFullscreen',
    'singerDisplay', 'toggleFullscreen', 'settings:singer-display', 'documentation', 'keybindings', 'whatsNew', 'checkDesktopUpdate', 'about', 'aboutPublisher', 'getMobileApp', 'getKaraStudio']);

  const view = children(named(menu, 'View'));
  assert.ok(!view.some(item => item.label === 'Refresh Discover Metadata'));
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
  assert.equal(item('File', 'Import Files…').enabled, false);
  assert.equal(item('File', 'Save Session As…').enabled, false);
  assert.equal(item('View', 'Font').enabled, true);
  assert.equal(item('Playback', 'Play / Pause').enabled, false);
  assert.equal(item('Playback', 'Stop').enabled, true);
  assert.equal(item('Playback', 'Rewind 10 Seconds').enabled, false);
  assert.equal(item('Window', 'Toggle Singer Display Full Screen').enabled, false);
  assert.notEqual(item('Window', 'Toggle Host Full Screen').enabled, false);
  assert.equal(item('Help', 'Check for Updates').enabled, false);
  assert.equal(item('Help', 'Resources').enabled, false);
  assert.equal(item('File', 'Refresh Discover Metadata').enabled, false);
  assert.equal(item('Help', 'About').enabled, false);
  assert.equal(item('Help', 'About The Proper Volume').enabled, false);

  const indexing = applicationMenu(DEFAULT_SETTINGS, () => {}, 'linux', { ...INITIAL_WORKSPACE_MENU_CONTEXT, videoImportBlocked: true });
  const file = children(named(indexing, 'File'));
  assert.equal(named(file, 'Import Files…').enabled, false);
  assert.equal(named(file, 'Import Folder…').enabled, false);
  assert.equal(named(file, 'Refresh Discover Metadata').enabled, false);
  assert.equal(named(file, 'Import CD+G / LRC / ZIP…').enabled, true);
  assert.equal(named(children(named(indexing, 'Playback')), 'Restart Current Song').enabled, false);
});

test('macOS keeps app-menu Preferences and puts native Quit there once', () => {
  const actions: ApplicationMenuAction[] = [];
  const menu = applicationMenu(DEFAULT_SETTINGS, action => actions.push(action), 'darwin',
    undefined, false, undefined, undefined, false, { macMenuSublabels: true });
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
  assert.ok(!children(named(menu, 'View')).some(item => item.label === 'Live Queue'));
  const submenu = children(named(children(named(menu, 'Show')), 'Live Queue'));
  assert.deepEqual(submenu.filter(item => item.label).map(item => item.enabled), [true, false, false, false, true]);
  // Startup and recovery preferences must be accessible before a room opens.
  assert.equal(named(submenu, 'Advanced').enabled, true);
  assert.ok(children(named(submenu,'Advanced')).every(item => item.enabled && !item.checked));
  assert.equal(named(submenu, 'Enable Live Queue Mode').checked, false);

  const active = { ...context, active: true, shareable: true };
  const qrMenu = liveQueueMenu(active, dispatch);
  assert.ok(!qrMenu.some(item => item.label === 'Advanced'));
  assert.equal(named(qrMenu, 'Enable Live Queue Mode').accelerator, undefined);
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

test('Show and Window expose show decisions, saved toggles and owning-feature availability', () => {
  const actions: ApplicationMenuAction[] = [];
  const dispatch = (action: ApplicationMenuAction) => actions.push(action);
  const settings = { ...DEFAULT_SETTINGS, allowEveryoneQueueManagement: false, autoEnableLiveQueue: true, smartLiveQueueRecovery: false,
    showQueueCountdown: false, bumperResumeEnabled: true };
  const menu = applicationMenu(settings, dispatch, 'win32', undefined, false, undefined, undefined, false,
    { invalidTracksAvailable: true, incidentLogsVisible: false });
  const show = children(named(menu, 'Show'));
  const advanced = children(named(children(named(show, 'Live Queue')), 'Advanced'));
  const betweenSongs = children(named(show, 'Between Songs'));
  assert.deepEqual(advanced.map(item => [item.label, item.checked, item.enabled]), [
    ['Allow Everyone to Manage the Queue', false, true], ['Auto-Enable Live Queue', true, true],
    ['Smart Live Queue Recovery', false, true],
  ]);
  assert.deepEqual(betweenSongs.map(item => [item.label, item.checked, item.enabled]), [
    ['Count Down to the Next Singer', false, true], ['Resume Bumper from Last Played Position', true, true],
  ]);
  const window = children(named(menu, 'Window'));
  const incidentLogs = named(window, 'Show Incident Logs');
  assert.equal(window.indexOf(incidentLogs), window.indexOf(named(window, 'Show Event Logs')) + 1);
  assert.equal(incidentLogs.checked, false);
  for (const item of [named(children(named(show, 'Manage Show')), 'End Show…'), named(show, 'Invalid Tracks'), incidentLogs, ...advanced, ...betweenSongs]) {
    assert.equal(item.enabled, true);
    item.click?.(null as never, null as never, null as never);
  }
  assert.deepEqual(actions, [
    'endShow', 'showInvalidTracks', 'toggleIncidentLogs',
    ...['allowEveryoneQueueManagement', 'autoEnableLiveQueue', 'smartLiveQueueRecovery', 'showQueueCountdown', 'bumperResumeEnabled']
      .map(key => ({ type: 'toggleShowSetting', key })),
  ]);

  const missing = applicationMenu(DEFAULT_SETTINGS, dispatch, 'win32');
  assert.equal(named(children(named(missing, 'Show')), 'Invalid Tracks').enabled, false);
  assert.equal(named(children(named(missing, 'Window')), 'Show Incident Logs').enabled, false);
  const modal = applicationMenu(settings, dispatch, 'win32', { ...INITIAL_WORKSPACE_MENU_CONTEXT, modal: true },
    false, undefined, undefined, false, { invalidTracksAvailable: true, incidentLogsVisible: true });
  assert.equal(named(children(named(modal, 'Show')), 'Manage Show').enabled, false);
  assert.equal(named(children(named(modal, 'Show')), 'Between Songs').enabled, false);
  assert.equal(named(children(named(modal, 'Show')), 'Invalid Tracks').enabled, false);
  assert.equal(named(children(named(modal, 'Window')), 'Show Incident Logs').checked, true);
});

test('shortcut hints use the first saved binding without taking over focused-window dispatch', () => {
  const shortcuts = { ...DEFAULT_SHORTCUTS, search: ['Meta+Shift+KeyG', 'Control+KeyF'], preferences: [],
    toggleHostFullscreen: ['NumpadEnter'] };
  const menuFor = (platform: NodeJS.Platform, macMenuSublabels = false) =>
    applicationMenu(DEFAULT_SETTINGS, () => {}, platform, undefined, false, undefined, undefined, false, { shortcuts, macMenuSublabels });
  for (const platform of ['win32', 'linux'] as const) {
    const menu = menuFor(platform);
    const edit = children(named(menu, 'Edit'));
    const find = named(edit, 'Find Song');
    assert.equal(find.accelerator, 'Super+Shift+G');
    assert.equal(find.registerAccelerator, false);
    assert.equal(named(edit, 'Preferences…').accelerator, undefined);
    assert.ok(edit.some(item => item.role === 'selectAll' && item.registerAccelerator === undefined));
    const liveQueue = children(named(children(named(menu, 'Show')), 'Live Queue'));
    assert.equal(named(liveQueue, 'Enable Live Queue Mode').accelerator, 'Control+Alt+R');
    const playback = children(named(menu, 'Playback'));
    assert.equal(named(playback, 'Rewind 10 Seconds').accelerator, 'Left');
    assert.equal(named(playback, 'Forward 60 Seconds').accelerator, 'Control+Right');
    const window = children(named(menu, 'Window'));
    assert.equal(named(window, 'Toggle Host Full Screen    Numpad Enter').accelerator, undefined);
    const zoomIn = named(children(named(menu, 'View')), 'Zoom In');
    assert.equal(zoomIn.accelerator, 'CommandOrControl+=');
    assert.equal(zoomIn.registerAccelerator, undefined);
  }
  const mac = menuFor('darwin', true);
  const find = named(children(named(mac, 'Edit')), 'Find Song');
  assert.equal(find.sublabel, 'Cmd+Shift+G');
  assert.equal(find.accelerator, undefined);
  const olderMac = menuFor('darwin');
  assert.equal(named(children(named(olderMac, 'Edit')), 'Find Song    Cmd+Shift+G').accelerator, undefined);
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

test('End Show can interrupt a busy playback action while active cleanup prevents another confirmation', () => {
  const context = { ...INITIAL_WORKSPACE_MENU_CONTEXT, busy: true };
  const showMenu = (closing: boolean) => children(named(applicationMenu(DEFAULT_SETTINGS, () => {}, 'win32', context,
    false, undefined, undefined, false, { endShowBusy: closing }), 'Show'));
  assert.equal(named(children(named(showMenu(false), 'Manage Show')), 'End Show…').enabled, true);
  assert.equal(named(children(named(showMenu(true), 'Manage Show')), 'End Show…').enabled, false);
});

test('Playback can open Key and Tempo for the active performance', () => {
  const actions: ApplicationMenuAction[] = [];
  const menu = applicationMenu(DEFAULT_SETTINGS, action => actions.push(action), 'win32',
    { ...INITIAL_WORKSPACE_MENU_CONTEXT, performanceActive: true });
  const adjustment = named(children(named(menu, 'Playback')), 'Key && Tempo…');
  assert.equal(adjustment.enabled, true);
  adjustment.click?.(null as never, null as never, null as never);
  assert.deepEqual(actions, ['showTrackAdjustments']);
});
