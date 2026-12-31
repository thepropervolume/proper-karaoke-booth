import { CDG_SMOOTHING } from '../domain/cdg-smoothing';
import { MAX_LATEST_TRACK_DAYS } from '../domain/latest-tracks';
import { APPEARANCE_FONTS } from '../domain/appearance-font';
import { HOST_ZOOM_LEVELS } from '../domain/booth-workspace-settings';
import { DESKTOP_UPDATE_MODES } from '../domain/desktop-update-preference';
import { builtInHostView, findHostWorkspaceView, HOST_PANEL_LIMITS, HOST_PANELS, isHostLayout, selectHostWorkspaceView } from '../domain/host-layout';
import { LIBRARY_RESULT_FIELDS } from '../domain/library-result-fields';
import { PROVIDER_CATALOG_IDS } from '../domain/provider-catalog';
import { ACCENT_COLORS, DEFAULT_SETTINGS, SOURCE_IDS, type Settings } from '../domain/settings';
import { LOGO_POSITIONS } from '../domain/singer-logo-position';
import { ControlError } from './protocol';

export const CONTROL_SETTINGS_ACTIONS = ['set', 'toggle'] as const;
export type ControlSettingsAction = { action: 'set'; key: string; value: unknown } | { action: 'toggle'; key: string };
export type ControlSettingsResult = { key: string; value: unknown; changed: boolean };

type SettingDescription = {
  description: string;
  reason?: string;
  choices?: readonly (string | number)[];
  minimum?: number;
  maximum?: number;
};
type SettingType = 'array' | 'boolean' | 'number' | 'object' | 'string';
export type ControlSettingDefinition = SettingDescription & {
  key: string; type: SettingType; writable: boolean; togglable: boolean; defaultValue: unknown;
};
type SettingEntry = { field: keyof Settings; member?: string; details: SettingDescription };

const privateFile = 'Choose the private file in the desktop Preferences or Sources interface.';
const localPermission = 'Change this authorization preference in the desktop Preferences interface.';
const descriptions = {
  hostHandle: { description: 'Suggested Live Queue room address. Changing this also selects the next room code; an active room keeps its current address. Availability is checked when opening a room.' },
  liveQueueRoomCode: { description: 'Last room code used to open Live Queue.', reason: 'Open a Live Queue session to remember a different code.' },
  autoEnableLiveQueue: { description: 'On launch, reopen Live Queue only when it was enabled when KaraBooth closed. Explicitly ending Live Queue prevents automatic reopening.' },
  smartLiveQueueRecovery: { description: 'Keep an opted-in Live Queue recoverable for up to 15 minutes after quit, crash or restart, preserving its admitted singers. End Session or End Show cancels recovery.' },
  hostSetupPending: { description: 'Whether the desktop is waiting for host onboarding.', reason: 'The first-run workflow manages this flag.' },
  hostZoom: { description: 'Host window zoom percentage.', choices: HOST_ZOOM_LEVELS },
  showRoomQr: { description: 'Show the Live Queue QR code when a room is online.' },
  roomQrUrl: { description: 'Optional public HTTP or HTTPS QR destination. An empty string uses the current room invitation.' },
  hostPreviewPosition: { description: 'Place the singer preview above or below the queue.', choices: ['above', 'below'] },
  hostPanelSizes: { description: 'Saved layout dimensions in pixels for sidebar, queue, preview and libraryQueue.' },
  hostVisiblePanels: { description: 'Visibility of the five host workspace panels.' },
  hostWorkspaceViews: { description: 'The saved workspace views, each with a name, layout, preview position, panel sizes and panel visibility.' },
  hostWorkspaceViewName: { description: 'Apply a saved workspace view by name. An empty string detaches the current layout from a saved view.' },
  singerScreenEnabled: { description: 'Enable the local singer-screen viewer.' },
  singerScreenPort: { description: 'Local port for the singer-screen viewer.', minimum: 1024, maximum: 65535 },
  settingsVersion: { description: 'Version of the persistent desktop preferences format.', reason: 'KaraBooth manages schema migrations.' },
  autoStartQueued: { description: 'Start an approved queued request automatically when the player is idle and its media is ready.' },
  autoAdvance: { description: 'Advance the queue automatically after a song ends or the host skips it.' },
  bumperOnLaunch: { description: 'Allow the selected bumper when the desktop starts.' },
  bumperResumeEnabled: { description: 'Resume a bumper track from its last played position instead of restarting it.' },
  bumperFadeMs: { description: 'Automatic bumper fade duration in milliseconds.', minimum: 500, maximum: 1700 },
  bumperFadeOutMs: { description: 'Bumper fade-out duration in milliseconds. Zero stops instantly.', minimum: 0, maximum: 1700 },
  boothName: { description: 'Public show or host name displayed on the singer screen. Multiple computers can use the same display name.' },
  displayLogoSize: { description: 'Singer-screen logo size percentage.', minimum: 10, maximum: 85 },
  displayLogoPosition: { description: 'Singer-screen logo location.', choices: LOGO_POSITIONS.map(position => position.id) },
  bannerEnabled: { description: 'Show the message banner on the singer screen.' },
  bannerText: { description: 'Message shown in the singer-screen banner.' },
  bannerPosition: { description: 'Put the singer-screen banner at the top or bottom.', choices: ['top', 'bottom'] },
  bannerExpiresAt: { description: 'Banner expiry as an ISO timestamp with time zone, or an empty string for no expiry.' },
  bannerOnLaunch: { description: 'Restore the message banner when KaraBooth starts.' },
  latestTrackDays: { description: 'Days a new recording can appear in Latest Tracks. Zero disables new indicators.', minimum: 0, maximum: MAX_LATEST_TRACK_DAYS },
  showQueueBetweenSongs: { description: 'Show the extended rotation on the singer screen between performances.' },
  showIntermissionPoints: { description: 'Show singer points on the intermission display.' },
  showIntermissionSongsSung: { description: 'Show completed song counts on the intermission display.' },
  queueDisplayContent: { description: 'Show the upcoming rotation or the active singer roster on the separate queue display.', choices: ['rotation', 'all-singers'] },
  showQueueDisplayPoints: { description: 'Show singer points on the separate queue display.' },
  showQueueDisplaySongsSung: { description: 'Show completed song counts on the separate queue display.' },
  queueDisplayLargeText: { description: 'Use larger text on the queue display.' },
  queueDisplayAutoCycle: { description: 'Automatically cycle pages on the queue display.' },
  showQueueCountdown: { description: 'Count down to the next singer, on the queue display and the intermission view, during an interval.' },
  libraryResultFields: { description: 'Visible song-library column IDs. Include title once. Custom metadata IDs use custom:FIELD.', choices: Object.keys(LIBRARY_RESULT_FIELDS) },
  libraryDefaultSort: { description: 'Default song-library sort. Use import-oldest, import-newest or a column ID followed by -asc or -desc.' },
  librarySourceOrder: { description: 'Library source priority for results with equal sort values.', choices: SOURCE_IDS },
  librarySourceFilters: { description: 'Initial song-library filters. An empty list means all enabled sources.', choices: SOURCE_IDS },
  desktopUpdateMode: { description: 'Automatic desktop update behavior.', choices: DESKTOP_UPDATE_MODES },
  includeBuiltInBumpers: { description: 'Make bundled bumper music available.' },
  mobileRoomDiscovery: { description: 'Allow phones to discover the host’s active Live Queue room.' },
  shareIncidents: { description: 'Offer anonymous incident counts to the developer. Never includes song, room, identity or feedback.' },
  photoReviewRequired: { description: 'Require review before guest photos appear on the singer display. False allows compatible guests to choose live display.' },
  allowEveryoneQueueManagement: { description: 'Allow admitted singers to manage waiting queue requests without receiving co-host control.' },
  applauseEnabled: { description: 'Enable applause effects in the show.' },
  applauseVolume: { description: 'Applause volume as a fraction from 0 to 1.', minimum: 0, maximum: 1 },
  pointsEnabled: { description: 'Track show points and credits for singers.' },
  sourceVisibility: { description: 'Enable or disable each saved, community, unmanaged and commercial song source.' },
  fontFamily: { description: 'Host and singer interface font family.', choices: APPEARANCE_FONTS.map(font => font.id) },
  appearance: { description: 'Color theme for KaraBooth.', choices: ['system', 'night', 'day'] },
  accentColor: { description: 'KaraBooth accent color.', choices: ACCENT_COLORS },
  autoApprove: { description: 'Accept new song requests without waiting for host approval.' },
  localControlEnabled: { description: 'Enable the authenticated loopback API and CLI.', reason: localPermission },
  localQueueControlEnabled: { description: 'Allow authenticated local API clients to change the singer queue.', reason: localPermission },
  localPlaybackControlEnabled: { description: 'Allow authenticated local API clients to control show playback.', reason: localPermission },
  rotationMode: { description: 'Order the queue by singer rotation or arrival time.', choices: ['singer', 'fifo'] },
  maxFutureRequestsPerSinger: { description: 'Maximum future requests per singer. Zero means unlimited.', minimum: 0, maximum: 50 },
  layout: { description: 'Apply a built-in host workspace layout.', choices: ['standard', 'rotation', 'library'] },
  metadataFormat: { description: 'Filename interpretation when no metadata template matches.', choices: ['artist-title', 'title-artist', 'filename'] },
  metadataTemplates: { description: 'Ordered filename or folder metadata templates used when importing.' },
  masterVolume: { description: 'Song and applause volume as a fraction from 0 to 1.', minimum: 0, maximum: 1 },
  bumperVolume: { description: 'Bumper music volume as a fraction from 0 to 1.', minimum: 0, maximum: 1 },
  bumperMuted: { description: 'Silence bumper music while keeping its saved volume.' },
  audioOutputId: { description: 'Selected audio output identifier. An empty string follows the system; changing this can pause playback.' },
  autoBumper: { description: 'Play bumper music during eligible interludes.' },
  autoBumperTrackId: { description: 'Track identifier for the automatic bumper.' },
  showNextSingers: { description: 'Show upcoming singers on the singer display.' },
  showDisplayLogo: { description: 'Show the host logo on the singer display.' },
  singerDisplayFullscreen: { description: 'Open the singer window full-screen when applicable.' },
  lyricBackdrop: { description: 'Singer-screen lyric background. Custom uses a file already chosen in Preferences.', choices: ['default', 'none', 'custom'] },
  lyricBackdropFile: { description: 'Private path to the custom MP4 lyric backdrop.', reason: privateFile },
  cdgSmoothing: { description: 'Smoothing for CD+G graphics: none keeps the original pixels, smooth softens them, xbr redraws the lettering with rounder curves and takes more processing.', choices: CDG_SMOOTHING },
  pauseIntervalSeconds: { description: 'Seconds to wait between eligible karaoke performances.', minimum: 0, maximum: 300 },
  retainRemoteMedia: { description: 'Keep supported remote recordings in the host’s selected cache.' },
  karaokeNerdsCacheDirectory: { description: 'Private directory used for downloaded karaoke videos.', reason: 'Choose the directory in desktop Preferences so its ownership can be checked.' },
  ytDlpExecutable: { description: 'Private path to a custom yt-dlp executable.', reason: 'Select the trusted executable on the desktop.' },
  ytDlpChannel: { description: 'Channel used by the managed yt-dlp installation.', choices: ['stable', 'nightly'] },
  ytDlpCookiesEnabled: { description: 'Allow YouTube downloads to use a local cookies file.', reason: localPermission },
  ytDlpCookiesFile: { description: 'Private YouTube cookies file path. An empty path uses cookies.txt in the app data folder.', reason: privateFile },
  providerCatalogEnabled: { description: 'Enable connected third-party catalog searches.' },
  showUnavailableSources: { description: 'Include results from sources that cannot currently be played.' },
  providerCatalogProfiles: { description: 'Private file locations for provider connection profiles.', reason: privateFile },
  sharedCatalogEnabled: { description: 'Search the shared Karaoke Nerds catalog.' },
  sharedCatalogConfigFile: { description: 'Private path to a shared catalog connection profile.', reason: privateFile },
  ratingProfileConfigFile: { description: 'Private path to a host song-rating profile.', reason: privateFile },
  khostBridgeConfigFile: { description: 'Private path to a KHost companion connection profile.', reason: privateFile },
  karaokeNerdsAutoCache: { description: 'Cache Karaoke Nerds recordings for selected brands and artists automatically.' },
  karaokeNerdsBrands: { description: 'List of Karaoke Nerds brands selected for pre-caching.' },
  karaokeNerdsArtists: { description: 'List of artists selected for Karaoke Nerds pre-caching.' },
  songBlacklist: { description: 'Blocked song identities as a JSON array of objects with artist and title fields.' },
  artistBlacklist: { description: 'Blocked artists as a JSON array of exact artist names.' },
  youtubeSearchEnabled: { description: 'Enable curated YouTube karaoke discovery.' },
  youtubeSearchMode: { description: 'Use karaoke-channel hints and approved channels, or only approved channels.', choices: ['karaoke-channels', 'approved-channels'] },
  youtubeApprovedChannels: { description: 'YouTube channel IDs, @handles or supported channel URLs allowed for curated results.' },
  youtubeBlockedChannels: { description: 'YouTube channel IDs, @handles or supported channel URLs excluded from results.' },
} satisfies Record<keyof Settings, SettingDescription>;

const entries = new Map<string, SettingEntry>(
  (Object.keys(descriptions) as (keyof Settings)[]).map(field => [field, { field, details: descriptions[field] }]),
);
for (const member of SOURCE_IDS) entries.set(`sourceVisibility.${member}`, {
  field: 'sourceVisibility', member, details: { description: `Include the ${member} source in song searches and lists.` },
});
for (const { id: member, label } of HOST_PANELS) entries.set(`hostVisiblePanels.${member}`, {
  field: 'hostVisiblePanels', member, details: { description: `Show the ${label} in the host workspace.` },
});
for (const member of Object.keys(HOST_PANEL_LIMITS) as (keyof typeof HOST_PANEL_LIMITS)[]) {
  const [minimum, maximum] = HOST_PANEL_LIMITS[member];
  entries.set(`hostPanelSizes.${member}`, { field: 'hostPanelSizes', member,
    details: { description: `Saved ${member} panel size in pixels.`, minimum, maximum } });
}
for (const member of PROVIDER_CATALOG_IDS) entries.set(`providerCatalogProfiles.${member}`, {
  field: 'providerCatalogProfiles', member, details: { description: `Private connection profile for ${member}.`, reason: privateFile },
});

function entryFor(key: string): SettingEntry {
  const entry = entries.get(key);
  if (!entry) throw new ControlError('invalid-request', 'Choose a known settings key.');
  return entry;
}
function writableEntryFor(key: string): SettingEntry {
  const entry = entryFor(key);
  if (entry.details.reason) throw new ControlError('unsupported', entry.details.reason);
  return entry;
}
function valueOf(settings: Settings, { field, member }: SettingEntry): unknown {
  const value = settings[field];
  return member ? (value as Record<string, unknown>)[member] : value;
}

export function controlSettingsDefinitions(query: URLSearchParams, hostWritable: boolean): { definitions: ControlSettingDefinition[] } {
  if ([...query.keys()].some(key => key !== 'key') || query.getAll('key').length > 1)
    throw new ControlError('invalid-request', 'Provide at most one settings definition key.');
  const key = query.get('key');
  const selected: Iterable<[string, SettingEntry]> = key === null ? entries : [[key, entryFor(key)]];
  return { definitions: [...selected].map(([key, entry]) => {
    const defaultValue = valueOf(DEFAULT_SETTINGS, entry);
    const type = Array.isArray(defaultValue) ? 'array' : typeof defaultValue as SettingType;
    const writable = hostWritable && !entry.details.reason;
    const reason = entry.details.reason ?? (hostWritable ? undefined : 'This host does not provide settings changes.');
    return { key, type, ...entry.details, writable, togglable: writable && type === 'boolean', defaultValue, ...(reason ? { reason } : {}) };
  }) };
}

export function parseControlSettingsAction(input: unknown): ControlSettingsAction {
  if (!input || typeof input !== 'object' || Array.isArray(input))
    throw new ControlError('invalid-request', 'Provide a settings set or toggle action.');
  const value = input as Record<string, unknown>;
  const keys = Object.keys(value).sort().join(',');
  if (typeof value.key !== 'string' || !(
    value.action === 'set' && keys === 'action,key,value' || value.action === 'toggle' && keys === 'action,key'
  )) throw new ControlError('invalid-request', 'Provide a settings set or toggle action.');
  const entry = writableEntryFor(value.key);
  if (value.action === 'toggle' && typeof valueOf(DEFAULT_SETTINGS, entry) !== 'boolean')
    throw new ControlError('invalid-request', 'Toggle accepts a Boolean setting.');
  return value.action === 'set' ? { action: 'set', key: value.key, value: value.value } : { action: 'toggle', key: value.key };
}

/** Build against the current host settings inside its serialized preference writer. */
export function controlSettingsPatch(current: Settings, action: ControlSettingsAction, hostWidth: number): Partial<Settings> {
  const entry = writableEntryFor(action.key);
  const value = action.action === 'set' ? action.value : !valueOf(current, entry);
  if (entry.field === 'hostWorkspaceViewName' && typeof value === 'string' && value) {
    const view = findHostWorkspaceView(current.hostWorkspaceViews, value);
    if (view) return selectHostWorkspaceView(view);
  }
  if (entry.field === 'layout' && isHostLayout(value)) return builtInHostView(value, current.hostPanelSizes, hostWidth);
  return { [entry.field]: entry.member ? { ...current[entry.field] as object, [entry.member]: value } : value };
}

export function controlSettingsResult(key: string, before: Settings, after: Settings): ControlSettingsResult {
  const entry = writableEntryFor(key);
  return { key, value: valueOf(after, entry), changed: JSON.stringify(before) !== JSON.stringify(after) };
}
