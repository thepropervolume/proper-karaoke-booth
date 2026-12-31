import { isCdgSmoothing, type CdgSmoothing } from './cdg-smoothing';
import { DEFAULT_LATEST_TRACK_DAYS, MAX_LATEST_TRACK_DAYS } from './latest-tracks';
import { DEFAULT_LIBRARY_RESULT_FIELDS, DEFAULT_LIBRARY_SORT, isLibraryResultSort, parseLibraryResultFields, type LibraryResultField, type LibraryResultSort } from './library-result-fields';
import { DEFAULT_HOST_LAYOUT, isHostLayout, parseHostLayout, type HostLayoutSettings, type Layout } from './host-layout';
import { PROVIDER_CATALOG_IDS, type ProviderCatalogId } from './provider-catalog';
import { parseArtistBlacklist, parseSongBlacklist, type BlacklistedSong } from './song-blacklist';
import { parseYouTubeChannels, type YouTubeSearchMode } from './youtube-search';
import { isAppearanceFont, type AppearanceFont } from './appearance-font';
import { isDesktopUpdateMode, type DesktopUpdateMode } from './desktop-update-preference';
import { isYtDlpChannel, type YtDlpChannel } from './media-tools';
import { DEFAULT_BUMPER_TRACK, RETIRED_BUMPER_TRACKS, type BumperAudioSettings } from './bumper-settings';
import { DEFAULT_BOOTH_WORKSPACE, validateBoothWorkspace, type BoothWorkspaceSettings } from './booth-workspace-settings';
import { isLogoPosition, type LogoPosition } from './singer-logo-position';
import { DEFAULT_SINGER_QUEUE_SETTINGS, validateSingerQueueSettings, type SingerQueueSettings } from './singer-queue-settings';
export type Theme = 'night' | 'day' | 'system';
export type AccentColor = 'blue' | 'pink' | 'purple';
export const ACCENT_COLORS: readonly AccentColor[] = ['blue', 'pink', 'purple'];
export function nextAccentColor(current: AccentColor): AccentColor {
  return ACCENT_COLORS[(ACCENT_COLORS.indexOf(current) + 1) % ACCENT_COLORS.length];
}
export type RotationMode = 'singer' | 'fifo';
export type { Layout } from './host-layout';
export type LyricBackdrop = 'default' | 'none' | 'custom';
export const SETTINGS_VERSION = 4;
export type PlaybackAutomationSettings = { settingsVersion: number; autoAdvance: boolean; autoStartQueued: boolean; bumperOnLaunch: boolean; bumperResumeEnabled: boolean; bumperFadeMs: number; bumperFadeOutMs: number };
export type SingerBrandingSettings = { boothName: string; displayLogoSize: number; displayLogoPosition: LogoPosition; bannerEnabled: boolean; bannerText: string; bannerPosition: 'top' | 'bottom'; bannerExpiresAt: string; bannerOnLaunch: boolean };
export const SOURCE_IDS = ['local', 'dropbox', 'google-drive', 'ftp', 'karaokenerds', 'youtube', 'karafun', 'partytyme', 'singa', 'sunfly', 'stingray'] as const;
export type SourceId = typeof SOURCE_IDS[number];
export type SourceVisibility = Record<SourceId, boolean>;
export const DEFAULT_SOURCE_VISIBILITY: SourceVisibility = { local: true, dropbox: true, 'google-drive': true, ftp: true, karaokenerds: true, youtube: true, karafun: true, partytyme: true, singa: false, sunfly: true, stingray: true };
const DEFAULT_AUTOMATION_SETTINGS: PlaybackAutomationSettings = { settingsVersion: SETTINGS_VERSION, autoAdvance: true, autoStartQueued: true, bumperOnLaunch: true, bumperResumeEnabled: false, bumperFadeMs: 1000, bumperFadeOutMs: 1000 };
const DEFAULT_SINGER_BRANDING: SingerBrandingSettings = { boothName: 'The Proper Volume Karaoke', displayLogoSize: 50, displayLogoPosition: 'classic', bannerEnabled: false, bannerText: '', bannerPosition: 'bottom', bannerExpiresAt: '', bannerOnLaunch: false };
export type Settings = { allowEveryoneQueueManagement: boolean; latestTrackDays: number; libraryResultFields: LibraryResultField[]; libraryDefaultSort: LibraryResultSort; librarySourceFilters: SourceId[]; librarySourceOrder: SourceId[]; desktopUpdateMode: DesktopUpdateMode; includeBuiltInBumpers: boolean; mobileRoomDiscovery: boolean; shareIncidents: boolean; photoReviewRequired: boolean; applauseEnabled: boolean; applauseVolume: number; pointsEnabled: boolean; sourceVisibility: SourceVisibility; fontFamily: AppearanceFont } & BoothWorkspaceSettings & HostLayoutSettings & PlaybackAutomationSettings & SingerBrandingSettings & SingerQueueSettings & BumperAudioSettings & { ytDlpCookiesFile: string; ytDlpCookiesEnabled: boolean; appearance: Theme; accentColor: AccentColor; autoApprove: boolean; localControlEnabled: boolean; localQueueControlEnabled: boolean; localPlaybackControlEnabled: boolean; rotationMode: RotationMode; maxFutureRequestsPerSinger: number; layout: Layout; metadataFormat: MetadataFormat; metadataTemplates: string[]; masterVolume: number; audioOutputId: string; autoBumper: boolean; autoBumperTrackId: string; showNextSingers: boolean; showDisplayLogo: boolean; singerDisplayFullscreen: boolean; lyricBackdrop: LyricBackdrop; lyricBackdropFile: string; cdgSmoothing: CdgSmoothing; pauseIntervalSeconds: number; retainRemoteMedia: boolean; karaokeNerdsCacheDirectory: string; ytDlpExecutable: string; ytDlpChannel: YtDlpChannel; providerCatalogEnabled: boolean; showUnavailableSources: boolean; providerCatalogProfiles: Record<ProviderCatalogId, string>; sharedCatalogEnabled: boolean; sharedCatalogConfigFile: string; ratingProfileConfigFile: string; khostBridgeConfigFile: string; karaokeNerdsAutoCache: boolean; karaokeNerdsBrands: string[]; karaokeNerdsArtists: string[]; songBlacklist: BlacklistedSong[]; artistBlacklist: string[]; youtubeSearchEnabled: boolean; youtubeSearchMode: YouTubeSearchMode; youtubeApprovedChannels: string[]; youtubeBlockedChannels: string[] };

export const DEFAULT_SETTINGS: Settings = {
  ...DEFAULT_SINGER_QUEUE_SETTINGS, allowEveryoneQueueManagement: false, latestTrackDays: DEFAULT_LATEST_TRACK_DAYS, bumperMuted: false,
  ...DEFAULT_BOOTH_WORKSPACE, libraryResultFields: [...DEFAULT_LIBRARY_RESULT_FIELDS], libraryDefaultSort: DEFAULT_LIBRARY_SORT, librarySourceFilters: [], librarySourceOrder: [...SOURCE_IDS], desktopUpdateMode: 'notify', includeBuiltInBumpers: true, mobileRoomDiscovery: true, shareIncidents: false, photoReviewRequired: true, applauseEnabled: true, applauseVolume: 0.75, pointsEnabled: true, sourceVisibility: { ...DEFAULT_SOURCE_VISIBILITY }, ...DEFAULT_HOST_LAYOUT, ...DEFAULT_AUTOMATION_SETTINGS, ...DEFAULT_SINGER_BRANDING, appearance: 'system', accentColor: 'blue', fontFamily: 'default', autoApprove: true, localControlEnabled: false, localQueueControlEnabled: false, localPlaybackControlEnabled: false, rotationMode: 'singer', maxFutureRequestsPerSinger: 3, layout: 'standard', metadataFormat: 'artist-title', metadataTemplates: [], masterVolume: 1, bumperVolume: 1, audioOutputId: '', autoBumper: true, autoBumperTrackId: DEFAULT_BUMPER_TRACK, showNextSingers: false, showDisplayLogo: true, singerDisplayFullscreen: false, lyricBackdrop: 'default', lyricBackdropFile: '', cdgSmoothing: 'smooth', pauseIntervalSeconds: 0, retainRemoteMedia: true, karaokeNerdsCacheDirectory: '', ytDlpExecutable: '', ytDlpChannel: 'stable', ytDlpCookiesFile: '', ytDlpCookiesEnabled: true, providerCatalogEnabled: true, showUnavailableSources: false, providerCatalogProfiles: { karafun: '', partytyme: '', sunfly: '', stingray: '' }, sharedCatalogEnabled: true, sharedCatalogConfigFile: '', ratingProfileConfigFile: '', khostBridgeConfigFile: '', karaokeNerdsAutoCache: false, karaokeNerdsBrands: [], karaokeNerdsArtists: [], songBlacklist: [], artistBlacklist: [], youtubeSearchEnabled: true, youtubeSearchMode: 'karaoke-channels', youtubeApprovedChannels: [], youtubeBlockedChannels: [] };

function validateCacheSelections(value: unknown, label: string): string[] {
  if (!Array.isArray(value) || value.length > 500) throw new Error(`Invalid Karaoke Nerds ${label} list.`);
  const seen = new Set<string>();
  return value.map(entry => {
    if (typeof entry !== 'string' || /[\x00-\x1f\x7f]/.test(entry)) throw new Error(`Invalid Karaoke Nerds ${label} entry.`);
    const name = entry.trim(), key = name.toLocaleLowerCase('en-US');
    if (!name || name.length > 200 || seen.has(key)) throw new Error(`Invalid or duplicate Karaoke Nerds ${label} entry.`);
    seen.add(key);
    return name;
  });
}

/** Validate the complete file so a typo never silently changes a show setting. */
export function parseSettings(value: unknown): Settings {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Settings must be a JSON object.');
  const original = value as Record<string, unknown>;
  if (original.settingsVersion !== undefined && original.settingsVersion !== 1 && original.settingsVersion !== 2 &&
      original.settingsVersion !== 3 && original.settingsVersion !== SETTINGS_VERSION)
    throw new Error('Unsupported settings version. Use the settings file created by this application version.');
  // Earlier releases wrote the old opt-in default into every file. Adopt the
  // requested automatic interlude behavior once; subsequent opt-outs persist.
  const input: Record<string, unknown> = { ...original, settingsVersion: SETTINGS_VERSION };
  if ((original.settingsVersion === undefined || original.settingsVersion === 1) && original.autoBumper === false) input.autoBumper = true;
  // Keep the old loudness when an existing profile first gains a separate bumper level.
  if (!Object.hasOwn(original, 'bumperVolume') && typeof original.masterVolume === 'number') input.bumperVolume = original.masterVolume;
  // Preserve custom IDs and the choice to exclude bundled music on upgrade.
  if (typeof original.autoBumperTrackId === 'string' && RETIRED_BUMPER_TRACKS.has(original.autoBumperTrackId))
    input.autoBumperTrackId = DEFAULT_BUMPER_TRACK;
  if (original.settingsVersion !== SETTINGS_VERSION && Array.isArray(original.libraryResultFields) &&
      original.libraryResultFields.includes('code') && !original.libraryResultFields.includes('brand'))
    input.libraryResultFields = [...original.libraryResultFields, 'brand'];
  if (input.libraryDefaultSort === 'custom:catalog number-asc') input.libraryDefaultSort = 'catalogNumber-asc';
  if (input.libraryDefaultSort === 'custom:catalog number-desc') input.libraryDefaultSort = 'catalogNumber-desc';
  const unknown = Object.keys(input).filter(key => !Object.hasOwn(DEFAULT_SETTINGS, key));
  if (unknown.length) throw new Error(`Unknown settings: ${unknown.join(', ')}`);
  const merged = { ...DEFAULT_SETTINGS, ...input };
  validateBoothWorkspace(merged);
  validateSingerQueueSettings(merged);
  if (!isDesktopUpdateMode(merged.desktopUpdateMode)) throw new Error('Invalid available updates mechanism.');
  if (typeof merged.autoAdvance !== 'boolean' || typeof merged.autoStartQueued !== 'boolean' || typeof merged.bumperOnLaunch !== 'boolean' || typeof merged.bumperResumeEnabled !== 'boolean' || !Number.isInteger(merged.bumperFadeMs) || merged.bumperFadeMs < 500 || merged.bumperFadeMs > 1700)
    throw new Error('Invalid playback automation settings: fade must be 500–1700 milliseconds.');
  if (!Number.isInteger(merged.bumperFadeOutMs) || merged.bumperFadeOutMs < 0 || merged.bumperFadeOutMs > 1700)
    throw new Error('Invalid playback automation settings: fade-out must be 0–1700 milliseconds.');
  if (typeof merged.boothName !== 'string' || !merged.boothName.trim() || merged.boothName.length > 120 || /[\x00-\x1f\x7f]/.test(merged.boothName) ||
      !isLogoPosition(merged.displayLogoPosition) || !Number.isInteger(merged.displayLogoSize) || merged.displayLogoSize < 10 || merged.displayLogoSize > 85 ||
      typeof merged.bannerEnabled !== 'boolean' || typeof merged.bannerOnLaunch !== 'boolean' || typeof merged.bannerText !== 'string' || merged.bannerText.length > 1000 || /[\x00-\x1f\x7f]/.test(merged.bannerText) ||
      !['top', 'bottom'].includes(merged.bannerPosition) || typeof merged.bannerExpiresAt !== 'string' ||
      merged.bannerExpiresAt !== '' && (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/.test(merged.bannerExpiresAt) || !Number.isFinite(Date.parse(merged.bannerExpiresAt))))
    throw new Error('Invalid singer display branding. Check the booth name, logo size and banner expiry.');
  if (!ACCENT_COLORS.includes(merged.accentColor as AccentColor)) throw new Error('Invalid accent color: choose blue, pink or purple.');
  if (!isAppearanceFont(merged.fontFamily)) throw new Error('Invalid font: choose Booth Default, System Sans, Serif, or Monospace.');
  if (typeof merged.bumperVolume !== 'number' || !Number.isFinite(merged.bumperVolume) || merged.bumperVolume < 0 || merged.bumperVolume > 1)
    throw new Error('Bumper volume must be between 0% and 100%.');
  if (typeof merged.bumperMuted !== 'boolean') throw new Error('Bumper mute must be true or false.');
  if (typeof merged.includeBuiltInBumpers !== 'boolean' || typeof merged.autoBumper !== 'boolean' || typeof merged.autoBumperTrackId !== 'string' || !merged.autoBumperTrackId.trim() || merged.autoBumperTrackId.length > 128 || /[\x00-\x1f\x7f]/.test(merged.autoBumperTrackId)) throw new Error('Invalid automatic bumper settings.');
  if (!['system', 'night', 'day'].includes(merged.appearance as string) || typeof merged.autoApprove !== 'boolean' || !['singer', 'fifo'].includes(merged.rotationMode as string) || !Number.isInteger(merged.maxFutureRequestsPerSinger) || (merged.maxFutureRequestsPerSinger as number) < 0 || (merged.maxFutureRequestsPerSinger as number) > 50 || !isHostLayout(merged.layout) || !['artist-title', 'title-artist', 'filename'].includes(merged.metadataFormat as string) || typeof merged.masterVolume !== 'number' || !Number.isFinite(merged.masterVolume) || merged.masterVolume < 0 || merged.masterVolume > 1 || typeof merged.audioOutputId !== 'string' || merged.audioOutputId.length > 1024 || typeof merged.showNextSingers !== 'boolean' || typeof merged.showDisplayLogo !== 'boolean' || typeof merged.singerDisplayFullscreen !== 'boolean' || !Number.isInteger(merged.pauseIntervalSeconds) || (merged.pauseIntervalSeconds as number) < 0 || (merged.pauseIntervalSeconds as number) > 300)
    throw new Error('Invalid settings: check appearance, queue, library, audio and singer display options.');
  if (typeof merged.sharedCatalogEnabled !== 'boolean' || typeof merged.sharedCatalogConfigFile !== 'string' || merged.sharedCatalogConfigFile.length > 4096 || /[\x00-\x1f\x7f]/.test(merged.sharedCatalogConfigFile) ||
      (merged.sharedCatalogConfigFile !== '' && !/^(?:\/|[a-zA-Z]:[\\/]|\\\\[^\\/]+[\\/][^\\/]+)/.test(merged.sharedCatalogConfigFile))) throw new Error('Invalid shared catalog settings: choose an absolute private configuration path.');
  if (!['default', 'none', 'custom'].includes(merged.lyricBackdrop) || typeof merged.lyricBackdropFile !== 'string' || merged.lyricBackdropFile.length > 4096 || /[\x00-\x1f\x7f]/.test(merged.lyricBackdropFile) ||
      (merged.lyricBackdropFile !== '' && (!/^(?:\/|[a-zA-Z]:[\\/]|\\\\[^\\/]+[\\/][^\\/]+)/.test(merged.lyricBackdropFile) || !/\.mp4$/i.test(merged.lyricBackdropFile))) ||
      (merged.lyricBackdrop === 'custom' && !merged.lyricBackdropFile)) throw new Error('Invalid lyric backdrop: choose the default, solid background, or an absolute custom MP4 path.');
  if (!isCdgSmoothing(merged.cdgSmoothing)) throw new Error('Invalid CD+G smoothing: choose none, smooth or xbr.');
  if (typeof merged.ratingProfileConfigFile !== 'string' || merged.ratingProfileConfigFile.length > 4096 || /[\x00-\x1f\x7f]/.test(merged.ratingProfileConfigFile) || (merged.ratingProfileConfigFile !== '' && !/^(?:\/|[a-zA-Z]:[\\/]|\\\\[^\\/]+[\\/][^\\/]+)/.test(merged.ratingProfileConfigFile))) throw new Error('Invalid rating profile configuration: choose an absolute private JSON file path.');
  if (typeof merged.khostBridgeConfigFile !== 'string' || merged.khostBridgeConfigFile.length > 4096 || /[\x00-\x1f\x7f]/.test(merged.khostBridgeConfigFile) ||
      (merged.khostBridgeConfigFile !== '' && !/^(?:\/|[a-zA-Z]:[\\/]|\\\\[^\\/]+[\\/][^\\/]+)/.test(merged.khostBridgeConfigFile))) throw new Error('Invalid KHost bridge profile: choose an absolute private connection JSON path.');
  if (typeof merged.applauseEnabled !== 'boolean' || typeof merged.pointsEnabled !== 'boolean') throw new Error('Invalid applause or points setting: use true or false.');
  if (typeof merged.applauseVolume !== 'number' || !Number.isFinite(merged.applauseVolume) || merged.applauseVolume < 0 || merged.applauseVolume > 1)
    throw new Error('Invalid applause volume. Choose a level from 0% to 100%.');
  if (typeof merged.shareIncidents !== 'boolean') throw new Error('Choose true or false for incident sharing.');
  if (typeof merged.allowEveryoneQueueManagement !== 'boolean') throw new Error('Invalid guest queue management setting: use true or false.');
  if (typeof merged.photoReviewRequired !== 'boolean') throw new Error('Invalid photo review setting: use true or false.');
  if (typeof merged.mobileRoomDiscovery !== 'boolean') throw new Error('Invalid mobile room discovery setting: use true or false.');
  if (typeof merged.localControlEnabled !== 'boolean' || typeof merged.localQueueControlEnabled !== 'boolean' || typeof merged.localPlaybackControlEnabled !== 'boolean') throw new Error('Invalid local control setting: use true or false.');
  if (typeof merged.providerCatalogEnabled !== 'boolean' || typeof merged.showUnavailableSources !== 'boolean') throw new Error('Invalid provider catalog setting: use true or false.');
  if (!Number.isInteger(merged.latestTrackDays) || merged.latestTrackDays < 0 || merged.latestTrackDays > MAX_LATEST_TRACK_DAYS)
    throw new Error('Invalid new-track window. Enter a whole number of days from 0 to 365.');
  if (!isLibraryResultSort(merged.libraryDefaultSort)) throw new Error('Invalid default library sort. Choose a sort field and direction.');
  const sourceOrder = merged.librarySourceOrder;
  if (!Array.isArray(sourceOrder) || !sourceOrder.every(source => SOURCE_IDS.includes(source)) || new Set(sourceOrder).size !== sourceOrder.length)
    throw new Error('Invalid library source order. List each source at most once.');
  const sourceFilters = merged.librarySourceFilters;
  if (!Array.isArray(sourceFilters) || sourceFilters.length > SOURCE_IDS.length ||
      !sourceFilters.every(source => SOURCE_IDS.includes(source)) || new Set(sourceFilters).size !== sourceFilters.length)
    throw new Error('Invalid library source filters. List each selected source once.');
  const originalVisibility = merged.sourceVisibility;
  // Previously shipped profiles may omit sources introduced after their settings were saved.
  const visibility = originalVisibility && typeof originalVisibility === 'object' && !Array.isArray(originalVisibility)
    ? Object.assign({ dropbox: true, 'google-drive': true, ftp: true, singa: false }, originalVisibility) : originalVisibility;
  if (!visibility || typeof visibility !== 'object' || Array.isArray(visibility) || Object.keys(visibility).length !== SOURCE_IDS.length ||
      SOURCE_IDS.some(id => !Object.hasOwn(visibility, id) || typeof visibility[id] !== 'boolean'))
    throw new Error('Invalid source visibility settings: use true or false for each source.');
  const profiles = merged.providerCatalogProfiles;
  if (!profiles || typeof profiles !== 'object' || Array.isArray(profiles) || Object.keys(profiles).length !== PROVIDER_CATALOG_IDS.length ||
      PROVIDER_CATALOG_IDS.some(id => !Object.hasOwn(profiles, id) || typeof profiles[id] !== 'string' || profiles[id].length > 4096 ||
        /[\x00-\x1f\x7f]/.test(profiles[id]) || (profiles[id] !== '' && !/^(?:\/|[a-zA-Z]:[\\/]|\\\\[^\\/]+[\\/][^\\/]+)/.test(profiles[id])))) {
    throw new Error('Invalid provider catalog profiles: choose absolute private credential file paths.');
  }
  const metadataTemplates = validateMetadataTemplates(merged.metadataTemplates);
  if (typeof merged.ytDlpCookiesEnabled !== 'boolean' || typeof merged.ytDlpCookiesFile !== 'string' ||
      merged.ytDlpCookiesFile.length > 4096 || /[\x00-\x1f\x7f]/.test(merged.ytDlpCookiesFile) ||
      (merged.ytDlpCookiesFile !== '' && !/^(?:\/|[a-zA-Z]:[\\/]|\\\\[^\\/]+[\\/][^\\/]+)/.test(merged.ytDlpCookiesFile)))
    throw new Error('Choose an absolute path for the YouTube cookies file or select the default location.');
  if (!isYtDlpChannel(merged.ytDlpChannel)) throw new Error('Invalid yt-dlp release channel. Choose stable or nightly.');
  if (typeof merged.ytDlpExecutable !== 'string' || merged.ytDlpExecutable.length > 4096 || /[\x00-\x1f\x7f]/.test(merged.ytDlpExecutable) ||
      (merged.ytDlpExecutable !== '' && !/^(?:\/|[a-zA-Z]:[\\/]|\\\\[^\\/]+[\\/][^\\/]+)/.test(merged.ytDlpExecutable))) throw new Error('Invalid yt-dlp executable: use an absolute path or leave blank for the managed build.');
  const directory = merged.karaokeNerdsCacheDirectory;
  if (typeof directory !== 'string' || directory.length > 4096 || /[\x00-\x1f\x7f]/.test(directory) ||
      (directory !== '' && !/^(?:\/|[a-zA-Z]:[\\/]|\\\\[^\\/]+[\\/][^\\/]+)/.test(directory)) ||
      typeof merged.karaokeNerdsAutoCache !== 'boolean' || typeof merged.retainRemoteMedia !== 'boolean')
    throw new Error('Invalid Karaoke Nerds video-cache settings: use an absolute directory.');
  const karaokeNerdsBrands = validateCacheSelections(merged.karaokeNerdsBrands, 'brand');
  const karaokeNerdsArtists = validateCacheSelections(merged.karaokeNerdsArtists, 'artist');
  const songBlacklist = parseSongBlacklist(merged.songBlacklist), artistBlacklist = parseArtistBlacklist(merged.artistBlacklist);
  if (typeof merged.youtubeSearchEnabled !== 'boolean' || !['karaoke-channels', 'approved-channels'].includes(merged.youtubeSearchMode as string))
    throw new Error('Invalid YouTube search settings: choose karaoke channels or approved channels only.');
  const youtubeApprovedChannels = parseYouTubeChannels(merged.youtubeApprovedChannels), youtubeBlockedChannels = parseYouTubeChannels(merged.youtubeBlockedChannels);
  return { ...merged, ...parseHostLayout(merged), libraryResultFields: parseLibraryResultFields(merged.libraryResultFields), librarySourceFilters: SOURCE_IDS.filter(id => sourceFilters.includes(id)), librarySourceOrder: [...sourceOrder, ...SOURCE_IDS.filter(id => !sourceOrder.includes(id))], sourceVisibility: { ...visibility }, providerCatalogProfiles: { ...profiles }, metadataTemplates, karaokeNerdsBrands, karaokeNerdsArtists, songBlacklist, artistBlacklist, youtubeApprovedChannels, youtubeBlockedChannels } as Settings;
}
import { validateMetadataTemplates, type MetadataFormat } from './metadata';
