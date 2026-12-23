import type { QueueDisplayAction } from '../shared/singer-queue-display';
import type { MenuItemConstructorOptions } from 'electron';
import type { AppAction } from '../domain/app-action';
import { APPEARANCE_FONTS } from '../domain/appearance-font';
import { ACCENT_COLORS, type Settings } from '../domain/settings';
import { KARAOKE_PAIR_IMPORT_LABEL } from '../domain/shortcuts';
import { HOST_PANELS, type HostPanelId } from '../domain/host-layout';

export type LiveQueueAction = 'toggle' | 'copyLink' | 'toggleQr' | 'openLink' | 'copyQr';
export type LiveQueueMenuContext = {
  available: boolean;
  active: boolean;
  busy: boolean;
  shareable: boolean;
  showQr: boolean;
};
const INITIAL_LIVE_QUEUE_MENU_CONTEXT: LiveQueueMenuContext = {
  available: false, active: false, busy: false, shareable: false, showQr: true,
};

export type { QueueDisplayAction } from '../shared/singer-queue-display';
export type QueueDisplayMenuContext = { visible: boolean; canMove: boolean; canPage?: boolean };
const INITIAL_QUEUE_DISPLAY_MENU_CONTEXT: QueueDisplayMenuContext = { visible: false, canMove: false };

export const BOOTH_PRODUCT_NAME = 'KaraBooth';
export const BOOTH_PUBLISHER_NAME = 'The Proper Volume';
export type ApplicationMenuAction = AppAction | 'documentation' | 'about' | 'aboutPublisher' | 'whatsNew' | 'getMobileApp' | 'showHostWindow' | 'zoomIn' | 'zoomOut' | 'resetZoom' |
  'viewEventLogs' | 'toggleEventLogs' | 'importConfiguration' | 'exportConfiguration' | 'resetVisiblePanels' | { type: 'togglePanel'; id: HostPanelId } | { type: 'liveQueue'; action: LiveQueueAction } | { type: 'queueDisplay'; action: QueueDisplayAction };

export type WorkspaceMenuContext = {
  busy: boolean;
  modal: boolean;
  videoImportBlocked: boolean;
  canPlay: boolean;
  canStop: boolean;
  performanceActive: boolean;
  canSeek: boolean;
  canMoveQueueUp: boolean;
  canMoveQueueDown: boolean;
  canPromoteQueue: boolean;
  canRemoveQueue: boolean;
};

export const INITIAL_WORKSPACE_MENU_CONTEXT: WorkspaceMenuContext = {
  busy: false, modal: false, videoImportBlocked: false, canPlay: false, canStop: false, performanceActive: false, canSeek: false,
  canMoveQueueUp: false, canMoveQueueDown: false, canPromoteQueue: false, canRemoveQueue: false,
};

export function liveQueueMenu(context: LiveQueueMenuContext, dispatch: (action: ApplicationMenuAction) => void): MenuItemConstructorOptions[] {
  const item = (label: string, action: LiveQueueAction, enabled: boolean): MenuItemConstructorOptions =>
    ({ label, enabled, click: () => dispatch({ type: 'liveQueue', action }) });
  return [
    { ...item('Enable Live Queue Mode', 'toggle', context.available && !context.busy), type: 'checkbox', checked: context.active },
    { ...item('Show QR Code', 'toggleQr', context.active && !context.busy), type: 'checkbox', checked: context.active && context.showQr },
    item('Open URL', 'openLink', context.shareable),
    { label: 'Copy to Clipboard', enabled: context.shareable, submenu: [
      item('QR Code Image', 'copyQr', context.shareable),
      item('Live Queue URL', 'copyLink', context.shareable),
    ] },
  ];
}

export function applicationMenu(settings: Pick<Settings, 'appearance' | 'accentColor' | 'fontFamily' | 'layout' | 'hostVisiblePanels'> & Partial<Pick<Settings, 'autoApprove'>>,
  dispatch: (action: ApplicationMenuAction) => void, platform = process.platform,
  context = INITIAL_WORKSPACE_MENU_CONTEXT, singerDisplayVisible = false, liveQueue = INITIAL_LIVE_QUEUE_MENU_CONTEXT,
  queueDisplay = INITIAL_QUEUE_DISPLAY_MENU_CONTEXT, eventLogsVisible = false): MenuItemConstructorOptions[] {
  const fileEnabled = !context.busy && !context.modal;
  const preferences: MenuItemConstructorOptions = { label: 'Preferences…', click: () => dispatch('preferences') };
  const about: MenuItemConstructorOptions = { label: 'About', enabled: !context.modal, click: () => dispatch('about') };
  const result: MenuItemConstructorOptions[] = [];
  if (platform === 'darwin') result.push({ label: BOOTH_PRODUCT_NAME, submenu: [
    { ...about, label: `About ${BOOTH_PRODUCT_NAME}` }, { type: 'separator' }, preferences, { type: 'separator' }, { role: 'services' },
    { type: 'separator' }, { role: 'hide' }, { role: 'hideOthers' }, { role: 'unhide' }, { type: 'separator' }, { role: 'quit' },
  ] });
  result.push({ label: 'File', submenu: [
    { label: 'Import Video…', enabled: fileEnabled && !context.videoImportBlocked, click: () => dispatch('importVideo') },
    { label: 'Import Folder…', enabled: fileEnabled && !context.videoImportBlocked, click: () => dispatch('importDirectory') },
    { label: `${KARAOKE_PAIR_IMPORT_LABEL}…`, enabled: fileEnabled, click: () => dispatch('importCdg') },
    { type: 'separator' },
    { label: 'Save Session As…', enabled: fileEnabled, click: () => dispatch('backupShow') },
    { label: 'Load Session…', enabled: fileEnabled, click: () => dispatch('restoreShow') },
    { type: 'separator' },
    { label: 'Import Configuration…', enabled: fileEnabled, click: () => dispatch('importConfiguration') },
    { label: 'Export Current Configuration…', enabled: fileEnabled, click: () => dispatch('exportConfiguration') },
    ...(platform !== 'darwin' ? [{ type: 'separator' as const }, { role: 'quit' as const }] : []),
  ] });
  result.push({ label: 'Edit', submenu: [
    { role: 'undo' }, { role: 'redo' }, { type: 'separator' }, { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' },
    { type: 'separator' }, { label: 'Find Song', enabled: fileEnabled, click: () => dispatch('search') }, preferences,
  ] });
  result.push({ label: 'View', submenu: [
    { label: 'Appearance', enabled: !context.busy, submenu: [
      { label: 'Appearance Settings…', click: () => dispatch('appearance') },
      { type: 'separator' },
      ...(['system', 'night', 'day'] as const).map(value => ({ label: value === 'system' ? 'Follow System' : value === 'night' ? 'Night' : 'Day',
        type: 'radio' as const, checked: settings.appearance === value, click: () => dispatch(`appearance:${value}`) })),
    ] },
    { label: 'Choose Accent Color', enabled: !context.busy, submenu: ACCENT_COLORS.map(value => ({
      label: value[0].toUpperCase() + value.slice(1), type: 'radio' as const, checked: settings.accentColor === value,
      click: () => dispatch(`accent:${value}`),
    })) },
    { label: 'Font', enabled: !context.busy, submenu: APPEARANCE_FONTS.map(({ id, label }) => ({
      label, type: 'radio', checked: settings.fontFamily === id, click: () => dispatch(`font:${id}`),
    })) },
    { label: 'Layout', enabled: !context.busy, submenu: [
      { label: 'Standard', type: 'radio', checked: settings.layout === 'standard', click: () => dispatch('layoutStandard') },
      { label: 'Wider Singer Rotation', type: 'radio', checked: settings.layout === 'rotation', click: () => dispatch('layoutRotation') },
      { label: 'Wide Song Library', type: 'radio', checked: settings.layout === 'library', click: () => dispatch('layoutLibrary') },
    ] },
    { type: 'separator' },
    { label: 'Live Queue', enabled: !context.modal, submenu: liveQueueMenu(liveQueue, dispatch) },
    { type: 'separator' },
    { label: 'Zoom In', accelerator: 'CommandOrControl+=', click: () => dispatch('zoomIn') },
    { label: 'Zoom Out', accelerator: 'CommandOrControl+-', click: () => dispatch('zoomOut') },
    { label: 'Reset Zoom', accelerator: 'CommandOrControl+0', click: () => dispatch('resetZoom') },
  ] });
  result.push({ label: 'Playback', submenu: [
    { label: 'Play / Pause', enabled: fileEnabled && context.canPlay, click: () => dispatch('playPause') },
    { label: 'Stop', enabled: context.canStop, click: () => dispatch('stop') },
    { label: 'Restart Current Song', enabled: fileEnabled && context.performanceActive, click: () => dispatch('previous') },
    { label: 'Skip Song…', enabled: fileEnabled && context.performanceActive, click: () => dispatch('skip') },
    { type: 'separator' },
    { label: 'Queue Controls', enabled: fileEnabled, submenu: [
      { label: 'Auto-Approve Requests', type: 'checkbox', checked: settings.autoApprove ?? true, click: () => dispatch('toggleAutoApprove') },
      { type: 'separator' },
      { label: 'Move Up', enabled: context.canMoveQueueUp, click: () => dispatch('queueMoveUp') },
      { label: 'Move Down', enabled: context.canMoveQueueDown, click: () => dispatch('queueMoveDown') },
      { label: 'Remove from Queue', enabled: context.canRemoveQueue, click: () => dispatch('queueRemove') },
      { label: 'Move to Front', enabled: context.canPromoteQueue, click: () => dispatch('queuePromote') },
    ] },
    { type: 'separator' },
    { label: 'Rewind 10 Seconds', enabled: fileEnabled && context.canSeek, click: () => dispatch('seekBackward') },
    { label: 'Forward 10 Seconds', enabled: fileEnabled && context.canSeek, click: () => dispatch('seekForward') },
  ] });
  result.push({ label: 'Window', submenu: [
    { role: 'minimize' }, { role: 'close' }, { type: 'separator' },
    { label: 'Show Host Window', click: () => dispatch('showHostWindow') },
    { label: 'Toggle Host Full Screen', click: () => dispatch('toggleHostFullscreen') },
    { label: 'Panels', enabled: fileEnabled, submenu: [
      { label: 'Choose Visible Panels…', click: () => dispatch('chooseVisiblePanels') },
      { type: 'separator' },
      ...HOST_PANELS.map(({ id, label }) => ({
        label, type: 'checkbox' as const, checked: settings.hostVisiblePanels[id], click: () => dispatch({ type: 'togglePanel', id }),
      })),
      { type: 'separator' },
      { label: 'Reset Visible Panels', click: () => dispatch('resetVisiblePanels') },
      { label: 'Save Current View…', click: () => dispatch('saveWorkspaceView') },
    ] },
    { type: 'separator' },
    { label: 'Open Singer Display', type: 'checkbox', checked: singerDisplayVisible, enabled: fileEnabled, click: () => dispatch('singerDisplay') },
    { label: 'Toggle Singer Display Full Screen', enabled: fileEnabled && singerDisplayVisible, click: () => dispatch('toggleFullscreen') },
    { label: 'Show Event Logs', type: 'checkbox', checked: eventLogsVisible, click: () => dispatch('toggleEventLogs') },
    { label: 'Queue Display', enabled: fileEnabled, submenu: [
      { label: 'Open Queue Display', enabled: fileEnabled, click: () => dispatch({ type: 'queueDisplay', action: 'open' }) },
      { label: 'Move to Display…', enabled: fileEnabled && queueDisplay.visible && queueDisplay.canMove, click: () => dispatch({ type: 'queueDisplay', action: 'move' }) },
      { label: 'Toggle Full Screen', enabled: fileEnabled && queueDisplay.visible, click: () => dispatch({ type: 'queueDisplay', action: 'toggleFullscreen' }) },
      { type: 'separator' },
      { label: 'Previous Page', enabled: fileEnabled && queueDisplay.canPage === true, click: () => dispatch({ type: 'queueDisplay', action: 'previousPage' }) },
      { label: 'Next Page', enabled: fileEnabled && queueDisplay.canPage === true, click: () => dispatch({ type: 'queueDisplay', action: 'nextPage' }) },
    ] },
  ] });
  result.push({ label: 'Help', submenu: [
    { label: 'Documentation', click: () => dispatch('documentation') },
    { label: 'View Logs', click: () => dispatch('viewEventLogs') },
    { label: 'Keyboard Shortcuts', click: () => dispatch('keybindings') },
    { type: 'separator' },
    { label: "What's New", click: () => dispatch('whatsNew') },
    { label: 'Check for Updates', enabled: !context.modal, click: () => dispatch('checkDesktopUpdate') },
    { label: 'Get KaraBooth for Mobile…', enabled: !context.modal, click: () => dispatch('getMobileApp') },
    { type: 'separator' },
    about,
    { label: `About ${BOOTH_PUBLISHER_NAME}`, enabled: !context.modal, click: () => dispatch('aboutPublisher') },
  ] });
  return result;
}
