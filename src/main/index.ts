import { scheduleShowTimer, type ShowTimer } from './show-timer';
import { IncidentStore, PlaybackWatchdog, PreparationFailures } from './incident-store';
import { recordIncident } from './show-incidents';
import { parseIncidentAction, type IncidentCategory, type IncidentAction } from '../shared/incidents';
import { invalidRecording, invalidateTrack, recordingIdentity, restoreTrack, type InvalidTrack } from '../domain/invalid-tracks';
import { isSingerRequestAdjustments } from '../shared/track-adjustments';
import { partnerIds, performerIds, validAdditionalSingers } from '../domain/performers';
import { libraryDate, libraryDuration } from '../domain/library-result-fields';
import { MobileRoomBeacon } from './mobile-room-beacon';
import { TrackAdjustments, TrackAdjustmentDefaults } from './track-adjustments';
// Application composition root: the host owns durable state; renderers ask for
// actions and report playback facts. Provider credentials and media paths stay here.
import { app, BrowserWindow, clipboard, ClipboardItem, dialog, ipcMain, Menu, nativeImage, nativeTheme, protocol, screen, shell, type MessageBoxOptions } from 'electron';
import desktopIdentity from '../../assets/branding/desktop-identity.json';
import { createHash, randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, mkdtempSync } from 'node:fs';
import { unlink, readFile, lstat, mkdir, open, rm } from 'node:fs/promises';
import { basename, dirname, extname, isAbsolute, join, relative, sep } from 'node:path';
import { userInfo } from 'node:os';
import { Readable } from 'node:stream';
import { applyCommand, createInitialState, isVersionAllowed, orderedFuture, requestSingersAvailable, remainingPauseSeconds, searchableVersions, visibleVersions, versionRejection, type Actor, type Command, type Outcome, type ShowState, type Version } from '../domain';
import { parseHostSongAnnotations } from '../domain/host-song-annotations';
import { nextSingerReturnAt } from '../domain/singer-availability';
import { disambiguateSingerNames } from '../domain/singer-names';
import { KJ_PICKS_ID, type HistoryEntry } from '../domain/collections';
import { DesktopSongbook, desktopSongbookVault } from './desktop-songbook';
import { planPlaylistSave } from './playlist-save';
import { isAccountTarget } from '../domain/playlist-save';
import { isMissingSongStatus, normalizeMissingRequest } from '../domain/missing-request';
import { metadataForImport } from '../domain/metadata';
import { LibraryFolders, pathKey } from './library-folders';
import { applyFilenameMetadata, previewMetadata, refreshFilenameMetadata } from './metadata-preview';
import { readEmbeddedMp4, type EmbeddedMetadataResult } from './embedded-metadata';
import { LibraryMediaMetadata, MAX_LIBRARY_METADATA_BATCH, readImportedVideoReleaseDate } from './library-media-metadata';
import { Store, type StoredMedia, mediaPathKey } from './store';
import { isVersionSuperseded, SUPERSEDED_RECORDING } from '../domain/preferred-recordings';
import { readSettings, writeSettings } from './settings';
import { DEFAULT_SETTINGS, nextAccentColor, type Settings } from '../domain/settings';
import { SettingsUpdateQueue } from './settings-update-queue';
import { bundledCliLauncher, installControlCli } from './cli-installer';
import { applySettingsPatch } from './settings-patch';
import { saveWithDiscoveryRevision } from './source-settings';
import { DEFAULT_SHORTCUTS, SHORTCUT_ACTIONS, seekShortcutOffset, type PlaybackSeekOffset, type ShortcutAction, type Shortcuts } from '../domain/shortcuts';
import { PlaybackMediaCommands, isPlaybackVolumeAction, nextPlaybackVolume, playbackHardwareKey, playbackWindowsCommand,
  type HardwarePlaybackAction, type PlaybackVolumeAction } from '../shared/desktop-playback-keys';
import { readShortcuts, writeShortcuts } from './shortcuts';
import type { AppAction } from '../domain/app-action';
import { DEFAULT_HOST_VISIBLE_PANELS } from '../domain/host-layout';
import { applicationMenu, BOOTH_PRODUCT_NAME, BOOTH_PUBLISHER_NAME, INITIAL_WORKSPACE_MENU_CONTEXT, liveQueueMenu, SHOW_MENU_SETTING_KEYS,
  type ApplicationMenuAction, type LiveQueueAction, type ShowMenuSettings, type WorkspaceMenuContext } from './application-menu';
import { HOST_ZOOM_LEVELS, resolveBoothTheme, roomShareUrl } from '../domain/booth-workspace-settings';
import { liveQueueQrBitmap } from '../domain/live-queue-qr';
import { DiagnosticLog } from './diagnostic-log';
import { EventLog } from './event-log';
import { EventLogWindow } from './event-log-window';
import { makeConfiguration, mergeConfiguration, readConfiguration, saveConfiguration } from './booth-configuration';
import { openDocumentationWindow } from './documentation-window';
import { QUEUE_DISPLAY_ACTIONS, type QueueDisplayAction, type QueueDisplayStatus } from '../shared/singer-queue-display';
import { StartupSplash } from './startup-splash';
import { LocalControlServer } from '../control/server';
import type { ImmediateControlOperation, ShowEndStatus } from '../control/operations';
import { endShowState } from '../domain/end-show';
import { ControlError } from '../control/protocol';
import { readControlHomeAssistant } from '../control/home-assistant';
import { HomeAssistantEntities } from './home-assistant-entities';
import { HomeAssistantMqtt } from './home-assistant-mqtt';
import { HomeAssistantMqttSettingsStore } from './home-assistant-settings';
import type { HomeAssistantMqttStatus } from '../shared/home-assistant-settings';
import { projectControlRoom, type ControlRoomAction } from '../control/room';
import { controlSettingsPatch, controlSettingsResult, type ControlSettingsAction } from '../control/settings';
import { projectControlQueue, type ControlQueueEnvelope } from '../control/queue';
import { projectControlLibrary } from '../control/library';
import { projectProviderSubscriptionStatus } from '../control/provider-status';
import { guestSourceForVersion, sourceForVersion, sourceIsVisible } from '../domain/source-visibility';
import { isSubscribedCatalogSource } from '../domain/guest-sources';
import type { LocalControlUiStatus } from '../renderer/LocalControlSettings';
import { parseLaunchIntent, sessionLaunchFile, sessionSavePath } from './launch-intent';
import { loadLogo, saveLogo } from './logo';
import { BumperCatalog } from './bumper-catalog';
import { BumperController, type BumperTrack } from './bumper-controller';
import { BumperDisplayOutput } from './bumper-display-output';
import { effectiveBumperVolume } from '../domain/bumper-settings';
import type { AudioRouteNotice } from '../shared/audio-route-notice';
import { ApplauseOutput } from './applause-output';
import { applauseGenerationUnchanged, captureApplauseGeneration } from './applause-generation';
import { normalizeGuestPhoto, PhotoDisplayOutput } from './photo-display-output';
import { DesktopPhotoReview } from './desktop-photo-review';
import { builtInBumperTracks } from './bumper-builtins';
import { serveBumper } from './bumper-media';
import { HostRemoteLifecycle } from './remote-host-lifecycle';
import { createLanHostProvider } from './remote-provider';
import { RemoteAuthorityCoordinator } from './remote-authority-coordinator';
import { guestKaraokeNerdsPage, RemoteCatalog, type RemoteCatalogProviders, type RemoteCatalogTrack } from './remote-catalog';
import { projectSongMetadata, PROVIDER_RECORDING_METADATA } from '../domain/guest-song-metadata';
import { karaFunAccountReady, karaFunCatalogNumber } from '../domain/karafun';
import { InternetQueueClient, localPresenceIdentity } from './internet-queue-client';
import { mobileCoHostRoomLink } from '../remote/internet-session-control';
import { DjAlertDispatcher, type DjAlertRoom } from './dj-direct-alerts';
import { PermanentCoHosts, type CoHostAuthority } from './cohost-access';
import { parseCoHostChange, type CoHostShow, type CoHostTurn } from '../domain/cohost';
import { matchesCatalogQuery, normalizeGuestCatalogQuery } from '../domain/guest-catalog-search';
import { loadOrCreateRoomDeviceKey } from './room-device-key';
import { createRemoteHostStaticHandler, createSingerStaticHandler } from './remote-static';
import { RemoteHostController } from './remote-host-controller';
import { projectHostControllerShow } from '../domain/remote-host-controller';
import { MediaStalled, withMediaProgress, fingerprintMedia, fingerprintPlaybackMedia, mediaIdentityMatches, type MediaIdentity } from './media-verification';
import { inspectMediaLocation, MediaReview } from './media-review';
import { startPolicyError } from './playback-policy';
import { hasMp4MediaBoxes, openVerifiedMediaFile, VerifiedMediaFileError } from './verified-media-file';
import { cachedVideoIdentityMatches, inspectCachedVideo, sameStoredMedia } from './cached-video-integrity';
import { DropboxCloud } from './dropbox-cloud';
import { DropboxApiError } from './dropbox-api';
import { DROPBOX_PUBLIC_APP_KEY, dropboxAppKey } from './dropbox-authorization';
import { isManagedLibraryProvider, isManagedLibrarySource, type ManagedLibraryProvider, type ManagedLibrarySourceState } from '../domain/managed-library';
import { ManagedLibrary } from './managed-library';
import { QueuedCloudMedia, QueuedMediaPreparation, type CloudRecording, type PreparedCloudMedia } from './queued-cloud-media';
import { TpvKitMediaCache, type PreparedTpvKit } from './tpvkit-media';
import { tpvKitTiming } from '../domain/tpvkit-timing';
import { indexManagedLibrary, type ManagedLibraryEntry } from './managed-library-index';
import { indexDropboxFolder } from './dropbox-library';
import { isDropboxId } from '../domain/dropbox-cloud';
import { DropboxMediaChanged, fingerprintDropboxPlayback } from './dropbox-media';
import type { ImportSelection } from '../domain/import-job';
import { mediaErrorDetail, mediaVerificationDetail } from './media-error-message';
import { isInitialVideoFailure } from '../display/media-error';
import { mediaRange } from './media-range';
import { ImportJob, KaraokeImportFileError } from './import-job';
import { inspectTpvKit, type TpvKitMetadata } from './tpvkit';
import { cdgSourceMatches, checkCdgSong, isDirectCdg, linkCdgSong, readCdgSong, type CdgSong, type CdgSource } from './cdg-song';
import { CdgImport } from './cdg-import';
import { DIRECT_IMPORT_EXTENSIONS } from './import-job';
import { LYRIC_FILE_EXTENSIONS } from './lrc-import';
import type { LocalLyricPairFormat } from '../domain/library-recording-format';
import { lyricBackdropPath, validateLyricBackdropFile } from './lyric-backdrop';
import { ShowBackup } from './show-backup';
import { InvalidShowBackupError, prepareShowRestore, type PreparedShowRestore, type RestoreResult } from './show-restore';
import { HistoryExport } from './history-export';
import { PlaylistTransfer } from './playlist-transfer';
import { DisplayFullscreen } from './display-fullscreen';
import { QueueDisplayWindow } from './queue-display-window';
import { projectSingerQueue, showFullQueueBetweenSongs } from './singer-queue-projection';
import type { SingerQueueDisplayState } from '../shared/singer-queue-display';
import { selectSingerDisplay } from './display-placement';
import { readSingerDisplayId, writeSingerDisplayId } from './display-placement-store';
import { HostTransport, PlaybackPreparationPending, type MediaRecovery, type PlaybackDeferral, type TransportResult } from './host-transport';
import { parseCatalogBrowseFilter, type CatalogBrowseFilter } from '../domain/catalog-browse';
import { LocalCommunityBrowser, type LocalCatalogResult, type LocalCatalogTrack } from './karaokenerds-local-browser';
import { SharedCatalogConnection } from './shared-catalog-connection';
import { SongRatingsConnection } from './song-ratings-connection';
import { HostSongRatings } from './host-song-ratings';
import { compileSongBlacklist } from '../domain/song-blacklist';
import { YouTubeSearchService } from './youtube-search';
import { parseYouTubeSubscriptions } from '../domain/youtube-search';
import { SingerScreenFrameHub, SingerScreenServer } from './singer-screen-server';
import { SingerScreenCapture } from './singer-screen-capture';
import type { SingerScreenUiStatus, SingerPreviewFrame } from '../renderer/SingerPreview';
import { recordingKeyFor, type RecordingKey } from '../domain/song-rating';
import { isYouTubePlayerActive, openYouTubePlayer } from './youtube-player-window';
import { YouTubeAudioGate } from './youtube-audio-gate';
import { YouTubeDownloads } from './youtube-download';
import { QueuedVideoDownloads } from './queued-video-downloads';
import { catalogRecording, catalogRequest, isCatalogRequestTrack, type CatalogRequestTrack } from '../domain/catalog-request';
import { DiscoverClient } from './discover-client';
import type { DiscoverScope } from './discover-index';
import { validDiscoverQuery, type DiscoverRefreshStatus } from '../domain/discover';
import { ConfirmedCommunityRecordings, exactLocalRecording } from './exact-local-recording';
import { songIdentity } from '../domain/song-identity';
import { AutomaticBumper } from './automatic-bumper';
import { ShowAdvance } from './show-advance';
import { stageNextApproved } from './stage-next';
import { StartIntentFence } from './start-intent';
import { DesktopBulkCache } from './karaokenerds-desktop-cache';
import { DownloadCleanupReviews } from './download-cleanup-review';
import { cacheUsage, trashKaraokeNerdsCache } from './media-cache-inventory';
import { inspectYtDlpVideo } from './karaokenerds-ytdlp';
import { VideoDurationCache } from './video-duration-cache';
import { resolveYtDlpExecutable, type YtDlpLaunch } from './youtube-tools';
import { ManagedMediaTools, ManagedMediaToolsError, pinnedYtDlp } from './managed-media-tools';
import { ffmpegStatus, installMissingFfmpeg } from './ffmpeg-setup';
import { DEFAULT_YOUTUBE_COOKIES_FILENAME, isYtDlpChannel, type YtDlpChannel } from '../domain/media-tools';
import { youtubeCookieDefaultAvailable } from './youtube-cookies';
import { isSingaSource, streamingSourceLabel, youtubeIdentity } from '../domain/streaming-source';
import { singaFinishCommand, singaRecording, singaTransportError, type SingaResult } from '../domain/singa-browser';
import { PlaybackTimeline } from './playback-timeline';
import { LocalShowPresence } from './local-show-presence';
import { ShowReports } from './show-reports';
import { LocalShowPresenceConsent } from './local-show-presence-consent';
import { createLocalPresenceTransport } from './local-show-presence-http';
import { applicationUserData } from './user-data-path';
import { ProviderCatalogService, lookupKaraFunCatalogDuets } from './provider-catalog-service';
import { karaFunRecording } from '../domain/karafun-request';
import { ACCOUNT_CATALOG_IDS, isProviderCatalogId } from '../domain/provider-catalog';
import { parseHostPolicy } from './host-policy';
import { KaraFunAccount } from './karafun-account';
import { KaraFunSessionVault } from './karafun-session-vault';
import { KaraFunHost } from './karafun-host';
import { PartyTymeAccount } from './partytyme-account';
import { ProviderCredentialVault, ProviderReauthenticationMarker, readProviderCredentials } from './provider-credentials';
import { PartyTymeHost } from './partytyme-host';
import { PartyTymeMediaCache, type PartyTymePrepared } from './partytyme-media';
import { KaraFunMediaCache, type KaraFunPreparedMedia } from './karafun-media';
import { KaraFunMixer } from './karafun-mixer';
import { BoothDesktopUpdates } from './desktop-updates';

protocol.registerSchemesAsPrivileged([{ scheme: 'tpv-media', privileges: { standard: true, secure: true, stream: true, supportFetchAPI: true, corsEnabled: true } }]);
let host: BrowserWindow | null = null;
let startupSplash: StartupSplash | null = null;
let hostWindowPainted = false;
let desktopUpdates: BoothDesktopUpdates | undefined;
let diagnostics: DiagnosticLog | undefined;
let eventLog: EventLog | undefined;
let incidents: IncidentStore | undefined;
let incidentLogsVisible = false;
const preparationFailures = new PreparationFailures();
const watchdog = new PlaybackWatchdog();
let watchdogTimer: ReturnType<typeof setInterval> | undefined;
let hostRecoveryAt = 0;
let display: BrowserWindow | null = null;
const applauseOutput = new ApplauseOutput(request => {
  if (!display || display.isDestroyed() || !displayReady) throw new Error('The singer player is unavailable.');
  display.webContents.send('display:applause', request);
});
const photoOutput = new PhotoDisplayOutput(request => {
  if (!display || display.isDestroyed() || !displayReady) throw new Error('The singer player is unavailable.');
  display.webContents.send('display:photo', request);
});
let photoClearId: string | undefined;
const photoReview = new DesktopPhotoReview(() => {
  if (shuttingDown || !host || host.isDestroyed()) return;
  try { host.webContents.send('host:photo-review-changed'); } catch { /* Refresh can reload the review queue. */ }
}, () => {
  photoOutput.clear();
  if (display && !display.isDestroyed() && displayReady) {
    photoClearId = randomUUID();
    try { display.webContents.send('display:photo-clear', photoClearId); }
    catch { photoClearId = undefined; }
  }
  singerCapture.invalidate();
});
let displayFullscreen: DisplayFullscreen | null = null;
let displayId: number | null = null;
let displayOutputIds = new Set<number>();
let store: Store<ShowState>;
let desktopSongbook: DesktopSongbook;
async function hostSongbookView() {
  if (!desktopSongbook.status().signedIn) return desktopSongbook.view();
  const matches = await discoverClient?.recordings(desktopSongbook.catalogVideos()) ?? [];
  if (shuttingDown || !desktopSongbook.status().signedIn) return { state: 'signed-out' as const };
  const catalog = new Map<string, CatalogRequestTrack>();
  if (matches.length && settings.sourceVisibility.karaokenerds && !state.policy.ageRestricted && state.policy.includeVersionIds === null) {
    const blacklist = compileSongBlacklist(settings);
    const existing = new Set(state.versions.flatMap(row => row.source?.provider === 'youtube' ? [row.source.videoId] : []));
    const excluded = new Set(state.policy.excludeVersionIds);
    for (const track of matches) {
      if (isCatalogRequestTrack(track) && !existing.has(track.youtubeId) && !blacklist.isBlocked(track) &&
          !excluded.has('catalog:youtube:' + track.youtubeId)) catalog.set(track.youtubeId, track);
    }
  }
  // Reproject the current receipt after the asynchronous lookup. No prior
  // account, show, preference or recording selection is captured by the wait.
  return desktopSongbook.view(visibleVersions(state, settings).filter(version => sourceIsVisible(version, settings.sourceVisibility)),
    store.mediaFingerprints(), internetQueue?.activeSongbookRoomId(), catalog, state.showId);
}
let trackAdjustments: TrackAdjustments;
let localShowPresence: LocalShowPresence | undefined;
let localShowPresenceConsent: LocalShowPresenceConsent;
let showReports: ShowReports | undefined;
let showReportFailureLogged = false;
function writeShowReport(write: (reports: ShowReports) => void): void {
  if (!showReports) return;
  try { write(showReports); }
  catch {
    if (!showReportFailureLogged) diagnostics?.record('show-reports-write-failed');
    showReportFailureLogged = true;
  }
}
const libraryMediaMetadata = new LibraryMediaMetadata();
let karaFunAccount: KaraFunAccount;
let partyTymeAccount: PartyTymeAccount;
let partyTymeHost: PartyTymeHost;
const providerFilePickers = new Set<'Party Tyme' | 'KaraFun'>();
let activePartyTyme: { generation: string; versionId: string; media: PartyTymePrepared; revision: number } | null = null;
const mobileRoomBeacon = new MobileRoomBeacon();
let karaFunHost: KaraFunHost;
let activeKaraFun: { generation: string; versionId: string; media: KaraFunPreparedMedia; revision: number } | null = null;
type KitPlayback = { media: PreparedTpvKit; timing: ReturnType<typeof tpvKitTiming> };
let activeTpvKit: (KitPlayback & { generation: string; versionId: string; linked: StoredMedia }) | null = null;
let preparingTpvKit: PreparedTpvKit | undefined;
/** The playing CDG song, unpacked in memory. Its ZIP is read again only for the next Play. */
let activeCdg: { song: CdgSong; generation: string; versionId: string; linked: StoredMedia } | null = null;
let tpvKitCache: TpvKitMediaCache | undefined;
type KitRecording = { versionId: string; path: string; fingerprint: string };
function kitRecording(version: Version | undefined): KitRecording | undefined {
  if (version?.localFormat !== 'tpvkit' || version.source) return;
  const media = store.media(version.id);
  return media && { versionId: version.id, path: media.path, fingerprint: media.fingerprint };
}
function retainPreparedKits(): void {
  tpvKitCache?.setRetained([...queuedTpvKits.readyValues().map(value => value.media),
    ...(activeTpvKit ? [activeTpvKit.media] : []), ...(preparingTpvKit ? [preparingTpvKit] : [])]);
}
function kitPreparationError(error: unknown): string {
  return error instanceof Error ? safePlaybackError(error.message) : 'The TPV Kit could not be prepared.';
}
const queuedTpvKits = new QueuedMediaPreparation<KitRecording, KitPlayback>(
  async (recording, signal) => {
    const media = await tpvKitCache!.prepare(recording.path, recording.fingerprint, signal);
    return { media, timing: tpvKitTiming(media.metadata) };
  },
  () => {
    retainPreparedKits();
    if (shuttingDown) return;
    if (playbackTransition) showAdvance.changed();
    else try { broadcast(); } catch { /* The verified cache remains available for Play. */ }
  },
  (recording, error) => {
    if (shuttingDown) return;
    const version = state.versions.find(item => item.id === recording.versionId);
    const detail = kitPreparationError(error);
    eventLog?.record('error', 'Playback', `Could not prepare TPV Kit${version ? ` “${version.title}”` : ''}. ${detail}`, undefined, 'TPV Kit');
    if (host && !host.isDestroyed()) host.webContents.send('host:show-notice', `TPV Kit · ${detail}`, 'error', recoveryForMedia(recording.versionId));
  },
  recording => JSON.stringify([recording.versionId, recording.path, recording.fingerprint]), () => 'tpvkit',
  (recording, error) => failedPreparation(recording.versionId, kitPreparationError(error)));
let hostRatings: HostSongRatings;
let dropboxCloud: DropboxCloud | undefined;
let managedLibrary: ManagedLibrary | undefined;
const managedPlaybackMedia = new Map<string, StoredMedia>();
let clearingTransferCache = false;
function cloudPreparationError(error: unknown): string {
  if (error instanceof Error && error.name === 'TimeoutError') return 'Preparing the video timed out.';
  if (error instanceof Error && error.name === 'Error' && !('code' in error)) return error.message;
  const code = error && typeof error === 'object' && 'code' in error ? error.code : undefined;
  if (code === 'ENOENT' || code === 'ENOTDIR') return 'The source file could not be found. Refresh its folder in My Sources.';
  return mediaVerificationDetail(error, false);
}
function reportCloudPreparationFailure(recording: CloudRecording, error: unknown): void {
  if (shuttingDown) return;
  const version = state.versions.find(item => item.id === recording.versionId);
  const label = streamingSourceLabel(recording.source);
  const detail = safePlaybackError(cloudPreparationError(error));
  const song = version ? ' for “' + version.title + '”' : '';
  eventLog?.record('error', 'Playback', 'Preparation failed' + song + '. ' + detail, undefined, label);
  if (host && !host.isDestroyed())
    host.webContents.send('host:show-notice', label + ' · Could not prepare a queued song. ' + detail, 'error', recoveryForMedia(recording.versionId));
}
const queuedCloudMedia = new QueuedCloudMedia(async (recording, signal) => {
  const { versionId, source } = recording;
  const check = AbortSignal.any([signal, AbortSignal.timeout(300_000)]);
  // Another request for the current Dropbox recording can share its verified
  // path. Redownloading it would delete the file used by the live player.
  const alreadyPlaying = state.requests.some(request => request.id === state.playback?.requestId && request.versionId === versionId);
  const dropbox = source.provider === 'dropbox'
    ? (alreadyPlaying ? dropboxCloud?.mediaFor(versionId) : undefined) ?? await dropboxCloud!.prepare(versionId, source, check).catch(error => {
      // Dropbox publishes its lost authorization before rejecting this download,
      // fencing future queue work for the same account.
      if (error instanceof DropboxApiError && error.reason === 'auth') reportCloudPreparationFailure(recording, error);
      throw error;
    }) : undefined;
  const path = source.provider === 'dropbox' ? dropbox!.path : await managedLibrary!.file(source, check);
  const { identity, fingerprint } = await fingerprintPlaybackMedia(path, check);
  if (dropbox && dropbox.fingerprint !== fingerprint) throw new Error('The Dropbox video did not pass its integrity check.');
  if (!await hasMp4MediaBoxes(path, identity)) throw new Error('The video is not a complete MP4. Wait for the download or sync to finish and try again.');
  check.throwIfAborted();
  return { media: dropbox ?? { id: versionId, path, fingerprint }, identity };
}, () => {
  if (shuttingDown) return;
  if (!playbackTransition) {
    try { broadcast(); } catch { /* Preparation is still available to the playback path. */ }
  } else showAdvance.changed();
}, reportCloudPreparationFailure, (recording, error) => failedPreparation(recording.versionId, cloudPreparationError(error)));
function cloudRecording(version: Version | undefined): CloudRecording | undefined {
  const source = version?.source;
  if (version && (source?.provider === 'dropbox' || isManagedLibrarySource(source))) return { versionId: version.id, source };
}
function connectedRecordingAvailable(version: Version): boolean {
  if (isManagedLibrarySource(version.source)) return managedLibrary?.available(version.source) === true;
  return version.source?.provider !== 'dropbox' || dropboxCloud?.available(version.source) === true;
}

function playbackMedia(id: string): StoredMedia | undefined {
  return managedPlaybackMedia.get(id) ?? dropboxCloud?.mediaFor(id) ?? store.media(id);
}

function pruneConnectedMedia(): void {
  if (playbackTransition) return;
  const activeId = state.requests.find(request => request.id === state.playback?.requestId)?.versionId;
  dropboxCloud?.prune(activeId, queuedCloudMedia.retainedIds());
  for (const id of managedPlaybackMedia.keys()) if (id !== activeId) managedPlaybackMedia.delete(id);
}

let communityBrowser: LocalCommunityBrowser | null = null;
let videoDurations: VideoDurationCache | undefined;
let sharedCatalog: SharedCatalogConnection | null = null;
const confirmedCommunityRecordings = new ConfirmedCommunityRecordings();
function communityRecordingScope(): string {
  const config = catalogConfigFile();
  return JSON.stringify([sourceVisibilityRevision, settings.sharedCatalogEnabled, config, existsSync(config)]);
}
function withKnownVideoDurations(tracks: LocalCatalogTrack[]): LocalCatalogTrack[] {
  return tracks.map(track => {
    if (track.durationSeconds !== undefined || !track.youtubeId) return track;
    const durationSeconds = videoDurations?.duration(track.youtubeId);
    return durationSeconds === undefined ? track : { ...track, durationSeconds };
  });
}

async function filteredCatalogResult(result: LocalCatalogResult, signal?: AbortSignal): Promise<LocalCatalogResult> {
  if (result.status !== 'ready') return result;
  const blacklist = compileSongBlacklist(settings);
  const tracks = result.tracks.filter(track => !blacklist.isBlocked(track));
  if (result.source !== 'offline-cache') {
    const scope = communityRecordingScope();
    confirmedCommunityRecordings.remember(scope, tracks, Date.now());
    if (settings.sourceVisibility.local) {
      const songs = new Set(tracks.filter(track => track.catalogNumber).map(songIdentity).filter(Boolean));
      const files: StoredMedia[] = [];
      if (songs.size) for (const version of state.versions) {
        if (version.source || version.removedFromLibrary || !songs.has(songIdentity(version)) || !isVersionAllowed(state, version.id, settings)) continue;
        const file = store.media(version.id);
        if (!file || file.dropbox || extname(file.path).toLowerCase() !== '.mp4') continue;
        files.push(file);
        if (files.length === 4) break;
      }
      if (files.length) {
        const deadline = AbortSignal.timeout(1_250);
        const budget = signal ? AbortSignal.any([signal, deadline]) : deadline;
        await libraryMediaMetadata.verifyCatalogFiles(files, budget);
      }
    }
    signal?.throwIfAborted();
    if (shuttingDown || scope !== communityRecordingScope()) return { status: 'unavailable', tracks: [], limited: false, lastSuccess: null };
  }
  return { ...result, tracks: withKnownVideoDurations(tracks) };
}
function catalogConfigFile(): string { return settings.sharedCatalogConfigFile || join(app.getPath('userData'), 'catalog-connection.json'); }
async function searchKaraokeNerds(query: unknown, cursor?: unknown, signal?: AbortSignal, browse?: CatalogBrowseFilter): Promise<LocalCatalogResult> {
  signal?.throwIfAborted();
  const revision = sourceVisibilityRevision;
  const unavailable = { status: 'unavailable', tracks: [], limited: false, lastSuccess: null } as const;
  if (!settings.sourceVisibility.karaokenerds) return { status: 'ready', tracks: [], limited: false, lastSuccess: null };
  const config = catalogConfigFile();
  if (settings.sharedCatalogEnabled && settings.sharedCatalogConfigFile && !existsSync(config))
    return { status: 'configuration-error', tracks: [], limited: false, lastSuccess: null };
  if (settings.sharedCatalogEnabled && existsSync(config) && sharedCatalog) {
    const result = await sharedCatalog.search(config, query, cursor, signal, browse);
    if (shuttingDown || revision !== sourceVisibilityRevision || !settings.sharedCatalogEnabled || config !== catalogConfigFile()) return { ...unavailable, tracks: [] };
    return filteredCatalogResult(result, signal);
  }
  if (settings.sharedCatalogEnabled && sharedCatalog && !settings.sharedCatalogConfigFile) {
    const result = await sharedCatalog.publicSearch(query, cursor, signal, browse);
    if (shuttingDown || revision !== sourceVisibilityRevision || !settings.sharedCatalogEnabled ||
        settings.sharedCatalogConfigFile || existsSync(catalogConfigFile())) return { ...unavailable, tracks: [] };
    return filteredCatalogResult(result, signal);
  }
  if (!communityBrowser) throw new Error('Catalog unavailable.');
  return filteredCatalogResult(communityBrowser.search(query, cursor, browse), signal);
}
function ratingConfigFile(): string { return settings.ratingProfileConfigFile || join(app.getPath('userData'), 'rating-connection.json'); }
let activeRatingPath = '';
let activeRatings: SongRatingsConnection | null = null;
function ratingsConnection(): SongRatingsConnection {
  const path = ratingConfigFile();
  if (!activeRatings || path !== activeRatingPath) { activeRatingPath = path; activeRatings = new SongRatingsConnection(path, { requireConfig: !!settings.ratingProfileConfigFile }); }
  return activeRatings;
}
let state: ShowState;
let settings: Settings;
let discoverClient: DiscoverClient | undefined;
let discoverScan: NodeJS.Timeout | undefined;
let discoverUpdates: NodeJS.Timeout | undefined;
let refreshingDiscover = false;

function discoverScope(browse: boolean): DiscoverScope {
  const saved = new Set<string>();
  const counts = new Map<string, number>();
  if (browse) {
    const seen = new Set<string>();
    const now = Date.now();
    for (const item of store.collections.snapshot().history) {
      const time = Date.parse(item.at);
      if (item.outcome !== 'completed' || !(time >= now - 90 * 86400000 && time <= now) || seen.has(item.generationId)) continue;
      seen.add(item.generationId);
      counts.set(item.versionId, (counts.get(item.versionId) ?? 0) + 1);
    }
  }
  const library = (browse ? searchableVersions(state, { ...settings, recordingFilenames }) : state.versions)
    .filter(row => !row.removedFromLibrary && (!browse || sourceIsVisible(row, settings.sourceVisibility) && connectedRecordingAvailable(row)))
    .map(row => {
      const youtubeId = row.source?.provider === 'youtube' ? row.source.videoId : undefined;
      if (youtubeId) saved.add(row.id);
      const label = [row.source ? streamingSourceLabel(row.source) : row.localFormat === 'tpvkit' ? 'TPVKIT' : 'Local file',
        row.djCode, row.trackNumber].filter(Boolean).join(' · ');
      return { id: row.id, artist: row.artist, title: row.title, label, youtubeId };
    });
  const blockedVideos = state.versions.flatMap(row => row.source?.provider === 'youtube' && !saved.has(row.id) ? [row.source.videoId] : []);
  return { library, recent: [...counts], blockedVideos,
    catalogAllowed: settings.sourceVisibility.karaokenerds,
    includeNew: !state.policy.ageRestricted && state.policy.includeVersionIds === null,
    excluded: state.policy.excludeVersionIds, songBlacklist: settings.songBlacklist, artistBlacklist: settings.artistBlacklist };
}

function notifyDiscoverRefresh(status: DiscoverRefreshStatus) {
  if (!shuttingDown && host && !host.isDestroyed()) host.webContents.send('host:discover-refresh', status);
}

// Manual refresh is shared by File, Collections, the CLI and signed Home Assistant
// controls. Acknowledge the request promptly even if a catalog download takes time.
function startDiscoverRefresh() {
  if (shuttingDown || !discoverClient) throw new ControlError('unavailable', 'Discover is unavailable.');
  if (refreshingDiscover) return { status: 'in-progress' };
  if (restorePending || restoreRequest || endShowActive() || workspaceMenuContext.modal ||
      removingLibraryMedia || relinking || catalogImportActive() || cdgImport?.active())
    throw new ControlError('busy', 'Complete the pending desktop action first.');
  const show = state.showId;
  const work = discoverClient.scan(discoverScope(false), true);
  refreshingDiscover = true;
  notifyDiscoverRefresh('refreshing');
  void work.catch(() => 'unavailable' as const).then(source => {
    refreshingDiscover = false;
    if (state.showId !== show || source === 'unavailable') notifyDiscoverRefresh('unavailable');
    else notifyDiscoverRefresh(settings.sourceVisibility.karaokenerds ? source : 'offline');
  });
  return { status: 'started' };
}

function requestDiscoverRefresh() {
  try { startDiscoverRefresh(); }
  catch (error) { notifyDiscoverRefresh(error instanceof ControlError && error.code === 'busy' ? 'busy' : 'unavailable'); }
}

function scheduleDiscoverScan() {
  if (!discoverClient || shuttingDown) return;
  clearTimeout(discoverScan);
  discoverScan = setTimeout(() => {
    if (shuttingDown || !discoverClient) return;
    if (catalogImportActive() || cdgImport?.active()) { scheduleDiscoverScan(); return; }
    try { void discoverClient.scan(discoverScope(false)); }
    catch { /* A cache refresh must never interrupt a show. */ }
  }, 2500);
  discoverScan.unref();
}
let managedMediaTools: ManagedMediaTools | undefined;
function mediaTools(): ManagedMediaTools {
  if (!managedMediaTools) {
    const uid = process.platform === 'linux' ? process.getuid?.() : undefined;
    const fallbackRoots = uid === undefined ? [] : [
      join(app.getPath('home'), '.cache', 'karabooth-managed-tools'),
      join(app.getPath('temp'), `karabooth-managed-tools-${uid}`),
    ];
    managedMediaTools = new ManagedMediaTools(join(app.getPath('userData'), 'managed-tools'), fetch, pinnedYtDlp, fallbackRoots);
  }
  return managedMediaTools;
}
async function resolveMediaDownloader(selected: string, channel: YtDlpChannel): Promise<YtDlpLaunch> {
  if (selected || !pinnedYtDlp(channel)) return { executable: await resolveYtDlpExecutable(selected) };
  return { executable: await mediaTools().prepare(channel), nodeExecutable: process.execPath };
}
const startIntentFence = new StartIntentFence();
// Every durable authority install records the selected turn before callbacks or
// notifications, even if later work fails. This catches selection ABA changes.
let queueDisplayResetKey = 0;
function installShowState(next: ShowState, origin: 'desktop' | 'live-queue' = 'desktop'): void {
  const previous = state;
  const sameShow = previous?.showId === next.showId && previous?.hostEpoch === next.hostEpoch;
  if (!sameShow) { preparationFailures.reset(); queueDisplayResetKey++; photoReview.reset(settings?.photoReviewRequired ?? true); }
  state = next;
  if (previous?.versions !== next.versions) scheduleDiscoverScan();
  if (settings) startIntentFence.observe(state, settings, Date.now());
  if (!sameShow || previous === next) return;
  recordShowEvents(previous, next, origin);
  if (!previous.playback && !next.playback && settings?.autoStartQueued && !showAdvance.isArmed()) {
    const previousRequests = new Map(previous.requests.map(request => [request.id, request.status]));
    const approved = next.requests.some(request => (request.status === 'accepted' || request.status === 'staged') &&
      (previousRequests.get(request.id) === 'pending' || !previousRequests.has(request.id)));
    if (approved) {
      autoStageSuspended = false;
      showAdvance.arm('queued');
    }
  }
}
function recordShowEvents(previous: ShowState, next: ShowState, origin: 'desktop' | 'live-queue'): void {
  if (!eventLog || previous === next) return;
  const earlier = new Map(previous.requests.map(request => [request.id, request]));
  const song = (id: string) => {
    const version = next.versions.find(item => item.id === id) ?? previous.versions.find(item => item.id === id);
    return version ? '"' + version.title + '"' + (version.artist ? ' by "' + version.artist + '"' : '') : 'a song';
  };
  for (const request of next.requests) {
    const before = earlier.get(request.id);
    if (before?.status === request.status) continue;
    if (!before) {
      const names = performerIds(request)
        .flatMap(id => next.singers.find(singer => singer.id === id)?.name ?? []);
      const singer = names.length ? names.map(name => '"' + name + '"').join(' & ') : 'The host';
      const verb = request.status === 'pending' ? ' requested ' : ' queued ';
      const source = origin === 'live-queue' ? ' through Live Queue' : '';
      const pending = request.status === 'pending' ? ' (awaiting approval)' : '';
      eventLog.record('info', 'Queue', singer + verb + song(request.versionId) + source + pending + '.');
    } else if (before.status === 'pending' && ['accepted', 'staged'].includes(request.status)) {
      eventLog.record('success', 'Queue', 'Approved ' + song(request.versionId) + '.');
    } else if (['rejected', 'removed', 'withdrawn'].includes(request.status)) {
      const action = request.status[0].toUpperCase() + request.status.slice(1);
      eventLog.record('info', 'Queue', action + ' the request for ' + song(request.versionId) + '.');
    } else if (request.status === 'skipped' || request.status === 'completed') {
      eventLog.record(request.status === 'completed' ? 'success' : 'info', 'Playback',
        (request.status === 'completed' ? 'Finished ' : 'Skipped ') + song(request.versionId) + '.');
    }
  }
  const playback = next.playback;
  if (playback && (previous.playback?.generationId !== playback.generationId || previous.playback?.status !== playback.status)) {
    const request = next.requests.find(item => item.id === playback.requestId);
    if (request) {
      const action = playback.status === 'paused' ? 'Paused' : previous.playback?.generationId === playback.generationId ? 'Resumed' : 'Started';
      eventLog.record('info', 'Playback', action + ' ' + song(request.versionId) + '.');
    }
  } else if (!playback && previous.playback) {
    const request = next.requests.find(item => item.id === previous.playback?.requestId);
    if (request && request.status !== 'completed' && request.status !== 'skipped')
      eventLog.record('info', 'Playback', 'Stopped ' + song(request.versionId) + '.');
  }
  if (previous.promotedRequestId !== next.promotedRequestId && next.promotedRequestId) {
    const request = next.requests.find(item => item.id === next.promotedRequestId);
    if (request) eventLog.record('info', 'Queue', 'Moved ' + song(request.versionId) + ' to the front.');
  }
  if (previous.manualQueueOrder?.join(',') !== next.manualQueueOrder?.join(','))
    eventLog.record('debug', 'Queue', next.manualQueueOrder?.length ? 'Manual rotation order updated.' : 'Automatic rotation order restored.');
}

const providerCatalog = new ProviderCatalogService(() => ({ providerCatalogEnabled: settings.providerCatalogEnabled, providerCatalogProfiles: settings.providerCatalogProfiles, sourceVisibility: settings.sourceVisibility, policy: state.policy, songBlacklist: settings.songBlacklist, artistBlacklist: settings.artistBlacklist, karaFunConnected: karaFunAccountReady(karaFunAccount?.status()) }));
const youtubeSearch = new YouTubeSearchService(() => ({ ...settings, youtubeSearchEnabled: settings.youtubeSearchEnabled && settings.sourceVisibility.youtube, policy: state.policy }), { resolveExecutable: resolveMediaDownloader });
// In-flight discovery replies must not reappear after a source is toggled.
let sourceVisibilityRevision = 0;
const guestProviderCatalog: RemoteCatalogProviders = {
  localMetadata: id => libraryMediaMetadata.cachedFor(id, () => store.media(id)),
  localAddedDates: () => libraryMediaMetadata.guestAddedDates(),
  sources: () => {
    const { sourceVisibility } = settings;
    return [
      ...(sourceVisibility.local || sourceVisibility['google-drive'] && managedLibrary?.connected('google-drive') ||
        sourceVisibility.ftp && managedLibrary?.connected('ftp') ? ['local' as const] : []),
      ...(sourceVisibility.dropbox && dropboxCloud?.hasSelection() ? ['dropbox' as const] : []),
      ...(sourceVisibility.karaokenerds ? ['karaokenerds' as const] : []),
      ...(sourceVisibility.karafun && karaFunAccount.guestPremiumAvailable() ? ['karafun' as const] : []),
      ...(sourceVisibility.partytyme && partyTymeAccount.guestPremiumAvailable() ? ['partytyme' as const] : []),
      ...(sourceVisibility.youtube ? ['youtube' as const] : []),
    ];
  },
  generation: source => JSON.stringify([sourceVisibilityRevision,
    source === 'karafun' ? [karaFunAccount.revision(), karaFunAccount.guestPremiumGeneration()] :
      source === 'partytyme' ? partyTymeAccount.revision() :
        source === 'karaokenerds' ? [settings.sharedCatalogEnabled, settings.sharedCatalogConfigFile] :
          [settings.youtubeSearchEnabled, settings.youtubeSearchMode, settings.youtubeApprovedChannels, settings.youtubeBlockedChannels, settings.ytDlpExecutable, settings.ytDlpChannel]]),
  async search(source, query, signal): Promise<RemoteCatalogTrack[]> {
    signal.throwIfAborted();
    if (source === 'karafun') {
      if (!settings.sourceVisibility.karafun) return [];
      const rows = await karaFunAccount.guestSearch(query, signal);
      return rows.map(song => {
        const recording = { provider: 'karafun', catalog: song.catalog, songId: song.songId } as const;
        return { title: song.title, artist: song.artist, rating: song.explicit === false ? 'clean' : song.explicit === true ? 'explicit' : 'unrated',
          source: recording, metadata: projectSongMetadata({ ...PROVIDER_RECORDING_METADATA.karafun, durationSeconds: song.durationSeconds,
            bpm: song.bpm, musicalKey: song.musicalKey, dateAdded: song.dateAdded, releaseDate: song.releaseDate,
            isDuet: song.isDuet, explicit: song.explicit, catalogNumber: karaFunCatalogNumber(recording),
            trackNumber: song.catalog === 'catalog' ? song.songId : undefined }) };
      });
    }
    if (source === 'partytyme') {
      if (!settings.sourceVisibility.partytyme || !partyTymeAccount.guestPremiumAvailable()) return [];
      const rows = await partyTymeAccount.search(query, signal);
      return rows.map(song => ({ title: song.title, artist: song.artist, rating: 'unrated',
        metadata: projectSongMetadata({ ...PROVIDER_RECORDING_METADATA.partytyme, durationSeconds: song.durationSeconds, explicit: song.explicit }),
        source: { provider: 'partytyme', catalog: 'consumer', videoId: song.videoId } }));
    }
    if (source === 'karaokenerds') return [];
    // Give guest lookups an independent receipt/cancellation lifetime. They
    // cannot cancel the desktop host’s search or replace its selection.
    const search = new YouTubeSearchService(() => ({ ...settings, youtubeSearchEnabled: settings.youtubeSearchEnabled && settings.sourceVisibility.youtube, policy: state.policy }), { resolveExecutable: resolveMediaDownloader });
    const result = await search.search(query, { signal });
    return result.songs.map(song => ({ title: song.title, artist: song.artist ?? '', rating: 'unrated', reverseTitleGuess: song.metadataSource === 'video-title',
      metadata: projectSongMetadata({ channelName: song.channelName, durationSeconds: song.durationSeconds, uploadDate: song.dateAdded }),
      source: { provider: 'youtube', videoId: song.videoId } }));
  },
  async pageKaraokeNerds(query, cursor, signal) {
    const result = await searchKaraokeNerds(query, cursor ?? undefined, signal);
    return guestKaraokeNerdsPage(result, cursor);
  },
};
const singerFrames = new SingerScreenFrameHub();
const singerScreenServer = new SingerScreenServer(singerFrames);
// A restored checkbox must not trigger a Windows inbound firewall prompt at launch.
let singerScreenRequested = process.platform !== 'win32';
let singerScreenError = '';
let outputRecovery: { generation: string; revision: number; reported: boolean } | null = null;
function previewFrame(): SingerPreviewFrame {
  const frame = singerFrames.current;
  return frame ? { image: `data:image/jpeg;base64,${frame.jpeg.toString('base64')}`, width: frame.width, height: frame.height } : null;
}
singerFrames.subscribe(() => { if (host && !host.isDestroyed()) host.webContents.send('host:singer-preview', previewFrame()); });
const singerCapture = new SingerScreenCapture(singerFrames, {
  hasDemand: () => !shuttingDown && (!!settings && settings.hostVisiblePanels.preview && !!host && !host.isDestroyed() && host.isVisible() || singerScreenServer.status().viewers > 0 || !!internetQueue?.screenSharing),
  capture: async () => {
    const window = display;
    if (!window || window.isDestroyed() || !displayReady || photoClearId) return null;
    const image = await window.webContents.capturePage(undefined, { stayHidden: true, stayAwake: true });
    if (window !== display || window.isDestroyed() || !displayReady || photoClearId || image.isEmpty()) return null;
    const size = image.getSize(), scale = Math.min(1, 1600 / size.width, 1000 / size.height);
    const scaled = image.resize({ width: Math.max(1, Math.round(size.width * scale)), height: Math.max(1, Math.round(size.height * scale)), quality: 'best' });
    return { jpeg: scaled.toJPEG(80), ...scaled.getSize() };
  },
});
function singerScreenStatus(): SingerScreenUiStatus {
  const value = singerScreenServer.status();
  const error = singerScreenError || (value.state === 'failed' ? 'The singer-screen listener stopped unexpectedly. Retry sharing or choose another port.' : '');
  return { status: error ? 'error' : value.state === 'listening' ? 'running' : 'stopped', port: value.port,
    urls: value.urls, ...(value.localUrl ? { localUrl: value.localUrl } : {}),
    viewers: value.viewers, maximumViewers: value.maxViewers, ...(error ? { message: error } : {}) };
}
async function reconcileSingerScreen(): Promise<void> {
  singerScreenError = '';
  try {
    if (shuttingDown || endShowActive() || !settings.singerScreenEnabled || !singerScreenRequested) await singerScreenServer.stop();
    else await singerScreenServer.start({ port: settings.singerScreenPort });
  } catch { singerScreenError = 'The singer-screen port could not be opened. Check whether another app uses it, or choose a different port in Preferences → Singer Display.'; }
}
let choosingProviderProfile = false;
const settingsUpdates = new SettingsUpdateQueue();
let settingsPath: string;
let settingsCreated = false;
let shortcuts: Shortcuts = DEFAULT_SHORTCUTS;
let shortcutsPath: string;
let logoPath: string;
let logoData: string | null = null;
let choosingLogo = false;
let shortcutError = '';
let displayReady = false;
let shuttingDown = false;
let importPickerOpen = false;
let bumperCatalog: BumperCatalog | null = null;
let bumperOutput: BumperDisplayOutput | null = null;
let bumper: BumperController | null = null;
let builtInBumpers: BumperTrack[] = [];
let bumperError = '';
let playbackTransition = false;
let autoStageSuspended = false;
const restoreRestartSwitch = 'after-show-restore';
let startupBumperPending = !app.commandLine.hasSwitch(restoreRestartSwitch);
let startingLaunchBumper = false;
const youtubeAudioGate = new YouTubeAudioGate(isYouTubePlayerActive);
type ImportedSong = { path: string; fingerprint: string; importDirectory?: string; releaseDate?: string; kit?: TpvKitMetadata;
  lyrics?: { metadataPath: string; sourcePath: string; format: LocalLyricPairFormat; durationSeconds?: number } };
let importJob: ImportJob<ImportedSong> | null = null;
let cdgImport: CdgImport | null = null;
let cdgPickerOpen = false;
let cdgImportParsing: Pick<Settings, 'metadataFormat' | 'metadataTemplates'> | null = null;
let importParsing: Pick<Settings, 'metadataFormat' | 'metadataTemplates'> | null = null;
let batchImportSettings: Settings | null = null;
let batchPairId = '';
let relinking = false;
let removingLibraryMedia = false;
const showBackup = new ShowBackup(async () => {
  if (!host || host.isDestroyed() || shuttingDown) return null;
  const result = await dialog.showSaveDialog(host, { title: 'Save Session As', defaultPath: 'karaoke-session.json.pbj',
    filters: [{ name: 'KaraBooth Session', extensions: ['pbj'] }], properties: ['showOverwriteConfirmation'] });
  return result.canceled || !result.filePath ? null : sessionSavePath(result.filePath);
}, destination => store.backup(destination));
let restoreRequest: Promise<RestoreResult> | null = null;
let restorePending: PreparedShowRestore | null = null;
function restoreBusy(): boolean {
  const phase = importJob?.snapshot()?.phase;
  return endShowActive() || !!state.playback || playbackTransition || importPickerOpen || cdgPickerOpen || !!cdgImport?.active() ||
    phase === 'scanning' || phase === 'hashing' || phase === 'cancelling' || relinking || removingLibraryMedia || !!cacheTrashWork || showBackup.needsShutdownWait();
}

let configurationBusy = false;
const pendingConfiguration = () => join(app.getPath('userData'), 'configuration-import.pending.json');
async function transferConfiguration(direction: 'import' | 'export'): Promise<void> {
  const window = host;
  if (!window || window.isDestroyed() || configurationBusy || shuttingDown) return;
  configurationBusy = true;
  try {
    const filters = [{ name: 'KaraBooth configuration', extensions: ['json'] }];
    if (direction === 'export') {
      const selected = await dialog.showSaveDialog(window, { title: 'Export Current Configuration', defaultPath: 'KaraBooth Configuration.json', filters });
      if (!selected.canceled && selected.filePath && !shuttingDown) {
        saveConfiguration(selected.filePath, makeConfiguration(settings, shortcuts, state.versions, id => store.media(id)));
        await dialog.showMessageBox(window, { message: 'Configuration exported', buttons: ['OK'] });
      }
      return;
    }
    const selected = await dialog.showOpenDialog(window, { title: 'Import Configuration', properties: ['openFile'], filters });
    if (selected.canceled || !selected.filePaths[0] || shuttingDown) return;
    const configuration = readConfiguration(selected.filePaths[0]);
    if (restoreBusy() || restorePending || state.playback || internetQueue?.needsShutdownWait())
      throw new Error('Finish playback, internet rooms and imports before importing a configuration.');
    const answer = await dialog.showMessageBox(window, { type: 'warning', title: 'Import Configuration', message: 'Apply this configuration and restart KaraBooth?',
      detail: `This replaces preferences and keyboard shortcuts and merges ${configuration.localRecordings.length} local library entries. It includes file locations and edits to song details. Allow up to a moment for KaraBooth to restart.`,
      buttons: ['Cancel', 'Import and Restart'], defaultId: 0, cancelId: 0, noLink: true });
    if (answer.response !== 1 || shuttingDown) return;
    if (restoreBusy() || restorePending || internetQueue?.needsShutdownWait()) throw new Error('Finish the current activity before importing.');
    internetQueue?.invalidateRecovery();
    saveConfiguration(pendingConfiguration(), configuration);
    updateHandoffAllowed = false;
    const flag = `--${restoreRestartSwitch}`;
    app.relaunch({ args: [...process.argv.slice(1).filter(arg => arg !== flag), flag] });
    app.quit();
  } catch (error) {
    diagnostics?.record('configuration-failed');
    const exists = (error as NodeJS.ErrnoException)?.code === 'EEXIST';
    dialog.showErrorBox('Configuration transfer stopped', exists ? 'That destination already exists. Choose a new filename.' :
      error instanceof Error ? error.message : 'Choose a readable configuration file or a writable destination.');
  } finally { configurationBusy = false; }
}

function chooseShowRestore(file?: string): Promise<RestoreResult> {
  const window = host;
  if (!window || window.isDestroyed() || shuttingDown) return Promise.resolve({ status: 'unavailable' });
  if (restoreRequest || restorePending || restoreBusy()) return Promise.resolve({ status: 'busy' });
  const operation = async (): Promise<RestoreResult> => {
    let candidate: PreparedShowRestore | undefined;
    try {
      const snapshot = file ?? (await dialog.showOpenDialog(window, { title: 'Load Session', properties: ['openFile'],
        filters: [{ name: 'KaraBooth Sessions', extensions: ['pbj', 'sqlite'] }] })).filePaths[0];
      if (!snapshot || shuttingDown || window.isDestroyed()) return { status: 'cancelled' };
      candidate = await prepareShowRestore(snapshot, app.getPath('userData'));
      if (shuttingDown || window.isDestroyed()) return { status: 'cancelled' };
      if (restoreBusy()) return { status: 'busy' };
      const { singers, songs, requests } = candidate.summary;
      const count = (value: number, label: string) => `${value.toLocaleString()} ${label}${value === 1 ? '' : 's'}`;
      const review = await dialog.showMessageBox(window, { type: 'warning', title: 'Restore Show Backup',
        message: 'Replace the current show with this backup?',
        detail: `This backup contains ${count(singers, 'singer')}, ${count(songs, 'song')} and ${count(requests, 'request')}. Booth will save your current show in the app data folder under show-restore-backups, end remote sessions and restart silently. Media files and preferences stay in place.`,
        buttons: ['Cancel', 'Restore and Restart'], defaultId: 0, cancelId: 0, noLink: true });
      if (review.response !== 1 || shuttingDown || window.isDestroyed()) return { status: 'cancelled' };
      if (restoreBusy()) return { status: 'busy' };
      internetQueue?.invalidateRecovery();
      restorePending = candidate;
      writeShowReport(reports => reports.finish(Date.now()));
      localShowPresence?.stopShow();
      setImmediate(() => app.quit());
      return { status: 'restarting' };
    } catch (error) {
      return { status: error instanceof InvalidShowBackupError ? 'invalid-backup' : 'failed' };
    } finally {
      if (candidate && candidate !== restorePending) await candidate.discard().catch(() => {});
    }
  };
  restoreRequest = operation().finally(() => { restoreRequest = null; });
  return restoreRequest;
}
const historyExport = new HistoryExport(() => store.collections.snapshot().history, async () => {
  if (!host || host.isDestroyed() || shuttingDown) return null;
  const result = await dialog.showSaveDialog(host, { title: 'Export shown history to a new CSV file', defaultPath: 'karaoke-history.csv',
    filters: [{ name: 'CSV file', extensions: ['csv'] }], properties: ['showOverwriteConfirmation'] });
  return shuttingDown || !host || host.isDestroyed() || result.canceled ? null : result.filePath ?? null;
});
const playlistTransfer = new PlaylistTransfer({
  async pickExport() {
    if (!host || host.isDestroyed() || shuttingDown || restorePending) return null;
    const result = await dialog.showSaveDialog(host, { title: 'Export playlist to a new file', defaultPath: 'karaoke-playlist.tpv.json',
      filters: [{ name: 'Booth playlist JSON', extensions: ['json'] }], properties: ['showOverwriteConfirmation'] });
    return shuttingDown || restorePending || result.canceled ? null : result.filePath ?? null;
  },
  async pickImport() {
    if (!host || host.isDestroyed() || shuttingDown || restorePending) return null;
    const result = await dialog.showOpenDialog(host, { title: 'Preview a Booth playlist', properties: ['openFile'],
      filters: [{ name: 'Booth playlist JSON', extensions: ['json'] }] });
    return shuttingDown || restorePending || result.canceled ? null : result.filePaths[0] ?? null;
  },
  snapshot(playlistId) {
    const playlist = store.collections.playlistForTransfer(playlistId);
    if (!playlist) return null;
    const visible = new Map(visibleVersions(state, settings).map(song => [song.id, song]));
    const songs = playlist.versionIds.flatMap(id => {
      const song = visible.get(id);
      return song ? [{ title: song.title, artist: song.artist, recording: recordingKeyFor(song.source, store.media(id)?.fingerprint) }] : [];
    });
    return { file: { format: 'tpv-playlist', version: 1, name: playlist.name, songs }, omitted: playlist.versionIds.length - songs.length };
  },
  candidates() {
    const fingerprints = store.mediaFingerprints();
    const allowed = new Set(visibleVersions(state, settings).map(version => version.id));
    return state.versions.flatMap(version => {
      const recording = recordingKeyFor(version.source, fingerprints.get(version.id));
      return recording ? [{ versionId: version.id, recording, allowed: allowed.has(version.id) }] : [];
    });
  },
  apply(destination, versionIds) {
    return store.importPlaylist(destination, versionIds, state.singers.filter(singer => !singer.archived), visibleVersions(state, settings));
  },
});
const mediaChecks = new Set<AbortController>();
let metadataRead: { id: string; controller: AbortController } | null = null;
const mediaReview = new MediaReview();
const libraryMediaReview = new MediaReview();
let verifiedPlayback: { generation: string; id: string; path: string; fingerprint: string; identity: MediaIdentity } | null = null;
let durationPlaybackGeneration: string | undefined;
let refreshedPlaybackFile: { generation: string; query: string } | null = null;
function playbackFileQuery(generation: string): string {
  return refreshedPlaybackFile?.generation === generation ? refreshedPlaybackFile.query : '';
}
let reportedMediaError = '';
let queuedVideoStart: {
  generation: string; requestId: string; current: () => boolean; automatic?: 'advance' | 'queued';
} | null = null;
let youtubeDownloads: YouTubeDownloads | null = null;
let youtubeDownloadConfig = '';
let preparingDownload = false;
const pendingSeeks = new Map<string, { generation: string; resolve: (position: number) => void; reject: () => void }>();
function seekDisplay(generation: string, position: number): Promise<number> {
  if (!display || display.isDestroyed() || !displayReady || state.playback?.generationId !== generation) return Promise.reject(new Error('Player unavailable.'));
  const id = randomUUID();
  return new Promise((resolve, reject) => {
    const timer = scheduleShowTimer(() => { pendingSeeks.delete(id); reject(new Error('Seek timed out.')); }, 5000);
    pendingSeeks.set(id, { generation, resolve: actual => { timer.cancel(); pendingSeeks.delete(id); resolve(actual); },
      reject: () => { timer.cancel(); pendingSeeks.delete(id); reject(new Error('Seek failed.')); } });
    display!.webContents.send('display:seek', { id, generation, position });
  });
}
const playbackTimeline = new PlaybackTimeline(seekDisplay,
  (generation, position) => { if (state.playback?.generationId !== generation) throw new Error('Track changed.'); store.checkpoint(generation, position); }, publishTimeline);
function timelineState() {
  playbackTimeline.sync(state.playback?.generationId ?? null, state.playback ? store.position(state.playback.generationId) : 0);
  return playbackTimeline.snapshot();
}
function seekPlaybackBy(generation: string | undefined, offset: PlaybackSeekOffset) {
  if (shuttingDown || endShowActive() || playbackTransition || !displayReady || !generation || state.playback?.generationId !== generation)
    return Promise.resolve({ ok: false as const, error: 'The player is not ready to seek.' });
  const timeline = timelineState();
  if (!timeline.seekable || timeline.seeking) return Promise.resolve({ ok: false as const, error: 'Wait until the track is ready to seek.' });
  queuedVideoStart = null;
  const position = Math.max(0, Math.min(timeline.duration, timeline.position + offset));
  return playbackTimeline.seek({ generation, position });
}
function rememberVerifiedVideoDuration(generation: string, duration: number): void {
  if (!videoDurations || durationPlaybackGeneration === generation || verifiedPlayback?.generation !== generation ||
      libraryDuration(duration) === undefined) return;
  durationPlaybackGeneration = generation;
  const media = verifiedPlayback;
  const source = state.versions.find(version => version.id === media.id)?.source;
  if (source?.provider === 'youtube' && sameStoredMedia(media, store.media(media.id)) &&
      cachedVideoIdentityMatches(media.path, media.identity)) videoDurations.remember(source.videoId, duration);
}

function publishTimeline(): void {
  const value = timelineState();
  if (value.seeking || state.playback?.status !== 'playing') {
    localShowPresence?.resetObservation();
    writeShowReport(reports => reports.resetObservation());
  }
  if (host && !host.isDestroyed()) host.webContents.send('host:timeline', value);
}

let temporaryRemoteMedia: string | undefined;
let lastDownloadCleanup: DownloadCleanupReviews | undefined;
function downloadCleanupReviews(): DownloadCleanupReviews {
  return lastDownloadCleanup ??= new DownloadCleanupReviews(join(app.getPath('userData'), 'video-download-cleanup.json'));
}
let reviewingKaraokeNerdsCache = false;
let cacheTrashPath: string | null = null;
let cacheTrashWork: Promise<void> | null = null;
function transientMediaRoot(): string {
  return temporaryRemoteMedia ??= mkdtempSync(join(app.getPath('temp'), 'karabooth-playback-'));
}
function videoCacheDirectory(): string {
  return settings.karaokeNerdsCacheDirectory || join(app.getPath('videos'), 'The Proper Volume Karaoke');
}
function videoDownloadDirectory(): string {
  return settings.retainRemoteMedia ? videoCacheDirectory() : join(transientMediaRoot(), 'videos');
}
async function revealDownloadFolder(scope: unknown): Promise<void> {
  if (scope !== 'downloads' && scope !== 'karaokenerds') throw new Error('Unknown downloads folder.');
  const queue = queuedDownloads.snapshot();
  const backgroundDownload = queue.activeBackground && youtubeDownloads?.snapshot()?.versionId === queue.activeVersionId;
  const root = scope === 'downloads' ? youtubeDownloads?.folder() ?? videoDownloadDirectory() :
    (backgroundDownload ? youtubeDownloads?.folder() : undefined) ?? videoCacheDirectory();
  await mkdir(root, { recursive: true });
  if (scope === 'downloads') return openCacheFolder(root);
  const nerds = join(root, 'karaokenerds');
  return openCacheFolder((await lstat(nerds).catch(() => null))?.isDirectory() ? nerds : root);
}
async function openCacheFolder(directory: string): Promise<void> {
  if (!(await lstat(directory).catch(() => null))?.isDirectory())
    throw new Error('Download a video first, or choose an existing cache folder in Preferences.');
  if (await shell.openPath(directory)) throw new Error('The download folder could not be opened.');
}
async function reviewDisabledKaraokeNerdsCache(directory: string): Promise<void> {
  if (reviewingKaraokeNerdsCache || !host || shuttingDown) return;
  const window = host;
  reviewingKaraokeNerdsCache = true;
  try {
    const canOpen = !!(await lstat(directory).catch(() => null))?.isDirectory();
    if (shuttingDown || window.isDestroyed()) return;
    const buttons = canOpen ? ['Trash Cached Items', 'View Cache Directory', 'Acknowledge'] : ['Acknowledge'];
    const close = buttons.length - 1;
    let answer: number;
    do {
      answer = (await dialog.showMessageBox(window, { type: 'question', title: 'Karaoke Nerds precache turned off',
        message: 'Keep the Karaoke Nerds videos already downloaded?',
        detail: canOpen
          ? 'Trash Cached Items moves verified Karaoke Nerds videos to the system Trash. Imported files, songs in your queue or playlists, and other sources are kept. A download already in progress may finish.'
          : 'The saved cache folder is currently unavailable.',
        buttons, cancelId: close, defaultId: close, noLink: true })).response;
      if (answer === 1 && canOpen) {
        await openCacheFolder(directory).catch(() => {
          dialog.showErrorBox('Could not open the cache directory', 'Check whether the drive is connected, then open the cache folder from Preferences.');
        });
      }
    } while (answer === 1 && canOpen && !shuttingDown && !window.isDestroyed());
    if (!canOpen || answer !== 0 || shuttingDown || window.isDestroyed()) return;
    if (settings.karaokeNerdsAutoCache && settings.retainRemoteMedia) return;
    const versions = new Map(state.versions.map(version => [version.id, version]));
    const candidates = store.libraryMediaLocations().flatMap(row => {
      const version = versions.get(row.id);
      if (row.sourcePath || version?.source?.provider !== 'youtube' ||
          version.discoveryOrigin !== 'karaokenerds' && !version.source.brandSlug) return [];
      const media = store.media(row.id);
      return media ? [{ path: row.path, videoId: version.source.videoId, fingerprint: media.fingerprint, versionId: row.id }] : [];
    });
    const byPath = new Map(candidates.map(candidate => [mediaPathKey(candidate.path), candidate]));
    const available = (path: string) => {
      if (shuttingDown || restorePending || restoreRequest || playbackTransition || hostTransport.busy() ||
          settings.karaokeNerdsAutoCache && settings.retainRemoteMedia) return false;
      const candidate = byPath.get(mediaPathKey(path));
      const currentMedia = candidate && store.media(candidate.versionId);
      if (!candidate || currentMedia?.path !== path || currentMedia.fingerprint !== candidate.fingerprint) return false;
      const references = store.mediaReferences(path);
      if (references.length !== 1 || references[0] !== candidate.versionId || store.mediaSourcePath(candidate.versionId)) return false;
      if (state.requests.some(request => request.versionId === candidate.versionId &&
          ['pending', 'accepted', 'staged', 'playing'].includes(request.status))) return false;
      const queue = queuedDownloads.snapshot();
      return queue.activeVersionId !== candidate.versionId && !queue.pendingVersionIds.includes(candidate.versionId) &&
        !store.collections.containsRecording(candidate.versionId);
    };
    const result = await trashKaraokeNerdsCache(directory, candidates, available, async (path, marker) => {
      if (shuttingDown) throw new Error('KaraBooth is closing.');
      if (marker) return shell.trashItem(path);
      const candidate = byPath.get(mediaPathKey(path));
      if (!candidate || !available(path)) throw new Error('The video is in use.');
      cacheTrashPath = mediaPathKey(path);
      const work = cacheTrashWork = (async () => {
        await shell.trashItem(path);
        if (store.detachCachedMedia({ id: candidate.versionId, path, fingerprint: candidate.fingerprint }))
          queuedDownloads.forgetRetiredCache(candidate.versionId);
      })();
      try { await work; }
      finally { cacheTrashPath = null; cacheTrashWork = null; }
    });
    if (!shuttingDown) {
      syncQueuedDownloads();
      if (!window.isDestroyed()) await dialog.showMessageBox(window, { type: result.failed ? 'warning' : 'info', title: 'Karaoke Nerds cache',
        message: result.moved ? `${result.moved} cached ${result.moved === 1 ? 'video moved' : 'videos moved'} to Trash.` : 'No cached videos moved to Trash.',
        detail: [result.kept ? `${result.kept} kept because they are in use or could not be verified.` : '',
          result.failed ? `${result.failed} could not be fully moved. Check the drive or open the cache directory in Preferences.` : ''].filter(Boolean).join(' ') });
    }
  } finally { reviewingKaraokeNerdsCache = false; }
}
function retainedProviderCacheDirectory(provider: 'karafun' | 'partytyme'): string {
  return settings.karaokeNerdsCacheDirectory ? join(videoCacheDirectory(), 'Provider Cache', provider) : join(app.getPath('userData'), provider + '-cache');
}
function protectedMediaDirectory(provider: 'karafun' | 'partytyme'): string {
  if (!settings.retainRemoteMedia) return join(transientMediaRoot(), provider);
  const directory = retainedProviderCacheDirectory(provider);
  if (!settings.karaokeNerdsCacheDirectory) return directory;
  const parent = dirname(directory);
  mkdirSync(parent, { recursive: true, mode: 0o700 });
  const info = lstatSync(parent);
  if (!info.isDirectory() || info.isSymbolicLink() ||
      process.getuid && (info.uid !== process.getuid() || (info.mode & 0o077) !== 0))
    throw new Error('Choose a private cache folder for subscription media.');
  return directory;
}
function mediaIsBeingTrashed(path: string): boolean {
  return cacheTrashPath === mediaPathKey(path);
}
function queueMediaReady(versionId: string): boolean {
  const media = store.media(versionId);
  const version = state.versions.find(item => item.id === versionId);
  if (media) return !mediaIsBeingTrashed(media.path) && (!version?.source || existsSync(media.path));
  return !!version && !version.removedFromLibrary &&
    (version.source?.provider === 'dropbox' || isManagedLibrarySource(version.source)) && connectedRecordingAvailable(version);
}
function queueStageReady(versionId: string): boolean {
  const version = state.versions.find(item => item.id === versionId);
  const kit = kitRecording(version);
  if (kit) return queuedTpvKits.status(kit) !== undefined;
  const recording = cloudRecording(version);
  if (!version || !recording) return queueMediaReady(versionId);
  // Stage known failures so recovery can defer them and notify their singers.
  // A transfer still in progress can yield a turn to an already ready recording.
  return !connectedRecordingAvailable(version) || queuedCloudMedia.status(recording) !== undefined;
}
function availableQueueVideo(id: string) {
  const media = store.media(id);
  if (!media || media.dropbox || !isAbsolute(media.path) || extname(media.path).toLowerCase() !== '.mp4' ||
      !/^[a-f0-9]{64}$/i.test(media.fingerprint) || mediaIsBeingTrashed(media.path)) return;
  try {
    const file = lstatSync(media.path, { throwIfNoEntry: false });
    if (file?.isFile() && file.size > 0) return { ...media, ...libraryMediaMetadata.catalogTagFor(media, file) };
  } catch { /* Let an inaccessible file use the normal remote preparation path. */ }
}
const recordingFilenames = () => store.mediaFilenames();

function preferExactLocalRecording(remote: Version, snapshot: ShowState): string | undefined {
  if (remote.source?.provider !== 'youtube') return;
  const number = confirmedCommunityRecordings.numberFor(communityRecordingScope(), remote, Date.now());
  const local = exactLocalRecording(snapshot, remote, settings, number, () => !!availableQueueVideo(remote.id), availableQueueVideo);
  return local && !isVersionSuperseded(snapshot.versions, local, { recordingFilenames }) ? local : undefined;
}
function downloadStatus() {
  const sources = new Set(state.versions.filter(version => version.source?.provider === 'youtube').map(version => version.id));
  const queue = queuedDownloads.snapshot(), job = youtubeDownloads?.snapshot();
  const visible = job && !queuedDownloads.isBackground(job.versionId) ? job : queuedDownloads.lastForegroundOutcome();
  const showJob = visible ? { ...visible, title: state.versions.find(version => version.id === visible.versionId)?.title } : null;
  return { job: showJob, cleanupReview: downloadCleanupReviews().snapshot(),
    bulk: desktopBulkCache.snapshot(), bulkAvailable: desktopBulkCache.available(), preparing: preparingDownload && !queue.activeBackground, queue:{...queue,
    waitingVideos:queue.pendingVersionIds.map(versionId=>({versionId,title:state.versions.find(version=>version.id===versionId)?.title ?? 'Video'})),
    failures:queue.failures.map(failure=>({...failure,title:state.versions.find(version=>version.id===failure.versionId)?.title ?? 'Video'}))},
    cachedVersionIds: Object.keys(store.mediaFilenames()).filter(id => sources.has(id) && existsSync(store.media(id)!.path)),
    readyVersionIds: [...new Set(state.requests.filter(request => ['accepted', 'staged', 'pending'].includes(request.status))
      .map(request => request.versionId))].filter(queueMediaReady) };
}
const queuedDownloads = new QueuedVideoDownloads(async (versionId, signal) => {
  const job = await startYouTubeDownload(versionId, signal);
  const downloader = youtubeDownloads;
  if (!job || !downloader) return null;
  const stop = () => downloader.cancel(job.id);
  signal.addEventListener('abort', stop, { once: true });
  try {
    if (signal.aborted) stop();
    return await downloader.wait();
  } finally { signal.removeEventListener('abort', stop); }
}, undefined, failedPreparation);
const desktopBulkCache = new DesktopBulkCache({
  record: (level, message, context) => eventLog?.record(level, 'Karaoke Nerds Cache', message, context),
  async openSearch() {
    if (!sharedCatalog || !settings.sharedCatalogEnabled) throw new Error('Enable the shared Karaoke Nerds catalog and retry.');
    const file = catalogConfigFile();
    try { return await sharedCatalog.openCacheSearch(settings.sharedCatalogConfigFile || existsSync(file) ? file : null); }
    catch { throw new Error('The shared Karaoke Nerds catalog configuration could not be opened.'); }
  },
  async readDate(videoId, signal) {
    const { executable, nodeExecutable } = await resolveMediaDownloader(settings.ytDlpExecutable, settings.ytDlpChannel);
    signal.throwIfAborted();
    const metadata = await inspectYtDlpVideo(executable, `https://www.youtube.com/watch?v=${videoId}`,
      { signal, timeoutMs: 12000, nodeExecutable });
    if (!signal.aborted) videoDurations?.remember(metadata.youtubeId, metadata.durationSeconds);
    return metadata.uploadDate;
  },
  async acquire(track, signal) {
    signal.throwIfAborted();
    if (shuttingDown || restorePending || restoreRequest || compileSongBlacklist(settings).isBlocked(track)) return 'skipped';
    const matches = state.versions.filter(version => version.source?.provider === 'youtube' && version.source.videoId === track.youtubeId);
    if (matches.length > 1) return 'skipped';
    const existing = matches[0];
    if (existing && !isVersionAllowed(state, existing.id, settings)) return 'skipped';
    if (existing && queueMediaReady(existing.id)) return 'reused';
    // New unrated recordings cannot enter a restricted or allowlisted show.
    if (!existing && (state.policy.ageRestricted || state.policy.includeVersionIds !== null)) return 'skipped';
    const candidate = { youtubeId: track.youtubeId, artist: track.artist, title: track.title,
      ...(/^[a-z0-9][a-z0-9_-]{0,199}$/i.test(track.brandSlug) ? { brandSlug: track.brandSlug } : {}),
      ...(track.brandCode && /^[a-z0-9][a-z0-9_-]{0,19}$/i.test(track.brandCode) ? { brandCode: track.brandCode } : {}) };
    if (!isCatalogRequestTrack(candidate)) return 'skipped';
    const version = existing ?? catalogRecording(candidate, randomUUID(), 'karaokenerds');
    if (!existing && track.publicationDate) version.metadataFields = [{ name: 'Video publication date', value: track.publicationDate }];
    else if (!existing && track.uploadDate) version.metadataFields = [{ name: 'Video upload date', value: track.uploadDate }];
    if (!existing && !perform({ type: 'addVersion', version }).ok) return 'failed';
    const result = await queuedDownloads.enqueueBackground(version.id, signal);
    if (signal.aborted) return 'skipped';
    if (result?.phase === 'completed') return 'saved';
    if (queueMediaReady(version.id)) return 'reused';
    return result?.phase === 'cancelled' ? 'skipped' : 'failed';
  },
});
function syncBulkVideoCache(): void {
  const enabled = !shuttingDown && settings.karaokeNerdsAutoCache && settings.retainRemoteMedia &&
    settings.sharedCatalogEnabled && settings.sourceVisibility.karaokenerds &&
    (settings.karaokeNerdsBrands.length > 0 || settings.karaokeNerdsArtists.length > 0);
  const selection = enabled ? { brands: settings.karaokeNerdsBrands, artists: settings.karaokeNerdsArtists } : null;
  desktopBulkCache.configure(JSON.stringify(selection ? [selection, settings.sharedCatalogConfigFile,
    settings.karaokeNerdsCacheDirectory, settings.ytDlpExecutable, settings.ytDlpChannel, settings.songBlacklist, settings.artistBlacklist] : null), selection);
}
function syncQueuedDownloads(): void {
  if (shuttingDown || !store || !settings) return;
  karaFunHost?.sync();
  partyTymeHost?.sync();
  const active=youtubeDownloads?.snapshot();
  if(active && !isVersionAllowed(state, active.versionId, settings))youtubeDownloads?.cancel(active.id);
  queuedDownloads.reconcile(orderedFuture(state,settings.rotationMode,Date.now()).filter(request => ['accepted','staged'].includes(request.status) && isVersionAllowed(state, request.versionId, settings))
    .map(request => request.versionId).filter(id => {
      if (state.versions.find(version => version.id === id)?.source?.provider !== 'youtube') return false;
      const media = store.media(id);
      return !media || !mediaIsBeingTrashed(media.path) && !existsSync(media.path);
    }));
}
function syncQueuedCloudMedia(): void {
  if (shuttingDown || !settings || restorePending || restoreRequest) return;
  const future = orderedFuture(state, settings.rotationMode, Date.now());
  const pending = state.requests.filter(request => request.status === 'pending');
  const versions = new Map(state.versions.map(version => [version.id, version]));
  const candidates = new Map<string, CloudRecording>();
  for (const request of [...future, ...pending]) {
    if (candidates.has(request.versionId)) continue;
    const version = versions.get(request.versionId);
    const recording = cloudRecording(version);
    if (!version || !recording || recording.source.provider === 'ftp' && clearingTransferCache ||
        !isVersionAllowed(state, version.id, settings) || !connectedRecordingAvailable(version)) continue;
    candidates.set(version.id, recording);
    if (candidates.size === 3) break;
  }
  const stagedId = future.find(request => request.id === state.stagedRequestId)?.versionId;
  queuedCloudMedia.reconcile([...candidates.values()], stagedId);
  const kits = new Map<string, KitRecording>();
  for (const request of [...future, ...pending]) {
    if (kits.has(request.versionId) || !isVersionAllowed(state, request.versionId, settings)) continue;
    const kit = kitRecording(versions.get(request.versionId));
    if (kit) kits.set(request.versionId, kit);
    if (kits.size === 2) break;
  }
  queuedTpvKits.reconcile([...kits.values()], stagedId);
  retainPreparedKits();
}
function playableBumpers(): BumperTrack[] {
  return [...(settings.includeBuiltInBumpers ? builtInBumpers : []), ...(bumperCatalog?.forPlayback() ?? [])];
}
function automaticBumperEligible(): boolean {
  const launch = startingLaunchBumper && settings?.bumperOnLaunch && state.playback?.status !== 'playing';
  const interlude = settings?.autoBumper && !state.playback && (!settings.autoAdvance || settings.pauseIntervalSeconds > 0 || !state.stagedRequestId);
  return !!(launch || interlude) && !shuttingDown && !endShowActive() && !playbackTransition && displayReady && !!bumper &&
    bumper.isOutputAvailable() && !youtubeAudioGate.playbackBlocked() &&
    playableBumpers().some(track => track.id === settings.autoBumperTrackId);
}
const automaticBumper = new AutomaticBumper(automaticBumperEligible, stillEligible => youtubeAudioGate.startBumper(async()=>{
  if(!stillEligible() || !bumper)return false;
  bumperError='';
  // Continue an interrupted bumper from its saved point while that track is still playable.
  const resume = bumper.getResumePoint();
  const trackId = resume && playableBumpers().some(track => track.id === resume.trackId) ? resume.trackId : settings.autoBumperTrackId;
  const started=await bumper.start(trackId);
  if(started&&!stillEligible())await bumper.stop();
  return started&&stillEligible();
}),message=>{bumperError=message;publishBumper();});
const showAdvance = new ShowAdvance(reason => {
  const request = state?.requests.find(item => item.id === state.stagedRequestId);
  const version = state?.versions.find(item => item.id === request?.versionId);
  const recording = cloudRecording(version);
  const media = request && store?.media(request.versionId);
  // A network or cloud-backed local file can block the main thread for minutes.
  // Check these asynchronously at request and load time, never in the display loop.
  const mediaPresent = !!media && (!version?.source || existsSync(media.path));
  let ready = mediaPresent;
  let error: string | undefined, recovery: MediaRecovery | undefined, recordingFailed: true | undefined;
  const unavailable = version && queuedSourceProblem(version);
  if (request && !isVersionAllowed(state, request.versionId, settings)) error = 'The next song is blocked by the show policy. Review the queue and press Play.';
  else if (unavailable) {
    ready = false;
    if (!unavailable.preparing) ({ error, mediaRecovery: recovery, recordingFailed } = unavailable);
  } else if (version?.source?.provider === 'karafun') {
    const failed = karaFunHost?.status().find(item => item.versionId === version.id && item.phase === 'failed');
    if (failed) { error = failed.message || 'The next KaraFun song could not be prepared. Retry it in Sources.'; recordingFailed = true; }
    else if (media && !mediaPresent) { error = 'The prepared KaraFun recording is missing. Retry its preparation in Sources, then press Play.'; recordingFailed = true; }
    if (recordingFailed) recovery = recoveryForMedia(version.id);
  } else if (version?.localFormat === 'tpvkit') {
    const kit = kitRecording(version);
    const preparation = kit && queuedTpvKits.status(kit);
    ready = preparation?.phase === 'ready';
    if (preparation?.phase === 'failed' || !kit) {
      error = preparation?.phase === 'failed' ? kitPreparationError(preparation.error) : 'The saved TPV Kit is unavailable. Relink it to try again.';
      recovery = recoveryForMedia(version.id);
      recordingFailed = true;
    }
  } else if (version?.source?.provider === 'partytyme') {
    const failed = partyTymeHost?.status().find(item=>item.versionId===version.id&&item.phase==='failed');
    if (failed) { error = failed.message || 'Party Tyme preparation failed. Retry in Sources.'; recordingFailed = true; }
    else if (media && !mediaPresent) { error = 'The prepared Party Tyme video is missing. Retry in Sources.'; recordingFailed = true; }
    if (recordingFailed) recovery = recoveryForMedia(version.id);
  } else if (version?.source?.provider === 'youtube') {
    const failed = queuedDownloads.snapshot().failures.find(item => item.versionId === version.id);
    if (failed) error = failed.message || 'The next video could not download.';
    else if (media && !mediaPresent) error = 'The saved video is missing. Download it again, then press Play.';
    if (error) { recordingFailed = true; recovery = recoveryForMedia(version.id); }
  } else if (version && recording) {
    const preparation = queuedCloudMedia.status(recording);
    ready = preparation?.phase === 'ready';
    if (preparation?.phase === 'failed') {
      error = cloudPreparationError(preparation.error);
      recovery = recoveryForMedia(version.id);
      recordingFailed = true;
    }
  } else if (request && !mediaPresent) {
    error = 'The saved song file is unavailable. Relink it to try again.';
    recovery = recoveryForMedia(request.versionId);
    recordingFailed = true;
  }
  return { enabled: !!(reason === 'queued' ? settings?.autoStartQueued : settings?.autoAdvance) &&
      !settings?.hostSetupPending && !shuttingDown && !outputRecovery && !restorePending && !restoreRequest &&
      request?.playbackDeferredAt === undefined,
    playing: !!state?.playback, requestId: request?.id ?? null, notBeforeMs: state?.nextStartAtMs ?? 0,
    ready: !!request && ready && requestSingersAvailable(state, request, Date.now()) && !error,
    ...(error ? { error, mediaRecovery: recovery, recordingFailed } : {}) };
}, async (requestId, current) => {
  const intent = startIntentFence.capture(state, settings, Date.now());
  await ensureSingerDisplayReady(false);
  if (!current() || intent?.requestId !== requestId || !startIntentFence.current(state, settings, Date.now(), intent)) return { ok: false, error: 'The next song changed. Review the queue and press Play.' };
  return executeHostCommand({ type: 'start', generationId: randomUUID() }, false, null, current);
}, reportQueuedStartProblem, undefined, deferStagedPlayback);
function safePlaybackError(message: string): string {
  const firstLine = message.split(/[\r\n]/, 1)[0].replace(/https?:\/\/\S+/gi, '[URL]')
    .replace(/(?:[A-Za-z]:[\\/]|\\\\|\/(?:home|Users|var|tmp|mnt|Volumes|media)\/)[^"'<>\r\n]*/g, '[path]');
  return /\b(?:authorization|bearer|password|cookie|access.token|refresh.token|api.key)\s*[:= ]/i.test(firstLine)
    ? 'The source could not prepare this song.' : firstLine.slice(0, 400);
}
function reportQueuedStartProblem(message: string, preparing?: true, recovery?: MediaRecovery, requestId?: string, deferred?: true): void {
  let notice = message;
  if (!preparing) {
    const request = state.requests.find(item => item.id === (requestId ?? state.stagedRequestId));
    const versionId = recovery?.versionId ?? request?.versionId;
    const version = state.versions.find(item => item.id === versionId);
    const source = version ? version.discoveryOrigin === 'karaokenerds' ? 'Karaoke Nerds' : version.source ? streamingSourceLabel(version.source)
      : version.localFormat === 'tpvkit' ? 'TPV Kit' : store.media(version.id)?.dropbox ? 'Dropbox' : 'Filesystem' : undefined;
    // Keep host-facing error detail, excluding raw stack frames and credentials
    // from unexpected system or provider failures.
    const detail = safePlaybackError(message);
    const title = version?.title ? `“${version.title}”` : undefined;
    const explanation = [detail, deferred && 'Moved to the end of the queue.'].filter(Boolean).join(' ');
    notice = [!recovery && title, source, explanation].filter(Boolean).join(' · ');
    eventLog?.record('error', 'Playback', [title, explanation].filter(Boolean).join(' · '), undefined, source);
    if (!deferred) { bumperError = notice; publishBumper(); }
  }
  if (!shuttingDown && host && !host.isDestroyed()) host.webContents.send('host:show-notice', notice, preparing ? 'info' : 'error', recovery);
}
function saveIncident(category: IncidentCategory, name: string, detail: string, requestId = state?.playback?.requestId, version?: Version) {
  if (!incidents) return;
  try {
    const song = version ?? state?.versions.find(v => v.id === state?.requests.find(r => r.id === requestId)?.versionId);
    const id = recordIncident(incidents, name, detail, category, { state, requestId, song,
      media: song ? playbackMedia(song.id) : undefined, slug: internetQueue?.status().slug, share: settings?.shareIncidents === true });
    if (incidentLogsVisible && host && !host.isDestroyed()) host.webContents.send('host:incidents-changed');
    return id;
  } catch { eventLog?.record('error', 'Diagnostics', 'An incident could not be saved. Check available disk space.'); }
}

function notifyRemovedSingers(previous: ShowState, next: ShowState) {
  const removed = new Set(next.requests.filter(r => r.status === 'removed').map(r => r.id));
  for (const r of previous.requests) {
    if (r.status !== 'removed' && removed.has(r.id)) remoteAuthority?.notifyFailedRequest(next.showId, next.hostEpoch, r.id);
  }
}

function blockRecording(version: Version, reason: InvalidTrack['reason'], message: string, generation?: string) {
  if (shuttingDown || restorePending || restoreRequest || endShowActive() || invalidRecording(state, version)) return false;
  const previous = state;
  const request = previous.requests.find(r => r.versionId === version.id && ['staged','accepted','pending','playing'].includes(r.status));
  const now = Date.now();
  const next = stageNextApproved(invalidateTrack(previous, version, reason, now, generation), settings, now, queueStageReady);
  store.save(next);
  if (generation) {
    queuedVideoStart = null; verifiedPlayback = null; refreshedPlaybackFile = null;
    activeKaraFun = null; activePartyTyme = null; activeTpvKit = null; activeCdg = null;
    showAdvance.cancel(); automaticBumper.cancel(); bumper?.karaokeEnded();
  }
  installShowState(next);
  if (reason !== 'manual') saveIncident(reason, reason === 'preparation' ? 'Three failed preparations' :
    reason === 'decoder' ? 'Playback decoder stopped' : 'Playback stopped advancing', message, previous.playback && generation ? previous.playback.requestId : request?.id, version);
  notifyRemovedSingers(previous, next);
  const text = version.title.slice(0,100) + ' (' + streamingSourceLabel(version.source) + ') was marked invalid. ' +
    (reason === 'preparation' ? 'Three preparations failed. ' : '') + message;
  eventLog?.record(reason === 'manual' ? 'info' : 'error', 'Playback', text, undefined, streamingSourceLabel(version.source));
  broadcast();
  if (host && !host.isDestroyed()) {
    if (reason === 'manual') host.webContents.send('host:show-notice', text, 'info');
    else host.webContents.send('host:incident-notice', text);
  }
  return true;
}

function failedPreparation(id: string, detail: string) {
  if (!state || shuttingDown || endShowActive() || restorePending || restoreRequest) return;
  const song = state.versions.find(item => item.id === id);
  if (!song || invalidRecording(state, song) || !state.requests.some(r => r.versionId === id && ['accepted','staged'].includes(r.status))) return;
  // A provider-wide loss of access is not a bad recording.
  if (/sign[ -]?in|subscription|re-?auth|session expired|cancelled|canceled|superseded|account changed/i.test(detail)) return;
  if (!preparationFailures.failed(recordingIdentity(song))) return;
  deferInvalidation(song, 'preparation', safePlaybackError(detail));
}

function deferInvalidation(song: Version, reason: 'stall' | 'preparation', detail: string) {
  const id = song.id;
  const pending = new Set(state.requests.filter(r => r.versionId === id && ['accepted','staged'].includes(r.status)).map(r => r.id));
  const show = state.showId, epoch = state.hostEpoch;
  // Leave the adapter callback before changing the queue it is reconciling.
  setImmediate(() => {
    if (show !== state.showId || epoch !== state.hostEpoch || !state.requests.some(r => pending.has(r.id) && r.versionId === id && ['accepted','staged'].includes(r.status))) return;
    const latest = state.versions.find(item => item.id === id);
    if (!latest || recordingIdentity(song) !== recordingIdentity(latest)) return;
    try { blockRecording(latest, reason, detail); }
    catch { eventLog?.record('error', 'Playback', 'Could not remove an unavailable recording. Check the queue.'); }
  });
}

function playbackFault(generation: string, category: 'stall' | 'decoder', detail: string) {
  if (state.playback?.generationId !== generation || state.playback.status !== 'playing' || outputRecovery ||
      playbackTransition || playbackTimeline.snapshot().seeking || hostTransport.busy()) return false;
  const request = state.requests.find(r => r.id === state.playback?.requestId);
  const version = state.versions.find(v => v.id === request?.versionId);
  if (!version || isSingaSource(version.source)) return false;
  try {
    if (!blockRecording(version, category, detail, generation)) return false;
    const { showId, hostEpoch, stagedRequestId } = state;
    if (stagedRequestId) {
      const current = () => !shuttingDown && !endShowActive() && state.showId === showId && state.hostEpoch === hostEpoch &&
        !state.playback && state.stagedRequestId === stagedRequestId;
      if (current()) void hostPlayPause(() => !shuttingDown && !endShowActive() && state.showId === showId && state.hostEpoch === hostEpoch)
        .then(result => { if (!result.ok && !result.preparing && !result.noticeReported) reportQueuedStartProblem(result.error || 'The next song could not start.'); })
        .catch(() => reportQueuedStartProblem('The next song could not start.'));
    } else showAdvance.arm();
    return true;
  } catch {
    pauseForOutputLoss();
    reportQueuedStartProblem('Playback stopped. The failed recording could not be removed safely.');
    return false;
  }
}

function checkPlaybackProgress() {
  const playing = state?.playback;
  const clock = playbackTimeline.snapshot();
  const generation = !shuttingDown && !restorePending && !endShowActive() && !outputRecovery && !playbackTransition &&
    displayReady && !clock.seeking && playing?.status === 'playing' && clock.generation === playing.generationId ? playing.generationId : undefined;
  if (watchdog.observe(generation, clock.position, Date.now()) && generation)
    playbackFault(generation, 'stall', 'No playback progress for 30 seconds. Check the recording before restoring it.');
}

function incidentOperation(command: IncidentAction) {
  if (shuttingDown || restorePending || endShowActive()) throw new ControlError('busy', 'Wait for the current show operation.');
  if (command.operation === 'invalid.list') return (state.invalidTracks ?? []).slice().reverse()
    .slice(command.page * 10, command.page * 10 + 10).map(({ identity, ...item }) => item);
  if (command.operation === 'invalid.add' || command.operation === 'invalid.restore') {
    if (playbackTransition || hostTransport.busy()) throw new ControlError('busy', 'Wait for the current playback operation.');
    if (command.operation === 'invalid.add') {
      const version = state.versions.find(v => v.id === command.versionId);
      if (!version || isSingaSource(version.source)) throw new ControlError('invalid-request', 'Select a saved recording.');
      blockRecording(version, 'manual', 'Restore it under Show → Invalid Tracks.');
    } else {
      const entry = state.invalidTracks?.find(v => v.id === command.versionId);
      const next = restoreTrack(state, command.versionId);
      store.save(next); installShowState(next);
      if (entry) preparationFailures.reset(entry.identity);
      broadcast();
    }
    return { ok: true };
  }
  if (!incidents) throw new ControlError('unsupported', 'The local incident database is unavailable.');
  if (command.operation === 'incidents.list') return incidents.list(command.page);
  if (command.operation === 'incidents.add') {
    const id = saveIncident('manual', command.name, command.details);
    if (!id) throw new ControlError('adapter-failed', 'Unable to store this incident.');
    return { id };
  }
  if (command.operation === 'incidents.issue' || command.operation === 'incidents.feedback') {
    if (!(command.operation === 'incidents.issue' ? incidents.update(command.id, 'issue_id', command.issueId)
      : incidents.update(command.id, 'user_feedback', command.feedback))) throw new ControlError('invalid-request', 'Incident not found.');
    return { id: command.id };
  }
  throw new ControlError('invalid-request', 'Unknown incident operation.');
}

function deferStagedPlayback(requestId: string, generationId?: string): PlaybackDeferral | undefined {
  if (shuttingDown || restorePending || restoreRequest || outputRecovery) return;
  const now = Date.now();
  const request = state.requests.find(r => r.id === requestId);
  const track = state.versions.find(v => v.id === request?.versionId);
  if (!generationId && track && !track.source && track.localFormat !== 'tpvkit' && state.stagedRequestId === requestId)
    failedPreparation(track.id, 'The local recording could not be opened.');
  const result = applyCommand(state, { commandId: randomUUID(), showId: state.showId, hostEpoch: state.hostEpoch,
    expectedRevision: state.revision, actor: { role: 'host', id: 'playback-recovery' },
    command: { type: 'deferPlayback', requestId, ...(generationId ? { generationId } : {}) } }, settings, now);
  if (!result.outcome.ok) return;
  const next = stageNextApproved(result.state, settings, now, queueStageReady);
  store.save(next);
  installShowState(next);
  if (generationId) {
    verifiedPlayback = null; refreshedPlaybackFile = null; activeKaraFun = null; activeTpvKit = null; activeCdg = null; activePartyTyme = null;
    bumper?.karaokeEnded();
  }
  try { broadcast(); } catch { /* The recovered queue has already been saved. */ }
  const waiting = orderedFuture(next, settings.rotationMode, now).some(request =>
    request.status === 'accepted' && request.playbackDeferredAt === undefined &&
    requestSingersAvailable(next, request, now) && isVersionAllowed(next, request.versionId, settings));
  return next.stagedRequestId || waiting ? 'continue' : 'held';
}
async function startLaunchBumper(): Promise<void> {
  if (!startupBumperPending || !displayReady || shuttingDown || settings.hostSetupPending) return;
  startupBumperPending = false;
  if (!settings.bumperOnLaunch || state.playback?.status === 'playing') return;
  startingLaunchBumper = true;
  try { await automaticBumper.startIdle(); } finally { startingLaunchBumper = false; }
}
type ExplicitVideoRetry = { videoId: string; media: StoredMedia; identity: MediaIdentity };
type DownloadBaseline = { videoId: string; media: StoredMedia | undefined; retry: ExplicitVideoRetry | undefined };
const explicitVideoRetries = new Map<string, ExplicitVideoRetry>();
const activeDownloadBaselines = new Map<string, DownloadBaseline>();
async function startYouTubeDownload(versionId: string, signal: AbortSignal) {
  if (signal.aborted) return null;
  if (shuttingDown || preparingDownload) throw new Error('A video download is being prepared. Try again shortly.');
  const version = state.versions.find(item => item.id === versionId);
  if (version?.source?.provider !== 'youtube' || !isVersionAllowed(state, versionId, settings)) throw new Error('This video is unavailable.');
  const existingJob = youtubeDownloads?.snapshot();
  if (youtubeDownloads?.active()) {
    if (existingJob?.versionId === versionId) return existingJob;
    throw new Error('Another video is downloading. Wait or cancel it before downloading this song.');
  }
  const retry = explicitVideoRetries.get(versionId); explicitVideoRetries.delete(versionId);
  const originalMedia = store.media(versionId);
  if (retry && (retry.videoId !== version.source.videoId || !sameStoredMedia(retry.media, originalMedia)))
    throw new Error('The saved video link changed before retrying. Review the song and try again.');
  if (!retry && originalMedia && existsSync(originalMedia.path)) return null;
  const baseline: DownloadBaseline = { videoId: version.source.videoId, media: originalMedia, retry };
  preparingDownload = true;
  try {
    const { executable, nodeExecutable } = await resolveMediaDownloader(settings.ytDlpExecutable, settings.ytDlpChannel);
    if (signal.aborted) return null;
    if (shuttingDown) throw new Error('The application is closing.');
    const current=state.versions.find(item=>item.id===versionId);
    if(current?.source?.provider !== 'youtube' || current.source.videoId!==version.source.videoId || !isVersionAllowed(state, versionId, settings))throw new Error('This video selection is no longer available.');
    const currentMedia = store.media(versionId);
    if (!sameStoredMedia(originalMedia, currentMedia)) throw new Error('The saved video link changed while preparing this download.');
    if (currentMedia && mediaIsBeingTrashed(currentMedia.path)) return null;
    if (retry && !cachedVideoIdentityMatches(retry.media.path, retry.identity)) throw new Error('The saved video changed after it was checked. Retry after file changes finish.');
    if (!retry && currentMedia && existsSync(currentMedia.path)) return null;
    const directory = videoDownloadDirectory();
    const config = JSON.stringify([directory, executable]);
    if (!youtubeDownloads || config !== youtubeDownloadConfig) {
      youtubeDownloads = new YouTubeDownloads(directory, executable, asset => {
        const current = state.versions.find(item => item.id === asset.versionId);
        if (shuttingDown || current?.source?.provider !== 'youtube' || current.source.videoId !== asset.videoId || !isVersionAllowed(state, asset.versionId, settings)) throw new Error('The video selection changed or is no longer available under the show policy.');
        const previous = store.media(asset.versionId);
        const active = state.requests.find(request => request.id === state.playback?.requestId);
        if (active?.versionId === asset.versionId) throw new Error('Stop this performance first, then Retry and Play. Your request stays in the queue.');
        const expected = activeDownloadBaselines.get(asset.versionId);
        if (!expected || expected.videoId !== asset.videoId || !sameStoredMedia(expected.media, previous) ||
            expected.retry && !cachedVideoIdentityMatches(expected.retry.media.path, expected.retry.identity))
          throw new Error('The saved video link or source changed during the download. Review the song before retrying.');
        store.save(state, [{ id: asset.versionId, path: asset.path, fingerprint: asset.fingerprint }]);
        videoDurations?.remember(asset.videoId, asset.durationSeconds);
        const savedVersion = state.versions.find(item => item.id === asset.versionId);
        if (savedVersion) eventLog?.record('success', 'Video Downloads', 'Saved "' + savedVersion.title + '" by "' + savedVersion.artist + '".');
        // The current Version and queued request IDs stay unchanged.
        try { broadcast(); } catch { /* A committed download must not be reported as failed by a view. */ }
      }, {
        nodeExecutable,
        cookies: () => settings.ytDlpCookiesEnabled ? { profileDirectory: app.getPath('userData'), selectedFile: settings.ytDlpCookiesFile } : undefined,
        onCookieCleanupFailure: () => eventLog?.record('warning', 'Video Downloads', 'KaraBooth could not clear a private temporary YouTube cookie file.'),
        onCleanupReview: review => downloadCleanupReviews().record(review),
      });
      youtubeDownloadConfig = config;
    }
    activeDownloadBaselines.set(version.id, baseline);
    try {
      const job = youtubeDownloads.start({ versionId: version.id, videoId: version.source.videoId, title: version.title, artist: version.artist,
        ...(version.source.brandSlug ? {brandSlug: version.source.brandSlug} : {}) });
      const clearBaseline = () => { if (activeDownloadBaselines.get(version.id) === baseline) activeDownloadBaselines.delete(version.id); };
      void youtubeDownloads.wait().then(result => {
        clearBaseline();
        if (result?.phase === 'failed') eventLog?.record('error', 'Video Downloads', 'Could not prepare "' + version.title + '". ' + result.message);
      }, clearBaseline);
      return job;
    } catch (error) { if (activeDownloadBaselines.get(version.id) === baseline) activeDownloadBaselines.delete(version.id); throw error; }
  } finally { preparingDownload = false; }
}

const publishRemoteStatus = (value: ReturnType<HostRemoteLifecycle['status']>) => {
  if (host && !host.isDestroyed()) host.webContents.send('host:remote-status', value);
};
const publishMissingRequests = () => {
  if (!shuttingDown && host && !host.isDestroyed()) {
    try { host.webContents.send('host:missing-song-requests', store.missingSongRequests());
      host.webContents.send('host:missing-song-reviews', store.missingSongReviews()); } catch { /* State already committed; refresh on next view load. */ }
  }
};
let remoteHost = new HostRemoteLifecycle(null, publishRemoteStatus, publishMissingRequests);
let remoteAuthority: RemoteAuthorityCoordinator | null = null;
let internetQueue: InternetQueueClient | null = null;
const preload = join(__dirname, '../preload/index.cjs');
const uiRoot = join(__dirname, '../ui/src');
const eventLogWindow = new EventLogWindow(join(uiRoot, 'renderer/index.html'), join(__dirname, '../preload/event-logs.cjs'),
  () => eventLog?.snapshot() ?? [], () => ({ theme: resolveBoothTheme(settings.appearance, nativeTheme.shouldUseDarkColors), accent: settings.accentColor }),
  () => { if (!shuttingDown) refreshApplicationMenu(); });
function reportEventLogWindowFailure(): void {
  dialog.showErrorBox('Event Logs unavailable', 'KaraBooth could not open the log window.');
}
const brandingDirectory = join(app.isPackaged ? process.resourcesPath : join(app.getAppPath(), 'assets'), 'branding');
const applicationIcon = join(brandingDirectory, process.platform === 'win32' ? 'app.ico' : 'app.png');
const studioReleasePage = 'https://release.thepropervolume.com/studio/';
const boothReleasePage = 'https://release.thepropervolume.com/booth/';

const queueDisplay = new QueueDisplayWindow({
  entry: join(uiRoot, 'display/queue.html'),
  preload: join(__dirname, '../preload/queue-display.cjs'),
  icon: applicationIcon,
  placementPath: () => join(app.getPath('userData'), 'queue-display-placement.json'),
  hostWindow: () => host,
  singerOutput: () => ({ id: displayId, visible: !!display && !display.isDestroyed() && display.isVisible(),
    fullscreen: !!display && !display.isDestroyed() && display.isFullScreen() }),
  restrict: restrictWindow,
  snapshot: () => queueDisplaySnapshot('venue'),
  changed: () => { if (!shuttingDown) refreshApplicationMenu(); },
  notice: queueDisplayNotice,
});

function queueDisplayNotice(message: string): void {
  if (!shuttingDown && host && !host.isDestroyed()) host.webContents.send('host:show-notice', message, 'error');
}

function intermissionQueueVisible(): boolean {
  return showFullQueueBetweenSongs(settings.showQueueBetweenSongs, state, playbackTransition);
}

function queueDisplaySnapshot(surface: 'venue' | 'intermission'): SingerQueueDisplayState {
  const venue = surface === 'venue';
  const content = venue ? settings.queueDisplayContent : 'rotation';
  const showPoints = settings.pointsEnabled && (venue ? settings.showQueueDisplayPoints : settings.showIntermissionPoints);
  const showSongsSung = venue ? settings.showQueueDisplaySongsSung : settings.showIntermissionSongsSung;
  const now = Date.now();
  const queue = projectSingerQueue(state, settings, now, { content, showPoints, showSongsSung }, (id, provider) => {
    if (provider === 'karafun' && !karaFunAccountReady(karaFunAccount?.status())) return false;
    if (provider === 'partytyme') {
      const account = partyTymeAccount?.status();
      if (account?.state !== 'connected' || !account.premium) return false;
    }
    return queueMediaReady(id);
  }, showAdvance.isArmed());
  return { ...queue, content, showPoints, showSongsSung, largeText: venue && settings.queueDisplayLargeText,
    autoCycle: settings.queueDisplayAutoCycle, resetKey: queueDisplayResetKey,
    boothName: settings.boothName, logo: settings.showDisplayLogo ? logoData : null,
    banner: settings.bannerEnabled && settings.bannerText ? { text: settings.bannerText, position: settings.bannerPosition, expiresAt: settings.bannerExpiresAt } : null,
    roomQrUrl: settings.showRoomQr ? currentLiveQueueUrl() : null, theme: resolveBoothTheme(settings.appearance, nativeTheme.shouldUseDarkColors),
    fontFamily: settings.fontFamily };
}

function senderIsHost(id: number): boolean { return !!host && !host.isDestroyed() && host.webContents.id === id; }
function senderIsDisplay(id: number): boolean { return !!display && !display.isDestroyed() && display.webContents.id === id; }
// A method name in preload is not authorization: check the actual sender again
// at the service boundary, including calls from the singer renderer.
function guardHost(id: number): void { if (!senderIsHost(id)) throw new Error('Operation unavailable'); }
let manualBumperGeneration = 0;
function manualBumperBlocked(): boolean {
  return shuttingDown || endShowActive() || !!state.playback || playbackTransition || youtubeAudioGate.playbackBlocked();
}

async function startManualBumper(id: string, signal?: AbortSignal): Promise<void> {
  const controller = bumper;
  signal?.throwIfAborted();
  if (!controller || manualBumperBlocked()) throw new Error('Bumper music is unavailable while a song or the YouTube player is active.');
  return youtubeAudioGate.startBumper(async () => {
    const generation = ++manualBumperGeneration;
    await ensureSingerDisplayReady(false, signal);
    const canStart = () => !signal?.aborted && generation === manualBumperGeneration && !manualBumperBlocked();
    if (!canStart()) throw new Error('Bumper music could not start.');
    bumperError = '';
    await controller.setOutputAvailable(true);
    if (!canStart()) throw new Error('Bumper music could not start.');
    const cancel = () => {
      if (generation === manualBumperGeneration && controller.getState().status !== 'playing') void controller.stop().catch(() => {});
    };
    signal?.addEventListener('abort', cancel, { once: true });
    try {
      if (!await controller.start(id, true)) throw new Error('Bumper music could not start.');
    } finally { signal?.removeEventListener('abort', cancel); }
    publishBumper();
  });
}

async function stopManualBumper(): Promise<void> {
  manualBumperGeneration++;
  automaticBumper.cancel();
  await bumper?.stop();
  publishBumper();
}

function liveBumperStatus() {
  const tracks = playableBumpers();
  const configured = tracks.find(track => track.id === settings.autoBumperTrackId);
  const current = bumper?.getState();
  const track = current?.trackId ? tracks.find(item => item.id === current.trackId) : configured;
  const status = current?.status ?? 'stopped';
  return { state: status, available: !!bumper && (!!configured || status !== 'stopped'),
    canStart: !!bumper && !!configured && !manualBumperBlocked() && !youtubeAudioGate.bumperStartPending(),
    trackId: current?.trackId ?? track?.id ?? null, trackName: track?.name ?? null };
}

async function applyLiveBumper(action: 'on' | 'off' | 'toggle', signal?: AbortSignal) {
  signal?.throwIfAborted();
  if (shuttingDown) throw new ControlError('busy', 'KaraBooth is closing.');
  const status = liveBumperStatus();
  const pending = youtubeAudioGate.bumperStartPending();
  if (action === 'off' || (action === 'toggle' && (pending || status.state !== 'stopped'))) {
    try { await stopManualBumper(); }
    catch { throw new ControlError('adapter-failed', 'Bumper music could not stop. Check audio playback in KaraBooth.'); }
  } else if (status.state === 'stopped') {
    if (!status.available || !status.trackId) throw new ControlError('unsupported', 'Choose a bumper track in Preferences before using this command.');
    if (pending) throw new ControlError('busy', 'Bumper music is starting. Run karabooth-cli bumper status to check it.');
    if (!status.canStart) throw new ControlError('busy', 'Wait for playback or the video preview to finish before starting bumper music.');
    try { await startManualBumper(status.trackId, signal); }
    catch { throw new ControlError('adapter-failed', 'Bumper music could not start. Check audio playback in KaraBooth.'); }
  }
  signal?.throwIfAborted();
  return liveBumperStatus();
}

function bumperInfo() {
  return { tracks: [...builtInBumpers.map(({ id, name }) => ({ id, name, builtIn: true })), ...(bumperCatalog?.list() ?? []).map(track => ({ ...track, builtIn: false }))],
    status: bumper?.getState() ?? { status: 'stopped', trackId: null, generation: null },
    outputReady: !!bumper && bumper.isOutputAvailable() && displayReady,
    karaokeActive: !!state.playback || playbackTransition, canStart: !!bumper && !state.playback && !playbackTransition && !youtubeAudioGate.playbackBlocked(), error: bumperError };
}
function publishBumper(): void {
  if (shuttingDown) return;
  if (host && !host.isDestroyed()) host.webContents.send('host:bumper-state', bumperInfo());
  if (homeAssistantMqtt.running()) homeAssistantMqtt.bumperChanged(liveBumperStatus());
}
let availabilityTimer: ShowTimer | undefined;
function refreshAvailabilityDeadline(): void {
  availabilityTimer?.cancel();
  availabilityTimer = undefined;
  const now = Date.now();
  const next = nextSingerReturnAt(state.singers, now);
  if (next !== null) { availabilityTimer = scheduleShowTimer(() => { if (!shuttingDown) broadcast(); }, Math.min(2147483647, Math.max(1, next - now))); availabilityTimer.unref(); }
}
// Publishing may prepare the next approved turn, but it never arms a new show.
// Only an existing show's completion/Skip can arm automatic playback.
function effectiveApplauseVolume(): number {
  return settings.masterVolume * settings.applauseVolume;
}

function broadcast(): void {
  if (shuttingDown) return;
  startIntentFence.observe(state, settings, Date.now());
  if (!autoStageSuspended && !showAdvance.hasStagedFailure()) {
    const prepared = stageNextApproved(state, settings, Date.now(), queueStageReady);
    if (prepared !== state) { store.save(prepared); installShowState(prepared); }
  }
  syncQueuedCloudMedia();
  refreshAvailabilityDeadline();
  pruneConnectedMedia();
  publishTimeline();
  if (host && !host.isDestroyed()) host.webContents.send('host:state', state);
  publishDisplay();
  publishBumper();
  showAdvance.changed();
}
// This projection is for our trusted singer renderer, not the guest network API.
// Local protocol URLs bind media to a playback generation without exposing the
// provider URL or account session to the host UI or remote singers.
function currentNativeKaraFun(): typeof activeKaraFun {
  const playback = state.playback;
  const request = state.requests.find(item => item.id === playback?.requestId);
  const version = state.versions.find(item => item.id === request?.versionId);
  return activeKaraFun?.generation === playback?.generationId && activeKaraFun?.versionId === version?.id &&
    activeKaraFun?.revision === karaFunAccount?.revision() && version?.source?.provider === 'karafun' &&
    version.source.catalog === activeKaraFun.media.source.catalog && version.source.songId === activeKaraFun.media.source.songId ? activeKaraFun : null;
}
function currentNativeTpvKit(): typeof activeTpvKit {
  const playback = state.playback;
  const request = state.requests.find(item => item.id === playback?.requestId);
  const version = state.versions.find(item => item.id === request?.versionId);
  const media = version && store.media(version.id);
  return activeTpvKit && activeTpvKit.generation === playback?.generationId && activeTpvKit.versionId === version?.id &&
    version?.localFormat === 'tpvkit' && !version.source && media && sameStoredMedia(activeTpvKit.linked, media) ? activeTpvKit : null;
}
function currentCdg(): typeof activeCdg {
  const playback = state.playback;
  const request = state.requests.find(item => item.id === playback?.requestId);
  const media = activeCdg && store.media(activeCdg.versionId);
  return activeCdg && activeCdg.generation === playback?.generationId && activeCdg.versionId === request?.versionId &&
    media && sameStoredMedia(activeCdg.linked, media) ? activeCdg : null;
}
const karaFunMixer = new KaraFunMixer(() => {
  const kit = currentNativeTpvKit();
  if (kit) return { generation: kit.generation, versionId: kit.versionId, source: 'tpvkit',
    stems: kit.media.stems.map(stem => ({ id: stem.index, role: stem.role, name: stem.name, voice: stem.voice, defaultVolume: stem.volume })) };
  const native = currentNativeKaraFun();
  return native ? { generation: native.generation, versionId: native.versionId, stems: native.media.kit.stems } : null;
});
function publishTrackAdjustments(): void {
  if (!shuttingDown && host && !host.isDestroyed()) host.webContents.send('host:track-adjustments', trackAdjustments.snapshot());
}
function publishDisplay(): void {
  // Mix publications update gains only. They never arm playback or advance a turn.
  const mix = karaFunMixer.status();
  if (host && !host.isDestroyed()) host.webContents.send('host:karafun-mix', mix);
  if (shuttingDown) return;
  const showIntermission = intermissionQueueVisible();
  const playback = state.playback;
  const request = state.requests.find(r => r.id === playback?.requestId);
  const version = state.versions.find(v => v.id === request?.versionId);
  const singerNames = (ids: (string | null | undefined)[]) =>
    ids.map(id => state.singers.find(s => s.id === id)?.name).filter((name): name is string => !!name).join(' & ');
  const media = version && playbackMedia(version.id);
  const singer = request && singerNames(performerIds(request));
  const adjustable = !!media && !isSingaSource(version?.source);
  trackAdjustments.sync(playback && request && version ? {
    generation: playback.generationId,
    trackId: version.source?.provider === 'karafun' || version.source?.provider === 'partytyme'
      ? version.source.provider + ':' + version.id : version.source?.provider === 'youtube' ? 'youtube:' + version.source.videoId : 'file:' + (media?.fingerprint || version.id),
    singerId: partnerIds(request).length ? null : request.singerId,
    trackTitle: version.title,
    artist: version.artist,
    singer: singer || '',
    tempoSupported: adjustable,
    keySupported: adjustable,
    requested: request.adjustments,
  } : null);
  if (!display || display.isDestroyed() || !displayReady) {
    queueDisplay.publish();
    refreshApplicationMenu();
    return;
  }
  const next = settings.showNextSingers ? orderedFuture(state, settings.rotationMode, Date.now())
    .filter(r => r.singerId !== null && requestSingersAvailable(state, r, Date.now()) && isVersionAllowed(state, r.versionId, settings)).slice(0, 3)
    .map(r => singerNames(performerIds(r)) || 'Unknown singer') : [];
  const native = currentNativeKaraFun();
  const kit = currentNativeTpvKit();
  const cdg = currentCdg();
  const backdrop = (native || kit || cdg) ? lyricBackdropPath(settings, { packaged: app.isPackaged, appPath: app.getAppPath(), resourcesPath: process.resourcesPath }) : undefined;
  const partyReady = playback && activePartyTyme?.generation === playback.generationId && activePartyTyme.versionId === version?.id && activePartyTyme.revision === partyTymeAccount?.revision() && partyTymeAccount.status().state === 'connected';
  const fileReady = !(media?.dropbox || isManagedLibrarySource(version?.source)) || verifiedPlayback?.generation === playback?.generationId;
  const current = playback && request && version && media && fileReady && (version.source?.provider !== 'karafun' || native) && (version.source?.provider !== 'partytyme' || partyReady) && (version.localFormat !== 'tpvkit' || kit) && (version.localFormat !== 'cdg' || cdg) ? { generation: playback.generationId, status: playback.status,
    kind: kit ? 'tpvkit' : native ? 'karafun' : cdg ? 'cdg' : 'video',
    ...(kit ? { karaFun: { timing: kit.timing, durationSeconds: kit.media.metadata.durationSeconds,
      stemVolumes: Object.fromEntries(mix?.stems.map(stem => [stem.id, stem.volume]) ?? []),
      stems: kit.media.stems.map(stem => ({ id: stem.index, role: stem.role, voice: stem.voice, src: `tpv-media://tpvkit-stem/${encodeURIComponent(playback.generationId)}/${stem.index}` })) },
      backdropSrc: kit.media.backdrop ? `tpv-media://tpvkit-backdrop/${encodeURIComponent(playback.generationId)}` : backdrop ? `tpv-media://lyric-backdrop/${encodeURIComponent(playback.generationId)}` : null,
      backdropKind: kit.media.backdrop?.kind ?? 'video', backdropLoop: kit.media.backdrop?.loop ?? true } : {}),
    ...(native ? { karaFun: { timing: native.media.kit.timing, durationSeconds: native.media.kit.timing.durationSeconds,
      stemVolumes: Object.fromEntries(mix?.stems.map(stem => [stem.id, stem.volume]) ?? []),
      stems: native.media.kit.stems.map(stem => ({ id: stem.id, role: stem.role, voice: stem.voice, src: `tpv-media://karafun-stem/${encodeURIComponent(playback.generationId)}/${stem.id}` })) },
      backdropSrc: backdrop ? `tpv-media://lyric-backdrop/${encodeURIComponent(playback.generationId)}` : null } : {}),
    ...(cdg ? { smoothing: settings.cdgSmoothing, graphicsSrc: `tpv-media://cdg-graphics/${encodeURIComponent(playback.generationId)}`,
      backdropSrc: backdrop ? `tpv-media://lyric-backdrop/${encodeURIComponent(playback.generationId)}` : null } : {}),
    src: cdg ? `tpv-media://cdg-audio/${encodeURIComponent(playback.generationId)}`
      : `tpv-media://play/${encodeURIComponent(playback.generationId)}${playbackFileQuery(playback.generationId)}`,
    position: store.position(playback.generationId), title: version.title, singer: singer || '', volume: settings.masterVolume, outputId: settings.audioOutputId } : null;
  const external = playback && isSingaSource(version?.source) && version ? { title: version.title, singer: singer || '' } : undefined;
  display.webContents.send('display:state', { playback: current, ...(external ? { externalPlayback: external } : {}), queue: showIntermission ? queueDisplaySnapshot('intermission') : undefined, adjustment: trackAdjustments.displayAdjustment(), next, logo: settings.showDisplayLogo ? logoData : null, shortcuts, bumperVolume: effectiveBumperVolume(settings), applauseVolume: effectiveApplauseVolume(), outputId: settings.audioOutputId, fontFamily: settings.fontFamily,
    roomQrUrl: settings.showRoomQr ? currentLiveQueueUrl() : null, roomQrTheme: resolveBoothTheme(settings.appearance, nativeTheme.shouldUseDarkColors),
    branding: { boothName: settings.boothName, displayLogoSize: settings.displayLogoSize, displayLogoPosition: settings.displayLogoPosition, bannerEnabled: settings.bannerEnabled,
      bannerText: settings.bannerText, bannerPosition: settings.bannerPosition, bannerExpiresAt: settings.bannerExpiresAt, bannerOnLaunch: settings.bannerOnLaunch } });
  queueDisplay.publish();
  refreshApplicationMenu();
}
// The state transition and completion history are committed together. A renderer
// callback from an older generation must never consume the current singer's turn.
function perform(command: Command, actor: 'host' | 'engine' = 'host', control?: ControlQueueEnvelope, browserTurn = false): ReturnType<typeof applyCommand>['outcome'] {
  if (endShowActive()) return { ok: false, code: 'INVALID_STATE', message: 'Wait for End Show to finish.', revision: state.revision };
  const sourceBlock = !browserTurn && singaTransportError(state, command);
  if (sourceBlock) return { ok: false, code: 'INVALID_STATE', message: sourceBlock, revision: state.revision };
  const previousGeneration = state.playback?.generationId;
  const expected = control ?? { commandId: randomUUID(), showId: state.showId, hostEpoch: state.hostEpoch, expectedRevision: state.revision };
  const result = applyCommand(state, { ...expected, actor: { role: actor, id: control ? 'local-cli' : actor }, command }, { ...settings, recordingFilenames }, Date.now(),
    { songSeenBefore: version => store.songSeenBefore(version) }, preferExactLocalRecording);
  // Returning a saved CLI receipt must not repeat any post-commit effects.
  if (result.state === state) return result.outcome;
  let history: HistoryEntry | undefined;
  if (result.outcome.ok && (command.type === 'complete' || command.type === 'skip') && state.playback) {
    const request = state.requests.find(r => r.id === state.playback?.requestId);
    if (request) {
      const version = state.versions.find(v => v.id === request.versionId);
      const singerIds = performerIds(request);
      history = { generationId: state.playback.generationId, singerId: request.singerId, singerIds,
        singer: singerIds.map(id => state.singers.find(s => s.id === id)?.name).filter(Boolean).join(' & '),
        versionId: request.versionId, title: version?.title ?? 'Unknown song', artist: version?.artist ?? '',
        outcome: command.type === 'complete' ? 'completed' : 'skipped', at: new Date().toISOString() };
    }
  }
  const deletedSinger = result.outcome.ok && command.type === 'deleteSinger' ? command.singerId : null;
  if (deletedSinger) store.deleteSinger(result.state, deletedSinger);
  else store.save(result.state, [], history);
  installShowState(result.state);
  if (deletedSinger) {
    try { internetQueue?.forgetSinger(deletedSinger); } catch { /* The committed guest access is already revoked. */ }
  }
  if (result.outcome.ok && (command.type === 'pause' || command.type === 'stop' || command.type === 'release')) { showAdvance.cancel(); cancelPendingPlayback(); }
  if (result.outcome.ok && command.type === 'stop') localShowPresence?.stopShow();
  if (result.outcome.ok && command.type === 'release') autoStageSuspended = true;
  if (result.outcome.ok && command.type === 'playNow') autoStageSuspended = false;
  if (result.outcome.ok && command.type === 'setPolicy') youtubeSearch.cancel();
  if (result.outcome.ok && (command.type === 'complete' || command.type === 'skip' || command.type === 'stop')) { verifiedPlayback = null; refreshedPlaybackFile = null; activeKaraFun = null; activeTpvKit = null; activeCdg = null; activePartyTyme = null; outputRecovery = null; }
  if (result.outcome.ok && (command.type === 'complete' || command.type === 'skip' || command.type === 'stop')) bumper?.karaokeEnded();
  if (result.outcome.ok && previousGeneration && (command.type === 'complete' || command.type === 'skip')) { automaticBumper.arm(previousGeneration); showAdvance.arm(); }
  if (result.outcome.ok && ['request','accept','editRequest','moveRequest','promoteRequest','removeRequest','rejectRequest','setPolicy'].includes(command.type)) syncQueuedDownloads();
  try{broadcast();}catch{/* A closed view must not turn a durable command into a failure. */}
  return result.outcome;
}

function commitCatalogRequest(input: unknown, discoveryOrigin: 'karaokenerds' | 'youtube' = 'karaokenerds') {
  if (endShowActive()) throw new Error('Wait for End Show to finish.');
    if(shuttingDown)return {ok:false,error:'The application is closing.'};
    const planned=catalogRequest(state,input,{ ...settings, recordingFilenames },{versionId:randomUUID(),commandId:randomUUID()},Date.now(),
      { songSeenBefore: version => store.songSeenBefore(version) }, discoveryOrigin, preferExactLocalRecording);
    if(!planned.result.ok)return planned.result;
    if(planned.state === state)return planned.result;
    store.save(planned.state);installShowState(planned.state);
    let notice:string|undefined;
    try{syncQueuedDownloads();}catch{notice='Queued successfully. Use Download Video / Retry if its download does not appear.';}
    try{broadcast();}catch{/* A committed request remains successful even if a view closes. */}
    return {...planned.result,...(notice?{notice}:{})};
}

function discoveredLibraryVersion(input: unknown): Version {
  if (!isRecord(input)) throw new Error('Select an available search result.');
  const id = randomUUID();
  if (input.kind === 'karaokenerds' && isCatalogRequestTrack(input.track)) return catalogRecording(input.track, id, input.kind);
  if (input.kind === 'youtube') {
    const song = youtubeSearch.lookup(input.searchId, input.videoId);
    if (song) return catalogRecording({ youtubeId: song.videoId, title: song.title, artist: song.artist || '', dateAdded: song.dateAdded }, id, input.kind);
  }
  if (input.kind === 'karafun') {
    const song = karaFunHost.lookup(input.searchId, input.catalog, input.songId);
    if (song) return karaFunRecording(song, id);
  }
  if (input.kind === 'partytyme') {
    const song = partyTymeHost.lookup(input.searchId, input.videoId);
    if (song) return { id, title: song.title, artist: song.artist, rating: 'unrated',
      source: { provider: 'partytyme', catalog: 'consumer', videoId: song.videoId } };
  }
  throw new Error('Search again and choose an available recording.');
}

function resolveDiscoveredLibraryVersion(input: unknown): { version: Version; added?: ShowState } {
  if (shuttingDown || restorePending || restoreRequest) throw new Error('Show changes are unavailable right now.');
  const version = discoveredLibraryVersion(input);
  if (!sourceIsVisible(version, settings.sourceVisibility) || compileSongBlacklist(settings).isBlocked(version))
    throw new Error('This song is unavailable under the current settings.');
  const key = recordingKeyFor(version.source);
  const matches = state.versions.filter(version => key && recordingKeyFor(version.source) === key);
  if (matches.length > 1) throw new Error('This recording has conflicting library entries. Review them before using it.');
  if (matches[0]) {
    if (!isVersionAllowed(state, matches[0].id, settings)) throw new Error('This song is unavailable under the current show policy.');
    return { version: matches[0] };
  }
  const added = applyCommand(state, { commandId: randomUUID(), showId: state.showId, hostEpoch: state.hostEpoch,
    expectedRevision: state.revision, actor: { role: 'host', id: 'host' }, command: { type: 'addVersion', version } }, settings, Date.now());
  if (!added.outcome.ok) throw new Error(added.outcome.message);
  if (!isVersionAllowed(added.state, version.id, settings)) throw new Error('This song is unavailable under the current show policy.');
  return { version, added: added.state };
}

function saveDiscoveredKjPick(input: unknown) {
  const { version, added } = resolveDiscoveredLibraryVersion(input);
  if (added) {
    store.saveDiscoveredKjPick(added, version.id);
    installShowState(added);
    try { broadcast(); } catch { /* The durable save survives a closed view. */ }
  } else store.collections.mutate({ type: 'add', playlistId: KJ_PICKS_ID, versionId: version.id }, state.singers, state.versions);
  return store.collections.snapshot();
}

function pauseForOutputLoss(): boolean {
  if (!shuttingDown && state.playback?.status === 'playing') return perform({ type: 'pause' }).ok;
  return false;
}
let lastAudioRouteNotice: { notice: AudioRouteNotice; at: number } | undefined;
function publishAudioRoute(notice: AudioRouteNotice): void {
  const now = Date.now();
  if (lastAudioRouteNotice?.notice === notice && now - lastAudioRouteNotice.at < 2000) return;
  lastAudioRouteNotice = { notice, at: now };
  if (host && !host.isDestroyed()) host.webContents.send('host:audio-route-notice', notice);
}
function warnDisplayLoss(): void {
  if (host && !host.isDestroyed()) void dialog.showMessageBox(host, { type: 'warning', message: 'Singer display closed', detail: 'Playback was paused. Reopen the Singer display and resume when you are ready.' });
}
function restrictWindow(window: BrowserWindow): void {
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', (event) => event.preventDefault());
  window.webContents.on('will-attach-webview', event => event.preventDefault());
}
let hostActionsReady = false;
function revealStartupHost(): void {
  if (!host || !hostWindowPainted || !hostActionsReady || host.isDestroyed() || shuttingDown) return;
  const window = host;
  const ready = () => {
    if (host !== window || window.isDestroyed() || shuttingDown) return;
    startupSplash = null;
    openPendingSession();
    const actions = pendingHostActions; pendingHostActions = [];
    for (const action of actions) window.webContents.send('host:app-action', action);
    void checkForStartupUpdate(window).catch(() => {});
  };
  if (startupSplash) startupSplash.showHost(window, ready);
  else ready();
}
const launchIntent = parseLaunchIntent(process.argv);
let pendingHostActions: AppAction[] = launchIntent ? [launchIntent === 'keybindings' ? 'keybindings' : 'preferences'] : [];
function launchSession(argv: string[], directory: string) {
  return argv.slice(app.isPackaged ? 1 : 2).map(argument => sessionLaunchFile(argument, directory)).find(Boolean);
}
let pendingSession = app.commandLine.hasSwitch(restoreRestartSwitch) ? undefined : launchSession(process.argv, process.cwd());
if (pendingSession) startupBumperPending = false;

function openPendingSession() {
  if (!pendingSession || startupSplash || !hostWindowPainted || !hostActionsReady || shuttingDown) return;
  const window = showHostWindow();
  if (!window) return;
  const session = pendingSession;
  pendingSession = undefined;
  void chooseShowRestore(session).then(async result => {
    const messages: Partial<Record<RestoreResult['status'], string>> = {
      busy: 'Finish playback and imports, then open the session again.',
      'invalid-backup': 'Choose a valid KaraBooth session or a standalone SQLite show backup.',
      failed: 'Check that the session is accessible, then open it again.',
    };
    const message = messages[result.status];
    if (message && !window.isDestroyed()) await dialog.showMessageBox(window, { type: 'warning', title: 'Open Session', message });
  }).catch(() => {});
}

function showHostWindow(): BrowserWindow | null {
  if (startupSplash) { startupSplash.focus(); return null; }
  if (!host || host.isDestroyed()) return null;
  if (host.isMinimized()) host.restore();
  host.show(); host.focus();
  return host;
}
function dispatchHostAction(action: AppAction): void {
  const window = showHostWindow();
  if (window && hostActionsReady) { window.webContents.send('host:app-action', action); return; }
  if (pendingHostActions.length < 16) pendingHostActions.push(action);
}
async function checkForStartupUpdate(window: BrowserWindow): Promise<void> {
  if (!desktopUpdates || settings.desktopUpdateMode === 'off' || shuttingDown) return;
  const result = await desktopUpdates.check();
  if (result.phase !== 'available' || settings.desktopUpdateMode !== 'notify' || shuttingDown || window.isDestroyed()) return;
  const buttons = result.installable ? ['Upgrade Now', 'View Release', 'Later'] : ['View Release', 'Later'];
  const answer = await dialog.showMessageBox(window, { type: 'info', title: 'KaraBooth Update Available',
    message: `KaraBooth ${result.version} is available.`, buttons, defaultId: buttons.length - 1, cancelId: buttons.length - 1, noLink: true });
  if (shuttingDown) return;
  if (buttons[answer.response] === 'Upgrade Now') {
    try { await upgradeDesktopNow(); }
    catch (error) {
      if (!window.isDestroyed()) await dialog.showMessageBox(window, { type: 'warning', title: 'Upgrade KaraBooth',
        message: error instanceof Error ? error.message : 'The upgrade could not start.', buttons: ['OK'] });
    }
  }
  if (buttons[answer.response] === 'View Release') await shell.openExternal(boothReleasePage);
}
let upgradeInProgress = false;
const desktopUpgradeBusy = () => restoreBusy() || configurationBusy || !!restorePending || !!internetQueue?.needsShutdownWait() ||
  remoteHost.needsShutdownWait() || historyExport.needsShutdownWait() || playlistTransfer.needsShutdownWait();
function prepareControlQuit(signal: AbortSignal): () => void {
  signal.throwIfAborted();
  if (!settings.localControlEnabled || shuttingDown) throw new ControlError('disabled', 'Local control is disabled.');
  if (upgradeInProgress || desktopUpgradeBusy()) throw new ControlError('busy', 'End active shows, rooms and imports before closing KaraBooth from the CLI.');
  return () => {
    if (settings.localControlEnabled && !shuttingDown && !upgradeInProgress && !desktopUpgradeBusy()) app.quit();
  };
}

async function upgradeDesktopNow(): Promise<void> {
  if (!desktopUpdates || upgradeInProgress || shuttingDown) return;
  if (desktopUpgradeBusy()) throw new Error('End active shows, rooms and imports before upgrading KaraBooth.');
  upgradeInProgress = true;
  try {
    if (!await desktopUpdates.requestUpgrade()) throw new Error('The upgrade is unavailable. Try checking for updates again.');
    if (shuttingDown || desktopUpgradeBusy()) {
      desktopUpdates.cancelUpgrade();
      if (!shuttingDown) throw new Error('The upgrade is downloaded. End the current show before restarting.');
      return;
    }
    app.quit();
  } finally { upgradeInProgress = false; }
}

function prepareControlDesktopUpgrade(version: string, signal: AbortSignal): () => void {
  signal.throwIfAborted();
  if (!settings.localControlEnabled || shuttingDown) throw new ControlError('disabled', 'Local control is disabled.');
  const update = desktopUpdates?.status();
  if (update?.phase !== 'downloaded' || !update.installable || update.version !== version)
    throw new ControlError('busy', 'The requested update is no longer ready. Run karabooth-cli upgrade again.');
  if (upgradeInProgress || desktopUpgradeBusy()) throw new ControlError('busy', 'End active shows, rooms and imports before upgrading KaraBooth.');

  return () => {
    if (!settings.localControlEnabled || shuttingDown || upgradeInProgress || desktopUpgradeBusy()) return;
    if (desktopUpdates?.armVerifiedUpgrade(version)) app.quit();
  };
}

async function launchUpdateInstaller(path: string, silentRestart: boolean): Promise<string> {
  if (!silentRestart || process.platform !== 'win32') return await shell.openPath(path);
  try {
    await new Promise<void>((resolve, reject) => {
      const installer = spawn(path, ['/S', '--updated', '--force-run'], { detached: true, stdio: 'ignore', windowsHide: true });
      installer.once('error', reject);
      installer.once('spawn', () => { installer.unref(); resolve(); });
    });
    return '';
  } catch { return await shell.openPath(path); }
}
let aboutOpen = false;
async function showAboutDialog(publisher: boolean): Promise<void> {
  if (aboutOpen) return;
  aboutOpen = true;
  try {
    const name = publisher ? BOOTH_PUBLISHER_NAME : BOOTH_PRODUCT_NAME;
    const icon = nativeImage.createFromPath(join(brandingDirectory, 'app.png')).resize({ width: 64, height: 64 });
    const options: MessageBoxOptions = {
      type: 'none', title: `About ${name}`, message: name, noLink: true, icon,
      ...(publisher ? {
        detail: 'The Proper Volume publishes KaraBooth and creates custom karaoke tracks and live events in Columbus, Ohio.',
        buttons: ['Close', 'Visit Website'], defaultId: 0, cancelId: 0,
      } : { detail: `Version ${app.getVersion()}\nPublished by ${BOOTH_PUBLISHER_NAME}`, buttons: ['OK'] }),
    };
    const owner = showHostWindow();
    const result = await (owner ? dialog.showMessageBox(owner, options) : dialog.showMessageBox(options));
    if (publisher && result.response === 1) {
      await shell.openExternal('https://thepropervolume.com/').catch(() =>
        dialog.showErrorBox('Website unavailable', 'Booth could not open The Proper Volume website in your browser.'));
    }
  } finally {
    aboutOpen = false;
  }
}
let hostFullscreen: DisplayFullscreen | null = null;
// Accept no URL from the caller. The verified controller owns this address.
// Neither the local API nor MQTT needs credentials or clipboard contents.
async function useControllerUrl(action: 'open' | 'copy-url') {
  const url = remoteController?.liveUrl;
  if (!url || shuttingDown || endShowActive()) throw new ControlError('unavailable','Start the host controller first.');
  if (action === 'open') await shell.openExternal(url);
  else await clipboard.writeText(url);
}
function dispatchApplicationMenuAction(action: ApplicationMenuAction): void {
  if (shuttingDown) return;
  if (action === 'refreshDiscover') { requestDiscoverRefresh(); return; }
  if (action === 'viewLiveController' || action === 'copyControllerUrl') {
    void useControllerUrl(action === 'viewLiveController' ? 'open' : 'copy-url').then(() => {
      if (action === 'copyControllerUrl' && host && !host.isDestroyed())
        host.webContents.send('host:show-notice','Controller URL copied.','success');
    }).catch(() => {
      if (host && !host.isDestroyed()) host.webContents.send('host:show-notice',
        'Check the private controller in Queue & Rooms and try again.', 'error');
    });
    return;
  }
  if (action === 'editHomeAssistant' || action === 'reloadHomeAssistant') {
    void (action === 'editHomeAssistant' ? editHomeAssistantEntities() : reloadHomeAssistantEntities()).then(() => {
      if (action === 'reloadHomeAssistant' && host && !host.isDestroyed()) host.webContents.send('host:show-notice','Home Assistant options reloaded.','info');
    }).catch(() => dialog.showErrorBox('Home Assistant options', 'Check home-assistant.yaml and your default editor. No invalid changes were applied.'));
    return;
  }
  if (action === 'endShow') { void confirmEndShow(); return; }
  if (action === 'importConfiguration' || action === 'exportConfiguration') {
    void transferConfiguration(action === 'importConfiguration' ? 'import' : 'export');
    return;
  }
  if (action === 'singerDisplay') {
    lastMenuSignature = '';
    void createDisplay().finally(refreshApplicationMenu).catch(() => {});
    return;
  }
  if (action === 'viewEventLogs' || action === 'toggleEventLogs') {
    if (action === 'toggleEventLogs' && eventLogWindow.visible()) eventLogWindow.close();
    else void eventLogWindow.open().catch(reportEventLogWindowFailure);
    return;
  }
  if (action === 'documentation') { openDocumentationWindow(host); return; }
  if (action === 'about' || action === 'aboutPublisher') {
    void showAboutDialog(action === 'aboutPublisher').catch(() => dialog.showErrorBox('About unavailable', 'Booth could not open the About dialog.'));
    return;
  }
  if (action === 'whatsNew') {
    void shell.openExternal(new URL('latest/RELEASE_NOTES.md', boothReleasePage).href)
      .catch(() => dialog.showErrorBox('Release notes unavailable', 'Booth could not open the release notes in your browser.'));
    return;
  }
  if (action === 'getKaraStudio') {
    void shell.openExternal(studioReleasePage)
      .catch(() => dialog.showErrorBox('KaraStudio unavailable', 'Could not open the download page in your browser.'));
    return;
  }
  if (action === 'getMobileApp') {
    void shell.openExternal(new URL('#mobile', boothReleasePage).href)
      .catch(() => dialog.showErrorBox('Mobile page unavailable', 'KaraBooth could not open the mobile download page in your browser.'));
    return;
  }
  if (action === 'showHostWindow') { showHostWindow(); return; }
  if (action === 'zoomIn' || action === 'zoomOut' || action === 'resetZoom') {
    void settingsUpdates.run(() => {
      const index = HOST_ZOOM_LEVELS.indexOf(settings.hostZoom);
      const hostZoom = action === 'resetZoom' ? 100 :
        HOST_ZOOM_LEVELS[Math.max(0, Math.min(HOST_ZOOM_LEVELS.length - 1, index + (action === 'zoomIn' ? 1 : -1)))];
      if (hostZoom !== settings.hostZoom) {
        settings = writeSettings(settingsPath, { ...settings, hostZoom });
        publishSettings();
      }
    }).catch(() => dialog.showErrorBox('Zoom could not be saved', 'Check that KaraBooth can write to its settings file.'));
    return;
  }
  if (action === 'toggleHostFullscreen') { if (showHostWindow()) hostFullscreen?.toggle(); return; }
  if (typeof action === 'object' && action.type === 'liveQueue') {
    void applyLiveQueueAction(action.action).catch(error => {
      lastMenuSignature = '';
      refreshApplicationMenu();
      if (host && !host.isDestroyed()) host.webContents.send('host:show-notice',
        error instanceof Error ? error.message : 'Could not complete the Live Queue action.', 'error');
    });
    return;
  }
  if (typeof action === 'object' && action.type === 'queueDisplay') {
    void applyQueueDisplayAction(action.action).catch(error =>
      queueDisplayNotice(error instanceof Error ? error.message : 'Could not open the Queue Display.'));
    return;
  }
  if (typeof action === 'object' && action.type === 'toggleShowSetting') {
    void settingsUpdates.run(async () => {
      if (shuttingDown) return;
      const showSettings: ShowMenuSettings = settings;
      const value = showSettings[action.key];
      if (restorePending || restoreRequest || workspaceMenuContext.busy || workspaceMenuContext.modal || typeof value !== 'boolean') {
        lastMenuSignature = '';
        refreshApplicationMenu();
        return;
      }
      await applyDesktopPreferences(applySettingsPatch(settings, { [action.key]: !value }));
    }).catch(error => {
      if (shuttingDown) return;
      lastMenuSignature = '';
      refreshApplicationMenu();
      if (host && !host.isDestroyed()) host.webContents.send('host:show-notice',
        error instanceof Error ? error.message : 'Could not save the show setting.', 'error');
    });
    return;
  }
  if (action === 'resetVisiblePanels' || typeof action === 'object') {
    void settingsUpdates.run(() => {
      if (shuttingDown) return;
      const hostVisiblePanels = typeof action === 'object'
        ? { ...settings.hostVisiblePanels, [action.id]: !settings.hostVisiblePanels[action.id] }
        : { ...DEFAULT_HOST_VISIBLE_PANELS };
      settings = writeSettings(settingsPath, { ...settings, hostVisiblePanels });
      publishSettings();
    }).catch(() => {
      lastMenuSignature = '';
      refreshApplicationMenu();
      dialog.showErrorBox('Panels could not be saved', 'Check that KaraBooth can write to its settings file.');
    });
    return;
  }
  dispatchHostAction(action);
}
const workspaceMenuContextKeys = Object.keys(INITIAL_WORKSPACE_MENU_CONTEXT) as (keyof WorkspaceMenuContext)[];
let workspaceMenuContext = INITIAL_WORKSPACE_MENU_CONTEXT;
let lastMenuSignature = '';
const [macMenuMajor, macMenuMinor] = process.platform === 'darwin' ? process.getSystemVersion().split('.').map(Number) : [0, 0];
const macMenuSublabels = macMenuMajor > 14 || (macMenuMajor === 14 && macMenuMinor >= 4);
function queueDisplayStatus(): QueueDisplayStatus {
  return { visible: queueDisplay.visible(), canMove: queueDisplay.canMove(), fullscreen: queueDisplay.isFullscreen(),
    canPage: queueDisplay.visible() || displayReady && !!state && intermissionQueueVisible(),
    singerVisible: !!display && !display.isDestroyed() && display.isVisible() };
}
async function applyQueueDisplayAction(action: QueueDisplayAction): Promise<void> {
  switch (action) {
    case 'open': return queueDisplay.open();
    case 'close': queueDisplay.dismiss(); return;
    case 'toggle': return applyQueueDisplayAction(queueDisplay.visible() ? 'close' : 'open');
    case 'move': return queueDisplay.move();
    case 'toggleFullscreen': queueDisplay.toggleFullscreen(); return;
    case 'previousPage':
    case 'nextPage': {
      const direction = action === 'previousPage' ? -1 : 1;
      if (!queueDisplay.page(direction) && intermissionQueueVisible() && displayReady && display && !display.isDestroyed())
        display.webContents.send('display:queue-page', direction);
    }
  }
}
function refreshApplicationMenu(): void {
  const queueDisplayContext = queueDisplayStatus();
  const singerDisplayVisible = queueDisplayContext.singerVisible;
  const liveQueue = currentLiveQueueMenu();
  const controllerAvailable = !!remoteController?.liveUrl;
  const showSettings: ShowMenuSettings = settings;
  const endShowBusy = endShowActive();
  const context = endShowBusy ? { ...workspaceMenuContext, busy: true } : workspaceMenuContext;
  const signature = JSON.stringify([settings.appearance, settings.accentColor, settings.fontFamily, settings.layout, settings.hostVisiblePanels,
    context, singerDisplayVisible, liveQueue, queueDisplayContext, settings.autoApprove, eventLogWindow.visible(),
    SHOW_MENU_SETTING_KEYS.map(key => showSettings[key]), shortcuts, endShowBusy, incidentLogsVisible, controllerAvailable]);
  if (signature === lastMenuSignature) return;
  Menu.setApplicationMenu(Menu.buildFromTemplate(applicationMenu(settings, dispatchApplicationMenuAction, process.platform,
    context, singerDisplayVisible, liveQueue, queueDisplayContext, eventLogWindow.visible(), { shortcuts, macMenuSublabels, endShowBusy, incidentLogsVisible, controllerAvailable, invalidTracksAvailable: true })));
  lastMenuSignature = signature;
  if (host && !host.isDestroyed()) host.webContents.send('host:queue-display-status', queueDisplayContext);
}
function publishSettings(): void {
  scheduleDiscoverScan();
  refreshApplicationMenu();
  eventLogWindow.schedulePublish();
  if (!host || host.isDestroyed()) return;
  const contents = host.webContents;
  if (Math.round(contents.getZoomFactor() * 100) !== settings.hostZoom)
    contents.setZoomFactor(settings.hostZoom / 100);
  contents.send('host:settings', settings);
}
function persistSearchSettings(proposed: Settings): void {
  const visibilityChanged = JSON.stringify(settings.sourceVisibility) !== JSON.stringify(proposed.sourceVisibility);
  settings = visibilityChanged
    ? saveWithDiscoveryRevision(state, next => store.save(next), installShowState,
      () => writeSettings(settingsPath, proposed), broadcast)
    : writeSettings(settingsPath, proposed);
  if (visibilityChanged) {
    sourceVisibilityRevision++;
    youtubeSearch.cancel(); karaFunHost.invalidateSearch(); partyTymeHost.invalidateSearch();
  }
  syncBulkVideoCache();
}

/** Apply validated preferences while the caller holds SettingsUpdateQueue. */
async function applyDesktopPreferences(proposed: Settings, signal?: AbortSignal): Promise<Settings> {
  if (endShowActive()) throw new ControlError('busy', 'Wait for End Show to finish.');
  const previousHandle = settings.hostHandle;
  const hostHandleChanged = proposed.hostHandle !== previousHandle;
  const disabledPrecacheDirectory = settings.karaokeNerdsAutoCache && settings.retainRemoteMedia &&
    (!proposed.karaokeNerdsAutoCache || !proposed.retainRemoteMedia) ? videoCacheDirectory() : null;
  if (proposed.lyricBackdrop === 'custom' && (settings.lyricBackdrop !== 'custom' || proposed.lyricBackdropFile !== settings.lyricBackdropFile))
    await validateLyricBackdropFile(proposed.lyricBackdropFile);
  signal?.throwIfAborted();
  const changingOutput = proposed.audioOutputId !== settings.audioOutputId;
  const disablingAutomaticBumper = settings.autoBumper && !proposed.autoBumper;
  const excludingBuiltIns = settings.includeBuiltInBumpers && !proposed.includeBuiltInBumpers;
  if (changingOutput || excludingBuiltIns || proposed.autoBumper !== settings.autoBumper || proposed.autoBumperTrackId !== settings.autoBumperTrackId) automaticBumper.cancel();
  const bumperChoiceChanged = proposed.autoBumperTrackId !== settings.autoBumperTrackId;
  if (changingOutput || !proposed.autoAdvance && showAdvance.isArmed('advance') ||
      !proposed.autoStartQueued && showAdvance.isArmed('queued')) showAdvance.cancel();
  if (changingOutput && playbackTransition) throw new Error('Wait for the current playback transition.');
  if (changingOutput) { queuedVideoStart = null; playbackTransition = true; publishBumper(); }
  try {
    if (changingOutput) {
      const wasAvailable = bumper?.isOutputAvailable();
      await bumper?.setOutputAvailable(false);
      if (signal?.aborted && wasAvailable && !shuttingDown) await bumper?.setOutputAvailable(true);
      signal?.throwIfAborted();
      pauseForOutputLoss();
    }
    const ratingProfileChanged = settings.ratingProfileConfigFile !== proposed.ratingProfileConfigFile;
    const youtubeSettingsChanged = (['youtubeSearchEnabled', 'youtubeSearchMode', 'youtubeApprovedChannels', 'youtubeBlockedChannels', 'songBlacklist', 'artistBlacklist', 'ytDlpExecutable', 'ytDlpChannel'] as const).some(key => JSON.stringify(settings[key]) !== JSON.stringify(proposed[key]));
    const desktopUpdateModeChanged = settings.desktopUpdateMode !== proposed.desktopUpdateMode;
    const autoApproveChanged = settings.autoApprove !== proposed.autoApprove;
    const completedSetup = settings.hostSetupPending && !proposed.hostSetupPending;
    const singerScreenEnabledChanged = settings.singerScreenEnabled !== proposed.singerScreenEnabled;
    const singerScreenPortChanged = settings.singerScreenPort !== proposed.singerScreenPort;
    persistSearchSettings(proposed);
    internetQueue?.preferencesChanged();
    photoReview.setRequired(settings.photoReviewRequired);
    if (autoApproveChanged) eventLog?.record('info', 'Queue', settings.autoApprove ? 'Automatic request approval enabled.' : 'Requests now require host approval.');
    else eventLog?.record('debug', 'Preferences', 'Preferences updated.');
    if (desktopUpdateModeChanged) {
      desktopUpdates?.setMode(settings.desktopUpdateMode);
      if (settings.desktopUpdateMode === 'download' || settings.desktopUpdateMode === 'install') void desktopUpdates?.check();
    }
    if (ratingProfileChanged) { activeRatings = null; activeRatingPath = ''; }
    const activeBumper = bumper?.getState();
    if (activeBumper && activeBumper.status !== 'stopped' &&
        (disablingAutomaticBumper || excludingBuiltIns && builtInBumpers.some(track => track.id === activeBumper.trackId))) await bumper?.stop();
    if (bumperChoiceChanged) bumper?.clearResumePoint();
    if (excludingBuiltIns) publishBumper();
    settingsCreated = false;
    publishSettings();
    if (completedSetup) void startLaunchBumper().catch(() => diagnostics?.record('media-error'));
    if (changingOutput && displayReady) await bumper?.setOutputAvailable(true);
    broadcast();
    if (youtubeSettingsChanged) youtubeSearch.cancel();
    if (singerScreenEnabledChanged) singerScreenRequested = settings.singerScreenEnabled;
    if (singerScreenEnabledChanged || singerScreenPortChanged) await reconcileSingerScreen();
    if (internetQueue) {
      const room = internetQueue.status();
      mobileRoomBeacon.update(room, settings.boothName, settings.mobileRoomDiscovery && room.admissionsOpen !== false);
      if (hostHandleChanged && room.state === 'stopped' && !room.recoveryAvailable) {
        // Saving a suggestion never renames or ends a live room. Release only
        // an exact known inactive reservation; older relays retain their TTL.
        const released = await internetQueue.releaseUnusedReservation(previousHandle).catch(() => false);
        if (!released) eventLog?.record('info', 'Live Queue', 'The next room code changed. Release of the previous reservation was not confirmed; normal expiry still applies.');
      }
    }
    await reconcileLocalControl();
    if (disabledPrecacheDirectory) setImmediate(() => {
      void reviewDisabledKaraokeNerdsCache(disabledPrecacheDirectory).catch(() => {
        if (!shuttingDown) dialog.showErrorBox('Cache review unavailable', 'Open the cache folder in Preferences to review saved downloads.');
      });
    });
    return settings;
  } finally {
    if (changingOutput) {
      playbackTransition = false;
      publishBumper();
      if (intermissionQueueVisible()) publishDisplay();
    }
  }
}

function applyControlSettingsChange(action: ControlSettingsAction, signal: AbortSignal) {
  return settingsUpdates.run(async () => {
    signal.throwIfAborted();
    if (shuttingDown || restorePending || restoreRequest)
      throw new ControlError('busy', 'Wait for the current show restore or shutdown to finish.');
    const before = settings;
    const hostWidth = host && !host.isDestroyed() ? host.getContentSize()[0] * 100 / before.hostZoom : 1440;
    const patch = controlSettingsPatch(before, action, hostWidth);
    let proposed: Settings;
    try { proposed = applySettingsPatch(before, patch); }
    catch { throw new ControlError('invalid-request', 'The setting value is invalid. Check its definition and supported values.'); }
    const planned = controlSettingsResult(action.key, before, proposed);
    if (!planned.changed) return planned;
    return controlSettingsResult(action.key, before, await applyDesktopPreferences(proposed, signal));
  });
}

function enableConnectedSearch(source: 'karafun' | 'partytyme'): Promise<void> {
  return settingsUpdates.run(() => {
    if (shuttingDown || settings.sourceVisibility[source]) return;
    persistSearchSettings({ ...settings, sourceVisibility: { ...settings.sourceVisibility, [source]: true } });
    settingsCreated = false;
    publishSettings();
  });
}
let localControl: LocalControlServer | null = null;
let remoteController: RemoteHostController;
function activeRoomClient(): InternetQueueClient {
  if (shuttingDown || !internetQueue) throw new ControlError('unsupported', 'Remote rooms are unavailable.');
  return internetQueue;
}
function defaultRoomCode(client: InternetQueueClient): string {
  const slug = client.status().suggestedSlug;
  if (!slug) throw new ControlError('invalid-request', 'Choose a room code in Live Queue.');
  return slug;
}
async function startInternetRoom(input: unknown): Promise<void> {
  if (endShowActive()) throw new ControlError('busy', 'Wait for End Show to finish.');
  let slug: string | undefined;
  if (activeRoomClient().status().recoveryAvailable)
    throw new ControlError('busy', 'Resume the previous Live Queue or end it before opening a fresh session.');
  try { slug = await activeRoomClient().start(input); }
  catch (error) { diagnostics?.record('room-start-failed'); throw error; }
  if (!slug) return;
  diagnostics?.record('room-online');
  const confirmedCode = slug;
  await settingsUpdates.run(() => {
    if (settings.liveQueueRoomCode === confirmedCode) return;
    try { settings = writeSettings(settingsPath, { ...settings, liveQueueRoomCode: confirmedCode }); }
    catch {
      const message = 'Live Queue is open. KaraBooth could not save the room code for next time.';
      eventLog?.record('warning', 'Live Queue', message);
      if (!shuttingDown && host && !host.isDestroyed()) host.webContents.send('host:show-notice', message, 'info');
      return;
    }
    settingsCreated = false;
    publishSettings();
  });
}
async function stopInternetRoom(): Promise<void> {
  const client = activeRoomClient();
  const endedSlug = client.status().slug;
  // Stop also cancels a saved startup/recovery intent when no live room exists.
  await client.stop();
  // A handle edited during the show can release its old code only after End
  // has confirmed closure. Failure leaves ordinary reservation expiry intact.
  if (endedSlug && client.status().suggestedSlug !== endedSlug)
    await client.releaseUnusedReservation(endedSlug).catch(() => false);
  diagnostics?.record('room-ended');
}
async function resumeInternetRoom(): Promise<void> {
  if (endShowActive()) throw new ControlError('busy', 'Wait for End Show to finish.');
  await activeRoomClient().resume();
}
let lastEndShow: ShowEndStatus = { phase: 'idle' };
let endShowConfirmationOpen = false;

function endShowActive(): boolean { return lastEndShow.phase === 'ending'; }

function beginEndShow(expected: Pick<ShowState, 'showId' | 'hostEpoch'>): ShowEndStatus {
  if (shuttingDown || endShowActive() || restorePending || restoreRequest || configurationBusy || upgradeInProgress)
    throw new ControlError('busy', 'Wait for the current show operation to finish.');
  if (state.showId !== expected.showId || state.hostEpoch !== expected.hostEpoch)
    throw new ControlError('busy', 'The show changed. Review the current show and try End Show again.');

  const ended = endShowState(state, randomUUID());
  // Do not stop or revoke anything if the queue and playback write fails.
  try { store.save(ended.state); }
  catch { throw new ControlError('adapter-failed', 'The show could not be saved. End Show made no changes.'); }

  preparationFailures.reset();
  lastEndShow = { phase: 'ending', requestsCleared: ended.requestsCleared,
    message: 'Playback and queue cleared. Closing live connections. Run karabooth-cli show status to check progress.' };
  queuedVideoStart = null;
  startupBumperPending = false;
  autoStageSuspended = true;
  showAdvance.cancel();
  automaticBumper.cancel();
  cancelPendingPlayback();
  verifiedPlayback = null;
  refreshedPlaybackFile = null;
  activeKaraFun = null;
  activeTpvKit = null; activeCdg = null;
  activePartyTyme = null;
  outputRecovery = null;
  singerScreenRequested = false;
  singerScreenError = '';

  installShowState(ended.state);
  bumper?.karaokeEnded();
  localShowPresence?.stopShow();
  writeShowReport(reports => reports.finish(Date.now()));

  const cleanup = [
    { label: 'Internet Live Queue and singer-screen sharing', stop: stopInternetRoom },
    { label: 'LAN guest room', stop: () => remoteHost.endShow() },
    { label: 'LAN Singer Screens', stop: () => singerScreenServer.stop() },
    { label: 'Private network controller', stop: () => remoteController?.stop() },
    { label: 'Bumper music', stop: () => stopManualBumper() },
  ];
  const stops = cleanup.map(async ({ label, stop }) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        Promise.resolve().then(async () => { await stop(); }).then(() => undefined, () => label),
        new Promise<string>(resolve => { timer = setTimeout(() => resolve(label), 20_000); }),
      ]);
    } finally { clearTimeout(timer); }
  });
  try { syncQueuedDownloads(); } catch { /* Clear live output even if a downloader fails to reconcile. */ }
  try { broadcast(); } catch { /* Committed state and cleanup do not depend on a view being open. */ }

  void Promise.all(stops).then(results => {
    const remaining = results.filter(label => label !== undefined);
    const message = remaining.length
      ? 'Playback and queue cleared. KaraBooth could not confirm shutdown of ' + remaining.join(', ') + '. Try End Show again.'
      : 'Show ended. Playback stopped, the queue is clear and live connections are closed.';
    lastEndShow = { phase: remaining.length ? 'incomplete' : 'ended', requestsCleared: ended.requestsCleared, message,
      ...(remaining.length ? { remaining } : {}) };
    if (shuttingDown) return;
    lastMenuSignature = '';
    refreshApplicationMenu();
    if (host && !host.isDestroyed()) host.webContents.send('host:show-notice', message, remaining.length ? 'error' : 'info');
  }).catch(() => { /* An unavailable view must not reject a completed End Show. */ });
  return lastEndShow;
}

async function confirmEndShow(): Promise<void> {
  if (!state || shuttingDown || endShowActive() || endShowConfirmationOpen) return;
  const expected = { showId: state.showId, hostEpoch: state.hostEpoch };
  const window = showHostWindow();
  endShowConfirmationOpen = true;
  try {
    const options: MessageBoxOptions = {
      type: 'warning', title: 'End Show', message: 'End this show?',
      detail: 'KaraBooth will stop the current song and bumper music, clear unfinished requests and song offers, and close Live Queue, network singer screens, and the private controller. Your library, singers, and performance history are kept.',
      buttons: ['Cancel', 'End Show'], defaultId: 0, cancelId: 0, noLink: true,
    };
    const result = await (window ? dialog.showMessageBox(window, options) : dialog.showMessageBox(options));
    if (result.response === 1) beginEndShow(expected);
  } catch (error) {
    dialog.showErrorBox('Could not end show', error instanceof ControlError ? error.message : 'The show could not be ended. Review the current state and try again.');
  } finally { endShowConfirmationOpen = false; }
}

async function toggleInternetRoom(): Promise<void> {
  if (endShowActive()) throw new ControlError('busy', 'Wait for End Show to finish.');
  const client = activeRoomClient(), status = client.status();
  if (status.state === 'starting' || status.state === 'stopping') throw new ControlError('busy', 'Wait for the current room action to finish.');
  if (status.state === 'online' && status.admissionsOpen === false) { client.setAdmissions(true); return; }
  if (status.recoveryAvailable) { await resumeInternetRoom(); return; }
  // Pending disk recovery is shutdown work, but Enable is not an explicit End.
  if (status.state === 'online' || status.state === 'reconnecting' || status.state === 'failed') await stopInternetRoom();
  else await startInternetRoom({ slug: defaultRoomCode(client) });
}
function coHostText(value: string, limit: number, fallback = ''): string {
  return value.replace(/[\x00-\x1f\x7f]/gu, ' ').trim().slice(0, limit) || fallback;
}
function coHostShow(): CoHostShow {
  const versions = new Map(state.versions.map(version => [version.id, version]));
  const turn = (request: ShowState['requests'][number]): CoHostTurn => {
    const version = versions.get(request.versionId);
    return { id: request.id, versionId: request.versionId, singerIds: performerIds(request),
      title: coHostText(version?.title ?? '', 500, 'Unknown song'), artist: coHostText(version?.artist ?? '', 500) };
  };
  const active = state.playback;
  const current = active && state.requests.find(request => request.id === active.requestId);
  const timeline = timelineState();
  const stems = karaFunMixer.status()?.stems.slice(0, 40).map(stem => ({
    id: String(stem.id), label: coHostText(stem.label, 100, 'Audio'), volume: stem.volume,
  })) ?? [];
  return {
    showId: state.showId, hostEpoch: state.hostEpoch, revision: state.revision,
    liveQueue: internetQueue?.status().admissionsOpen !== false, volume: settings.masterVolume,
    subscribedSources: guestProviderCatalog.sources().filter(isSubscribedCatalogSource),
    singers: state.singers.filter(singer => !singer.archived).slice(0, 512).map(singer => ({
      id: singer.id, name: coHostText(singer.name, 100, 'Singer'),
    })),
    upcoming: orderedFuture(state, settings.rotationMode, Date.now()).slice(0, 512).map(turn),
    pending: state.requests.filter(request => request.status === 'pending').slice(0, 512).map(turn),
    playback: active && current ? { ...turn(current), generation: active.generationId, status: active.status,
      position: Math.min(86400, timeline.position), duration: timeline.seekable && timeline.duration <= 86400 ? timeline.duration : null, stems } : null,
  };
}
const operateCoHost: CoHostAuthority = async (role, authorized, command) => {
  if (!authorized() || shuttingDown || restorePending) return { role: 'guest' };
  if (!command) return { role, show: coHostShow() };
  const sameShow = () => authorized() && !shuttingDown && !restorePending &&
    state.showId === command.showId && state.hostEpoch === command.hostEpoch;
  const exact = () => sameShow() && state.revision === command.revision &&
    (!('generation' in command) || state.playback?.generationId === command.generation);
  const result = (ok: boolean) => ({ role, show: coHostShow(), outcome: ok ? 'applied' as const : 'unavailable' as const });
  if (!exact()) return { role, show: coHostShow(), outcome: 'conflict' };
  const savedLibrary = () => {
    const sources = guestProviderCatalog.sources();
    return searchableVersions(state, { ...settings, recordingFilenames }).filter(version => {
      const provider = sourceForVersion(version);
      return provider !== 'singa' && sourceIsVisible(version, settings.sourceVisibility) && connectedRecordingAvailable(version) &&
        (provider !== 'karafun' && provider !== 'partytyme' || sources.includes(provider));
    });
  };
  switch (command.action) {
    case 'play': {
      if (state.playback?.status === 'playing') return result(true);
      if (hostTransport.busy()) return result(false);
      let entered = false;
      return result((await hostPlayPause(() => {
        if (entered) return sameShow();
        entered = exact();
        return entered;
      })).ok);
    }
    case 'pause':
    case 'resume': {
      const playing = command.action === 'resume';
      if ((state.playback?.status === 'playing') === playing) return result(true);
      return result(!hostTransport.busy() && (await hostPlayPause(exact)).ok);
    }
    case 'skip':
      return result((await executeHostCommand({ type: 'skip', generationId: command.generation, confirmed: true })).ok);
    case 'seek':
      if (playbackTransition || !displayReady) return result(false);
      timelineState();
      return result((await playbackTimeline.seek({ generation: command.generation, position: command.position })).ok);
    case 'volume':
      return settingsUpdates.run(async () => {
        if (!exact()) return { role, show: coHostShow(), outcome: 'conflict' } as const;
        await applyDesktopPreferences({ ...settings, masterVolume: command.volume });
        return result(true);
      });
    case 'stem': {
      const stem = karaFunMixer.status()?.stems.find(item => String(item.id) === command.stemId);
      if (!stem || !displayReady) return result(false);
      karaFunMixer.set({ generation: command.generation, stemId: stem.id, volume: command.volume });
      publishDisplay();
      return result(true);
    }
    case 'move': return result(perform({ type: 'moveRequest', requestId: command.requestId, beforeRequestId: command.beforeRequestId }).ok);
    case 'remove': return result(perform({ type: 'removeRequest', requestId: command.requestId }).ok);
    case 'approve': return result(perform({ type: 'accept', requestId: command.requestId }).ok);
    case 'decline': return result(perform({ type: 'rejectRequest', requestId: command.requestId }).ok);
    case 'rename': return result(perform({ type: 'renameSinger', singerId: command.singerId, name: command.name }).ok);
    case 'edit': {
      const existing = state.requests.find(request => request.id === command.requestId);
      const canSelect = () => existing?.versionId === command.versionId || savedLibrary().some(version => version.id === command.versionId);
      if (!canSelect()) return result(false);
      const error = await localQueueMediaError(command.versionId);
      if (!exact()) return { role, show: coHostShow(), outcome: 'conflict' };
      if (error || !canSelect()) return result(false);
      const [singerId, ...additionalSingerIds] = command.singerIds;
      return result(perform({ type: 'editRequest', requestId: command.requestId, versionId: command.versionId,
        singerId: singerId ?? null, additionalSingerIds }).ok);
    }
    case 'search': {
      const query = normalizeGuestCatalogQuery(command.query);
      const songs = query ? savedLibrary().filter(version => matchesCatalogQuery(version, query)).slice(0, 50).map(version => ({
        id: version.id, title: coHostText(version.title, 500, 'Unknown song'), artist: coHostText(version.artist, 500),
        source: guestSourceForVersion(version),
      })) : [];
      return { ...result(true), songs };
    }
    case 'live-queue':
      activeRoomClient().setAdmissions(command.enabled);
      return result(true);
  }
};
function currentLiveQueueUrl(): string | null {
  return roomShareUrl(internetQueue?.status() ?? null, settings.roomQrUrl);
}
function currentLiveQueueMenu() {
  const status = internetQueue?.status();
  return { available: !shuttingDown && !!status?.available, active: status?.admissionsOpen !== false && (status?.state === 'online' || status?.state === 'reconnecting'),
    busy: status?.state === 'starting' || status?.state === 'stopping', shareable: !shuttingDown && !!currentLiveQueueUrl(),
    showQr: settings.showRoomQr };
}
async function applyLiveQueueAction(action: LiveQueueAction): Promise<void> {
  if (action === 'toggle') { await toggleInternetRoom(); return; }
  if (action === 'toggleQr') {
    await settingsUpdates.run(() => {
      const queue = currentLiveQueueMenu();
      if (!queue.active || queue.busy || shuttingDown) return;
      settings = writeSettings(settingsPath, { ...settings, showRoomQr: !settings.showRoomQr });
      settingsCreated = false;
      publishSettings();
      publishDisplay();
    });
    return;
  }
  const url = shuttingDown ? null : currentLiveQueueUrl();
  if (!url) throw new Error('Start Live Queue to share its URL.');
  if (action === 'openLink') { await shell.openExternal(url); return; }
  if (action === 'copyLink') await clipboard.writeText(url);
  else {
    const { width, pixels } = liveQueueQrBitmap(url, resolveBoothTheme(settings.appearance, nativeTheme.shouldUseDarkColors));
    const png = nativeImage.createFromBitmap(Buffer.from(pixels.buffer, pixels.byteOffset, pixels.byteLength), { width, height: width }).toPNG();
    await clipboard.write([new ClipboardItem({ 'image/png': new Blob([new Uint8Array(png)], { type: 'image/png' }) })]);
  }
  if (host && !host.isDestroyed()) host.webContents.send('host:show-notice',
    action === 'copyLink' ? 'Live Queue URL copied.' : 'Live Queue QR code copied.', 'success');
}
function controlRoomAction(command: ControlRoomAction, signal: AbortSignal) {
  signal.throwIfAborted();
  if (endShowActive()) throw new ControlError('busy', 'Wait for End Show to finish.');
  const client = activeRoomClient(), status = client.status();
  if (status.state === 'starting' || status.state === 'stopping') throw new ControlError('busy', 'Wait for the current room action to finish.');
  if (command.action === 'toggle' && status.state === 'online' && status.admissionsOpen === false) {
    client.setAdmissions(true); return projectControlRoom(client.status());
  }
  if (command.action === 'start' && client.needsShutdownWait()) throw new ControlError('busy', 'End the current room before starting another.');
  if (command.action === 'resume' && !status.recoveryAvailable)
    throw new ControlError('unavailable', 'Smart Live Queue Recovery is unavailable or expired.');
  const slug = command.action === 'start' ? command.slug || defaultRoomCode(client) :
    command.action === 'toggle' && status.state === 'stopped' ? defaultRoomCode(client) : undefined;
  // A relay action may outlast the local API deadline. Report its accepted
  // transition immediately and expose recovery through the room status.
  const work = command.action === 'resume' || command.action === 'toggle' && status.recoveryAvailable ? resumeInternetRoom() :
    slug ? startInternetRoom({ slug }) : stopInternetRoom();
  void work.catch(() => {});
  return projectControlRoom(client.status());
}
const homeAssistantUpdates = new SettingsUpdateQueue();
let homeAssistantSettings: HomeAssistantMqttSettingsStore;
let homeAssistantSettingsError: HomeAssistantMqttStatus['connection'] | undefined;
let haEntities: HomeAssistantEntities;
async function editHomeAssistantEntities() {
  return homeAssistantUpdates.run(async () => {
    await haEntities.load(true);
    if (shuttingDown || await shell.openPath(haEntities.file))
      throw new ControlError('adapter-failed','Choose a default editor for YAML files.');
  });
}
async function reloadHomeAssistantEntities() {
  return homeAssistantUpdates.run(async () => {
    await haEntities.load();
    if (homeAssistantSettingsError) await reconcileHomeAssistant();
    homeAssistantMqtt.refresh();
  });
}

const homeAssistantMqtt = new HomeAssistantMqtt({
  enabled: id => haEntities.enabled(id),
  entities: (device, allowed, allowRoom) => {
    const clock = playbackTimeline.snapshot();
    const mix = trackAdjustments.snapshot();
    return haEntities.project({settings, device, position:Math.floor(clock.position), duration:Math.floor(clock.duration),
      key:mix.key.state === 'unavailable' ? null : mix.key.value, tempo:mix.tempo.state === 'unavailable' ? null : mix.tempo.value,
      recovery:internetQueue?.status().recoveryAvailable === true,
      invalid:state.invalidTracks?.length ?? 0, incidents:incidents?.count() ?? 0}, allowed, allowRoom);
  },
  hostAction: async (id, value, signal, allowRoom) => {
    signal.throwIfAborted();
    if (shuttingDown || restorePending || restoreRequest || endShowActive() || workspaceMenuContext.modal)
      throw new ControlError('busy','Complete the pending desktop action first.');
    const target = haEntities.command(id, value, allowRoom);
    if ('setting' in target) {
      await applyControlSettingsChange({action:'set',key:target.setting,value:target.value},signal);
    } else if ('menu' in target) {
      dispatchApplicationMenuAction(target.menu);
    } else if ('share' in target) {
      if (!currentLiveQueueMenu().shareable) throw new ControlError('unavailable','Start Live Queue first.');
      await applyLiveQueueAction(target.share);
    } else if ('resume' in target) {
      if (!allowRoom || !haEntities.enabled('start_live_queue')) throw new ControlError('unsupported','Enable Live Queue control.');
      controlRoomAction({action:'resume'},signal);
    } else {
      const result = await executeDesktopOperation(target.operation,signal);
      if (result && typeof result === 'object' && 'ok' in result && !result.ok)
        throw new ControlError('adapter-failed','Unable to complete playback action.');
    }
  },
  snapshot: () => {
    const view = projectControlQueue(state, settings.rotationMode, Date.now());
    const queued = view.requests.filter(request => request.status === 'queued').length;
    return {
      version: app.getVersion(),
      room: internetQueue ? projectControlRoom(internetQueue.status()) : null,
      queue: { queued, pending: view.requests.length - queued, truncated: view.truncated },
      playback: state.playback?.status ?? 'idle',
      bumper: liveBumperStatus(),
    };
  },
  bumperAction: async (action, signal) => { await applyLiveBumper(action, signal); },
  roomAction: action => {
    const client = activeRoomClient();
    const room = client.status();
    if (action.action === 'start' && client.needsShutdownWait() &&
        (room.state === 'online' || room.state === 'reconnecting') && (!action.slug || action.slug === room.slug)) return;
    if (action.action === 'stop' && room.state === 'stopping') return;
    if (!room.available && action.action === 'start') throw new ControlError('unavailable', 'Live Queue is unavailable.');
    controlRoomAction(action, new AbortController().signal);
  },
});

async function reconcileHomeAssistant(): Promise<void> {
  homeAssistantSettingsError = undefined;
  try {
    await homeAssistantMqtt.stop();
    try { await haEntities.load(); }
    catch {
      homeAssistantSettingsError = {state:'error',message:'Check home-assistant.yaml. Fix the file and reload Home Assistant options in Edit.'};
      return;
    }
    const connection = await homeAssistantSettings.getConnection();
    if (!shuttingDown) await homeAssistantMqtt.configure(connection);
  } catch {
    await homeAssistantMqtt.stop();
    homeAssistantSettingsError = {
      state: 'error', message: 'Could not open the MQTT settings or credentials. Check secure storage and save the settings again.',
    };
  }
}

async function homeAssistantStatus(): Promise<HomeAssistantMqttStatus> {
  return { settings: await homeAssistantSettings.getSettings(), connection: homeAssistantSettingsError ?? homeAssistantMqtt.status() };
}

let localControlError = '';
function localControlStatus(): LocalControlUiStatus {
  const status = localControl?.status();
  return { enabled: settings.localControlEnabled, status: localControlError ? 'failed' : status?.status ?? (settings.localControlEnabled ? 'stopped' : 'disabled'),
    ...(status?.status === 'ready' ? { port: status.port } : {}), ...(localControlError ? { message: localControlError } : {}) };
}
function saveHostShortcuts(value: unknown): Shortcuts {
  shortcuts = writeShortcuts(shortcutsPath, value);
  shortcutError = '';
  host?.webContents.send('host:shortcuts', shortcuts);
  publishDisplay();
  refreshApplicationMenu();
  return shortcuts;
}

async function localControlOperation(command: ImmediateControlOperation, signal: AbortSignal): Promise<unknown> {
  signal.throwIfAborted();
  if (shuttingDown || !settings.localControlEnabled) throw new ControlError('disabled', 'Local control is disabled.');
  return executeDesktopOperation(command, signal);
}

// The authenticated loopback server and the separate opt-in MQTT catalog both
// call this dispatcher. MQTT can only construct explicitly registered host actions.
async function executeDesktopOperation(command: ImmediateControlOperation, signal: AbortSignal): Promise<unknown> {
  signal.throwIfAborted();
  switch (command.operation) {
    case 'songbook.status':
      await desktopSongbook.refresh();
      signal.throwIfAborted();
      return desktopSongbook.status();
    case 'songbook.open':
      if (workspaceMenuContext.modal) throw new ControlError('busy', 'Complete the pending desktop action first.');
      dispatchHostAction('showAccountSongbook');
      return { opened: true };
    case 'controller.status': return { available: !!remoteController?.liveUrl && !endShowActive() };
    case 'resources.mobile': case 'resources.studio':
      await shell.openExternal(command.operation === 'resources.mobile' ? new URL('#mobile', boothReleasePage).href : studioReleasePage);
      return { opened: true };
    case 'library.refresh-local':
      if (workspaceMenuContext.modal || importPickerOpen || cdgPickerOpen || removingLibraryMedia || relinking || catalogImportActive() || cdgImport?.active())
        throw new ControlError('busy', 'Complete the pending desktop action first.');
      return refreshLocalLibrary(signal);
    case 'library.refresh': return startDiscoverRefresh();
    case 'library.sources': case 'library.files': case 'library.add-files': case 'library.add-folder':
    case 'library.remove-folder': case 'library.remove-file': case 'library.discover':
      if (workspaceMenuContext.modal || removingLibraryMedia || relinking || catalogImportActive() || cdgImport?.active())
        throw new ControlError('busy', 'Complete the pending desktop action first.');
      showHostWindow();
      dispatchHostAction(({
        'library.sources': 'showSources', 'library.files': 'manageFiles', 'library.add-files': 'importVideo',
        'library.add-folder': 'importDirectory', 'library.remove-folder': 'removeFolder', 'library.remove-file': 'manageFiles',
        'library.discover': 'showDiscover',
      } as const)[command.operation]);
      return { opened: true };
    case 'controller.settings':
      if (workspaceMenuContext.modal) throw new ControlError('busy','Complete the pending desktop action first.');
      dispatchHostAction('settings:remote-host');
      return { opened:true };
    case 'controller.open': await useControllerUrl('open'); return { opened:true };
    case 'controller.copy-url': await useControllerUrl('copy-url'); return { copied:true };
    case 'home-assistant.edit': await editHomeAssistantEntities(); return { opened:true };
    case 'home-assistant.entities': return { entities:haEntities.list() };
    case 'home-assistant.reload': await reloadHomeAssistantEntities(); return { reloaded:true };
    case 'invalid.add': case 'invalid.restore':
      if (!settings.localQueueControlEnabled) throw new ControlError('unsupported', 'Enable local queue control first.');
      return incidentOperation(command);
    case 'incidents.list': case 'invalid.list': case 'incidents.add': case 'incidents.feedback': case 'incidents.issue':
      return incidentOperation(command);
    case 'shortcuts.reset':
    case 'shortcuts.set': {
      const bindings = command.operation === 'shortcuts.reset' ? DEFAULT_SHORTCUTS[command.action] : command.bindings;
      try { saveHostShortcuts({ ...shortcuts, [command.action]: bindings }); }
      catch { throw new ControlError('invalid-request', 'The shortcut could not be saved. Check for a conflicting binding in Keyboard Shortcuts.'); }
      return { action: command.action, bindings: shortcuts[command.action] };
    }
    case 'playback.status':
      return { ...playbackTimeline.snapshot(), status: state.playback?.status ?? 'idle',
        stagedRequestId: state.stagedRequestId ?? null };
    case 'playback.play':
      if (command.versionId) return hostPlayLibrarySong(command.versionId);
      return state.playback?.status === 'playing' ? { ok: true } : hostPlayPause();
    case 'playback.pause':
      return state.playback?.status === 'playing' ? hostPlayPause() : { ok: true };
    case 'playback.stop':
      return executeHostCommand({ type: 'stop' });
    case 'playback.skip':
      return state.playback ? executeHostCommand({ type: 'skip', generationId: state.playback.generationId, confirmed: true })
        : { ok: false, error: 'There is no active song to skip. Run playback status.' };
    case 'playback.restart':
      return restartCurrentTrack();
    case 'playback.rewind':
      return seekPlaybackBy(state.playback?.generationId, command.seconds === 60 ? -60 : -10);
    case 'playback.forward':
      return seekPlaybackBy(state.playback?.generationId, command.seconds);
    case 'playback.mute':
      return changePlaybackVolume('mute');
    case 'playback.volume-up':
      return changePlaybackVolume('volumeUp');
    case 'playback.volume-down':
      return changePlaybackVolume('volumeDown');
    case 'playback.seek':
      if (playbackTransition || !displayReady || !state.playback) return { ok: false, error: 'The player is not ready to seek.' };
      timelineState();
      return playbackTimeline.seek({ generation: state.playback.generationId, position: command.position });
    case 'bumper.status':
      return liveBumperStatus();
    case 'bumper.on': return applyLiveBumper('on', signal);
    case 'bumper.off': return applyLiveBumper('off', signal);
    case 'bumper.toggle': return applyLiveBumper('toggle', signal);
    case 'key.status':
    case 'tempo.status':
      return trackAdjustments.snapshot();
    case 'key.set':
    case 'key.reset':
    case 'key.save':
    case 'key.check':
    case 'tempo.set':
    case 'tempo.reset':
    case 'tempo.save':
    case 'tempo.check': {
      const current = trackAdjustments.snapshot();
      const kind = command.operation.startsWith('key.') ? 'key' : 'tempo';
      if (!displayReady || !current.generation) throw new ControlError('unsupported', 'Load a song in the singer player first.');
      if (command.generation && command.generation !== current.generation)
        throw new ControlError('busy', 'The active song changed. Run tempo status before retrying.');
      if (current[kind].state === 'unavailable')
        throw new ControlError('unsupported', current[kind].reason);
      const selection = { generation: current.generation, kind };
      try {
        if (command.operation === 'tempo.save' || command.operation === 'key.save') {
          trackAdjustments.save({ ...selection, scope: command.scope });
        } else {
          if (command.operation === 'tempo.check' || command.operation === 'key.check') trackAdjustments.check(selection);
          else trackAdjustments.apply({ ...selection, value: command.operation === 'tempo.set' || command.operation === 'key.set' ? command.value : kind === 'key' ? 0 : 100 });
          publishDisplay();
        }
      } catch (error) {
        throw new ControlError('invalid-request', error instanceof Error ? error.message : 'The adjustment failed.');
      }
      return trackAdjustments.snapshot();
    }
    case 'singers.list': {
      const singers = state.singers.filter(singer => !singer.archived);
      const start = command.page * 100;
      return { singers: singers.slice(start, start + 100), total: singers.length,
        nextPage: start + 100 < singers.length ? command.page + 1 : null };
    }
    case 'cache.status':
      return cacheUsage({ videos: videoCacheDirectory(), karaFun: retainedProviderCacheDirectory('karafun'),
        partyTyme: retainedProviderCacheDirectory('partytyme') });
    case 'providers.status': {
      const sources = managedLibrary?.status([]).sources;
      const cloudSource = (source: ManagedLibrarySourceState | undefined) =>
        ({ supported: source?.supported ?? false, connected: source?.connected ?? false, indexedTracks: source?.count ?? 0 });
      return {
        ...projectProviderSubscriptionStatus(karaFunAccount?.status(), partyTymeAccount?.status()),
        singa: { mode: 'retired', savedTracks: state.versions.filter(version => !version.removedFromLibrary && isSingaSource(version.source)).length },
        dropbox: dropboxCloud?.connectionStatus() ?? { state: 'unavailable', folderSelected: false },
        googleDrive: cloudSource(sources?.['google-drive']),
        ftp: cloudSource(sources?.ftp),
        enabledSources: { ...settings.sourceVisibility, singa: false },
      };
    }
    case 'reports.list':
    case 'reports.tracks':
      if (!showReports) throw new ControlError('unsupported', 'Show reports are unavailable in this profile.');
      return command.operation === 'reports.list' ? showReports.page(command.period, command.page, Date.now())
        : showReports.details(command.reportId, command.page) ?? { found: false };
    case 'update.status':
    case 'update.check':
    case 'update.download': {
      if (!desktopUpdates) throw new ControlError('unsupported', 'Desktop updates are unavailable in this package.');
      if (command.operation === 'update.check') void desktopUpdates.check(true);
      if (command.operation === 'update.download') void desktopUpdates.download();
      return desktopUpdates.status();
    }
  }
}

async function reconcileLocalControl(): Promise<void> {
  if (!settings.localControlEnabled || shuttingDown) {
    if (localControl) { await localControl.stop(); localControl = null; }
    localControlError = ''; return;
  }
  if (localControl?.status().status === 'ready') return;
  if (localControl) { await localControl.stop(); localControl = null; }
  const available = (signal: AbortSignal) => { signal.throwIfAborted(); if (shuttingDown) throw new Error('The host is closing.'); };
  const service = new LocalControlServer({ enabled: true, profileDirectory: app.getPath('userData'), applicationVersion: app.getVersion(), adapter: {
    getState: signal => { available(signal); return state; },
    applyOperation: localControlOperation,
    prepareDesktopUpgrade: prepareControlDesktopUpgrade,
    prepareQuit: prepareControlQuit,
    getEndShowStatus: signal => { available(signal); return lastEndShow; },
    beginEndShow: (request, signal) => {
      available(signal);
      if (!settings.localQueueControlEnabled || !settings.localPlaybackControlEnabled)
        throw new ControlError('unsupported', 'End Show requires both queue and playback control.');
      return beginEndShow(request);
    },
    getQueue: signal => { available(signal); return projectControlQueue(state, settings.rotationMode, Date.now()); },
    getRoom: signal => { available(signal); return projectControlRoom(activeRoomClient().status()); },
    getHomeAssistant: (profileDirectory, includeToken, signal) => {
      available(signal);
      return readControlHomeAssistant(profileDirectory, includeToken, signal);
    },
    applyRoomAction: controlRoomAction,
    getLibrary: (query, signal) => {
      available(signal);
      const filenames = recordingFilenames();
      const saved = searchableVersions(state, { ...settings, recordingFilenames: () => filenames }).filter(version => sourceIsVisible(version, settings.sourceVisibility) && connectedRecordingAvailable(version) &&
        (version.source?.provider !== 'karafun' || karaFunAccountReady(karaFunAccount?.status())) &&
        (version.source?.provider !== 'partytyme' || partyTymeAccount?.status().state === 'connected'));
      return projectControlLibrary(state, saved, query, filenames);
    },
    isQueueControlEnabled: () => settings.localControlEnabled && settings.localQueueControlEnabled && !shuttingDown,
    isPlaybackControlEnabled: () => settings.localControlEnabled && settings.localPlaybackControlEnabled && !shuttingDown,
    applyQueueCommand: (envelope, signal) => { available(signal); return perform(envelope.command, 'host', envelope); },
    getSettings: signal => { available(signal); return settings; },
    applySettingsChange: applyControlSettingsChange,
    getShortcuts: signal => { available(signal); return shortcuts; },
    openSettings: signal => { available(signal); dispatchHostAction('preferences'); },
    openKeybindings: signal => { available(signal); dispatchHostAction('keybindings'); },
  } });
  localControl = service;
  try { await service.start(); localControlError = ''; }
  catch {
    localControlError = 'The local API could not start. Check private app-data permissions or a stale connection file, then retry Save Preferences.';
    try { await service.stop(); if (localControl === service) localControl = null; } catch { /* Keep the authority tracked until shutdown. */ }
    throw new Error(localControlError);
  }
}
let unmutedPlaybackVolume = DEFAULT_SETTINGS.masterVolume;
const playbackMediaCommands = new PlaybackMediaCommands();

function changePlaybackVolume(action: PlaybackVolumeAction): Promise<TransportResult> {
  return settingsUpdates.run(async () => {
    if (shuttingDown || endShowActive()) return { ok: false, error: 'The show is ending.' };
    const current = settings.masterVolume;
    const masterVolume = nextPlaybackVolume(action, current, unmutedPlaybackVolume);
    if (masterVolume !== current) {
      await applyDesktopPreferences({ ...settings, masterVolume });
      if (current > 0) unmutedPlaybackVolume = current;
    }
    return { ok: true };
  }).catch(() => ({ ok: false, error: 'Could not save the playback volume. Try again.' }));
}

function reportPlaybackShortcutResult(result: TransportResult): void {
  if (!result.ok && !result.noticeReported && host && !host.isDestroyed())
    host.webContents.send('host:show-notice', result.error || 'The playback action could not finish.',
      result.preparing ? 'info' : 'error', result.mediaRecovery);
}

async function runHardwarePlaybackAction(action: HardwarePlaybackAction, generation: string | null): Promise<void> {
  if (shuttingDown || endShowActive() || workspaceMenuContext.modal ||
      (state.playback?.generationId ?? null) !== generation) return;
  // A platform play/pause callback can arrive after the key's toggle command.
  if (action === 'play' && state.playback?.status === 'playing' ||
      action === 'pause' && state.playback?.status !== 'playing' ||
      !generation && (action === 'next' || action === 'previous')) return;
  const current = () => !shuttingDown && !endShowActive() && (state.playback?.generationId ?? null) === generation;
  let result: TransportResult;
  if (isPlaybackVolumeAction(action)) result = await changePlaybackVolume(action);
  else if (action === 'stop') result = await executeHostCommand({ type: 'stop' });
  else if (action === 'previous') result = await restartCurrentTrack(generation!);
  else if (action === 'next') result = await executeHostCommand({ type: 'skip', generationId: generation!, confirmed: true });
  else result = await hostPlayPause(current);
  reportPlaybackShortcutResult(result);
}

function dispatchHardwarePlayback(action: HardwarePlaybackAction, source: 'keyboard' | 'windows' | 'session',
  generation = state.playback?.generationId ?? null): void {
  if (!playbackMediaCommands.accept(action, source, performance.now())) return;
  void runHardwarePlaybackAction(action, generation).catch(error => reportPlaybackShortcutResult({
    ok: false, error: error instanceof Error ? error.message : 'The playback action could not finish.',
  }));
}

function installHardwarePlaybackKeys(window: BrowserWindow): void {
  window.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown' || input.control || input.meta || input.alt || input.shift) return;
    const action = playbackHardwareKey(input.key, input.code);
    if (!action) return;
    event.preventDefault();
    if (!input.isAutoRepeat || action === 'volumeUp' || action === 'volumeDown') dispatchHardwarePlayback(action, 'keyboard');
  });
  // Windows media buttons may arrive as WM_APPCOMMAND without a DOM key.
  if (process.platform === 'win32') window.on('app-command', (event, command) => {
    const action = playbackWindowsCommand(command);
    if (!action) return;
    event.preventDefault();
    dispatchHardwarePlayback(action, 'windows');
  });
}

function createHost(): void {
  hostActionsReady = false;
  hostWindowPainted = false;
  host = new BrowserWindow({ width: 1440, height: 900, minWidth: 780, minHeight: 600, title: BOOTH_PRODUCT_NAME, icon: applicationIcon,
    show: !startupSplash,
    webPreferences: { preload, contextIsolation: true, sandbox: true, nodeIntegration: false, webSecurity: true,
      additionalArguments: ['--tpv-host-workspace'],
      zoomMode: 'isolated', zoomFactor: settings.hostZoom / 100 } });
  const window = host;
  restrictWindow(window);
  installHardwarePlaybackKeys(window);
  window.webContents.on('render-process-gone', (_, info) => {
    diagnostics?.record('renderer-exited');
    if (shuttingDown || host !== window || window.isDestroyed()) return;
    saveIncident('renderer', 'Host window exited', info.reason + ' (' + info.exitCode + ')');
    if (Date.now() - hostRecoveryAt > 60000) {
      hostRecoveryAt = Date.now();
      window.webContents.reload();
    }
  });
  window.on('unresponsive', () => {
    if (!shuttingDown && host === window) saveIncident('renderer', 'Host stopped responding', 'The host window did not respond to the operating system.');
  });
  window.once('ready-to-show', () => {
    if (!hostWindowPainted) { hostWindowPainted = true; revealStartupHost(); }
  });
  window.webContents.once('did-finish-load', () => {
    // A hidden Wayland window can finish loading without a paint notification.
    const fallback = setTimeout(() => {
      if (host === window && !window.isDestroyed() && !hostWindowPainted) {
        hostWindowPainted = true;
        revealStartupHost();
      }
    }, 200);
    fallback.unref();
    window.once('closed', () => clearTimeout(fallback));
  });
  const onStartupFailure = () => {
    if (shuttingDown || !startupSplash) return;
    startupSplash.dismiss();
    startupSplash = null;
    dialog.showErrorBox('KaraBooth could not open the workspace', 'Close KaraBooth and relaunch it to try again.');
    app.quit();
  };
  window.webContents.once('render-process-gone', onStartupFailure);
  const fullscreen = new DisplayFullscreen(value => window.setFullScreen(value), () => window.isFullScreen(), () => {
    if (!shuttingDown && !window.isDestroyed()) void dialog.showMessageBox(window, { type: 'warning', message: 'Could not change host fullscreen.' });
  });
  hostFullscreen = fullscreen;
  window.on('enter-full-screen', () => fullscreen.changed(true));
  window.on('leave-full-screen', () => fullscreen.changed(false));
  publishSettings();
  void window.loadFile(join(uiRoot, 'renderer/index.html')).catch(onStartupFailure);
  window.on('closed', () => { fullscreen.close(); hostFullscreen = null; host = null; app.quit(); });
}
let displayCreation: Promise<void> | null = null;
let lastSingerDisplayId: number | null | undefined;
const hostTransport = new HostTransport();
function cancelPendingPlayback(): void { hostTransport.cancel(); for (const check of mediaChecks) check.abort(); }
function singerDisplayPlacementPath(): string { return join(app.getPath('userData'), 'singer-display-placement.json'); }
function rememberSingerDisplay(id: number): void {
  lastSingerDisplayId = id;
  try { writeSingerDisplayId(singerDisplayPlacementPath(), id); }
  catch { console.warn('Could not save singer display placement. The current display is still available.'); }
}
async function createDisplay(automatic = false, hidden = false): Promise<void> {
  if (display && !display.isDestroyed()) {
    if (hidden) return;
    if (!display.isVisible()) {
      const target = host && selectSingerDisplay(screen.getAllDisplays(), host.getBounds(), lastSingerDisplayId);
      if (target) {
        display.setBounds({ ...target.workArea, width: Math.min(1280, target.workArea.width), height: Math.min(800, target.workArea.height) });
        displayId = target.id; displayOutputIds = new Set([target.id]); rememberSingerDisplay(target.id);
      }
    }
    if (automatic) display.showInactive(); else { display.show(); display.focus(); }
    if (settings.singerDisplayFullscreen) displayFullscreen?.set(true);
    return;
  }
  if (displayCreation) { await displayCreation; return createDisplay(automatic, hidden); }
  const creation = createDisplayWindow(automatic, hidden);
  displayCreation = creation;
  try { await creation; } finally { if (displayCreation === creation) displayCreation = null; }
}
async function createDisplayWindow(automatic: boolean, hidden: boolean): Promise<void> {
  if (!host || host.isDestroyed() || shuttingDown) return;
  let selectedId: number | undefined;
  if (automatic) {
    if (lastSingerDisplayId === undefined) lastSingerDisplayId = readSingerDisplayId(singerDisplayPlacementPath());
    selectedId = selectSingerDisplay(screen.getAllDisplays(), host.getBounds(), lastSingerDisplayId)?.id;
    if (selectedId === undefined) throw new Error('No connected screen is available for the singer display. Check your displays and press Play again.');
  } else {
    const monitors = screen.getAllDisplays();
    const primaryId = screen.getPrimaryDisplay().id;
    const buttons = monitors.map((m, i) => `${m.id === primaryId ? 'Primary' : `Display ${i + 1}`} (${m.bounds.width} × ${m.bounds.height})`);
    buttons.push('Cancel');
    const result = await dialog.showMessageBox(host, { type: 'question', title: 'Choose singer display',
      message: 'Choose the display for singers', detail: 'Playback will pause if this display is disconnected.',
      buttons, defaultId: buttons.length - 1, cancelId: buttons.length - 1, noLink: true });
    selectedId = monitors[result.response]?.id;
  }
  if (selectedId === undefined || shuttingDown || !host || host.isDestroyed()) return;
  const target = screen.getAllDisplays().find(m => m.id === selectedId);
  if (!target) {
    if (automatic) throw new Error('The selected screen disconnected. Check your displays and press Play again.');
    await dialog.showMessageBox(host, { type: 'warning', message: 'That display is no longer available. Choose another display.' });
    return;
  }
  displayId = target.id;
  displayOutputIds = new Set([target.id]);
  displayReady = false;
  display = new BrowserWindow({ x: target.workArea.x, y: target.workArea.y,
    width: Math.min(1280, target.workArea.width), height: Math.min(800, target.workArea.height), title: 'Singer Display',
    show: !automatic && !hidden, paintWhenInitiallyHidden: true, backgroundColor: '#000000', icon: applicationIcon,
    webPreferences: { preload, contextIsolation: true, sandbox: true, nodeIntegration: false, webSecurity: true, backgroundThrottling: false } });
  restrictWindow(display);
  const window = display;
  installHardwarePlaybackKeys(window);
  window.on('show', () => { queueDisplay.protectSingerOutput(); refreshApplicationMenu(); });
  window.on('hide', refreshApplicationMenu);
  refreshApplicationMenu();
  rememberSingerDisplay(target.id);
  const fullscreen = new DisplayFullscreen(
    value => { if (window.isDestroyed()) throw new Error('Singer display closed.'); window.setFullScreen(value); },
    () => { if (window.isDestroyed()) throw new Error('Singer display closed.'); return window.isFullScreen(); },
    () => { if (!shuttingDown && host && !host.isDestroyed() && !window.isDestroyed())
      void dialog.showMessageBox(host, { type: 'warning', message: 'Could not change singer display fullscreen',
        detail: 'The singer display is still open. Try again from the Window menu or use the window controls.' }); });
  displayFullscreen = fullscreen;
  // Escape takes precedence over singer shortcuts only during fullscreen or a pending transition.
  window.webContents.on('before-input-event', (event, input) => {
    if (input.type === 'keyDown' && input.key === 'Escape' && fullscreen.exit()) event.preventDefault();
  });
  window.on('enter-full-screen', () => { try { fullscreen.changed(true); queueDisplay.protectSingerOutput(); } catch { /* Window manager rejected the transition. */ } });
  window.on('leave-full-screen', () => { try { fullscreen.changed(false); } catch { /* Window manager rejected the transition. */ } });
  const loseDisplay = () => {
    if (display !== window) return;
    displayReady = false; trackAdjustments.outputLost();
    if (pauseForOutputLoss()) warnDisplayLoss();
    if (!window.isDestroyed()) window.destroy();
  };
  display.webContents.on('render-process-gone', (_, info) => {
    if (display === window && !shuttingDown) saveIncident('renderer', 'Singer output exited', info.reason + ' (' + info.exitCode + ')');
    loseDisplay();
  });
  display.on('move', () => {
    if (display !== window || window.isDestroyed() || displayId === null) return;
    // The window manager can move a window before display-removed arrives.
    if (!screen.getAllDisplays().some(m => m.id === displayId)) { if (window.isVisible()) loseDisplay(); return; }
    const previous = displayId;
    displayId = screen.getDisplayMatching(window.getBounds()).id;
    displayOutputIds.add(displayId);
    if (displayId !== previous) {
      rememberSingerDisplay(displayId);
      queueDisplay.displaysChanged();
    }
  });
  // The singer renderer is also the preview/audio authority. Hiding the window
  // keeps a single player alive instead of duplicating sound in a preview.
  display.on('close', event => {
    if (shuttingDown) return;
    event.preventDefault(); window.hide();
  });
  display.on('closed', () => {
    singerCapture.invalidate(); outputRecovery = null;
    fullscreen.close(); if (displayFullscreen === fullscreen) displayFullscreen = null;
    if (display !== window) return;
    display = null; displayReady = false; trackAdjustments.outputLost(); displayId = null; displayOutputIds.clear(); applauseOutput.clear();
    photoClearId = undefined; photoReview.clearDisplay();
    if (!shuttingDown) refreshApplicationMenu();
    automaticBumper.cancel(); showAdvance.cancel(); bumperOutput?.displayDestroyed(); void bumper?.setOutputAvailable(false).catch(error => { bumperError = String(error); publishBumper(); });
    if (pauseForOutputLoss()) warnDisplayLoss(); publishBumper();
  });
  void window.loadFile(join(uiRoot, 'display/index.html')).catch(loseDisplay);
  if (automatic && !hidden) window.showInactive();
  if (!hidden && settings.singerDisplayFullscreen) fullscreen.set(true);
}
async function ensureSingerDisplayReady(showVisible = true, signal?: AbortSignal): Promise<void> {
  signal?.throwIfAborted();
  await createDisplay(true, !showVisible);
  const window = display;
  const deadline = performance.now() + 8000;
  for (;;) {
    signal?.throwIfAborted();
    if (shuttingDown) throw new Error('The application is closing.');
    if (!window || display !== window || window.isDestroyed()) throw new Error('The singer display closed before it was ready. Press Play to reopen it.');
    if (displayReady) return;
    if (performance.now() >= deadline) throw new Error('The singer display did not become ready. Close it and press Play to retry.');
    await new Promise(resolve => setTimeout(resolve, 50));
  }
}

// Serialize credit checks through audio acknowledgement. Concurrent claps can
// still overlap after they start, while the same singer cannot spend a credit twice.
let stageApplause: { id: string; atMs: number; generation: string } | undefined;
let applauseTurn: Promise<void> = Promise.resolve();
const applauseInFlight = new Map<string, { fingerprint: string; work: Promise<Outcome> }>();
function requestApplause(actor: Actor, commandId: string, showId: string, hostEpoch: string, expectedRevision: number,
  stillAuthorized: () => boolean = () => true): Promise<Outcome> {
  const fingerprint = JSON.stringify([actor.role, actor.id, showId, hostEpoch, expectedRevision]);
  const existing = applauseInFlight.get(commandId);
  if (existing) return existing.fingerprint === fingerprint ? existing.work :
    Promise.resolve({ ok: false, code: 'COMMAND_ID_REUSED', message: 'Command ID was reused with different content', revision: state.revision });
  const envelope = { commandId, showId, hostEpoch, expectedRevision, actor, command: { type: 'applause' as const } };
  const preview = applyCommand(state, envelope, settings, Date.now());
  if (!preview.outcome.ok || state.receipts.some(receipt => receipt.id === commandId)) return Promise.resolve(preview.outcome);
  const generation = captureApplauseGeneration(state.playback);
  const run = async (): Promise<Outcome> => {
    if (shuttingDown || !stillAuthorized()) return { ok: false, code: 'UNAVAILABLE', message: 'Applause is unavailable.', revision: state.revision };
    try {
      await ensureSingerDisplayReady(false);
      if (!stillAuthorized() || state.showId !== showId || state.hostEpoch !== hostEpoch || !settings.applauseEnabled)
        return { ok: false, code: 'UNAVAILABLE', message: 'The show or applause setting changed.', revision: state.revision };
      if (!applauseGenerationUnchanged(generation, state.playback))
        return { ok: false, code: 'STALE_GENERATION', message: 'The song changed before applause started.', revision: state.revision };
      const ready = applyCommand(state, { ...envelope, expectedRevision: state.revision }, settings, Date.now());
      if (!ready.outcome.ok) return ready.outcome;
      await applauseOutput.play(effectiveApplauseVolume(), settings.audioOutputId);
      if (!stillAuthorized() || state.showId !== showId || state.hostEpoch !== hostEpoch || !settings.applauseEnabled)
        return { ok: false, code: 'UNAVAILABLE', message: 'The show or applause setting changed.', revision: state.revision };
      if (!applauseGenerationUnchanged(generation, state.playback))
        return { ok: false, code: 'STALE_GENERATION', message: 'The song changed during applause; no points or credits were recorded.', revision: state.revision };
      const result = applyCommand(state, { ...envelope, expectedRevision: state.revision }, settings, Date.now());
      if (!result.outcome.ok) return result.outcome;
      // Preserve the original request fingerprint for a retry after a lost reply,
      // even if another host action changed the revision while audio was starting.
      const receipt = result.state.receipts.find(item => item.id === commandId);
      const originalReceipt = preview.state.receipts.find(item => item.id === commandId);
      if (!receipt || !originalReceipt) throw new Error('Could not record applause.');
      receipt.fingerprint = originalReceipt.fingerprint;
      store.save(result.state);
      installShowState(result.state);
      writeShowReport(reports => reports.engagement(showId, 'applause', commandId, Date.now()));
      const sender = actor.role === 'singer' ? state.singers.find(singer => singer.id === actor.id)?.name : undefined;
      eventLog?.record('info', 'Show', sender ? '"' + sender + '" sent applause.' : 'Applause played.');
      if (generation) stageApplause = { id: randomUUID(), atMs: Date.now(), generation };
      // Only a committed applause can announce itself on the singer screen.
      if (display && !display.isDestroyed() && displayReady) {
        try { display.webContents.send('display:applause-committed'); }
        catch { /* The committed result survives a display closing. */ }
      }
      try { broadcast(); } catch { /* Committed applause remains recorded. */ }
      return result.outcome;
    } catch (error) {
      return { ok: false, code: 'AUDIO', message: error instanceof Error ? error.message : 'Could not play applause.', revision: state.revision };
    }
  };
  const work = applauseTurn.then(run);
  applauseTurn = work.then(() => {}, () => {});
  applauseInFlight.set(commandId, { fingerprint, work });
  void work.finally(() => applauseInFlight.delete(commandId)).catch(() => {});
  return work;
}

async function requestPhoto(singerId: string, commandId: string, showId: string, hostEpoch: string, expectedRevision: number,
  dataUrl: string, stillAuthorized: () => boolean, onDisplayed: () => void, live?: true): Promise<Outcome> {
  const photoHash = createHash('sha256').update(dataUrl).digest('hex');
  const fingerprint = JSON.stringify([singerId, showId, hostEpoch, expectedRevision, photoHash]);
  const envelope = { commandId, showId, hostEpoch, expectedRevision, actor: { role: 'singer' as const, id: singerId },
    command: { type: 'photo' as const, photoHash } };
  const preview = applyCommand(state, envelope, settings, Date.now());
  if (!preview.outcome.ok || state.receipts.some(receipt => receipt.id === commandId)) return preview.outcome;
  const originalFingerprint = preview.state.receipts.find(item => item.id === commandId)?.fingerprint;
  const singer = state.singers.find(item => item.id === singerId)?.name;
  if (!originalFingerprint || !singer)
    return { ok: false, code: 'PHOTO', message: 'This photo could not be submitted.', revision: state.revision };
  const authorized = () => !shuttingDown && state.showId === showId && state.hostEpoch === hostEpoch && stillAuthorized();
  try {
    const submission: Parameters<DesktopPhotoReview['submit']>[0] = {
      commandId, singerId, singer, dataUrl, fingerprint, authorized,
      present: async (clean, current) => {
        if (live) {
          if (!display || display.isDestroyed() || !displayReady)
            throw new Error('The singer display is closed. Ask the host to open it or send your photo for review.');
        } else await ensureSingerDisplayReady();
        if (!current()) throw new Error('The photo is no longer available for display.');
        const command = { ...envelope, expectedRevision: state.revision };
        const ready = applyCommand(state, command, settings, Date.now());
        if (!ready.outcome.ok) throw new Error(ready.outcome.message);
        await photoOutput.show(clean);
        if (!current()) throw new Error('The photo is no longer available for display.');
        const result = applyCommand(state, { ...command, expectedRevision: state.revision }, settings, Date.now());
        if (!result.outcome.ok) throw new Error(result.outcome.message);
        const receipt = result.state.receipts.find(item => item.id === commandId);
        if (!receipt) throw new Error('Could not record the photo.');
        receipt.fingerprint = originalFingerprint;
        store.save(result.state);
        installShowState(result.state);
        try { onDisplayed(); } catch { /* The display and award are already committed. */ }
        writeShowReport(reports => reports.engagement(showId, 'photo', commandId, Date.now()));
        eventLog?.record('info', 'Show', live ? 'A live photo appeared on the singer display.' : 'A reviewed photo appeared on the singer display.');
        try { broadcast(); } catch { /* The photo award is already committed. */ }
      },
    };
    if (live) await photoReview.showLive(submission, normalizeGuestPhoto);
    else photoReview.submit(submission, normalizeGuestPhoto);
    return { ok: true, revision: state.revision };
  } catch (error) {
    return { ok: false, code: 'PHOTO', message: error instanceof Error ? error.message : 'Could not submit the photo.', revision: state.revision };
  }
}
function hostPlayPause(authorized = () => true): Promise<TransportResult> {
  if (singaRecording(state, state.playback?.requestId)) return Promise.resolve({ ok: false, error: 'Resolve the interrupted Singa turn using the local recovery controls.' });
  queuedVideoStart = null;
  showAdvance.cancel(); automaticBumper.cancel(); startupBumperPending = false; autoStageSuspended = false;
  const recoveryIntent = outputRecovery ? { ...outputRecovery } : null;
  const playbackIntent = state.playback ? { ...state.playback } : null;
  return hostTransport.run('playPause', async transportCurrent => {
    const current = () => authorized() && transportCurrent();
    if (!current()) return { ok: false, error: 'Playback was cancelled.' };
    if (shuttingDown) return { ok: false, error: 'The application is closing.' };
    if (playbackTimeline.snapshot().seeking) return { ok: false, error: 'Wait for the current seek to finish.' };
    if (playbackIntent?.status === 'playing') {
      if (state.playback?.generationId !== playbackIntent.generationId) return { ok: false, error: 'The active song changed. Review the player and try again.' };
      return state.playback.status === 'paused' ? { ok: true } : executeHostCommand({ type: 'pause' }, true);
    }
    if (state.playback?.status === 'playing') return { ok: true };
    if (!state.playback && !state.stagedRequestId) {
      const staged = await executeHostCommand({ type: 'stage' }, true);
      if (!staged.ok) return staged;
      if (!current()) return { ok: false, error: 'Playback was cancelled.' };
    }
    const generation = state.playback?.generationId ?? null;
    const stagedId = state.stagedRequestId;
    const startIntent = generation ? null : startIntentFence.capture(state, settings, Date.now());
    const policyError = startPolicyError(state, { type: generation ? 'resume' : 'start' }, stagedId, settings);
    if (policyError) return { ok: false, error: policyError };
    await ensureSingerDisplayReady();
    if (!current()) return { ok: false, error: 'Playback was cancelled.' };
    if (generation ? state.playback?.generationId !== generation || state.playback.status !== 'paused' : !startIntentFence.current(state, settings, Date.now(), startIntent))
      return { ok: false, error: 'The selected track changed while opening the player. Review the queue and press Play again.' };
    if (generation) return executeHostCommand({ type: 'resume' }, true, recoveryIntent, undefined, current);
    let requestId = stagedId;
    const attempts = state.requests.filter(request => request.status === 'accepted' || request.status === 'staged').length;
    for (let remaining = attempts; requestId && remaining > 0; remaining--) {
      const result = await executeHostCommand({ type: 'start', generationId: randomUUID() }, true, recoveryIntent, undefined, current);
      if (!current() || !result.recordingFailed || result.preparing) return result;
      const deferred = deferStagedPlayback(requestId);
      if (!deferred) return result;
      reportQueuedStartProblem(result.error || 'Could not prepare this recording.', undefined, result.mediaRecovery, requestId, true);
      if (deferred === 'held') return { ...result, noticeReported: true };
      requestId = state.stagedRequestId;
      if (!requestId) {
        showAdvance.arm();
        return { ok: false, preparing: true, noticeReported: true };
      }
    }
    return { ok: false, error: 'Press Play to start another queued song.', noticeReported: true };
  });
}
function finishSingaTurn(input: unknown): SingaResult {
  if (shuttingDown || playbackTransition || hostTransport.busy())
    return { ok: false, error: 'Wait for the current player operation.' };
  const command = singaFinishCommand(state, input);
  if (!command) return { ok: false, error: 'This Singa turn is no longer active.' };
  const generation = state.playback?.generationId;
  const request = state.requests.find(item => item.id === state.playback?.requestId);
  const version = singaRecording(state, request?.id);
  const showId = state.showId;
  const result = perform(command, command.type === 'complete' ? 'engine' : 'host', undefined, true);
  if (result.ok && command.type === 'complete' && generation && request && version) {
    writeShowReport(reports => reports.recordExternalCompletion(showId, {
      generation, version, singerIds: performerIds(request),
    }, Date.now()));
  }
  // The local host has explicitly confirmed the external player is silent.
  if (result.ok && generation && command.type !== 'stop') void automaticBumper.acknowledge(generation);
  return result.ok ? { ok: true } : { ok: false, error: result.message };
}

function hostPlayNow(versionId: string): Promise<TransportResult> {
  if (singaRecording(state, state.playback?.requestId) || isSingaSource(state.versions.find(item => item.id === versionId)?.source))
    return Promise.resolve({ ok: false, error: 'Finish the interrupted Singa turn or choose another song. Singa browser turns have been retired.' });
  if (shuttingDown || playbackTransition || hostTransport.busy() || playbackTimeline.snapshot().seeking)
    return Promise.resolve({ ok: false, error: 'Wait for the current playback action to finish.' });
  if (!isVersionAllowed(state, versionId, settings)) return Promise.resolve({ ok: false, error: 'The song is unavailable under the current show policy.' });
  if (isVersionSuperseded(state.versions, versionId, { recordingFilenames })) return Promise.resolve({ ok: false, error: SUPERSEDED_RECORDING });
  if (!queueMediaReady(versionId)) {
    const version = state.versions.find(item => item.id === versionId);
    return Promise.resolve(fileProblem(versionId, version?.source?.provider === 'dropbox'
      ? 'Connect Dropbox and choose this recording’s folder in My Sources.' : 'The saved song file is unavailable.'));
  }
  showAdvance.cancel(); automaticBumper.cancel(); startupBumperPending = false;
  const show = state.showId, epoch = state.hostEpoch, interrupted = state.playback?.generationId;
  return hostTransport.run('playNow', async current => {
    const stillCurrent = () => current() && !shuttingDown && state.showId === show && state.hostEpoch === epoch && state.playback?.generationId === interrupted;
    await ensureSingerDisplayReady();
    if (!stillCurrent()) return { ok: false, error: 'Playback was cancelled.' };
    return executeHostCommand({ type: 'playNow', versionId, requestId: randomUUID(), generationId: randomUUID() }, true, null, undefined, stillCurrent);
  });
}
let latestLibraryPlayIntent = 0;
async function hostPlayLibrarySong(input: unknown): Promise<TransportResult & { notice?: string; versionId?: string }> {
  if (shuttingDown || restorePending || restoreRequest || playbackTransition || hostTransport.busy() || playbackTimeline.snapshot().seeking)
    return { ok: false, error: 'Wait for the current show or playback action to finish.' };
  const intent = ++latestLibraryPlayIntent;
  try {
    let version: Version | undefined;
    if (shortString(input)) version = state.versions.find(item => item.id === input);
    else {
      const selection = resolveDiscoveredLibraryVersion(input);
      version = selection.version;
      const localId = preferExactLocalRecording(version, state);
      if (localId) return hostPlayNow(localId);
      if (selection.added) {
        store.save(selection.added);
        installShowState(selection.added);
        try { broadcast(); } catch { /* The library recording has already been saved. */ }
      }
    }
    if (!version || !isVersionAllowed(state, version.id, settings))
      return { ok: false, error: 'The song is unavailable under the current show policy.' };
    if (isVersionSuperseded(state.versions, version.id, { recordingFilenames })) return { ok: false, error: SUPERSEDED_RECORDING };
    if (shortString(input)) {
      const localId = preferExactLocalRecording(version, state);
      if (localId) return hostPlayNow(localId);
    }
    if (queueMediaReady(version.id) || !version.source || version.source.provider === 'dropbox' || isManagedLibrarySource(version.source))
      return hostPlayNow(version.id);
    const source = version.source.provider;
    let prepared: Promise<void>;
    if (source === 'youtube') {
      if (!queuedDownloads.enqueue(version.id)) return fileProblem(version.id, 'The video is unavailable. Retry the download before playing.');
      prepared = queuedDownloads.idle();
    }
    else if (source === 'karafun') { karaFunHost.retry(version.id); prepared = karaFunHost.waitForPreparation(); }
    else if (source === 'partytyme') { partyTymeHost.retry(version.id); prepared = partyTymeHost.waitForPreparation(); }
    else return { ok: false, error: 'Playback is not connected for this service.' };
    // Honor a quick, explicit Play Now when the stage is idle. Delayed work or
    // work during another performance only prepares media, so it can never cut
    // into a singer's track or play after the host has moved on.
    const baseline = state;
    if (!baseline.playback) {
      const playbackCurrent = hostTransport.capture(), visibilityRevision = sourceVisibilityRevision;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const ready = await Promise.race([prepared.then(() => true), new Promise<boolean>(resolve => { timer = setTimeout(() => resolve(false), 3000); })])
        .finally(() => clearTimeout(timer));
      if (shuttingDown || restorePending || restoreRequest || state !== baseline || intent !== latestLibraryPlayIntent ||
          !playbackCurrent() || visibilityRevision !== sourceVisibilityRevision)
        return { ok: true, versionId: version.id, notice: 'Song saved to the library. Choose Play Song Now again to start it.' };
      if (ready) {
        if (queueMediaReady(version.id)) return hostPlayNow(version.id);
        const sourceProblem = queuedSourceProblem(version);
        if (sourceProblem) return { ...sourceProblem, versionId: version.id };
        const failure = (source === 'karafun' ? karaFunHost.status() : source === 'partytyme' ? partyTymeHost.status() : [])
          .find(item => item.versionId === version.id && item.phase === 'failed');
        if (failure?.message) return { ...fileProblem(version.id, failure.message), versionId: version.id };
        return { ...fileProblem(version.id, 'This song could not be prepared.'), versionId: version.id };
      }
    }
    return { ok: true, versionId: version.id, notice: 'Preparing this song. Choose Play Song Now again when it is ready.' };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : 'The song could not be prepared.' };
  }
}
function restartCurrentTrack(expectedGeneration?: string): Promise<TransportResult> {
  if (singaRecording(state, state.playback?.requestId)) return Promise.resolve({ ok: false, error: 'Resolve the interrupted Singa turn using the local recovery controls.' });
  const recoveryIntent = outputRecovery ? { ...outputRecovery } : null;
  return hostTransport.run('restart', async current => {
    if (shuttingDown || playbackTransition || !displayReady || !display || display.isDestroyed()) return { ok: false, error: 'The singer player is not ready. Open it and resume the song before restarting.' };
    const generation = state.playback?.generationId;
    if (!generation) return { ok: false, error: 'There is no active song to restart.' };
    if (expectedGeneration && generation !== expectedGeneration) return { ok: false, error: 'The active song changed. Review the player before restarting.' };
    queuedVideoStart = null;
    timelineState();
    const result = await playbackTimeline.seek({ generation, position: 0 });
    if (!current()) return { ok: false, error: 'Playback was cancelled.' };
    if (!result.ok) return result;
    if (state.playback?.generationId !== generation) return { ok: false, error: 'The active song changed. Review the player before restarting.' };
    return state.playback.status === 'paused' ? executeHostCommand({ type: 'resume' }, true, recoveryIntent, undefined, current) : { ok: true };
  });
}
function isRecord(x: unknown): x is Record<string, unknown> { return !!x && typeof x === 'object' && !Array.isArray(x); }
function shortString(x: unknown): x is string { return typeof x === 'string' && x.trim().length > 0 && x.length <= 500; }
function validateCommand(value: unknown): Command | null {
  if (!isRecord(value) || typeof value.type !== 'string') return null;
  switch (value.type) {
    case 'setPolicy': {
      const policy = parseHostPolicy(value.policy);
      return policy ? { type: 'setPolicy', policy } : null;
    }
    case 'editVersion': {
      const hostAnnotations = parseHostSongAnnotations(value.hostAnnotations);
      return shortString(value.id) && shortString(value.title) && typeof value.artist === 'string' && value.artist.length <= 500 &&
        (value.isDuet === undefined || typeof value.isDuet === 'boolean') &&
        (value.hostAnnotations === undefined || !!hostAnnotations)
        ? { type: 'editVersion', id: value.id, title: value.title, artist: value.artist, ...(value.isDuet !== undefined ? { isDuet: value.isDuet as boolean } : {}),
          ...(hostAnnotations ? { hostAnnotations } : {}) } : null;
    }
    case 'addSinger':
      return isRecord(value.singer) && shortString(value.singer.id) && shortString(value.singer.name) ? { type: 'addSinger', singer: { id: value.singer.id, name: value.singer.name } } : null;
    case 'renameSinger':
      return shortString(value.singerId) && shortString(value.name) ? { type: 'renameSinger', singerId: value.singerId, name: value.name } : null;
    case 'removeSinger':
      return shortString(value.singerId) ? { type: 'removeSinger', singerId: value.singerId } : null;
    case 'deleteSinger':
      return shortString(value.singerId) ? { type: 'deleteSinger', singerId: value.singerId } : null;
    case 'request':
    case 'editRequest': {
      const { requestId, singerId, versionId, coSingerId, additionalSingerIds } = value;
      if (value.adjustments !== undefined && (value.type !== 'request' || !isSingerRequestAdjustments(value.adjustments))) return null;
      if (!shortString(requestId) || !(singerId === null || shortString(singerId)) || !shortString(versionId) ||
          !(coSingerId === undefined || coSingerId === null || shortString(coSingerId)) ||
          !(additionalSingerIds === undefined || coSingerId === undefined && validAdditionalSingers(additionalSingerIds, shortString))) return null;
      return { type: value.type, requestId, singerId, versionId, ...(value.adjustments ? { adjustments: value.adjustments } : {}), ...(coSingerId === undefined ? {} : { coSingerId }),
        ...(additionalSingerIds === undefined ? {} : { additionalSingerIds }) };
    }
    case 'accept': return shortString(value.requestId) ? { type: 'accept', requestId: value.requestId } : null;
    case 'removeRequest': return shortString(value.requestId) ? { type: 'removeRequest', requestId: value.requestId } : null;
    case 'holdSinger': return shortString(value.singerId) ? { type: 'holdSinger', singerId: value.singerId } : null;
    case 'setSingerAvailability': return shortString(value.singerId) && Number.isInteger(value.minutes) && (value.minutes as number) >= 0 && (value.minutes as number) <= 60 && (value.releaseStaged === undefined || typeof value.releaseStaged === 'boolean') ? { type: 'setSingerAvailability', singerId: value.singerId, minutes: value.minutes as number, releaseStaged: value.releaseStaged as boolean | undefined } : null;
    case 'moveRequest': return shortString(value.requestId) && (value.beforeRequestId === null || shortString(value.beforeRequestId)) ? { type: 'moveRequest', requestId: value.requestId, beforeRequestId: value.beforeRequestId } : null;
    case 'resetQueueOrder': return { type: 'resetQueueOrder' };
    case 'promoteRequest': return shortString(value.requestId) ? { type: 'promoteRequest', requestId: value.requestId } : null;
    case 'rejectRequest': return shortString(value.requestId) ? { type: 'rejectRequest', requestId: value.requestId } : null;
    case 'start': return { type: 'start', generationId: randomUUID() };
    case 'skip': return shortString(value.generationId) && value.confirmed === true ? { type: 'skip', generationId: value.generationId, confirmed: true } : null;
    case 'stage': case 'release': case 'pause': case 'resume': case 'stop': return { type: value.type };
    default: return null;
  }
}
type PlaybackCommand = Extract<Command, { type: 'start' | 'resume' | 'playNow' }>;
function playbackSelection(command: PlaybackCommand): { requestId: string | null | undefined; versionId: string | undefined } {
  if (command.type === 'playNow') return { requestId: command.requestId, versionId: command.versionId };
  const requestId = command.type === 'start' ? state.stagedRequestId : state.playback?.requestId;
  return { requestId, versionId: state.requests.find(request => request.id === requestId)?.versionId };
}
function recoveryForMedia(versionId: string | undefined): MediaRecovery | undefined {
  const version = state.versions.find(item => item.id === versionId && !item.removedFromLibrary);
  if (!version) return;
  const provider = version.source?.provider;
  const media = store.media(version.id);
  const filename = media?.path.split(/[\\/]/).pop();
  const recording = { versionId: version.id, ...(filename ? { filename } : {}) };
  if (provider === 'youtube') return { kind: 'retry-download', ...recording };
  if (provider === 'karafun' || provider === 'partytyme' || provider === 'dropbox' || isManagedLibraryProvider(provider)) return { kind: 'sources', ...recording };
  if (!provider && media) return { kind: 'relink', ...recording };
}

function fileProblem(versionId: string | undefined, error: string): TransportResult {
  const mediaRecovery = recoveryForMedia(versionId);
  return { ok: false, error, ...(mediaRecovery ? { mediaRecovery } : {}) };
}
function recordingFileProblem(versionId: string | undefined, error: string): TransportResult {
  return { ...fileProblem(versionId, error), recordingFailed: true };
}

/** An unavailable provider affects this turn; a connection already in progress is still preparing. */
function queuedSourceProblem(version: Version): TransportResult | null {
  const provider = version.source?.provider;
  if (provider === 'karafun' || provider === 'partytyme') {
    const account = provider === 'karafun' ? karaFunAccount?.status() : partyTymeAccount?.status();
    const name = provider === 'karafun' ? 'KaraFun' : 'Party Tyme';
    if (account?.state === 'connecting') return { ok: false, preparing: true, error: `Connecting to ${name}.` };
    if (provider === 'karafun' && !karaFunAccountReady(account)) return recordingFileProblem(version.id,
      account?.message ?? 'Sign in to KaraFun in Sources before playing this recording.');
    if (account?.state !== 'connected') return recordingFileProblem(version.id, `Sign in to ${name} in Sources before playing this recording.`);
    if (provider === 'partytyme' && !partyTymeAccount?.status().premium)
      return recordingFileProblem(version.id, 'Connect Party Tyme Premium in Sources before playing this recording.');
  }
  if (!connectedRecordingAvailable(version)) return recordingFileProblem(version.id, provider === 'dropbox'
    ? 'Connect Dropbox and choose this recording’s folder in My Sources.' : 'Reconnect this recording’s source in My Sources.');
  return null;
}

function saveRevisedLocalFile(version: Version, media: StoredMedia, checked: { fingerprint: string; identity: MediaIdentity }): StoredMedia | undefined {
  if (extname(media.path).toLowerCase() !== '.mp4' ||
      !state.versions.some(item => item.id === version.id && !item.source && !item.removedFromLibrary) ||
      !cachedVideoIdentityMatches(media.path, checked.identity)) return;
  const dropbox = media.dropbox ? { size: checked.identity.size, mtimeMs: Math.trunc(checked.identity.mtimeMs) } : undefined;
  const next: ShowState = { ...state, revision: state.revision + 1,
    versions: state.versions.map(item => item.id === version.id ? { ...item, rating: 'unrated' } : item) };
  if (!store.refreshSavedMedia(next, media, checked.fingerprint, dropbox)) return;
  installShowState(next);
  const active = state.playback;
  if (active && state.requests.some(request => request.id === active.requestId && request.versionId === version.id)) {
    verifiedPlayback = null;
    refreshedPlaybackFile = { generation: active.generationId, query: `?revision=${randomUUID()}` };
  }
  eventLog?.record('info', 'Library', `Updated the saved video for “${version.title}”.`);
  return { ...media, fingerprint: checked.fingerprint, ...(dropbox ? { dropbox } : {}) };
}

function playbackBlocker(command: PlaybackCommand): TransportResult | null {
  if (youtubeAudioGate.playbackBlocked()) return { ok: false, error: 'Close the YouTube player before starting or resuming karaoke.' };
  if (youtubeAudioGate.bumperStartPending()) return { ok: false, error: 'Wait for bumper music to finish starting before starting karaoke.' };
  const remaining = remainingPauseSeconds(state, Date.now());
  if (command.type === 'start' && remaining) return { ok: false, error: `Wait ${remaining} seconds before starting the next song.` };
  if (!display || display.isDestroyed() || !displayReady) return { ok: false, error: 'Open the singer display before starting or resuming.' };
  const { versionId } = playbackSelection(command);
  const version = state.versions.find(item => item.id === versionId);
  const streaming = version?.source;
  const media = versionId && playbackMedia(versionId);
  const cloud = streaming?.provider === 'dropbox' || isManagedLibrarySource(streaming);
  if (cloud && command.type === 'resume' && media && existsSync(media.path)) return null;
  const unavailable = version && queuedSourceProblem(version);
  if (unavailable) return unavailable;
  if (cloud) return null;
  if (streaming?.provider === 'youtube' && !media) return null;
  if (!media || streaming && !existsSync(media.path)) return recordingFileProblem(versionId, 'The saved song file could not be found.');
  return null;
}
function playbackPolicyError(command: Command, requestId?: string | null): string | null {
  if (command.type === 'playNow')
    return isVersionAllowed(state, command.versionId, settings) ? null : 'The song is unavailable under the current show policy.';
  return startPolicyError(state, command, requestId, settings);
}
async function localQueueMediaError(versionId: string): Promise<TransportResult | null> {
  const version = state.versions.find(item => item.id === versionId);
  if (version && !connectedRecordingAvailable(version)) return { ok: false, error: 'Reconnect this recording’s source in My Sources.' };
  if (!version || version.source) return null;
  const media = store.media(versionId);
  const reason = media ? await withMediaProgress(() => inspectMediaLocation(media.path), new AbortController().signal)
    .catch(() => 'invalid') : 'missing';
  if (shuttingDown) return { ok: false, error: 'The application is closing.' };
  if (store.media(versionId)?.path !== media?.path) return { ok: false, error: 'The song link changed. Try adding it again.' };
  return reason === 'missing' || reason === 'invalid' ? fileProblem(versionId, 'The saved song file is unavailable.') : null;
}
async function executeHostCommand(command: Command, transportOwned = false, observedRecovery?: { generation: string; revision: number } | null, automaticCurrent?: () => boolean, transportCurrent?: () => boolean): Promise<TransportResult> {
  if (endShowActive()) return { ok: false, error: 'Wait for End Show to finish.' };
  const sourceBlock = singaTransportError(state, command);
  if (sourceBlock) return { ok: false, error: sourceBlock };
  // Invalidate delayed work at the host's intent, including while an async file
  // check is busy, so Stop can never be followed by a late automatic start.
  if (!automaticCurrent && ['pause', 'stop', 'release', 'start', 'resume', 'playNow'].includes(command.type)) {
    queuedVideoStart = null; showAdvance.cancel(); automaticBumper.cancel(); startupBumperPending = false;
  }
  if (['pause', 'stop', 'release'].includes(command.type)) cancelPendingPlayback();
  const intentCurrent = transportCurrent ?? hostTransport.capture();
  const startIntent = command.type === 'start' ? startIntentFence.capture(state, settings, Date.now()) : null;
  const current = () => intentCurrent() && (!automaticCurrent || automaticCurrent()) && (command.type !== 'start' || startIntentFence.current(state, settings, Date.now(), startIntent));
  const plays = command.type === 'start' || command.type === 'resume' || command.type === 'playNow';
  if (plays && !current()) return { ok: false, error: 'Playback was cancelled.' };
  if (plays && cacheTrashPath) {
    const { versionId } = playbackSelection(command);
    const media = versionId && store.media(versionId);
    if (media && mediaIsBeingTrashed(media.path)) return { ok: false, error: 'Wait for the cache cleanup, then prepare this song again.' };
  }
  if (command.type === 'stop' && !state.playback) {
    localShowPresence?.stopShow();
    try { await bumper?.stop(); publishBumper(); return { ok: true }; }
    catch { return { ok: false, error: 'Bumper audio did not confirm stopping. Check the audio output.' }; }
  }
  const recoveryAtIntent = observedRecovery === undefined ? command.type === 'resume' && outputRecovery ? { ...outputRecovery } : null : observedRecovery;
  if ((playbackTransition || hostTransport.busy() && !transportOwned) && (plays || ['skip', 'stage', 'release'].includes(command.type)))
    return { ok: false, error: 'Wait for the current playback transition to finish.' };
  const initialPolicyError = playbackPolicyError(command);
  if (initialPolicyError) return { ok: false, error: initialPolicyError };
  if (command.type === 'request' || command.type === 'editRequest') {
    const existing = command.type === 'editRequest' && state.requests.find(request => request.id === command.requestId)?.versionId;
    if (existing !== command.versionId && isVersionSuperseded(state.versions, command.versionId, { recordingFilenames }))
      return { ok: false, error: SUPERSEDED_RECORDING };
    const { showId, hostEpoch } = state;
    const error = await localQueueMediaError(command.versionId);
    if (state.showId !== showId || state.hostEpoch !== hostEpoch) return { ok: false, error: 'The show changed. Add the song again in the current show.' };
    if (error) return error;
  }
  if (command.type === 'start' || command.type === 'resume') {
    const requestId = command.type === 'start' ? state.stagedRequestId : state.playback?.requestId;
    const version = state.versions.find(item => item.id === state.requests.find(request => request.id === requestId)?.versionId);
    if (version?.source?.provider === 'partytyme' && (!store.media(version.id) || !existsSync(store.media(version.id)!.path))) {
      const unavailable = queuedSourceProblem(version);
      if (unavailable) return unavailable;
      try { partyTymeHost.retry(version.id); return { ok: false, preparing: true, error: 'Preparing the Party Tyme video. Press Play when it’s ready.' }; }
      catch(error){return{ok:false,error:error instanceof Error?error.message:'Connect Party Tyme in Sources.'};}
    }
    if (version?.source?.provider === 'karafun' && !store.media(version.id)) {
      const unavailable = queuedSourceProblem(version);
      if (unavailable) return unavailable;
      try { karaFunHost.retry(version.id); return { ok: false, preparing: true, error: 'Preparing KaraFun audio. Press Play when it’s ready.' }; }
      catch (error) { return { ok: false, error: error instanceof Error ? error.message : 'Sign in to KaraFun in Sources.' }; }
    }
    if (version?.source?.provider === 'youtube' && !store.media(version.id)) {
      try {
        if (!queuedDownloads.enqueue(version.id)) return fileProblem(version.id, 'The video is unavailable. Retry the download before playing.');
        return { ok: false, preparing: true, error: 'Preparing the video. Press Play when it’s ready.' };
      } catch (error) { return { ok: false, error: error instanceof Error ? error.message : 'Could not download this video.' }; }
    }
  }
  if (plays) {
    const initial = playbackBlocker(command);
    if (initial) return initial;
    automaticBumper.cancel();
    const wasIntermission = intermissionQueueVisible();
    playbackTransition = true; publishBumper();
    if (wasIntermission) publishDisplay();
    let revisedFile = false;
    try {
      const { requestId, versionId } = playbackSelection(command);
      let media = versionId && playbackMedia(versionId);
      const version = state.versions.find(version => version.id === versionId);
      const source = version?.source;
      const managedSource = isManagedLibrarySource(source) ? source : undefined;
      const recording = cloudRecording(version);
      let preparedCloud: PreparedCloudMedia | undefined;
      if (recording?.source.provider === 'ftp' && clearingTransferCache)
        return { ok: false, preparing: true, error: 'Wait for the remote video cache to finish clearing.' };
      if (recording && (command.type !== 'resume' || !media || !existsSync(media.path))) {
        const download = new AbortController();
        mediaChecks.add(download);
        try {
          preparedCloud = await queuedCloudMedia.forPlayback(recording, download.signal);
          if (!await mediaIdentityMatches(preparedCloud.media.path, preparedCloud.identity))
            preparedCloud = await queuedCloudMedia.forPlayback(recording, download.signal, true);
          if (!current()) return { ok: false, error: 'Playback was cancelled.' };
          media = preparedCloud.media;
        } catch (error) {
          if (!current() || download.signal.aborted) return { ok: false, error: 'Playback was cancelled.' };
          return (version && queuedSourceProblem(version)) ?? recordingFileProblem(versionId, cloudPreparationError(error));
        } finally { mediaChecks.delete(download); }
      }
      if (!media) return recordingFileProblem(versionId, 'The song has no playable file linked.');
      const kit = kitRecording(version);
      let preparedKit: KitPlayback | undefined;
      if (version?.localFormat === 'tpvkit') {
        if (!kit) return recordingFileProblem(versionId, 'The saved TPV Kit is unavailable. Relink the file.');
        const kitPath = media.path;
        const checkKit = new AbortController(); mediaChecks.add(checkKit);
        try {
          const pinned = command.type === 'resume' && currentNativeTpvKit();
          preparedKit = pinned || await queuedTpvKits.forPlayback(kit, checkKit.signal);
          preparingTpvKit = preparedKit.media;
          retainPreparedKits();
          const valid = async (value: KitPlayback) => {
            const assets = [...value.media.stems, ...(value.media.backdrop ? [value.media.backdrop] : [])];
            return await mediaIdentityMatches(kitPath, value.media.source.identity) &&
              (await Promise.all(assets.map(asset => mediaIdentityMatches(asset.path, asset.identity)))).every(Boolean);
          };
          if (!await valid(preparedKit)) {
            if (pinned) return recordingFileProblem(versionId, 'The playing TPV Kit changed. Stop playback, then relink or prepare it again.');
            queuedTpvKits.invalidate(kit);
            preparingTpvKit = undefined;
            retainPreparedKits();
            preparedKit = await queuedTpvKits.forPlayback(kit, checkKit.signal, true);
            preparingTpvKit = preparedKit.media;
            retainPreparedKits();
            if (!await valid(preparedKit)) return recordingFileProblem(versionId, 'The TPV Kit changed during preparation. Reimport or relink it.');
          }
          if (!current() || checkKit.signal.aborted) return { ok: false, error: 'Playback was cancelled.' };
        } catch (error) {
          if (!current() || checkKit.signal.aborted) return { ok: false, error: 'Playback was cancelled.' };
          return recordingFileProblem(versionId, kitPreparationError(error));
        } finally { mediaChecks.delete(checkKit); }
      }
      const nativeVersion = version?.source?.provider === 'karafun';
      const nativeRevision = karaFunAccount.revision();
      const pinned = command.type === 'resume' && activeKaraFun && activeKaraFun.generation === state.playback?.generationId &&
        activeKaraFun.versionId === versionId ? activeKaraFun.media : undefined;
      const partyVersion = version?.source?.provider === 'partytyme';
      const partyRevision = partyTymeAccount.revision();
      let nativeMedia: Awaited<ReturnType<KaraFunHost['authorizeStart']>> | null = null;
      let partyMedia: Awaited<ReturnType<PartyTymeHost['authorizeStart']>> | null = null;
      try {
        if (nativeVersion) nativeMedia = await karaFunHost.authorizeStart(versionId!, pinned);
        if (partyVersion) partyMedia = await partyTymeHost.authorizeStart(versionId!);
      } catch (error) {
        if (!current()) return { ok: false, error: 'Playback was cancelled.' };
        if (error instanceof PlaybackPreparationPending) throw error;
        return (version && queuedSourceProblem(version)) ?? recordingFileProblem(versionId,
          error instanceof Error ? error.message : 'This provider could not authorize the recording. Try again in Sources.');
      }
      if (!current()) return { ok: false, error: 'Playback was cancelled.' };
      // Authorization may have verified and installed a newer protected cache
      // entry. Check the actual authorized recording before hashing it.
      if (nativeMedia && versionId) {
        const authorized = store.media(versionId);
        if (!authorized || authorized.path !== nativeMedia.path || authorized.fingerprint !== nativeMedia.fingerprint)
          return recordingFileProblem(versionId, 'The KaraFun recording changed while authorizing playback. Retry preparation in Sources.');
        media = authorized;
      }
      const check = new AbortController(); mediaChecks.add(check);
      let sourceIdentity: MediaIdentity;
      let preparedCdg: CdgSong | undefined;
      try {
        if (preparedKit) sourceIdentity = preparedKit.media.source.identity;
        else if (preparedCloud) sourceIdentity = preparedCloud.identity;
        else if (version?.localFormat === 'cdg') {
          const { path, fingerprint } = media, pinnedCdg = command.type === 'resume' ? currentCdg() : null;
          preparedCdg = pinnedCdg && await cdgSourceMatches(pinnedCdg.song) ? pinnedCdg.song
            : await withMediaProgress((signal, progress) => readCdgSong(path, signal, progress), check.signal);
          if (!current()) return { ok: false, error: 'Playback was cancelled.' };
          if (preparedCdg.fingerprint !== fingerprint)
            return recordingFileProblem(versionId, 'The saved song files have changed since they were added. Relink the song to use the current files.');
          sourceIdentity = preparedCdg.identity;
        }
        else if (command.type === 'resume' && state.playback && verifiedPlayback?.generation === state.playback.generationId &&
            verifiedPlayback.id === media.id && verifiedPlayback.path === media.path && verifiedPlayback.fingerprint === media.fingerprint &&
            await mediaIdentityMatches(media.path, verifiedPlayback.identity)) sourceIdentity = verifiedPlayback.identity;
        else {
          const path = media.path;
          let indexedDropbox = !!media.dropbox && !media.fingerprint;
          const checked = indexedDropbox && media.dropbox
            ? await fingerprintDropboxPlayback(path, media.dropbox, check.signal).catch(error => {
              if (!(error instanceof DropboxMediaChanged) || !version || version.source) throw error;
              indexedDropbox = false;
              return fingerprintPlaybackMedia(path, check.signal);
            })
            : await fingerprintPlaybackMedia(path, check.signal);
          if (!current()) return { ok: false, error: 'Playback was cancelled.' };
          if (indexedDropbox) {
            if (!cachedVideoIdentityMatches(media.path, checked.identity) || !store.bindDropboxFingerprint(media, checked.fingerprint))
              return recordingFileProblem(versionId, 'The Dropbox link changed while preparing the video. Try again.');
            media = { ...media, fingerprint: checked.fingerprint };
          } else if (managedSource && !media.fingerprint) {
            media = { ...media, fingerprint: checked.fingerprint };
          } else if (checked.fingerprint !== media.fingerprint) {
            if (!version || version.source) return recordingFileProblem(versionId, 'The saved song file has changed since it was added.');
            const completeVideo = await withMediaProgress(() => hasMp4MediaBoxes(path, checked.identity), check.signal);
            if (!current()) return { ok: false, error: 'Playback was cancelled.' };
            if (!completeVideo) return recordingFileProblem(versionId, 'The updated file is not a complete MP4. Wait for the export or sync to finish and try again.');
            const refreshed = saveRevisedLocalFile(version, media, checked);
            if (!refreshed) return recordingFileProblem(versionId, 'The video changed while preparing it. Wait for the update to finish and try again.');
            media = refreshed;
            revisedFile = true;
            if (!isVersionAllowed(state, version.id, settings)) {
              return { ok: false, error: 'The newer video is saved. Review its content rating before playing it in this show.' };
            }
          }
          sourceIdentity = checked.identity;
        }
        // Check the container before committing a staged turn. Once a
        // generation starts, decoder errors are handled by the display.
        if (command.type === 'start' && !nativeVersion && !revisedFile && extname(media.path).toLowerCase() === '.mp4') {
          const path = media.path;
          const complete = await withMediaProgress(() => hasMp4MediaBoxes(path, sourceIdentity), check.signal);
          if (!current()) return { ok: false, error: 'Playback was cancelled.' };
          if (!complete) return recordingFileProblem(versionId, 'The video is not a complete MP4. Wait for the download or sync to finish and try again.');
        }
      } catch (error) {
        if (!current()) return { ok: false, error: 'Playback was cancelled.' };
        if (error instanceof MediaStalled && version && command.type === 'start' && state.stagedRequestId === requestId) {
          deferInvalidation(version, 'stall', error.message);
          return recordingFileProblem(versionId, error.message);
        }
        if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') return recordingFileProblem(versionId, 'The saved song file could not be found.');
        if (media.dropbox) return recordingFileProblem(versionId, error instanceof DropboxMediaChanged
          ? error.message : 'Dropbox could not prepare this video. Check that Dropbox is running, connected and able to open the file, then try again.');
        return recordingFileProblem(versionId, mediaVerificationDetail(error, command.type === 'resume'));
      } finally { mediaChecks.delete(check); }
      const verified = await mediaIdentityMatches(media.path, sourceIdentity);
      if (shuttingDown || !current()) return { ok: false, error: 'Playback was cancelled.' };
      if (!verified) return recordingFileProblem(versionId, 'The song file changed during verification.');
      if (playbackSelection(command).versionId !== versionId) return { ok: false, error: 'The selected recording changed. Review the queue and press Play.' };
      const policyBeforeBumper = playbackPolicyError(command, requestId);
      if (policyBeforeBumper) return { ok: false, error: policyBeforeBumper };
      // A deliberate Play/Resume is also the recovery action after checking the
      // output. Automatic advancement never re-enables a lost device itself.
      if (!automaticCurrent) await bumper?.setOutputAvailable(true);
      if (!current()) return { ok: false, error: 'Playback was cancelled.' };
      await bumper?.karaokeStarting();
      if (shuttingDown) return { ok: false, error: 'The application is closing.' };
      const stillMatches = await mediaIdentityMatches(media.path, sourceIdentity);
      if (shuttingDown) return { ok: false, error: 'The application is closing.' };
      const policyBlock = playbackPolicyError(command, requestId);
      const blocked = policyBlock ? { ok: false, error: policyBlock } : playbackBlocker(command);
      const existingManagedMedia = managedSource && versionId ? managedPlaybackMedia.get(versionId) : undefined;
      const currentVersion = state.versions.find(item => item.id === versionId);
      const validManagedMedia = managedSource && currentVersion?.source === managedSource &&
        (connectedRecordingAvailable(currentVersion) || existingManagedMedia === media);
      const currentMedia = validManagedMedia ? media : !managedSource && versionId && playbackMedia(versionId);
      if (blocked || !currentMedia || !sameStoredMedia(media, currentMedia) || !stillMatches ||
          playbackSelection(command).versionId !== versionId || !current()) {
        if (!state.playback) bumper?.karaokeEnded();
        if (!current()) return { ok: false, error: 'Playback was cancelled.' };
        if (playbackSelection(command).versionId !== versionId) return { ok: false, error: 'The selected recording changed. Review the queue and press Play.' };
        return blocked ?? recordingFileProblem(versionId, 'The song file changed during verification.');
      }
      if (command.type === 'resume' && outputRecovery) {
        if (!recoveryAtIntent || recoveryAtIntent.generation !== outputRecovery.generation || recoveryAtIntent.revision !== outputRecovery.revision)
          return { ok: false, error: 'The audio output changed while checking the song. Check the output and press Play again.' };
        display?.webContents.send('display:output-recovery', recoveryAtIntent);
      }
      if (nativeMedia && (nativeRevision !== karaFunAccount.revision() || karaFunAccount.accountScope() !== nativeMedia.accountScope))
        return { ok: false, error: 'The KaraFun account changed. Sign in and press Play again.' };
      const previousNative = activeKaraFun;
      const previousKit = activeTpvKit, previousCdg = activeCdg;
      if (partyMedia && (partyRevision !== partyTymeAccount.revision() || partyMedia.accountScope !== partyTymeAccount.accountScope())) return {ok:false,error:'The Party Tyme account changed. Sign in and press Play again.'};
      const previousParty = activePartyTyme;
      const generation = command.type === 'resume' ? state.playback!.generationId : command.generationId;
      const previousVerification = verifiedPlayback;
      if (managedSource) managedPlaybackMedia.set(media.id, media);
      if (media.dropbox || source?.provider === 'dropbox' || managedSource || revisedFile)
        verifiedPlayback = { ...media, generation, identity: sourceIdentity };
      if(partyMedia)activePartyTyme={generation,versionId:versionId!,media:partyMedia,revision:partyRevision};
      else if (command.type === 'playNow') activePartyTyme = null;
      if (nativeMedia) activeKaraFun = { generation,
        versionId: versionId!, media: nativeMedia, revision: nativeRevision };
      else if (command.type === 'playNow') activeKaraFun = null;
      if (preparedKit) activeTpvKit = { ...preparedKit, generation, versionId: versionId!, linked: media };
      else if (command.type === 'playNow') activeTpvKit = null;
      if (preparedCdg) activeCdg = { song: preparedCdg, generation, versionId: versionId!, linked: media };
      else if (command.type === 'playNow') activeCdg = null;
      if (command.type === 'start' && requestId && !nativeMedia && (automaticCurrent || transportCurrent) &&
          (extname(media.path).toLowerCase() === '.mp4' || preparedKit || preparedCdg)) {
        queuedVideoStart = { generation, requestId, current: intentCurrent,
          ...(automaticCurrent ? { automatic: showAdvance.isArmed('queued') ? 'queued' : 'advance' } : {}) };
      }
      let result: ReturnType<typeof perform> | undefined;
      try { result = perform(command); }
      finally {
        if (!result?.ok) {
          if (queuedVideoStart?.generation === generation) queuedVideoStart = null;
          if (managedSource) {
            if (existingManagedMedia) managedPlaybackMedia.set(media.id, existingManagedMedia);
            else managedPlaybackMedia.delete(media.id);
          }
          activeKaraFun = previousNative; activeTpvKit = previousKit; activeCdg = previousCdg; activePartyTyme = previousParty; verifiedPlayback = previousVerification;
        }
      }
      if (result.ok && state.playback) {
        verifiedPlayback = { ...media, generation: state.playback.generationId, identity: sourceIdentity }; reportedMediaError = ''; outputRecovery = null;
        if (revisedFile) {
          revisedFile = false;
          if (host && !host.isDestroyed()) host.webContents.send('host:show-notice', `Using the newer video for “${version?.title ?? 'this song'}”.`, 'info');
        }
      }
      if (!result.ok && !state.playback) bumper?.karaokeEnded();
      return result.ok ? { ok: true } : { ok: false, error: result.message };
    } catch (error) {
      if (!state.playback) bumper?.karaokeEnded();
      if (error instanceof PlaybackPreparationPending) return { ok: false, preparing: true, error: error.message };
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    } finally {
      preparingTpvKit = undefined;
      retainPreparedKits();
      playbackTransition = false;
      pruneConnectedMedia();
      if (revisedFile) broadcast();
      else {
        publishBumper();
        if (intermissionQueueVisible()) publishDisplay();
      }
    }
  }
  const result = perform(command);
  return result.ok ? { ok: true } : { ok: false, error: result.message };
}
function catalogImportActive(): boolean {
  const phase = importJob?.snapshot()?.phase;
  return phase === 'scanning' || phase === 'hashing' || phase === 'cancelling';
}
async function startLyricImport(path: string, importSettings: Settings, signal?: AbortSignal, importDirectory?: string) {
  // A CDG song uses the backdrop chosen when it plays, so its import does not depend on one.
  const backdrop = await isDirectCdg(path).catch(() => true) ? undefined
    : lyricBackdropPath(importSettings, { packaged: app.isPackaged, appPath: app.getAppPath(), resourcesPath: process.resourcesPath });
  if (backdrop) await validateLyricBackdropFile(backdrop);
  if (shuttingDown || signal?.aborted) return null;
  cdgImportParsing = { metadataFormat: importSettings.metadataFormat, metadataTemplates: importSettings.metadataTemplates };
  return cdgImport!.start(path, backdrop, importDirectory);
}
let importBatchTime = 0;
const libraryFolders = () => new LibraryFolders(app.getPath('userData'), state.showId).load();

async function localFolderGroups() {
  const {showId,hostEpoch} = state;
  const folders = await libraryFolders();
  const ids = new Set(state.versions.filter(v => !v.source && !v.removedFromLibrary).map(v => v.id));
  const locations = store.libraryMediaLocations().filter(row => ids.has(row.id));
  await folders.recover(locations, new Set(store.collections.snapshot().imported.playlists.map(p => p.id)));
  if (shuttingDown || state.showId !== showId || state.hostEpoch !== hostEpoch) return [];
  return folders.groups(locations);
}

async function refreshLocalLibrary(signal?: AbortSignal) {
  if (shuttingDown || !importJob || removingLibraryMedia || relinking || restorePending || importPickerOpen || cdgPickerOpen || cdgImport?.active() || catalogImportActive())
    throw new Error('Finish the current library operation first.');
  importPickerOpen = true;
  try {
    const { showId, hostEpoch } = state;
    const folders = await libraryFolders();
    const ids = new Set(state.versions.filter(v => !v.source && !v.removedFromLibrary).map(v => v.id));
    const locations = store.libraryMediaLocations().filter(row => ids.has(row.id));
    const media = new Map(locations.map(row => [row.id, { path: row.path, sourcePath: row.sourcePath ?? undefined }]));
    await folders.recover(locations, new Set(store.collections.snapshot().imported.playlists.map(p => p.id)));
    if (shuttingDown || restorePending || state.showId !== showId || state.hostEpoch !== hostEpoch)
      throw new Error('The show changed. Refresh the library again.');
    signal?.throwIfAborted();
    const applied = refreshFilenameMetadata(state, id => media.get(id), settings.metadataTemplates, settings.metadataFormat);
    if (applied.state !== state) {
      store.save(applied.state);
      installShowState(applied.state);
      broadcast();
    }
    const paths = folders.paths();
    if (paths.length) {
      batchImportSettings = structuredClone(settings);
      importParsing = { metadataFormat: batchImportSettings.metadataFormat, metadataTemplates: batchImportSettings.metadataTemplates };
      importBatchTime = Date.now();
      const known = new Set(locations.map(row => pathKey(row.sourcePath ?? row.path)));
      importJob.start('folder', paths, path => known.has(pathKey(path)) || folders.skip(path));
    }
    return { folders: paths.length, updated: applied.updated };
  } finally { importPickerOpen = false; }
}
async function importFiles(kind: ImportSelection | 'choose') {
  if (!host || host.isDestroyed() || shuttingDown || !importJob) throw new Error('Import is unavailable.');
  if (removingLibraryMedia || importPickerOpen || cdgPickerOpen || cdgImport?.active() || catalogImportActive()) throw new Error('An import is already in progress.');
  importPickerOpen = true;
  try {
    if (kind === 'choose') {
      const chosen = await dialog.showMessageBox(host, { type: 'question', message: 'Import Songs', detail: 'Choose karaoke files or scan a folder and its subfolders.',
        buttons: ['Choose Files…', 'Choose Folder…', 'Cancel'], defaultId: 0, cancelId: 2, noLink: true });
      if (chosen.response === 2 || shuttingDown || host.isDestroyed()) return null;
      kind = chosen.response === 1 ? 'folder' : 'files';
    }
    if (shuttingDown || host.isDestroyed()) return null;
    const selection = await dialog.showOpenDialog(host, kind === 'folder'
      ? { title: 'Import karaoke folder', properties: ['openDirectory'] }
      : { title: 'Import karaoke files', properties: ['openFile', 'multiSelections'], filters: [{ name: 'Karaoke video, TPV Kit, paired lyrics and ZIP', extensions: [...DIRECT_IMPORT_EXTENSIONS, ...LYRIC_FILE_EXTENSIONS] }] });
    if (selection.canceled || shuttingDown || !selection.filePaths.length) return null;
    if (kind === 'folder') await (await libraryFolders()).remember(selection.filePaths[0]);
    if (shuttingDown || restorePending) return null;
    importBatchTime = Date.now();
    batchImportSettings = structuredClone(settings);
    importParsing = { metadataFormat: batchImportSettings.metadataFormat, metadataTemplates: batchImportSettings.metadataTemplates };
    return importJob.start(kind, selection.filePaths);
  } finally { importPickerOpen = false; }
}
function localMediaSelection(input: { kind: 'file' | 'folder' | 'parent'; id?: string }, folder?: string) {
  const available = new Set(state.versions.filter(version => !version.source && !version.removedFromLibrary).map(version => version.id));
  if (input.kind === 'file') return input.id && available.has(input.id) ? [{ id: input.id, path: store.media(input.id)?.path }] : [];
  if (!folder || !isAbsolute(folder)) return [];
  const inFolder = (path: string) => {
    if (!isAbsolute(path)) return false;
    const nested = relative(folder, path);
    return nested !== '' && nested !== '..' && !nested.startsWith(`..${sep}`) && !isAbsolute(nested);
  };
  return store.libraryMediaLocations().filter(row => available.has(row.id) && inFolder(row.sourcePath ?? row.path));
}
async function removeIndexedMedia(input: { kind: 'file' | 'folder' | 'parent'; id?: string }) {
  if (!host || host.isDestroyed() || shuttingDown || removingLibraryMedia || relinking || restorePending || importPickerOpen || cdgPickerOpen || cdgImport?.active() || catalogImportActive())
    return { ok: false, error: 'Finish the current library operation first.' };
  const window = host;
  const { showId, hostEpoch } = state;
  const current = () => !shuttingDown && !restorePending && !window.isDestroyed() && state.showId === showId && state.hostEpoch === hostEpoch;
  removingLibraryMedia = true;
  try {
    let folder: string | undefined;
    if (input.kind === 'folder') {
      const choice = await dialog.showOpenDialog(window, { title: 'Choose Folder to Remove from Library', properties: ['openDirectory'] });
      if (choice.canceled || !choice.filePaths[0]) return { ok: true, cancelled: true };
      folder = choice.filePaths[0];
    } else if (input.kind === 'parent') {
      const version = state.versions.find(item => item.id === input.id && !item.source && !item.removedFromLibrary);
      const path = version && (store.mediaSourcePath(version.id) ?? store.media(version.id)?.path);
      if (!path || !isAbsolute(path)) return { ok: false, error: 'This song has no saved source folder.' };
      folder = dirname(path);
    }
    if (!current()) return { ok: false, error: 'The show changed. Choose the files again.' };
    const media = localMediaSelection(input, folder);
    if (!media.length && folder) {
      const folders = await libraryFolders();
      if (folders.paths().some(path => pathKey(path) === pathKey(folder!))) {
        const answer = await dialog.showMessageBox(window, { type:'question', message:'Stop scanning this empty library folder?',
          detail:folder, buttons:['Remove Folder','Cancel'],defaultId:1,cancelId:1 });
        if (answer.response !== 0 || !current()) return {ok:true,cancelled:true};
        await folders.forget(folder);
        return {ok:true,notice:'Folder removed. Files were kept.'};
      }
    }
    if (!media.length) return { ok: false, error: 'There are no indexed local files in this selection.' };
    const ids = media.map(row => row.id);
    const plan = () => applyCommand(state, { commandId: randomUUID(), showId, hostEpoch, expectedRevision: state.revision,
      actor: { role: 'host', id: 'host' }, command: { type: 'removeLocalVersions', ids } }, settings, Date.now());
    const preview = plan();
    if (!preview.outcome.ok) return { ok: false, error: preview.outcome.message };
    const message = folder ? `Remove ${media.length} ${media.length === 1 ? 'song' : 'songs'} from ${basename(folder) || 'this drive'}?`
      : `Remove “${state.versions.find(version => version.id === input.id)?.title}” from the library?`;
    const confirmed = await dialog.showMessageBox(window, { type: 'question', message,
      detail: (folder ? `Includes this folder and its subfolders\n${folder}\n\n` : '') +
        'KaraBooth will keep your files and performance history. Removed songs disappear from local playlists.',
      buttons: ['Remove from Library', 'Cancel'], defaultId: 1, cancelId: 1, noLink: true });
    if (confirmed.response !== 0) return { ok: true, cancelled: true };
    if (!current()) return { ok: false, error: 'The show changed. Choose the files again.' };
    const latest = localMediaSelection(input, folder);
    if (latest.length !== ids.length || latest.some((row, i) => row.id !== ids[i] || row.path !== media[i].path))
      return { ok: false, error: 'The selection changed. Please review it again.' };
    const result = plan();
    if (!result.outcome.ok) return { ok: false, error: result.outcome.message };
    const forgotten = folder ?? (input.id && (store.mediaSourcePath(input.id) ?? store.media(input.id)?.path));
    store.removeLocalMedia(result.state, media);
    installShowState(result.state);
    try { broadcast(); } catch { /* Durable library removal can be reloaded. */ }
    if (forgotten) {
      try { await (await libraryFolders()).forget(forgotten); }
      catch { return { ok: false, error: 'Removed the songs, but could not exclude them from future folder scans.' }; }
    }
    return { ok: true, notice: `${media.length === 1 ? '1 song' : `${media.length} songs`} removed from the library. Files were kept.` };
  } catch {
    return { ok: false, error: 'Could not remove the selected library entries. If a source location changed, select the files again.' };
  } finally { removingLibraryMedia = false; }
}
type PlaybackCertificate = { generation: string; id: string; path: string; fingerprint: string; identity: MediaIdentity };
const pendingMediaCertificates = new Map<string, Promise<PlaybackCertificate>>();
async function serveMedia(request: Request): Promise<Response> {
  const url = new URL(request.url);
  if (url.hostname === 'bumper') return bumper ? serveBumper(request, bumper.getState(), playableBumpers()) : new Response(null, { status: 404 });
  if (url.hostname === 'tpvkit-stem' || url.hostname === 'tpvkit-backdrop') {
    const kit = currentNativeTpvKit(), parts = url.pathname.split('/');
    const origin = request.headers.get('origin');
    if (origin && origin !== 'null' && origin !== 'file://') return new Response(null, { status: 403 });
    if (request.method !== 'GET' || !kit || shuttingDown || url.search || url.hash || parts[1] !== encodeURIComponent(kit.generation) ||
        state.playback?.status === 'paused' && state.policy.ageRestricted && !isVersionAllowed(state, kit.versionId, settings))
      return new Response(null, { status: 404 });
    const asset = url.hostname === 'tpvkit-stem'
      ? parts.length === 3 && /^\d+$/.test(parts[2]) && kit.media.stems.find(stem => String(stem.index) === parts[2])
      : parts.length === 2 && kit.media.backdrop;
    if (!asset) return new Response(null, { status: 404 });
    let file: Awaited<ReturnType<typeof openVerifiedMediaFile>> | undefined;
    try {
      file = await openVerifiedMediaFile(asset.path, asset.identity);
      if (shuttingDown || currentNativeTpvKit() !== kit) return new Response(null, { status: 404 });
      const size = asset.identity.size, range = mediaRange(request.headers.get('range'), size);
      if (!range) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } });
      const { start, end, partial } = range;
      const headers: Record<string, string> = { 'Content-Type': asset.contentType, 'Content-Length': String(end - start + 1),
        'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };
      if (origin === 'null' || origin === 'file://') headers['Access-Control-Allow-Origin'] = origin;
      if (partial) headers['Content-Range'] = `bytes ${start}-${end}/${size}`;
      const stream = file.createReadStream({ start, end, autoClose: true }); file = undefined;
      try { return new Response(Readable.toWeb(stream) as ReadableStream<Uint8Array>, { status: partial ? 206 : 200, headers }); }
      catch (error) { stream.destroy(); throw error; }
    } catch { return new Response(null, { status: 404 }); }
    finally { await file?.close().catch(() => {}); }
  }
  if (url.hostname === 'cdg-audio' || url.hostname === 'cdg-graphics') {
    const cdg = currentCdg(), origin = request.headers.get('origin');
    if (origin && origin !== 'null' && origin !== 'file://') return new Response(null, { status: 403 });
    if (request.method !== 'GET' || !cdg || shuttingDown || url.search || url.hash || url.pathname !== `/${encodeURIComponent(cdg.generation)}` ||
        state.playback?.status === 'paused' && state.policy.ageRestricted && !isVersionAllowed(state, cdg.versionId, settings))
      return new Response(null, { status: 404 });
    const audio = url.hostname === 'cdg-audio', data = audio ? cdg.song.audio : cdg.song.graphics;
    const range = mediaRange(request.headers.get('range'), data.length);
    if (!range) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${data.length}` } });
    const { start, end, partial } = range;
    const headers: Record<string, string> = { 'Content-Type': audio ? cdg.song.audioType : 'application/octet-stream', 'Content-Length': String(end - start + 1),
      'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };
    if (origin) headers['Access-Control-Allow-Origin'] = origin;
    if (partial) headers['Content-Range'] = `bytes ${start}-${end}/${data.length}`;
    return new Response(data.subarray(start, end + 1) as BodyInit, { status: partial ? 206 : 200, headers });
  }
  if (url.hostname === 'karafun-stem' || url.hostname === 'lyric-backdrop') {
    const native = activeKaraFun, parts = url.pathname.split('/');
    const origin = request.headers.get('origin');
    if (origin && origin !== 'null' && origin !== 'file://') return new Response(null, { status: 403 });
    const source = state.versions.find(version => version.id === native?.versionId)?.source;
    const kit = url.hostname === 'lyric-backdrop' ? currentNativeTpvKit() ?? currentCdg() : null;
    const karaFunAuthorized = !!native && native.generation === state.playback?.generationId &&
      native.revision === karaFunAccount.revision() && karaFunAccount.status().state === 'connected' &&
      source?.provider === 'karafun' && source.catalog === native.media.source.catalog && source.songId === native.media.source.songId;
    if (request.method !== 'GET' || shuttingDown || (!kit && !karaFunAuthorized) || url.search || url.hash ||
        parts[1] !== encodeURIComponent((kit ?? native!).generation)) return new Response(null, { status: 404 });
    if (url.hostname === 'karafun-stem') {
      const stem = native && karaFunAuthorized && parts.length === 3 && /^\d+$/.test(parts[2]) ? native.media.kit.stems.find(stem => String(stem.id) === parts[2]) : null;
      if (!stem) return new Response(null, { status: 404 });
      return new Response(stem.data.slice() as BodyInit, { headers: { 'Content-Type': 'audio/ogg', 'Content-Length': String(stem.data.length), 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' } });
    }
    const path = parts.length === 2 && lyricBackdropPath(settings, { packaged: app.isPackaged, appPath: app.getAppPath(), resourcesPath: process.resourcesPath });
    if (!path) return new Response(null, { status: 404 });
    let file: Awaited<ReturnType<typeof open>> | undefined;
    try {
      file = await open(path, 'r'); const info = await file.stat();
      if (!info.isFile() || info.size <= 0 || info.size > 512 * 1024 * 1024) return new Response(null, { status: 404 });
      const range = mediaRange(request.headers.get('range'), info.size);
      if (!range) return new Response(null, { status: 416 });
      const { start, end, partial } = range;
      const headers: Record<string, string> = { 'Content-Type': 'video/mp4', 'Content-Length': String(end - start + 1), 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store' };
      if (partial) headers['Content-Range'] = `bytes ${start}-${end}/${info.size}`;
      const stream = file.createReadStream({ start, end, autoClose: true }); file = undefined;
      return new Response(Readable.toWeb(stream) as ReadableStream<Uint8Array>, { status: partial ? 206 : 200, headers });
    } catch { return new Response(null, { status: 404 }); } finally { await file?.close().catch(() => {}); }
  }
  const playback = state.playback;
  if (request.method !== 'GET' || url.hostname !== 'play' || !playback || url.pathname !== `/${encodeURIComponent(playback.generationId)}` ||
      url.search !== playbackFileQuery(playback.generationId)) return new Response(null, { status: 404 });
  const song = state.requests.find(r => r.id === playback.requestId);
  if (song && playback.status === 'paused' && state.policy.ageRestricted && !isVersionAllowed(state, song.versionId, settings))
    return new Response(null, { status: 404 });
  const selected = state.versions.find(version => version.id === song?.versionId);
  if (selected?.source?.provider === 'karafun' || selected?.localFormat) return new Response(null, { status: 404 });
  const partySource = state.versions.find(version=>version.id===song?.versionId)?.source?.provider === 'partytyme';
  const partyAuthorized = () => !partySource || !!activePartyTyme && activePartyTyme.generation===playback.generationId && activePartyTyme.versionId===song?.versionId && activePartyTyme.revision===partyTymeAccount.revision() && activePartyTyme.media.accountScope===partyTymeAccount.accountScope() && partyTymeAccount.status().state==='connected';
  if (!partyAuthorized()) return new Response(null,{status:404});
  const media = song && playbackMedia(song.versionId);
  if (!media) return new Response(null, { status: 404 });
  const currentMediaMatches = () => {
    if (shuttingDown || state.playback?.generationId !== playback.generationId ||
        url.search !== playbackFileQuery(playback.generationId) || !partyAuthorized()) return false;
    const currentRequest = state.requests.find(item => item.id === state.playback?.requestId);
    const currentMedia = currentRequest?.versionId === media.id && playbackMedia(media.id);
    return !!currentMedia && currentMedia.id === media.id && currentMedia.path === media.path && currentMedia.fingerprint === media.fingerprint;
  };
  let file: Awaited<ReturnType<typeof openVerifiedMediaFile>> | undefined;
  let servingCertificate: PlaybackCertificate | null = null;
  try {
    let certificate = verifiedPlayback;
    if (!certificate || certificate.generation !== playback.generationId || certificate.id !== media.id || certificate.path !== media.path || certificate.fingerprint !== media.fingerprint) {
      if (media.dropbox || dropboxCloud?.mediaFor(media.id) || managedPlaybackMedia.has(media.id)) return new Response(null, { status: 404 });
      // A restored paused generation can open its display before an explicit
      // resume verifies it. Verify once here as well, without starting audio.
      const key = JSON.stringify([playback.generationId, media.id, media.path, media.fingerprint]);
      let pending = pendingMediaCertificates.get(key);
      if (!pending) {
        pending = (async () => {
          const check = new AbortController(); mediaChecks.add(check);
          try {
            const checked = await fingerprintMedia(media.path, check.signal);
            if (checked.fingerprint !== media.fingerprint) throw new VerifiedMediaFileError();
            if (!currentMediaMatches()) throw new Error('The playing track changed.');
            const checkedCertificate = { ...media, generation: playback.generationId, identity: checked.identity };
            verifiedPlayback = checkedCertificate;
            return checkedCertificate;
          } finally { mediaChecks.delete(check); }
        })();
        pendingMediaCertificates.set(key, pending);
      }
      try { certificate = await pending; }
      finally { if (pendingMediaCertificates.get(key) === pending) pendingMediaCertificates.delete(key); }
    }
    servingCertificate = certificate;
    if (!currentMediaMatches()) return new Response(null, { status: 404 });
    file = await openVerifiedMediaFile(media.path, certificate.identity);
    if (!currentMediaMatches()) return new Response(null, { status: 404 });
    const size = certificate.identity.size;
    const range = mediaRange(request.headers.get('range'), size);
    if (!range) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } });
    const { start, end, partial } = range;
    const headers: Record<string, string> = { 'Content-Type': 'video/mp4', 'Accept-Ranges': 'bytes', 'Content-Length': String(end - start + 1), 'Cache-Control': 'no-store' };
    // Only the application’s file-origin player needs CORS for Web Audio.
    if (!partySource && request.headers.get('origin') === 'null') headers['Access-Control-Allow-Origin'] = 'null';
    if (partial) headers['Content-Range'] = `bytes ${start}-${end}/${size}`;
    const stream = file.createReadStream({ start, end, autoClose: true });
    file = undefined; // The stream now owns this exact verified handle.
    try { return new Response(Readable.toWeb(stream) as ReadableStream<Uint8Array>, { status: partial ? 206 : 200, headers }); }
    catch (error) { stream.destroy(); throw error; }
  } catch {
    if (currentMediaMatches()) {
      if (verifiedPlayback === servingCertificate) verifiedPlayback = null;
      try { pauseForOutputLoss(); } catch { /* A faulted authority already requires a restart. */ }
      if (reportedMediaError !== playback.generationId && host && !host.isDestroyed()) {
        reportedMediaError = playback.generationId;
        const localFile = recoveryForMedia(media.id)?.kind === 'relink' && existsSync(media.path);
        if (localFile) host.webContents.send('host:show-notice', 'Playback paused while the saved video was changing. Press Play to check the updated video.', 'info');
        else host.webContents.send('host:show-notice', 'Playback paused because the saved song file changed or became unavailable.', 'error', recoveryForMedia(media.id));
      }
      return new Response(null, { status: 409 });
    }
    return new Response(null, { status: 404 });
  } finally { await file?.close().catch(() => {}); }
}

// Only one process can own the show and audible player at a time.
const selectedUserData = applicationUserData({ appData: app.getPath('appData'), current: app.getPath('userData'), appName: app.getName(),
  packaged: app.isPackaged, explicit: app.commandLine.getSwitchValue('user-data-dir') || undefined });
app.setPath('userData', selectedUserData);
// Match the installed Start shortcut before creating any window.
if (process.platform === 'win32') app.setAppUserModelId(desktopIdentity.appId);
const hasInstanceLock = app.requestSingleInstanceLock();
if (!hasInstanceLock) app.quit();
else {
  app.on('open-file', (event, path) => {
    const session = sessionLaunchFile(path, process.cwd());
    if (!session) return;
    event.preventDefault();
    pendingSession = session;
    if (!hostActionsReady) startupBumperPending = false;
    openPendingSession();
  });
  app.on('second-instance', (_event, argv, directory) => {
    const session = launchSession(argv, directory);
    if (session) {
      pendingSession = session;
      if (!hostActionsReady) startupBumperPending = false;
      openPendingSession();
      return;
    }
    const intent = parseLaunchIntent(argv);
    if (intent) { dispatchHostAction(intent === 'keybindings' ? 'keybindings' : 'preferences'); return; }
    showHostWindow();
  });
  // Playback still requires a host Start; the singer window receives no input gesture.
  app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
  app.whenReady().then(async () => {
  app.setName('The Proper Volume Karaoke');
  tpvKitCache = new TpvKitMediaCache(join(app.getPath('userData'), 'tpvkit-playback-cache'));
  settingsPath = join(app.getPath('userData'), 'settings.json');
  haEntities = new HomeAssistantEntities(join(app.getPath('userData'), 'home-assistant.yaml'));
  homeAssistantSettings = new HomeAssistantMqttSettingsStore(join(app.getPath('userData'), 'home-assistant-mqtt.json'));
  remoteController = new RemoteHostController({
    availabilityChanged: () => { if (!shuttingDown) refreshApplicationMenu(); },
    file: join(app.getPath('userData'), 'remote-host-verifier.json'),
    staticHandler: () => createRemoteHostStaticHandler(join(__dirname, '../ui')),
    pickFile: async kind => {
      if (!host || host.isDestroyed() || shuttingDown) return null;
      const choice = await dialog.showOpenDialog(host, {
        title: kind === 'certificate' ? 'Choose Controller TLS Certificate' : 'Choose Controller TLS Private Key',
        properties: ['openFile'],
      });
      return choice.canceled || shuttingDown ? null : choice.filePaths[0] ?? null;
    },
    authority: {
      snapshot: () => projectHostControllerShow(state, settings.rotationMode, Date.now()),
      async apply(command, authorized) {
        const current = () => authorized() && !shuttingDown && !restorePending && !restoreRequest &&
          state.showId === command.showId && state.hostEpoch === command.epoch;
        if (!current() || state.revision !== command.revision || hostTransport.busy() || playbackTransition) return 'unavailable';
        let result: TransportResult;
        switch (command.action) {
          case 'play-pause': result = await hostPlayPause(current); break;
          case 'stop':
            if (!state.playback) return 'unavailable';
            result = await executeHostCommand({ type: 'stop' }); break;
          case 'skip':
            if (!state.playback) return 'unavailable';
            result = await executeHostCommand({ type: 'skip', generationId: state.playback.generationId, confirmed: true }); break;
          default: {
            const request = state.requests.find(item => item.id === command.requestId && item.status === 'pending');
            if (!request) return 'unavailable';
            result = await executeHostCommand({ type: command.action === 'approve' ? 'accept' : 'rejectRequest', requestId: request.id });
          }
        }
        return result.ok ? 'applied' : result.preparing ? 'preparing' : 'unavailable';
      },
    },
  });
  await remoteController.load();
  const roomConnectionFile = join(app.getPath('userData'), 'remote-queue-connection.json');
  const roomDeviceProof = () => loadOrCreateRoomDeviceKey(join(app.getPath('userData'), 'remote-room-device.key'));
  localShowPresenceConsent = new LocalShowPresenceConsent(join(app.getPath('userData'), 'local-show-presence.json'));
  localShowPresence = new LocalShowPresence(createLocalPresenceTransport(() => localPresenceIdentity(roomConnectionFile, roomDeviceProof)));
  localShowPresence.setEnabled(localShowPresenceConsent.get());
  trackAdjustments = new TrackAdjustments(new TrackAdjustmentDefaults(join(app.getPath('userData'), 'track-adjustment-defaults.json')), publishTrackAdjustments);
  eventLog = new EventLog(app.getPath('userData'), () => eventLogWindow.schedulePublish());
  diagnostics = new DiagnosticLog(app.getPath('userData'), event => {
    switch (event) {
      case 'startup': eventLog?.record('info', 'Application', 'KaraBooth started.'); break;
      case 'room-online': eventLog?.record('success', 'Live Queue', 'Live Queue is online.'); break;
      case 'room-ended': eventLog?.record('info', 'Live Queue', 'Live Queue closed.'); break;
      case 'renderer-exited': eventLog?.record('error', 'Application', 'The host interface exited unexpectedly.'); break;
      case 'room-start-failed': eventLog?.record('error', 'Live Queue', 'Could not open Live Queue.'); break;
      default: eventLog?.record('error', 'Diagnostics', event.replaceAll('-', ' ') + '.');
    }
  });
  diagnostics.record('startup');
  try { showReports = new ShowReports(join(app.getPath('userData'), 'show-reports.sqlite')); }
  catch { diagnostics.record('show-reports-open-failed'); }
  logoPath = join(app.getPath('userData'), 'singer-display-logo');
  shortcutsPath = join(app.getPath('userData'), 'keybindings.json');
  try { shortcuts = readShortcuts(shortcutsPath); }
  catch (error) { shortcutError = error instanceof Error ? error.message : String(error); shortcuts = DEFAULT_SHORTCUTS; }
  settingsCreated = !existsSync(settingsPath);
  const localControlDefault = process.platform === 'win32' && app.isPackaged &&
    existsSync(join(process.resourcesPath, 'tpv-booth-local-api-default'));
  settings = readSettings(settingsPath, localControlDefault);
  try {
    incidents = new IncidentStore(join(app.getPath('userData'), 'incidents.sqlite'), app.getVersion());
    if (incidents.begin()) saveIncident('shutdown', 'Previous session ended unexpectedly',
      'KaraBooth did not finish quitting. Review the most recent incident and event logs before resuming.');
  } catch { eventLog?.record('error', 'Diagnostics', 'Local incident storage could not be opened.'); }
  process.on('uncaughtExceptionMonitor', error => {
    // Capture synchronously, before Electron handles the original exception.
    const trace = (error?.stack || '').split('\n').slice(1, 12)
      .map(frame => frame.replace(/[A-Za-z]:[\\/]|\/(?:home|Users|root)\//g, '[local]/')).join('\n');
    saveIncident('process', 'Main process exception', safePlaybackError(error?.message ?? 'Unexpected failure') + '\n' + trace);
  });
  watchdogTimer = setInterval(checkPlaybackProgress, 2000);
  watchdogTimer.unref();
  app.once('quit', () => {
    clearInterval(watchdogTimer);
    try { incidents?.close(true); } catch { /* Preserve the recovery marker on disk errors. */ }
  });
  nativeTheme.on('updated', () => {
    if (shuttingDown) return;
    if (host && !host.isDestroyed()) host.webContents.send('host:system-dark-mode', nativeTheme.shouldUseDarkColors);
    if (settings.appearance === 'system') { publishDisplay(); eventLogWindow.schedulePublish(); }
  });
  const hostSetupPending = !settings.hostHandle && (settings.hostSetupPending || settingsCreated || app.isPackaged);
  if (settings.hostSetupPending !== hostSetupPending)
    settings = writeSettings(settingsPath, { ...settings, hostSetupPending });
  try { startupSplash = new StartupSplash(uiRoot, settings.appearance, applicationIcon); }
  catch { /* Startup remains available if a window manager cannot show the splash. */ }
  try {
    desktopUpdates = new BoothDesktopUpdates(app.getVersion(), join(app.getPath('userData'), 'desktop-updates'), settings.desktopUpdateMode,
      app.isPackaged, process.resourcesPath, value => {
        if (host && !host.isDestroyed() && !shuttingDown) host.webContents.send('host:desktop-update-state', value);
      });
  } catch { /* Update configuration failure must not prevent hosting. */ }
  if (!settings.bannerOnLaunch) settings.bannerEnabled = false;
  const localData = process.platform === 'win32' ? process.env.LOCALAPPDATA : process.env.XDG_DATA_HOME || join(app.getPath('home'), '.local', 'share');
  communityBrowser = new LocalCommunityBrowser(join(localData || app.getPath('userData'), 'ProperKaraokeBooth', 'karaokenerds', 'community.sqlite'));
  sharedCatalog = new SharedCatalogConnection(join(app.getPath('userData'), 'shared-catalog-cache', 'queries.json'));
  try { videoDurations = new VideoDurationCache(join(app.getPath('userData'), 'video-durations.sqlite')); }
  catch { /* Optional search metadata must not hinder startup. */ }
  logoData = await loadLogo(logoPath);
  if (shuttingDown) return;
  const openingStore = await Store.openForHost(join(app.getPath('userData'), 'show.sqlite'));
  if (shuttingDown) { openingStore.close(); return; }
  store = openingStore;
  desktopSongbook = new DesktopSongbook(desktopSongbookVault(join(app.getPath('userData'), 'desktop-songbook-session.vault')));
  hostRatings = new HostSongRatings(store, () => {
    const connection = ratingsConnection(), path = ratingConfigFile();
    return {
      lookup: async keys => { const result = await connection.lookup(keys); return path === ratingConfigFile() && connection === activeRatings ? result : { status: 'unavailable' as const }; },
      vote: async (key, value) => { const result = await connection.vote(key, value); return path === ratingConfigFile() && connection === activeRatings ? result : { status: 'unavailable' as const }; },
    };
  });
  installShowState(store.load() ?? createInitialState(randomUUID(), randomUUID()));
  // Leave the journal in place until the settings, shortcuts and library are saved.
  // Startup can retry the same merge after an interruption without duplicating media.
  const configurationFile = pendingConfiguration();
  if (existsSync(configurationFile)) {
    const imported = readConfiguration(configurationFile);
    const merged = mergeConfiguration(state, imported, id => store.media(id));
    settings = writeSettings(settingsPath, { ...imported.preferences, ytDlpCookiesFile: settings.ytDlpCookiesFile,
      ytDlpCookiesEnabled: settings.ytDlpCookiesEnabled, bannerEnabled: imported.preferences.bannerOnLaunch && imported.preferences.bannerEnabled });
    shortcuts = writeShortcuts(shortcutsPath, imported.shortcuts);
    shortcutError = '';
    store.saveImportedMedia(merged.state, merged.media);
    installShowState(merged.state);
    desktopUpdates?.setMode(settings.desktopUpdateMode);
    await unlink(configurationFile);
  }
  photoReview.setRequired(settings.photoReviewRequired);
  // A restarted host is a new authority; an interrupted performance is never resumed automatically.
  state.hostEpoch = randomUUID();
  disambiguateSingerNames(state);
  if (state.playback) state.playback.status = 'paused';
  store.save(state);
  startIntentFence.observe(state, settings, Date.now());
  karaFunAccount = new KaraFunAccount({
    sessionStore: new KaraFunSessionVault(join(app.getPath('userData'), 'karafun-session.bin')),
    credentialStore: new ProviderCredentialVault(join(app.getPath('userData'), 'karafun-credentials.bin')),
    reauthentication: new ProviderReauthenticationMarker(join(app.getPath('userData'), 'karafun-reauthentication')),
  });
  karaFunHost = new KaraFunHost(karaFunAccount, new KaraFunMediaCache(() => protectedMediaDirectory('karafun')), {
    lookupCatalogDuets: lookupKaraFunCatalogDuets,
    state: () => state, settings: () => settings, media: id => store.media(id), songSeenBefore: version => store.songSeenBefore(version),
    commit: (next, media = []) => { if (shuttingDown) throw new Error('The application is closing.'); store.save(next, media); installShowState(next); try { broadcast(); } catch { /* Durable success survives a closing view. */ } },
    failed: failedPreparation,
    changed: () => { if (host && !host.isDestroyed() && !shuttingDown) host.webContents.send('host:karafun-preparations', karaFunHost.status()); showAdvance.changed(); },
  });
  let karaFunSessionRevision = karaFunAccount.revision();
  let karaFunWasReady = karaFunAccountReady(karaFunAccount.status());
  let karaFunNeededReauthentication = false;
  let karaFunOfferedReconnect = false;
  karaFunAccount.subscribe(value => {
    const ready = karaFunAccountReady(value);
    if (value.reauthenticationRequired && !karaFunNeededReauthentication)
      eventLog?.record('warning', 'Source sign-in', 'KaraFun requires a renewed connection. Re-authenticate in Sources.', undefined, 'KaraFun');
    if (value.playbackReconnectAvailable && !karaFunOfferedReconnect)
      eventLog?.record('warning', 'Playback', 'KaraFun accepted the account session but rejected a recording. Confirm availability or re-authenticate in Sources.', undefined, 'KaraFun');
    karaFunNeededReauthentication = value.reauthenticationRequired === true;
    karaFunOfferedReconnect = value.playbackReconnectAvailable === true;
    if (value.revision !== karaFunSessionRevision) {
      karaFunSessionRevision = value.revision;
      if (activeKaraFun) { pauseForOutputLoss(); activeKaraFun = null; publishDisplay(); }
      karaFunHost.accountChanged();
    } else if (ready !== karaFunWasReady) {
      // A playback-route warning may leave the account session and current
      // authorized performance intact while requiring reauthentication for new turns.
      karaFunHost.invalidateSearch(); karaFunHost.sync(); showAdvance.changed(); publishDisplay();
    }
    karaFunWasReady = ready;
    if (host && !host.isDestroyed() && !shuttingDown) host.webContents.send('host:karafun-account', value);
  });
  partyTymeAccount = new PartyTymeAccount({
    vault: new KaraFunSessionVault(join(app.getPath('userData'), 'partytyme-session.bin')),
    credentials: new ProviderCredentialVault(join(app.getPath('userData'), 'partytyme-credentials.bin')),
    reauthentication: new ProviderReauthenticationMarker(join(app.getPath('userData'), 'partytyme-reauthentication')),
  });
  partyTymeHost = new PartyTymeHost(partyTymeAccount,new PartyTymeMediaCache(() => protectedMediaDirectory('partytyme')),{
    state:()=>state,settings:()=>settings,media:id=>store.media(id),songSeenBefore:version=>store.songSeenBefore(version),
    commit:(next,media=[])=>{if(shuttingDown)throw new Error('The application is closing.');store.save(next,media);installShowState(next);try{broadcast();}catch{}},
    failed: failedPreparation, changed:()=>showAdvance.changed(),
  });
  let partyTymeStatus = partyTymeAccount.status();
  partyTymeAccount.subscribe(value => {
    const previous = partyTymeStatus;
    partyTymeStatus = value;
    if (value.revision !== previous.revision) {
      if (activePartyTyme) { pauseForOutputLoss(); activePartyTyme = null; publishDisplay(); }
      partyTymeHost.accountChanged();
    } else if (value.premium !== previous.premium) {
      partyTymeHost.invalidateSearch();
      partyTymeHost.sync();
      showAdvance.changed();
      publishDisplay();
    }
    if (host && !host.isDestroyed() && !shuttingDown) host.webContents.send('host:partytyme-account', value);
  });
  const importedVersion = ({ path, lyrics, releaseDate, kit }: ImportedSong, now: number): Version => {
    const parsing = (lyrics ? cdgImportParsing : importParsing) ?? settings;
    const parsed = metadataForImport(lyrics?.metadataPath ?? path, parsing.metadataTemplates, parsing.metadataFormat);
    const { djCode, trackNumber, metadataFields, matchedTemplate } = parsed;
    const kitArtist = kit?.artist.replace(/\s+/g, ' ').trim(), kitTitle = kit?.title.replace(/\s+/g, ' ').trim();
    const artist = parsed.matchedTemplate ? parsed.artist || kitArtist || '' : kitArtist || parsed.artist;
    const title = parsed.matchedTemplate ? parsed.title : kitTitle || parsed.title;
    let sourceDate: string | undefined, fileTime: number | undefined;
    try {
      const info = lstatSync(lyrics?.sourcePath ?? path);
      if (info.isFile()) {
        fileTime = info.mtimeMs > 0 ? info.mtimeMs : info.birthtimeMs;
        if (fileTime > 0) sourceDate = libraryDate(new Date(fileTime).toISOString());
      }
    } catch { /* The first import date still records when the track entered the library. */ }
    return { id: randomUUID(), title, artist, rating: 'unrated', localImportTime: importBatchTime || now, localFileTime: fileTime, localAddedDate: sourceDate ?? new Date(now).toISOString().slice(0, 10),
      ...(releaseDate ? { releaseDate } : {}), ...(kit ? { localFormat: 'tpvkit' as const, localDurationSeconds: kit.durationSeconds } : {}),
      ...(lyrics?.durationSeconds ? { localFormat: 'cdg' as const, localDurationSeconds: lyrics.durationSeconds }
        : lyrics ? { localLyricPairFormat: lyrics.format } : {}),
      ...(djCode ? { djCode } : {}), ...(trackNumber ? { trackNumber } : {}), ...(metadataFields ? { metadataFields } : {}),
      ...(matchedTemplate ? { metadataTemplate: matchedTemplate } : {}), metadataAmbiguous: parsed.ambiguous };
  };
  const alreadyImported = (path: string, fingerprint: string) => !!store.byFingerprint(fingerprint) || store.isDropboxPath(path);
  // One transaction and one show update for the whole list. A song that cannot
  // be added gets its own error; a failed save throws and adds none of them.
  const commitImported = (songs: ImportedSong[]) => {
    if (shuttingDown) throw new Error('Import is unavailable.');
    const now = Date.now(), seen = new Set<string>(), added: { song: ImportedSong; version: Version }[] = [];
    const results = songs.map(song => {
      if (seen.has(song.fingerprint) || alreadyImported(song.path, song.fingerprint)) return { outcome: 'duplicate' as const };
      const version = importedVersion(song, now);
      if (versionRejection(version)) return new Error('The song metadata could not be added.');
      seen.add(song.fingerprint); added.push({ song, version });
      return { outcome: 'imported' as const, needsReview: !!version.metadataAmbiguous };
    });
    if (!added.length) return results;
    const result = applyCommand(state, { commandId: randomUUID(), showId: state.showId, hostEpoch: state.hostEpoch, expectedRevision: state.revision,
      actor: { role: 'host', id: 'host' }, command: { type: 'addVersions', versions: added.map(item => item.version) } }, settings, now);
    if (!result.outcome.ok) throw new Error('The song metadata could not be added.');
    store.saveImportedMedia(result.state, added.map(({ song: { path, fingerprint, lyrics, importDirectory }, version }) => ({ id: version.id, path, fingerprint, importDirectory,
      ...(lyrics && lyrics.sourcePath !== path ? { sourcePath: lyrics.sourcePath } : {}) })));
    installShowState(result.state);
    // A UI notification must not make a successful durable import look failed.
    try { broadcast(); } catch { /* The host can reload the persisted show. */ }
    return results;
  };
  importJob = new ImportJob<ImportedSong>(async (path, fingerprint, directory, signal, sourceIdentity) => {
    if (alreadyImported(path, fingerprint)) return { outcome: 'duplicate' };
    if (extname(path).toLowerCase() === '.tpvkit') {
      if (!sourceIdentity || !await mediaIdentityMatches(path, sourceIdentity)) throw new KaraokeImportFileError('The TPV Kit changed while importing. Wait for sync to finish and retry.');
      let kit: TpvKitMetadata;
      try { kit = await inspectTpvKit(path, signal); }
      catch (error) {
        const message = error instanceof Error && /^(?:The TPV Kit|This is not a supported TPV Kit|A TPV Kit|Invalid .* in TPV Kit)/.test(error.message)
          ? error.message : 'The TPV Kit could not be read. Check the archive and try again.';
        throw new KaraokeImportFileError(message);
      }
      if (signal?.aborted) throw new KaraokeImportFileError('Import cancelled.');
      if (!await mediaIdentityMatches(path, sourceIdentity)) throw new KaraokeImportFileError('The TPV Kit changed while importing. Wait for sync to finish and retry.');
      return { prepared: { path, fingerprint, importDirectory: directory, kit } };
    }
    const releaseDate = await readImportedVideoReleaseDate(path, signal);
    if (signal?.aborted) throw new KaraokeImportFileError('Import cancelled.');
    return { prepared: { path, fingerprint, importDirectory: directory, releaseDate } };
  },
    progress => {
      if (progress.phase === 'completed' || progress.phase === 'cancelled') {
        const status = progress.phase === 'cancelled' ? 'Import cancelled.' : 'Import completed.';
        eventLog?.record(progress.failed || progress.phase === 'cancelled' ? 'warning' : 'success', 'Library',
          status + ' Imported ' + progress.imported + ', duplicates ' + progress.duplicates + ', failed ' + progress.failed + '.');
      }
      if (host && !host.isDestroyed() && !shuttingDown) host.webContents.send('host:import-progress', progress);
    }, undefined, {
    selectedExtensions: LYRIC_FILE_EXTENSIONS,
    async convert(path, signal, directory) {
      let song: CdgSource | undefined;
      try { if (await isDirectCdg(path)) song = await linkCdgSong(path, signal); }
      catch (error) { throw new KaraokeImportFileError(error instanceof Error && !('syscall' in error) ? error.message : 'The song could not be read. Check its location, permissions and cloud sync.'); }
      if (song) {
        const { fingerprint, metadataPath, format, durationSeconds } = song;
        if (alreadyImported(song.path, fingerprint)) return { outcome: 'duplicate' };
        cdgImportParsing = importParsing;
        return { prepared: { path: song.path, fingerprint, importDirectory: directory, lyrics: { metadataPath, sourcePath: song.path, format, durationSeconds } } };
      }
      const job = await startLyricImport(path, batchImportSettings ?? settings, signal, directory);
      if (!job) throw new KaraokeImportFileError('Import cancelled.');
      batchPairId = job.id;
      const cancel = () => cdgImport?.cancel(job.id);
      signal.addEventListener('abort', cancel, { once: true });
      if (signal.aborted) cancel();
      try {
        const result = await cdgImport!.wait();
        if (result?.outcome) return { outcome: result.outcome };
        throw new KaraokeImportFileError(result?.message || 'The karaoke pair could not be imported. Check the audio, lyric and ZIP files.');
      } finally { signal.removeEventListener('abort', cancel); }
    },
  }, commitImported);
  cdgImport = new CdgImport(join(app.getPath('userData'), 'cdg-library'), (path, fingerprint, metadataPath, sourcePath, format, directory, durationSeconds) =>
{
    const [result] = commitImported([{ path, fingerprint, importDirectory: directory, lyrics: { metadataPath, sourcePath, format, durationSeconds } }]);
    if (result instanceof Error) throw result;
    return result.outcome;
  });
  try {
    const staticHandler = createSingerStaticHandler(join(__dirname, '../ui'));
    const installCommitted = (committed: ShowState) => { if (shuttingDown) throw new Error('Show is shutting down.'); installShowState(committed, 'live-queue'); syncQueuedDownloads(); broadcast(); };
    remoteAuthority = new RemoteAuthorityCoordinator(store, () => ({ ...settings, recordingFilenames, requestAdjustmentsAllSources: true,
      versionAvailable: connectedRecordingAvailable, photoReviewRequired: photoReview.requiresReview() }), installCommitted,
      (singerId, commandId, showId, hostEpoch, revision, authorized) => requestApplause({ role: 'singer', id: singerId }, commandId, showId, hostEpoch, revision, authorized),
      requestPhoto, new RemoteCatalog(guestProviderCatalog, Date.now), () => {
        const downloads = queuedDownloads.snapshot();
        return { timeline: playbackTimeline.snapshot(), applause: stageApplause, preparingVersionIds: new Set([
          ...downloads.pendingVersionIds, ...(downloads.activeVersionId ? [downloads.activeVersionId] : []),
          ...queuedCloudMedia.preparingIds(), ...queuedTpvKits.preparingIds(),
        ]) };
      }, preferExactLocalRecording);
    let permanentCoHosts: PermanentCoHosts | undefined;
    try { permanentCoHosts = new PermanentCoHosts(join(app.getPath('userData'), 'cohosts.json')); }
    catch { eventLog?.record('warning', 'Live Queue', 'The permanent co-host list could not be opened.'); }
    internetQueue = new InternetQueueClient({ coordinator: remoteAuthority, configurationFile: roomConnectionFile, deviceProof: roomDeviceProof,
      recovery: { file: join(app.getPath('userData'), 'live-queue-recovery.json'), showIdentity: () => state.showId,
        preferences: () => ({ autoEnableLiveQueue: settings.autoEnableLiveQueue, smartLiveQueueRecovery: settings.smartLiveQueueRecovery }) },
      coHost: permanentCoHosts && { permanent: permanentCoHosts, operate: operateCoHost },
      suggestedSlug: () => settings.liveQueueRoomCode || settings.hostHandle,
      publish: value => {
        localShowPresence?.setInternetActive(value.state !== 'stopped');
        refreshApplicationMenu();
        mobileRoomBeacon.update(value, settings.boothName, settings.mobileRoomDiscovery && value.admissionsOpen !== false);
        if (host && !host.isDestroyed()) host.webContents.send('host:internet-state', value);
        publishDisplay();
      }, onMissingRequest: publishMissingRequests, writeClipboard: value => clipboard.writeText(value),
      screenFrame: () => { const frame = singerFrames.current; if (!frame) return null; const image = nativeImage.createFromBuffer(frame.jpeg); if (image.isEmpty()) return null;
        const width = Math.min(960, frame.width); return image.resize({ width, quality: 'good' }).toJPEG(55); },
      fetch:(url,init)=>fetch(url,{...init,headers:{...Object.fromEntries(new Headers(init?.headers)),'X-TPV-Room-Discovery':settings.mobileRoomDiscovery?'yes':'no'}})});
    const provider = createLanHostProvider({ store, settings: () => settings, staticHandler,
      installCommitted, coordinator: remoteAuthority,
      pickFile: async kind => {
        if (!host || host.isDestroyed() || shuttingDown) return null;
        const certificate = kind === 'certificate';
        const result = await dialog.showOpenDialog(host, { title: certificate ? 'Choose TLS certificate' : 'Choose TLS private key',
          properties: ['openFile'], filters: [{ name: certificate ? 'TLS certificate' : 'TLS private key', extensions: certificate ? ['pem', 'crt', 'cer'] : ['pem', 'key'] }] });
        return !result.canceled && !shuttingDown ? result.filePaths[0] ?? null : null;
      } });
    remoteHost = new HostRemoteLifecycle(provider, publishRemoteStatus, publishMissingRequests);
  } catch {
    // A missing or invalid singer build disables remote access without affecting hosting.
    remoteAuthority = null;
    remoteHost = new HostRemoteLifecycle(null, publishRemoteStatus, publishMissingRequests);
  }
  try {
    bumperCatalog = new BumperCatalog(join(app.getPath('userData'), 'bumper-tracks.json'));
    const bundledBumperDirectory = app.isPackaged ? join(process.resourcesPath, 'bumpers') : join(app.getAppPath(), 'assets', 'audio', 'bumpers');
    builtInBumpers = builtInBumperTracks(bundledBumperDirectory);
    bumperOutput = new BumperDisplayOutput(request => {
      if (!display || display.isDestroyed() || !displayReady) throw new Error('Open the singer display first.');
      display.webContents.send('display:bumper-command', request);
    }, () => effectiveBumperVolume(settings), () => settings.audioOutputId, 5000, () => settings.bumperFadeMs, () => settings.bumperFadeOutMs);
    bumper = new BumperController(bumperOutput, playableBumpers, publishBumper, () => settings.bumperResumeEnabled);
  } catch (error) { bumper = null; bumperOutput = null; bumperError = error instanceof Error ? error.message : String(error); }
  const profile = app.getPath('userData');
  const keyFile = join(profile, 'dropbox-app-key.txt');
  let cloudKey = dropboxAppKey(process.env.KARABOOTH_DROPBOX_APP_KEY);
  if (!cloudKey) {
    try {
      const info = await lstat(keyFile);
      if (info.isFile() && info.size <= 128) cloudKey = dropboxAppKey(await readFile(keyFile, 'utf8'));
    } catch { /* The built-in public Dropbox key remains available. */ }
  }
  if (shuttingDown) return;
  const cloud = dropboxCloud = new DropboxCloud({ key: cloudKey ?? DROPBOX_PUBLIC_APP_KEY, profile, openBrowser: url => shell.openExternal(url),
    versions: () => state.versions, changed: value => {
      if (shuttingDown || restorePending || restoreRequest) return;
      void queuedCloudMedia.resetProvider('dropbox');
      sourceVisibilityRevision++;
      if (host && !host.isDestroyed()) host.webContents.send('host:dropbox-status', value);
      try { broadcast(); } catch { /* The cloud connection has already been saved. */ }
    },
  });
  function guardCloud(sender: number): void {
    guardHost(sender);
    if (shuttingDown || restorePending || restoreRequest) throw new Error('Wait for the current show operation to finish.');
  }
  const managed = managedLibrary = new ManagedLibrary(profile, () => {
    if (shuttingDown || restorePending || restoreRequest) return;
    sourceVisibilityRevision++;
    if (host && !host.isDestroyed()) host.webContents.send('host:managed-library-status', managed.status(state.versions));
    try { broadcast(); } catch { /* The source index has already been saved. */ }
  }, path => shell.readShortcutLink(path).target);
  function guardManaged(sender: number): void {
    guardCloud(sender);
    if (playbackTransition) throw new Error('Wait for the recording to finish preparing.');
  }
  function providerFromInput(value: unknown): ManagedLibraryProvider {
    if (!isManagedLibraryProvider(value)) throw new Error('Choose a library source.');
    return value;
  }
  const commitManaged = (sender: number, provider: ManagedLibraryProvider) => {
    const { showId, hostEpoch } = state;
    return (libraryId: string, files: readonly ManagedLibraryEntry[]) => {
      guardManaged(sender);
      if (state.showId !== showId || state.hostEpoch !== hostEpoch) throw new Error('The show changed. Refresh the source again.');
      const next = indexManagedLibrary(state, provider, libraryId, files, settings);
      store.save(next);
      installShowState(next);
    };
  };
  ipcMain.handle('host:managed-library-status', event => { guardHost(event.sender.id); return managed.status(state.versions); });
  ipcMain.handle('host:managed-library-drive', async event => {
    guardManaged(event.sender.id);
    if (!host || !managed.status([]).sources['google-drive'].supported) throw new Error('Google Drive for desktop is unavailable.');
    const commit = commitManaged(event.sender.id, 'google-drive');
    const chosen = await dialog.showOpenDialog(host, { title: 'Choose a Google Drive Folder', properties: ['openDirectory'] });
    guardManaged(event.sender.id);
    if (!chosen.canceled && chosen.filePaths[0]) await managed.chooseDrive(chosen.filePaths[0], commit);
    return managed.status(state.versions);
  });
  ipcMain.handle('host:managed-library-connect', async (event, input: unknown) => {
    guardManaged(event.sender.id);
    await managed.connect(input, commitManaged(event.sender.id, 'ftp'));
    return managed.status(state.versions);
  });
  ipcMain.handle('host:managed-library-refresh', async (event, input: unknown) => {
    guardManaged(event.sender.id);
    const provider = providerFromInput(input);
    await managed.refresh(provider, commitManaged(event.sender.id, provider));
    return managed.status(state.versions);
  });
  ipcMain.handle('host:managed-library-disconnect', async (event, input: unknown) => {
    guardManaged(event.sender.id);
    await managed.disconnect(providerFromInput(input));
    return managed.status(state.versions);
  });
  ipcMain.handle('host:managed-library-clear-cache', async event => {
    guardManaged(event.sender.id);
    const active = state.requests.find(request => request.id === state.playback?.requestId)?.versionId;
    if (state.versions.some(version => version.id === active && version.source?.provider === 'ftp'))
      throw new Error('Stop the current server video before clearing its cache.');
    clearingTransferCache = true;
    try {
      await queuedCloudMedia.resetProvider('ftp');
      await managed.clearTransferCache();
    } finally {
      clearingTransferCache = false;
      syncQueuedCloudMedia();
    }
    return managed.status(state.versions);
  });
  ipcMain.handle('host:dropbox-status', event => { guardHost(event.sender.id); return cloud.status(); });
  ipcMain.handle('host:dropbox-connect', event => { guardCloud(event.sender.id); return cloud.connect(); });
  ipcMain.handle('host:dropbox-disconnect', event => { guardCloud(event.sender.id); return cloud.disconnect(); });
  ipcMain.handle('host:dropbox-folders', (event, parent: unknown) => {
    guardCloud(event.sender.id);
    if (parent !== null && !isDropboxId(parent)) throw new Error('Choose a Dropbox folder.');
    return cloud.folders(parent);
  });
  ipcMain.handle('host:dropbox-select', (event, folder: unknown) => {
    guardCloud(event.sender.id);
    if (!isDropboxId(folder)) throw new Error('Choose a Dropbox folder.');
    const { showId, hostEpoch } = state;
    return cloud.select(folder, (selection, owner, videos) => {
      guardCloud(event.sender.id);
      if (state.showId !== showId || state.hostEpoch !== hostEpoch) throw new Error('The show changed. Choose the Dropbox folder again.');
      const indexed = indexDropboxFolder(state, selection.id, owner, videos, settings);
      store.save(indexed);
      installShowState(indexed);
      eventLog?.record('success', 'Library', 'Dropbox folder refreshed. ' + videos.length + ' playable MP4 entries found.');
    });
  });
  protocol.handle('tpv-media', serveMedia);
  ipcMain.handle('event-logs:current', event => {
    if (!eventLogWindow.allows(event.sender.id)) throw new Error('Operation unavailable');
    return eventLogWindow.snapshot();
  });
  ipcMain.handle('host:open-event-logs', async (event, context: unknown) => {
    guardHost(event.sender.id);
    if (typeof context !== 'string' || !/^cache:[0-9a-f-]{36}$/.test(context)) throw new Error('Choose a cache batch.');
    await eventLogWindow.open(context);
  });
  ipcMain.handle('host:cdg-status', event => { guardHost(event.sender.id); const item = cdgImport?.snapshot(); return item?.id === batchPairId ? null : item ?? null; });
  ipcMain.handle('host:cdg-cancel', (event, id: unknown) => { guardHost(event.sender.id); return typeof id === 'string' && !!cdgImport?.cancel(id); });
  ipcMain.handle('host:cdg-import', async event => {
    guardHost(event.sender.id);
    if (!host || shuttingDown || importPickerOpen || cdgPickerOpen || cdgImport?.active() || catalogImportActive()) throw new Error('Finish the current import first.');
    cdgPickerOpen = true;
    try {
      const picked = await dialog.showOpenDialog(host, { title: 'Import CD+G, LRC or ZIP', properties: ['openFile'], filters: [{ name: 'Karaoke lyrics, audio and ZIP', extensions: LYRIC_FILE_EXTENSIONS }] });
      if (picked.canceled || !picked.filePaths[0] || shuttingDown) return null;
      importBatchTime = Date.now();
      return await startLyricImport(picked.filePaths[0], structuredClone(settings));
    } finally { cdgPickerOpen = false; }
  });
  ipcMain.handle('host:backup-show', event => { guardHost(event.sender.id); return showBackup.start(); });
  ipcMain.handle('host:restore-show', event => { guardHost(event.sender.id); return chooseShowRestore(); });
  ipcMain.handle('host:backup-cleanup', event => { guardHost(event.sender.id); return showBackup.retryCleanup(); });
  const reviewableMedia = () => new Set(settings.sourceVisibility.local ? visibleVersions(state, settings).filter(version => !version.source).map(version => version.id) : []);
  ipcMain.handle('host:review-media', async (event, id: unknown) => {
    guardHost(event.sender.id);
    if (shuttingDown || typeof id !== 'string' || id.length !== 36) return { status: 'cancelled' };
    const result = await mediaReview.scan(id, () => {
      const permitted = reviewableMedia();
      const locations = new Map(store.mediaLocations().map(row => [row.id, row.path]));
      return [...permitted].map(id => ({ id, path: locations.get(id) ?? '' }));
    });
    if (result.status !== 'completed') return result;
    const permitted = reviewableMedia();
    return { ...result, issues: result.issues.filter(issue => permitted.has(issue.versionId)) };
  });
  ipcMain.handle('host:cancel-media-review', (event, id: unknown) => {
    guardHost(event.sender.id);
    if (typeof id === 'string' && id.length === 36) mediaReview.cancel(id);
  });
  const metadataMedia = (id: string) => {
    const media = store.media(id);
    const sourcePath = media && store.mediaSourcePath(id);
    return sourcePath ? { ...media!, sourcePath } : media;
  };
  ipcMain.handle('host:open-karastudio', event => { guardHost(event.sender.id); return shell.openExternal(studioReleasePage); });
  ipcMain.handle('host:get-library-filenames', event => { guardHost(event.sender.id); return store.mediaFilenames(); });
  ipcMain.handle('host:get-library-media-entries', event => {
    guardHost(event.sender.id);
    const locations = new Map(store.libraryMediaLocations().map(row => [row.id, row.sourcePath ?? row.path]));
    return state.versions.filter(version => !version.source && !version.removedFromLibrary).map(({ id }) => {
      const path = locations.get(id);
      return { id, filename: path ? basename(path) : '', folder: path && isAbsolute(path) ? dirname(path) : '' };
    });
  });
  ipcMain.handle('host:remove-local-media', (event, input: unknown) => {
    guardHost(event.sender.id);
    if (!isRecord(input)) return { ok: false, error: 'Choose a local file or folder.' };
    if (input.kind === 'folder') return removeIndexedMedia({ kind: 'folder' });
    if ((input.kind === 'file' || input.kind === 'parent') && shortString(input.id)) return removeIndexedMedia({ kind: input.kind, id: input.id });
    return { ok: false, error: 'Choose a local file or folder.' };
  });
  ipcMain.handle('host:get-missing-local-media', async event => {
    guardHost(event.sender.id);
    if (shuttingDown) return null;
    const result = await libraryMediaReview.scan(randomUUID(), () => {
      const locations = new Map(store.mediaLocations().map(row => [row.id, row.path]));
      return [...reviewableMedia()].map(id => ({ id, path: locations.get(id) ?? '' }));
    });
    return result.status === 'completed' ? result.issues.filter(issue => issue.reason !== 'unavailable').map(issue => issue.versionId) : null;
  });
  ipcMain.handle('host:get-library-metadata', (event, ids: unknown, dateOnly: unknown = false) => {
    guardHost(event.sender.id);
    if (typeof dateOnly !== 'boolean' || !Array.isArray(ids) || ids.length > MAX_LIBRARY_METADATA_BATCH ||
        !ids.every(id => typeof id === 'string' && id.length > 0 && id.length <= 200)) throw new Error('Invalid library metadata request.');
    return libraryMediaMetadata.load([...new Set<string>(ids)].flatMap(id => {
      const media = metadataMedia(id);
      return media ? [media] : [];
    }), settings.metadataTemplates, settings.metadataFormat, dateOnly);
  });
  ipcMain.handle('host:preview-filename-metadata', (event, draft?: Pick<Settings, 'metadataTemplates' | 'metadataFormat'>) => {
    guardHost(event.sender.id);
    const parsing = draft === undefined ? settings
      : applySettingsPatch(settings, { metadataTemplates: draft.metadataTemplates, metadataFormat: draft.metadataFormat });
    return previewMetadata(state.versions, metadataMedia, parsing.metadataTemplates, parsing.metadataFormat, draft !== undefined);
  });
  ipcMain.handle('host:apply-filename-metadata', (event, selected: unknown) => {
    guardHost(event.sender.id);
    if (shuttingDown) throw new Error('The application is closing.');
    const applied = applyFilenameMetadata(state, selected, metadataMedia, settings.metadataTemplates, settings.metadataFormat);
    if (applied.state !== state) {
      store.save(applied.state);
      installShowState(applied.state);
      try { broadcast(); } catch { /* The reviewed metadata is already durable. */ }
    }
    return applied.result;
  });
  ipcMain.handle('host:read-embedded-metadata', async (event, versionId: unknown, requestId: unknown): Promise<EmbeddedMetadataResult> => {
    guardHost(event.sender.id);
    if (shuttingDown || typeof versionId !== 'string' || versionId.length > 500 || typeof requestId !== 'string' ||
        !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(requestId)) return { status: 'unsupported' };
    const version = state.versions.find(item => item.id === versionId);
    if (!version || version.source || !isVersionAllowed(state, versionId, settings)) return { status: 'unsupported' };
    const original = store.media(versionId);
    if (!original?.fingerprint) return { status: 'unsupported' };
    if (metadataRead) return { status: 'busy' };
    const controller = new AbortController();
    metadataRead = { id: requestId, controller };
    mediaChecks.add(controller);
    try {
      const result = await readEmbeddedMp4(original, [app.getPath('userData')], controller.signal);
      if (controller.signal.aborted || !senderIsHost(event.sender.id)) return { status: 'cancelled' };
      if (result.status !== 'ready') return result;
      const current = store.media(versionId);
      if (!current || current.path !== original.path || current.fingerprint !== original.fingerprint ||
          state.versions.find(item => item.id === versionId)?.source || !isVersionAllowed(state, versionId, settings)) return { status: 'changed' };
      return result;
    } finally { mediaChecks.delete(controller); metadataRead = null; }
  });
  ipcMain.handle('host:cancel-embedded-metadata', (event, requestId: unknown) => {
    guardHost(event.sender.id);
    if (metadataRead && metadataRead.id === requestId) metadataRead.controller.abort();
  });
  singerCapture.start();
  await reconcileSingerScreen();
  ipcMain.handle('host:singer-preview', event => { guardHost(event.sender.id); return previewFrame(); });
  ipcMain.handle('host:singer-screen-status', event => { guardHost(event.sender.id); return singerScreenStatus(); });
  ipcMain.handle('host:singer-screen-retry', event => {
    guardHost(event.sender.id);
    return settingsUpdates.run(async () => {
      if (endShowActive()) throw new Error('Wait for End Show to finish.');
      singerScreenRequested = settings.singerScreenEnabled;
      await reconcileSingerScreen();
      return singerScreenStatus();
    });
  });
  ipcMain.handle('host:singer-screen-copy', (event, url: unknown) => {
    guardHost(event.sender.id);
    const { urls, localUrl } = singerScreenStatus();
    if (typeof url !== 'string' || url !== localUrl && !urls.includes(url)) throw new Error('Choose a current singer-screen address.');
    clipboard.writeText(url);
  });
  ipcMain.handle('host:karafun-status', event => { guardHost(event.sender.id); return karaFunAccount.status(); });
  ipcMain.handle('host:partytyme-status',event=>{guardHost(event.sender.id);return partyTymeAccount.status();});
  ipcMain.handle('host:karafun-refresh-subscription', event => {
    guardHost(event.sender.id);
    return karaFunAccount.refreshSubscription();
  });
  ipcMain.handle('host:partytyme-refresh-subscription', event => {
    guardHost(event.sender.id);
    return partyTymeAccount.refreshSubscription();
  });
  ipcMain.handle('host:provider-plans', async (event, provider: unknown) => {
    guardHost(event.sender.id);
    if (provider === 'karafun') await shell.openExternal('https://www.karafun.com/subscribe.html');
    else if (provider === 'partytyme') await shell.openExternal('https://www.partytymestreaming.com/upgrade');
    else throw new Error('Choose a supported karaoke provider.');
  });
  async function chooseProviderCredentials(provider: 'Party Tyme' | 'KaraFun') {
    if (shuttingDown || providerFilePickers.has(provider)) throw new Error('Another connection is already being opened.');
    providerFilePickers.add(provider);
    try {
      const options: Electron.OpenDialogOptions = {
        title: provider === 'Party Tyme' ? 'Choose Party Tyme consumer credentials' : 'Choose KaraFun credentials',
        properties: ['openFile'], filters: [{ name: 'Private credentials', extensions: ['txt', 'json'] }, { name: 'All files', extensions: ['*'] }],
      };
      const selection = host ? await dialog.showOpenDialog(host, options) : await dialog.showOpenDialog(options);
      if (selection.canceled || !selection.filePaths[0] || shuttingDown) return;
      const credentials = await readProviderCredentials(selection.filePaths[0]);
      return shuttingDown ? undefined : credentials;
    } finally { providerFilePickers.delete(provider); }
  }
  ipcMain.handle('host:partytyme-connect', async event => {
    guardHost(event.sender.id);
    const credentials = await chooseProviderCredentials('Party Tyme');
    if (!credentials) return partyTymeAccount.status();
    const status = await partyTymeAccount.connect(credentials);
    if (status.state === 'connected') await enableConnectedSearch('partytyme');
    return status;
  });
  ipcMain.handle('host:partytyme-retry-sign-in', event => {
    guardHost(event.sender.id);
    if (shuttingDown) throw new Error('The application is closing.');
    return partyTymeAccount.restore();
  });
  ipcMain.handle('host:partytyme-disconnect',event=>{guardHost(event.sender.id);return partyTymeAccount.disconnect();});
  ipcMain.handle('host:partytyme-search',async(event,query:unknown)=>{guardHost(event.sender.id); const revision=sourceVisibilityRevision; if(!settings.sourceVisibility.partytyme)return {status:'ok',songs:[]}; const result=await partyTymeHost.search(query); return revision===sourceVisibilityRevision && settings.sourceVisibility.partytyme ? result : {status:'ok',songs:[]};});
  ipcMain.handle('host:partytyme-request',(event,input:unknown)=>{guardHost(event.sender.id);if(!settings.sourceVisibility.partytyme)return {ok:false,error:'Party Tyme search is disabled in Sources.'};return partyTymeHost.request(input);});
  ipcMain.handle('host:partytyme-preparations',event=>{guardHost(event.sender.id);return partyTymeHost.status();});
  ipcMain.handle('host:partytyme-retry',(event,id:unknown)=>{guardHost(event.sender.id);if(typeof id!=='string'||id.length>500)throw new Error('Choose a recording.');partyTymeHost.retry(id);});
  ipcMain.handle('host:karafun-mix-status', event => { guardHost(event.sender.id); return karaFunMixer.status(); });
  ipcMain.handle('host:karafun-mix-set', (event, input: unknown) => {
    guardHost(event.sender.id); if (shuttingDown) throw new Error('The application is closing.');
    const result = karaFunMixer.set(input); publishDisplay(); return result;
  });
  ipcMain.handle('host:karafun-connect', async event => {
    guardHost(event.sender.id);
    if (shuttingDown) throw new Error('The application is closing.');
    const status = await karaFunAccount.connect(host ?? undefined);
    if (status.state === 'connected') await enableConnectedSearch('karafun');
    return status;
  });
  ipcMain.handle('host:karafun-connect-file', async event => {
    guardHost(event.sender.id);
    const credentials = await chooseProviderCredentials('KaraFun');
    if (!credentials) return karaFunAccount.status();
    const status = await karaFunAccount.connect(host ?? undefined, undefined, credentials);
    if (status.state === 'connected') await enableConnectedSearch('karafun');
    return status;
  });
  ipcMain.handle('host:karafun-retry-sign-in', event => { guardHost(event.sender.id); if (shuttingDown) throw new Error('The application is closing.'); return karaFunAccount.restore(); });
  ipcMain.handle('host:karafun-disconnect', event => { guardHost(event.sender.id); return karaFunAccount.disconnect(); });
  ipcMain.handle('host:karafun-search', async (event, query: unknown) => { guardHost(event.sender.id); const revision=sourceVisibilityRevision; if(!settings.sourceVisibility.karafun)return {status:'ok',songs:[]}; const result=await karaFunHost.search(query); return revision===sourceVisibilityRevision && settings.sourceVisibility.karafun ? result : {status:'ok',songs:[]}; });
  ipcMain.handle('host:karafun-request', (event, input: unknown) => { guardHost(event.sender.id); if(!settings.sourceVisibility.karafun)return {ok:false,error:'KaraFun search is disabled in Sources.'}; return karaFunHost.request(input); });
  ipcMain.handle('host:karafun-preparations', event => { guardHost(event.sender.id); return karaFunHost.status(); });
  ipcMain.handle('host:karafun-retry', (event, id: unknown) => { guardHost(event.sender.id); if (typeof id !== 'string' || id.length > 500) throw new Error('Choose a recording.'); karaFunHost.retry(id); });
  ipcMain.handle('host:youtube-search', (event, query: unknown) => { guardHost(event.sender.id); if (shuttingDown) return { status: 'unavailable', songs: [] }; return youtubeSearch.search(query); });
  ipcMain.handle('host:youtube-search-cancel', event => { guardHost(event.sender.id); youtubeSearch.cancel(); });
  ipcMain.handle('host:youtube-subscriptions-import', async event => {
    guardHost(event.sender.id); if (!host || shuttingDown) return null;
    const choice = await dialog.showOpenDialog(host, { title: 'Import YouTube subscriptions from Google Takeout', properties: ['openFile'], filters: [{ name: 'Subscriptions CSV or JSON', extensions: ['csv', 'json'] }] });
    if (choice.canceled || !choice.filePaths[0] || shuttingDown) return null;
    const info = await lstat(choice.filePaths[0]);
    if (!info.isFile() || info.size > 2 * 1024 * 1024) throw new Error('Choose a subscriptions CSV or JSON file smaller than 2 MiB.');
    return parseYouTubeSubscriptions(await readFile(choice.filePaths[0], 'utf8'));
  });
  ipcMain.handle('host:youtube-search-request', (event, input: unknown) => {
    guardHost(event.sender.id);
    if (!isRecord(input)) return { ok: false, error: 'Choose a current YouTube search result.' };
    if (!settings.sourceVisibility.youtube) return { ok: false, error: 'YouTube search is disabled in Sources.' };
    const song = youtubeSearch.lookup(input.searchId, input.videoId);
    if (!song) return { ok: false, error: 'The YouTube result or channel rules changed. Search again before queueing.' };
    return commitCatalogRequest({ singerId: input.singerId, adjustments: input.adjustments, additionalSingerIds: input.additionalSingerIds, requestId: input.requestId, track: { youtubeId: song.videoId, title: song.title, artist: song.artist || '' } }, 'youtube');
  });
  ipcMain.handle('host:get-state', event => { guardHost(event.sender.id); refreshAvailabilityDeadline(); return state; });
  ipcMain.handle('host:connected-singers', event => {
    guardHost(event.sender.id);
    const singers = shuttingDown ? [] : remoteAuthority?.connectedSingers() ?? [];
    return { showId: state.showId, singers };
  });
  ipcMain.handle('host:room-reports-list', (event, showId: unknown) => {
    guardHost(event.sender.id);
    if (shuttingDown || event.senderFrame !== event.sender.mainFrame || !remoteAuthority || showId !== state.showId)
      throw new Error('Reports are unavailable for this show.');
    return remoteAuthority.getAuthority().listModerationReports();
  });
  ipcMain.handle('host:room-report-resolve', (event, showId: unknown, reportId: unknown) => {
    guardHost(event.sender.id);
    if (shuttingDown || event.senderFrame !== event.sender.mainFrame || !remoteAuthority || showId !== state.showId)
      throw new Error('Reports are unavailable for this show.');
    const authority = remoteAuthority.getAuthority();
    authority.resolveModerationReport(reportId);
    return authority.listModerationReports();
  });
  function guardPhotoReview(event: Electron.IpcMainInvokeEvent, showId: unknown): void {
    guardHost(event.sender.id);
    if (shuttingDown || event.senderFrame !== event.sender.mainFrame || showId !== state.showId)
      throw new Error('Photo review is unavailable for this show.');
  }
  ipcMain.handle('host:photo-review-list', (event, showId: unknown) => {
    guardPhotoReview(event, showId);
    return photoReview.snapshot();
  });
  ipcMain.handle('host:photo-review-set-required', (event, showId: unknown, required: unknown) => {
    guardPhotoReview(event, showId);
    if (typeof required !== 'boolean') throw new Error('The photo display setting is unavailable.');
    return settingsUpdates.run(async () => {
      guardPhotoReview(event, showId);
      if (restorePending || restoreRequest) throw new Error('The photo display setting is unavailable.');
      if (settings.photoReviewRequired !== required)
        await applyDesktopPreferences(applySettingsPatch(settings, { photoReviewRequired: required }));
      return photoReview.snapshot();
    });
  });
  ipcMain.handle('host:photo-review-show', async (event, showId: unknown, id: unknown) => {
    guardPhotoReview(event, showId);
    if (typeof id !== 'string' || id.length !== 36) throw new Error('Invalid photo.');
    await photoReview.show(id);
    guardPhotoReview(event, showId);
    return photoReview.snapshot();
  });
  ipcMain.handle('host:photo-review-discard', (event, showId: unknown, id: unknown) => {
    guardPhotoReview(event, showId);
    if (typeof id !== 'string' || id.length !== 36) throw new Error('Invalid photo.');
    photoReview.discard(id);
    return photoReview.snapshot();
  });
  ipcMain.handle('host:photo-review-clear', (event, showId: unknown) => {
    guardPhotoReview(event, showId);
    photoReview.clearDisplay();
    return photoReview.snapshot();
  });
  ipcMain.handle('host:karaokenerds-cache-start', event => { guardHost(event.sender.id); return !shuttingDown && desktopBulkCache.start(); });
  ipcMain.handle('host:karaokenerds-cache-stop', event => { guardHost(event.sender.id); return desktopBulkCache.stop(); });
  ipcMain.handle('host:youtube-download-status', event => { guardHost(event.sender.id); return downloadStatus(); });
  ipcMain.handle('host:reveal-download-folder', (event, scope: unknown) => {
    guardHost(event.sender.id);
    return revealDownloadFolder(scope);
  });
  ipcMain.handle('host:youtube-download-view-cleanup', (event, id: unknown) => {
    guardHost(event.sender.id); return downloadCleanupReviews().view(id, path => shell.openPath(path));
  });
  ipcMain.handle('host:video-cache-usage', event => {
    guardHost(event.sender.id);
    return cacheUsage({ videos: videoCacheDirectory(), karaFun: retainedProviderCacheDirectory('karafun'),
      partyTyme: retainedProviderCacheDirectory('partytyme') });
  });
  ipcMain.handle('host:youtube-download', async (event, versionId: unknown) => {
    guardHost(event.sender.id);
    if (typeof versionId !== 'string') throw new Error('Choose a YouTube song.');
    if (!state.versions.some(version=>version.id===versionId && version.source?.provider==='youtube') || !isVersionAllowed(state, versionId, settings)) throw new Error('This video is unavailable.');
    if (shuttingDown) throw new Error('The application is closing.');
    if (queuedDownloads.snapshot().activeVersionId === versionId) {
      queuedDownloads.enqueue(versionId);
      return youtubeDownloads?.snapshot() ?? null;
    }
    const version = state.versions.find(item => item.id === versionId)!;
    if (version.source?.provider !== 'youtube') throw new Error('Choose a YouTube recording to download.');
    const original = store.media(versionId);
    let retry: ExplicitVideoRetry | undefined;
    if (original && existsSync(original.path)) {
      const check = new AbortController(); mediaChecks.add(check);
      let checked: Awaited<ReturnType<typeof inspectCachedVideo>>;
      try { checked = await inspectCachedVideo(original, check.signal); } finally { mediaChecks.delete(check); }
      const current = state.versions.find(item => item.id === versionId);
      if (shuttingDown || current?.source?.provider !== 'youtube' || current.source.videoId !== version.source.videoId || !isVersionAllowed(state, versionId, settings) ||
          !sameStoredMedia(original, store.media(versionId)) || !cachedVideoIdentityMatches(original.path, checked.identity))
        throw new Error('The song or saved video changed while checking it. Review the selection and retry.');
      if (checked.valid) return null;
      if (state.requests.find(request => request.id === state.playback?.requestId)?.versionId === versionId)
        throw new Error('Stop this performance first, then Retry and Play. Your request stays in the queue.');
      if (queuedDownloads.snapshot().activeVersionId === versionId) return youtubeDownloads?.snapshot() ?? null;
      retry = { videoId: version.source!.videoId, media: original, identity: checked.identity };
    }
    const queue = queuedDownloads.snapshot(), live = new Set([...queue.pendingVersionIds, ...(queue.activeVersionId ? [queue.activeVersionId] : [])]);
    for (const id of explicitVideoRetries.keys()) if (!live.has(id)) explicitVideoRetries.delete(id);
    if (retry) explicitVideoRetries.set(versionId, retry); else explicitVideoRetries.delete(versionId);
    try {
      if (!queuedDownloads.enqueue(versionId, true)) throw new Error('The download queue is full. Wait for a download to finish and retry.');
    } catch (error) { explicitVideoRetries.delete(versionId); throw error; }
    return youtubeDownloads?.snapshot() ?? null;
  });
  ipcMain.handle('host:youtube-download-cancel', (event, id: unknown) => {
    guardHost(event.sender.id); return typeof id === 'string' && (!!youtubeDownloads?.cancel(id) || queuedDownloads.cancelPending(id));
  });
  ipcMain.handle('host:choose-video-cache', async event => {
    guardHost(event.sender.id);
    if (!host || shuttingDown) return null;
    const selection = await dialog.showOpenDialog(host, { title: 'Choose remote media cache folder', properties: ['openDirectory', 'createDirectory'] });
    return selection.canceled || shuttingDown ? null : selection.filePaths[0] ?? null;
  });
  ipcMain.handle('host:reveal-video-cache', async event => {
    guardHost(event.sender.id);
    await openCacheFolder(videoCacheDirectory());
  });
  ipcMain.handle('host:desktop-songbook-refresh', async event => {
    guardHost(event.sender.id);
    await desktopSongbook.refresh();
    guardHost(event.sender.id);
    const view = await hostSongbookView();
    guardHost(event.sender.id);
    return view;
  });
  ipcMain.handle('host:desktop-songbook-sign-in', async (event, input: unknown) => {
    guardHost(event.sender.id);
    await desktopSongbook.signIn(input);
    guardHost(event.sender.id);
    const view = await hostSongbookView();
    guardHost(event.sender.id);
    return view;
  });
  ipcMain.handle('host:desktop-songbook-sign-out', async event => {
    guardHost(event.sender.id);
    await desktopSongbook.signOut();
    guardHost(event.sender.id);
    return desktopSongbook.view();
  });
  ipcMain.handle('host:get-collections', event => { guardHost(event.sender.id); return store.collections.snapshot(); });
  ipcMain.handle('host:save-playlist-songs', async (event, input: unknown) => {
    guardHost(event.sender.id);
    if (shuttingDown || restorePending || restoreRequest) throw new Error('Show changes are unavailable right now.');
    const { next, target, versions } = planPlaylistSave(input, state, settings, discoveredLibraryVersion);
    if (isAccountTarget(target)) {
      // Account playlists never create local show entries or change KJ Picks.
      await desktopSongbook.addRecordings(target, versions, state.showId, {
        fingerprint: id => store.media(id)?.fingerprint, roomId: internetQueue?.activeSongbookRoomId(),
      });
      guardHost(event.sender.id);
    } else {
      store.savePlaylistSelection(next, target, versions.map(v => v.id), next !== state);
      if (next !== state) {
        installShowState(next);
        try { broadcast(); } catch { /* The durable save survives a closed view. */ }
      }
    }
    return store.collections.snapshot();
  });
  ipcMain.handle('host:save-discovered-kj-pick', (event, input: unknown) => { guardHost(event.sender.id); return saveDiscoveredKjPick(input); });
  ipcMain.handle('host:export-playlist', (event, id: unknown) => { guardHost(event.sender.id); return playlistTransfer.export(id); });
  ipcMain.handle('host:preview-playlist', event => { guardHost(event.sender.id); return playlistTransfer.preview(); });
  ipcMain.handle('host:discard-playlist-preview', (event, token: unknown) => { guardHost(event.sender.id); playlistTransfer.discard(token); });
  ipcMain.handle('host:apply-playlist', (event, token: unknown, destination: unknown) => {
    guardHost(event.sender.id);
    return shuttingDown || restorePending || restoreRequest ? { status: 'busy' } : playlistTransfer.apply(token, destination);
  });
  ipcMain.handle('host:playlist-export-cleanup', event => { guardHost(event.sender.id); return playlistTransfer.retryCleanup(); });
  ipcMain.handle('host:export-history', (event, filter: unknown) => { guardHost(event.sender.id); return historyExport.start(filter); });
  ipcMain.handle('host:history-export-status', event => { guardHost(event.sender.id); return historyExport.status(); });
  ipcMain.handle('host:history-export-cleanup', event => { guardHost(event.sender.id); return historyExport.retryCleanup(); });
  ipcMain.handle('host:reveal-media', (event, versionId: unknown) => {
    guardHost(event.sender.id);
    if (typeof versionId !== 'string' || !isVersionAllowed(state, versionId, settings)) throw new Error('Song unavailable.');
    const media = store.media(versionId);
    if (!media || !existsSync(media.path)) throw new Error('The source file is unavailable.');
    shell.showItemInFolder(media.path);
  });
  ipcMain.handle('host:relink-media', async (event, versionId: unknown) => {
    guardHost(event.sender.id);
    const version = typeof versionId === 'string' ? state.versions.find(item => item.id === versionId && !item.source && !item.removedFromLibrary) : undefined;
    if (!version) return { ok: false, error: 'Choose a saved local song from the library.' };
    if (!host || host.isDestroyed() || shuttingDown || relinking || removingLibraryMedia || playbackTransition || hostTransport.busy())
      return { ok: false, error: 'Finish the current playback or file operation first.' };
    const activeVersion = () => state.requests.find(item => item.id === state.playback?.requestId)?.versionId;
    if (activeVersion() === version.id) return { ok: false, error: 'Stop the active performance before relinking this song.' };
    const original = store.media(version.id);
    if (!original) return { ok: false, error: 'This song has no saved source to relink. Remove it from the library, then import its file.' };
    const window = host;
    const { showId, hostEpoch } = state;
    const current = () => !shuttingDown && !restorePending && !window.isDestroyed() && !playbackTransition && !hostTransport.busy() &&
      state.showId === showId && state.hostEpoch === hostEpoch && activeVersion() !== version.id &&
      state.versions.some(item => item.id === version.id && !item.source && !item.removedFromLibrary);
    relinking = true;
    try {
      const kitFormat = version.localFormat === 'tpvkit', cdgFormat = version.localFormat === 'cdg';
      const expectedExtensions = kitFormat ? ['tpvkit'] : cdgFormat ? ['zip', 'cdg'] : ['mp4'];
      const formatLabel = kitFormat ? 'TPV Kit' : cdgFormat ? 'CDG or ZIP' : 'MP4';
      const selection = await dialog.showOpenDialog(window, { title: 'Relink ' + basename(original.path), defaultPath: original.path,
        properties: ['openFile'], filters: [{ name: kitFormat || cdgFormat ? formatLabel : 'MP4 video', extensions: expectedExtensions }] });
      if (selection.canceled || !selection.filePaths[0]) return { ok: true, cancelled: true };
      const path = selection.filePaths[0];
      if (!isAbsolute(path) || !expectedExtensions.includes(extname(path).slice(1).toLowerCase())) return { ok: false, error: kitFormat ? 'Choose a TPV Kit file.' : cdgFormat ? 'Choose a CDG or ZIP file.' : 'Choose an MP4 video file.' };
      if (!current()) return { ok: false, error: 'The show or playback changed. Stop this song and try relinking again.' };
      const check = new AbortController(); mediaChecks.add(check);
      try {
        const cdg = cdgFormat ? await checkCdgSong(path, check.signal).catch(() => null) : undefined;
        if (cdgFormat && !cdg) return { ok: false, error: 'Booth could not play this selection. Choose a CDG with its MP3 in the same folder, or a ZIP containing one MP3 and CDG pair.' };
        const checked = cdg ?? await fingerprintPlaybackMedia(path, check.signal).catch(() => null);
        if (!checked) return { ok: false, error: 'Booth could not read this file. Wait for cloud sync to finish or choose a readable ' + formatLabel + '.' };
        if (!current() || check.signal.aborted) return { ok: false, error: 'The show or playback changed. Try relinking again.' };
        const replacing = checked.fingerprint !== original.fingerprint;
        const samePath = mediaPathKey(path) === mediaPathKey(original.path);
        const kit = kitFormat ? await inspectTpvKit(path, check.signal).catch(() => null) : undefined;
        if (kitFormat && !kit) return { ok: false, error: 'The selected TPV Kit is not a valid portable project. Check the archive and try again.' };
        if (!current() || check.signal.aborted) return { ok: false, error: 'The show or playback changed. Try relinking again.' };
        if (replacing && (!samePath || kitFormat || cdgFormat)) {
          if (store.byFingerprint(checked.fingerprint)) return { ok: false, error: 'This file is already in the library. Choose the original, or use the existing version.' };
          const confirmed = await dialog.showMessageBox(window, { type: 'warning',
            message: 'The selected file differs from the original recording.',
            detail: `Booth found different file contents in “${basename(path)}”. A revised export or Dropbox conflicted copy can differ. Select Cancel to choose the original. Use This Replacement only if this is the ${kitFormat ? 'kit' : cdgFormat ? 'song' : 'video'} you want linked to “${version.title}”. Booth keeps the song and queue entries, resets its content rating for review, and leaves both files on disk.`,
            buttons: ['Use This Replacement', 'Cancel'], defaultId: 1, cancelId: 1, noLink: true });
          if (confirmed.response !== 0) return { ok: true, cancelled: true };
        }
        if (!await (cdg ? cdgSourceMatches(cdg) : mediaIdentityMatches(path, checked.identity)) || !current() || check.signal.aborted)
          return { ok: false, error: 'The song or selected file changed while relinking. Try again after it stops or finishes syncing.' };
        if (replacing && samePath && !kitFormat && !cdgFormat) {
          const completeVideo = await hasMp4MediaBoxes(path, checked.identity);
          if (!current() || check.signal.aborted) return { ok: false, error: 'The show or playback changed. Try relinking again.' };
          if (!completeVideo) return { ok: false, error: 'The updated file is not a complete MP4. Wait for the export or sync to finish and try again.' };
          if (!saveRevisedLocalFile(version, original, checked)) return { ok: false, error: 'The original link changed. Select the file again.' };
          try { broadcast(); } catch { /* The updated video was saved. */ }
          return { ok: true, notice: `The newer video for “${version.title}” will be used.` };
        }
        if (replacing) {
          const next = { ...state, revision: state.revision + 1,
            versions: state.versions.map(item => item.id === version.id ? { ...item, rating: 'unrated' as const, localLyricPairFormat: undefined,
              ...(kit ?? cdg ? { localDurationSeconds: (kit ?? cdg)!.durationSeconds } : {}) } : item) };
          const outcome = store.replaceMedia(next, original, { path, fingerprint: checked.fingerprint });
          if (outcome === 'duplicate') return { ok: false, error: 'This replacement was just imported as another song. Choose the original, or use the existing version.' };
          if (outcome === 'stale') return { ok: false, error: 'The original link changed. Select the file again.' };
          installShowState(next);
        } else if (!store.relinkMedia(original, path)) return { ok: false, error: 'The original link changed. Select the file again.' };
        eventLog?.record('success', 'Library', (replacing ? 'Linked a replacement for ' : 'Relinked ') + '"' + version.title + '".');
        try { broadcast(); } catch { /* The source link was saved. */ }
        return { ok: true, notice: replacing ? 'Replacement linked. Review its content rating before using the song in an age-restricted show.' : 'Song file relinked.' };
      } finally { mediaChecks.delete(check); }
    } catch {
      return { ok: false, error: 'The file could not be relinked. Check that it is readable and try again.' };
    } finally { relinking = false; }
  });
  ipcMain.handle('host:mutate-collections', (event, action: unknown) => {
    guardHost(event.sender.id);
    store.collections.mutate(action, state.singers, visibleVersions(state));
    return store.collections.snapshot();
  });
  ipcMain.handle('host:get-shortcuts', event => { guardHost(event.sender.id); return { shortcuts, path: shortcutsPath, error: shortcutError }; });
  ipcMain.handle('host:refresh-menu', event => { guardHost(event.sender.id); lastMenuSignature = ''; publishSettings(); });
  ipcMain.handle('host:menu-context', (event, value: unknown) => {
    guardHost(event.sender.id);
    if (!isRecord(value) || !workspaceMenuContextKeys.every(key => typeof value[key] === 'boolean')) throw new Error('Invalid menu context.');
    workspaceMenuContext = Object.fromEntries(workspaceMenuContextKeys.map(key => [key, value[key]])) as WorkspaceMenuContext;
    refreshApplicationMenu();
  });
  let cliInstallInProgress = false;
  ipcMain.handle('host:install-control-cli', async event => {
    guardHost(event.sender.id);
    if (shuttingDown || cliInstallInProgress) return { ok: false, message: 'CLI installation is unavailable right now.' };
    cliInstallInProgress = true;
    try {
      let shellName = process.env.SHELL ?? '';
      if (!shellName && process.platform !== 'win32') { try { shellName = userInfo().shell ?? ''; } catch { /* Show manual PATH instructions. */ } }
      return await installControlCli({ platform: process.platform, packaged: app.isPackaged, executable: app.getPath('exe'),
        resources: process.resourcesPath, home: app.getPath('home'), shell: shellName, appVersion: app.getVersion(), appImage: process.env.APPIMAGE });
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : 'Could not install the CLI.' };
    } finally { cliInstallInProgress = false; }
  });
  ipcMain.handle('host:control-status', event => { guardHost(event.sender.id); return localControlStatus(); });
  ipcMain.handle('host:show-control-cli', event => {
    guardHost(event.sender.id);
    const path = app.isPackaged ? bundledCliLauncher(process.platform, app.getPath('exe'), process.resourcesPath)
      : join(app.getAppPath(), 'dist/control/cli.cjs');
    if (!existsSync(path)) throw new Error('Build or install the current CLI first.');
    shell.showItemInFolder(path);
  });
  ipcMain.handle('host:ui-ready', event => {
    guardHost(event.sender.id);
    if (hostActionsReady) return;
    hostActionsReady = true;
    revealStartupHost();
  });
  ipcMain.handle('host:save-shortcuts', (event, value: unknown) => {
    guardHost(event.sender.id);
    return saveHostShortcuts(value);
  });
  ipcMain.handle('host:preference-action', async (event, action: unknown) => {
    guardHost(event.sender.id);
    if (shuttingDown) return;
    switch (action) {
      case 'importConfiguration': return transferConfiguration('import');
      case 'exportConfiguration': return transferConfiguration('export');
      case 'viewEventLogs': return eventLogWindow.open();
      case 'copyLiveQueueQr': return applyLiveQueueAction('copyQr');
      default: throw new Error('Invalid preference action.');
    }
  });
  ipcMain.handle('host:edit-shortcuts-file', async event => {
    guardHost(event.sender.id);
    const error = await shell.openPath(shortcutsPath);
    if (error) throw new Error('Could not open keybindings.json in your default editor. Use Advanced Settings → External Configuration to show it in the file manager.');
  });
  ipcMain.handle('host:get-missing-song-reviews', event => { guardHost(event.sender.id); return store.missingSongReviews(); });
  ipcMain.handle('host:set-missing-song-status', (event, id: unknown, expected: unknown, next: unknown) => {
    guardHost(event.sender.id);
    if (typeof id !== 'string' || !isMissingSongStatus(expected) || !isMissingSongStatus(next)) throw new Error('Invalid missing-song review.');
    const changed = store.setMissingSongStatus(id, expected, next); if (changed) publishMissingRequests(); return changed;
  });
  ipcMain.handle('host:get-missing-song-requests', event => { guardHost(event.sender.id); return store.missingSongRequests(); });
  ipcMain.handle('host:add-missing-song-request', (event, input: unknown) => {
    guardHost(event.sender.id);
    const request = normalizeMissingRequest(input);
    if (!request) return { ok: false, error: 'Enter a singer and song title within the length limits.' };
    store.addMissingSongRequest({ ...request, id: randomUUID(), createdAt: new Date().toISOString() });
    publishMissingRequests();
    return { ok: true };
  });
  ipcMain.handle('host:app-version', event => { guardHost(event.sender.id); return app.getVersion(); });
  discoverClient = new DiscoverClient(app.getPath('userData'), () => !shuttingDown && settings.sourceVisibility.karaokenerds);
  scheduleDiscoverScan();
  discoverUpdates = setInterval(scheduleDiscoverScan, 6 * 3600000);
  discoverUpdates.unref();
  ipcMain.handle('host:refresh-discover', event => {
    guardHost(event.sender.id);
    requestDiscoverRefresh();
  });
  ipcMain.handle('host:catalog-discover', async (event, query: unknown) => {
    guardHost(event.sender.id);
    if (shuttingDown || !discoverClient || !validDiscoverQuery(query)) return { status: 'unavailable' };
    const show = state.showId;
    const result = await discoverClient.request(discoverScope(true), query);
    if (shuttingDown || state.showId !== show) return { status: 'unavailable' };
    return result;
  });
  ipcMain.handle('host:latest-community-tracks', (event, cursor: unknown) => {
    guardHost(event.sender.id);
    if (cursor !== undefined && (typeof cursor !== 'string' || cursor.length > 100)) throw new Error('Invalid latest-tracks cursor.');
    if (!settings.sourceVisibility.karaokenerds || !settings.latestTrackDays || !communityBrowser || shuttingDown)
      return { status: 'ready', tracks: [], limited: false, lastSuccess: null };
    const result = communityBrowser.latest(settings.latestTrackDays, cursor as string | undefined);
    const blacklist = compileSongBlacklist(settings);
    return result.status === 'ready' ? { ...result, tracks: withKnownVideoDurations(result.tracks.filter(row => !blacklist.isBlocked(row))) } : result;
  });
  ipcMain.handle('host:provider-catalog-status', event => { guardHost(event.sender.id); return providerCatalog.status(ACCOUNT_CATALOG_IDS); });
  ipcMain.handle('host:provider-catalog-search', (event, query: unknown, scope: unknown) => {
    guardHost(event.sender.id);
    if (scope === undefined) return providerCatalog.search(query);
    if (scope === 'account-services') return providerCatalog.search(query, ACCOUNT_CATALOG_IDS);
    throw new Error('Choose a valid catalog search scope.');
  });
  ipcMain.handle('host:singa-finish', (event, input: unknown) => { guardHost(event.sender.id); return finishSingaTurn(input); });
  ipcMain.handle('host:open-karaoke-on-demand-catalog', async event => {
    guardHost(event.sender.id);
    await shell.openExternal('https://karaokeondemand.com/catalog');
  });
  ipcMain.handle('host:provider-catalog-open', async (event, input: unknown) => {
    guardHost(event.sender.id);
    if (!input || typeof input !== 'object' || !isProviderCatalogId((input as any).provider) || typeof (input as any).id !== 'string') throw new Error('Choose a current provider search result.');
    const value = providerCatalog.url((input as any).provider, (input as any).id);
    if (!value) throw new Error('Search again to open an available official provider page.');
    await shell.openExternal(value);
  });
  ipcMain.handle('host:provider-catalog-choose-profile', async (event, provider: unknown) => {
    guardHost(event.sender.id);
    if (!isProviderCatalogId(provider) || (provider !== 'sunfly' && provider !== 'stingray')) throw new Error('Public catalogs do not need a credential file.');
    if (!host || shuttingDown || choosingProviderProfile) return providerCatalog.status();
    choosingProviderProfile = true;
    try {
      const chosen = await dialog.showOpenDialog(host, { title: `Choose Private ${provider === 'stingray' ? 'Stingray Developer JSON' : 'Sunfly Access Key'} Profile`, properties: ['openFile'] });
      if (!chosen.canceled && chosen.filePaths[0] && !shuttingDown) await settingsUpdates.run(() => {
        persistSearchSettings({ ...settings, providerCatalogEnabled: true,
          sourceVisibility: { ...settings.sourceVisibility, [provider]: true },
          providerCatalogProfiles: { ...settings.providerCatalogProfiles, [provider]: chosen.filePaths[0] } });
        settingsCreated = false;
        publishSettings();
      });
      return providerCatalog.status();
    } finally { choosingProviderProfile = false; }
  });
  ipcMain.handle('host:provider-catalog-clear-profile', async (event, provider: unknown) => {
    guardHost(event.sender.id);
    if (!isProviderCatalogId(provider)) throw new Error('Choose a provider.');
    await settingsUpdates.run(() => {
      settings = writeSettings(settingsPath, { ...settings, providerCatalogProfiles: { ...settings.providerCatalogProfiles, [provider]: '' } });
      host?.webContents.send('host:settings', settings);
    });
    return providerCatalog.status();
  });
  ipcMain.handle('host:choose-catalog-config', async event => {
    guardHost(event.sender.id); if (!host || shuttingDown) return null;
    const selected = await dialog.showOpenDialog(host, {title:'Choose private shared catalog configuration',properties:['openFile'],filters:[{name:'Catalog client configuration',extensions:['json']}]});
    return selected.canceled || shuttingDown ? null : selected.filePaths[0] ?? null;
  });
  ipcMain.handle('host:catalog-status', async (event, path: unknown) => {
    guardHost(event.sender.id); if (!sharedCatalog || shuttingDown) return {status:'unavailable'};
    if (path !== undefined && (typeof path !== 'string' || path.length > 4096)) return {status:'configuration-error'};
    const requested = typeof path === 'string' ? path || join(app.getPath('userData'), 'catalog-connection.json') : catalogConfigFile();
    const defaultRequested = path === '' || path === undefined && !settings.sharedCatalogConfigFile;
    if (defaultRequested && !existsSync(requested)) return sharedCatalog.publicStatus(!settings.sharedCatalogConfigFile);
    return sharedCatalog.status(requested, requested === catalogConfigFile());
  });
  ipcMain.handle('host:get-settings', event => { guardHost(event.sender.id); return { settings, path: settingsPath, created: settingsCreated, systemPrefersDark: nativeTheme.shouldUseDarkColors }; });
  ipcMain.handle('host:youtube-cookies-default-status', async event => {
    guardHost(event.sender.id);
    if (event.senderFrame !== event.sender.mainFrame || shuttingDown) throw new Error('Operation unavailable');
    const profile = app.getPath('userData');
    return { path: join(profile, DEFAULT_YOUTUBE_COOKIES_FILENAME), available: await youtubeCookieDefaultAvailable(profile) };
  });
  ipcMain.handle('host:choose-youtube-cookies-file', async event => {
    guardHost(event.sender.id);
    if (!host || event.senderFrame !== event.sender.mainFrame || shuttingDown) return null;
    const selected = await dialog.showOpenDialog(host, {
      title: 'Choose YouTube cookies file', properties: ['openFile'],
      defaultPath: settings.ytDlpCookiesFile || join(app.getPath('userData'), DEFAULT_YOUTUBE_COOKIES_FILENAME),
      filters: [{ name: 'Cookie text files', extensions: ['txt'] }],
    });
    return selected.canceled || shuttingDown ? null : selected.filePaths[0] ?? null;
  });
  ipcMain.handle('host:media-tool-status', async (event, channel: unknown) => {
    guardHost(event.sender.id);
    if (!isYtDlpChannel(channel)) throw new Error('Invalid yt-dlp release channel.');
    const [downloader, tools] = await Promise.all([mediaTools().status(channel), ffmpegStatus()]);
    return { ytDlpVersion: downloader.version, ytDlpReady: downloader.ready, ...tools };
  });
  ipcMain.handle('host:prepare-media-downloader', async (event, channel: unknown) => {
    guardHost(event.sender.id);
    if (shuttingDown || !isYtDlpChannel(channel)) throw new Error('Cannot prepare this yt-dlp build.');
    try { await mediaTools().prepare(channel); return { ok: true }; }
    catch (error) {
      diagnostics?.record('media-tool-prepare-failed');
      return { ok: false, error: error instanceof ManagedMediaToolsError ? error.message : 'Could not prepare the verified yt-dlp build.' };
    }
  });
  ipcMain.handle('host:install-ffmpeg', async event => {
    guardHost(event.sender.id);
    if (shuttingDown) throw new Error('Application is shutting down.');
    try { await installMissingFfmpeg(); return { ok: true }; }
    catch (error) { return { ok: false, error: error instanceof Error ? error.message : 'FFmpeg installation failed.' }; }
  });
  ipcMain.handle('host:rating-keys', (event, ids: unknown) => {
    guardHost(event.sender.id);
    if (!Array.isArray(ids) || ids.length > 1000 || ids.some(id => typeof id !== 'string' || id.length > 500)) throw new Error('Choose a bounded list of library recordings.');
    const keys: Record<string, RecordingKey> = {};
    for (const id of ids) {
      const version = state.versions.find(item => item.id === id);
      if (!version) continue;
      const key = recordingKeyFor(version.source, store.media(id)?.fingerprint);
      if (key) keys[id] = key;
    }
    return keys;
  });
  ipcMain.handle('host:rating-lookup', (event, keys: unknown) => { guardHost(event.sender.id); return hostRatings.lookup(keys); });
  ipcMain.handle('host:rating-vote', (event, key: unknown, value: unknown) => { guardHost(event.sender.id); return hostRatings.vote(key, value); });
  ipcMain.handle('host:rating-choose-profile', async event => {
    guardHost(event.sender.id); if (!host || shuttingDown) return null;
    const selected = await dialog.showOpenDialog(host, { title: 'Choose Private Rating Profile', properties: ['openFile'], filters: [{ name: 'Rating Profile JSON', extensions: ['json'] }] });
    return selected.canceled || shuttingDown ? null : selected.filePaths[0] ?? null;
  });
  ipcMain.handle('host:rating-profile-status', async (event, file: unknown) => {
    guardHost(event.sender.id);
    if (file !== undefined && (typeof file !== 'string' || file.length > 4096)) return { status: 'configuration-error' };
    const requested = typeof file === 'string' && file ? file : join(app.getPath('userData'), 'rating-connection.json');
    return new SongRatingsConnection(requested, { requireConfig: typeof file === 'string' && !!file }).lookup([]);
  });
  ipcMain.handle('host:choose-lyric-backdrop', async event => {
    guardHost(event.sender.id);
    if (!host || shuttingDown) return null;
    const picked = await dialog.showOpenDialog(host, { title: 'Choose Lyric Backdrop Video', properties: ['openFile'], filters: [{ name: 'MP4 Video', extensions: ['mp4'] }] });
    if (picked.canceled || !picked.filePaths[0] || shuttingDown) return null;
    await validateLyricBackdropFile(picked.filePaths[0]);
    return picked.filePaths[0];
  });
  ipcMain.handle('host:karaokenerds-search', async (event, query: unknown, cursor?: unknown, filter?: unknown): Promise<LocalCatalogResult> => {
    guardHost(event.sender.id);
    const browse = parseCatalogBrowseFilter(filter);
    if (filter !== undefined && !browse) return { status: 'invalid-request', tracks: [], limited: false, lastSuccess: null };
    return searchKaraokeNerds(query, cursor, undefined, browse);
  });
  ipcMain.handle('host:request-catalog-track', (event, input: unknown) => { guardHost(event.sender.id); if (!settings.sourceVisibility.karaokenerds) return { ok: false, error: 'Karaoke Nerds search is disabled in Sources.' }; return commitCatalogRequest(input); });
  ipcMain.handle('host:add-youtube', async (event, input: unknown) => {
    guardHost(event.sender.id);
    if (shuttingDown || !isRecord(input) || !shortString(input.title) || typeof input.artist !== 'string' || input.artist.length > 500) return { ok: false, error: 'Enter a song title and optional artist.' };
    if (input.discoveryOrigin !== undefined && input.discoveryOrigin !== 'karaokenerds') return { ok: false, error: 'Invalid discovery source.' };
    if (input.discoveryOrigin === 'karaokenerds' && !settings.sourceVisibility.karaokenerds) return { ok: false, error: 'Karaoke Nerds search is disabled in Sources.' };
    if (compileSongBlacklist(settings).isBlocked({ title: input.title, artist: input.artist })) return { ok: false, error: 'This song or artist is blacklisted in Preferences.' };
    const videoId = youtubeIdentity(input.url);
    if (!videoId) return { ok: false, error: 'Enter a valid YouTube video link or ID.' };
    const existing = state.versions.find(version => version.source?.provider === 'youtube' && version.source.videoId === videoId);
    const brandSlug = typeof input.brandSlug === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]{0,199}$/.test(input.brandSlug) ? input.brandSlug : undefined;
    if (existing) return isVersionAllowed(state, existing.id, settings) ? {ok:true,versionId:existing.id,notice:'Already in your library. Video downloads when queued.'} : {ok:false,error:'This recording is unavailable under the current show policy.'};
    const id = randomUUID();
    const result = perform({ type: 'addVersion', version: { id, title: input.title.trim(), artist: input.artist.trim(), rating: 'unrated', source: { provider: 'youtube', videoId, ...(brandSlug ? {brandSlug} : {}) }, ...(input.discoveryOrigin === 'karaokenerds' ? { discoveryOrigin: 'karaokenerds' as const } : {}) } });
    if (!result.ok) return { ok: false, error: result.message };
    return {ok:true,versionId:id,notice:'Added to your library. Video downloads when queued, or choose Download Video to save it now.'};
  });
  ipcMain.handle('host:karaokenerds-open-video', async (event, id: unknown) => {
    guardHost(event.sender.id);
    if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{11}$/.test(id)) return { ok: false, error: 'Invalid YouTube video.' };
    if (!youtubeAudioGate.canOpenPreview({ playbackActive: !!state.playback, playbackTransition, bumperActive: !!bumper && bumper.getState().status !== 'stopped' }))
      return { ok: false, error: 'Stop karaoke and bumper music before opening the YouTube player.' };
    try { await openYouTubePlayer(id); return { ok: true }; }
    catch (error) { return { ok: false, error: error instanceof Error ? error.message : 'Could not open the YouTube player.' }; }
  });
  ipcMain.handle('host:show-report-page', (event, period: unknown, page: unknown) => {
    guardHost(event.sender.id);
    if (!showReports || shuttingDown || (period !== 'all' && period !== '30' && period !== '90') ||
        typeof page !== 'number' || !Number.isSafeInteger(page) || page < 0) throw new Error('Show reports are unavailable.');
    return showReports.page(period, page, Date.now());
  });
  ipcMain.handle('host:show-report-tracks', (event, id: unknown, page: unknown) => {
    guardHost(event.sender.id);
    if (!showReports || shuttingDown || typeof id !== 'string' || !/^[a-f0-9-]{36}$/.test(id) ||
        typeof page !== 'number' || !Number.isSafeInteger(page) || page < 0) throw new Error('Show details are unavailable.');
    return showReports.details(id, page);
  });
  ipcMain.handle('host:finish-show-report', event => {
    guardHost(event.sender.id);
    if (!showReports || shuttingDown) throw new Error('Show reports are unavailable.');
    if (state.playback) throw new Error('Stop the current track before ending the show report.');
    showReports.finish(Date.now());
  });
  ipcMain.handle('host:edit-home-assistant-entities', event => {
    guardHost(event.sender.id);
    if (event.senderFrame !== event.sender.mainFrame || shuttingDown) throw new Error('Operation unavailable');
    return editHomeAssistantEntities();
  });
  ipcMain.handle('host:home-assistant-mqtt-status', event => {
    guardHost(event.sender.id);
    if (event.senderFrame !== event.sender.mainFrame || shuttingDown) throw new Error('Operation unavailable');
    return homeAssistantStatus();
  });
  ipcMain.handle('host:home-assistant-mqtt-save', (event, input: unknown) => {
    guardHost(event.sender.id);
    if (event.senderFrame !== event.sender.mainFrame || shuttingDown) throw new Error('Operation unavailable');
    return homeAssistantUpdates.run(async () => {
      if (shuttingDown || !senderIsHost(event.sender.id) || event.senderFrame !== event.sender.mainFrame) throw new Error('Operation unavailable');
      await homeAssistantSettings.save(input);
      await reconcileHomeAssistant();
      return homeAssistantStatus();
    });
  });
  ipcMain.handle('host:home-assistant-mqtt-control-key', async event => {
    guardHost(event.sender.id);
    if (event.senderFrame !== event.sender.mainFrame || shuttingDown) throw new Error('Operation unavailable');
    const key = await homeAssistantSettings.getControlKey();
    if (shuttingDown || !senderIsHost(event.sender.id) || event.senderFrame !== event.sender.mainFrame) throw new Error('Operation unavailable');
    clipboard.writeText(key);
  });
  ipcMain.handle('host:get-local-show-presence', event => {
    guardHost(event.sender.id);
    return localShowPresenceConsent.get();
  });
  ipcMain.handle('host:set-local-show-presence', (event, enabled: unknown) => {
    guardHost(event.sender.id);
    if (shuttingDown || typeof enabled !== 'boolean') throw new Error('Show activity preferences are unavailable.');
    if (!enabled) localShowPresence?.setEnabled(false);
    try {
      const saved = localShowPresenceConsent.set(enabled);
      if (saved) localShowPresence?.setEnabled(true);
      return saved;
    } catch {
      throw new Error(enabled ? 'Could not enable local show reporting.' :
        'Reporting stopped for this run. The preference could not be saved. Try again before restarting.');
    }
  });
  ipcMain.handle('host:remote-controller-status', event => { guardHost(event.sender.id); return remoteController.status(); });
  ipcMain.handle('host:remote-controller-credentials', (event, input: unknown) => { guardHost(event.sender.id); return remoteController.setCredentials(input); });
  ipcMain.handle('host:remote-controller-reveal-password', event => { guardHost(event.sender.id); return remoteController.revealPassword(); });
  ipcMain.handle('host:remote-controller-file', (event, kind: unknown) => { guardHost(event.sender.id); return remoteController.chooseFile(kind); });
  ipcMain.handle('host:remote-controller-start', (event, input: unknown) => {
    guardHost(event.sender.id);
    if (shuttingDown || endShowActive() || restorePending || restoreRequest) throw new Error('Remote host control is unavailable.');
    return remoteController.start(input);
  });
  ipcMain.handle('host:remote-controller-stop', event => { guardHost(event.sender.id); return remoteController.stop(); });
  ipcMain.handle('host:remote-controller-open', event => {
    guardHost(event.sender.id);
    return useControllerUrl('open');
  });
  ipcMain.handle('host:remote-controller-copy-url', event => {
    guardHost(event.sender.id);
    return useControllerUrl('copy-url');
  });
  ipcMain.handle('host:remote-status', event => { guardHost(event.sender.id); return remoteHost.status(); });
  ipcMain.handle('host:internet-status', event => {guardHost(event.sender.id);return internetQueue?.status() ?? {available:false,state:'failed',suggestedSlug:'proper-volume',slug:null,joinUrl:null,guests:[],message:'Internet sessions are unavailable. Reopen the app after checking its installation.'};});
  ipcMain.handle('host:internet-start', async (event, input: unknown) => { guardHost(event.sender.id); await startInternetRoom(input); });
  ipcMain.handle('host:internet-resume', async event => { guardHost(event.sender.id); await resumeInternetRoom(); });
  ipcMain.handle('host:internet-toggle', async event => { guardHost(event.sender.id); await toggleInternetRoom(); });
  ipcMain.handle('host:internet-cohost', (event, input: unknown) => {
    guardHost(event.sender.id);
    const change = parseCoHostChange(input);
    if (shuttingDown || !internetQueue || !change) throw new Error('Choose a co-host or enter a valid account email.');
    internetQueue.changeCoHost(change);
  });
  ipcMain.handle('host:internet-choose-connection', async event => {
    guardHost(event.sender.id);
    if (shuttingDown || !host || !internetQueue?.status().canImportConnection) throw new Error('Connection file installation is unavailable.');
    const selection = await dialog.showOpenDialog(host, {
      title: 'Choose private internet-session connection file', properties: ['openFile'], filters: [{ name: 'Connection JSON', extensions: ['json'] }],
    });
    if (!selection.canceled && selection.filePaths[0] && !shuttingDown) {
      await internetQueue.importConnection(selection.filePaths[0]);
      localShowPresence?.stopShow();
    }
  });
  ipcMain.handle('host:internet-stop', async event => { guardHost(event.sender.id); await stopInternetRoom(); });
  ipcMain.handle('host:internet-screen-start', async event=>{guardHost(event.sender.id);if(shuttingDown||endShowActive()||!internetQueue)throw new Error('Internet sessions are unavailable.');await internetQueue.startScreen();});
  ipcMain.handle('host:internet-screen-stop', async event=>{guardHost(event.sender.id);await internetQueue?.stopScreen();});
  ipcMain.handle('host:internet-screen-copy', event=>{guardHost(event.sender.id);if(!internetQueue)throw new Error('Internet sessions are unavailable.');return internetQueue.copyScreenLink();});
  ipcMain.handle('host:internet-copy', event=>{guardHost(event.sender.id);return internetQueue?.copyLink();});
  ipcMain.handle('host:internet-open-share', async event => {
    guardHost(event.sender.id);
    await applyLiveQueueAction('openLink');
  });
  ipcMain.handle('host:internet-cohost-link', async (event, action: unknown) => {
    guardHost(event.sender.id);
    if (action !== 'copy' && action !== 'open') throw new Error('Choose how to use the co-host link.');
    const link = mobileCoHostRoomLink(activeRoomClient().status());
    if (!link) throw new Error('Start Live Queue before using the co-host link.');
    if (action === 'open') await shell.openExternal(link);
    else clipboard.writeText(link);
  });
  ipcMain.handle('host:internet-share-menu', (event, source: unknown) => {
    guardHost(event.sender.id);
    if (source !== 'mouse' && source !== 'keyboard') throw new Error('Invalid Live Queue menu source.');
    const context = currentLiveQueueMenu();
    if (!host || !context.shareable || !context.showQr) return;
    Menu.buildFromTemplate(liveQueueMenu(context, dispatchApplicationMenuAction))
      .popup({ window: host, sourceType: source });
  });
  ipcMain.handle('host:internet-revoke', (event,id:unknown)=>{guardHost(event.sender.id);if(typeof id!=='string'||id.length>500)throw new Error('Choose a singer.');internetQueue?.revokeGuest(id);});
  ipcMain.handle('host:remote-choose-certificate', event => { guardHost(event.sender.id); return remoteHost.select('certificate'); });
  ipcMain.handle('host:remote-choose-key', event => { guardHost(event.sender.id); return remoteHost.select('privateKey'); });
  ipcMain.handle('host:remote-open-lan', (event, input: unknown) => {
    guardHost(event.sender.id);
    if (endShowActive()) throw new Error('Wait for End Show to finish.');
    return remoteHost.open(input);
  });
  ipcMain.handle('host:remote-close', event => { guardHost(event.sender.id); return remoteHost.close(); });
  ipcMain.handle('host:remote-invite', (event, ttl: unknown) => { guardHost(event.sender.id); return remoteHost.createInvitation(ttl); });
  ipcMain.handle('host:remote-revoke-invites', event => { guardHost(event.sender.id); return remoteHost.revokeInvitations(); });
  ipcMain.handle('host:remote-revoke-guest', (event, singerId: unknown) => { guardHost(event.sender.id); return remoteHost.revokeGuest(singerId); });
  const djAlerts = new DjAlertDispatcher(() => {
    const localHost = remoteHost, local = localHost.status(), onlineHost = internetQueue, online = onlineHost?.status();
    const rooms: DjAlertRoom[] = [];
    if (local.room === 'open' && local.roomId) rooms.push({ key: 'lan:' + local.roomId, label: 'LAN', available: true,
      guests: local.guests, send: alert => localHost.sendDjAlert(alert) });
    const onlineKey = onlineHost?.djAlertRoomKey();
    if (onlineHost && onlineKey && online) rooms.push({ key: onlineKey, label: 'Internet', available: !!online.joinUrl,
      guests: online.guests, send: alert => onlineHost.sendDjAlert(alert) });
    return rooms;
  });
  ipcMain.handle('host:dj-alert-recipients', event => {
    guardHost(event.sender.id); return djAlerts.context();
  });
  ipcMain.handle('host:send-dj-alert', (event, input: unknown) => {
    guardHost(event.sender.id); return djAlerts.send(input);
  });
  ipcMain.handle('host:desktop-update-status', event => {
    guardHost(event.sender.id);
    return desktopUpdates?.status() ?? { phase: 'unavailable', message: 'Update checks are unavailable for this build.' };
  });
  ipcMain.handle('host:desktop-update-check', event => { guardHost(event.sender.id); return desktopUpdates?.check(true); });
  ipcMain.handle('host:desktop-update-download', event => { guardHost(event.sender.id); return desktopUpdates?.download(); });
  ipcMain.handle('host:desktop-update-install', event => { guardHost(event.sender.id); return upgradeDesktopNow(); });
  ipcMain.handle('host:desktop-update-reveal', event => { guardHost(event.sender.id); return desktopUpdates?.reveal(path => shell.showItemInFolder(path)); });
  ipcMain.handle('host:analytics-documentation', event => { guardHost(event.sender.id); return openDocumentationWindow(host, 'internet-sessions/analytics'); });
  ipcMain.handle('host:control-documentation', event => { guardHost(event.sender.id); return openDocumentationWindow(host, 'local-control-api'); });
  ipcMain.handle('host:save-settings', async (event, value: unknown) => {
    guardHost(event.sender.id);
    if (shuttingDown) throw new Error('The application is closing.');
    return settingsUpdates.run(() => applyDesktopPreferences(applySettingsPatch(settings, value)));
  });
  ipcMain.handle('host:cycle-accent-color', event => {
    guardHost(event.sender.id);
    return settingsUpdates.run(() => {
      settings = writeSettings(settingsPath, { ...settings, accentColor: nextAccentColor(settings.accentColor) });
      settingsCreated = false;
      publishSettings();
      return settings.accentColor;
    });
  });
  ipcMain.handle('host:reveal-config-file', (event, kind: unknown) => {
    guardHost(event.sender.id);
    if (kind !== 'settings' && kind !== 'shortcuts' && kind !== 'log') throw new Error('Invalid configuration file.');
    const path = kind === 'settings' ? settingsPath : kind === 'shortcuts' ? shortcutsPath : diagnostics?.path;
    if (!path || !existsSync(path)) throw new Error('Configuration file is unavailable.');
    shell.showItemInFolder(path);
  });
  ipcMain.handle('host:choose-display-logo', async event => {
    guardHost(event.sender.id);
    if (!host || choosingLogo) return false;
    choosingLogo = true;
    try {
      const result = await dialog.showOpenDialog(host, { title: 'Choose singer display logo', properties: ['openFile'], filters: [{ name: 'PNG or JPEG image', extensions: ['png', 'jpg', 'jpeg'] }] });
      if (result.canceled || !result.filePaths[0]) return false;
      logoData = await saveLogo(result.filePaths[0], logoPath);
      publishDisplay();
      if (host && !host.isDestroyed()) host.webContents.send('host:display-logo', logoData);
      return true;
    } finally { choosingLogo = false; }
  });
  ipcMain.handle('host:get-display-logo', event => { guardHost(event.sender.id); return logoData; });
  ipcMain.handle('host:clear-display-logo', async event => {
    guardHost(event.sender.id);
    if (choosingLogo) throw new Error('Finish choosing a logo first.');
    try { await unlink(logoPath); } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
    logoData = null;
    publishDisplay();
    if (host && !host.isDestroyed()) host.webContents.send('host:display-logo', logoData);
  });
  ipcMain.handle('host:toggle-host-fullscreen', event => { guardHost(event.sender.id); hostFullscreen?.toggle(); });
  ipcMain.handle('host:toggle-display-fullscreen', event => {
    guardHost(event.sender.id);
    if (!display || display.isDestroyed() || !displayFullscreen) throw new Error('Open the singer display first.');
    displayFullscreen.toggle();
  });
  ipcMain.handle('host:toggle-display', async event => {
    guardHost(event.sender.id);
    // Keep the audio renderer alive when the presentation is temporarily hidden.
    if (display && !display.isDestroyed() && display.isVisible()) display.hide();
    else await createDisplay();
  });
  ipcMain.handle('host:queue-display-status', event => { guardHost(event.sender.id); return queueDisplayStatus(); });
  ipcMain.handle('host:queue-display-command', async (event, action: unknown) => {
    guardHost(event.sender.id);
    if (!QUEUE_DISPLAY_ACTIONS.includes(action as QueueDisplayAction)) throw new Error('Invalid Queue Display action.');
    await applyQueueDisplayAction(action as QueueDisplayAction);
  });
  ipcMain.handle('host:open-display', async event => { guardHost(event.sender.id); await createDisplay(); });
  ipcMain.handle('host:play-pause', event => { guardHost(event.sender.id); return hostPlayPause(); });
  ipcMain.handle('host:play-song-now', (event, versionId: unknown) => {
    guardHost(event.sender.id);
    return hostPlayLibrarySong(versionId);
  });
  ipcMain.handle('host:restart-track', event => { guardHost(event.sender.id); return restartCurrentTrack(); });
  ipcMain.handle('host:set-bumper-volume', async (event, bumperVolume: unknown) => {
    guardHost(event.sender.id);
    if (shuttingDown) throw new Error('The application is closing.');
    return settingsUpdates.run(() => {
      settings = writeSettings(settingsPath, applySettingsPatch(settings, { bumperVolume }));
      publishSettings();
      publishDisplay();
      return settings.bumperVolume;
    });
  });
  ipcMain.handle('host:get-bumpers', event => { guardHost(event.sender.id); return bumperInfo(); });
  ipcMain.handle('host:add-bumpers', async event => {
    guardHost(event.sender.id);
    if (!host || !bumper || !bumperCatalog) throw new Error(bumperError || 'Bumper music is unavailable.');
    const selection = await dialog.showOpenDialog(host, { title: 'Choose bumper music', properties: ['openFile', 'multiSelections'], filters: [{ name: 'Audio', extensions: ['mp3', 'm4a', 'wav', 'ogg'] }] });
    if (selection.canceled) return bumperInfo();
    const errors: string[] = [];
    for (const path of selection.filePaths) { try { bumperCatalog.addSelectedFile(path); } catch (error) { errors.push(error instanceof Error ? error.message : String(error)); } }
    publishBumper();
    if (errors.length) throw new Error(`Some files could not be added: ${errors.join(' ')}`);
    return bumperInfo();
  });
  ipcMain.handle('host:remove-bumper', async (event, id: unknown) => {
    guardHost(event.sender.id);
    if (!bumper || !bumperCatalog || typeof id !== 'string') throw new Error('Bumper music is unavailable.');
    await bumper.removeTrack(id, () => bumperCatalog!.remove(id)); publishBumper(); return bumperInfo();
  });
  ipcMain.handle('host:start-bumper', async (event, id: unknown) => {
    guardHost(event.sender.id);
    if (typeof id !== 'string') throw new Error('Choose a bumper track.');
    await startManualBumper(id);
    return bumperInfo();
  });
  ipcMain.handle('host:stop-bumper', async event => {
    guardHost(event.sender.id);
    await stopManualBumper();
    return bumperInfo();
  });
  ipcMain.handle('host:import', async (event, kind: unknown) => {
    guardHost(event.sender.id);
    if (kind !== undefined && kind !== 'files' && kind !== 'folder' && kind !== 'choose') throw new Error('Invalid import type.');
    return importFiles(kind ?? 'files');
  });
  ipcMain.handle('host:local-folder-groups', event => { guardHost(event.sender.id); return localFolderGroups(); });
  ipcMain.handle('host:refresh-local-library', event => { guardHost(event.sender.id); return refreshLocalLibrary(); });
  ipcMain.handle('host:import-status', event => { guardHost(event.sender.id); return importJob?.snapshot() ?? null; });
  ipcMain.handle('host:import-cancel', (event, id: unknown) => {
    guardHost(event.sender.id);
    if (typeof id !== 'string' || id.length > 128) throw new Error('Invalid import.');
    return importJob?.cancel(id) ?? false;
  });
  ipcMain.handle('host:import-results', (event, id: unknown, offset: unknown, limit: unknown) => {
    guardHost(event.sender.id);
    if (!importJob || typeof id !== 'string' || id.length > 128 || typeof offset !== 'number' || typeof limit !== 'number') throw new Error('Invalid import results request.');
    return importJob.page(id, offset, limit);
  });
  ipcMain.handle('host:command', async (event, input: unknown) => {
    guardHost(event.sender.id);
    const command = validateCommand(input);
    if (!command) return { ok: false, error: 'Invalid or unsupported command.' };
    return executeHostCommand(command);
  });
  ipcMain.handle('host:applause-trigger', async event => {
    guardHost(event.sender.id);
    const result = await requestApplause({ role: 'host', id: 'host' }, randomUUID(), state.showId, state.hostEpoch, state.revision);
    return result.ok ? { ok: true } : { ok: false, error: result.message };
  });
  ipcMain.on('queue-display:ready', event => queueDisplay.rendererReady(event));
  ipcMain.on('display:ready', event => {
    if (!shuttingDown && senderIsDisplay(event.sender.id)) {
      queuedVideoStart = null;
      if (!displayReady) trackAdjustments.outputReady();
      displayReady = true; bumperOutput?.displayReady();
      void (bumper?.setOutputAvailable(true) ?? Promise.resolve()).then(startLaunchBumper).catch(error => { bumperError = String(error); publishBumper(); });
      publishDisplay(); publishBumper(); showAdvance.changed();
    }
  });
  ipcMain.on('display:bumper-ack', (event, value: unknown) => { if (senderIsDisplay(event.sender.id)) bumperOutput?.acknowledge(value); });
  ipcMain.on('display:applause-result', (event, value: unknown) => { if (senderIsDisplay(event.sender.id)) applauseOutput.acknowledge(value); });
  ipcMain.on('display:photo-result', (event, value: unknown) => {
    if (senderIsDisplay(event.sender.id) && event.senderFrame === event.sender.mainFrame) photoOutput.acknowledge(value);
  });
  ipcMain.on('display:photo-cleared', (event, id: unknown) => {
    if (!photoClearId || id !== photoClearId || !senderIsDisplay(event.sender.id) || event.senderFrame !== event.sender.mainFrame) return;
    photoClearId = undefined;
    singerCapture.invalidate();
  });
  ipcMain.on('display:bumper-event', (event, value: unknown) => {
    if (!senderIsDisplay(event.sender.id) || !bumper || !isRecord(value) || typeof value.generation !== 'string') return;
    if (value.type === 'ended') void bumper.ended(value.generation).catch(error => { bumperError = String(error); publishBumper(); });
    else if (value.type === 'position' && typeof value.position === 'number') bumper.rememberPosition(value.generation, value.position);
    else if (value.type === 'error' && bumper.getState().generation === value.generation) {
      showAdvance.cancel(); automaticBumper.cancel();
      bumperError = 'Bumper audio could not play. Check the output and try again.';
      void bumper.setOutputAvailable(false).catch(error => { bumperError = String(error); }).finally(publishBumper);
    }
  });
  ipcMain.on('display:shortcut', async (event, action: unknown, generation: unknown) => {
    if (!senderIsDisplay(event.sender.id) || event.senderFrame !== event.sender.mainFrame || typeof action !== 'string' ||
      !SHORTCUT_ACTIONS.some(item => item.id === action && (item.scope === 'application' || item.scope === 'player'))) return;
    if (action === 'toggleFullscreen') { displayFullscreen?.toggle(); return; }
    const offset = seekShortcutOffset(action as ShortcutAction);
    if (offset !== undefined) {
      if (shortString(generation)) reportPlaybackShortcutResult(await seekPlaybackBy(generation, offset));
      return;
    }
    if (isPlaybackVolumeAction(action)) { reportPlaybackShortcutResult(await changePlaybackVolume(action)); return; }
    if (action === 'playPause' || action === 'previous' || action === 'stop') {
      const result = action === 'playPause' ? await hostPlayPause() : action === 'previous' ? await restartCurrentTrack() : await executeHostCommand({ type: 'stop' });
      reportPlaybackShortcutResult(result);
      return;
    }
    dispatchHostAction(action as AppAction);
  });
  ipcMain.on('display:media-session', (event, action: unknown, generation: unknown) => {
    if (!senderIsDisplay(event.sender.id) || event.senderFrame !== event.sender.mainFrame ||
        !shortString(generation) || generation !== state.playback?.generationId) return;
    if (action === 'play' || action === 'pause' || action === 'stop' || action === 'next' || action === 'previous')
      dispatchHardwarePlayback(action, 'session', generation);
  });
  ipcMain.handle('host:playback-volume', (event, action: unknown) => {
    guardHost(event.sender.id);
    return isPlaybackVolumeAction(action) ? changePlaybackVolume(action) : { ok: false, error: 'Invalid volume action.' };
  });
  ipcMain.handle('host:seek-relative', (event, generation: unknown, offset: unknown) => {
    guardHost(event.sender.id);
    if (!shortString(generation) || offset !== -60 && offset !== -10 && offset !== 10 && offset !== 60)
      return { ok: false, error: 'Invalid relative seek.' };
    return seekPlaybackBy(generation, offset);
  });
  ipcMain.handle('host:incident-action', (event, input: unknown) => {
    guardHost(event.sender.id);
    const action = parseIncidentAction(input);
    if (!action) throw new Error('Invalid incident action.');
    return incidentOperation(action);
  });
  ipcMain.on('host:incident-window', (event, visible: unknown) => {
    guardHost(event.sender.id);
    incidentLogsVisible = visible === true;
    refreshApplicationMenu();
  });
  ipcMain.handle('host:incident-draft', (event, id: unknown) => {
    guardHost(event.sender.id);
    if (!Number.isSafeInteger(id) || Number(id) < 1) throw new Error('Invalid incident.');
    const url = new URL('https://github.com/thepropervolume/proper-karaoke-booth/issues/new');
    url.searchParams.set('title', 'KaraBooth playback or show problem');
    url.searchParams.set('body', 'KaraBooth ' + app.getVersion() + ' on ' + process.platform +
      '\n\nWhat happened?\n\nSteps to reproduce\n\nPlease omit private song, room and account information.');
    return shell.openExternal(url.href);
  });
  ipcMain.handle('host:get-track-adjustments', event => { guardHost(event.sender.id); return trackAdjustments.snapshot(); });
  ipcMain.handle('host:apply-track-adjustment', (event, input: unknown) => {
    guardHost(event.sender.id);
    if (shuttingDown || !displayReady) throw new Error('The singer player is unavailable.');
    trackAdjustments.apply(input);
    publishDisplay();
  });
  ipcMain.handle('host:save-track-adjustment', (event, input: unknown) => {
    guardHost(event.sender.id);
    if (shuttingDown || !displayReady) throw new Error('The singer player is unavailable.');
    trackAdjustments.save(input);
  });
  ipcMain.handle('host:check-track-adjustment', (event, input: unknown) => {
    guardHost(event.sender.id);
    if (shuttingDown || !displayReady) throw new Error('The singer player is unavailable.');
    trackAdjustments.check(input);
    publishDisplay();
  });
  ipcMain.handle('host:get-timeline', event => { guardHost(event.sender.id); return timelineState(); });
  ipcMain.handle('host:seek', async (event, input: unknown) => {
    guardHost(event.sender.id);
    if (shuttingDown || playbackTransition || !displayReady) return { ok: false, error: 'The player is not ready to seek.' };
    queuedVideoStart = null;
    timelineState();
    return playbackTimeline.seek(input);
  });
  ipcMain.on('display:event', (event, value: unknown) => {
    if (!senderIsDisplay(event.sender.id) || !isRecord(value)) return;
    // Closing a decoder can emit one last checkpoint/ended event. The store
    // must remain closed once the shutdown drain has completed.
    if (storeClosed || shuttingDown && value.type !== 'seek-result') return;
    if(value.type==='silenced' && typeof value.generation==='string'){void automaticBumper.acknowledge(value.generation);return;}
    if (value.type === 'audio-route') {
      if (value.generation !== undefined && value.generation !== state.playback?.generationId) return;
      if (value.route === 'system' || value.route === 'fallback' || value.route === 'selected') publishAudioRoute(value.route);
      return;
    }
    if(!state.playback || value.generation !== state.playback.generationId || singaRecording(state, state.playback.requestId)) return;
    if (queuedVideoStart?.generation === value.generation &&
        typeof value.position === 'number' && value.position > 0) queuedVideoStart = null;
    if (value.type === 'tempoApplied' || value.type === 'tempoUnavailable' || value.type === 'keyApplied' || value.type === 'keyUnavailable') {
      if (displayReady) trackAdjustments.acknowledge(value);
      return;
    }
    if (value.type === 'timeline') {
      if (typeof value.position === 'number' && typeof value.duration === 'number' && typeof value.seekable === 'boolean' &&
          playbackTimeline.report(state.playback.generationId, { position: value.position, duration: value.duration, seekable: value.seekable })) {
        if (!restorePending) rememberVerifiedVideoDuration(state.playback.generationId, value.duration);
        if (state.playback.status === 'playing' && !restorePending) {
          const timeline = playbackTimeline.snapshot();
          localShowPresence?.observePlayback(state.playback.generationId, timeline.position);
          if (showReports && !timeline.seeking) {
            const request = state.requests.find(item => item.id === state.playback?.requestId);
            const version = state.versions.find(item => item.id === request?.versionId);
            const generation = state.playback.generationId;
            if (request && version) writeShowReport(reports => reports.observe(state.showId, {
              generation, version, singerIds: performerIds(request),
            }, timeline.position, Date.now()));
          }
        }
        publishTimeline();
      }
      return;
    }
    if (value.type === 'seek-result') {
      const pending = typeof value.id === 'string' ? pendingSeeks.get(value.id) : null;
      if (pending?.generation === value.generation) {
        if (value.ok === true && typeof value.position === 'number' && Number.isFinite(value.position)) pending.resolve(value.position);
        else pending.reject();
      }
      return;
    }
    // A failed decoder can reset currentTime to zero. Preserve the last
    // durable checkpoint in that case so Retry does not restart the song.
    if (!playbackTimeline.snapshot().seeking && typeof value.position === 'number' && Number.isFinite(value.position) && value.position >= 0 &&
        (value.type !== 'error' || value.position > 0)) store.checkpoint(state.playback.generationId, value.position);
    if (value.type === 'ended' && state.playback.status === 'playing') perform({ type: 'complete', generationId: state.playback.generationId }, 'engine');
    else if (value.type === 'output-error') {
      if (typeof value.revision !== 'number' || !Number.isSafeInteger(value.revision) || value.revision <= 0) return;
      const pending = outputRecovery?.generation === state.playback.generationId ? outputRecovery : null;
      if (pending && value.revision <= pending.revision) return;
      const failed = value.preferenceChanged !== true;
      queuedVideoStart = null;
      showAdvance.cancel(); automaticBumper.cancel(); startupBumperPending = false;
      outputRecovery = { generation: state.playback.generationId, revision: value.revision, reported: failed || pending?.reported === true };
      singerCapture.invalidate();
      const paused = pauseForOutputLoss();
      if (failed && (paused || !pending?.reported)) {
        if (paused && !pending?.reported) saveIncident('stall', 'Audio output interrupted',
          'The player paused. Check the audio device and press Play to resume. The recording is still available.');
        eventLog?.record('warning', 'Playback', 'Audio output is unavailable.');
        publishAudioRoute(paused ? 'paused' : 'unavailable');
      }
    } else if (value.type === 'error') {
      const startup = queuedVideoStart;
      queuedVideoStart = null;
      showAdvance.cancel(); automaticBumper.cancel(); startupBumperPending = false;
      const { generationId, requestId, status } = state.playback;
      if (['MEDIA_ERR_DECODE', 'MEDIA_ERR_SRC_NOT_SUPPORTED', 'decode', 'requires-premix'].includes(String(value.code)) &&
          playbackFault(generationId, 'decoder', 'The player could not decode this recording (' + value.code + ').')) return;
      if (startup?.generation === generationId && startup.requestId === requestId &&
          status === 'playing' && displayReady && event.senderFrame === event.sender.mainFrame &&
          !playbackTransition && !hostTransport.busy() && !playbackTimeline.snapshot().seeking &&
          (isInitialVideoFailure(value) || !!currentNativeTpvKit() && value.position === 0 && (value.code === 'decode' || value.code === 'requires-premix')) &&
          store.position(generationId) === 0 && startup.current() &&
          (startup.automatic === 'queued' ? settings.autoStartQueued : startup.automatic !== 'advance' || settings.autoAdvance)) {
        try {
          const deferred = deferStagedPlayback(requestId, generationId);
          if (deferred) {
            const versionId = state.requests.find(item => item.id === requestId)?.versionId;
            const track = state.versions.find(version => version.id === versionId);
            const detail = track?.localFormat === 'tpvkit' ? 'The TPV Kit audio could not be decoded before playback started.' :
              value.code === 'MEDIA_ERR_SRC_NOT_SUPPORTED' ? 'The file or its video codec is unsupported.' : 'The video could not be decoded before playback started.';
            reportQueuedStartProblem(detail, undefined,
              recoveryForMedia(versionId), requestId, true);
            if (deferred === 'continue') {
              if (startup.automatic) showAdvance.arm(startup.automatic);
              else if (startup.current()) void hostPlayPause(startup.current).then(result => {
                if (!result.ok && !result.noticeReported && !shuttingDown)
                  reportQueuedStartProblem(result.error || 'The next song could not start.', result.preparing, result.mediaRecovery);
              });
            }
            return;
          }
        } catch { /* Preserve the current turn if the queue update could not be saved. */ }
      }
      verifiedPlayback = null;
      pauseForOutputLoss();
      if (reportedMediaError !== value.generation) {
        reportedMediaError = value.generation as string;
        const versionId = state.requests.find(item => item.id === requestId)?.versionId;
        const kit = state.versions.find(version => version.id === versionId)?.localFormat === 'tpvkit';
        const detail = kit ? 'The TPV Kit audio could not be decoded. Press Play to retry or return the song to the queue and relink its original file.' : mediaErrorDetail(value.code);
        reportQueuedStartProblem('Playback paused. ' + detail, undefined, recoveryForMedia(versionId), requestId);
      }
    }
  });
  screen.on('display-added', () => queueDisplay.displaysChanged());
  screen.on('display-removed', (_event, removed) => {
    queueDisplay.displaysChanged(removed.id);
    if (displayOutputIds.has(removed.id) && display && !display.isDestroyed() && display.isVisible()) {
      showAdvance.cancel(); automaticBumper.cancel(); startupBumperPending = false;
      if (pauseForOutputLoss()) warnDisplayLoss();
      display.hide();
    }
  });
  if (shuttingDown) return;
  createHost();
  broadcast();
  // A restored/imported show must never reuse a former room's private grant.
  if (app.commandLine.hasSwitch(restoreRestartSwitch)) internetQueue?.invalidateRecovery();
  else void internetQueue?.startup().catch(() => {
    if (!shuttingDown) eventLog?.record('warning', 'Live Queue', 'Live Queue could not reopen. Open Live Queue to review its status.');
  });
  void karaFunAccount.restore();
  void partyTymeAccount.restore();
  void dropboxCloud?.restore().catch(() => {});
  void managedLibrary?.restore().catch(() => {});
  void ensureSingerDisplayReady(false).catch(error => { bumperError = error instanceof Error ? error.message : 'The preview player could not start.'; publishBumper(); });
  try { await reconcileLocalControl(); } catch { /* Core local show operation remains available. */ }
  void homeAssistantUpdates.run(reconcileHomeAssistant);
  syncQueuedDownloads();
  syncBulkVideoCache();
  }).catch(error => {
    if (shuttingDown) return;
    startupSplash?.dismiss();
    startupSplash = null;
    diagnostics?.record('startup-failed');
    console.error('Unable to start application:', error);
    dialog.showErrorBox('Unable to start The Proper Volume Karaoke', error instanceof Error ? error.message : String(error));
    app.quit();
  });
}
let quitStarted = false, quitReady = false, storeClosed = false;
let updateHandoffStarted = false, updateHandoffAllowed = true;
function closeStore(): void { if (!storeClosed && store) { storeClosed = true; communityBrowser?.close(); store.close(); } }
async function finishShowRestore(candidate: PreparedShowRestore): Promise<void> {
  updateHandoffAllowed = false;
  try { await candidate.install(destination => store.backupBeforeRestore(destination), closeStore); }
  catch {
    closeStore();
    dialog.showErrorBox('Show restore stopped', 'Booth kept the current show. Close other tools using its database, check app data permissions and free space, then try again.');
  } finally { await candidate.discard().catch(() => {}); }
  const restartFlag = `--${restoreRestartSwitch}`;
  app.relaunch({ args: [...process.argv.slice(1).filter(arg => arg !== restartFlag && !sessionLaunchFile(arg, process.cwd())), restartFlag] });
}
async function stopBeforeRestore(): Promise<void> {
  if (!restorePending) return;
  await restorePending.discard().catch(() => {});
  dialog.showErrorBox('Show restore stopped', 'Booth could not finish shutting down. Your current show is unchanged. Reopen Booth, end any active sessions and imports, then try again.');
}
function waitForImport(job: ImportJob<ImportedSong>): Promise<boolean> {
  return new Promise(resolve => {
    const timer = setTimeout(() => resolve(false), 5000);
    void job.wait().then(() => { clearTimeout(timer); resolve(true); }, () => { clearTimeout(timer); resolve(false); });
  });
}
// Fence new work before awaiting shutdown. Otherwise a late download, seek or
// guest reply could still mutate the show after its database connection closes.
app.on('before-quit', event => {
  try { videoDurations?.close(); } catch { /* Optional cache does not block shutdown. */ }
  videoDurations = undefined;
  startupSplash?.dismiss();
  startupSplash = null;
  const presenceShutdown = localShowPresence?.shutdown();
  writeShowReport(reports => reports.close());
  showReports = undefined;
  automaticBumper.close(); showAdvance.close();
  cancelPendingPlayback();
  clearTimeout(discoverScan); clearInterval(discoverUpdates); discoverClient?.close();
  importJob?.flush(); // Keep songs that were checked but not yet saved.
  shuttingDown = true; photoReview.reset(); desktopBulkCache.stop(); mediaReview.cancel(); libraryMediaReview.cancel(); for (const check of mediaChecks) check.abort();
  queueDisplay.close();
  for (const window of BrowserWindow.getAllWindows()) if (!window.isDestroyed()) window.webContents.setAudioMuted(true);
  if (display && !display.isDestroyed() && displayReady) display.webContents.send('display:state', { playback: null, next: [], logo: null, shortcuts, bumperVolume: 0, applauseVolume: 0 });
  const nativePending = (karaFunHost?.needsShutdownWait() ?? false) || (partyTymeHost?.needsShutdownWait() ?? false);
  const dropboxPending = dropboxCloud?.hasShutdownWork() ?? false;
  const managedPending = queuedCloudMedia.hasWork() || queuedTpvKits.hasWork() || tpvKitCache?.hasEntries() === true || !!activeTpvKit || (managedLibrary?.hasWork() ?? false);
  const cloudPreparationShutdown = queuedCloudMedia.close();
  const kitShutdown = queuedTpvKits.close().then(() => tpvKitCache?.close());
  const nativeShutdown = Promise.all([karaFunHost?.shutdown(), partyTymeHost?.shutdown(), cloudPreparationShutdown, kitShutdown,
    dropboxCloud?.shutdown(), managedLibrary?.shutdown()]);
  void karaFunAccount?.close(); activeKaraFun = null;
  partyTymeAccount?.close();activePartyTyme=null;
  youtubeSearch.cancel(); singerCapture.stop(); mobileRoomBeacon.close();
  const remoteControllerShutdown = remoteController?.running() ? remoteController.stop() : undefined;
  const singerScreenWasActive = singerScreenServer.status().state !== 'stopped';
  const singerScreenShutdown = singerScreenServer.stop().then(() => true, () => false);
  const pendingImport = importJob?.snapshot();
  const importing = !!pendingImport && ['scanning', 'hashing', 'cancelling'].includes(pendingImport.phase);
  if (importing) importJob?.cancel(pendingImport!.jobId);
  store?.disableRemoteQueue();
  if (quitReady) { closeStore(); return; }
  if (quitStarted) { event.preventDefault(); return; }
  // Abort first, synchronously preventing guest calls even if startup is still in progress.
  const convertingCdg = !!cdgImport?.active();
  const cdgShutdown = cdgImport?.shutdown() ?? Promise.resolve();
  const downloading = !!youtubeDownloads?.active() || preparingDownload || !!queuedDownloads.snapshot().activeVersionId || nativePending || dropboxPending || managedPending || !!cacheTrashWork;
  const controlShutdown = localControl?.stop().then(() => true, () => false) ?? Promise.resolve(true);
  const homeAssistantShutdown = homeAssistantMqtt.running() ? homeAssistantMqtt.stop() : undefined;
  const downloadShutdown = Promise.race([Promise.all([queuedDownloads.shutdown(),youtubeDownloads?.shutdown(),nativeShutdown,cacheTrashWork?.catch(() => {})]).then(() => true, () => false), new Promise<boolean>(resolve => setTimeout(() => resolve(false), 12000))]);
  const wait = !!remoteControllerShutdown || !!homeAssistantShutdown || !!presenceShutdown || !!temporaryRemoteMedia || singerScreenWasActive || !!localControl || !!internetQueue?.needsShutdownWait() || remoteHost.needsShutdownWait() || importing || convertingCdg || downloading || showBackup.needsShutdownWait() || !!restoreRequest || !!restorePending || historyExport.needsShutdownWait() || playlistTransfer.needsShutdownWait() || playbackTimeline.snapshot().seeking || settingsUpdates.needsShutdownWait();
  const shutdown = remoteHost.shutdown();
  const internetShutdown=internetQueue?.shutdown(5000, { preserveRecovery: !restorePending && !configurationBusy }) ?? Promise.resolve(true);
  const backupShutdown = showBackup.shutdown();
  const exportShutdown = Promise.all([historyExport.shutdown(), playlistTransfer.shutdown()]).then(results => results.every(Boolean));
  if (!wait) { quitReady = true; closeStore(); return; }
  event.preventDefault();
  quitStarted = true;
  const importShutdown = importing && importJob ? waitForImport(importJob) : Promise.resolve(true);
  const boundedBackup = Promise.race([backupShutdown, new Promise<boolean>(resolve => setTimeout(() => resolve(false), 5000))]);
  const boundedRestore = restoreRequest ? Promise.race([restoreRequest.then(() => true), new Promise<boolean>(resolve => setTimeout(() => resolve(false), 5000))]) : Promise.resolve(true);
  const boundedSeek = Promise.race([playbackTimeline.waitForSeek().then(() => true), new Promise<boolean>(resolve => setTimeout(() => resolve(false), 5000))]);
  const boundedExports = Promise.race([exportShutdown, new Promise<boolean>(resolve => setTimeout(() => resolve(false), 5000))]);
  const boundedSettings = Promise.race([settingsUpdates.idle().then(() => true), new Promise<boolean>(resolve => setTimeout(() => resolve(false), 5000).unref())]);
  const boundedControl = Promise.race([controlShutdown, new Promise<boolean>(resolve => setTimeout(() => resolve(false), 12000))]);
  const boundedPresence = presenceShutdown && Promise.race([
    presenceShutdown, new Promise<void>(resolve => setTimeout(resolve, 750).unref()),
  ]);
  const boundedRemoteController = remoteControllerShutdown && Promise.race([
    remoteControllerShutdown.then(() => true, () => false),
    new Promise<boolean>(resolve => setTimeout(() => resolve(false), 6000).unref()),
  ]);
  void Promise.all([shutdown, importShutdown, boundedBackup, boundedExports, cdgShutdown, boundedSeek, downloadShutdown,internetShutdown,boundedControl,singerScreenShutdown,boundedRestore,boundedPresence,boundedRemoteController,homeAssistantShutdown,boundedSettings]).then(async ([remoteClean, importClean, backupClean, exportsClean, , seekClean, downloadClean,internetClean,controlClean,singerScreenClean,restoreClean,,controllerClean,,settingsClean]) => {
    if (controllerClean === false || !singerScreenClean || !controlClean || !remoteClean || !internetClean || !importClean || !backupClean || !exportsClean || !seekClean || !downloadClean || !restoreClean || !settingsClean) {
      // Pending asynchronous room work may still hold the Store. Exit the process
      // without closing it underneath that work; the OS releases it on exit.
      await stopBeforeRestore();
      app.exit(1); return;
    }
    if (temporaryRemoteMedia) {
      // Only the directory created by this process belongs to this cleanup.
      if (display && !display.isDestroyed()) display.destroy();
      await rm(temporaryRemoteMedia, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {});
      temporaryRemoteMedia = undefined;
    }
    const restore = restorePending;
    restorePending = null;
    if (restore) await finishShowRestore(restore);
    quitReady = true; closeStore(); app.quit();
  }).catch(async () => { await stopBeforeRestore(); app.exit(1); });
});

// Let the normal quit handler save the show and close rooms before handing off
// a verified installer. An explicit Upgrade Now request can initiate quit.
app.on('will-quit', event => {
  if (!updateHandoffAllowed || !quitReady || updateHandoffStarted || !desktopUpdates?.canApplyOnQuit()) return;
  event.preventDefault();
  updateHandoffStarted = true;
  void desktopUpdates.applyOnQuit(launchUpdateInstaller, path => app.relaunch({ execPath: path })).catch(() => {
    dialog.showErrorBox('Booth update could not be opened', 'You can check again in Preferences → Updates and open the downloaded installer.');
  }).finally(() => app.quit());
});
