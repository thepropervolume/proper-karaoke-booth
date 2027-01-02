import { IncidentDialog, type SupportPanel } from './IncidentDialog';
import type { IncidentAction } from '../shared/incidents';
import { invalidRecording } from '../domain/invalid-tracks';
import { performerIds } from '../domain/performers';
import { compareLatestTracks, knownTracks, recentTrackDay } from '../domain/latest-tracks';
import { recordingKeyFor } from '../domain/song-rating';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import '@fontsource/nunito-sans/400.css';
import '@fontsource/nunito-sans/700.css';
import '@fontsource/nunito-sans/800.css';
import { createRoot } from 'react-dom/client';
import packageMetadata from '../../package.json';
import brandLogoDark from '../../assets/branding/logo-dark.svg';
import brandLogoLight from '../../assets/branding/logo-light.svg';
import type { Command, ShowState, SongRequest, Version } from '../domain/index';
import { isVersionAllowed, requestSingersAvailable, orderedFuture, remainingPauseSeconds, visibleVersions } from '../domain/index';
import { supersededRecordingIds, SUPERSEDED_RECORDING } from '../domain/preferred-recordings';
import { SINGER_ON_HOLD, timedSingerReturnAt } from '../domain/singer-availability';
import { DEFAULT_SETTINGS, SOURCE_IDS, type Settings } from '../domain/settings';
import { appearanceFontStack } from '../domain/appearance-font';
import type { LibraryFilter, LibrarySort } from '../domain/library-view';
import type { LibraryMediaEntry, LibraryMediaRemoval, MediaReviewResult } from '../domain/media-review';
import type { PlaylistApplyResult, PlaylistDestination, PlaylistExportResult, PlaylistPreviewResult } from '../domain/playlist-transfer';
import { LibraryMediaManager } from './LibraryMediaManager';
import { LibrarySortOptions } from './LibrarySortOptions';
import { MediaReviewDialog } from './MediaReviewDialog';
import { unifiedLibrary, type LibrarySearchVersion } from '../domain/unified-library';
import { catalogRecording, type CatalogRequestInput, type CatalogRequestTrack } from '../domain/catalog-request';
import type { DiscoverQuery, DiscoverRefreshStatus, DiscoverResult } from '../domain/discover';
import type { SongRatingsLookup } from '../main/song-ratings-client';
import { compileSongBlacklist } from '../domain/song-blacklist';
import { builtInHostView, DEFAULT_HOST_PANEL_SIZES, fittedHostPanels, HOST_PANEL_LIMITS, saveHostWorkspaceView, type HostPanelSizes, type Layout } from '../domain/host-layout';
import type { LocalControlUiStatus } from './LocalControlSettings';
import { DEFAULT_SHORTCUTS, SHORTCUT_ACTIONS, formatShortcut, matchesShortcut, isTextEditingShortcut, seekShortcutOffset,
  type PlaybackSeekOffset, type Shortcuts, type ShortcutAction } from '../domain/shortcuts';
import { playbackArrowIsReserved, playbackOverlayIsOpen, type PlaybackVolumeAction } from '../shared/desktop-playback-keys';
import { navigationKey, useWorkspaceHistory, WorkspaceNavigation } from './workspace-history';
import type { AppAction, SettingsSection } from '../domain/app-action';
import type { WorkspaceMenuContext } from '../main/application-menu';
import type { MissingSongRequest, MissingSongReview, MissingSongStatus } from '../domain/missing-request';
import { KJ_PICKS_ID, type CollectionsAction, type CollectionsSnapshot, type KjDiscoverySelection } from '../domain/collections';
import { Icon } from './Icon';
import { CollectionsPanel, type CollectionView, type CollectionSingerTarget } from './CollectionsPanel';
import type { DesktopSongbookBridge, DesktopSongbookTrack } from '../domain/desktop-songbook';
import { initialDiscoverView } from './DiscoverPanel';
import { sourceForVersion, sourceIsVisible } from '../domain/source-visibility';
import { PlaybackTimeline } from './PlaybackTimeline';
import { HostNotice, type NoticeTone } from './HostNotice';
import { AudioOutputNotice } from './AudioOutputNotice';
import type { MediaRecovery } from '../main/host-transport';
import { KaraFunMixControl } from './KaraFunMixControl';
import { TrackAdjustmentsControl, useTrackAdjustmentsStatus } from './TrackAdjustmentsControl';
import type { TrackAdjustmentsBridge } from '../shared/track-adjustments';
import type { KaraFunMixBridge } from '../domain/karafun-mix';
import type { PlaybackTimelineState, PlaybackSeek, PlaybackSeekResult } from '../domain/playback-timeline';
import { CollectionGrid, CollectionTracks } from './CollectionTracks';
import { SONGBOOK_CHANGED } from '../domain/playlist-save';
import { AddToPlaylistDialog, savePlaylistSongs, type PlaylistSong } from './AddToPlaylistDialog';
import { SongRequestDialog } from './SongRequestDialog';
import { QueueEditDialog } from './QueueEditDialog';
import { WorkspaceViewDialog } from './WorkspaceViewDialog';
import { HostPanelsDialog } from './HostPanelsDialog';
import { SingerAvailabilityControl } from './SingerAvailabilityControl';
import { CoHostManager } from './CoHostManager';
import { DjDirectAlertButton, type DjDirectAlertsBridge } from './DjDirectAlerts';
import { recentPerformers, singerRoster } from './singer-activity';
import { Tooltip } from './Tooltip';
import { preferenceGroupsFor, SettingsDialog } from './SettingsDialog';
import { PanelSeparator } from './PanelSeparator';
import { SingerPreview, type SingerScreenBridge } from './SingerPreview';
import { SingerScreensPanel } from './SingerScreensPanel';
import type { YouTubeSearchBridge } from '../domain/youtube-search';
import { EditMetadataDialog } from './EditMetadataDialog';
import { LibraryTagFilter, libraryTagOptions, matchesLibraryTag } from './LibraryTagFilter';
import type { BumperInfo } from './BumperPanel';
import { BumperToolbar } from './BumperToolbar';
import { DisplayToolbar } from './DisplayToolbar';
import type { QueueDisplayBridge } from '../shared/singer-queue-display';
import type { HostRemoteBridge } from '../remote/host-control';
import { InternetSessionPanel } from '../remote/InternetSessionPanel';
import { RoomReportsInbox, useHostRoomReports, type RoomReportsBridge } from './RoomReportsInbox';
import { PhotoReviewNotices } from './PhotoReviewNotices';
import { RoomPhotoReviewPanel, useHostPhotoReview, type HostPhotoReviewBridge } from './RoomPhotoReviewPanel';
import type { InternetSessionBridge, InternetSessionStatus } from '../remote/internet-session-control';
import type { CoHostChange } from '../domain/cohost';
import type { LocalShowPresenceBridge } from './LocalShowPresenceSettings';
import { ImportPanel, type ImportBridge } from './ImportPanel';
import { CdgImportPanel, type CdgBridge } from './CdgImportPanel';
import { YouTubeDownloadsPanel, type YouTubeDownloadBridge, type YouTubeDownloadStatus } from './YouTubeDownloadsPanel';
import { queuePreparation, useQueuePreparations } from './use-queue-preparation';
import { useQueueTimeline } from './use-queue-timeline';
import { estimateQueueWaits, formatQueueWait } from '../domain/queue-wait';
import { MissingSongReviewPanel } from './MissingSongReviewPanel';
import { CommunityCatalogPanel } from './CommunityCatalogPanel';
import { LibraryHome, PinnedLibrary, PinButton, useLibraryPins, type LibraryLink, startTrackDrag } from './LibraryNavigation';
import { SongResults, type ResultEntry } from './SongResults';
import { HostTrackActions, HostTrackTitle, type OpenHostTrack, type HostTrackReference, type OpenCatalogHostTrack } from './HostTrackTitle';
import { HostTrackDetails, type HostTrackAction } from './HostTrackDetails';
import { unifiedSongResults, RESULT_PROVIDER_LABELS, type SongResult, type SongResultProvider } from './unified-song-results';
import { RoomShareCard } from './RoomShareCard';
import { resolveBoothTheme } from '../domain/booth-workspace-settings';
import { RoomToggleButton } from './RoomToggleButton';
import { HostSetupDialog } from './HostSetupDialog';
import { isLibraryResultSort, libraryColumns, type LibraryResultField, type LibraryResultMetadata, type LibraryResultSort } from '../domain/library-result-fields';
import type { MetadataApplyResult, MetadataApplySelection, MetadataProposal } from '../main/metadata-preview';
import { EventLogs } from './EventLogs';
import type { EventLogsBridge } from '../shared/event-logs';
import { LibrarySourceFilter } from './LibrarySourceFilter';
import { useKaraFunSearch, useYouTubeSearch, usePartyTymeSearch } from './use-streaming-search';
import { brandBrowse, catalogBrowseFilter, matchesLibraryBrowse, type LibraryBrowse } from './library-browse';
import type { CatalogBrowseFilter } from '../domain/catalog-browse';
import { useLibraryResultMetadata } from './use-library-result-metadata';
import { useLibraryCatalogSearch } from './use-library-catalog-search';
import { LibraryCatalogPaging } from './LibraryCatalogStatus';
import { KaraFunPanel, useKaraFunAccount } from './KaraFunPanel';
import { karaFunAccountReady, type KaraFunBridge, type KaraFunSearchReply } from '../domain/karafun';
import { PartyTymePanel, usePartyTymeAccount } from './PartyTymePanel';
import { SingaTurnControls } from './SingaPanel';
import type { SingaBridge } from '../domain/singa-browser';
import { ProviderReauthenticationNotice } from './ProviderReauthenticationNotice';
import { ProviderSubscriptionNotice, type SubscriptionProvider } from './ProviderSubscription';
import { DropboxCloudSettings, useDropboxStatus } from './DropboxCloudSettings';
import type { DropboxCloudBridge } from '../domain/dropbox-cloud';
import { ManagedLibrarySettings, useManagedLibraryStatus } from './ManagedLibrarySettings';
import { isManagedLibraryProvider, isManagedLibrarySource, type ManagedLibraryBridge } from '../domain/managed-library';
import { SourceToggles } from './SourceToggles';
import { isCatalogOnlySource, searchSourceChoices, sourceSearchPatch } from '../domain/source-visibility';
import type { PartyTymeBridge, PartyTymeSearchReply } from '../domain/partytyme';

import { requestWithSinger } from './request-singer';
import { requestLibrarySong } from './request-library-song';
import { downloadLibrarySong } from './download-library-song';
import type { LocalCatalogResult } from '../main/karaokenerds-local-browser';
import type { CatalogConnectionStatus } from '../main/shared-catalog-connection';
import type { ImportProgress, ImportSelection } from '../domain/import-job';
import type { BackupResult } from '../main/show-backup';
import type { RestoreResult } from '../main/show-restore';
import type { HistoryExportResult } from '../main/history-export';
import type { ShowReportsBridge } from './ShowReportsPanel';
import '../styles/main.scss';
import '../styles/tooltip.scss';
import '../styles/import-panel.scss';
import '../styles/host-panels.scss';
import '../styles/search-workspace.scss';
import '../styles/host-track-details.scss';

type BrandSearchResults = {
  scope: string;
  karaFun: KaraFunSearchReply | null;
  partyTyme: PartyTymeSearchReply | null;
};
type LibraryBrowseSession = { facet: LibraryBrowse | null; sources: SongResultProvider[]; brandResults: BrandSearchResults | null;
  discoverTrack?: CatalogRequestTrack };
type Screen = 'library' | 'sources' | 'requests' | 'singers' | 'playlists' | 'remote';
const discoverRefreshMessages: Record<DiscoverRefreshStatus, string> = {
  refreshing: 'Refreshing Discover metadata…',
  current: 'Discover metadata is up to date. Library scan complete.',
  cached: 'Couldn’t get the latest metadata. Discover used the saved catalog.',
  legacy: 'Discover matched your library using the limited catalog.',
  offline: 'Discover checked your local library only. No online catalog is available.',
  busy: 'Finish the pending desktop action before refreshing Discover.',
  unavailable: 'Couldn’t refresh Discover metadata. Try again.',
};

type Result = { ok: boolean; error?: string; cancelled?: boolean; notice?: string; preparing?: true; mediaRecovery?: MediaRecovery; noticeReported?: true };
type QueueSelection = LibrarySearchVersion & { youtubeSearchReceipt?: { searchId: string; videoId: string }; partyTymeReceipt?: { searchId: string; videoId: string }; karaFunReceipt?: { searchId: string; songId: string; catalog: 'catalog' | 'community' } };
declare global {
  interface Window {
    tpvEventLogs?: EventLogsBridge;
    tpv: {
      mediaToolStatus: (channel: import('../domain/media-tools').YtDlpChannel) => Promise<import('../domain/media-tools').MediaToolStatus>;
      youtubeCookiesDefaultStatus: () => Promise<{ path: string; available: boolean }>;
      chooseYouTubeCookiesFile: () => Promise<string | null>;
      prepareMediaDownloader: (channel: import('../domain/media-tools').YtDlpChannel) => Promise<{ ok: boolean; error?: string }>;
      installFfmpeg: () => Promise<{ ok: boolean; error?: string }>;
      showAnalyticsDocumentation(): Promise<void>;
      remoteHostController: import('../domain/remote-host-controller').RemoteHostSettingsBridge;
      openEventLogs: (context: string) => Promise<void>;
      editHomeAssistantEntities: () => Promise<void>;
      getHomeAssistantMqttStatus: () => Promise<import('../shared/home-assistant-settings').HomeAssistantMqttStatus>;
      saveHomeAssistantMqttSettings: (input: import('../shared/home-assistant-settings').HomeAssistantMqttSettingsInput) => Promise<import('../shared/home-assistant-settings').HomeAssistantMqttStatus>;
      copyHomeAssistantMqttControlKey: () => Promise<void>;
      getAppVersion: () => Promise<string>;
      getConnectedSingers?: () => Promise<{ showId: string; singers: { singerId: string; seenAt: number }[] }>;
      djDirectAlerts?: DjDirectAlertsBridge;
      appReady: () => Promise<void>;
      refreshMenu: () => Promise<void>;
      updateMenuContext: (value: WorkspaceMenuContext) => Promise<void>;
      toggleHostFullscreen: () => Promise<void>;
      getLocalControlStatus: () => Promise<LocalControlUiStatus>;
      showControlDocumentation: () => Promise<void>;
      showControlCli: () => Promise<void>;
      incidentAction(input: IncidentAction): Promise<unknown>;
      incidentDraft(id: number): Promise<void>;
      incidentWindow(visible: boolean): void;
      onIncidentChange(callback: () => void): () => void;
      onAppAction: (callback: (action: AppAction) => void) => () => void;
      onSettings: (callback: (value: Settings) => void) => () => void;
      onSystemDarkMode: (callback: (prefersDark: boolean) => void) => () => void;
      onShortcuts: (callback: (value: Shortcuts) => void) => () => void;
      chooseSharedCatalogConfiguration: () => Promise<string | null>;
      getSharedCatalogStatus: (file?: string) => Promise<CatalogConnectionStatus>;
      getState: () => Promise<ShowState>;
      getTimeline: () => Promise<PlaybackTimelineState>;
      trackAdjustments: TrackAdjustmentsBridge;
      onTimeline: (callback: (value: PlaybackTimelineState) => void) => () => void;
      seek: (input: PlaybackSeek) => Promise<PlaybackSeekResult>;
      getLibraryFilenames: () => Promise<Record<string, string>>;
      localFolderGroups: () => Promise<{id:string;label:string;ids:string[]}[]>;
      refreshLocalLibrary: () => Promise<{ folders: number; updated: number }>;
      getLibraryMediaEntries: () => Promise<LibraryMediaEntry[]>;
      getMissingLocalMedia: () => Promise<string[] | null>;
      getLibraryMetadata: (ids: string[]) => Promise<Record<string, LibraryResultMetadata> | null>;
      getLatestCommunityTracks(cursor?: string): Promise<import('../main/karaokenerds-local-browser').LocalCatalogResult>;
      getLibraryDates: (ids: string[]) => Promise<Record<string, LibraryResultMetadata> | null>;
      previewFilenameMetadata: (draft?: Pick<Settings, 'metadataTemplates' | 'metadataFormat'>) => Promise<MetadataProposal[]>;
      applyFilenameMetadata: (selected: MetadataApplySelection[]) => Promise<MetadataApplyResult>;
      readEmbeddedMetadata: (versionId: string, requestId: string) => Promise<import('../main/embedded-metadata').EmbeddedMetadataResult>;
      cancelEmbeddedMetadata: (requestId: string) => Promise<void>;
      backupShow: () => Promise<BackupResult>;
      restoreShow: () => Promise<RestoreResult>;
      retryBackupCleanup: () => Promise<BackupResult>;
      getCollections: () => Promise<CollectionsSnapshot>;
      desktopSongbookRefresh: DesktopSongbookBridge['desktopSongbookRefresh'];
      desktopSongbookSignIn: DesktopSongbookBridge['desktopSongbookSignIn'];
      desktopSongbookSignOut: DesktopSongbookBridge['desktopSongbookSignOut'];
      saveDiscoveredKjPick: (input: KjDiscoverySelection) => Promise<CollectionsSnapshot>;
      exportPlaylist: (id: string) => Promise<PlaylistExportResult>;
      previewPlaylist: () => Promise<PlaylistPreviewResult>;
      discardPlaylistPreview: (token: string) => Promise<void>;
      applyPlaylist: (token: string, destination: PlaylistDestination) => Promise<PlaylistApplyResult>;
      retryPlaylistExportCleanup: () => Promise<PlaylistExportResult>;
      showReports?: ShowReportsBridge;
      exportHistory: (filter: { query: string; singerId: string }) => Promise<HistoryExportResult>;
      historyExportStatus: () => Promise<{ cleanupNeeded: boolean; published: boolean }>;
      retryHistoryExportCleanup: () => Promise<HistoryExportResult>;
      mutateCollections: (action: CollectionsAction) => Promise<CollectionsSnapshot>;
      getSettings: () => Promise<{ settings: Settings; path: string; created: boolean; systemPrefersDark: boolean }>;
      searchCommunityCatalog: (query: string, cursor?: string, filter?: CatalogBrowseFilter) => Promise<LocalCatalogResult>;
      refreshDiscover: () => Promise<void>;
      onDiscoverRefresh: (callback: (status: DiscoverRefreshStatus) => void) => () => void;
      getCatalogDiscover: (query: DiscoverQuery) => Promise<DiscoverResult>;
      openKaraokeOnDemandCatalog: () => Promise<void>;
      openKaraStudio: () => Promise<void>;
      openProviderPlans: (provider: SubscriptionProvider) => Promise<void>;

      singerScreens: SingerScreenBridge;
      youtubeSearch: YouTubeSearchBridge;
      karaFun: KaraFunBridge;
      dropboxCloud?: DropboxCloudBridge;
      managedLibrary?: ManagedLibraryBridge;
      partyTyme: PartyTymeBridge;
      singa: SingaBridge;
      karaFunMix: KaraFunMixBridge;
      chooseRatingProfile: () => Promise<string | null>;
      ratingProfileStatus: (file?: string) => Promise<SongRatingsLookup>;
      requestCatalogTrack: (input: CatalogRequestInput) => Promise<Result & { versionId?: string; notice?: string }>;
      addYouTube: (input: {url:string;title:string;artist:string;brandSlug?:string;discoveryOrigin?:'karaokenerds'}) => Promise<Result & {versionId?:string;notice?:string}>;
      openCommunityVideo: (id: string) => Promise<Result>;
      getShortcuts: () => Promise<{ shortcuts: Shortcuts; path: string; error: string }>;
      saveShortcuts: (value: Shortcuts) => Promise<Shortcuts>;
      editShortcutsFile: () => Promise<void>;
      playPause: () => Promise<Result>;
      seekRelative: (generation: string, offset: PlaybackSeekOffset) => Promise<PlaybackSeekResult>;
      changePlaybackVolume: (action: PlaybackVolumeAction) => Promise<Result>;
      onIncidentNotice?: (callback: (message: string) => void) => () => void;
      onShowNotice: (callback: (message: string, tone: 'info' | 'error', recovery?: MediaRecovery) => void) => () => void;
      onAudioRouteNotice?: (callback: (notice: import('../shared/audio-route-notice').AudioRouteNotice) => void) => () => void;
      playSongNow: (selection: string | KjDiscoverySelection) => Promise<Result & { versionId?: string }>;
      installControlCli: () => Promise<{ ok: boolean; command?: string; message: string; files?: string[] }>;
      applause?: { trigger: () => Promise<Result> };
      restartTrack: () => Promise<Result>;
      saveSettings: (settings: Partial<Settings>) => Promise<Settings>;
      desktopUpdateStatus: () => Promise<import('../domain/desktop-update-preference').DesktopUpdateStatus>;
      checkDesktopUpdate: () => Promise<void>;
      downloadDesktopUpdate: () => Promise<void>;
      installDesktopUpdate: () => Promise<void>;
      revealDesktopUpdate: () => Promise<void>;
      onDesktopUpdate: (callback: (value: import('../domain/desktop-update-preference').DesktopUpdateStatus) => void) => () => void;
      chooseLyricBackdrop: () => Promise<string | null>;
      cycleAccentColor: () => Promise<Settings['accentColor']>;
      subscribe: (callback: (state: ShowState) => void) => () => void;
      onFocusSearch: (callback: () => void) => () => void;
      importFiles: (kind?: ImportSelection | 'choose') => Promise<ImportProgress | null>;
      imports: ImportBridge;
      cdg: CdgBridge;
      youtubeDownloads: YouTubeDownloadBridge;
      chooseVideoCacheDirectory: () => Promise<string | null>;
      revealVideoCacheDirectory: () => Promise<void>;
      getMissingSongRequests: () => Promise<MissingSongRequest[]>;
      onMissingSongRequests: (callback: (requests: MissingSongRequest[]) => void) => () => void;
      getMissingSongReviews: () => Promise<MissingSongReview[]>;
      onMissingSongReviews: (callback: (requests: MissingSongReview[]) => void) => () => void;
      setMissingSongStatus: (id: string, expected: MissingSongStatus, next: MissingSongStatus) => Promise<boolean>;
      addMissingSongRequest: (request: { singer: string; title: string; artist: string }) => Promise<Result>;
      command: (payload: Command) => Promise<Result>;
      toggleDisplay: () => Promise<void>;
      queueDisplay: QueueDisplayBridge;
      openDisplay: () => Promise<void>;
      toggleDisplayFullscreen: () => Promise<void>;
      runPreferenceAction: (action: import('../domain/app-action').PreferenceAction) => Promise<void>;
      revealConfigFile: (kind: 'settings' | 'shortcuts' | 'log') => Promise<void>;
      chooseDisplayLogo: () => Promise<boolean>;
      clearDisplayLogo: () => Promise<void>;
      getDisplayLogo: () => Promise<string | null>;
      onDisplayLogo: (callback: (logo: string | null) => void) => () => void;
      setBumperVolume: (volume: number) => Promise<number>;
      getBumpers: () => Promise<BumperInfo>;
      addBumpers: () => Promise<BumperInfo>;
      removeBumper: (id: string) => Promise<BumperInfo>;
      startBumper: (id: string) => Promise<BumperInfo>;
      stopBumper: () => Promise<BumperInfo>;
      onBumperState: (callback: (state: BumperInfo) => void) => () => void;
      revealMedia: (versionId: string) => Promise<void>;
      relinkMedia: (versionId: string) => Promise<Result>;
      removeLocalMedia: (input: LibraryMediaRemoval) => Promise<Result>;
      reviewMedia: (id: string) => Promise<MediaReviewResult>;
      cancelMediaReview: (id: string) => Promise<void>;
      remote: HostRemoteBridge;
      internetSessions: InternetSessionBridge;
      roomReports: RoomReportsBridge;
      photoReview?: HostPhotoReviewBridge;
      localShowPresence?: LocalShowPresenceBridge;
    };
  }
}

// ShowState is a projection from the authority, while selections, open dialogs
// and search text are local UI state. Never write SQLite or infer a committed
// queue change merely because a button was clicked.
const releaseBeta = (packageMetadata as { releaseBeta?: { version: string; tag: string } }).releaseBeta;

function App() {
  const [internetStatus, setInternetStatus] = useState<InternetSessionStatus>();
  const coHosts = internetStatus?.coHosts;
  useEffect(() => {
    const bridge = window.tpv.internetSessions;
    let alive = true, received = false;
    const unsubscribe = bridge.subscribe(value => {
      received = true;
      if (alive) setInternetStatus(value);
    });
    void bridge.status().then(value => { if (alive && !received) setInternetStatus(value); }).catch(() => {});
    return () => { alive = false; unsubscribe(); };
  }, []);
  const karaFunAccount = useKaraFunAccount(window.tpv.karaFun);
  const karaFunPlayable = karaFunAccountReady(karaFunAccount);
  const dropboxStatus = useDropboxStatus(window.tpv.dropboxCloud);
  const managedLibraryStatus = useManagedLibraryStatus(window.tpv.managedLibrary);
  const partyTymeAccount = usePartyTymeAccount(window.tpv.partyTyme);
  const partyTymePlayable = partyTymeAccount.state === 'connected' && partyTymeAccount.premium;
  const [appVersion, setAppVersion] = useState('');
  const [state, setState] = useState<ShowState | null>(null);
  const playbackGeneration = state?.playback?.generationId ?? null;
  const trackAdjustments = useTrackAdjustmentsStatus(window.tpv.trackAdjustments, playbackGeneration);
  useEffect(() => { let alive = true; void window.tpv.getAppVersion().then(value => {if(alive)setAppVersion(value);}).catch(() => {});return()=>{alive=false;}; }, []);
  const [clockMs, setClockMs] = useState(() => Date.now());
  const [screen, setScreen] = useState<Screen>('library');
  const sourcesNavigation = useRef<HTMLButtonElement>(null);
  const [liveQueueView, setLiveQueueView] = useState<'room' | 'reports' | 'photos'>('room');
  const showId = state?.showId;
  const photoReview = useHostPhotoReview(showId, window.tpv.photoReview);
  const roomReports = useHostRoomReports(showId, window.tpv.roomReports, screen === 'remote');
  const hasRoomReports = !!roomReports.state?.reports?.length;
  useEffect(() => {
    if (liveQueueView === 'reports' && !hasRoomReports) setLiveQueueView('room');
  }, [liveQueueView, hasRoomReports]);
  const actualLiveQueueView = liveQueueView === 'reports' && !hasRoomReports ? 'room' : liveQueueView;
  const waitingPhotos = photoReview.review?.photos?.pending.length ?? 0;
  const photoReviewMessage = waitingPhotos > 0
    ? `${waitingPhotos} ${waitingPhotos === 1 ? 'photo is' : 'photos are'} waiting for review in Live Queue.`
    : '';
  const [activityNow, setActivityNow] = useState(Date.now);
  const [connectedSingers, setConnectedSingers] = useState<ReadonlyMap<string, number>>(() => new Map());
  useEffect(() => {
    if (screen !== 'singers' || !showId) return;
    let active = true, checking = false;
    setConnectedSingers(new Map());
    const refresh = async () => {
      setActivityNow(Date.now());
      if (checking) return;
      checking = true;
      try {
        const value = await window.tpv.getConnectedSingers?.();
        if (active) setConnectedSingers(new Map(value?.showId === showId ? value.singers.map(({ singerId, seenAt }) => [singerId, seenAt]) : []));
      } catch {
        if (active) setConnectedSingers(new Map());
      } finally {
        checking = false;
      }
    };
    void refresh();
    const timer = window.setInterval(() => void refresh(), 5_000);
    return () => { active = false; window.clearInterval(timer); };
  }, [screen, showId]);
  const [libraryFolder, setLibraryFolder] = useState<string | null>(null);
  const [collectionLink, setCollectionLink] = useState<LibraryLink | null>(null);
  const [collectionView, setCollectionView] = useState<CollectionView>('playlists');
  const [collectionSinger, setCollectionSinger] = useState<CollectionSingerTarget>();
  const [discoverView, setDiscoverView] = useState(initialDiscoverView);
  const [discoverStatus, setDiscoverStatus] = useState<DiscoverRefreshStatus>();
  useEffect(() => window.tpv.onDiscoverRefresh?.(status => {
    setDiscoverStatus(status);
    if (status !== 'refreshing' && status !== 'busy' && status !== 'unavailable')
      setDiscoverView(current => ({ ...current, refresh: current.refresh + 1 }));
  }), []);
  useEffect(() => {
    if (!discoverStatus || discoverStatus === 'refreshing') return;
    const timer = window.setTimeout(() => setDiscoverStatus(undefined), 8000);
    return () => window.clearTimeout(timer);
  }, [discoverStatus]);
  const refreshDiscover = () => {
    if (discoverStatus !== 'refreshing') void window.tpv.refreshDiscover().catch(() => setDiscoverStatus('unavailable'));
  };
  const discoverScrollTop = useRef(0);
  const discoverBackFocus = useRef<string | null>(null);
  const mainWorkspace = useRef<HTMLElement>(null);
  const [search, setSearch] = useState('');
  const [browseSession, setBrowseSession] = useState<LibraryBrowseSession | null>(null);
  const libraryBrowse = browseSession?.facet ?? null;
  const browseIntent = useRef(0);
  const [libraryTagFilter, setLibraryTagFilter] = useState('');
  const [librarySortOverride, setLibrarySort] = useState<LibraryResultSort>();
  const [libraryFilter, setLibraryFilter] = useState<LibraryFilter>('all');
  const [savingLibrarySources, setSavingLibrarySources] = useState(false);
  const [savingLibraryFields, setSavingLibraryFields] = useState(false);
  const [revealedLibraryId, setRevealedLibraryId] = useState('');
  const [libraryFilenames, setLibraryFilenames] = useState<Record<string, string>>({});
  const [filenameRefresh, setFilenameRefresh] = useState(0);
  const searchInput = useRef<HTMLInputElement>(null);
  const preferencesSearchInput = useRef<HTMLInputElement>(null);
  const songList = useRef<HTMLDivElement>(null);
  const focusRevealedTrack = useRef(false);
  const [searchFocusRequest, setSearchFocusRequest] = useState(0);
  const focusSearch = () => {
    if (settingsOpen) { preferencesSearchInput.current?.focus(); return; }
    pendingPreferences.current = null; setEditingRequest(null); setQueueMenu(null); setWorkspaceViewOpen(false); setHostPanelsOpen(false); setEditingVersion(null); setQueueVersion(null); setPlaylistVersion(null); setMediaManagerOpen(false); setContextMenu(null); setHostTrack(null); navigateWorkspace('library', true); setSearchFocusRequest(value => value + 1);
  };
  const [selectedVersionId, setSelectedVersionId] = useState('');
  const [hostTrack, setHostTrack] = useState<{ track: HostTrackReference; trigger?: HTMLButtonElement } | null>(null);
  const openHostTrack: OpenHostTrack = (track, trigger) => {
    setContextMenu(null);
    setQueueMenu(null);
    setHostTrack({ track, trigger });
  };
  const [cachedVideoIds, setCachedVideoIds] = useState<string[]>([]);
  const [downloadStatus, setDownloadStatus] = useState<YouTubeDownloadStatus | null>(null);
  const [hiddenBulkId, setHiddenBulkId] = useState<number | null>(null);
  const providerPreparations = useQueuePreparations(window.tpv.karaFun, window.tpv.partyTyme);
  const [selectedRequestId, setSelectedRequestId] = useState('');
  const [editingRequest, setEditingRequest] = useState<SongRequest | null>(null);
  const [queueMenu, setQueueMenu] = useState<{ request: SongRequest; x: number; y: number } | null>(null);
  const draggedRequest = useRef('');
  const [queueVersion, setQueueVersion] = useState<QueueSelection | null>(null);
  const [missingLocalMedia, setMissingLocalMedia] = useState<ReadonlySet<string>>(new Set());
  const [playlistVersion, setPlaylistVersion] = useState<PlaylistSong[] | null>(null);
  const [contextMenu, setContextMenu] = useState<{ version: ResultEntry; selection?: ResultEntry[]; browse: LibraryBrowse | null; x: number; y: number } | null>(null);
  const [collections, setCollections] = useState<CollectionsSnapshot>({ playlists: [], items: [], history: [], imported: { playlists: [], items: [] } });
  const [starSaving, setStarSaving] = useState(false);
  const starWritePending = useRef(false);
  const recentlySang = useMemo(() => screen === 'singers' ? recentPerformers(collections.history, activityNow) : new Map<string, number>(),
    [screen, collections.history, activityNow]);
  const roster = useMemo(() => singerRoster(screen === 'singers' ? state?.singers ?? [] : [], connectedSingers, recentlySang),
    [screen, state?.singers, connectedSingers, recentlySang]);
  const kjPicks = useMemo(() => new Set(collections.items.filter(item => item.playlistId === KJ_PICKS_ID).map(item => item.versionId)), [collections.items]);

  const [singerName, setSingerName] = useState('');
  const activeSingersHeading = useRef<HTMLHeadingElement>(null);
  const inactiveSingersHeading = useRef<HTMLElement>(null);

  const [missingSinger, setMissingSinger] = useState('');
  const [missingTitle, setMissingTitle] = useState('');
  const [missingArtist, setMissingArtist] = useState('');
  const [notice, setNoticeState] = useState('');
  const [noticeTone, setNoticeTone] = useState<NoticeTone>('info');
  const [noticeRecovery, setNoticeRecovery] = useState<MediaRecovery>();
  const noticeTimer = useRef<number | null>(null);
  const setNotice = useCallback((message: string, tone: NoticeTone = 'info', recovery?: MediaRecovery) => {
    if (noticeTimer.current !== null) window.clearTimeout(noticeTimer.current);
    noticeTimer.current = null;
    setNoticeState(message); setNoticeTone(tone); setNoticeRecovery(recovery);
    if (message && tone !== 'error' && !recovery) noticeTimer.current = window.setTimeout(() => setNoticeState(current => current === message ? '' : current), 8000);
  }, []);
  const changeCoHost = async (change: CoHostChange): Promise<boolean> => {
    const bridge = window.tpv.internetSessions;
    if (!bridge.changeCoHost) return false;
    try {
      await bridge.changeCoHost(change);
      const removing = change.action === 'revoke' || change.action === 'remove-permanent';
      setNotice(removing ? 'Co-host access revoked.' : 'Co-host access granted.', 'success');
      return true;
    } catch {
      setNotice('Could not update co-host access. Check that Live Queue is online and the singer is in the room.', 'error');
      return false;
    }
  };
  const dismissNotice = () => {
    if (noticeTimer.current !== null) window.clearTimeout(noticeTimer.current);
    noticeTimer.current = null; setNoticeState(''); setNoticeRecovery(undefined);
  };
  useEffect(() => window.tpv.onShowNotice(setNotice), [setNotice]);
  const [incidentNotice, setIncidentNotice] = useState('');
  useEffect(() => window.tpv.onIncidentNotice?.(message => {
    setNoticeState(''); setNoticeRecovery(undefined); setIncidentNotice(message);
  }), []);
  useEffect(() => () => { if (noticeTimer.current !== null) window.clearTimeout(noticeTimer.current); }, []);
  const [busy, setBusy] = useState(false);
  const [importActive, setImportActive] = useState(false);
  const [backupBusy, setBackupBusy] = useState(false);
  const [backupCleanup, setBackupCleanup] = useState(false);
  const [importPickerBusy, setImportPickerBusy] = useState(false);
  const [relinkBusy, setRelinkBusy] = useState(false);
  const [mediaReviewOpen, setMediaReviewOpen] = useState(false);
  const [mediaManagerOpen, setMediaManagerOpen] = useState(false);
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const librarySort = librarySortOverride ?? settings.libraryDefaultSort;
  useEffect(() => { setLibrarySort(undefined); }, [settings.libraryDefaultSort]);
  const [prefersDark, setPrefersDark] = useState(() => window.matchMedia('(prefers-color-scheme: dark)').matches);
  const [workspaceViewOpen, setWorkspaceViewOpen] = useState(false);
  const [hostPanelsOpen, setHostPanelsOpen] = useState(false);
  const { hostVisiblePanels } = settings;
  const hasRightPanels = hostVisiblePanels.queue || hostVisiblePanels.preview;
  const navigateWorkspace = (screen: Screen, revealSidebar = false) => {
    setScreen(screen);
    setCollectionSinger(undefined);
    if (!hostVisiblePanels.library || (revealSidebar && !hostVisiblePanels.navigation)) {
      const visible = { ...hostVisiblePanels, library: true, navigation: revealSidebar || hostVisiblePanels.navigation };
      void window.tpv.saveSettings({ hostVisiblePanels: visible }).then(setSettings)
        .catch(() => setNotice('Could not open the workspace. Check that KaraBooth can save preferences.', 'error'));
    }
  };
  const showSingerCollection = (target: CollectionSingerTarget) => {
    workspaceHistory.setFields(target.view === 'history' ? { historySinger: target.singerId, historySearch: '' }
      : { playlistSinger: target.singerId, playlistId: '', playlistSearch: '' });
    navigateWorkspace('playlists');
    setCollectionView(target.view);
    setCollectionSinger(target);
  };
  useEffect(() => { if (!hostVisiblePanels.library) setContextMenu(null); }, [hostVisiblePanels.library]);
  useEffect(() => { if (!hostVisiblePanels.queue) setQueueMenu(null); }, [hostVisiblePanels.queue]);
  const [panelSizes, setPanelSizes] = useState<HostPanelSizes>({ ...DEFAULT_HOST_PANEL_SIZES });
  const panelSizesRef = useRef(panelSizes), panelSaveSequence = useRef(0), panelSavePending = useRef(false);
  const [viewport, setViewport] = useState(() => ({ width: window.innerWidth, height: window.innerHeight }));
  useEffect(() => { const resize = () => setViewport({ width: window.innerWidth, height: window.innerHeight }); window.addEventListener('resize', resize); return () => window.removeEventListener('resize', resize); }, []);
  useEffect(() => { if (!panelSavePending.current) { panelSizesRef.current = { ...settings.hostPanelSizes }; setPanelSizes(panelSizesRef.current); } }, [JSON.stringify(settings.hostPanelSizes)]);
  const fittedPanels = fittedHostPanels(panelSizes, viewport.width, viewport.height, hostVisiblePanels.navigation);
  const libraryLayout = settings.layout === 'library' && viewport.width > 850;
  const changePanelSize = (key: keyof HostPanelSizes, value: number) => {
    panelSizesRef.current = { ...panelSizesRef.current, [key]: value }; setPanelSizes(panelSizesRef.current);
  };
  const commitPanelSize = (key: keyof HostPanelSizes, value: number) => {
    changePanelSize(key, value); const sequence = ++panelSaveSequence.current; panelSavePending.current = true;
    void window.tpv.saveSettings({ hostPanelSizes: { ...panelSizesRef.current } }).then(saved => { if (sequence === panelSaveSequence.current) { panelSavePending.current = false; setSettings(saved); } })
      .catch(() => { if (sequence === panelSaveSequence.current) { panelSavePending.current = false; setNotice('Could not save panel sizes. Try moving the separator again.', 'error'); } });
  };
  const [accentSaving, setAccentSaving] = useState(false);
  const [transportBusy, setTransportBusy] = useState(false);
  const transportBusyRef = useRef(false);
  const accentSaveInFlight = useRef(false);
  const [settingsPath, setSettingsPath] = useState('');
  const [hostSetup, setHostSetup] = useState(false);
  const [shortcuts, setShortcuts] = useState<Shortcuts>(DEFAULT_SHORTCUTS);
  const [shortcutsPath, setShortcutsPath] = useState('');
  const [support, setSupport] = useState<SupportPanel>();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const pendingCoHostFocus = useRef(false);
  const focusCoHosts = () => {
    pendingCoHostFocus.current = true;
    setSettingsOpen(false);
    navigateWorkspace('singers');
  };
  useEffect(() => {
    if (settingsOpen || screen !== 'singers' || !hostVisiblePanels.library || !pendingCoHostFocus.current) return;
    const frame = requestAnimationFrame(() => {
      pendingCoHostFocus.current = false;
      document.getElementById('manage-cohosts')?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [settingsOpen, screen, hostVisiblePanels.library]);
  const [settingsSection, setSettingsSection] = useState<SettingsSection>('general');
  const [settingsFocusRequest, setSettingsFocusRequest] = useState(0);
  const actionHandler = useRef<(action: AppAction) => void>(() => {});
  const pendingPreferences = useRef<SettingsSection | null>(null);
  const openPreferences = (section: SettingsSection = 'general') => {
    if (busy) { pendingPreferences.current = section; setNotice('Preferences will open when the current action finishes.'); return; }
    pendingPreferences.current = null;
    setEditingRequest(null); setEditingVersion(null); setQueueVersion(null); setPlaylistVersion(null); setQueueMenu(null); setContextMenu(null); setHostTrack(null);
    setWorkspaceViewOpen(false);
    setHostPanelsOpen(false);
    workspaceHistory.setFields({ preferenceGroups: preferenceGroupsFor(section), preferenceSearch: '' });
    setSettingsSection(section); setSettingsFocusRequest(value => value + 1); setSettingsOpen(true);
  };
  useEffect(() => { if (!busy && pendingPreferences.current) openPreferences(pendingPreferences.current); }, [busy]);
  const [editingVersion, setEditingVersion] = useState<Version | null>(null);
  useEffect(() => { if (!workspaceHistory.context.restoring.current) songList.current?.scrollTo(0, 0); }, [search, librarySort, libraryFilter]);
  const modalOpen = !!(hostSetup || settingsOpen || workspaceViewOpen || hostPanelsOpen || queueVersion || editingRequest || editingVersion || playlistVersion || mediaReviewOpen || mediaManagerOpen || hostTrack);

  useEffect(() => {
    let deadline = state?.nextStartAtMs ?? 0;
    for (const singer of state?.singers ?? []) deadline = Math.max(deadline, timedSingerReturnAt(singer.unavailableUntilMs));
    setClockMs(Date.now());
    if (deadline <= Date.now()) return;
    const timer = window.setInterval(() => {
      const now = Date.now(); setClockMs(now);
      if (now >= deadline) window.clearInterval(timer);
    }, 250);
    return () => window.clearInterval(timer);
  }, [state?.nextStartAtMs, state?.singers]);

  useEffect(() => {
    let alive = true;
    // Subscribe before the initial snapshot so an intervening update is not lost.
    const unsubscribe = window.tpv.subscribe(value => { if (alive) setState(current => !current || value.revision >= current.revision ? value : current); });
    window.tpv.getState().then(value => { if (alive) setState(current => !current || value.revision >= current.revision ? value : current); })
      .catch(error => { if (alive) setNotice(`Could not load the show: ${String(error)}`, 'error'); });
    return () => { alive = false; unsubscribe(); };
  }, []);


  useEffect(() => {
    let alive = true;
    void window.tpv.getCollections().then(value => { if (alive) setCollections(value); })
      .catch(error => { if (alive) setNotice(`Could not load playlists and history: ${String(error)}`, 'error'); });
    return () => { alive = false; };
  }, [state?.revision]);

  useEffect(() => {
    let alive = true;
    void window.tpv.getLibraryFilenames().then(value => { if (alive) setLibraryFilenames(value); })
      .catch(() => { if (alive) setNotice('Filename search is unavailable.', 'error'); });
    return () => { alive = false; };
  }, [state?.revision, filenameRefresh]);

  const versionCount = state?.versions.length;
  const monitorLocalMedia = screen === 'library' || screen === 'playlists';
  useEffect(() => {
    if (!monitorLocalMedia || versionCount === undefined || !settings.sourceVisibility.local) return;
    let active = true, checking = false;
    const refresh = () => {
      if (checking) return;
      checking = true;
      void window.tpv.getMissingLocalMedia().then(ids => {
        if (active && ids) setMissingLocalMedia(current => current.size === ids.length && ids.every(id => current.has(id)) ? current : new Set(ids));
      }).catch(() => {}).finally(() => { checking = false; });
    };
    refresh();
    const timer = window.setInterval(refresh, 15000);
    return () => { active = false; window.clearInterval(timer); };
  }, [monitorLocalMedia, versionCount, filenameRefresh, settings.sourceVisibility.local]);

  useEffect(() => {
    let alive = true;
    void window.tpv.getShortcuts().then(result => {
      if (alive) { setShortcuts(result.shortcuts); setShortcutsPath(result.path); if (result.error) setNotice(`${result.error} Defaults are active until the file is fixed and the app restarted.`, 'error'); }
    }).catch(error => { if (alive) setNotice(`Could not load keyboard shortcuts: ${String(error)}`, 'error'); });
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    let alive = true, receivedSystemTheme = false;
    const unsubscribe = window.tpv.onSystemDarkMode(value => { receivedSystemTheme = true; setPrefersDark(value); });
    void window.tpv.getSettings().then(async result => {
      let loaded = result.settings;
      const previousTheme = localStorage.getItem('tpv-theme');
      if (result.created && (previousTheme === 'day' || previousTheme === 'night'))
        loaded = await window.tpv.saveSettings({ appearance: previousTheme });
      if (alive) {
        if (!receivedSystemTheme) setPrefersDark(result.systemPrefersDark);
        setSettings(loaded); setSettingsPath(result.path);
        setHostSetup(loaded.hostSetupPending && !loaded.hostHandle);
      }
    }).catch(error => { if (alive) setNotice(`Could not load preferences: ${String(error)}`, 'error'); });
    return () => { alive = false; unsubscribe(); };
  }, []);

  const theme = resolveBoothTheme(settings.appearance, prefersDark);
  useEffect(() => { document.documentElement.dataset.theme = theme; }, [theme]);

  useEffect(() => { document.documentElement.dataset.accent = settings.accentColor; }, [settings.accentColor]);
  useEffect(() => {
    document.documentElement.style.setProperty('--booth-font-family', appearanceFontStack(settings.fontFamily) ?? '');
  }, [settings.fontFamily]);

  const cycleAccent = async () => {
    if (accentSaveInFlight.current || !settingsPath) return;
    accentSaveInFlight.current = true; setAccentSaving(true);
    try {
      const accentColor = await window.tpv.cycleAccentColor();
      setSettings(current => ({ ...current, accentColor }));
    } catch { setNotice('Could not save the accent color. Please try again.', 'error'); }
    finally { accentSaveInFlight.current = false; setAccentSaving(false); }
  };

  useEffect(() => window.tpv.onFocusSearch(() => actionHandler.current('search')), []);
  useEffect(() => window.tpv.onAppAction(action => actionHandler.current(action)), []);
  useEffect(() => window.tpv.onSettings(setSettings), []);
  useEffect(() => window.tpv.onShortcuts(setShortcuts), []);
  useEffect(() => { if (settingsPath) void window.tpv.appReady(); }, [settingsPath]);
  useEffect(() => {
    if (!searchFocusRequest || !searchInput.current) return;
    searchInput.current.focus();
    setSearchFocusRequest(0);
  }, [searchFocusRequest, hostVisiblePanels.navigation]);
  useEffect(() => {
    if (!contextMenu) return;
    const dismiss = (event: MouseEvent) => { if (!(event.target as HTMLElement).closest('.song-menu')) setContextMenu(null); };
    window.addEventListener('mousedown', dismiss);
    return () => window.removeEventListener('mousedown', dismiss);
  }, [contextMenu]);

  useEffect(() => {
    if (!queueMenu) return;
    const dismiss = (event: MouseEvent) => { if (!(event.target as HTMLElement).closest('.queue-menu')) setQueueMenu(null); };
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') setQueueMenu(null); };
    window.addEventListener('mousedown', dismiss); window.addEventListener('keydown', escape);
    return () => { window.removeEventListener('mousedown', dismiss); window.removeEventListener('keydown', escape); };
  }, [queueMenu]);

  const blacklist = useMemo(() => compileSongBlacklist(settings), [settings.songBlacklist, settings.artistBlacklist]);
  const supersededVersions = useMemo(() => supersededRecordingIds(state?.versions ?? [], libraryFilenames), [state?.versions, libraryFilenames]);
  const versions = useMemo(() => {
    const availableDropbox = new Set(dropboxStatus.availableVersionIds);
    const availableManaged = new Set(managedLibraryStatus.availableVersionIds);
    return state ? visibleVersions(state).filter(version => !supersededVersions.has(version.id) && !blacklist.isBlocked(version) &&
      (version.source?.provider !== 'dropbox' || availableDropbox.has(version.id)) &&
      (!isManagedLibrarySource(version.source) || availableManaged.has(version.id))) : [];
  }, [state, blacklist, dropboxStatus, managedLibraryStatus, supersededVersions]);
  const libraryTags = useMemo(() => libraryTagOptions(versions), [versions]);
  const activeLibraryTag = libraryTags.some(tag => tag.key === libraryTagFilter) ? libraryTagFilter : '';
  useEffect(() => {
    if (libraryTagFilter && !activeLibraryTag) setLibraryTagFilter('');
  }, [libraryTagFilter, activeLibraryTag]);
  const columnChoices = useMemo(() => libraryColumns(versions, settings.libraryResultFields), [versions, settings.libraryResultFields]);
  const hostVersionAllowed = (versionId: string) => !!(state && isVersionAllowed(state, versionId) && !blacklist.isBlocked(state.versions.find(version => version.id === versionId) ?? {}));
  const communityCatalogScope = JSON.stringify([settings.sharedCatalogEnabled, settings.sharedCatalogConfigFile, settings.songBlacklist, settings.artistBlacklist, settings.sourceVisibility]);
  const dropboxSearchable = dropboxStatus.state === 'connected' && !!dropboxStatus.selection;
  const managedSources = managedLibraryStatus.sources;
  const sourceChoices = settings.librarySourceOrder.filter(provider => provider !== 'singa' && settings.sourceVisibility[provider] && !isCatalogOnlySource(provider) &&
    (provider !== 'dropbox' || dropboxSearchable) && (!isManagedLibraryProvider(provider) || managedSources[provider].connected));
  // History may temporarily revisit an older filter. Do not rewrite preferences on Back.
  const [navigationSources, setNavigationSources] = useState<SongResultProvider[]>();
  const sourcePreference = navigationSources ?? settings.librarySourceFilters;
  const savedSourceFilters = browseSession?.sources ?? sourcePreference;
  const sourceFilters = useMemo(() => savedSourceFilters.filter(provider => provider !== 'singa' && !isCatalogOnlySource(provider) &&
    (provider !== 'dropbox' || dropboxSearchable) && (!isManagedLibraryProvider(provider) || managedSources[provider].connected)),
  [savedSourceFilters, dropboxSearchable, managedSources]);
  const sourceFilterKey = sourceFilters.join(',');
  const offersSource = (provider: SongResultProvider) => (!activeLibraryTag || provider === 'local') &&
    settings.sourceVisibility[provider] && (!sourceFilters.length || sourceFilters.includes(provider));
  const discoverTrack = browseSession?.discoverTrack;
  const duetsOnly = libraryFilter === 'duets';
  // Saved filters narrow later searches. Only a deliberate browse opens a list with no query.
  const libraryBrowsing = Boolean(discoverTrack || libraryBrowse || activeLibraryTag || search.trim() ||
    (browseSession && sourceFilters.length) || libraryFilter !== 'all');
  // The visible search stays empty while the selected facet drives catalog discovery.
  const artistQuery = libraryBrowse?.kind === 'artist' ? libraryBrowse.label : '';
  const providerQuery = libraryBrowse ? artistQuery : search;
  const catalogQuery = libraryBrowse?.kind === 'brand' ? libraryBrowse.brand ?? '' : providerQuery;
  const metadataRevision = JSON.stringify([filenameRefresh, settings.metadataFormat, settings.metadataTemplates]);
  const brandIds = libraryBrowse?.kind === 'brand' && offersSource('local')
    ? versions.filter(version => !version.source && Object.hasOwn(libraryFilenames, version.id)).map(version => version.id) : [];
  const browseMetadata = useLibraryResultMetadata(brandIds, metadataRevision, window.tpv.getLibraryMetadata);
  const searchCommunityLibrary = useCallback((query: string, cursor?: string) =>
    window.tpv.searchCommunityCatalog(query, cursor, catalogBrowseFilter(libraryBrowse)), [libraryBrowse]);
  const importSort: LibrarySort = librarySort === 'date-desc' || librarySort === 'import-newest' ? 'import-newest' : 'import-oldest';
  const [latestCollectionOpen, setLatestCollectionOpen] = useState(false);
  const legacyLatestIds = useMemo(() => ((settings.latestTrackDays && screen === 'library') || latestCollectionOpen)
    ? versions.filter(version => !version.source && !version.localAddedDate &&
      Object.hasOwn(libraryFilenames, version.id)).map(version => version.id) : [],
    [settings.latestTrackDays, screen, latestCollectionOpen, versions, libraryFilenames]);
  const latestDates = useLibraryResultMetadata(legacyLatestIds, metadataRevision, window.tpv.getLibraryDates);
  const [latestClock, setLatestClock] = useState(() => Date.now());
  const loadDiscover = useCallback((query: DiscoverQuery): Promise<DiscoverResult> =>
    window.tpv.getCatalogDiscover(query),
  [settings.sourceVisibility.karaokenerds, settings.songBlacklist, settings.artistBlacklist, filenameRefresh, state?.versions.length]);
  const discoverSaved = useMemo(() => {
    const visible = new Set(versions.map(version => version.id));
    const saved = new Map<string, Version | null>();
    for (const version of state?.versions ?? []) {
      if (version.source?.provider !== 'youtube') continue;
      const video = version.source.videoId;
      saved.set(video, saved.has(video) || !visible.has(version.id) || missingLocalMedia.has(version.id) ? null : version);
    }
    return saved;
  }, [state?.versions, versions, missingLocalMedia]);
  const discoverPolicy = state?.policy;
  const discoverAllowed = useCallback((track: CatalogRequestTrack) => {
    if (!settings.sourceVisibility.karaokenerds || !discoverPolicy || blacklist.isBlocked(track)) return false;
    if (discoverSaved.has(track.youtubeId)) {
      const saved = discoverSaved.get(track.youtubeId);
      return !!saved && settings.sourceVisibility[sourceForVersion(saved)];
    }
    return !discoverPolicy.ageRestricted && discoverPolicy.includeVersionIds === null &&
      !discoverPolicy.excludeVersionIds.includes('catalog:youtube:' + track.youtubeId);
  }, [settings.sourceVisibility, discoverPolicy, blacklist, discoverSaved]);
  useEffect(() => {
    const timer = window.setInterval(() => setLatestClock(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);
  useEffect(() => { if (!workspaceHistory.context.restoring.current) songList.current?.scrollTo(0, 0); }, [sourceFilterKey, libraryBrowse, activeLibraryTag]);
  const catalogSearch = useLibraryCatalogSearch(catalogQuery, screen === 'library' && !discoverTrack && offersSource('karaokenerds') && (libraryBrowse?.kind !== 'brand' || !!catalogBrowseFilter(libraryBrowse)),
    communityCatalogScope + JSON.stringify(libraryBrowse), searchCommunityLibrary, !!libraryBrowse);
  const providerCatalogScope = JSON.stringify([state?.policy, settings.songBlacklist, settings.artistBlacklist, settings.sourceVisibility, karaFunPlayable, karaFunAccount.revision, partyTymePlayable, partyTymeAccount.revision]);
  const [communityLatest, setCommunityLatest] = useState<{
    tracks: import('../domain/unified-library').LibraryCatalogTrack[]; next: string | null; loading: boolean; error: string;
  }>({ tracks: [], next: null, loading: false, error: '' });
  const browsingCommunity = screen === 'library' && !search.trim() && collectionLink?.kind === 'source' &&
    collectionLink.id === 'karaokenerds' && sourceFilters.includes('karaokenerds') && offersSource('karaokenerds');
  const libraryRows = useMemo(() => {
    if (!state) return [];
    if (discoverTrack) {
      if (!discoverAllowed(discoverTrack)) return [];
      const saved = discoverSaved.get(discoverTrack.youtubeId);
      return saved ? [saved] : [
        { ...catalogRecording(discoverTrack, 'catalog:youtube:' + discoverTrack.youtubeId, 'karaokenerds'), catalogTrack: discoverTrack },
      ];
    }
    if (!libraryBrowsing) return versions.filter(version => version.id === revealedLibraryId);
    return unifiedLibrary(state, libraryBrowse ? '' : search, libraryFilenames, importSort, duetsOnly ? 'all' : libraryFilter,
      browsingCommunity ? communityLatest.tracks : !activeLibraryTag && catalogSearch.result?.status === 'ready' ? catalogSearch.result.tracks : [], versions).filter(version => !blacklist.isBlocked(version));
  }, [state, versions, search, libraryFilenames, importSort, libraryFilter, duetsOnly, catalogSearch.result, communityLatest.tracks, browsingCommunity, blacklist, libraryBrowsing, revealedLibraryId, libraryBrowse, activeLibraryTag, discoverTrack, discoverAllowed, discoverSaved]);
  const karaFunSearch = useKaraFunSearch(window.tpv.karaFun, karaFunAccount, providerQuery, settings.sourceVisibility.karafun && offersSource('karafun') && screen === 'library' && (libraryFilter === 'all' || duetsOnly), providerCatalogScope);
  const partyTymeSearch = usePartyTymeSearch(window.tpv.partyTyme, partyTymeAccount, providerQuery, partyTymePlayable && offersSource('partytyme') && screen === 'library' && libraryFilter === 'all', providerCatalogScope);
  const youtubeSearch = useYouTubeSearch(window.tpv.youtubeSearch, providerQuery, settings.sourceVisibility.youtube && offersSource('youtube') && settings.youtubeSearchEnabled && screen === 'library' && libraryFilter === 'all' && !state?.policy.ageRestricted && state?.policy.includeVersionIds === null,
    JSON.stringify([providerCatalogScope, settings.youtubeSearchMode, settings.youtubeApprovedChannels, settings.youtubeBlockedChannels, settings.ytDlpExecutable, settings.ytDlpChannel]));
  const librarySearching = (browsingCommunity && communityLatest.loading) || catalogSearch.phase === 'searching' || karaFunSearch.loading || partyTymeSearch.loading || youtubeSearch.loading || browseMetadata.loading;
  const retained = browseSession?.brandResults?.scope === providerCatalogScope ? browseSession.brandResults : null;
  const [folderGroups, setFolderGroups] = useState<Awaited<ReturnType<typeof window.tpv.localFolderGroups>>>([]);
  useEffect(() => {
    if (screen !== 'library' || !showId || importActive) return;
    let current = true;
    window.tpv.localFolderGroups?.().then(groups => { if (current) setFolderGroups(groups); })
      .catch(() => { if (current) setNotice('Could not read the library folders.', 'error'); });
    return () => { current = false; };
  }, [showId, screen, importActive, filenameRefresh, versionCount, setNotice]);
  const folderIds = useMemo(() => libraryFolder === null ? null :
    new Set(folderGroups.find(group => group.id === libraryFolder)?.ids), [libraryFolder, folderGroups]);
  const filtered = useMemo(() => unifiedSongResults(libraryRows, new Set(state?.versions.map(row => row.id)), {
    karaFun: libraryFilter === 'all' || duetsOnly ? retained?.karaFun ?? karaFunSearch.result : null,
    partyTyme: libraryFilter === 'all' ? retained?.partyTyme ?? partyTymeSearch.result : null, partyTymeConnected: partyTymePlayable,
    youtube: youtubeSearch.result,
    karaFunConnected: karaFunPlayable, sort: importSort, sourceVisibility: settings.sourceVisibility, sourceFilters, sourceOrder: settings.librarySourceOrder,
    filenames: libraryFilenames, missingMedia: missingLocalMedia,
    matches: row => (!folderIds || folderIds.has(row.id)) && !(state && invalidRecording(state, row)) && !blacklist.isBlocked(row) && (!duetsOnly || row.isDuet === true) && (!activeLibraryTag || matchesLibraryTag(row, activeLibraryTag)) &&
      (!libraryBrowse || matchesLibraryBrowse(libraryBrowse, row, browseMetadata.values.get(row.id))),
  }), [libraryRows, state, karaFunSearch.result, partyTymeSearch.result, partyTymePlayable, youtubeSearch.result,
    retained, karaFunPlayable, importSort, blacklist, settings.sourceVisibility, sourceFilters, settings.librarySourceOrder, libraryBrowse, browseMetadata.values,
    activeLibraryTag, libraryFilter, duetsOnly, libraryFilenames, missingLocalMedia, folderIds]);

  useEffect(() => {
    if (!focusRevealedTrack.current || screen !== 'library' || !hostVisiblePanels.library || hostTrack) return;
    focusRevealedTrack.current = false;
    const title = songList.current?.querySelector<HTMLButtonElement>('[data-song-result][aria-current="true"] .host-track-title');
    (title ?? searchInput.current)?.focus();
  }, [screen, hostVisiblePanels.library, hostTrack, filtered, selectedVersionId]);

  const latestRequest = useRef(0);
  const recentProviderResults = useRef<{ scope: string; rows: Map<string, SongResult> }>({ scope: '', rows: new Map() });
  const latestScope = JSON.stringify([state?.showId, state?.hostEpoch, providerCatalogScope, communityCatalogScope]);
  useEffect(() => {
    if (recentProviderResults.current.scope !== latestScope) recentProviderResults.current = { scope: latestScope, rows: new Map() };
    if (screen !== 'library') return;
    const rows = recentProviderResults.current.rows;
    for (const [key, row] of rows) if (!recentTrackDay(row, undefined, settings.latestTrackDays, latestClock)) rows.delete(key);
    for (const row of filtered) {
      if (row.resultProvider !== 'local' && recentTrackDay(row, undefined, settings.latestTrackDays, latestClock)) {
        rows.set(recordingKeyFor(row.source) ?? row.id, row);
      }
    }
  }, [filtered, screen, settings.latestTrackDays, latestClock, latestScope]);

  const loadLatestCommunity = useCallback(async (cursor?: string) => {
    const id = ++latestRequest.current;
    setCommunityLatest(current => ({ tracks: cursor ? current.tracks : [], next: cursor ?? null, loading: true, error: '' }));
    try {
      const result = await window.tpv.getLatestCommunityTracks(cursor);
      if (id !== latestRequest.current) return;
      if (result.status !== 'ready') {
        setCommunityLatest(current => ({ ...current, loading: false, error: cursor ? 'Could not load the next catalog page. Reopen this list and try again.' : '' }));
        return;
      }
      setCommunityLatest(current => ({ tracks: [...current.tracks, ...result.tracks], next: result.nextCursor ?? null, loading: false, error: '' }));
    } catch {
      if (id === latestRequest.current) setCommunityLatest(current => ({ ...current, loading: false, error: 'Could not read recent Karaoke Nerds tracks.' }));
    }
  }, []);
  useEffect(() => {
    if (browsingCommunity || (screen === 'playlists' && latestCollectionOpen && settings.latestTrackDays && settings.sourceVisibility.karaokenerds))
      void loadLatestCommunity();
    else setCommunityLatest({ tracks: [], next: null, loading: false, error: '' });
    return () => { latestRequest.current++; };
  }, [screen, browsingCommunity, latestCollectionOpen, settings.latestTrackDays, settings.sourceVisibility.karaokenerds, latestScope, loadLatestCommunity]);

  const newTracks = useMemo(() => {
    const known = knownTracks(collections, state?.requests ?? []);
    const recordingKeys = new Set(state?.versions.filter(row => known.has(row.id)).map(row => recordingKeyFor(row.source)));
    const library = state && latestCollectionOpen ? unifiedLibrary(state, '', libraryFilenames, 'import-oldest', 'all',
      communityLatest.tracks, versions) : versions;
    const savedRows = screen === 'playlists' && latestCollectionOpen ? unifiedSongResults(library, new Set(versions.map(row => row.id)), {
      karaFunConnected: karaFunPlayable, partyTymeConnected: partyTymePlayable,
      sourceVisibility: settings.sourceVisibility, sort: 'import-oldest', filenames: libraryFilenames, missingMedia: missingLocalMedia,
    }) : [];
    const classify = (row: SongResult) => {
      const identity = recordingKeyFor(row.source);
      if (known.has(row.id) || identity && recordingKeys.has(identity) || missingLocalMedia.has(row.id)) return;
      return recentTrackDay(row, latestDates.values.get(row.id)?.dateAdded, settings.latestTrackDays, latestClock);
    };
    const visibleIds = new Set((screen === 'library' ? filtered : []).filter(row => classify(row)).map(row => row.id));
    const keys = new Set(savedRows.map(row => recordingKeyFor(row.source) ?? row.id));
    const discovered = screen === 'playlists' && latestCollectionOpen && recentProviderResults.current.scope === latestScope &&
      state?.policy.includeVersionIds === null && !state.policy.ageRestricted
      ? [...recentProviderResults.current.rows].filter(([key, row]) => !keys.has(key) && !state.policy.excludeVersionIds.includes(row.id) &&
        !state.versions.some(version => recordingKeyFor(version.source) === key) && !blacklist.isBlocked(row) && settings.sourceVisibility[row.resultProvider])
        .map(([, row]) => row) : [];
    const latest = [...savedRows, ...discovered].flatMap(row => {
      if (row.resultProvider === 'local') return [{song: row, date: row.localAddedDate ?? latestDates.values.get(row.id)?.dateAdded ?? ''}];
      const date = classify(row);
      return date ? [{ song: row, date }] : [];
    }).sort(compareLatestTracks);
    return { visibleIds, latest };
  }, [collections, state, versions, screen, settings.latestTrackDays, settings.sourceVisibility, latestDates.values, latestClock,
    filtered, karaFunPlayable, partyTymePlayable, libraryFilenames, missingLocalMedia, latestCollectionOpen,
    communityLatest.tracks, blacklist, latestScope]);

  function clearLibraryBrowse() {
    setLibraryFolder(null); setCollectionLink(null);
    ++browseIntent.current;
    setBrowseSession(null);
  }

  function browseLibrary(browse: LibraryBrowse) {
    setLibraryFolder(null); setCollectionLink(null);
    ++browseIntent.current;
    // These services offer text search, so keep their current receipts without issuing the old query again.
    const brandResults = browse.kind === 'brand' ? retained ?? {
      scope: providerCatalogScope, karaFun: karaFunSearch.result, partyTyme: partyTymeSearch.result,
    } : null;
    setBrowseSession({ facet: browse, sources: [], brandResults });
    setSearch('');
    setLibraryFilter('all');
    setLibraryTagFilter('');
    setSelectedVersionId('');
    setRevealedLibraryId('');
    setContextMenu(null);
    navigateWorkspace('library');
  }

  // Exact navigation uses a temporary unfiltered view. Saved source preferences
  // still apply after the next search. Availability and show rules stay in force.
  const selectLibraryVersion = (id: string) => {
    clearLibraryBrowse();
    setBrowseSession({ facet: null, sources: [], brandResults: null });
    setSearch('');
    setLibraryFilter('all');
    setLibraryTagFilter('');
    setSelectedVersionId(id);
    setRevealedLibraryId(id);
    navigateWorkspace('library');
  };
  const songbookVersion = (id: string) => versions.find(version => version.id === id &&
    !missingLocalMedia.has(id) && sourceIsVisible(version, settings.sourceVisibility));
  const queueSongbookTrack = (track: DesktopSongbookTrack): QueueSelection | undefined => {
    if (track.versionId) return songbookVersion(track.versionId);
    const entry = track.catalogTrack;
    if (!entry || !discoverAllowed(entry)) return;
    return discoverSaved.get(entry.youtubeId) ??
      { ...catalogRecording(entry, 'catalog:youtube:' + entry.youtubeId, 'karaokenerds'), catalogTrack: entry };
  };
  const openSongbookTrack = (track: DesktopSongbookTrack, trigger: HTMLButtonElement) => {
    if (track.catalogTrack && discoverAllowed(track.catalogTrack)) { openExactCatalogTrack(track.catalogTrack, trigger); return; }
    if (track.versionId && songbookVersion(track.versionId)) { selectLibraryVersion(track.versionId); return; }
    findTrackByTitle(track.title);
  };
  const findTrackByTitle = (title: string) => {
    clearLibraryBrowse();
    setBrowseSession({ facet: null, sources: [], brandResults: null });
    setLibraryTagFilter('');
    setLibraryFilter('all');
    setSelectedVersionId('');
    setRevealedLibraryId('');
    setSearch(title);
    navigateWorkspace('library');
  };
  const findLatestTrack = (song: SongResult) => {
    if (song.persisted) { selectLibraryVersion(song.id); return; }
    ++browseIntent.current;
    setBrowseSession({ facet: null, sources: [song.resultProvider], brandResults: null });
    setLibraryTagFilter('');
    setLibraryFilter('all');
    setSelectedVersionId('');
    setRevealedLibraryId('');
    setSearch(song.title);
    navigateWorkspace('library');
  };
  const openExactCatalogTrack: OpenCatalogHostTrack = (track, trigger) => {
    const saved = discoverSaved.get(track.youtubeId);
    if (!discoverAllowed(track)) {
      setNotice('This recording is unavailable under the current source or show settings.', 'error');
      return;
    }
    if (saved) {
      openHostTrack({ versionId: saved.id, title: saved.title, artist: saved.artist }, trigger);
      return;
    }
    const id = 'catalog:youtube:' + track.youtubeId;
    openHostTrack({ title: track.title, artist: track.artist, result: {
      ...catalogRecording(track, id, 'karaokenerds'), catalogTrack: track, resultProvider: 'karaokenerds', persisted: false,
    } }, trigger);
  };
  const findDiscoverTrack = (track: CatalogRequestTrack) => {
    if (busy || !discoverAllowed(track)) return;
    discoverScrollTop.current = mainWorkspace.current?.scrollTop ?? 0;
    ++browseIntent.current;
    setBrowseSession({ facet: null, sources: [], brandResults: null, discoverTrack: track });
    setLibraryTagFilter('');
    setLibraryFilter('all');
    setSearch('');
    setRevealedLibraryId('');
    setSelectedVersionId(discoverSaved.get(track.youtubeId)?.id ?? 'catalog:youtube:' + track.youtubeId);
    navigateWorkspace('library');
  };
  const saveLibrarySources = async (selected: SongResultProvider[]) => {
    setSavingLibrarySources(true);
    setNavigationSources(selected);
    setRevealedLibraryId('');
    try {
      const saved = await window.tpv.saveSettings({ librarySourceFilters: selected });
      setSettings(current => ({ ...current, librarySourceFilters: saved.librarySourceFilters }));
    } catch (error) { setNotice(`Could not save source filters: ${String(error)}`, 'error'); }
    finally { setSavingLibrarySources(false); setNavigationSources(undefined); }
  };

  const saveLibraryFields = async (fields: readonly LibraryResultField[]) => {
    setSavingLibraryFields(true);
    try {
      const saved = await window.tpv.saveSettings({ libraryResultFields: [...fields] });
      setSettings(current => ({ ...current, libraryResultFields: saved.libraryResultFields }));
    } catch (error) { setNotice(`Could not save search columns: ${String(error)}`, 'error'); }
    finally { setSavingLibraryFields(false); }
  };

  const pending = state?.requests.filter(r => r.status === 'pending') ?? [];
  const future = state ? orderedFuture(state, settings.rotationMode, clockMs) : [];
  const queueTimeline = useQueueTimeline(state?.playback?.generationId ?? null);
  const queueWaits = estimateQueueWaits({ generation: state?.playback?.generationId ?? null,
    playing: state?.playback?.status === 'playing', autoAdvance: settings.autoAdvance, timeline: queueTimeline,
    tempo: trackAdjustments.tempo.state === 'ready' || trackAdjustments.tempo.state === 'unavailable'
      ? trackAdjustments.tempo.value : null,
    intervalSeconds: settings.pauseIntervalSeconds, items: future.map(request => ({ id: request.id,
      ready: !!state && requestSingersAvailable(state, request, clockMs) && hostVersionAllowed(request.versionId) &&
        !queuePreparation(state.versions.find(version => version.id === request.versionId), downloadStatus, providerPreparations)?.pending })) });
  const selectedFutureIndex = future.findIndex(request => request.id === selectedRequestId);
  const selectedFuture = future[selectedFutureIndex];
  const canMoveQueueUp = selectedFutureIndex > 0;
  const canMoveQueueDown = selectedFutureIndex >= 0 && selectedFutureIndex < future.length - 1;
  const canPromoteQueue = canMoveQueueUp && selectedFuture?.status === 'accepted' && hostVersionAllowed(selectedFuture.versionId);
  const automaticQueueOrder = !state?.manualQueueOrder?.length && !state?.promotedRequestId;
  const eligibleFuture = state && future.some(r => r.status === 'accepted' && requestSingersAvailable(state, r, clockMs) && hostVersionAllowed(r.versionId));
  const staged = state?.requests.find(r => r.id === state.stagedRequestId);
  const stagedPreparation = queuePreparation(state?.versions.find(version => version.id === staged?.versionId), downloadStatus, providerPreparations);
  const featuredNext = staged?.id === future[0]?.id && staged && hostVersionAllowed(staged.versionId) && !stagedPreparation?.pending && !stagedPreparation?.failed ? staged : undefined;
  const stagedBlocked = !!(state && staged && !hostVersionAllowed(staged.versionId));
  const active = state?.requests.find(r => r.id === state.playback?.requestId);
  const activeSinga = !!active && state?.versions.find(version => version.id === active.versionId)?.source?.provider === 'singa';
  const stageOccupied = !!active?.singerId;
  const performancePaused = state?.playback?.status === 'paused';
  const pauseRemaining = state ? remainingPauseSeconds(state, clockMs) : 0;
  const canPlay = !busy && !transportBusy && !activeSinga && (!!active || (!stagedBlocked && !pauseRemaining && !!(staged || eligibleFuture)));
  const canStop = !!state && !activeSinga;
  const performanceActive = !!active && !activeSinga;
  const canSeek = performanceActive && !!queueTimeline?.seekable && !queueTimeline.seeking;
  const [accountBook, setAccountBook] = useState<Awaited<ReturnType<DesktopSongbookBridge['desktopSongbookRefresh']>>>();
  const accountKey = accountBook?.state === 'signed-out' ? '' : accountBook?.accountKey;
  useEffect(() => {
    let generation = 0;
    const reload = () => {
      const request = ++generation;
      window.tpv.desktopSongbookRefresh?.().then(book => { if (generation === request) setAccountBook(book); })
        .catch(() => { if (generation === request) setAccountBook(undefined); });
    };
    reload();
    window.addEventListener(SONGBOOK_CHANGED, reload);
    return () => { generation++; window.removeEventListener(SONGBOOK_CHANGED, reload); };
  }, [showId]);
  const atHome = screen === 'library' && !libraryBrowsing && !revealedLibraryId;
  const [homeGenres, setHomeGenres] = useState<LibraryLink[]>([]);
  useEffect(() => {
    if (!atHome || !showId) return;
    let current = true;
    loadDiscover({ filters: initialDiscoverView.filters, sort: 'title', offset: 0, libraryOnly: false })
      .then(result => { if (current) setHomeGenres(result.status === 'ready' ? result.page.facets.genres.map(([id,count]) =>
        ({kind:'genre', id, label:id, count})) : []); })
      .catch(() => { if (current) setHomeGenres([]); });
    return () => { current = false; };
  }, [loadDiscover, atHome, showId, discoverStatus]);
  // Navigation restores the view of the current show. It never replays an action.
  const workspaceHistory = useWorkspaceHistory(showId, {
    screen, liveQueueView, collectionView, collectionSinger, collectionLink, libraryFolder,
    search, browseSession, sourceKey: sourcePreference.join(','), libraryTagFilter, librarySortOverride, libraryFilter, selectedVersionId, revealedLibraryId,
    selectedRequestId, settingsOpen, settingsSection, workspaceViewOpen, hostPanelsOpen, mediaManagerOpen,
    mediaReviewOpen, support, track: hostTrack?.track, queueVersion, playlistVersion,
    editingVersionId: editingVersion?.id, editingRequestId: editingRequest?.id,
    discoverFilters: discoverView.filters, discoverSort: discoverView.sort, discoverOffset: discoverView.offset,
    libraryOnly: discoverView.libraryOnly, genresOpen: discoverView.genresOpen, detailsOpen: discoverView.detailsOpen,
  }, route => {
    ++browseIntent.current;
    pendingPreferences.current = null;
    setQueueMenu(null); setContextMenu(null);
    setScreen(route.screen); setLiveQueueView(route.liveQueueView); setCollectionView(route.collectionView);
    setCollectionSinger(route.collectionSinger); setCollectionLink(route.collectionLink); setLibraryFolder(route.libraryFolder);
    setSearch(route.search); setBrowseSession(route.browseSession); setLibraryTagFilter(route.libraryTagFilter);
    setNavigationSources(route.sourceKey === settings.librarySourceFilters.join(',') ? undefined :
      route.sourceKey ? route.sourceKey.split(',') as SongResultProvider[] : []);
    setLibrarySort(route.librarySortOverride); setLibraryFilter(route.libraryFilter);
    setSelectedVersionId(route.selectedVersionId); setRevealedLibraryId(route.revealedLibraryId);
    setSelectedRequestId(route.selectedRequestId); setSettingsSection(route.settingsSection); setSettingsOpen(route.settingsOpen);
    setWorkspaceViewOpen(route.workspaceViewOpen); setHostPanelsOpen(route.hostPanelsOpen);
    setMediaManagerOpen(route.mediaManagerOpen); setMediaReviewOpen(route.mediaReviewOpen); setSupport(route.support);
    setHostTrack(route.track ? { track: route.track } : null);
    setQueueVersion(route.queueVersion); setPlaylistVersion(route.playlistVersion);
    setEditingVersion(state?.versions.find(v => v.id === route.editingVersionId) ?? null);
    setEditingRequest(state?.requests.find(r => r.id === route.editingRequestId && ['accepted', 'staged', 'pending'].includes(r.status)) ?? null);
    setDiscoverView(current => ({ ...current, filters: route.discoverFilters, sort: route.discoverSort,
      offset: route.discoverOffset, libraryOnly: route.libraryOnly, genresOpen: route.genresOpen, detailsOpen: route.detailsOpen }));
  }, mainWorkspace, songList, busy || importPickerBusy || backupBusy || relinkBusy || savingLibrarySources || hostSetup, {
    key: accountKey,
    onChange: () => {
      setCollectionLink(current => current?.kind === 'account' ? null : current);
      if (collectionView === 'account-songbook') {
        setHostTrack(null);
        setQueueVersion(null);
        setPlaylistVersion(null);
        setContextMenu(null);
      }
    },
  });
  const { canNavigateBack, canNavigateForward } = workspaceHistory;
  useEffect(() => {
    void window.tpv.updateMenuContext({ busy: busy || importPickerBusy, modal: modalOpen, videoImportBlocked: importActive, canNavigateBack, canNavigateForward,
      canPlay, canStop, performanceActive, canSeek, canMoveQueueUp, canMoveQueueDown, canPromoteQueue, canRemoveQueue: !!selectedFuture }).catch(() => {});
  }, [busy, importPickerBusy, modalOpen, importActive, canPlay, canStop, performanceActive, canSeek, canMoveQueueUp, canMoveQueueDown, canPromoteQueue, selectedFuture, canNavigateBack, canNavigateForward]);
  const describe = (request?: SongRequest) => {
    const names = request ? performerIds(request).map(id => state?.singers.find(s => s.id === id)?.name ?? 'Unknown singer') : [];
    const singer = names.join(' & ') || 'Unassigned';
    const song = state?.versions.find(v => v.id === request?.versionId);
    return { singer, title: song?.title ?? 'Unknown song', artist: song?.artist ?? '' };
  };
  const run = async (operation: () => Promise<Result | void>, success?: string, preserveRecovery = false) => {
    setBusy(true);
    try {
      const result = await operation();
      if (result?.cancelled) return;
      if (result && !result.ok) setNotice(result.error || 'The action could not be completed.', result.preparing ? 'info' : 'error', result.mediaRecovery);
      else if (!(preserveRecovery && noticeRecovery)) setNotice(result?.notice || success || '', success ? 'success' : 'info');
    } catch (error) { setNotice(error instanceof Error ? error.message : String(error), 'error'); }
    finally { setBusy(false); }
  };
  const command = (payload: Command, success?: string) => run(() => window.tpv.command(payload), success, payload.type === 'stop');
  function moveSelectedQueueItem(direction: -1 | 1) {
    if (!selectedFuture || !(direction < 0 ? canMoveQueueUp : canMoveQueueDown)) return;
    const beforeRequestId = future[selectedFutureIndex + (direction < 0 ? -1 : 2)]?.id ?? null;
    void command({ type: 'moveRequest', requestId: selectedFuture.id, beforeRequestId });
  }
  function removeQueuedSong(request?: SongRequest) {
    if (!request || busy || !['accepted', 'staged'].includes(request.status)) return;
    const { title, singer } = describe(request);
    if (!window.confirm('Remove "' + title + '" for ' + singer + ' from the queue?')) return;
    setQueueMenu(null);
    setSelectedRequestId('');
    void command({ type: 'removeRequest', requestId: request.id }, 'Song removed from the queue.');
  }
  function promoteSelectedQueueItem() {
    if (selectedFuture && canPromoteQueue)
      void command({ type: 'promoteRequest', requestId: selectedFuture.id }, 'Request moved to the front of the waiting queue.');
  }
  function setAutomaticQueueOrder(automatic: boolean) {
    if (automatic) { void command({ type: 'resetQueueOrder' }, 'Automatic queue order restored.'); return; }
    const last = future.at(-1);
    if (last) void command({ type: 'moveRequest', requestId: last.id, beforeRequestId: null }, 'Manual queue order enabled.');
  }
  const recordingMap = useMemo(() => new Map(versions.map(v =>
    [v.id, { ...v, persisted:true, resultProvider:sourceForVersion(v) } as SongResult])), [versions]);
  const draggedSongs = useRef(new Map<string, ResultEntry>());
  function dragSongs(event: React.DragEvent, songs: ResultEntry[]) {
    if (songs.some(song => song.readOnlyEntry)) { event.preventDefault(); return; }
    draggedSongs.current = new Map(songs.map(song => [song.id, song]));
    startTrackDrag(event, [...draggedSongs.current.keys()]);
  }
  function moveQueue(id: string, target: string, after: boolean) {
    if (busy || id === target || !future.some(r => r.id === id)) return;
    const rest = future.filter(r => r.id !== id);
    const destination = rest.findIndex(r => r.id === target);
    if (destination < 0) return;
    void command({type:'moveRequest', requestId:id, beforeRequestId: rest[destination + Number(after)]?.id ?? null});
  }
  const renderQueueRow = (request: SongRequest, index: number) => {
    const item = describe(request);
    const version = state?.versions.find(version => version.id === request.versionId);
    const preparation = queuePreparation(version, downloadStatus, providerPreparations);
    const performers = state?.singers.filter(singer => performerIds(request).includes(singer.id)) ?? [];
    const held = performers.some(singer => singer.unavailableUntilMs === SINGER_ON_HOLD);
    const returnAt = Math.max(0, ...performers.map(singer => timedSingerReturnAt(singer.unavailableUntilMs)));
    const unavailable = state && !hostVersionAllowed(request.versionId);
    const wait = queueWaits.get(request.id);
    const status = version?.source?.provider === 'singa' ? 'Singa retired · choose another song' : held ? 'Singer on hold'
      : request.status === 'staged' ? (unavailable ? 'Next · unavailable under current policy' : 'Next in queue')
      : returnAt > clockMs ? `Unavailable · back in ${Math.ceil((returnAt - clockMs) / 60000)} min`
      : unavailable ? 'Unavailable under current policy'
      : request.playbackDeferredAt !== undefined ? 'Playback failed · moved back'
      : state?.promotedRequestId === request.id ? 'Promoted · next'
      : settings.rotationMode === 'singer' ? `Round ${request.round}` : 'In request order';
    return <div className={`queue-row ${request.id === featuredNext?.id ? 'queue-row--featured' : ''} ${preparation?.pending ? 'queue-row--preparing' : ''} ${selectedRequestId === request.id ? 'selected' : ''}`} key={request.id} role="listitem" aria-current={selectedRequestId === request.id || undefined} data-queue-row tabIndex={(selectedFuture?.id ?? future[0]?.id) === request.id ? 0 : -1} onClick={() => setSelectedRequestId(request.id)} onFocus={() => setSelectedRequestId(request.id)}
        draggable={!busy && ['accepted', 'staged'].includes(request.status)}
        onDragStart={event => {
          draggedRequest.current = request.id;
          const song = recordingMap.get(request.versionId);
          if (song) dragSongs(event, [song]);
          event.dataTransfer.setData('application/x-karabooth-request', request.id);
        }} onDragEnd={() => { draggedRequest.current = ''; }}
        onDragOver={event => {
          if (busy || !draggedRequest.current || draggedRequest.current === request.id) return;
          event.preventDefault(); event.dataTransfer.dropEffect = 'move';
          const rect = event.currentTarget.getBoundingClientRect();
          event.currentTarget.dataset.drop = event.clientY > rect.top + rect.height / 2 ? 'after' : 'before';
        }}
        onDragLeave={event => { if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) delete event.currentTarget.dataset.drop; }}
        onDrop={event => {
          event.preventDefault();
          moveQueue(draggedRequest.current, request.id, event.currentTarget.dataset.drop === 'after');
          draggedRequest.current = ''; delete event.currentTarget.dataset.drop;
        }}
        onContextMenu={event => { event.preventDefault(); setSelectedRequestId(request.id); setQueueMenu({ request, x: Math.max(0, Math.min(event.clientX, window.innerWidth - 240)), y: Math.max(0, Math.min(event.clientY, window.innerHeight - 230)) }); }}
        onKeyDown={event => {
          if (event.target !== event.currentTarget || event.defaultPrevented) return;
          if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
            event.preventDefault();
            const rect = event.currentTarget.getBoundingClientRect();
            setQueueMenu({ request, x: Math.max(0, Math.min(rect.left, window.innerWidth - 240)), y: Math.max(0, Math.min(rect.top, window.innerHeight - 230)) });
            return;
          }
          if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
          let destination: number;
          switch (event.key) {
            case 'ArrowUp': destination = Math.max(0, index - 1); break;
            case 'ArrowDown': destination = Math.min(future.length - 1, index + 1); break;
            case 'Home': destination = 0; break;
            case 'End': destination = future.length - 1; break;
            default: return;
          }
          event.preventDefault();
          const row = event.currentTarget.closest('[data-queue-list]')?.querySelectorAll<HTMLElement>('[data-queue-row]').item(destination);
          if (row instanceof HTMLElement) row.focus();
        }}>
      <div className="queue-row__head">
        <span className="queue-row__number">{String(index + 1).padStart(2, '0')}</span>
        <div>
          <strong>{item.singer}</strong>
          <small><HostTrackTitle track={{ ...item, versionId: request.versionId, requestId: request.id }} onOpen={openHostTrack} /></small>
          <small>{status}</small>
          {preparation && <small className={preparation.failed ? 'queue-row__preparation is-failed' : 'queue-row__preparation'}>{preparation.label}</small>}
          {wait != null && <small aria-label={`Approximate wait ${formatQueueWait(wait)}`}>{formatQueueWait(wait)}</small>}
        </div>
      </div>
    </div>;
  };
  const backupShow = async (retry = false) => {
    if (backupBusy) return;
    setBackupBusy(true); setNotice('');
    try {
      const result = await (retry ? window.tpv.retryBackupCleanup() : window.tpv.backupShow());
      setBackupCleanup(result.status === 'cleanup-needed');
      if (result.status === 'saved') setNotice('Show backup saved. Video files and preferences are not included. Protect the backup using your destination folder permissions.', 'success');
      else if (result.status === 'failed') setNotice('Backup could not be completed. Choose a new filename on a supported local drive and try again; existing files are never overwritten.', 'error');
      else if (result.status === 'cleanup-needed') setNotice(`${result.published ? 'The backup was saved' : 'The backup was not saved'}, but temporary backup cleanup needs attention. Retry cleanup before creating another backup.`, 'error');
    } catch { setNotice('Backup could not be completed. Please try again.', 'error'); }
    finally { setBackupBusy(false); }
  };
  const restoreShow = () => run(async () => {
    const result = await window.tpv.restoreShow();
    switch (result.status) {
      case 'cancelled': return { ok: false, cancelled: true };
      case 'busy': return { ok: false, error: 'Stop playback and finish the active import, relink or backup before restoring a show.' };
      case 'invalid-backup': return { ok: false, error: 'Choose a complete, compatible Booth show backup. The selected file could not be verified.' };
      case 'restarting': return { ok: true, notice: 'Restarting Booth to restore the checked backup…' };
      default: return { ok: false, error: 'Show restore could not start. Check app data permissions and available space, then try again.' };
    }
  });
  const refreshLibrary = async () => {
    if (busy || importPickerBusy || importActive) return;
    setImportPickerBusy(true);
    try {
      const result = await window.tpv.refreshLocalLibrary();
      setFilenameRefresh(value => value + 1);
      setNotice((result.folders ? 'Scanning ' + result.folders + (result.folders === 1 ? ' folder. ' : ' folders. ') : 'No saved folders to scan. Add a folder in Sources. ') +
        'Updated metadata for ' + result.updated + (result.updated === 1 ? ' recording.' : ' recordings.'), 'info');
    } catch (error) { setNotice(error instanceof Error ? error.message : 'Library refresh failed.', 'error'); }
    finally { setImportPickerBusy(false); }
  };
  const beginImport = async (kind: ImportSelection | 'choose'): Promise<Result> => {
    if (importPickerBusy || importActive) return { ok: false, error: 'Wait for the current import to finish.' };
    setImportPickerBusy(true); setNotice('');
    try { return { ok: true, cancelled: !await window.tpv.importFiles(kind) }; }
    catch (error) {
      const message = error instanceof Error ? error.message : 'Could not open the import picker.';
      setNotice(message, 'error');
      return { ok: false, error: message };
    } finally { setImportPickerBusy(false); }
  };
  const relinkSong = async (id: string): Promise<Result> => {
    if (relinkBusy) return { ok: false, error: 'Finish the current file operation first.' };
    setRelinkBusy(true); setNotice('Checking the selected file…');
    try {
      const result = await window.tpv.relinkMedia(id);
      if (result.ok && !result.cancelled) {
        setMissingLocalMedia(current => { const next = new Set(current); next.delete(id); return next; });
        setFilenameRefresh(value => value + 1);
      }
      setNotice(result.cancelled ? '' : result.ok ? result.notice || 'Song file relinked.' : result.error || 'The song could not be relinked.', result.ok ? 'success' : 'error');
      return result;
    } catch {
      const error = 'The song could not be relinked. Try choosing its original video again.';
      setNotice(error, 'error');
      return { ok: false, error };
    }
    finally { setRelinkBusy(false); }
  };
  const removeLibraryMedia = async (input: LibraryMediaRemoval): Promise<Result> => {
    if (relinkBusy) return { ok: false, error: 'Finish the current file operation first.' };
    setRelinkBusy(true); setNotice('');
    try {
      const result = await window.tpv.removeLocalMedia(input);
      if (result.ok && !result.cancelled) {
        setSelectedVersionId(''); setFilenameRefresh(value => value + 1);
      }
      setNotice(result.cancelled ? '' : result.ok ? result.notice || 'Library updated.' : result.error || 'Could not remove the selected library entries.', result.ok ? 'success' : 'error');
      return result;
    } catch {
      const error = 'Could not remove the selected library entries. Try again.';
      setNotice(error, 'error');
      return { ok: false, error };
    } finally { setRelinkBusy(false); }
  };
  const playPause = async () => {
    if (activeSinga) {
      setNotice('Control this performance in Singa, then use the browser-managed turn controls.', 'info');
      return;
    }
    if (transportBusyRef.current || busy) return;
    if (!active && stagedBlocked) {
      setNotice('The next song is unavailable under the current policy. Change the queue or policy before starting.', 'error');
      return;
    }
    transportBusyRef.current = true; setTransportBusy(true);
    try {
      const result: Result = await window.tpv.playPause();
      if (!result.ok && !result.noticeReported) setNotice(result.error || 'The action could not be completed.', result.preparing ? 'info' : 'error', result.mediaRecovery);
      else if (noticeRecovery) dismissNotice();
    }
    catch (error) { setNotice(error instanceof Error ? error.message : String(error), 'error'); }
    finally { transportBusyRef.current = false; setTransportBusy(false); }
  };
  const mutateCollections = async (action: CollectionsAction): Promise<boolean> => {
    try { setCollections(await window.tpv.mutateCollections(action)); setNotice(''); return true; }
    catch (error) { setNotice(error instanceof Error ? error.message : String(error), 'error'); return false; }
  };
  const discoverySelection = (row: SongResult): KjDiscoverySelection | undefined =>
    row.karaFunReceipt ? { kind: 'karafun', ...row.karaFunReceipt } :
      row.partyTymeReceipt ? { kind: 'partytyme', ...row.partyTymeReceipt } :
      row.youtubeSearchReceipt ? { kind: 'youtube', ...row.youtubeSearchReceipt } :
      row.catalogTrack ? { kind: 'karaokenerds', track: row.catalogTrack } : undefined;
  const closeHostTrack = () => {
    const trigger = hostTrack?.trigger;
    setHostTrack(null);
    if (trigger) requestAnimationFrame(() => {
      if (trigger.isConnected && document.activeElement === document.body) trigger.focus();
    });
  };
  const closeTrackWorkspace = () => {
    setMediaManagerOpen(false);
    setMediaReviewOpen(false);
    setSupport(undefined);
  };
  const playlistSong = (song: SongResult): PlaylistSong => ({ ...song, discovery: song.persisted ? undefined : discoverySelection(song) });
  const recordingActions = (song: ResultEntry, browse: LibraryBrowse | null, leavingDetails?: () => void): HostTrackAction[] => {
    const { id, persisted, source } = song;
    const playable = persisted ? id : discoverySelection(song);
    const selection = contextMenu?.version === song ? contextMenu.selection ?? [song] : [song];
    if (song.readOnlyEntry) return [{label:'Find in Library',run: () => {
      clearLibraryBrowse(); setSearch(song.title); setRevealedLibraryId(''); navigateWorkspace('library');
    }}];
    const invalid = !!state && invalidRecording(state, song);
    const blocked = missingLocalMedia.has(id) || invalid || supersededVersions.has(id) || source?.provider === 'singa' || persisted && !hostVersionAllowed(id);
    return [
      { label: 'Add to Queue', disabled: busy || blocked || !playable, run: () => setQueueVersion(song) },
      ...(state?.versions.some(item => item.id === id) ? [{
        label: 'Mark Invalid…', disabled: busy || invalid, run: () => { setSelectedVersionId(id); setSupport('invalid'); },
      }] : []),
      { label: 'Play Song Now', disabled: busy || transportBusy || activeSinga || blocked || !playable, run: () => {
        if (!playable) return;
        void run(async () => {
          const result = await window.tpv.playSongNow(playable);
          if (result.versionId) setSelectedVersionId(result.versionId);
          return result;
        });
      } },
      { label: 'Add to Playlist', disabled: busy || selection.some(item => item.readOnlyEntry || (!item.persisted && !discoverySelection(item))),
        run: () => setPlaylistVersion(selection.map(playlistSong)) },
      { label: 'From the Same Artist', disabled: !song.artist.trim(), run: () => {
        leavingDetails?.();
        browseLibrary({ kind: 'artist', label: song.artist });
      } },
      { label: 'From the Same Brand', disabled: !browse && song.resultProvider !== 'local', run: () => {
        if (browse) { leavingDetails?.(); browseLibrary(browse); return; }
        const intent = ++browseIntent.current;
        void window.tpv.getLibraryMetadata([id]).then(values => {
          if (intent !== browseIntent.current) return;
          const match = brandBrowse(song, values?.[id]);
          if (match) { leavingDetails?.(); browseLibrary(match); }
          else setNotice('No karaoke brand is known for this recording.');
        }).catch(() => { if (intent === browseIntent.current) setNotice('Could not read the recording’s brand.', 'error'); });
      } },
      { label: 'Edit Metadata', disabled: busy || !persisted, run: () => setEditingVersion(song) },
      ...(source?.provider === 'karafun' || source?.provider === 'partytyme' ? [{
        label: 'Prepare Song / Retry', disabled: busy || !persisted, run: () => void run(async () => {
          await (source.provider === 'karafun' ? window.tpv.karaFun : window.tpv.partyTyme).retry(id);
          return { ok: true };
        }),
      }] : []),
      ...(source?.provider === 'youtube' ? [{
        label: 'Download Video / Retry', disabled: busy || !!song.youtubeSearchReceipt, run: () => void run(async () => {
          const result = await downloadLibrarySong(song, window.tpv);
          if (result.ok && result.versionId) setSelectedVersionId(result.versionId);
          return result;
        }),
      }] : []),
      { label: 'Relink File…', disabled: relinkBusy || !persisted || !!source, run: () => { void relinkSong(id); } },
      ...(persisted && !source ? [{
        label: 'Remove Containing Folder…', disabled: busy || relinkBusy || importActive, run: () => { void removeLibraryMedia({ kind: 'parent', id }); },
      }, {
        label: 'Remove from Library…', disabled: busy || relinkBusy || importActive, run: () => { void removeLibraryMedia({ kind: 'file', id }); },
      }] : []),
      { label: 'Show in Files…', disabled: !persisted || !!source && !cachedVideoIds.includes(id), run: () => { void run(() => window.tpv.revealMedia(id)); } },
    ];
  };
  const savedTrack = hostTrack?.track.versionId ? state?.versions.find(version => version.id === hostTrack.track.versionId) : undefined;
  const recording: SongResult | undefined = savedTrack
    ? { ...hostTrack?.track.result, ...savedTrack, persisted: true, resultProvider: sourceForVersion(savedTrack) }
    : hostTrack?.track.versionId || hostTrack?.track.result?.persisted ? undefined : hostTrack?.track.result;
  const detailActions: HostTrackAction[] = recording && !recording.removedFromLibrary
    ? recordingActions(recording, brandBrowse(recording), closeTrackWorkspace) : [];
  if (state && recording?.persisted && !recording.removedFromLibrary && hostVersionAllowed(recording.id) &&
    settings.sourceVisibility[recording.resultProvider] && !invalidRecording(state, recording) && recording.source?.provider !== 'singa' &&
    (recording.source?.provider !== 'karafun' || karaFunPlayable) && (recording.source?.provider !== 'partytyme' || partyTymePlayable)) {
    detailActions.push({ label: 'Find in Song Library', run: () => {
      closeTrackWorkspace();
      focusRevealedTrack.current = true;
      selectLibraryVersion(recording.id);
    } });
  }
  if (recording?.catalogTrack && !recording.persisted) {
    const track = recording.catalogTrack;
    detailActions.push({ label: 'Find in Song Library', disabled: busy || !discoverAllowed(track), run: () => {
      closeTrackWorkspace();
      focusRevealedTrack.current = true;
      findDiscoverTrack(track);
    } });
  }
  const titleOnly = hostTrack && !hostTrack.track.versionId && !hostTrack.track.result;
  if (titleOnly) {
    detailActions.push({ label: 'Search Song Library', disabled: busy, run: () => {
      closeTrackWorkspace();
      findTrackByTitle(hostTrack.track.title);
    } });
  }
  const owningRequest = hostTrack?.track.requestId && state?.requests.find(item => item.id === hostTrack.track.requestId);
  if (owningRequest && ['accepted', 'pending', 'staged'].includes(owningRequest.status)) {
    detailActions.push({ label: 'Edit track or singer…', disabled: busy, run: () => setEditingRequest(owningRequest) });
  }
  const starButton = (row: SongResult) => {
    const selection = discoverySelection(row);
    if (!row.persisted && !selection) return null;
    const starred = kjPicks.has(row.id);
    const label = starred ? `Remove ${row.title} from KJ Picks` : `Star ${row.title} in KJ Picks`;
    return <Tooltip text={starred ? 'Remove from KJ Picks' : 'Star in KJ Picks'}>
      <button type="button" className="song-star" aria-pressed={starred} aria-label={label} disabled={busy || starSaving}
        onDoubleClick={event => event.stopPropagation()} onClick={async event => {
          event.stopPropagation();
          if (starWritePending.current) return;
          starWritePending.current = true;
          setStarSaving(true);
          try {
            if (row.persisted) await mutateCollections({ type: starred ? 'remove' : 'add', playlistId: KJ_PICKS_ID, versionId: row.id });
            else if (selection) { setCollections(await window.tpv.saveDiscoveredKjPick(selection)); setNotice(''); }
          } catch (error) { setNotice(error instanceof Error ? error.message : 'Could not update KJ Picks.', 'error'); }
          finally { setStarSaving(false); starWritePending.current = false; }
        }}><span aria-hidden="true">{starred ? '★' : '☆'}</span></button>
    </Tooltip>;
  };
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (event.defaultPrevented || event.repeat || event.isComposing || target?.closest('[data-shortcut-capture]')) return;
      const direction = navigationKey(event);
      if (direction) {
        if (navigator.platform.startsWith('Mac') && target?.closest('input, textarea, [contenteditable="true"]')) return;
        event.preventDefault();
        actionHandler.current(direction === -1 ? 'navigateBack' : 'navigateForward');
        return;
      }
      const input = { code: event.code, control: event.ctrlKey, alt: event.altKey, shift: event.shiftKey, meta: event.metaKey };
      const textEntry = target?.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"])');
      if (textEntry && isTextEditingShortcut(input)) return;
      const inQueue = !!target?.closest('[data-queue-list]');
      const action = SHORTCUT_ACTIONS.find(action => (action.scope === 'application' || action.scope === 'host' || action.scope === 'queue' && inQueue) && matchesShortcut(shortcuts, action.id, input))?.id;
      if (!action) return;
      if (seekShortcutOffset(action) !== undefined) {
        if (!canSeek || modalOpen || busy) return;
        if (event.code === 'ArrowLeft' || event.code === 'ArrowRight') {
          if (playbackArrowIsReserved(target) || playbackOverlayIsOpen(document)) return;
          event.preventDefault();
          actionHandler.current(action);
          return;
        }
      }
      const interactive = target?.closest('input, textarea, select, button, summary, [contenteditable]:not([contenteditable="false"])');
      if (interactive && !event.ctrlKey && !event.metaKey && !event.altKey && !/^F\d+$/.test(event.code)) return;
      const navigation = ['search', 'preferences', 'keybindings', 'appearance', 'accentColor', 'toggleHostFullscreen'].includes(action);
      if (!navigation && (settingsOpen || editingRequest || editingVersion || queueVersion || playlistVersion || target?.closest('input, textarea, select, button, [contenteditable]:not([contenteditable="false"])') || busy && action !== 'stop')) return;
      event.preventDefault();
      actionHandler.current(action);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [busy, canSeek, modalOpen, shortcuts, settingsOpen, editingVersion, queueVersion, playlistVersion, editingRequest]);
  const addSinger = (event: React.FormEvent) => {
    event.preventDefault();
    const name = singerName.trim();
    if (!name) return;
    const id = crypto.randomUUID();
    void run(async () => {
      const result = await window.tpv.command({ type: 'addSinger', singer: { id, name } });
      if (result.ok) { setSingerName(''); }
      return result;
    }, `${name} added.`);
  };
  const requestMissingSong = (event: React.FormEvent) => {
    event.preventDefault();
    void run(async () => {
      const result = await window.tpv.addMissingSongRequest({ singer: missingSinger, title: missingTitle, artist: missingArtist });
      if (result.ok) {
        setMissingSinger(''); setMissingTitle(''); setMissingArtist('');
      }
      return result;
    }, 'Missing-song request saved.');
  };
  const setAvailability = (singerId: string, minutes: number) => {
    void command({ type: 'setSingerAvailability', singerId, minutes }, minutes ? `Singer unavailable for ${minutes} minutes. Existing requests stay saved.` : 'Singer returned to the rotation.');
  };
  const holdSinger = (singerId: string) => {
    void command({ type: 'holdSinger', singerId }, 'Singer on hold. Choose Return now to make their requests eligible.');
  };
  const skip = () => {
    if (activeSinga) {
      setNotice('Stop playback in Singa before using Skip Turn.', 'info');
      return;
    }
    if (state?.playback && window.confirm('Skip this performance? This consumes the singer’s turn.'))
      void command({ type: 'skip', generationId: state.playback.generationId, confirmed: true });
  };
  const shortcutHint = (label: string, action: ShortcutAction) => `${label}${shortcuts[action].length ? ` (${shortcuts[action].map(formatShortcut).join(', ')}${SHORTCUT_ACTIONS.find(item => item.id === action)?.scope === 'player' ? '; player window' : ''})` : ''}`;
  const savePreferencePatch = (patch: Partial<Settings>) => run(async () => {

    try { setSettings(await window.tpv.saveSettings(patch)); }
    catch (error) { void window.tpv.refreshMenu().catch(() => {}); throw error; }
  });
  const chooseBuiltInLayout = (layout: Layout) => savePreferencePatch(builtInHostView(layout, panelSizesRef.current, viewport.width));
  const seekOffset = (seconds: PlaybackSeekOffset) => run(async () => {
    if (activeSinga) return { ok: false, error: 'Resolve the interrupted Singa turn first.' };
    const generation = state?.playback?.generationId;
    if (!generation) return { ok: false, error: 'The current song is not ready to seek.' };
    return window.tpv.seekRelative(generation, seconds);
  });
  const toggleRemoteRoom = async () => {
    const remote = window.tpv.internetSessions;
    try {
      const status = await remote.status();
      if (status.state === 'stopped' && !status.suggestedSlug) {
        navigateWorkspace('remote');
        setNotice('Choose a room code, then select Start Session.');
        return;
      }
      await remote.toggle?.();
    } catch (error) {
      navigateWorkspace('remote');
      setNotice(error instanceof Error ? error.message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '') : 'Could not change the remote room.', 'error');
    }
  };
  actionHandler.current = action => {
    if (action === 'navigateBack' || action === 'navigateForward') {
      workspaceHistory.go(action === 'navigateBack' ? -1 : 1);
      return;
    }
    if (action === 'showInvalidTracks') { setSupport('invalid'); return; }
    if (action === 'toggleIncidentLogs') { setSupport(current => current === 'incidents' ? undefined : 'incidents'); return; }
    if (action === 'showTrackAdjustments') {
      const control = document.querySelector<HTMLButtonElement>('.track-adjust-trigger');
      if (control?.getAttribute('aria-expanded') !== 'true') control?.click();
      return;
    }
    if (action === 'toggleHostFullscreen') { void window.tpv.toggleHostFullscreen().catch(() => {}); return; }
    if (mediaReviewOpen && action !== 'stop' || mediaManagerOpen && action !== 'stop' && action !== 'search') return;
    if (action === 'search') { focusSearch(); return; }
    if (action === 'checkDesktopUpdate') {
      openPreferences('updates');
      void window.tpv.checkDesktopUpdate().catch(() => setNotice('Could not start the update check. Try Check Now in Preferences.', 'error'));
      return;
    }
    if (action.startsWith('settings:')) { openPreferences(action.slice(9) as SettingsSection); return; }
    if (action === 'preferences' || action === 'keybindings' || action === 'appearance' || action === 'accentColor') {
      openPreferences(action === 'keybindings' ? 'keyboard-shortcuts' : action === 'appearance' || action === 'accentColor' ? 'appearance' : 'general'); return;
    }
    if (action.startsWith('appearance:') || action.startsWith('accent:') || action.startsWith('font:') || ['layoutStandard', 'layoutRotation', 'layoutLibrary'].includes(action)) {
      if (busy) { void window.tpv.refreshMenu(); return; }
      if (action.startsWith('appearance:')) void savePreferencePatch({ appearance: action.slice(11) as Settings['appearance'] });
      else if (action.startsWith('accent:')) void savePreferencePatch({ accentColor: action.slice(7) as Settings['accentColor'] });
      else if (action.startsWith('font:')) void savePreferencePatch({ fontFamily: action.slice(5) as Settings['fontFamily'] });
      else void chooseBuiltInLayout(action === 'layoutStandard' ? 'standard' : action === 'layoutRotation' ? 'rotation' : 'library');
      return;
    }
    if (action === 'stop') {
      if (activeSinga) setNotice('Stop playback in Singa, then use Return to Queue or Complete Turn.', 'info');
      else void command({ type: 'stop' });
      return;
    }
    if (busy || settingsOpen || workspaceViewOpen || hostPanelsOpen || editingVersion || editingRequest || queueVersion || playlistVersion || hostTrack) return;
    switch (action) {
      case 'showDiscover': {
        setCollectionView('discover');
        navigateWorkspace('playlists', true);
        break;
      }
      case 'manageFiles': setMediaManagerOpen(true); break;
      case 'refreshLocalLibrary': void refreshLibrary(); break;
      case 'removeFolder': void removeLibraryMedia({ kind: 'folder' }); break;
      case 'showSources': navigateWorkspace('sources', true); break;
      case 'showAccountSongbook': navigateWorkspace('playlists', true); setCollectionView('account-songbook'); break;
      case 'toggleAutoApprove': void savePreferencePatch({ autoApprove: !settings.autoApprove }); break;
      case 'queueMoveUp': moveSelectedQueueItem(-1); break;
      case 'queueMoveDown': moveSelectedQueueItem(1); break;
      case 'queueRemove': removeQueuedSong(selectedFuture); break;
      case 'queuePromote': promoteSelectedQueueItem(); break;
      case 'saveWorkspaceView': setWorkspaceViewOpen(true); break;
      case 'chooseVisiblePanels': setHostPanelsOpen(true); break;
      case 'playPause': void playPause(); break;
      case 'toggleRemoteRoom': void toggleRemoteRoom(); break;
      case 'previous':
        if (activeSinga) setNotice('Resolve the interrupted Singa turn first.', 'info');
        else void run(() => window.tpv.restartTrack());
        break;
      case 'skip': skip(); break;
      case 'seekBackward': case 'seekForward': case 'seekBackwardMinute': case 'seekForwardMinute': {
        const offset = seekShortcutOffset(action);
        if (offset !== undefined) void seekOffset(offset);
        break;
      }
      case 'mute': case 'volumeDown': case 'volumeUp': void run(() => window.tpv.changePlaybackVolume(action)); break;
      case 'singerDisplay': void run(() => window.tpv.openDisplay()); break;
      case 'toggleFullscreen': void run(() => window.tpv.toggleDisplayFullscreen()); break;
      case 'importVideo': navigateWorkspace('library'); void beginImport('files'); break;
      case 'importDirectory': navigateWorkspace('library'); void beginImport('folder'); break;
      case 'importCdg': navigateWorkspace('library'); void run(async () => { await window.tpv.cdg.start(); }); break;
      case 'backupShow': void backupShow(backupCleanup); break;
      case 'restoreShow': void restoreShow(); break;
      case 'removeRequest': if (selectedRequestId) { void command({ type: 'removeRequest', requestId: selectedRequestId }); setSelectedRequestId(''); setQueueMenu(null); } break;
      case 'cycleAccent': void cycleAccent(); break;
      case 'cycleAppearance': void savePreferencePatch({ appearance: settings.appearance === 'system' ? 'night' : settings.appearance === 'night' ? 'day' : 'system' }); break;
    }
  };
  const current = describe(active);
  const stage = describe(staged);
  const sidebarMaximum = Math.max(140, Math.min(HOST_PANEL_LIMITS.sidebar[1], viewport.width * .24));
  const queueMaximum = Math.max(260, Math.min(HOST_PANEL_LIMITS.queue[1], viewport.width - (hostVisiblePanels.navigation ? fittedPanels.sidebar : 0) - 324));
  const libraryQueueMaximum = Math.max(100, Math.min(HOST_PANEL_LIMITS.libraryQueue[1], viewport.height * .45));
  const previewMaximum = Math.max(90, Math.min(HOST_PANEL_LIMITS.preview[1], libraryLayout ? fittedPanels.libraryQueue - 100 : viewport.height * .4));
  const previewSize = Math.min(fittedPanels.preview, previewMaximum);
  const panelStyle = { '--sidebar-width': `${fittedPanels.sidebar}px`, '--queue-width': `${Math.min(fittedPanels.queue, queueMaximum)}px`, '--preview-height': `${previewSize}px`, '--library-queue-height': `${fittedPanels.libraryQueue}px` } as React.CSSProperties;
  const recoveryTrack = versions.find(version => version.id === noticeRecovery?.versionId);
  const recoveryFilename = noticeRecovery?.filename;
  const recoveryBlocked = !!noticeRecovery && noticeRecovery.kind !== 'sources' && active?.versionId === noticeRecovery.versionId;
  const mediaNoticeAction = noticeRecovery && recoveryTrack ? {
    label: { relink: 'Relink File…', 'retry-download': 'Retry Download', sources: 'Open Sources' }[noticeRecovery.kind],
    disabled: recoveryBlocked || busy || relinkBusy || transportBusy,
    run: () => {
      const { kind, versionId } = noticeRecovery;
      if (kind === 'sources') { setScreen('sources'); dismissNotice(); return; }
      if (kind === 'relink') {
        void relinkSong(versionId).then(result => {
          if (result.cancelled || !result.ok) setNotice(result.error || notice, 'error', noticeRecovery);
        });
        return;
      }
      void window.tpv.youtubeDownloads.start(versionId).then(dismissNotice).catch(() =>
        setNotice('Could not retry the download. Check the video cache folder and try again.', 'error', noticeRecovery));
    },
  } : undefined;
  const preview = hostVisiblePanels.preview ? <SingerPreview bridge={window.tpv.singerScreens} onOpen={() => void run(() => window.tpv.openDisplay())} /> : null;
  const previewSeparator = preview && hostVisiblePanels.queue ? <PanelSeparator className="preview-separator" label="Resize Singer Preview" orientation="horizontal" value={previewSize} minimum={90} maximum={previewMaximum} defaultValue={DEFAULT_HOST_PANEL_SIZES.preview} reverse={settings.hostPreviewPosition === 'below'} onChange={value => changePanelSize('preview', value)} onCommit={value => commitPanelSize('preview', value)} /> : null;

  const compactSources = viewport.width <= 850;
  const sourceAccountNotices = settingsPath && <div className="source-account-notices">
    {incidentNotice && <HostNotice title="Recording skipped" tone="error" message={incidentNotice}
      action={{label:'View Incident Logs',run:() => { setSupport('incidents'); setIncidentNotice(''); }}}
      onDismiss={() => setIncidentNotice('')} />}
    <ProviderReauthenticationNotice karaFun={window.tpv.karaFun} partyTyme={window.tpv.partyTyme}
      karaFunStatus={karaFunAccount} partyTymeStatus={partyTymeAccount} enabled={settings.sourceVisibility} />
    <ProviderSubscriptionNotice openPlans={window.tpv.openProviderPlans}
      restoreFocus={() => (sourcesNavigation.current ?? mainWorkspace.current)?.focus({ preventScroll: true })}
      providers={{
        karafun: settings.sourceVisibility.karafun
          ? { name: 'KaraFun', status: karaFunAccount, disconnect: window.tpv.karaFun.signOut } : undefined,
        partytyme: settings.sourceVisibility.partytyme && window.tpv.partyTyme
          ? { name: 'Party Tyme', status: partyTymeAccount, disconnect: window.tpv.partyTyme.signOut } : undefined,
      }} />
  </div>;

  const openLink = (link: LibraryLink) => {
    const {kind, id} = link;
    if (kind === 'folder' || kind === 'source') {
      if (kind === 'source' && !sourceChoices.includes(id as SongResultProvider)) {
        setNotice('This source is unavailable. Check Sources and try again.', 'error'); return;
      }
      clearLibraryBrowse();
      setLibraryFolder(kind === 'folder' ? id : null);
      setBrowseSession({facet:null, sources:[kind === 'folder' ? 'local' : id as SongResultProvider], brandResults:null});
      setLibrarySort('date-desc'); setSearch(''); setLibraryTagFilter(''); setLibraryFilter('all'); setRevealedLibraryId('');
      navigateWorkspace('library');
    } else if (kind === 'screen') {
      navigateWorkspace(id as Screen);
    } else {
      navigateWorkspace('playlists');
      if (kind === 'artist') {
        workspaceHistory.setFields({ artist:id, artistSearch:'' }); setCollectionView('artists');
      } else if (kind === 'genre') {
        setDiscoverView({...initialDiscoverView,filters:{...initialDiscoverView.filters,genres:[id]}}); setCollectionView('discover');
      } else if (kind === 'playlist' || kind === 'favorites') {
        workspaceHistory.setFields({ playlistId:id, playlistSearch:'', playlistSinger:'' });
        setCollectionView(id === 'kj-picks' ? 'kj' : 'playlists');
      } else if (kind === 'imported') {
        workspaceHistory.setFields({importedPlaylist:id, importedSearch:''}); setCollectionView('imported');
      } else if (kind === 'account') {
        workspaceHistory.setFields({accountPlaylist:id}); setCollectionView('account-songbook');
      } else {
        if (id === 'artists') workspaceHistory.setFields({artist:'',artistSearch:''});
        if (id === 'history') workspaceHistory.setFields({historySinger:'',historySearch:''});
        setCollectionView(id as CollectionView);
      }
    }
    setCollectionLink(link);
  };
  const navigation = useLibraryPins(showId ?? '', openLink, accountKey);
  const dropTracks = async (link: LibraryLink, ids: string[]) => {
    if (busy || !ids.length) return;
    const target = link.kind === 'playlist' || link.kind === 'imported' ? {kind:link.kind,id:link.id} :
      link.kind === 'favorites' ? {kind:'favorites' as const,singerId:link.id} :
      link.kind === 'account' && link.accountKey && link.accountKey === accountKey ? {kind:'account' as const,id:link.id,accountKey} : null;
    if (!target) return;
    setBusy(true);
    try {
      const songs = ids.map(id => {
        const song = draggedSongs.current.get(id);
        if (!song || (!song.persisted && !discoverySelection(song))) throw new Error('Refresh these tracks and try again.');
        return playlistSong(song);
      });
      setCollections(await savePlaylistSongs(target, songs));
      setNotice((target.kind === 'imported' ? 'Moved to ' : 'Added to ') + link.label, 'success');
    } catch (error) { setNotice(String(error), 'error'); }
    finally { setBusy(false); }
  };
  const gridProps: NonNullable<React.ContextType<typeof CollectionGrid>>['props'] = {
    onOpenTrack:openHostTrack, selected:selectedVersionId, onSelect:setSelectedVersionId, missingMedia:missingLocalMedia,
    columns:settings.libraryResultFields, columnChoices, filenames:libraryFilenames, cachedVideoIds,
    readMetadata:window.tpv.getLibraryMetadata, readDates:window.tpv.getLibraryDates, metadataRevision,
    savingColumns:savingLibraryFields, onColumnsChange:fields => void saveLibraryFields(fields),
    onQueue:row => { if (!busy && !missingLocalMedia.has(row.id) && (!row.persisted || hostVersionAllowed(row.id))) setQueueVersion(row); },
    onBrowseArtist:label => browseLibrary({kind:'artist',label}), onBrowseBrand:browseLibrary,
    onContext:(version,x,y,metadata,selection) => setContextMenu({version,selection,browse:brandBrowse(version,metadata),
      x: Math.max(0, Math.min(x, window.innerWidth - 240)), y: Math.max(0, Math.min(y, window.innerHeight - 410))}),
    star:starButton, onDragTracks:dragSongs, searching:false, emptyMessage:'No matching songs.',
  };
  const homeFolders = folderGroups.map(({id,label,ids}) => ({kind:'folder' as const,id,label,count:ids.length}));
  const homePlaylists: LibraryLink[] = atHome ? [
    ...collections.playlists.map(p => ({kind:'playlist' as const,id:p.id,label:p.name,detail:state?.singers.find(s => s.id === p.singerId)?.name})),
    ...collections.imported.playlists.filter(p=>p.id !== 'imported-other').map(p => ({kind:'imported' as const,id:p.id,label:p.name,detail:'Imported'})),
    ...(accountBook && accountBook.state !== 'signed-out' ? accountBook.playlists.map(p => ({kind:'account' as const,
      id:p.id,label:p.name,detail:'Account Songbook',accountKey,count:p.tracks.length})) : []),
  ] : [];
  const compactSong = (track: HostTrackReference) => track.versionId ? recordingMap.get(track.versionId) : track.result;
  return <WorkspaceNavigation.Provider value={workspaceHistory.context}><HostTrackActions.Provider value={{
    menu:(track,event) => {
      const song = compactSong(track);
      if (song) gridProps.onContext(song,event.clientX,event.clientY);
      else openHostTrack(track,event.currentTarget as HTMLButtonElement);
    },
    drag:(track,event) => {
      const song = compactSong(track);
      if (song) dragSongs(event,[song]); else event.preventDefault();
    },
  }}><div className="app" data-layout={settings.layout} style={panelStyle}
    data-collections={screen === 'playlists' || undefined}
    data-discover={screen === 'playlists' && collectionView === 'discover' || undefined}
    data-sidebar-hidden={!hostVisiblePanels.navigation || undefined} data-library-hidden={!hostVisiblePanels.library || undefined}
    data-singer-playlists={screen === 'playlists' && collectionView === 'playlists' || undefined}
    data-right-hidden={!hasRightPanels || undefined} data-queue-hidden={!hostVisiblePanels.queue || undefined}>
    <header className="topbar">
      <div className="brand">
        <img className="brand__logo brand__logo--dark" src={brandLogoDark} alt="KaraBooth" width="220" height="52" />
        <img className="brand__logo brand__logo--light" src={brandLogoLight} alt="KaraBooth" width="220" height="52" />
      </div>
      <div className="topbar__identity">
        <h1>{settings.boothName}</h1>
        {appVersion && <span className="topbar__version" aria-label="Application version"
          title={releaseBeta?.version === appVersion ? `Build v${appVersion}` : undefined}>
          {releaseBeta?.version === appVersion ? releaseBeta.tag : `v${appVersion}`}
        </span>}
      </div>
      <div className="topbar__status" role="status" aria-live="polite">
        <span className={`status-dot ${activeSinga ? '' : state?.playback?.status === 'playing' ? 'is-live' : state?.playback?.status === 'paused' ? 'is-paused' : ''}`} aria-hidden="true" />
        <span>{activeSinga ? `Interrupted Singa turn · ${current.singer}` : state?.playback?.status === 'playing' ? `On stage · ${current.singer}` : state?.playback?.status === 'paused' ? `Paused · ${current.singer}` : staged ? `Next · ${stage.singer}` : 'Player ready'}</span>
      </div>
      {busy && <span className="topbar__busy" role="status"><span className="spinner" aria-hidden="true" />Working…</span>}
      <div className="topbar__actions">
        <Tooltip text={shortcutHint('Appearance', 'appearance')}><button className="icon-button accent-button" aria-label="Appearance" onClick={() => openPreferences('appearance')} disabled={!settingsPath || accentSaving}><Icon name="palette" /></button></Tooltip>
        <Tooltip text={`Search (${shortcuts.search.map(formatShortcut).join(', ')})`}><button className="icon-button" aria-label="Open library search" onClick={focusSearch}><Icon name="search" /></button></Tooltip>
        <DisplayToolbar bridge={window.tpv.queueDisplay} singerHint={shortcutHint('Singer Display', 'singerDisplay')}
          toggleSinger={() => run(() => window.tpv.toggleDisplay())} toggleQueue={() => run(() => window.tpv.queueDisplay.command('toggle'))} />
        <RoomToggleButton bridge={window.tpv.internetSessions} hint={shortcutHint('Toggle Live Queue', 'toggleRemoteRoom')} onToggle={() => void toggleRemoteRoom()} />
        <Tooltip text="Let Guests Manage Queue"><button type="button" className={settings.allowEveryoneQueueManagement ? 'icon-button primary' : 'icon-button'}
          aria-label="Let Guests Manage Queue" aria-pressed={settings.allowEveryoneQueueManagement}
          disabled={!settingsPath || busy}
          onClick={() => void savePreferencePatch({ allowEveryoneQueueManagement: !settings.allowEveryoneQueueManagement })}><Icon name="singers" /></button></Tooltip>
        {window.tpv.djDirectAlerts && <DjDirectAlertButton bridge={window.tpv.djDirectAlerts} />}
        <BumperToolbar volume={settings.bumperVolume} muted={settings.bumperMuted} trackId={settings.autoBumperTrackId} includeBuiltIn={settings.includeBuiltInBumpers}
          onError={message => setNotice(message, 'error')} />
        <Tooltip text={shortcutHint('Preferences', 'preferences')}><button className="icon-button" aria-label="Preferences" onClick={() => openPreferences()} disabled={!settingsPath || accentSaving}><Icon name="settings" /></button></Tooltip>
      </div>
    </header>
    {hostVisiblePanels.navigation && <nav className="sidebar" aria-label="Workspace">
      <div className="global-search"><div className="search-field"><Icon name="search" /><input ref={searchInput} type="search" aria-label="Search library" placeholder="Search" value={search} onChange={event => { setSearch(event.target.value); clearLibraryBrowse(); setRevealedLibraryId(''); navigateWorkspace('library'); }} /></div></div>
      <div className="sidebar__workspace">
        <div className="eyebrow">Workspace</div>
        {([['library', 'Library', 'library'], ['playlists', 'Collections', 'playlist'], ['sources', 'Sources', 'globe']] as const).map(([id, label, icon]) =>
          <button key={id} ref={id === 'sources' ? sourcesNavigation : undefined} className={`nav-item ${screen === id ? 'active' : ''}`} aria-label={label} aria-current={screen === id ? 'page' : undefined} onClick={() => {
            setCollectionLink(null);
            if (id === 'library') {
              clearLibraryBrowse(); setSearch(''); setLibraryTagFilter(''); setLibraryFilter('all'); setRevealedLibraryId('');
            }
            navigateWorkspace(id);
          }}><Icon name={icon} /><span>{label}</span></button>)}
      </div>
      <PinnedLibrary navigation={navigation} active={collectionLink ?? undefined} onDropTracks={dropTracks} />
      <RoomShareCard bridge={window.tpv.internetSessions} override={settings.roomQrUrl} enabled={settings.showRoomQr} theme={theme} onError={setNotice} />
      <div className="sidebar__host">
        <div className="eyebrow">Host Workspace</div>
        {([['requests', 'Requests', 'inbox'], ['singers', 'Singers', 'singers'], ['remote', 'Live Queue', 'remote']] as const).map(([id, label, icon]) =>
          <button key={id} className={`nav-item ${screen === id ? 'active' : ''}${id === 'remote' && waitingPhotos ? ' nav-item--photo-review' : ''}`} aria-label={label}
            aria-current={screen === id ? 'page' : undefined} aria-describedby={id === 'remote' && waitingPhotos ? 'photo-review-announcement' : undefined}
            onClick={() => navigateWorkspace(id)}>
            <Icon name={icon} /><span>{label}</span>
            {id === 'requests' && pending.length > 0 && <span className="nav-item__count" aria-hidden="true">{pending.length}</span>}
            {id === 'remote' && waitingPhotos > 0 && <span className="nav-item__count" aria-hidden="true" title={photoReviewMessage}>{waitingPhotos}</span>}
          </button>)}
      </div>
    </nav>}
    <span id="photo-review-announcement" className="room-photo-review__announcement">{photoReviewMessage}</span>
    {hostVisiblePanels.navigation && (hostVisiblePanels.library || hasRightPanels) && <PanelSeparator className="sidebar-separator" label="Resize Workspace Sidebar" orientation="vertical" value={fittedPanels.sidebar} minimum={140} maximum={sidebarMaximum} defaultValue={DEFAULT_HOST_PANEL_SIZES.sidebar} onChange={value => changePanelSize('sidebar', value)} onCommit={value => commitPanelSize('sidebar', value)} />}
    <main ref={mainWorkspace} tabIndex={-1} hidden={!hostVisiblePanels.library} className={`main-panel ${screen === 'library' ? 'search-workspace' : ''}`}
      onScroll={event => {
        if (screen === 'playlists' && collectionView === 'discover' && event.currentTarget.querySelector('.discover-panel'))
          discoverScrollTop.current = event.currentTarget.scrollTop;
      }}>
      {screen === 'remote' && <>
        <div className="live-queue-views" role="group" aria-label="Live Queue views">
          <button type="button" aria-pressed={actualLiveQueueView === 'room'} onClick={() => setLiveQueueView('room')}>Room</button>
          {hasRoomReports && <button type="button" aria-pressed={actualLiveQueueView === 'reports'} onClick={() => setLiveQueueView('reports')}>Reports</button>}
          {window.tpv.photoReview && <button type="button" aria-pressed={actualLiveQueueView === 'photos'}
            aria-describedby={waitingPhotos ? 'photo-review-announcement' : undefined} onClick={() => setLiveQueueView('photos')}>
            Photos{waitingPhotos > 0 && <span className="room-photo-review__count" aria-hidden="true">{waitingPhotos}</span>}
          </button>}
        </div>
        <div hidden={actualLiveQueueView !== 'room'}>
          <InternetSessionPanel bridge={window.tpv.internetSessions} preferences={settings}
            onSavePreferences={async patch => setSettings(await window.tpv.saveSettings(patch))} />
          <label className="live-queue-guest-management"><input type="checkbox" checked={settings.allowEveryoneQueueManagement}
            disabled={!settingsPath || busy}
            onChange={event => void savePreferencePatch({ allowEveryoneQueueManagement: event.target.checked })} />
            <span>Let Guests Manage Queue</span>
          </label>
          <SingerScreensPanel bridge={window.tpv.singerScreens} settings={settings}
            onSave={async patch => setSettings(await window.tpv.saveSettings(patch))} />
        </div>
        {actualLiveQueueView === 'reports' && state && <RoomReportsInbox key={state.showId} controller={roomReports} />}
        {actualLiveQueueView === 'photos' && state && window.tpv.photoReview && <RoomPhotoReviewPanel key={state.showId} controller={photoReview} />}
      </>}
      <ImportPanel bridge={window.tpv.imports} onActiveChange={setImportActive} />
      <CdgImportPanel bridge={window.tpv.cdg} showStart={false} />
      {!state ? <p className="empty">Loading your show…</p> : <>
        {screen === 'library' && <>
          <div className="page-heading library-heading">
            <h2>Song Library <Tooltip text="Scan local folders for new songs and apply saved filename templates to existing tracks. Matching fields can replace edits."><button type="button" className="icon-button" aria-label="Refresh local library" disabled={busy || importActive || importPickerBusy} onClick={() => void refreshLibrary()}><Icon name="refresh" /></button></Tooltip> <Tooltip text="Double-click or press Enter to choose a singer and queue. Right-click for more actions."><button type="button" className="help-button" aria-label="Song library help">?</button></Tooltip></h2>
            <div className="library-meta">
              {discoverTrack && <button type="button" onClick={() => {
                discoverBackFocus.current = discoverTrack.youtubeId;
                clearLibraryBrowse();
                setCollectionView('discover');
                navigateWorkspace('playlists');
              }}>Back to Discover</button>}
              {!atHome && <span role="status" aria-live="polite">{filtered.length} {filtered.length === 1 ? 'result' : 'results'}</span>}
              {libraryFolder && collectionLink && <span className="library-browse-filter">Folder · {collectionLink.label}</span>}
              {libraryBrowse && <span className="library-browse-filter">{libraryBrowse.kind === 'artist' ? 'Artist' : 'Brand'} · {libraryBrowse.label}</span>}
            </div>
          </div>
          <div className="library-toolbar" role="group" aria-label="Song Library controls">
            <Tooltip text="Change the current order. Set the starting order in Preferences."><label>Sort<select aria-label="Sort songs" value={librarySort} onChange={event => {
              const sort = event.currentTarget.value;
              if (isLibraryResultSort(sort)) setLibrarySort(sort);
            }}>
              <LibrarySortOptions columns={columnChoices} value={librarySort} />
            </select></label></Tooltip>
            <Tooltip text="Narrow results by duet status, metadata review status or content rating."><label>Filter<select aria-label="Filter songs" value={libraryFilter} onChange={event => setLibraryFilter(event.target.value as LibraryFilter)}>
              <option value="all">All songs</option><option value="duets">Duets</option><option value="review">Needs metadata review</option><option value="missing-artist">Missing artist</option><option value="clean">Clean</option><option value="explicit">Explicit</option><option value="unrated">Unrated</option><option value="uncertain">Uncertain rating</option>
            </select></label></Tooltip>
            <LibrarySourceFilter choices={sourceChoices} selected={sourceFilters} busy={savingLibrarySources || busy}
              canReset={SOURCE_IDS.some((source, index) => settings.librarySourceOrder[index] !== source)}
              onReset={() => void savePreferencePatch({ librarySourceOrder: [...SOURCE_IDS] })}
              onReorder={visible => {
                const reordered = [...visible];
                void savePreferencePatch({ librarySourceOrder: settings.librarySourceOrder.map(source =>
                  sourceChoices.includes(source) ? reordered.shift()! : source) });
              }}
              onChange={selected => {
                setLibraryFolder(null);
                setCollectionLink(null);
                if (browseSession) setBrowseSession({ ...browseSession, sources: selected });
                else {
                  if (!search.trim() && selected.length) setBrowseSession({ facet: null, sources: selected, brandResults: null });
                  void saveLibrarySources(selected);
                }
              }} />
            {libraryTags.length > 0 && <LibraryTagFilter options={libraryTags} selected={activeLibraryTag} onChange={setLibraryTagFilter} />}
            <div className="library-toolbar__actions">
              {(libraryBrowsing || revealedLibraryId || activeLibraryTag || libraryFilter !== 'all' || librarySort !== settings.libraryDefaultSort) &&
                <Tooltip text="Reset all search terms and filters."><button type="button" className="icon-button" aria-label="Reset search, filters and sort" disabled={savingLibrarySources}
                  onClick={() => { setSearch(''); clearLibraryBrowse(); setRevealedLibraryId(''); setLibraryTagFilter(''); setLibraryFilter('all'); setLibrarySort(undefined); setNavigationSources(undefined); if (settings.librarySourceFilters.length) void saveLibrarySources([]); }}><Icon name="close" /></button></Tooltip>}
              {settings.sourceVisibility.local && missingLocalMedia.size > 0 &&
                <Tooltip text="Review missing files and relink songs."><button type="button" className="icon-button" aria-label="Review Missing Files" disabled={busy || relinkBusy} onClick={() => setMediaReviewOpen(true)}><Icon name="warning" /></button></Tooltip>}
              <Tooltip text="Manage files and folders in your library."><button type="button" className="icon-button" aria-label="Manage library files and folders" disabled={busy || relinkBusy || importPickerBusy} onClick={() => setMediaManagerOpen(true)}><Icon name="manage-files" /></button></Tooltip>
              <Tooltip text="Import Songs"><button type="button" className="icon-button" aria-label="Import Songs" disabled={busy || importActive || importPickerBusy} onClick={() => void beginImport('choose')}><Icon name="import" /></button></Tooltip>
            </div>
          </div>
          <div className="search-service-status" role="status">
            {catalogSearch.result && catalogSearch.result.status !== 'ready' && <Tooltip text="Karaoke Nerds is unavailable. Check Sources or retry when connected."><span tabIndex={0}>Karaoke Nerds unavailable ⓘ</span></Tooltip>}
            {catalogSearch.result?.status === 'ready' && catalogSearch.result.stale && <Tooltip text="This snapshot may be outdated."><span tabIndex={0}>{catalogSearch.result.source === 'offline-cache' ? 'Cached Karaoke Nerds results' : 'Karaoke Nerds snapshot may be outdated'} ⓘ</span></Tooltip>}
            {karaFunSearch.result && karaFunSearch.result.status !== 'ok' && <Tooltip text={karaFunSearch.result.message || 'Check your account in Sources.'}><span tabIndex={0}>KaraFun unavailable ⓘ</span></Tooltip>}
            {partyTymeSearch.result && partyTymeSearch.result.status !== 'ok' && <Tooltip text={partyTymeSearch.result.message || 'Check your Party Tyme account in Sources and try again.'}><span tabIndex={0}>Party Tyme unavailable ⓘ</span></Tooltip>}
            {partyTymeSearch.result?.status === 'ok' && (state.policy.ageRestricted || state.policy.includeVersionIds !== null) && <Tooltip text="The show's age or approved-song policy limits Party Tyme discovery."><span tabIndex={0}>Party Tyme limited by show policy ⓘ</span></Tooltip>}
            {partyTymeSearch.result?.status === 'ok' && partyTymeSearch.result.searchId && !partyTymeSearch.result.songs.length && !state.policy.ageRestricted && state.policy.includeVersionIds === null && <Tooltip text="Party Tyme returned no matches for this search. Its catalog and availability can differ from other sources."><span tabIndex={0}>No Party Tyme matches ⓘ</span></Tooltip>}
            {youtubeSearch.result && !['ok', 'disabled', 'cancelled'].includes(youtubeSearch.result.status) && <Tooltip text={youtubeSearch.result.message}><span tabIndex={0}>YouTube unavailable ⓘ</span></Tooltip>}
          </div>
          {atHome ? <LibraryHome navigation={navigation} sources={sourceChoices} folders={homeFolders} playlists={homePlaylists} genres={homeGenres} /> :
            <><SongResults {...gridProps} rows={filtered} newTrackIds={newTracks.visibleIds} listRef={songList}
              searching={librarySearching} sort={librarySort} onSort={setLibrarySort} />
            <LibraryCatalogPaging state={catalogSearch} />
            {browsingCommunity && communityLatest.error && <span role="status">{communityLatest.error}</span>}
            {browsingCommunity && communityLatest.next && <button disabled={communityLatest.loading}
              onClick={() => void loadLatestCommunity(communityLatest.next!)}>Load more Karaoke Nerds tracks</button>}</>}
          <details className="missing-song-request"><summary>Request a missing song</summary>
            <form className="request-form" onSubmit={requestMissingSong}>
              <label>Singer name<input value={missingSinger} onChange={e => setMissingSinger(e.target.value)} maxLength={100} required /></label>
              <label>Song title<input value={missingTitle} onChange={e => setMissingTitle(e.target.value)} maxLength={200} required /></label>
              <label>Artist (optional)<input value={missingArtist} onChange={e => setMissingArtist(e.target.value)} maxLength={200} /></label>
              <button type="submit" disabled={busy || !missingSinger.trim() || !missingTitle.trim()}>Save missing-song request</button>
            </form>
          </details>
        </>}
        {screen === 'sources' && <div className="sources-panel"><h2>Sources</h2>
          <section className="filesystem-sources" aria-label="Filesystem">
            <h3>Filesystem</h3>
            <p className="muted">Add TPV Kits, MP4 videos, CD+G, LRC or ZIP files. Folders include subfolders. Removing songs keeps your original files.</p>
            <div className="filesystem-actions">
              <button disabled={busy || importPickerBusy || importActive || relinkBusy} onClick={() => void beginImport('files')}>Add Files…</button>
              <button disabled={busy || importPickerBusy || importActive || relinkBusy} onClick={() => void beginImport('folder')}>Add Folder…</button>
              <button disabled={busy || importPickerBusy || relinkBusy} onClick={() => setMediaManagerOpen(true)}>Manage Files and Folders…</button>
              <button disabled={busy || importPickerBusy || importActive || relinkBusy} onClick={() => void removeLibraryMedia({ kind: 'folder' })}>Remove Folder…</button>
            </div>
          </section>
          <SourceToggles value={searchSourceChoices(settings)} managedSources={managedSources} dropboxConfigured={dropboxStatus.state !== 'unconfigured'} dropboxControls={window.tpv.dropboxCloud && <DropboxCloudSettings bridge={window.tpv.dropboxCloud} status={dropboxStatus} />} onSave={async value => setSettings(await window.tpv.saveSettings(sourceSearchPatch(settings, value)))} />{window.tpv.managedLibrary && <section aria-label="Manage library sources"><h3>Manage My Sources</h3>
            <ManagedLibrarySettings bridge={window.tpv.managedLibrary} status={managedLibraryStatus} /></section>}
          <KaraFunPanel onOpenTrack={openHostTrack} bridge={window.tpv.karaFun} status={karaFunAccount} versions={state.versions}
            openPlans={() => window.tpv.openProviderPlans('karafun')} />
          <PartyTymePanel onOpenTrack={openHostTrack} bridge={window.tpv.partyTyme} status={partyTymeAccount} versions={state.versions}
            openPlans={() => window.tpv.openProviderPlans('partytyme')} />
          <CommunityCatalogPanel openTrackDetails={openExactCatalogTrack} scope={communityCatalogScope} search={window.tpv.searchCommunityCatalog} openVideo={window.tpv.openCommunityVideo} addVideo={window.tpv.addYouTube} onAdded={(id, notice) => { selectLibraryVersion(id); setNotice(notice || 'YouTube song saved in the library. Choose a singer and add a request to queue its download.', 'success'); }} />
          {downloadStatus?.bulk && hiddenBulkId === downloadStatus.bulk.id && <section>
            <h3>Karaoke Nerds Cache</h3>
            <button type="button" onClick={() => setHiddenBulkId(null)}>Show Cache Progress</button>
          </section>}
        </div>}
        {screen === 'requests' && <>
          <h2>Requests</h2><p className="muted">Review requests before they enter the rotation.</p>
          {pending.map(request => { const item = describe(request); return <div className="track-row" key={request.id}><div><strong>{item.singer}</strong><small><HostTrackTitle track={{ ...item, versionId: request.versionId, requestId: request.id }} onOpen={openHostTrack} />{item.artist ? ` · ${item.artist}` : ''}</small></div><div><button disabled={busy} onClick={() => void command({ type: 'accept', requestId: request.id })}>Accept</button> <button disabled={busy} onClick={() => void command({ type: 'rejectRequest', requestId: request.id })}>Reject</button></div></div>; })}
          {!pending.length && <p className="empty">No requests waiting for review.</p>}
          <details className="workspace-disclosure"><summary>Request history</summary>
            {state.requests.filter(request => ['rejected', 'withdrawn', 'removed', 'completed', 'skipped'].includes(request.status)).slice(-50).reverse().map(request => {
              const item = describe(request); return <div className="track-row" key={request.id}><div><strong>{item.singer}</strong><small><HostTrackTitle track={{ ...item, versionId: request.versionId }} onOpen={openHostTrack} />{item.artist ? ` · ${item.artist}` : ''} · {request.status}</small></div></div>;
            })}
            {!state.requests.some(request => ['rejected', 'withdrawn', 'removed', 'completed', 'skipped'].includes(request.status)) && <p>No past requests yet.</p>}
            <p className="muted">Showing the 50 most recent past requests.</p>
          </details>
          <MissingSongReviewPanel onOpenTrack={openHostTrack} bridge={window.tpv} />
        </>}
        {screen === 'singers' && <>
          <h2>Singers</h2><form className="inline-form" onSubmit={addSinger}><label>Singer name<input autoComplete="off" value={singerName} onChange={e => setSingerName(e.target.value)} placeholder="Enter a name" maxLength={100} /></label><button className="primary" disabled={busy || !singerName.trim()} type="submit">Add singer</button></form>
          <h3 className="singer-roster__heading">In This Show</h3>
          <CoHostManager status={internetStatus} singers={state.singers} onLiveQueue={() => navigateWorkspace('remote')}
            onCopyLink={() => void window.tpv.internetSessions.copyLink()
              .then(() => setNotice('Live Queue link copied.', 'success'))
              .catch(() => setNotice('Could not copy the Live Queue link.', 'error'))}
            onChange={changeCoHost} />
          <p className="muted">Timed absences expire automatically. A hold lasts until you choose Return now. Both keep existing requests and limit new arrivals to one upcoming request.</p>
          {([true, false] as const).map(active => {
            const singers = active ? roster.active : roster.inactive;
            const rows = <>
              {singers.map(singer => <SingerAvailabilityControl key={singer.id} singer={singer} nowMs={clockMs} busy={busy}
                activity={{ connected: connectedSingers.has(singer.id), recentPerformance: recentlySang.has(singer.id) }}
                points={settings.pointsEnabled ? state.points?.accounts.find(account => account.singerId === singer.id)?.points ?? 0 : undefined}
                credits={settings.applauseEnabled ? state.points?.accounts.find(account => account.singerId === singer.id)?.credits ?? 3 : undefined}
                onChange={minutes => setAvailability(singer.id, minutes)} onHold={() => holdSinger(singer.id)}
                removeBlocked={state.requests.some(request => ['pending', 'accepted', 'staged', 'playing'].includes(request.status) && performerIds(request).includes(singer.id))}
                coHost={coHosts?.singers.find(link => link.singerId === singer.id)} onCoHost={changeCoHost}
                onCollection={view => showSingerCollection({ view, singerId: singer.id })}
                onRename={async name => {
                  let saved = false;
                  await run(async () => { const result = await window.tpv.command({ type: 'renameSinger', singerId: singer.id, name }); saved = result.ok; return result; }, 'Singer renamed.');
                  return saved;
                }}
                onRemove={() => {
                  if (window.confirm(`Remove ${singer.name} from this show? Their history, playlists and points will be kept, and their remote access will end.`))
                    void command({ type: 'removeSinger', singerId: singer.id }, 'Singer removed from this show.');
                }}
                onDelete={async () => {
                  const result = await window.tpv.command({ type: 'deleteSinger', singerId: singer.id });
                  if (result.ok) {
                    setNotice('Singer deleted.', 'success');
                    requestAnimationFrame(() => (active ? activeSingersHeading : inactiveSingersHeading).current?.focus());
                  }
                  return result;
                }} />)}
              {singers.length === 0 && <p className="empty">{active ? 'No active singers.' : 'No inactive singers.'}</p>}
            </>;
            const count = <span className="singer-roster__count">{singers.length}</span>;
            return active ? <section className="singer-roster" key="active" aria-labelledby="active-singers-heading">
              <h4 ref={activeSingersHeading} tabIndex={-1} className="singer-roster__heading" id="active-singers-heading">Active Singers {count}</h4>
              <p className="muted">Using Live Queue or sang in the last 3 hours. Most recent first.</p>
              {rows}
            </section> : <details className="singer-roster singer-roster--inactive" key={`inactive-${state.showId}`}>
              <summary ref={inactiveSingersHeading} className="singer-roster__heading">Inactive Singers {count}</summary>
              {rows}
            </details>;
          })}
        </>}
        {screen === 'playlists' && <CollectionGrid.Provider value={{navigation,saved:recordingMap,props:gridProps}}>
          <CollectionsPanel queue={<section aria-label="Queue"><h3>Queue · {future.length} waiting</h3>
            {active && <p>On stage · {current.singer} · <HostTrackTitle track={{ ...current,versionId:active.versionId,requestId:active.id }} onOpen={openHostTrack} /></p>}
            {future.length ? <>
              <p className="muted">Drag a row to change the order. Press Delete to remove a request.</p>
              <CollectionTracks columns={[{label:'Order',width:62},{label:'Singer',width:125},{label:'Actions',width:104}]}
                onMove={moveQueue} onDelete={id => removeQueuedSong(future.find(r => r.id === id))}
                entries={future.map((request,index) => {
                  const item = describe(request);
                  return {...item,key:request.id,requestId:request.id,versionId:request.versionId,
                    cells:[index + 1, item.singer, <button key="remove" disabled={busy} onClick={() => removeQueuedSong(request)}>Remove</button>]};
                })} /></> : <p className="empty">Accepted requests will appear here.</p>}
          </section>} onOpenTrack={openHostTrack} view={collectionView} singerTarget={collectionSinger} setView={next => { setCollectionLink(null); setCollectionView(next); }} data={collections} latest={newTracks.latest} latestLoading={latestDates.loading || communityLatest.loading} latestError={communityLatest.error}
          onLatestVisibility={setLatestCollectionOpen} findLatestTrack={findLatestTrack}
          loadMoreLatest={communityLatest.next ? () => void loadLatestCommunity(communityLatest.next!) : undefined} singers={state.singers}
          playlistAvailability={{ show: state, availableVersions: versions, superseded: supersededVersions, missingMedia: missingLocalMedia, blacklist, sourceVisibility: settings.sourceVisibility }}
          selectedVersionId={selectedVersionId} busy={busy} mutate={mutateCollections} refreshCollections={async () => setCollections(await window.tpv.getCollections())}
          selectVersion={selectLibraryVersion}
          accountSongbook={{ bridge: window.tpv, canQueue: track => !!queueSongbookTrack(track), onOpen: openSongbookTrack,
            onQueue: track => { const version = queueSongbookTrack(track); if (version && !busy) setQueueVersion(version); } }}
          discover={{ load: loadDiscover, refreshMetadata: refreshDiscover, refreshing: discoverStatus === 'refreshing',
            allowed: discoverAllowed, openRecording: findDiscoverTrack, openTrackDetails: openExactCatalogTrack,
            openSaved: selectLibraryVersion, openSavedDetails: openHostTrack, view: discoverView, setView: setDiscoverView, scrollTop: discoverScrollTop, backFocus: discoverBackFocus }} /></CollectionGrid.Provider>}
      </>}
    </main>
    {compactSources && sourceAccountNotices}
    <div className="workspace-notices">
      {showId && <PhotoReviewNotices key={showId} compact={viewport.width <= 850} pending={photoReview.review?.photos?.pending.map(({ id, singer }) => ({ id, singer })) ?? []}
        onReview={() => { navigateWorkspace('remote'); setLiveQueueView('photos'); requestAnimationFrame(() => document.getElementById('room-photo-review-heading')?.focus()); }} />}
      <div className="host-notices" aria-label="Notifications">
        <YouTubeDownloadsPanel onOpenTrack={openHostTrack} bridge={window.tpv.youtubeDownloads} onCached={setCachedVideoIds} onStatus={setDownloadStatus}
          hiddenBulkId={hiddenBulkId} onHideBulk={setHiddenBulkId}
          onViewCacheSettings={() => openPreferences('karaoke-nerds-cache')} onViewCacheDetails={window.tpv.openEventLogs} />
        {discoverStatus && <HostNotice message={discoverRefreshMessages[discoverStatus]}
          tone={discoverStatus === 'current' ? 'success' : discoverStatus === 'refreshing' ? 'info' : 'warning'}
          onDismiss={discoverStatus === 'refreshing' ? undefined : () => setDiscoverStatus(undefined)} />}
        {notice && <HostNotice title={recoveryTrack?.title} tone={noticeTone} message={notice} action={mediaNoticeAction} onDismiss={dismissNotice}>
          {recoveryFilename && <p>File: <strong>{recoveryFilename}</strong></p>}
          {recoveryBlocked && <p>Stop this performance first. Its request will stay in the queue.</p>}
        </HostNotice>}
      </div>
    </div>
    {hostVisiblePanels.library && hasRightPanels && <PanelSeparator className="queue-separator" label={libraryLayout ? 'Resize Host Queue Height' : 'Resize Host Queue Width'} orientation={libraryLayout ? 'horizontal' : 'vertical'} reverse value={libraryLayout ? fittedPanels.libraryQueue : Math.min(fittedPanels.queue, queueMaximum)} minimum={libraryLayout ? 100 : 260} maximum={libraryLayout ? libraryQueueMaximum : queueMaximum} defaultValue={libraryLayout ? DEFAULT_HOST_PANEL_SIZES.libraryQueue : DEFAULT_HOST_PANEL_SIZES.queue} onChange={value => changePanelSize(libraryLayout ? 'libraryQueue' : 'queue', value)} onCommit={value => commitPanelSize(libraryLayout ? 'libraryQueue' : 'queue', value)} />}
    {hasRightPanels && <aside className="host-queue-panel" aria-label={hostVisiblePanels.queue ? "Singer rotation" : "Singer preview"} data-preview-position={settings.hostPreviewPosition}>
      {settings.hostPreviewPosition === 'above' && <>{preview}{previewSeparator}</>}
      {hostVisiblePanels.queue && <div className="rotation">
      <div className="rotation__body">
      <div className="rotation__heading">
        <div><span className="eyebrow">Host queue</span><h2>{settings.rotationMode === 'singer' ? 'Singer Rotation' : 'Request Queue'}</h2></div>
        <Tooltip text="Auto-approve puts incoming song requests directly into the queue. Turn it off to review requests before they enter the rotation.">
          <button type="button" className="badge queue-approval" aria-pressed={settings.autoApprove} disabled={busy}
            onClick={() => void savePreferencePatch({ autoApprove: !settings.autoApprove })}>Auto-Approve <span className="queue-approval__state">{settings.autoApprove ? 'On' : 'Off'}</span></button>
        </Tooltip>
      </div>
      <div className={`on-stage ${stageOccupied ? 'on-stage--occupied' : 'on-stage--empty'}`}>
        <div className="on-stage__status"><span className={`status-dot ${active && stageOccupied && !performancePaused && !activeSinga ? 'is-live' : ''}`} aria-hidden="true" /><span className="eyebrow">On stage</span></div>
        {active ? <>
          <strong>{stageOccupied ? current.singer : 'No singer assigned'}</strong>
          <small><HostTrackTitle track={{ ...current, versionId: active.versionId, requestId: active.id }} onOpen={openHostTrack} /> · {activeSinga ? 'Interrupted Singa turn' : performancePaused ? 'Paused' : 'Playing'}</small>
        </> : <span className="muted">No singer on stage</span>}
      </div>
      <div className="rotation__queue" role="list" aria-label="Singer Rotation" data-queue-list>
        <div className={featuredNext ? 'rotation__next-card' : 'rotation__next-heading'}>
      <div className="rotation__section-heading"><span className="eyebrow">Up next · {future.length} waiting</span>
        {future.length > 0 && <Tooltip text="Waits are approximate. Booth adds the current song’s remaining time, about four minutes per queued song, and the gap between songs. Estimates depend on uninterrupted playback, automatic advance, and ready songs and singers."><span tabIndex={0} aria-label="About wait estimates">ⓘ</span></Tooltip>}
      </div>
          {featuredNext && renderQueueRow(featuredNext, 0)}
        </div>
        <div className="rotation__list">{future.map((request, index) =>
          request.id === featuredNext?.id ? null : renderQueueRow(request, index))}</div>
      </div>
      {!future.length && <p className="empty">Accepted requests will appear here.</p>}
      </div>
      <div className="rotation__actions">
        <div className="rotation__action-row">
          <Tooltip text="In manual order, new requests follow the arranged queue.">
            <label className="rotation__automatic-order"><input type="checkbox" checked={automaticQueueOrder} disabled={busy || automaticQueueOrder && !future.length}
              aria-description="In manual order, new requests follow the arranged queue."
              onChange={event => setAutomaticQueueOrder(event.target.checked)} /> Automatic Order</label>
          </Tooltip>
          <div className="rotation__action-icons">
            <Tooltip text="Move up in the queue" placement="above"><button type="button" className="icon-button" aria-label="Move Up"
              disabled={busy || !canMoveQueueUp} onClick={() => moveSelectedQueueItem(-1)}><Icon name="arrow-up" /></button></Tooltip>
            <Tooltip text="Move down in the queue" placement="above"><button type="button" className="icon-button" aria-label="Move Down"
              disabled={busy || !canMoveQueueDown} onClick={() => moveSelectedQueueItem(1)}><Icon name="arrow-down" /></button></Tooltip>
            <Tooltip text="Remove from queue" placement="above"><button type="button" className="icon-button rotation__remove" aria-label="Remove from Queue"
              disabled={busy || !selectedFuture} onClick={() => removeQueuedSong(selectedFuture)}><Icon name="trash" /></button></Tooltip>
          </div>
        </div>
        {!!state?.manualQueueOrder?.length && <p className="muted rotation__hint">Manual order · new requests follow the arranged queue.</p>}
      </div>
      </div>}
      {settings.hostPreviewPosition === 'below' && <>{previewSeparator}{preview}</>}
    </aside>}
    <div className="host-playback-rail">
    <AudioOutputNotice subscribe={window.tpv.onAudioRouteNotice} onOpenPreferences={() => openPreferences('audio')} />
    {!compactSources && sourceAccountNotices}
    {activeSinga && window.tpv.singa && <SingaTurnControls title={current.title} singer={current.singer}
      disabled={busy || transportBusy}
      onFinish={outcome => {
        if (playbackGeneration) void run(() => window.tpv.singa.finish({ generationId: playbackGeneration, outcome }));
      }} />}
    {hostVisiblePanels.playback && !activeSinga && <footer className="transport" aria-label="Playback controls">
      <div className="transport__track"><span className="eyebrow">{active ? 'Now playing' : staged ? 'Next in queue' : 'Player ready'}</span><strong>{active || staged ? <HostTrackTitle track={{ ...(active ? current : stage), versionId: (active ?? staged)?.versionId, requestId: (active ?? staged)?.id }} onOpen={openHostTrack} /> : 'No song selected'}</strong><small>{active ? current.singer : staged ? stage.singer : 'Add a song to begin'}</small></div>
      <div className="transport__controls">
        <KaraFunMixControl bridge={window.tpv.karaFunMix} generation={playbackGeneration} />
        <TrackAdjustmentsControl bridge={window.tpv.trackAdjustments} generation={playbackGeneration} current={trackAdjustments} />
        <Tooltip text={shortcutHint('Previous — Restart Current Song', 'previous')}><button className="icon-button" aria-label="Previous — Restart Current Song" disabled={busy || !active} onClick={() => void run(() => window.tpv.restartTrack())}><Icon name="previous" /></button></Tooltip>
        <Tooltip text={!active && stagedBlocked ? 'The next song is unavailable under the current policy. Change the queue or policy before starting.' : `Play/Pause (${shortcuts.playPause.map(formatShortcut).join(', ')})`}><button className="primary icon-button" aria-label="Play/Pause" disabled={!canPlay} onClick={() => void playPause()}><Icon name={state?.playback?.status === 'playing' ? 'pause' : 'play'} /></button></Tooltip>
        <Tooltip text={shortcutHint('Stop', 'stop')}><button className="icon-button" aria-label="Stop" disabled={!state} onClick={() => void command({ type: 'stop' })}><Icon name="stop" /></button></Tooltip>
        <Tooltip text={shortcutHint('Skip', 'skip')}><button className="icon-button" aria-label="Skip" disabled={busy || !active} onClick={skip}><Icon name="skip" /></button></Tooltip>
        <Tooltip placement="above" text={settings.applauseEnabled ? 'Play applause · ' + Math.round(settings.applauseVolume * 100) + '% volume' : 'Enable applause in Preferences'}><button className="icon-button transport-setting" data-modified={(settings.applauseEnabled && settings.applauseVolume !== DEFAULT_SETTINGS.applauseVolume) || undefined} aria-label="Applause" disabled={!settings.applauseEnabled || !window.tpv.applause} onClick={() => { void window.tpv.applause?.trigger().then(result => { if (!result.ok) setNotice(result.error || 'Could not play applause.', 'error'); }).catch(() => setNotice('Could not play applause.', 'error')); }}><Icon name="applause" /></button></Tooltip>
      </div>
      <PlaybackTimeline generation={state?.playback?.generationId ?? null} disabled={busy} shortcuts={shortcuts} />
      <label className="transport__volume" data-modified={(settings.masterVolume !== DEFAULT_SETTINGS.masterVolume) || undefined}><Icon name="volume" /> Volume <input type="range" aria-label="Global Volume" min="0" max="100" disabled={accentSaving} value={Math.round(settings.masterVolume * 100)} onChange={event => { if (accentSaveInFlight.current) return; const masterVolume = Number(event.target.value) / 100; setSettings(current => ({ ...current, masterVolume })); void window.tpv.saveSettings({ masterVolume }).catch(error => setNotice(`Could not save volume: ${String(error)}`, 'error')); }} /></label>
      <div className="transport__status" role="status">{!active && stagedBlocked ? 'The next song is unavailable under the current policy. Change the queue or policy before starting.' : !active && pauseRemaining > 0 ? `Next song in ${pauseRemaining}s` : ''}</div>
    </footer>}
    </div>
    {queueMenu && <div className="song-menu queue-menu" role="menu" aria-label="Queued request actions" style={{ left: queueMenu.x, top: queueMenu.y, maxHeight: `calc(100vh - ${queueMenu.y + 8}px)` }}>
      {(() => {
        const version = state?.versions.find(item => item.id === queueMenu.request.versionId);
        const preparation = queuePreparation(version, downloadStatus, providerPreparations);
        if (!version?.source || !preparation?.failed) return null;
        return <button role="menuitem" disabled={busy} onClick={() => {
          setQueueMenu(null);
          void run(async () => {
            if (version.source?.provider === 'youtube') await window.tpv.youtubeDownloads.start(version.id);
            else if (version.source?.provider === 'karafun') await window.tpv.karaFun.retry(version.id);
            else if (version.source?.provider === 'partytyme') await window.tpv.partyTyme.retry(version.id);
            return { ok: true };
          });
        }}>Retry song preparation</button>;
      })()}
      <button role="menuitem" disabled={busy || !['accepted', 'pending', 'staged'].includes(queueMenu.request.status)} onClick={() => { setEditingRequest(queueMenu.request); setQueueMenu(null); }}>Edit track or singer…</button>
      <button role="menuitem" disabled={busy || !['accepted', 'staged'].includes(queueMenu.request.status)} onClick={() => { const waiting = future.filter(r => r.id !== queueMenu.request.id); void command({ type: 'moveRequest', requestId: queueMenu.request.id, beforeRequestId: waiting[0]?.id ?? null }); setQueueMenu(null); }}>Move to first waiting</button>
      <button role="menuitem" disabled={busy || !['accepted', 'staged'].includes(queueMenu.request.status)} onClick={() => { void command({ type: 'moveRequest', requestId: queueMenu.request.id, beforeRequestId: null }); setQueueMenu(null); }}>Move to last waiting</button>
      <button role="menuitem" disabled={queueMenu.request.singerId === null} onClick={() => { navigateWorkspace('singers'); setQueueMenu(null); }}>Singer availability…</button>
      <button role="menuitem" disabled={busy} onClick={() => removeQueuedSong(queueMenu.request)}>Remove request</button>
    </div>}
    {support && state && <IncidentDialog onOpenTrack={openHostTrack} panel={support} state={state} selected={selectedVersionId} close={() => setSupport(undefined)} />}
    {editingRequest && state && <QueueEditDialog request={editingRequest} singers={state.singers.filter(s => !s.archived)} versions={versions} onClose={() => setEditingRequest(null)} onSave={async (singerId, versionId, additionalSingerIds) => {
      const result = await window.tpv.command({ type: 'editRequest', requestId: editingRequest.id, singerId, versionId, additionalSingerIds });
      if (!result.ok) throw new Error(result.error || 'The request could not be updated.');
      setNotice('Queued request updated.', 'success');
    }} />}
    {hostSetup && <HostSetupDialog settings={settings} save={async patch => { setSettings(await window.tpv.saveSettings(patch)); setHostSetup(false); }} />}
    {hostPanelsOpen && <HostPanelsDialog visible={hostVisiblePanels} onClose={() => setHostPanelsOpen(false)}
      onSave={async hostVisiblePanels => setSettings(await window.tpv.saveSettings({ hostVisiblePanels }))} />}
    {workspaceViewOpen && <WorkspaceViewDialog views={settings.hostWorkspaceViews} selectedName={settings.hostWorkspaceViewName}
      onClose={() => setWorkspaceViewOpen(false)} onSave={async name => setSettings(await window.tpv.saveSettings(
        saveHostWorkspaceView(settings.hostWorkspaceViews, name, { layout: settings.layout, hostVisiblePanels,
          hostPanelSizes: panelSizesRef.current, hostPreviewPosition: settings.hostPreviewPosition })))} />}
    {settingsOpen && <SettingsDialog value={settings} path={settingsPath} shortcutsPath={shortcutsPath} shortcuts={shortcuts} libraryColumns={columnChoices} initialSection={settingsSection} focusRequest={settingsFocusRequest} searchInput={preferencesSearchInput} dropboxStatus={dropboxStatus} managedSources={managedSources}
      onManageCoHosts={focusCoHosts}
      onManageLiveQueue={() => { setSettingsOpen(false); navigateWorkspace('remote'); }} onSaveShortcuts={async value => { setBusy(true); try { setShortcuts(await window.tpv.saveShortcuts(value)); } finally { setBusy(false); } }} onClose={() => setSettingsOpen(false)} onSave={async value => { setBusy(true); try { const saved = await window.tpv.saveSettings(value); setSettings(saved); } finally { setBusy(false); } }} />}
    {editingVersion && <EditMetadataDialog version={editingVersion} onClose={() => setEditingVersion(null)} onSave={async (title, artist, isDuet, hostAnnotations) => {
      const result = await window.tpv.command({ type: 'editVersion', id: editingVersion.id, title, artist, isDuet,
        ...(hostAnnotations ? { hostAnnotations } : {}) });
      if (!result.ok) throw new Error(result.error || 'The song could not be updated.');
    }} />}
    {contextMenu && <div className="song-menu" role="menu" style={{ left: contextMenu.x, top: contextMenu.y, maxHeight: `calc(100vh - ${contextMenu.y + 8}px)` }}>
      {recordingActions(contextMenu.version, contextMenu.browse).map(action =>
        <button key={action.label} role="menuitem" disabled={action.disabled} onClick={() => { setContextMenu(null); action.run(); }}>{action.label}</button>)}
    </div>}
    {hostTrack && <HostTrackDetails title={recording?.title ?? hostTrack.track.title} artist={recording?.artist ?? hostTrack.track.artist}
      source={recording && RESULT_PROVIDER_LABELS[recording.resultProvider]}
      notice={titleOnly ? 'Select a recording from the search results before queueing this song.' : !recording || recording.removedFromLibrary ? 'This recording is no longer available in the library.'
        : missingLocalMedia.has(recording.id) ? 'The source file is unavailable.' : undefined}
      actions={detailActions.map(action => ({ ...action, run: () => { setHostTrack(null); action.run(); } }))} onClose={closeHostTrack} />}
    {queueVersion && state && <SongRequestDialog version={state.versions.find(version => version.id === queueVersion.id) ?? queueVersion}
      singers={state.singers.filter(s => !s.archived)} onClose={() => setQueueVersion(null)} onSubmit={async (choice, singerCreated, additionalSingerIds, adjustments) => {
      if (supersededVersions.has(queueVersion.id)) throw new Error(SUPERSEDED_RECORDING);
      if (missingLocalMedia.has(queueVersion.id)) throw new Error('The source file is unavailable. Relink it in Song Library before queueing.');
      let queueNotice = '';
      await requestWithSinger(choice, {
        createSingerId: () => crypto.randomUUID(),
        addSinger: singer => window.tpv.command({ type: 'addSinger', singer }),
        singerCreated,
        addRequest: async singerId => {
          const result = queueVersion.partyTymeReceipt
            ? await window.tpv.partyTyme.request({...queueVersion.partyTymeReceipt,singerId,additionalSingerIds,adjustments,requestId:crypto.randomUUID()})
            : queueVersion.karaFunReceipt
            ? await window.tpv.karaFun.request({ ...queueVersion.karaFunReceipt, singerId, additionalSingerIds, adjustments, requestId: crypto.randomUUID() })
            : queueVersion.youtubeSearchReceipt
            ? await window.tpv.youtubeSearch.request({ ...queueVersion.youtubeSearchReceipt, singerId, additionalSingerIds, adjustments, requestId: crypto.randomUUID() })
            : await requestLibrarySong(queueVersion, singerId, crypto.randomUUID(), window.tpv, additionalSingerIds, adjustments);
          if (result.ok && result.versionId) setSelectedVersionId(result.versionId);
          queueNotice = result.notice || ''; return result;
        },
      });
      setNotice(queueNotice || (settings.autoApprove ? 'Song added to the queue.' : 'Request submitted for review.'), 'success');
    }} />}
    {playlistVersion && state && <AddToPlaylistDialog songs={playlistVersion} singers={state.singers.filter(s => !s.archived)} playlists={collections.playlists}
      onClose={() => setPlaylistVersion(null)} onSaved={setCollections} />}
    {mediaManagerOpen && state && <LibraryMediaManager onOpenTrack={openHostTrack} bridge={window.tpv} versions={state.versions} refresh={filenameRefresh}
      importing={importActive || importPickerBusy} fileOperation={relinkBusy} onAdd={beginImport} onRemove={removeLibraryMedia} onClose={() => setMediaManagerOpen(false)} />}
    {mediaReviewOpen && <MediaReviewDialog onOpenTrack={openHostTrack} bridge={window.tpv} versions={versions} onRelink={relinkSong} onRemove={removeLibraryMedia} onClose={() => setMediaReviewOpen(false)} />}
  </div></HostTrackActions.Provider></WorkspaceNavigation.Provider>;
}

const eventLogsBridge = window.tpvEventLogs;
createRoot(document.getElementById('root')!).render(eventLogsBridge ? <EventLogs bridge={eventLogsBridge} /> : <App />);
