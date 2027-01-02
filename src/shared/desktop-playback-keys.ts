/** Arrow seeks are a workspace fallback. These widgets own their keyboard input. */
export function playbackArrowIsReserved(target: Element | null): boolean {
  return !!target?.closest([
    'input', 'textarea', 'select', 'summary', 'audio[controls]', 'video[controls]',
    '[contenteditable]:not([contenteditable="false"])', '[aria-activedescendant]', '[data-queue-list]', '[data-song-result]',
    'dialog[open]', '[popover]:popover-open',
    '[role="checkbox"]', '[role="combobox"]', '[role="dialog"]', '[role="grid"]',
    '[role="listbox"]', '[role="menu"]', '[role="menubar"]', '[role="radio"]', '[role="radiogroup"]',
    '[role="scrollbar"]', '[role="separator"]', '[role="slider"]', '[role="spinbutton"]',
    '[role="switch"]', '[role="tab"]', '[role="tablist"]', '[role="toolbar"]', '[role="tree"]', '[role="treegrid"]',
  ].join(','));
}

/** A closed manual popover still exists in the DOM and has a menu role. */
export function playbackOverlayIsOpen(root: ParentNode): boolean {
  return !!root.querySelector('dialog[open], [popover]:popover-open') ||
    [...root.querySelectorAll('[role="menu"]')].some(menu => menu.getClientRects().length > 0);
}

export type PlaybackVolumeAction = 'mute' | 'volumeUp' | 'volumeDown';
export type HardwarePlaybackAction = PlaybackVolumeAction | 'toggle' | 'play' | 'pause' | 'stop' | 'next' | 'previous';

const keyboardActions: ReadonlyMap<string, HardwarePlaybackAction> = new Map([
  ['MediaPlayPause', 'toggle'], ['MediaPlay', 'play'], ['MediaPause', 'pause'], ['MediaStop', 'stop'],
  ['MediaTrackNext', 'next'], ['MediaTrackPrevious', 'previous'],
  ['AudioVolumeMute', 'mute'], ['AudioVolumeUp', 'volumeUp'], ['AudioVolumeDown', 'volumeDown'],
]);

const windowsActions: ReadonlyMap<string, HardwarePlaybackAction> = new Map([
  ['media-play-pause', 'toggle'], ['media-play', 'play'], ['media-pause', 'pause'], ['media-stop', 'stop'],
  ['media-nexttrack', 'next'], ['media-previoustrack', 'previous'],
  ['volume-mute', 'mute'], ['volume-up', 'volumeUp'], ['volume-down', 'volumeDown'],
]);

export function playbackHardwareKey(key: string, code: string): HardwarePlaybackAction | undefined {
  return keyboardActions.get(key) ?? keyboardActions.get(code);
}

export function playbackWindowsCommand(command: string): HardwarePlaybackAction | undefined {
  return windowsActions.get(command);
}

export function isPlaybackVolumeAction(action: unknown): action is PlaybackVolumeAction {
  return action === 'mute' || action === 'volumeUp' || action === 'volumeDown';
}

export function nextPlaybackVolume(action: PlaybackVolumeAction, volume: number, restoreVolume: number): number {
  if (action === 'mute') return volume > 0 ? 0 : restoreVolume;
  return Math.min(1, Math.max(0, (Math.round(volume * 100) + (action === 'volumeUp' ? 5 : -5)) / 100));
}

type MediaCommandSource = 'keyboard' | 'windows' | 'session';

/** A single physical press can reach two platform routes. Same-route rapid
 * presses still count, including a held volume key. */
export class PlaybackMediaCommands {
  private readonly last = new Map<HardwarePlaybackAction, { source: MediaCommandSource; time: number }>();

  accept(action: HardwarePlaybackAction, source: MediaCommandSource, time: number): boolean {
    const key = action === 'play' || action === 'pause' ? 'toggle' : action;
    const previous = this.last.get(key);
    if (previous && previous.source !== source && time - previous.time < 120) return false;
    this.last.set(key, { source, time });
    return true;
  }
}
