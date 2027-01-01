import type { QueueDisplayAction } from '../shared/singer-queue-display';
import type { MenuItemConstructorOptions } from 'electron';
import type { AppAction } from '../domain/app-action';
import { APPEARANCE_FONTS } from '../domain/appearance-font';
import { ACCENT_COLORS, type Settings } from '../domain/settings';
import { DEFAULT_SHORTCUTS, formatShortcut, KARAOKE_PAIR_IMPORT_LABEL, type ShortcutAction, type Shortcuts } from '../domain/shortcuts';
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
const liveQueueSettings = [
  { key: 'allowEveryoneQueueManagement', label: 'Allow Everyone to Manage the Queue' },
  { key: 'autoEnableLiveQueue', label: 'Auto-Enable Live Queue' },
  { key: 'smartLiveQueueRecovery', label: 'Smart Live Queue Recovery' },
] as const;
const betweenSongsSettings = [
  { key: 'showQueueCountdown', label: 'Count Down to the Next Singer' },
  { key: 'bumperResumeEnabled', label: 'Resume Bumper from Last Played Position' },
] as const;
export const SHOW_MENU_SETTING_KEYS = [...liveQueueSettings, ...betweenSongsSettings].map(({ key }) => key);
export type ShowMenuSettingKey = typeof SHOW_MENU_SETTING_KEYS[number];
export type ShowMenuSettings = Partial<Record<ShowMenuSettingKey, boolean>>;

export type ApplicationMenuAction = AppAction | 'refreshDiscover' | 'viewLiveController' | 'copyControllerUrl' | 'editHomeAssistant' | 'reloadHomeAssistant' | 'documentation' | 'about' | 'aboutPublisher' | 'whatsNew' | 'getMobileApp' | 'getKaraStudio' | 'showHostWindow' | 'zoomIn' | 'zoomOut' | 'resetZoom' |
  'viewEventLogs' | 'toggleEventLogs' | 'endShow' | 'importConfiguration' | 'exportConfiguration' | 'resetVisiblePanels' |
  { type: 'togglePanel'; id: HostPanelId } | { type: 'liveQueue'; action: LiveQueueAction } | { type: 'queueDisplay'; action: QueueDisplayAction } |
  { type: 'toggleShowSetting'; key: ShowMenuSettingKey };

export type ApplicationMenuOptions = {
  endShowBusy?: boolean;
  controllerAvailable?: boolean;
  shortcuts?: Shortcuts;
  macMenuSublabels?: boolean;
  invalidTracksAvailable?: boolean;
  incidentLogsVisible?: boolean;
};

export type WorkspaceMenuContext = {
  busy: boolean;
  modal: boolean;
  videoImportBlocked: boolean;
  canPlay: boolean;
  canStop: boolean;
  performanceActive: boolean;
  canSeek: boolean;
  canNavigateBack: boolean;
  canNavigateForward: boolean;
  canMoveQueueUp: boolean;
  canMoveQueueDown: boolean;
  canPromoteQueue: boolean;
  canRemoveQueue: boolean;
};

export const INITIAL_WORKSPACE_MENU_CONTEXT: WorkspaceMenuContext = {
  busy: false, modal: false, videoImportBlocked: false, canPlay: false, canStop: false, performanceActive: false, canSeek: false,
  canMoveQueueUp: false, canMoveQueueDown: false, canPromoteQueue: false, canRemoveQueue: false,
  canNavigateBack: false, canNavigateForward: false,
};

type ShortcutLabel = Pick<MenuItemConstructorOptions, 'label' | 'accelerator' | 'registerAccelerator' | 'sublabel'>;
type LabelShortcut = (label: string, action: ShortcutAction) => ShortcutLabel;
const electronKeys: Record<string, string> = {
  ArrowLeft: 'Left', ArrowRight: 'Right', ArrowUp: 'Up', ArrowDown: 'Down',
  Comma: ',', Period: '.', Slash: '/', Backslash: '\\', Semicolon: ';', Backquote: '`',
  BracketLeft: '[', BracketRight: ']', Minus: '-', Equal: '=',
  NumpadAdd: 'numadd', NumpadSubtract: 'numsub', NumpadMultiply: 'nummult',
  NumpadDivide: 'numdiv', NumpadDecimal: 'numdec',
  MediaTrackNext: 'MediaNextTrack', MediaTrackPrevious: 'MediaPreviousTrack',
  AudioVolumeMute: 'VolumeMute', AudioVolumeUp: 'VolumeUp', AudioVolumeDown: 'VolumeDown',
};

function electronAccelerator(binding: string): string | undefined {
  const parts = binding.split('+');
  const code = parts.pop() ?? '';
  let key = electronKeys[code];
  if (/^(Key[A-Z]|Digit[0-9])$/.test(code)) key = code.slice(-1);
  if (/^Numpad[0-9]$/.test(code)) key = 'num' + code.slice(-1);
  if (/^(?:F\d+|Space|Enter|Escape|Tab|Backspace|Delete|Insert|Home|End|PageUp|PageDown|MediaPlayPause|MediaStop)$/.test(code)) key = code;
  if (!key) return undefined;
  return [...parts.map(modifier => modifier === 'Meta' ? 'Super' : modifier), key].join('+');
}

function displayShortcut(label: string, binding: string | undefined, platform: NodeJS.Platform, macMenuSublabels: boolean): ShortcutLabel {
  if (!binding) return { label };
  // macOS has no display-only key equivalents. Keep focused-window dispatch in charge.
  if (platform === 'darwin' && macMenuSublabels) return { label, sublabel: formatShortcut(binding) };
  const accelerator = platform === 'win32' || platform === 'linux' ? electronAccelerator(binding) : undefined;
  if (accelerator) return { label, accelerator, registerAccelerator: false };
  return { label: label + '    ' + formatShortcut(binding) };
}

export function liveQueueMenu(context: LiveQueueMenuContext, dispatch: (action: ApplicationMenuAction) => void,
  labelShortcut: LabelShortcut = label => ({ label })): MenuItemConstructorOptions[] {
  const item = (label: string, action: LiveQueueAction, enabled: boolean): MenuItemConstructorOptions =>
    ({ label, enabled, click: () => dispatch({ type: 'liveQueue', action }) });
  return [
    { ...item('Enable Live Queue Mode', 'toggle', context.available && !context.busy),
      ...labelShortcut('Enable Live Queue Mode', 'toggleRemoteRoom'), type: 'checkbox', checked: context.active },
    { ...item('Show QR Code', 'toggleQr', context.active && !context.busy), type: 'checkbox', checked: context.active && context.showQr },
    item('Open URL', 'openLink', context.shareable),
    { label: 'Copy to Clipboard', enabled: context.shareable, submenu: [
      item('QR Code Image', 'copyQr', context.shareable),
      item('Live Queue URL', 'copyLink', context.shareable),
    ] },
  ];
}

export function applicationMenu(settings: Pick<Settings, 'appearance' | 'accentColor' | 'fontFamily' | 'layout' | 'hostVisiblePanels'> & Partial<Pick<Settings, 'autoApprove'>> & ShowMenuSettings,
  dispatch: (action: ApplicationMenuAction) => void, platform = process.platform,
  context = INITIAL_WORKSPACE_MENU_CONTEXT, singerDisplayVisible = false, liveQueue = INITIAL_LIVE_QUEUE_MENU_CONTEXT,
  queueDisplay = INITIAL_QUEUE_DISPLAY_MENU_CONTEXT, eventLogsVisible = false, options: ApplicationMenuOptions = {}): MenuItemConstructorOptions[] {
  const fileEnabled = !context.busy && !context.modal;
  const endShowEnabled = !context.modal && !options.endShowBusy;
  const labelShortcut: LabelShortcut = (label, action) =>
    displayShortcut(label, (options.shortcuts ?? DEFAULT_SHORTCUTS)[action]?.[0], platform, options.macMenuSublabels === true);
  const shortcutItem = (label: string, action: ShortcutAction, enabled = true): MenuItemConstructorOptions =>
    ({ ...labelShortcut(label, action), enabled, click: () => dispatch(action) });
  const settingItem = ({ key, label }: { key: ShowMenuSettingKey; label: string }): MenuItemConstructorOptions =>
    ({ label, type: 'checkbox', checked: settings[key] === true, enabled: fileEnabled && typeof settings[key] === 'boolean',
      click: () => dispatch({ type: 'toggleShowSetting', key }) });
  const advancedQueue = liveQueueSettings.map(settingItem);
  const preferences = shortcutItem('Preferences…', 'preferences');
  const about: MenuItemConstructorOptions = { label: 'About', enabled: !context.modal, click: () => dispatch('about') };
  const result: MenuItemConstructorOptions[] = [];
  if (platform === 'darwin') result.push({ label: BOOTH_PRODUCT_NAME, submenu: [
    { ...about, label: `About ${BOOTH_PRODUCT_NAME}` }, { type: 'separator' }, preferences, { type: 'separator' }, { role: 'services' },
    { type: 'separator' }, { role: 'hide' }, { role: 'hideOthers' }, { role: 'unhide' }, { type: 'separator' }, { role: 'quit' },
  ] });
  result.push({ label: 'File', submenu: [
    shortcutItem('Import Files…', 'importVideo', fileEnabled && !context.videoImportBlocked),
    shortcutItem('Import Folder…', 'importDirectory', fileEnabled && !context.videoImportBlocked),
    shortcutItem(`${KARAOKE_PAIR_IMPORT_LABEL}…`, 'importCdg', fileEnabled),
    { type: 'separator' },
    { label: 'Manage Files and Folders…', enabled: fileEnabled, click: () => dispatch('manageFiles') },
    { label: 'Remove Folder…', enabled: fileEnabled && !context.videoImportBlocked, click: () => dispatch('removeFolder') },
    { label: 'Refresh Local Library', enabled: fileEnabled && !context.videoImportBlocked, click: () => dispatch('refreshLocalLibrary') },
    { label: 'Refresh Discover Metadata', enabled: fileEnabled && !context.videoImportBlocked, click: () => dispatch('refreshDiscover') },
    { type: 'separator' },
    shortcutItem('Save Session As…', 'backupShow', fileEnabled),
    shortcutItem('Load Session…', 'restoreShow', fileEnabled),
    { type: 'separator' },
    { label: 'Import Configuration…', enabled: fileEnabled, click: () => dispatch('importConfiguration') },
    { label: 'Export Current Configuration…', enabled: fileEnabled, click: () => dispatch('exportConfiguration') },
    ...(platform !== 'darwin' ? [{ type: 'separator' as const }, { role: 'quit' as const }] : []),
  ] });
  result.push({ label: 'Edit', submenu: [
    { role: 'undo' }, { role: 'redo' }, { type: 'separator' }, { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' },
    { type: 'separator' }, shortcutItem('Find Song', 'search', fileEnabled), preferences,
    { label: 'Home Assistant Options…', enabled: fileEnabled, click: () => dispatch('editHomeAssistant') },
    { label: 'Reload Home Assistant Options', enabled: fileEnabled, click: () => dispatch('reloadHomeAssistant') },
  ] });
  result.push({ label: 'Show', submenu: [
    { label: 'Live Queue', enabled: !context.modal, submenu: [
      ...liveQueueMenu(liveQueue, dispatch, labelShortcut),
      { type: 'separator' },
      { label: 'Advanced', enabled: advancedQueue.some(item => item.enabled), submenu: advancedQueue },
    ] },
    { label: 'Private-Network Controller', enabled: fileEnabled, submenu: [
      { label: 'Controller Preferences…', click: () => dispatch('settings:remote-host') },
      { label: 'Copy Controller URL', enabled: options.controllerAvailable === true, click: () => dispatch('copyControllerUrl') },
      { label: 'View Live Controller', enabled: options.controllerAvailable === true, click: () => dispatch('viewLiveController') },
    ] },
    { label: 'Manage Show', enabled: endShowEnabled, submenu: [
      { label: 'End Show…', enabled: endShowEnabled, click: () => dispatch('endShow') },
    ] },
    { label: 'Between Songs', enabled: fileEnabled, submenu: betweenSongsSettings.map(settingItem) },
    { type: 'separator' },
    { label: 'Invalid Tracks', enabled: fileEnabled && options.invalidTracksAvailable === true, click: () => dispatch('showInvalidTracks') },
  ] });
  result.push({ label: 'View', submenu: [
    { label: 'My Sources', enabled: fileEnabled, click: () => dispatch('showSources') },
    { label: 'Account Songbook', enabled: fileEnabled, click: () => dispatch('showAccountSongbook') },
    { label: 'Discover', enabled: fileEnabled, click: () => dispatch('showDiscover') },
    { type: 'separator' },
    { label: 'Appearance', enabled: !context.busy, submenu: [
      shortcutItem('Appearance Settings…', 'appearance'),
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
      { ...shortcutItem('Standard', 'layoutStandard'), type: 'radio', checked: settings.layout === 'standard' },
      { ...shortcutItem('Wider Singer Rotation', 'layoutRotation'), type: 'radio', checked: settings.layout === 'rotation' },
      { ...shortcutItem('Wide Song Library', 'layoutLibrary'), type: 'radio', checked: settings.layout === 'library' },
    ] },
    { type: 'separator' },
    { label: 'Zoom In', accelerator: 'CommandOrControl+=', click: () => dispatch('zoomIn') },
    { label: 'Zoom Out', accelerator: 'CommandOrControl+-', click: () => dispatch('zoomOut') },
    { label: 'Reset Zoom', accelerator: 'CommandOrControl+0', click: () => dispatch('resetZoom') },
  ] });
  result.push({ label: 'Playback', submenu: [
    shortcutItem('Play / Pause', 'playPause', fileEnabled && context.canPlay),
    shortcutItem('Stop', 'stop', context.canStop),
    shortcutItem('Restart Current Song', 'previous', fileEnabled && context.performanceActive),
    shortcutItem('Skip Song…', 'skip', fileEnabled && context.performanceActive),
    { label: platform === 'darwin' ? 'Key & Tempo…' : 'Key && Tempo…', enabled: fileEnabled && context.performanceActive, click: () => dispatch('showTrackAdjustments') },
    { type: 'separator' },
    shortcutItem('Toggle Mute', 'mute', fileEnabled),
    shortcutItem('Volume Up', 'volumeUp', fileEnabled),
    shortcutItem('Volume Down', 'volumeDown', fileEnabled),
    { type: 'separator' },
    { label: 'Queue Controls', enabled: fileEnabled, submenu: [
      { label: 'Auto-Approve Requests', type: 'checkbox', checked: settings.autoApprove ?? true, click: () => dispatch('toggleAutoApprove') },
      { type: 'separator' },
      { label: 'Move Up', enabled: context.canMoveQueueUp, click: () => dispatch('queueMoveUp') },
      { label: 'Move Down', enabled: context.canMoveQueueDown, click: () => dispatch('queueMoveDown') },
      { ...labelShortcut('Remove from Queue', 'removeRequest'), enabled: context.canRemoveQueue, click: () => dispatch('queueRemove') },
      { label: 'Move to Front', enabled: context.canPromoteQueue, click: () => dispatch('queuePromote') },
    ] },
    { type: 'separator' },
    shortcutItem('Rewind 10 Seconds', 'seekBackward', fileEnabled && context.canSeek),
    shortcutItem('Forward 10 Seconds', 'seekForward', fileEnabled && context.canSeek),
    shortcutItem('Rewind 60 Seconds', 'seekBackwardMinute', fileEnabled && context.canSeek),
    shortcutItem('Forward 60 Seconds', 'seekForwardMinute', fileEnabled && context.canSeek),
  ] });
  result.push({ label: 'Window', submenu: [
    { ...displayShortcut('Back', 'Alt+ArrowLeft', platform, options.macMenuSublabels === true),
      enabled: !context.busy && context.canNavigateBack, click: () => dispatch('navigateBack') },
    { ...displayShortcut('Forward', 'Alt+ArrowRight', platform, options.macMenuSublabels === true),
      enabled: !context.busy && context.canNavigateForward, click: () => dispatch('navigateForward') },
    { type: 'separator' },
    { role: 'minimize' }, { role: 'close' }, { type: 'separator' },
    { label: 'Show Host Window', click: () => dispatch('showHostWindow') },
    shortcutItem('Toggle Host Full Screen', 'toggleHostFullscreen'),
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
    { ...shortcutItem('Open Singer Display', 'singerDisplay', fileEnabled), type: 'checkbox', checked: singerDisplayVisible },
    shortcutItem('Toggle Singer Display Full Screen', 'toggleFullscreen', fileEnabled && singerDisplayVisible),
    { label: 'Singer Display Preferences…', enabled: fileEnabled, click: () => dispatch('settings:singer-display') },
    { label: 'Show Event Logs', type: 'checkbox', checked: eventLogsVisible, click: () => dispatch('toggleEventLogs') },
    { label: 'Show Incident Logs', type: 'checkbox', checked: options.incidentLogsVisible === true,
      enabled: fileEnabled && options.incidentLogsVisible !== undefined, click: () => dispatch('toggleIncidentLogs') },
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
    shortcutItem('Keyboard Shortcuts', 'keybindings'),
    { type: 'separator' },
    { label: "What's New", click: () => dispatch('whatsNew') },
    { label: 'Check for Updates', enabled: !context.modal, click: () => dispatch('checkDesktopUpdate') },
    { label: 'Resources', enabled: !context.modal, submenu: [
      { label: 'Download Mobile App', enabled: !context.modal, click: () => dispatch('getMobileApp') },
      { label: 'Download KaraStudio Desktop App', enabled: !context.modal, click: () => dispatch('getKaraStudio') },
    ] },
    { type: 'separator' },
    about,
    { label: `About ${BOOTH_PUBLISHER_NAME}`, enabled: !context.modal, click: () => dispatch('aboutPublisher') },
  ] });
  return result;
}
