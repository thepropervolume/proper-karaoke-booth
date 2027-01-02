import type { ShortcutAction } from './shortcuts';
import type { AccentColor, Theme } from './settings';
import type { AppearanceFont } from './appearance-font';

/** The menu and focused-window shortcuts dispatch the same named actions. */
export type AppAction = 'navigateBack' | 'navigateForward' | `settings:${SettingsSection}` | ShortcutAction | 'showSources' | 'showAccountSongbook' | 'manageFiles' | 'removeFolder' | 'refreshLocalLibrary' | 'showDiscover' | 'showTrackAdjustments' | 'showInvalidTracks' | 'toggleIncidentLogs' | 'checkDesktopUpdate' | 'saveWorkspaceView' | 'toggleAutoApprove' | 'queueMoveUp' | 'queueMoveDown' | 'queuePromote' | 'queueRemove' | 'chooseVisiblePanels' | `appearance:${Theme}` | `accent:${AccentColor}` | `font:${AppearanceFont}`;
export type PreferenceAction = 'importConfiguration' | 'exportConfiguration' | 'viewEventLogs' | 'copyLiveQueueQr';
export type SettingsSection = 'general' | 'appearance' | 'library' | 'queue' | 'remote-host' | 'keyboard-shortcuts' | 'ratings' |
  'blacklist' | 'youtube' | 'karaoke-nerds-cache' | 'updates' | 'audio' | 'displays' | 'singer-display' | 'queue-display' |
  'integrations' | 'home-assistant' | 'advanced' | 'api' | 'cli' | 'external-configuration' |
  'audio-display' | 'local-control' | 'configuration-files';
