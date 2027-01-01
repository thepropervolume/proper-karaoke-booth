import { contextBridge, ipcRenderer } from 'electron';
import type { ManagedLibraryBridge, ManagedLibraryProvider } from '../domain/managed-library';
import type { ImportSelection } from '../domain/import-job';
import type { RoomModerationReport } from '../domain/room-moderation';
import type { HostPhotoReviewState } from '../domain/photo';
import type { WorkspaceMenuContext } from '../main/application-menu';
import type { DiscoverQuery, DiscoverRefreshStatus, DiscoverResult } from '../domain/discover';
import type { HomeAssistantMqttSettingsInput, HomeAssistantMqttStatus } from '../shared/home-assistant-settings';
import type { TrackAdjustmentSnapshot, TrackAdjustmentsBridge } from '../shared/track-adjustments';

// This bridge exposes only named application operations, never generic IPC or filesystem access.
// Keep this list explicit. A generic invoke(channel, payload) would let a page
// reach unrelated main-process capabilities; main still validates every call.
contextBridge.exposeInMainWorld('tpv', {
  applause: { trigger: () => ipcRenderer.invoke('host:applause-trigger') },
  openKaraStudio: () => ipcRenderer.invoke('host:open-karastudio'),
  openProviderPlans: (provider: 'karafun' | 'partytyme') => ipcRenderer.invoke('host:provider-plans', provider),
  partyTyme: {
    status: () => ipcRenderer.invoke('host:partytyme-status'),
    refreshSubscription: () => ipcRenderer.invoke('host:partytyme-refresh-subscription'),
    signIn: () => ipcRenderer.invoke('host:partytyme-connect'),
    retrySavedSignIn: () => ipcRenderer.invoke('host:partytyme-retry-sign-in'),
    signOut: () => ipcRenderer.invoke('host:partytyme-disconnect'),
    search: (query: string) => ipcRenderer.invoke('host:partytyme-search', query),
    request: (input: unknown) => ipcRenderer.invoke('host:partytyme-request', input),
    preparations: () => ipcRenderer.invoke('host:partytyme-preparations'),
    retry: (id: string) => ipcRenderer.invoke('host:partytyme-retry', id),
    subscribe: (callback: (value: unknown) => void) => { const listener=(_event:unknown,value:unknown)=>callback(value);ipcRenderer.on('host:partytyme-account',listener);return()=>ipcRenderer.removeListener('host:partytyme-account',listener); },
  },
  managedLibrary: {
    status: () => ipcRenderer.invoke('host:managed-library-status'),
    chooseDriveFolder: () => ipcRenderer.invoke('host:managed-library-drive'),
    connectTransfer: input => ipcRenderer.invoke('host:managed-library-connect', input),
    refresh: (provider: ManagedLibraryProvider) => ipcRenderer.invoke('host:managed-library-refresh', provider),
    disconnect: (provider: ManagedLibraryProvider) => ipcRenderer.invoke('host:managed-library-disconnect', provider),
    clearTransferCache: () => ipcRenderer.invoke('host:managed-library-clear-cache'),
    subscribe: callback => {
      const listener: Parameters<typeof ipcRenderer.on>[1] = (_event, status) => callback(status);
      ipcRenderer.on('host:managed-library-status', listener);
      return () => ipcRenderer.removeListener('host:managed-library-status', listener);
    },
  } satisfies ManagedLibraryBridge,
  dropboxCloud: {
    status: () => ipcRenderer.invoke('host:dropbox-status'),
    connect: () => ipcRenderer.invoke('host:dropbox-connect'),
    disconnect: () => ipcRenderer.invoke('host:dropbox-disconnect'),
    folders: (parent: string | null) => ipcRenderer.invoke('host:dropbox-folders', parent),
    select: (folder: string) => ipcRenderer.invoke('host:dropbox-select', folder),
    subscribe: (callback: (value: unknown) => void) => {
      const listener = (_event: unknown, value: unknown) => callback(value);
      ipcRenderer.on('host:dropbox-status', listener);
      return () => ipcRenderer.removeListener('host:dropbox-status', listener);
    },
  },
  karaFunMix: {
    status: () => ipcRenderer.invoke('host:karafun-mix-status'),
    set: (input: unknown) => ipcRenderer.invoke('host:karafun-mix-set', input),
    subscribe: (callback: (value: unknown) => void) => { const listener = (_event: unknown, value: unknown) => callback(value); ipcRenderer.on('host:karafun-mix', listener); return () => ipcRenderer.removeListener('host:karafun-mix', listener); },
  },
  karaFun: {
    status: () => ipcRenderer.invoke('host:karafun-status'),
    refreshSubscription: () => ipcRenderer.invoke('host:karafun-refresh-subscription'),
    signIn: () => ipcRenderer.invoke('host:karafun-connect'),
    signInWithCredentials: () => ipcRenderer.invoke('host:karafun-connect-file'),
    retrySavedSignIn: () => ipcRenderer.invoke('host:karafun-retry-sign-in'),
    signOut: () => ipcRenderer.invoke('host:karafun-disconnect'),
    search: (query: string) => ipcRenderer.invoke('host:karafun-search', query),
    request: (input: unknown) => ipcRenderer.invoke('host:karafun-request', input),
    preparations: () => ipcRenderer.invoke('host:karafun-preparations'),
    retry: (id: string) => ipcRenderer.invoke('host:karafun-retry', id),
    subscribe: (callback: (value: unknown) => void) => { const listener = (_event: unknown, value: unknown) => callback(value); ipcRenderer.on('host:karafun-account', listener); return () => ipcRenderer.removeListener('host:karafun-account', listener); },
  },
  getAppVersion: () => ipcRenderer.invoke('host:app-version'),
  incidentAction: (input: unknown) => ipcRenderer.invoke('host:incident-action', input),
  incidentDraft: (id: number) => ipcRenderer.invoke('host:incident-draft', id),
  incidentWindow: (visible: boolean) => ipcRenderer.send('host:incident-window', visible),
  onIncidentChange: (callback: () => void) => {
    const listener = () => callback();
    ipcRenderer.on('host:incidents-changed', listener);
    return () => ipcRenderer.removeListener('host:incidents-changed', listener);
  },
  openEventLogs: (context: string) => ipcRenderer.invoke('host:open-event-logs', context),
  appReady: () => ipcRenderer.invoke('host:ui-ready'),
  refreshMenu: () => ipcRenderer.invoke('host:refresh-menu'),
  updateMenuContext: (value: WorkspaceMenuContext) => ipcRenderer.invoke('host:menu-context', value),
  toggleHostFullscreen: () => ipcRenderer.invoke('host:toggle-host-fullscreen'),
  getLocalControlStatus: () => ipcRenderer.invoke('host:control-status'),
  editHomeAssistantEntities: (): Promise<void> => ipcRenderer.invoke('host:edit-home-assistant-entities'),
  getHomeAssistantMqttStatus: (): Promise<HomeAssistantMqttStatus> => ipcRenderer.invoke('host:home-assistant-mqtt-status'),
  saveHomeAssistantMqttSettings: (input: HomeAssistantMqttSettingsInput): Promise<HomeAssistantMqttStatus> =>
    ipcRenderer.invoke('host:home-assistant-mqtt-save', input),
  copyHomeAssistantMqttControlKey: (): Promise<void> => ipcRenderer.invoke('host:home-assistant-mqtt-control-key'),
  showAnalyticsDocumentation: () => ipcRenderer.invoke('host:analytics-documentation'),
  remoteHostController: {
    status: () => ipcRenderer.invoke('host:remote-controller-status'),
    setCredentials: (input: unknown) => ipcRenderer.invoke('host:remote-controller-credentials', input),
    revealPassword: () => ipcRenderer.invoke('host:remote-controller-reveal-password'),
    chooseFile: (kind: unknown) => ipcRenderer.invoke('host:remote-controller-file', kind),
    start: (input: unknown) => ipcRenderer.invoke('host:remote-controller-start', input),
    stop: () => ipcRenderer.invoke('host:remote-controller-stop'),
    open: () => ipcRenderer.invoke('host:remote-controller-open'),
    copyUrl: () => ipcRenderer.invoke('host:remote-controller-copy-url'),
  },
  showControlDocumentation: () => ipcRenderer.invoke('host:control-documentation'),
  installControlCli: () => ipcRenderer.invoke('host:install-control-cli'),
  showControlCli: () => ipcRenderer.invoke('host:show-control-cli'),
  onAppAction: (callback: (action: unknown) => void) => {
    const listener = (_event: unknown, action: unknown) => callback(action);
    ipcRenderer.on('host:app-action', listener);
    return () => ipcRenderer.removeListener('host:app-action', listener);
  },
  onSystemDarkMode: (callback: (prefersDark: boolean) => void) => {
    const listener = (_event: unknown, prefersDark: boolean) => callback(prefersDark);
    ipcRenderer.on('host:system-dark-mode', listener);
    return () => ipcRenderer.removeListener('host:system-dark-mode', listener);
  },
  onSettings: (callback: (value: unknown) => void) => {
    const listener = (_event: unknown, value: unknown) => callback(value);
    ipcRenderer.on('host:settings', listener);
    return () => ipcRenderer.removeListener('host:settings', listener);
  },
  onShortcuts: (callback: (value: unknown) => void) => {
    const listener = (_event: unknown, value: unknown) => callback(value);
    ipcRenderer.on('host:shortcuts', listener);
    return () => ipcRenderer.removeListener('host:shortcuts', listener);
  },
  chooseSharedCatalogConfiguration: () => ipcRenderer.invoke('host:choose-catalog-config'),
  getSharedCatalogStatus: (file?: string) => ipcRenderer.invoke('host:catalog-status', file),
  singerScreens: {
    preview: () => ipcRenderer.invoke('host:singer-preview'),
    onPreview: (callback: (value: unknown) => void) => { const listener = (_event: unknown, value: unknown) => callback(value); ipcRenderer.on('host:singer-preview', listener); return () => ipcRenderer.removeListener('host:singer-preview', listener); },
    status: () => ipcRenderer.invoke('host:singer-screen-status'),
    retry: () => ipcRenderer.invoke('host:singer-screen-retry'),
    copyUrl: (url: string) => ipcRenderer.invoke('host:singer-screen-copy', url),
  },
  youtubeSearch: {
    search: (query: string) => ipcRenderer.invoke('host:youtube-search', query),
    cancel: () => ipcRenderer.invoke('host:youtube-search-cancel'),
    request: (value: unknown) => ipcRenderer.invoke('host:youtube-search-request', value),
    importSubscriptions: () => ipcRenderer.invoke('host:youtube-subscriptions-import'),
  },
  getState: () => ipcRenderer.invoke('host:get-state'),
  getConnectedSingers: () => ipcRenderer.invoke('host:connected-singers'),
  djDirectAlerts: {
    recipients: () => ipcRenderer.invoke('host:dj-alert-recipients'),
    send: (input: unknown) => ipcRenderer.invoke('host:send-dj-alert', input),
  },
  // The singer display shares this preload. Only the host workspace can review reports and photos.
  ...(process.isMainFrame && process.argv.includes('--tpv-host-workspace') ? {
    roomReports: {
      list: (showId: string): Promise<RoomModerationReport[]> => ipcRenderer.invoke('host:room-reports-list', showId),
      resolve: (showId: string, reportId: string): Promise<RoomModerationReport[]> => ipcRenderer.invoke('host:room-report-resolve', showId, reportId),
    },
    photoReview: {
      list: (showId: string): Promise<HostPhotoReviewState> => ipcRenderer.invoke('host:photo-review-list', showId),
      setRequired: (showId: string, required: boolean): Promise<HostPhotoReviewState> => ipcRenderer.invoke('host:photo-review-set-required', showId, required),
      show: (showId: string, id: string): Promise<HostPhotoReviewState> => ipcRenderer.invoke('host:photo-review-show', showId, id),
      discard: (showId: string, id: string): Promise<HostPhotoReviewState> => ipcRenderer.invoke('host:photo-review-discard', showId, id),
      clear: (showId: string): Promise<HostPhotoReviewState> => ipcRenderer.invoke('host:photo-review-clear', showId),
      subscribe: (callback: () => void) => {
        const listener = () => callback();
        ipcRenderer.on('host:photo-review-changed', listener);
        return () => ipcRenderer.removeListener('host:photo-review-changed', listener);
      },
    },
  } : {}),
  showReports: {
    page: (period: unknown, page: number) => ipcRenderer.invoke('host:show-report-page', period, page),
    tracks: (id: string, page: number) => ipcRenderer.invoke('host:show-report-tracks', id, page),
    finish: () => ipcRenderer.invoke('host:finish-show-report'),
  },
  localShowPresence: {
    get: () => ipcRenderer.invoke('host:get-local-show-presence'),
    set: (enabled: boolean) => ipcRenderer.invoke('host:set-local-show-presence', enabled),
  },
  trackAdjustments: {
    get: () => ipcRenderer.invoke('host:get-track-adjustments'),
    subscribe: callback => {
      const listener = (_event: unknown, value: TrackAdjustmentSnapshot) => callback(value);
      ipcRenderer.on('host:track-adjustments', listener);
      return () => ipcRenderer.removeListener('host:track-adjustments', listener);
    },
    apply: input => ipcRenderer.invoke('host:apply-track-adjustment', input),
    save: input => ipcRenderer.invoke('host:save-track-adjustment', input),
    check: input => ipcRenderer.invoke('host:check-track-adjustment', input),
  } satisfies TrackAdjustmentsBridge,
  getTimeline: () => ipcRenderer.invoke('host:get-timeline'),
  seekRelative: (generation: string, offset: number) => ipcRenderer.invoke('host:seek-relative', generation, offset),
  changePlaybackVolume: (action: string) => ipcRenderer.invoke('host:playback-volume', action),
  seek: (input: unknown) => ipcRenderer.invoke('host:seek', input),
  onTimeline: (callback: (value: unknown) => void) => {
    const listener = (_event: unknown, value: unknown) => callback(value);
    ipcRenderer.on('host:timeline', listener);
    return () => ipcRenderer.removeListener('host:timeline', listener);
  },
  getLibraryFilenames: () => ipcRenderer.invoke('host:get-library-filenames'),
  localFolderGroups: () => ipcRenderer.invoke('host:local-folder-groups'),
  refreshLocalLibrary: () => ipcRenderer.invoke('host:refresh-local-library'),
  getLibraryMediaEntries: () => ipcRenderer.invoke('host:get-library-media-entries'),
  getMissingLocalMedia: () => ipcRenderer.invoke('host:get-missing-local-media'),
  getLibraryMetadata: (ids: string[]) => ipcRenderer.invoke('host:get-library-metadata', ids),
  getLibraryDates: (ids: string[]) => ipcRenderer.invoke('host:get-library-metadata', ids, true),
  previewFilenameMetadata: (draft?: unknown) => ipcRenderer.invoke('host:preview-filename-metadata', draft),
  applyFilenameMetadata: (selected: unknown) => ipcRenderer.invoke('host:apply-filename-metadata', selected),
  readEmbeddedMetadata: (versionId: string, requestId: string) => ipcRenderer.invoke('host:read-embedded-metadata', versionId, requestId),
  cancelEmbeddedMetadata: (requestId: string) => ipcRenderer.invoke('host:cancel-embedded-metadata', requestId),
  backupShow: () => ipcRenderer.invoke('host:backup-show'),
  restoreShow: () => ipcRenderer.invoke('host:restore-show'),
  retryBackupCleanup: () => ipcRenderer.invoke('host:backup-cleanup'),
  getCollections: () => ipcRenderer.invoke('host:get-collections'),
  desktopSongbookRefresh: () => ipcRenderer.invoke('host:desktop-songbook-refresh'),
  desktopSongbookSignIn: (input: unknown) => ipcRenderer.invoke('host:desktop-songbook-sign-in', input),
  desktopSongbookSignOut: () => ipcRenderer.invoke('host:desktop-songbook-sign-out'),
  savePlaylistSongs: (input: unknown) => ipcRenderer.invoke('host:save-playlist-songs', input),
  saveDiscoveredKjPick: (recording: unknown) => ipcRenderer.invoke('host:save-discovered-kj-pick', recording),
  exportPlaylist: (id: string) => ipcRenderer.invoke('host:export-playlist', id),
  previewPlaylist: () => ipcRenderer.invoke('host:preview-playlist'),
  discardPlaylistPreview: (token: string) => ipcRenderer.invoke('host:discard-playlist-preview', token),
  applyPlaylist: (token: string, destination: unknown) => ipcRenderer.invoke('host:apply-playlist', token, destination),
  retryPlaylistExportCleanup: () => ipcRenderer.invoke('host:playlist-export-cleanup'),
  exportHistory: (filter: unknown) => ipcRenderer.invoke('host:export-history', filter),
  historyExportStatus: () => ipcRenderer.invoke('host:history-export-status'),
  retryHistoryExportCleanup: () => ipcRenderer.invoke('host:history-export-cleanup'),
  mutateCollections: (action: unknown) => ipcRenderer.invoke('host:mutate-collections', action),
  revealMedia: (versionId: string) => ipcRenderer.invoke('host:reveal-media', versionId),
  relinkMedia: (versionId: string) => ipcRenderer.invoke('host:relink-media', versionId),
  removeLocalMedia: (input: import('../domain/media-review').LibraryMediaRemoval) => ipcRenderer.invoke('host:remove-local-media', input),
  reviewMedia: (id: string) => ipcRenderer.invoke('host:review-media', id),
  cancelMediaReview: (id: string) => ipcRenderer.invoke('host:cancel-media-review', id),
  getSettings: () => ipcRenderer.invoke('host:get-settings'),
  getLatestCommunityTracks: (cursor?: string) => ipcRenderer.invoke('host:latest-community-tracks', cursor),
  refreshDiscover: () => ipcRenderer.invoke('host:refresh-discover'),
  onDiscoverRefresh: (callback: (status: DiscoverRefreshStatus) => void) => {
    const listener = (_event: unknown, status: DiscoverRefreshStatus) => callback(status);
    ipcRenderer.on('host:discover-refresh', listener);
    return () => ipcRenderer.removeListener('host:discover-refresh', listener);
  },
  getCatalogDiscover: (query: DiscoverQuery) => ipcRenderer.invoke('host:catalog-discover', query) as Promise<DiscoverResult>,
  searchCommunityCatalog: (query: string, cursor?: string, filter?: import('../domain/catalog-browse').CatalogBrowseFilter) =>
    ipcRenderer.invoke('host:karaokenerds-search', query, cursor, filter),
  getProviderCatalogStatus: () => ipcRenderer.invoke('host:provider-catalog-status'),
  searchProviderCatalog: (query: string, scope?: 'account-services') => ipcRenderer.invoke('host:provider-catalog-search', query, scope),
  chooseProviderCatalogProfile: (provider: string) => ipcRenderer.invoke('host:provider-catalog-choose-profile', provider),
  clearProviderCatalogProfile: (provider: string) => ipcRenderer.invoke('host:provider-catalog-clear-profile', provider),
  openProviderCatalogSong: (input: unknown) => ipcRenderer.invoke('host:provider-catalog-open', input),
  singa: {
    finish: (input: { generationId: string; outcome: import('../domain/singa-browser').SingaTurnOutcome }) => ipcRenderer.invoke('host:singa-finish', input),
  } satisfies import('../domain/singa-browser').SingaBridge,
  openKaraokeOnDemandCatalog: () => ipcRenderer.invoke('host:open-karaoke-on-demand-catalog'),
  ratingKeys: (versionIds: string[]) => ipcRenderer.invoke('host:rating-keys', versionIds),
  lookupSongRatings: (keys: string[]) => ipcRenderer.invoke('host:rating-lookup', keys),
  rateSong: (key: string, value: number | null) => ipcRenderer.invoke('host:rating-vote', key, value),
  chooseRatingProfile: () => ipcRenderer.invoke('host:rating-choose-profile'),
  ratingProfileStatus: (file?: string) => ipcRenderer.invoke('host:rating-profile-status', file),
  addYouTube: (input: unknown) => ipcRenderer.invoke('host:add-youtube', input),
  requestCatalogTrack: (input: unknown) => ipcRenderer.invoke('host:request-catalog-track', input),
  youtubeDownloads: {
    status: () => ipcRenderer.invoke('host:youtube-download-status'),
    revealFolder: (scope: 'downloads' | 'karaokenerds') => ipcRenderer.invoke('host:reveal-download-folder', scope),
    viewCleanupDirectory: (id: string) => ipcRenderer.invoke('host:youtube-download-view-cleanup', id),
    cacheUsage: () => ipcRenderer.invoke('host:video-cache-usage') as Promise<import('../domain/media-cache').CacheUsage>,
    start: (versionId: string) => ipcRenderer.invoke('host:youtube-download', versionId),
    cancel: (id: string) => ipcRenderer.invoke('host:youtube-download-cancel', id),
    startBulk: () => ipcRenderer.invoke('host:karaokenerds-cache-start'),
    stopBulk: () => ipcRenderer.invoke('host:karaokenerds-cache-stop'),
  },
  chooseVideoCacheDirectory: () => ipcRenderer.invoke('host:choose-video-cache'),
  revealVideoCacheDirectory: () => ipcRenderer.invoke('host:reveal-video-cache'),
  openCommunityVideo: (id: string) => ipcRenderer.invoke('host:karaokenerds-open-video', id),
  getShortcuts: () => ipcRenderer.invoke('host:get-shortcuts'),
  saveShortcuts: (value: unknown) => ipcRenderer.invoke('host:save-shortcuts', value),
  editShortcutsFile: () => ipcRenderer.invoke('host:edit-shortcuts-file'),
  playPause: () => ipcRenderer.invoke('host:play-pause'),
  onIncidentNotice: (callback: (message: string) => void) => {
    const listener = (_event: unknown, message: string) => callback(message);
    ipcRenderer.on('host:incident-notice', listener);
    return () => ipcRenderer.removeListener('host:incident-notice', listener);
  },
  onShowNotice: (callback: (message: string, tone: 'info' | 'error', recovery?: import('../main/host-transport').MediaRecovery) => void) => {
    const listener = (_event: unknown, message: string, tone: 'info' | 'error', recovery?: import('../main/host-transport').MediaRecovery) =>
      callback(message, tone, recovery);
    ipcRenderer.on('host:show-notice', listener);
    return () => ipcRenderer.removeListener('host:show-notice', listener);
  },
  onAudioRouteNotice: (callback: (notice: import('../shared/audio-route-notice').AudioRouteNotice) => void) => {
    const listener = (_event: unknown, notice: import('../shared/audio-route-notice').AudioRouteNotice) => callback(notice);
    ipcRenderer.on('host:audio-route-notice', listener);
    return () => ipcRenderer.removeListener('host:audio-route-notice', listener);
  },
  playSongNow: (selection: string | import('../domain/collections').KjDiscoverySelection) => ipcRenderer.invoke('host:play-song-now', selection),
  restartTrack: () => ipcRenderer.invoke('host:restart-track'),
  saveSettings: (settings: unknown) => ipcRenderer.invoke('host:save-settings', settings),
  mediaToolStatus: (channel: unknown) => ipcRenderer.invoke('host:media-tool-status', channel),
  youtubeCookiesDefaultStatus: () => ipcRenderer.invoke('host:youtube-cookies-default-status'),
  chooseYouTubeCookiesFile: () => ipcRenderer.invoke('host:choose-youtube-cookies-file'),
  prepareMediaDownloader: (channel: unknown) => ipcRenderer.invoke('host:prepare-media-downloader', channel),
  installFfmpeg: () => ipcRenderer.invoke('host:install-ffmpeg'),
  desktopUpdateStatus: () => ipcRenderer.invoke('host:desktop-update-status') as Promise<import('../domain/desktop-update-preference').DesktopUpdateStatus>,
  checkDesktopUpdate: () => ipcRenderer.invoke('host:desktop-update-check'),
  downloadDesktopUpdate: () => ipcRenderer.invoke('host:desktop-update-download'),
  installDesktopUpdate: () => ipcRenderer.invoke('host:desktop-update-install'),
  revealDesktopUpdate: () => ipcRenderer.invoke('host:desktop-update-reveal'),
  onDesktopUpdate: (callback: (value: import('../domain/desktop-update-preference').DesktopUpdateStatus) => void) => {
    const listener = (_event: unknown, value: import('../domain/desktop-update-preference').DesktopUpdateStatus) => callback(value);
    ipcRenderer.on('host:desktop-update-state', listener);
    return () => ipcRenderer.removeListener('host:desktop-update-state', listener);
  },
  cycleAccentColor: () => ipcRenderer.invoke('host:cycle-accent-color'),
  runPreferenceAction: (action: import('../domain/app-action').PreferenceAction) => ipcRenderer.invoke('host:preference-action', action),
  revealConfigFile: (kind: 'settings' | 'shortcuts' | 'log') => ipcRenderer.invoke('host:reveal-config-file', kind),
  chooseDisplayLogo: () => ipcRenderer.invoke('host:choose-display-logo'),
  chooseLyricBackdrop: () => ipcRenderer.invoke('host:choose-lyric-backdrop'),
  clearDisplayLogo: () => ipcRenderer.invoke('host:clear-display-logo'),
  getDisplayLogo: () => ipcRenderer.invoke('host:get-display-logo'),
  onDisplayLogo: (callback: (logo: string | null) => void) => {
    const listener = (_event: unknown, logo: string | null) => callback(logo);
    ipcRenderer.on('host:display-logo', listener);
    return () => ipcRenderer.removeListener('host:display-logo', listener);
  },
  remote: {
    status: () => ipcRenderer.invoke('host:remote-status'),
    subscribe: (callback: (value: unknown) => void) => {
      const listener = (_event: unknown, value: unknown) => callback(value);
      ipcRenderer.on('host:remote-status', listener);
      return () => ipcRenderer.removeListener('host:remote-status', listener);
    },
    chooseCertificate: () => ipcRenderer.invoke('host:remote-choose-certificate'),
    choosePrivateKey: () => ipcRenderer.invoke('host:remote-choose-key'),
    openLan: (input: unknown) => ipcRenderer.invoke('host:remote-open-lan', input),
    closeRoom: () => ipcRenderer.invoke('host:remote-close'),
    createInvitation: (ttl: number) => ipcRenderer.invoke('host:remote-invite', ttl),
    revokeInvitations: () => ipcRenderer.invoke('host:remote-revoke-invites'),
    revokeGuest: (singerId: string) => ipcRenderer.invoke('host:remote-revoke-guest', singerId)
  },
  internetSessions: {
    startScreen: () => ipcRenderer.invoke('host:internet-screen-start'),
    stopScreen: () => ipcRenderer.invoke('host:internet-screen-stop'),
    copyScreenLink: () => ipcRenderer.invoke('host:internet-screen-copy'),
    status:()=>ipcRenderer.invoke('host:internet-status'),
    start:(input:unknown)=>ipcRenderer.invoke('host:internet-start',input),
    toggle:()=>ipcRenderer.invoke('host:internet-toggle'),
    resume:()=>ipcRenderer.invoke('host:internet-resume'),
    chooseConnectionFile: () => ipcRenderer.invoke('host:internet-choose-connection'),
    stop:()=>ipcRenderer.invoke('host:internet-stop'),
    copyLink:()=>ipcRenderer.invoke('host:internet-copy'),
    openShareLink: () => ipcRenderer.invoke('host:internet-open-share'),
    useCoHostLink: (action: 'open' | 'copy') => ipcRenderer.invoke('host:internet-cohost-link', action),
    openShareMenu: (source: 'mouse' | 'keyboard') => ipcRenderer.invoke('host:internet-share-menu', source),
    revokeGuest:(id:string)=>ipcRenderer.invoke('host:internet-revoke',id),
    changeCoHost:(input:unknown)=>ipcRenderer.invoke('host:internet-cohost',input),
    subscribe:(callback:(value:unknown)=>void)=>{const listener=(_event:unknown,value:unknown)=>callback(value);ipcRenderer.on('host:internet-state',listener);return()=>ipcRenderer.removeListener('host:internet-state',listener);},
  },
  setBumperVolume: (volume: number) => ipcRenderer.invoke('host:set-bumper-volume', volume),
  getBumpers: () => ipcRenderer.invoke('host:get-bumpers'),
  addBumpers: () => ipcRenderer.invoke('host:add-bumpers'),
  removeBumper: (id: string) => ipcRenderer.invoke('host:remove-bumper', id),
  startBumper: (id: string) => ipcRenderer.invoke('host:start-bumper', id),
  stopBumper: () => ipcRenderer.invoke('host:stop-bumper'),
  onBumperState: (callback: (state: unknown) => void) => {
    const listener = (_event: unknown, state: unknown) => callback(state);
    ipcRenderer.on('host:bumper-state', listener);
    return () => ipcRenderer.removeListener('host:bumper-state', listener);
  },
  subscribe: (callback: (state: unknown) => void) => {
    const listener = (_event: unknown, state: unknown) => callback(state);
    ipcRenderer.on('host:state', listener);
    return () => ipcRenderer.removeListener('host:state', listener);
  },
  onFocusSearch: (callback: () => void) => {
    const listener = () => callback();
    ipcRenderer.on('host:focus-search', listener);
    return () => ipcRenderer.removeListener('host:focus-search', listener);
  },
  importFiles: (kind?: ImportSelection | 'choose') => ipcRenderer.invoke('host:import', kind),
  cdg: {
    status: () => ipcRenderer.invoke('host:cdg-status'),
    start: () => ipcRenderer.invoke('host:cdg-import'),
    cancel: (id: string) => ipcRenderer.invoke('host:cdg-cancel', id),
  },
  imports: {
    status: () => ipcRenderer.invoke('host:import-status'),
    subscribe: (callback: (value: unknown) => void) => {
      const listener = (_event: unknown, value: unknown) => callback(value);
      ipcRenderer.on('host:import-progress', listener);
      return () => ipcRenderer.removeListener('host:import-progress', listener);
    },
    cancel: (jobId: string) => ipcRenderer.invoke('host:import-cancel', jobId),
    results: (jobId: string, offset: number, limit: number) => ipcRenderer.invoke('host:import-results', jobId, offset, limit)
  },
  getMissingSongReviews: () => ipcRenderer.invoke('host:get-missing-song-reviews'),
  setMissingSongStatus: (id: string, expected: unknown, next: unknown) => ipcRenderer.invoke('host:set-missing-song-status', id, expected, next),
  onMissingSongReviews: (callback: (value: unknown) => void) => {
    const listener = (_event: unknown, value: unknown) => callback(value);
    ipcRenderer.on('host:missing-song-reviews', listener);
    return () => ipcRenderer.removeListener('host:missing-song-reviews', listener);
  },
  getMissingSongRequests: () => ipcRenderer.invoke('host:get-missing-song-requests'),
  onMissingSongRequests: (callback: (value: unknown) => void) => {
    const listener = (_event: unknown, value: unknown) => callback(value);
    ipcRenderer.on('host:missing-song-requests', listener);
    return () => ipcRenderer.removeListener('host:missing-song-requests', listener);
  },
  addMissingSongRequest: (request: unknown) => ipcRenderer.invoke('host:add-missing-song-request', request),
  command: (command: unknown) => ipcRenderer.invoke('host:command', command),
  toggleDisplay: () => ipcRenderer.invoke('host:toggle-display'),
  queueDisplay: {
    status: () => ipcRenderer.invoke('host:queue-display-status'),
    command: (action: unknown) => ipcRenderer.invoke('host:queue-display-command', action),
    onStatus: (callback: (value: unknown) => void) => {
      const listener = (_event: Electron.IpcRendererEvent, status: unknown) => callback(status);
      ipcRenderer.on('host:queue-display-status', listener);
      return () => ipcRenderer.removeListener('host:queue-display-status', listener);
    },
  },
  toggleDisplayFullscreen: () => ipcRenderer.invoke('host:toggle-display-fullscreen'),
  openDisplay: () => ipcRenderer.invoke('host:open-display')
});

contextBridge.exposeInMainWorld('tpvDisplay', {
  ready: () => ipcRenderer.send('display:ready'),
  onQueuePage: (callback: (direction: -1 | 1) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, direction: -1 | 1) => callback(direction);
    ipcRenderer.on('display:queue-page', listener);
    return () => ipcRenderer.removeListener('display:queue-page', listener);
  },
  onOutputRecovery: (callback: (value: unknown) => void) => {
    const listener = (_event: unknown, value: unknown) => callback(value);
    ipcRenderer.on('display:output-recovery', listener);
    return () => ipcRenderer.removeListener('display:output-recovery', listener);
  },
  onSeek: (callback: (value: unknown) => void) => {
    const listener = (_event: unknown, value: unknown) => callback(value);
    ipcRenderer.on('display:seek', listener);
    return () => ipcRenderer.removeListener('display:seek', listener);
  },
  shortcut: (action: string, generation?: string) => ipcRenderer.send('display:shortcut', action, generation),
  mediaSession: (action: string, generation: string) => ipcRenderer.send('display:media-session', action, generation),
  event: (event: unknown) => ipcRenderer.send('display:event', event),
  bumperAck: (value: unknown) => ipcRenderer.send('display:bumper-ack', value),
  bumperEvent: (value: unknown) => ipcRenderer.send('display:bumper-event', value),
  applauseResult: (value: unknown) => ipcRenderer.send('display:applause-result', value),
  photoResult: (value: unknown) => ipcRenderer.send('display:photo-result', value),
  photoCleared: (id: string) => ipcRenderer.send('display:photo-cleared', id),
  onPhotoClear: (callback: (id: string) => void) => {
    const listener = (_event: unknown, id: string) => callback(id);
    ipcRenderer.on('display:photo-clear', listener);
    return () => ipcRenderer.removeListener('display:photo-clear', listener);
  },
  onPhoto: (callback: (request: unknown) => void) => {
    const listener = (_event: unknown, request: unknown) => callback(request);
    ipcRenderer.on('display:photo', listener);
    return () => ipcRenderer.removeListener('display:photo', listener);
  },
  onApplause: (callback: (request: unknown) => void) => {
    const listener = (_event: unknown, request: unknown) => callback(request);
    ipcRenderer.on('display:applause', listener);
    return () => ipcRenderer.removeListener('display:applause', listener);
  },
  onApplauseCommitted: (callback: () => void) => {
    const listener = () => callback();
    ipcRenderer.on('display:applause-committed', listener);
    return () => ipcRenderer.removeListener('display:applause-committed', listener);
  },
  onBumperCommand: (callback: (request: unknown) => void) => {
    const listener = (_event: unknown, request: unknown) => callback(request);
    ipcRenderer.on('display:bumper-command', listener);
    return () => ipcRenderer.removeListener('display:bumper-command', listener);
  },
  subscribe: (callback: (state: unknown) => void) => {
    const listener = (_event: unknown, state: unknown) => callback(state);
    ipcRenderer.on('display:state', listener);
    return () => ipcRenderer.removeListener('display:state', listener);
  }
});
