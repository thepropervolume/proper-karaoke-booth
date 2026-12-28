import { BackgroundAlertsControl, useBackgroundAlerts } from './BackgroundAlertsControl';
import React, { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { flushSync } from 'react-dom';
import { Capacitor } from '@capacitor/core';
import { IonButton, IonIcon, IonItem, IonLabel, IonList, IonNote, IonToggle } from '@ionic/react';
import { addOutline, albumsOutline, chevronBackOutline, chevronDownOutline, chevronForwardOutline, closeCircle, createOutline,
  ellipsisHorizontal, imagesOutline, listOutline, logInOutline, logOutOutline, musicalNotesOutline, notificationsOutline, openOutline, personOutline, pulseOutline,
  playCircleOutline, refreshOutline, searchOutline, serverOutline, shieldOutline, starOutline, timeOutline, wifiOutline } from 'ionicons/icons';
import { version as appVersion } from '../../package.json';
import type { SourceId } from '../domain/settings';
import { prepareGuestCatalogQuery } from '../domain/guest-catalog-search';
import { isSubscribedCatalogSource } from '../domain/guest-sources';
import type { GuestNowPlaying, GuestRotationEntry } from '../domain/guest-stage';
import { exactReferenceSong, referenceSongChoices } from './song-reference';
import { SingerProfileName, SingerProfileNames, type OpenSingerProfile } from '../remote/SingerProfileName';
import { SingerSongOfferComposer, SingerSongOffers } from '../remote/SingerSongOffers';
import { SingerRoomModeration, type SingerOfferReport } from '../remote/SingerRoomModeration';
import { roomRulesUrl, SingerRoomRulesAgreement } from '../remote/SingerRoomRules';
import { canSubmitGuestPhoto, SingerClient, type GuestView, type Song } from '../remote/client';
import { ROOM_RULES_VERSION } from '../domain/room-rules';
import { InternetSessionEnded, SHOW_UNAVAILABLE_MESSAGE, internetGuestTransport, lookupInternetSingerRoom } from '../remote/internet-transport';
import { mobileFetch, MOBILE_ORIGIN } from './api';
import { clearDeletedSongbook, useAccountSongbook } from './useAccountSongbook';
import { getPerformances, putPerformances } from './singer-performance-history';
import { useGuestSongbook } from './useGuestSongbook';
import { usePublicProfileSafety } from './usePublicProfileSafety';
import { clearSpotifyDisconnectIntent, SpotifyArtistsControl } from './SpotifyArtistsControl';
import { FavoriteArtists, PlaylistSharing, PublicProfileSettings, PublicSingerPage, SongbookDiscovery, SongbookSyncBanner,
  parsePublicProfileLink, type PublicProfileLink } from './SingerCommunity';
import { findSongPreference, type SongbookOperation } from './songbook-operations';
import type { SingerSongbook } from '../domain/singer-songbook';
import { cohostUnavailable, type ConnectCohost } from './cohost-connection';
import { RoomEmailSharing } from './RoomEmailSharing';
import { createRoomCohostConnection } from './room-cohost-connection';
import { canShowRoomCatalogSource, hasRoomCatalogSourceGrant } from './room-catalog-visibility';
import { listenForNativeAppState } from './native-room-invite';
import { CohostPlayback } from './CohostPlayback';
import { BROWSE_LABELS, BROWSE_SOURCES, SINGER_SOURCE_LABELS, browseCatalog, chooseBrowseSources, type BrowseSong,
  type BrowseSource } from './browse-catalog';
import { discoverRooms, roomSlug, type DiscoveredRoom } from './discovery';
import { SingerPhotoSubmission, SingerRoomActions, SingerRequests } from './SingerRoomActions';
import { SaveToSingerPlaylist, SingerStarButton, useSingerProfile, type SingerProfileStore } from './SingerProfilePanel';
import { SingerPlaylistTracks } from './SingerPlaylistTracks';
import { SongArtwork } from './SingerSongArtwork';
import { SingerStageArtwork } from './SingerStageArtwork';
import { SingerSearchResultRow } from './SingerSearchResultRow';
import { SingerMyTurn } from './SingerMyTurn';
import { estimatedTurnMinutes, upcomingTurn } from './singer-turn';
import { useSingerHaptics } from './singer-haptics';
import { starredPlaylist, type SingerPlaylist, type SingerPlaylistRecording } from './singer-profile';
import type { SingerSongReference } from './SingerRoomActions';
import { SingerSheet } from './SingerSheet';
import { SingerSideDrawer, useSingerDrawerSwipe } from './SingerSideDrawer';
import { SingerInviteActions, CustomSongRequestAction } from './SingerInvite';
import { SingerHistory, useSingerHistory } from './SingerHistory';
import { SingerNotificationInvitation, SingerNotificationSettings, useSingerNotifications } from './SingerNotifications';
import { SingerNotificationBadge, SingerNotificationCenter, SingerNotificationToast, useSingerInbox } from './SingerInbox';
import { playbackDeferralMessage } from '../remote/playback-deferral';
import { RoomAppBanner } from '../remote/RoomAppBanner';
import { GuestQueueManagement } from '../remote/GuestQueueManagement';
import { SingerLiveActivitySetting, useSingerLiveActivity } from './SingerLiveActivity';
import { SingerApplause, useSingerApplause } from './SingerApplause';
import { SingerAccountProfile } from './SingerProfileDetailsEditor';
import { SingerAccountDeletion } from './SingerAccountDeletion';
import { SingerVibeSetting, type SingerVibe, type SingerAppearance } from './SingerVibe';
import { SingerSettingsDisclosure } from './SingerSettingsDisclosure';
import { saveAccountName, type MobileAccount, type SignedInAccount } from './account';
import { useAndroidSingerBack, useSingerNavigation, type SingerDrawer, type SingerScreen } from './singer-navigation';
import { supportsSingerRequestAdjustments, TRACK_ADJUSTMENT_LIMITS } from '../shared/track-adjustments';
import '@fontsource/nunito-sans/latin-400.css';
import '@fontsource/nunito-sans/latin-500.css';
import '@fontsource/nunito-sans/latin-700.css';
import '@fontsource/nunito-sans/latin-800.css';
import '@fontsource/nunito-sans/latin-900.css';
import './mobile.css';
import './room-tips.css';

const tabs = [
  { id: 'room', label: 'Rooms', icon: wifiOutline },
  { id: 'playlists', label: 'My Music', icon: albumsOutline },
  { id: 'profile', label: 'Account', icon: personOutline },
  { id: 'library', label: 'Catalog', icon: searchOutline },
] as const;
type Tab = typeof tabs[number]['id'] | 'queue' | 'playback';
type Screen = SingerScreen;
export type RoomInviteRequest = { slug: string; autoJoin: boolean };
const titles: Record<Screen, string> = { library: 'Catalog', room: 'Rooms', queue: 'Queue', playlists: 'My Music',
  profile: 'Account', playing: 'Now Playing', playback: 'Playback' };
type WorkspaceProps = {
  accountSession?: SignedInAccount | null;
  connectCohost?: ConnectCohost;
  accountDashboardRequest?: number;
  accountStatus?: 'checking' | 'unavailable';
  onRetryAccount?: () => void;
  onSignIn?: () => void;
  onSignOut?: () => void | Promise<void>;
  onAccountSessionEnded?: (token: string) => void;
  onAccountUpdated?: (token: string, account: MobileAccount) => void;
  roomInvite?: RoomInviteRequest;
  webInviteSlug?: string;
  vibe?: SingerVibe;
  onVibeChange?: (value: SingerVibe) => void;
  appearance?: SingerAppearance;
  onAppearanceChange?: (value: SingerAppearance) => void;
  notificationInvitationBlocked?: boolean;
  kioskRoom?: string;
  onKioskDone?: () => void;
};
type Sheet =
  | { kind: 'song'; song: Song; browseSong?: BrowseSong; reference?: SingerPlaylistRecording; roomNumber?: number; hostEpoch?: string }
  | { kind: 'join'; slug: string; label: string; automatic?: boolean }
  | { kind: 'playlist' }
  | { kind: 'playlist-options'; playlistId: string }
  | { kind: 'public-profile'; link: PublicProfileLink }
  | { kind: 'share-playlist'; playlistId: string }
  | { kind: 'name' }
  | { kind: 'profile' }
  | { kind: 'room-rules' }
  | { kind: 'room-safety'; offer?: SingerOfferReport }
  | { kind: 'cast-photo' }
  | { kind: 'notifications' };
const boothMark = new URL('../../assets/branding/mobile/adaptive-foreground.png', import.meta.url).href;
function PlayingWave() {
  return <span className="singer-playing-wave" aria-hidden="true"><span /><span /><span /><span /><span /></span>;
}

function ConnectedMark({ playing }: { playing: boolean }) {
  return <span className={'singer-connected-mark' + (playing ? ' singer-mark-playing' : '')} aria-hidden="true">
    {playing && <PlayingWave />}
  </span>;
}

const elapsed = (seconds: number) => {
  const whole = Math.floor(seconds);
  return Math.floor(whole / 60) + ':' + String(whole % 60).padStart(2, '0');
};

const sourceKey = 'tpv-mobile-browse-sources-v1';
const roomKey = 'tpv-mobile-last-room';
const roomRulesConsentKey = 'tpv-mobile-room-rules-consent';
const firstRoomTipKey = 'tpv-mobile-room-tip-v1';
const roomMenuTip = 'Tap the microphone in the header to open Room & Account.';

function savedValue(key: string): string | null {
  try { return localStorage.getItem(key); } catch { return null; }
}

function saveValue(key: string, value: string): void {
  try { localStorage.setItem(key, value); } catch { /* Browsing still works without storage. */ }
}

async function accountRoomKey(email: string): Promise<string> {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(email.trim().toLowerCase()));
  return roomKey + ':' + Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('');
}

function loadSources(): BrowseSource[] {
  try {
    const value: unknown = JSON.parse(savedValue(sourceKey) ?? 'null');
    if (Array.isArray(value)) {
      const sources = chooseBrowseSources(value);
      // Older builds copied a joined host's providers to public preferences.
      if (!value.length || sources.length) return sources;
    }
  } catch { /* New profiles default to the catalog we can always offer. */ }
  return ['karaokenerds'];
}

function lanLink(input: string): string | null {
  try {
    const link = new URL(input.trim());
    const privateHost = /^(?:10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.|169\.254\.)\d+(?:\.\d+){1,2}$/.test(link.hostname) ||
      /^[a-z0-9][a-z0-9.-]*\.local$/i.test(link.hostname) || /^\[(?:f[cd]|fe[89ab])[a-f0-9:]+\]$/i.test(link.hostname);
    if (link.protocol !== 'https:' || !privateHost || link.username || link.password || link.search ||
      link.pathname !== '/singer/' || !/^#invite=[A-Za-z0-9_-]{43}$/.test(link.hash)) return null;
    return link.href;
  } catch { return null; }
}

type CurrentRoom = { slug: string; client: SingerClient; number: number; id: string; generation: string };
type Results = { items: BrowseSong[]; next: string | null; status: 'loading' | 'ready' | 'error'; order?: 'recent' | 'title' };
const noBrowsePages: Partial<Record<BrowseSource, Results>> = {};

function useBrowseResults(sources: BrowseSource[], query: string, active: boolean, browsing: boolean) {
  const [received, setPages] = useState<Partial<Record<BrowseSource, Results>>>(noBrowsePages);
  const [activeSearch, setActiveSearch] = useState<{ query: string; sources: BrowseSource[]; browsing: boolean }>();
  const pages = active && activeSearch?.query === query && activeSearch.sources === sources && activeSearch.browsing === browsing ? received : noBrowsePages;
  const [retry, setRetry] = useState(0);
  const current = useRef<AbortController | null>(null);
  useEffect(() => {
    setPages(noBrowsePages);
    setActiveSearch({ query, sources, browsing });
    if (!active || (!browsing && query.length < 2) || !sources.length) return;
    const controller = new AbortController();
    current.current = controller;
    const timer = setTimeout(() => {
      for (const source of sources) {
        void browseCatalog(source, query, null, controller.signal, browsing).then(page => {
          if (!controller.signal.aborted) setPages(old => ({ ...old, [source]: { items: page.items, next: page.nextCursor, status: 'ready', order: page.order } }));
        }).catch(() => {
          if (!controller.signal.aborted) setPages(old => ({ ...old, [source]: { items: [], next: null, status: 'error' } }));
        });
      }
    }, 330);
    return () => { controller.abort(); clearTimeout(timer); current.current = null; };
  }, [sources, query, active, browsing, retry]);

  function more(source: BrowseSource) {
    const page = pages[source], controller = current.current;
    if (!page?.next || page.status === 'loading' || !controller) return;
    setPages(old => ({ ...old, [source]: { ...page, status: 'loading' } }));
    void browseCatalog(source, query, page.next, controller.signal, browsing, page.order).then(result => {
      if (controller.signal.aborted) return;
      const ids = new Set(page.items.map(item => item.id));
      const items = [...page.items, ...result.items.filter(item => !ids.has(item.id))];
      setPages(old => ({ ...old, [source]: { items, next: result.nextCursor, status: 'ready', order: result.order } }));
    }).catch(() => {
      if (!controller.signal.aborted) setPages(old => ({ ...old, [source]: { ...page, status: 'error' } }));
    });
  }
  return { pages, more, retry: () => setRetry(value => value + 1) };
}

export function SingerWorkspace({
  accountSession, accountDashboardRequest, accountStatus, onRetryAccount, onSignIn, onSignOut,
  onAccountSessionEnded, onAccountUpdated, roomInvite, webInviteSlug, kioskRoom, onKioskDone,
  vibe = 'blue', onVibeChange, appearance, onAppearanceChange, notificationInvitationBlocked, connectCohost,
}: WorkspaceProps = {}) {
  const account = accountSession?.account;
  const backgroundAlerts = useBackgroundAlerts(kioskRoom ? null : accountSession);
  const accountBook = useAccountSongbook(accountSession);
  const profileSafety = usePublicProfileSafety(accountSession?.token, accountBook.receipt?.revision);
  const guestBook = useGuestSongbook();
  const book = account ? accountBook : guestBook;
  const store = useSingerProfile(undefined, accountSession, accountBook);
  const kiosk = roomSlug(kioskRoom ?? '');
  const [sheetValue, setSheetValue] = useState('');
  const [bookFeedback, setBookFeedback] = useState('');
  const [songbookFeedback, setSongbookFeedback] = useState('');
  const [adjustmentFeedback, setAdjustmentFeedback] = useState<{ text: string; failed: boolean } | null>(null);
  const [publicLink, setPublicLink] = useState(() => parsePublicProfileLink(MOBILE_ORIGIN + '/app/' + location.search));
  const directPublicView = useRef(!!publicLink);
  const publicSignInReturn = useRef<PublicProfileLink | undefined>(undefined);
  const [rulesAgreed, setRulesAgreed] = useState(false);
  const [sheetError, setSheetError] = useState('');
  const joinErrorId = useId();
  const playbackStatusId = useId();
  const unreadStatusId = useId();
  const joinFeedback = useRef<HTMLParagraphElement>(null);
  const [joinUnavailable, setJoinUnavailable] = useState(false);
  const [roomTipSeen, setRoomTipSeen] = useState(() => savedValue(firstRoomTipKey) === 'yes');
  const roomActionButton = useRef<HTMLButtonElement>(null);
  const previousAccount = useRef(account?.email);
  const handledInvite = useRef<RoomInviteRequest | undefined>(undefined);
  const automaticJoins = useRef(new WeakSet<Sheet>());
  const [requestKey, setRequestKey] = useState<number>();
  const [requestTempo, setRequestTempo] = useState<number>();
  const [saving, setSaving] = useState(false);
  const lastPlaylist = useRef<string | null>(null);
  const dashboardSeen = useRef(0);
  const { route, navigate, goBack, canGoBack } = useSingerNavigation<Sheet>(() => null, !!kiosk, destination => {
    if (destination.tab === 'playlists') lastPlaylist.current = destination.playlist;
    setSheetValue(destination.sheet?.kind === 'name' ? connectName : '');
    setRulesAgreed(false);
    setSheetError('');
    setJoinUnavailable(false);
  });
  const { tab, playlist, sheet, drawer } = route;
  const notificationOpener = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (sheet || drawer || !notificationOpener.current) return;
    const opener = notificationOpener.current;
    notificationOpener.current = null;
    const frame = requestAnimationFrame(() => {
      const target = opener.isConnected ? opener : roomActionButton.current;
      (target?.shadowRoot?.querySelector<HTMLElement>('button') ?? target)?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [sheet, drawer]);
  const activeTab = useRef(tab);
  activeTab.current = tab;
  useEffect(() => { setRequestKey(undefined); setRequestTempo(undefined); setSongbookFeedback(''); setAdjustmentFeedback(null); }, [sheet]);
  const activeSheet = useRef(sheet);
  activeSheet.current = sheet;
  const scrollOffsets = useRef(new Map<string, number>());
  const scrollKey = sheet?.kind === 'song' ? null : tab === 'playlists' && playlist ? 'playlist:' + playlist : tab;
  const songOpener = useRef<HTMLButtonElement | null>(null);
  const songHeading = useRef<HTMLHeadingElement>(null);
  const [referenceLookup, setReferenceLookup] = useState<{ sheet: Sheet; client: SingerClient; scope: string; status: 'loading' | 'ready' | 'error';
    songs: Song[]; nextOffset: number | null; selectedId?: string }>();
  const [referenceRetry, setReferenceRetry] = useState(0);
  const [pendingSong, setPendingSong] = useState<SingerPlaylistRecording | null>(null);
  const roomBox = useRef<HTMLInputElement>(null);
  const searchBox = useRef<HTMLInputElement>(null);
  const searchStatusRef = useRef<HTMLParagraphElement>(null);
  const [query, setQuery] = useState('');
  const [browseLibrary, setBrowseLibrary] = useState<'host' | 'karaokenerds' | null>(null);
  const normalizedQuery = prepareGuestCatalogQuery(query);
  const queryReady = normalizedQuery.length >= 2;
  const [{ online, reconnectedAt }, setNetwork] = useState(() => ({ online: navigator.onLine, reconnectedAt: 0 }));
  const [recentSearches, setRecentSearches] = useState<string[]>([]);
  const [sources, setSources] = useState(loadSources);
  const [sourceFilter, setSourceFilter] = useState<SourceId | 'all'>('all');
  const [lastRoom, setLastRoom] = useState(() => roomSlug(savedValue(roomKey) ?? '') ?? '');
  const [roomInput, setRoomInput] = useState('');
  const [roomName, setRoomName] = useState('');
  const [name, setName] = useState<string | null>(null);
  const [nearby, setNearby] = useState<DiscoveredRoom[]>([]);
  const [accountRoom, setAccountRoom] = useState<{ email: string; slug: string } | null>(null);
  const [room, setRoom] = useState<CurrentRoom | null>(null);
  const [guest, setGuest] = useState<GuestView | null>(null);
  const [retainedActivityRoom, setRetainedActivityRoom] = useState<number>();
  const switchingTo = useRef<CurrentRoom | null>(null);
  const [switchView, setSwitchView] = useState<GuestView | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [notice, setNotice] = useState('');
  const connection = useRef(0), workspace = useRef<HTMLElement>(null);
  const requestNames = useRef(new Map<string, Song>());
  const joined = !!room && !!guest?.joined;
  const joinView = sheet?.kind === 'join' && joined && room.slug !== sheet.slug
    ? switchingTo.current?.slug === sheet.slug ? switchView : null
    : guest;
  const cohostRoom = joined && !kiosk ? room : null;
  const cohost = useMemo(() => {
    if (!cohostRoom) return undefined;
    if (connectCohost) return connectCohost({
      id: cohostRoom.id, slug: cohostRoom.slug, generation: cohostRoom.generation,
    });
    return createRoomCohostConnection(cohostRoom.client, accountSession?.token);
  }, [cohostRoom, connectCohost, accountSession?.token]);
  const subscribeCohost = useCallback((listener: () => void) => cohost ? cohost.subscribe(listener) : () => {}, [cohost]);
  const cohostState = useSyncExternalStore(subscribeCohost, () => cohost?.getState() ?? cohostUnavailable);
  const cohostEnabled = cohostState.kind !== 'unavailable' && !cohostState.snapshot.queueOnly;
  const cohostPreviouslyEnabled = useRef(false);

  useLayoutEffect(() => {
    if (tab === 'playback' && !cohostEnabled) {
      navigate({ tab: joined ? 'queue' : 'room', playlist: null, sheet: null }, true);
      if (joined && cohostPreviouslyEnabled.current) {
        setNotice('Co-host access ended.');
        document.getElementById('singer-tab-queue')?.focus();
      }
    }
    cohostPreviouslyEnabled.current = cohostEnabled;
  }, [tab, joined, cohostEnabled, navigate]);

  useEffect(() => {
    if (!joined && tab === 'queue') navigate({ tab: 'room', playlist: null, sheet: null }, true);
  }, [joined, tab, navigate]);
  // After the network returns, wait for a fresh snapshot from this host.
  const hostSnapshotCurrent = online && (guest?.lastReadStartedAt ?? guest?.lastUpdatedAt ?? 0) >= reconnectedAt;
  const roomLive = joined && guest?.connection === 'live' && hostSnapshotCurrent;
  const pollLive = useRef(roomLive);
  pollLive.current = roomLive;
  const confirmedView = (view: GuestView): GuestView => roomLive ? view : { ...view, connection: 'stale' };
  const snapshot = guest?.snapshot, singerId = snapshot?.singerId;
  const playbackDeferrals = roomLive ? snapshot?.stage?.playbackDeferrals?.length ?? 0 : 0;
  const roomRules = snapshot?.roomRules;
  const roomTipVisible = !roomTipSeen && !kiosk && roomLive && roomRules?.acceptedAt !== null && !sheet && !drawer &&
    !notificationInvitationBlocked && !connecting && (tab === 'room' || tab === 'library' || tab === 'queue');
  const incomingOffers = guest?.songOffers?.offers.filter(offer => offer.direction === 'incoming') ?? [];
  const inbox = useSingerInbox({
    ownerKey: accountBook.receipt?.ownerKey, accountToken: accountSession?.token, accountPresent: !!accountSession,
    joined, roomKey: room ? room.id + ':' + room.generation : undefined, snapshot: roomLive ? snapshot : null,
    offers: roomLive ? guest?.songOffers : null, enabled: !kiosk, systemMessage: notice,
  });
  const notifications = useSingerNotifications({
    onNotice: inbox.capture,
    snapshot: roomLive ? snapshot : null, nearby, joined, enabled: !kiosk, favoriteRooms: book.data.favoriteRooms,
    invitationBlocked: notificationInvitationBlocked || !!sheet || !!drawer || connecting || roomTipVisible ||
      roomRules?.acceptedAt === null ||
      (tab !== 'room' && tab !== 'library' && !(roomLive && tab === 'queue')),
  });
  const pendingHistoryScope = account && accountBook.tokenProof ? 'pending-' + accountBook.tokenProof : '';
  const historyScope = accountBook.receipt?.ownerKey ? 'account-' + accountBook.receipt.ownerKey : pendingHistoryScope;
  const deviceHistory = useSingerHistory(kiosk || account && !historyScope ? null : snapshot, requestNames.current, kiosk ? '' : historyScope, room?.id);
  const legacyHistory = useMemo(() => account ? getPerformances(account.email) : [], [account?.email]);
  const pendingHistory = useMemo(() => historyScope !== pendingHistoryScope && pendingHistoryScope ? getPerformances(pendingHistoryScope) : [],
    [historyScope, pendingHistoryScope]);
  const accountHistory = useMemo(() => {
    const combined = new Map(accountBook.data.history.map(item => [item.key, item]));
    for (const item of [...pendingHistory, ...deviceHistory]) if (!combined.has(item.key)) combined.set(item.key, item);
    return [...combined.values()].sort((a, b) => b.observedAt - a.observedAt).slice(0, 200);
  }, [accountBook.data.history, deviceHistory, pendingHistory]);
  const history = account ? accountHistory : deviceHistory;
  const historySyncing = useRef('');
  const historyKeys = account ? accountBook.data.history.map(item => item.key).join('|') : '';
  useEffect(() => {
    if (!account || !accountBook.ready || !accountBook.receipt) return;
    const known = new Set(accountBook.data.history.map(item => item.key));
    const oldest = accountBook.data.history.length >= 200 ? Math.min(...accountBook.data.history.map(item => item.observedAt)) : 0;
    const missing = accountHistory.filter(item => !known.has(item.key) && item.observedAt >= oldest);
    if (!missing.length) { historySyncing.current = ''; return; }
    const identity = account.email + ':' + historyScope + ':' + missing.map(item => item.key).join('|');
    if (historySyncing.current === identity) return;
    historySyncing.current = identity;
    void accountBook.apply({ type: 'history', entries: missing }).catch(error => { historySyncing.current = ''; setBookFeedback(error.message); });
  }, [account?.email, accountBook.ready, accountBook.receipt, accountHistory, historyKeys, historyScope]);
  const visibleBook: SingerSongbook = { ...book.data, playlists: store.profile.playlists, history: [...history] };
  const connectName = account ? account.name : name ?? store.profile.displayName;
  const rememberedJoinRules = sheet?.kind === 'join' && remembersRoomRules(sheetValue);
  const canBrowseKaraokeNerds = !kiosk && sources.includes('karaokenerds') &&
    (!joined || guest?.snapshot?.sources?.includes('karaokenerds') === true);
  const browsingHost = joined && browseLibrary === 'host';
  const roomSearchSource = queryReady && snapshot?.catalogSourceFilter && sourceFilter !== 'all' &&
    hasRoomCatalogSourceGrant(sourceFilter, guest) ? sourceFilter : undefined;
  const browsingKaraokeNerds = canBrowseKaraokeNerds && browseLibrary === 'karaokenerds';
  const browse = useBrowseResults(sources, normalizedQuery, !joined || browsingKaraokeNerds, browsingKaraokeNerds);
  useEffect(() => {
    if (browseLibrary === 'karaokenerds' && !canBrowseKaraokeNerds) setBrowseLibrary(null);
  }, [browseLibrary, canBrowseKaraokeNerds]);

  useEffect(() => {
    if (!accountDashboardRequest || accountDashboardRequest === dashboardSeen.current) return;
    dashboardSeen.current = accountDashboardRequest;
    if (publicSignInReturn.current) return;
    if (tab !== 'profile' || sheet) navigate({ tab: 'profile', playlist: null, sheet: null }, !!sheet);
  }, [accountDashboardRequest, navigate, sheet, tab]);
  useEffect(() => {
    // Close the Ionic overlay during sign-in so it cannot cover the account
    // form. Restore the original shared link on success or cancellation.
    if (notificationInvitationBlocked || !publicSignInReturn.current) return;
    const link = publicSignInReturn.current;
    publicSignInReturn.current = undefined;
    navigate({ tab: 'profile', playlist: null, sheet: { kind: 'public-profile', link } });
  }, [notificationInvitationBlocked, navigate]);
  useEffect(() => {
    if (previousAccount.current === account?.email) return;
    previousAccount.current = account?.email;
    if (!joined && (room || connecting)) closeRoom();
    if (switchingTo.current || joined && connecting) {
      switchingTo.current = null;
      setSwitchView(null);
      setConnecting(false);
    }
    if (sheet?.kind === 'join') {
      setSheetValue(connectName);
      setRulesAgreed(false);
    }
    setSheetError('');
  }, [account?.email, connectName, connecting, joined, room, sheet]);
  useEffect(() => {
    if (sheetError && sheet?.kind === 'join') joinFeedback.current?.scrollIntoView({ block: 'nearest' });
  }, [sheet, sheetError]);
  useLayoutEffect(() => {
    if (workspace.current) workspace.current.scrollTop = scrollKey ? scrollOffsets.current.get(scrollKey) ?? 0 : 0;
  }, [scrollKey]);
  useLayoutEffect(() => {
    if (sheet?.kind === 'song') {
      songHeading.current?.focus({ preventScroll: true });
    } else if (songOpener.current) {
      const opener = songOpener.current;
      songOpener.current = null;
      if (!sheet) {
        const restored = opener.isConnected ? opener : opener.id ? document.getElementById(opener.id) : null;
        const destination = restored ?? workspace.current?.querySelector<HTMLElement>('h1');
        if (destination) {
          if (destination.tagName === 'H1') destination.tabIndex = -1;
          destination.focus({ preventScroll: true });
        }
      }
    }
  }, [sheet, tab]);
  useEffect(() => {
    const connectionChanged = () => {
      const connected = navigator.onLine;
      const then = Date.now();
      setNetwork(previous => previous.online === connected ? previous :
        { online: connected, reconnectedAt: connected ? then : previous.reconnectedAt });
    };
    window.addEventListener('online', connectionChanged);
    window.addEventListener('offline', connectionChanged);
    return () => {
      window.removeEventListener('online', connectionChanged);
      window.removeEventListener('offline', connectionChanged);
    };
  }, []);
  useEffect(() => {
    if (kiosk || joined || query.trim().length < 2 || !Object.values(browse.pages).some(page => page?.items.length)) return;
    const term = query.trim();
    setRecentSearches(old => old[0] === term ? old : [term, ...old.filter(item => item !== term)].slice(0, 5));
  }, [browse.pages, joined, kiosk, query]);
  useEffect(() => {
    if (joined || kiosk) { setNearby([]); return; }
    const controller = new AbortController();
    const scan = () => void discoverRooms(controller.signal).then(found => {
      if (!controller.signal.aborted) setNearby(found);
    }).catch(() => { if (!controller.signal.aborted) setNearby([]); });
    scan();
    const timer = setInterval(scan, 30_000);
    return () => { controller.abort(); clearInterval(timer); };
  }, [joined, kiosk]);
  useEffect(() => {
    const email = account?.email;
    setAccountRoom(null);
    if (!email || joined || kiosk) return;
    let active = true;
    void accountRoomKey(email).then(async key => {
      const saved = JSON.parse(savedValue(key) ?? 'null');
      const slug = typeof saved?.slug === 'string' ? roomSlug(saved.slug) : null;
      if (!slug || !active) return;
      const live = await lookupInternetSingerRoom(slug, mobileFetch);
      if (active && live.online && live.roomId === saved.id && live.generation === saved.generation) setAccountRoom({ email, slug });
    }).catch(() => {});
    return () => { active = false; };
  }, [account?.email, joined, kiosk, lastRoom]);

  useEffect(() => {
    if (!room || !joined || !singerId) return;
    const listen = (view: GuestView) => updateRoom(room.number, view);
    if (!queryReady && !browsingHost) {
      room.client.clearSearch(listen);
      return;
    }
    const text = queryReady ? normalizedQuery : '';
    const current = room.client.state();
    const sameSearch = (current.catalogQuery ?? '') === text && current.catalogSource === roomSearchSource;
    if (!roomLive) {
      if (!sameSearch) room.client.clearSearch(listen);
      return;
    }
    // The client's foreground refresh restores the current page depth. Search
    // again only when the singer actually changes text or the negotiated source.
    if (!sameSearch) void room.client.search(text, listen, roomSearchSource);
  }, [room, joined, singerId, queryReady, normalizedQuery, browsingHost, roomSearchSource, roomLive]);

  useEffect(() => {
    if (!room || !joined) return;
    let lastRefresh = 0;
    let inactiveSince: number | undefined;
    let nativeActive: boolean | undefined;
    let holdingActivity = false;
    let activityEpoch = 0;
    let disposed = false;
    const inForeground = () => nativeActive ?? !document.hidden;
    const holdActivity = () => {
      if (!pollLive.current && !holdingActivity) return;
      holdingActivity = true;
      activityEpoch++;
      setRetainedActivityRoom(room.number);
    };
    const releaseActivity = () => {
      if (!holdingActivity || disposed) return;
      holdingActivity = false;
      activityEpoch++;
      setRetainedActivityRoom(previous => previous === room.number ? undefined : previous);
    };
    const requireFresh = () => room.client.requireFreshSnapshot(view => updateRoom(room.number, view));
    const refresh = (wake = false, settleActivity = false) => {
      if (!inForeground() || inactiveSince !== undefined) return;
      if (!navigator.onLine && nativeActive !== true) { if (settleActivity) releaseActivity(); return; }
      const startedAt = Date.now();
      const epoch = activityEpoch;
      lastRefresh = startedAt;
      if (navigator.onLine) setNetwork(previous => previous.online ? previous : { online: true, reconnectedAt: startedAt });
      void room.client.refresh(view => {
        updateRoom(room.number, view);
        if (inForeground() && epoch === activityEpoch && view.connection === 'live' &&
            (view.lastReadStartedAt ?? 0) >= startedAt) releaseActivity();
        // Native HTTP may be reachable before the WebView delivers its online event.
        if (connection.current === room.number && nativeActive === true && view.connection === 'live' &&
            (view.lastReadStartedAt ?? 0) >= startedAt) {
          setNetwork(previous => previous.online ? previous : { online: true, reconnectedAt: startedAt });
        }
      }, { wake }).finally(() => {
        // An actual foreground revalidation failure clears the activity. An
        // overlapping timer read or another suspension cannot settle this hold.
        if (settleActivity && inForeground() && epoch === activityEpoch) releaseActivity();
      });
    };
    const active = () => {
      if (!inForeground()) return;
      const now = Date.now();
      const needsRefresh = inactiveSince !== undefined || now - lastRefresh >= 20_000;
      if (needsRefresh) { holdActivity(); requireFresh(); }
      const connected = navigator.onLine;
      setNetwork(previous => {
        if (connected && (needsRefresh || !previous.online)) return { online: true, reconnectedAt: now };
        if (connected !== previous.online) return { ...previous, online: connected };
        return previous;
      });
      inactiveSince = undefined;
      // Native foreground, pageshow and visibility events can arrive together.
      if (needsRefresh || now - lastRefresh >= 1_000) refresh(true, needsRefresh);
    };
    const inactive = () => {
      if (inactiveSince !== undefined) return;
      inactiveSince = Date.now();
      // Fencing the guest session during suspension must not dismiss its last
      // confirmed lock-screen status. The OS expires/marks that snapshot stale.
      holdActivity();
      requireFresh();
    };
    const visibilityChanged = () => {
      if (nativeActive === undefined) {
        if (document.hidden) inactive();
        else active();
      }
    };
    const pageHidden = () => { if (nativeActive === undefined) inactive(); };
    const networkReturned = () => { if (holdingActivity) holdActivity(); requireFresh(); refresh(true, holdingActivity); };
    const networkLost = () => { releaseActivity(); requireFresh(); };
    const unsubscribeNative = listenForNativeAppState(isActive => {
      nativeActive = isActive;
      if (isActive) active();
      else inactive();
    });
    refresh();
    const timer = setInterval(() => {
      const current = activeTab.current;
      const interval = !pollLive.current ? 3_000 : current === 'playing' ? 5_000 : current === 'queue' ? 10_000 : 15_000;
      if (Date.now() - lastRefresh >= interval) refresh();
    }, 1_000);
    document.addEventListener('visibilitychange', visibilityChanged);
    window.addEventListener('pagehide', pageHidden);
    window.addEventListener('pageshow', active);
    window.addEventListener('online', networkReturned);
    window.addEventListener('offline', networkLost);
    return () => {
      disposed = true;
      unsubscribeNative();
      clearInterval(timer);
      document.removeEventListener('visibilitychange', visibilityChanged);
      window.removeEventListener('pagehide', pageHidden);
      window.removeEventListener('pageshow', active);
      window.removeEventListener('online', networkReturned);
      window.removeEventListener('offline', networkLost);
    };
  }, [room, joined]);

  function updateRoom(number: number, view: GuestView) {
    if (connection.current !== number) return;
    setGuest(view);
    for (const song of [...(view.snapshot?.catalog ?? []), ...view.songs]) requestNames.current.set(song.id, song);
    while (requestNames.current.size > 500) {
      const oldest = requestNames.current.keys().next().value;
      if (oldest === undefined) break;
      requestNames.current.delete(oldest);
    }
  }

  function closeRoom(message = '') {
    ++connection.current;
    switchingTo.current = null;
    setSwitchView(null);
    requestNames.current.clear();
    setBrowseLibrary(null);
    setQuery('');
    setSourceFilter('all');
    scrollOffsets.current.delete('library');
    setRoom(null);
    setGuest(null);
    setConnecting(false);
    setNotice(message);
  }

  function changeTab(value: Screen, focus = false) {
    if (value === 'playback' && !cohostEnabled) return;
    if (value === tab && !sheet && !drawer) {
      if (focus && value === 'library') {
        workspace.current?.scrollTo(0, 0);
        searchBox.current?.focus();
      }
      return;
    }
    const next = { tab: value, playlist: value === 'playlists' ? lastPlaylist.current : null, sheet: null };
    if (focus) {
      // Attach and focus during the tap so WebKit may open the software keyboard.
      flushSync(() => navigate(next, !!sheet || !!drawer));
      if (value === 'library') searchBox.current?.focus();
      if (value === 'room') roomBox.current?.focus();
    } else navigate(next, !!sheet || !!drawer);
    setNotice('');
  }

  function openPlaylist(id: string) {
    lastPlaylist.current = id;
    navigate({ tab: 'playlists', playlist: id, sheet: null });
  }

  function openSheet(next: Sheet, value = '', screen = tab) {
    setSheetError('');
    setJoinUnavailable(false);
    setSheetValue(value);
    setRulesAgreed(false);
    navigate({ tab: screen, playlist: screen === 'playlists' ? playlist : null, sheet: next }, !!sheet || !!drawer);
  }

  function openDrawer(side: SingerDrawer) {
    if (kiosk || connecting || saving || drawer || sheet && sheet.kind !== 'song' || side === 'queue' && tab === 'queue' && !sheet) return;
    if (document.activeElement?.matches('input,textarea,[contenteditable="true"]') && document.activeElement instanceof HTMLElement)
      document.activeElement.blur();
    if (roomTipVisible && side === 'menu') dismissRoomTip();
    navigate({ ...route, drawer: side });
  }

  function closeDrawer() {
    goBack({ ...route, drawer: undefined });
  }

  function openNowPlaying() {
    if (tab === 'playing' && !sheet) { if (drawer) closeDrawer(); return; }
    navigate({ tab: 'playing', playlist: null, sheet: null }, !!drawer);
  }

  function chooseRoom(value: string, label?: string, invitation?: RoomInviteRequest) {
    const slug = roomSlug(value);
    if (!slug) { setNotice('Enter the room code or invitation link from your host.'); return; }
    if (room?.slug !== slug && !joined) closeRoom();
    setNotice('');
    const automatic = invitation?.autoJoin === true && remembersRoomRules(connectName);
    openSheet({ kind: 'join', slug, label: label || slug, automatic },
      kiosk && !guest?.joinUncertain ? '' : connectName, invitation ? 'room' : tab);
  }

  function rulesConsent(displayName: string) {
    const owner = account ? ['account', account.email.toLowerCase()] : ['guest', displayName.trim()];
    return JSON.stringify([ROOM_RULES_VERSION, ...owner]);
  }

  function remembersRoomRules(displayName: string) {
    return !kiosk && !accountStatus && !!displayName.trim() && savedValue(roomRulesConsentKey) === rulesConsent(displayName);
  }

  function dismissRoomTip(focus = false) {
    setRoomTipSeen(true);
    saveValue(firstRoomTipKey, 'yes');
    if (focus) roomActionButton.current?.focus();
  }

  async function join(slug: string, label: string, displayName: string) {
    if (connecting || joined && room?.slug === slug || joinUnavailable) return;
    const value = displayName.trim();
    if (!rulesAgreed && !remembersRoomRules(value)) { setSheetError('Agree to the Room Rules to join.'); return; }
    if (!value) { setSheetError('Enter the name you want the host to use.'); return; }
    const switching = joined;
    const previous = connection.current;
    const number = room?.slug === slug ? room.number : switching ? previous + 1 : ++connection.current;
    const identity = previousAccount.current;
    let switched = false;
    const activeAttempt = () => connection.current === (switching && !switched ? previous : number) &&
      previousAccount.current === identity;
    setConnecting(true);
    setNotice('');
    setSheetError('');
    const showUnavailable = () => {
      const showInSheet = sheet?.kind === 'join' && activeSheet.current === sheet;
      if (switching && !switched) {
        if (!activeAttempt()) return;
        switchingTo.current = null;
        setSwitchView(null);
        if (showInSheet) setJoinUnavailable(true);
        else setNotice(SHOW_UNAVAILABLE_MESSAGE);
        return;
      }
      if (connection.current !== number) return;
      closeRoom(showInSheet ? '' : SHOW_UNAVAILABLE_MESSAGE);
      if (showInSheet) setJoinUnavailable(true);
    };
    try {
      let target = switching ? switchingTo.current : room;
      if (target?.slug !== slug) target = null;
      if (!target) {
        const live = await lookupInternetSingerRoom(slug, mobileFetch);
        if (!activeAttempt()) return;
        if (!live.online) throw new InternetSessionEnded();
        const client = new SingerClient(internetGuestTransport(live, { fetch: mobileFetch, rotation: true, onEnded: showUnavailable }), '');
        target = { slug, client, number, id: live.roomId, generation: live.generation };
        if (switching) {
          switchingTo.current = target;
          setSwitchView(null);
        } else {
          requestNames.current.clear();
          setRoom(target);
        }
      }
      await target.client.join(value, view => {
        if (!switching || switched) updateRoom(number, view);
        else if (activeAttempt()) setSwitchView(view);
      }, {
        accountToken: accountSession?.token, sharedDevice: !!kiosk, roomRulesVersion: ROOM_RULES_VERSION,
      });
      if (!activeAttempt()) return;
      const joinedView = target.client.state();
      if (joinedView.joined) {
        if (switching) {
          switched = true;
          connection.current = number;
          switchingTo.current = null;
          setSwitchView(null);
          requestNames.current.clear();
          setRoom(target);
          updateRoom(number, joinedView);
        }
        setQuery('');
        setBrowseLibrary(null);
        setSourceFilter('all');
        scrollOffsets.current.delete('library');
        if (!account) setName(value);
        setRoomName(label);
        if (pendingSong) setPendingSong(null);
        if (!kiosk) {
          saveValue(roomRulesConsentKey, rulesConsent(value));
          setLastRoom(slug);
          saveValue(roomKey, slug);
          if (account?.email) {
            const identifier = JSON.stringify({ slug, id: target.id, generation: target.generation });
            void accountRoomKey(account.email).then(key => saveValue(key, identifier)).catch(() => {});
          }
          if (!account && store.ready && !store.profile.displayName) void store.saveIdentity(value, store.profile.email).catch(() => {});
        }
        if (activeSheet.current === sheet) navigate({ tab: 'library', playlist: null, sheet: pendingSong ? {
          kind: 'song', song: { id: pendingSong.id ?? '', title: pendingSong.title, artist: pendingSong.artist,
            source: pendingSong.source, recordingId: pendingSong.recordingKey }, reference: pendingSong,
          roomNumber: target.number, hostEpoch: joinedView.snapshot?.hostEpoch,
        } : null }, true);
        else setNotice('Joined ' + label + '.');
      } else if (!switching || switchingTo.current === target) setSheetError(joinedView.message);
    } catch (error) {
      if (error instanceof InternetSessionEnded) showUnavailable();
      else if (activeAttempt()) setSheetError(error instanceof Error ? error.message : 'Could not connect to this room.');
    } finally {
      if (activeAttempt()) setConnecting(false);
    }
  }

  useEffect(() => {
    if (!roomInvite || handledInvite.current === roomInvite || kiosk ||
        !store.ready && !store.storageError || connecting || saving) return;
    handledInvite.current = roomInvite;
    setRoomInput(roomInvite.slug);
    if (joined && room?.slug === roomInvite.slug) {
      changeTab('queue');
      return;
    }
    chooseRoom(roomInvite.slug, undefined, roomInvite);
  }, [accountStatus, connecting, kiosk, roomInvite, saving, store.ready, store.storageError]);

  function search(value: string) {
    if (value === query) return;
    setQuery(value);
    setBrowseLibrary(null);
    scrollOffsets.current.set('library', 0);
    if (tab === 'library') workspace.current?.scrollTo(0, 0);
    // The room search effect sends only the settled, normalized query.
  }

  function toggleBrowse(library: 'host' | 'karaokenerds') {
    search('');
    setSourceFilter('all');
    setBrowseLibrary(browseLibrary === library ? null : library);
    scrollOffsets.current.set('library', 0);
    workspace.current?.scrollTo(0, 0);
  }

  function setSource(source: BrowseSource, enabled: boolean) {
    const selected = chooseBrowseSources(enabled ? [...sources, source] : sources.filter(item => item !== source));
    setSources(selected);
    saveValue(sourceKey, JSON.stringify(selected));
  }

  function saveRecording(song: Song, browseSong?: BrowseSong): SingerPlaylistRecording {
    return {
      title: song.title, artist: song.artist, source: song.source,
      recordingKey: song.recordingId, roomId: browseSong ? 'public-' + browseSong.source : room?.id, id: song.id,
    };
  }

  function openRecording(recording: SingerPlaylistRecording, opener: HTMLButtonElement) {
    songOpener.current = opener;
    searchBox.current?.blur();
    const next: Sheet = { kind: 'song', song: { title: recording.title, artist: recording.artist, source: recording.source,
      id: recording.id ?? '', recordingId: recording.recordingKey }, reference: recording,
      roomNumber: room?.number, hostEpoch: snapshot?.hostEpoch };
    if (sheet?.kind === 'public-profile') navigate({ tab, playlist, sheet: next });
    else openSheet(next);
  }

  function openReferencedSong(reference: SingerSongReference, opener: HTMLButtonElement) {
    openRecording({ title: reference.title, artist: reference.artist, source: reference.source,
      recordingKey: reference.recordingId, id: reference.id, roomId: reference.roomId ?? (reference.id ? room?.id : undefined) }, opener);
  }

  function rotationReference(row: GuestRotationEntry): SingerSongReference {
    const request = snapshot?.requests.find(item => item.id === row.ownRequestId);
    const known = request && requestNames.current.get(request.versionId);
    return { title: row.title, artist: row.artist, id: request?.versionId, source: known?.source,
      recordingId: known?.recordingId };
  }

  function openPlayingSong(playing: GuestNowPlaying, opener: HTMLButtonElement) {
    openReferencedSong({ title: playing.title, artist: playing.artist, id: playing.versionId,
      source: playing.source, recordingId: playing.recordingId }, opener);
  }

  function songRow(song: Song, browseSong?: BrowseSong) {
    const source = song.source;
    const label = source ? SINGER_SOURCE_LABELS[source] : SINGER_SOURCE_LABELS.local;
    const select = (event: React.MouseEvent<HTMLButtonElement>) => {
      songOpener.current = event.currentTarget;
      searchBox.current?.blur();
      openSheet({ kind: 'song', song, browseSong, reference: browseSong && joined ? saveRecording(song, browseSong) : undefined,
        roomNumber: room?.number, hostEpoch: snapshot?.hostEpoch });
    };
    return <SingerSearchResultRow key={label + ':' + (song.recordingId || song.id)} onReveal={() => searchBox.current?.blur()} actions={!kiosk ? <>
      <SingerStarButton store={store} recording={saveRecording(song, browseSong)} displayName={snapshot?.singerName} showLabel />
      <button className="singer-secondary-action" type="button" onClick={select}>{joined ? 'Queue…' : 'Find in Room'}</button>
    </> : undefined}>
      <button type="button" className="singer-song-link" onClick={select}>
        <SongArtwork source={source} />
        <span className="singer-copy"><strong>{song.title}</strong>
          <small>{song.artist || 'Unknown artist'} · {song.metadata?.djCode || song.metadata?.brand || browseSong?.brand || label}</small></span>
      </button>
      <button type="button" className="singer-icon-button singer-icon-quiet" aria-label={'Options for ' + song.title} onClick={select}>
        <IonIcon icon={ellipsisHorizontal} aria-hidden="true" />
      </button>
    </SingerSearchResultRow>;
  }

  function dismissSheet() {
    if (connecting || saving) return;
    goBack({ ...route, sheet: null });
  }

  useAndroidSingerBack(!kiosk && !notificationInvitationBlocked && (!!sheet || !!drawer || canGoBack), () => {
    if (drawer) closeDrawer();
    else if (sheet) dismissSheet();
    else if (canGoBack) goBack({ ...route, sheet: null });
  });

  async function saveSheet() {
    const value = sheetValue.trim();
    if (!value || !sheet) return;
    setSaving(true);
    setSheetError('');
    try {
      if (sheet.kind === 'name') {
        if (accountSession) {
          const saved = await saveAccountName(accountSession.token, value);
          onAccountUpdated?.(accountSession.token, saved);
        } else {
          await store.saveIdentity(value, store.profile.email);
          setName(value);
        }
      } else if (sheet.kind === 'playlist') await store.createPlaylist(value);
      if (activeSheet.current === sheet) goBack({ ...route, sheet: null });
    } catch (error) { setSheetError(error instanceof Error ? error.message : 'Could not save the change.'); }
    finally { setSaving(false); }
  }

  async function deletePlaylist(playlistId: string) {
    if (saving) return;
    setSaving(true);
    setSheetError('');
    try {
      await store.removePlaylist(playlistId);
      if (lastPlaylist.current === playlistId) lastPlaylist.current = null;
      if (activeSheet.current === sheet) {
        goBack({ tab: 'playlists', playlist: null, sheet: null },
          parent => parent.tab === 'playlists' && !parent.playlist && !parent.sheet);
      }
    } catch (error) {
      setSheetError(error instanceof Error ? error.message : 'Could not delete this playlist.');
    } finally {
      setSaving(false);
    }
  }

  function finishKiosk() {
    closeRoom();
    setName(null);
    setQuery('');
    setPendingSong(null);
    navigate({ tab: 'room', playlist: null, sheet: null }, true);
    onKioskDone?.();
  }

  const manualLan = lanLink(roomInput);
  const listener = (view: GuestView) => { if (room) updateRoom(room.number, view); };
  const availableSources: SourceId[] = joined
    ? (snapshot?.sources ?? []).filter(source => canShowRoomCatalogSource(source, guest, hostSnapshotCurrent))
    : sources;
  const activeFilter = sourceFilter !== 'all' && (joined
    ? hasRoomCatalogSourceGrant(sourceFilter, guest) : availableSources.includes(sourceFilter)) ? sourceFilter : 'all';
  useEffect(() => {
    if ((!joined || roomLive) && sourceFilter !== activeFilter) setSourceFilter(activeFilter);
  }, [sourceFilter, activeFilter, joined, roomLive]);
  const roomSongs = guest?.songs.filter(song => canShowRoomCatalogSource(song.source, guest, hostSnapshotCurrent)) ?? [];
  const roomSearchActive = joined && (queryReady || browsingHost);
  const roomSearchPending = roomSearchActive && (guest?.searching ||
    (guest?.catalogQuery ?? '') !== (queryReady ? normalizedQuery : '') ||
    guest?.catalogSource !== roomSearchSource);
  const liveSongs = !roomSearchActive || roomSearchPending ? [] :
    browsingHost || activeFilter === 'all' ? roomSongs : roomSongs.filter(song => song.source === activeFilter);
  const stage = snapshot?.stage;
  const rotation = stage?.queue ?? [];
  const playing = stage?.nowPlaying;
  const songPlaying = roomLive && (playing?.status === 'playing' ||
    !playing && cohostState.kind === 'ready' && cohostState.snapshot.playback?.status === 'playing');
  const turn = upcomingTurn(stage);
  const turnMinutes = estimatedTurnMinutes(stage, turn, roomLive);
  const pendingTurn = !turn && snapshot?.requests.find(request => ['accepted', 'staged'].includes(request.status)) ||
    !turn && snapshot?.requests.find(request => request.status === 'pending');
  const pendingDescription = pendingTurn ? <p>{pendingTurn.title || requestNames.current.get(pendingTurn.versionId)?.title || 'Song request'}
    {' · '}{pendingTurn.status === 'pending' ? 'Awaiting host approval' : 'Queued · Position unavailable'}
    {!roomLive && ' · Last seen'}</p> : undefined;
  const next = rotation[0];
  const playingRecording: SingerPlaylistRecording | undefined = playing && room ? {
    title: playing.title, artist: playing.artist, source: playing.source, recordingKey: playing.recordingId, id: playing.versionId, roomId: room.id,
  } : undefined;
  const firstNearby = nearby[0];
  const returnRoom = accountRoom?.email === account?.email ? accountRoom?.slug : undefined;
  const currentPlaylist = store.profile.playlists.find(value => value.id === playlist);
  const playlistDetail = tab === 'playlists' ? currentPlaylist : undefined;
  const stars = starredPlaylist(store.profile);
  const collections = store.profile.playlists.filter(value => value.kind !== 'starred');
  const accountName = connectName || 'Guest';
  const heading = titles[tab];
  const label = roomName || room?.slug || 'Your Room';
  const catalogRoomLabel = snapshot?.roomBrand || label;
  const lockScreen = useSingerLiveActivity(roomLive && !kiosk,
    !!room && joined && !kiosk && retainedActivityRoom === room.number, label, playing, turn, turnMinutes);
  const haptics = useSingerHaptics(!kiosk, guest, turn, roomLive);
  const applause = useSingerApplause(roomLive ? stage?.applause : undefined, snapshot?.serverNowMs);
  const visibleBrowseSources = sources.filter(source => activeFilter === 'all' || source === activeFilter);
  const visibleBrowsePages = visibleBrowseSources.map(source => browse.pages[source]);
  const publicSongs = visibleBrowsePages.flatMap(page => page?.items ?? []);
  const browseComplete = visibleBrowsePages.length > 0 && visibleBrowsePages.every(page => page?.status === 'ready');
  const resultCount = browsingKaraokeNerds ? publicSongs.length : joined ? liveSongs.length : queryReady ? publicSongs.length : 0;
  const publicCatalogActive = browsingKaraokeNerds || (!joined && queryReady);
  const order = browsingHost ? snapshot?.catalogOrder : publicCatalogActive ? visibleBrowsePages[0]?.order : undefined;
  const roomSearchFailed = roomSearchActive && !roomSearchPending && roomLive && guest?.message === 'Could not search songs. Check your connection.';
  const searchStatus = joined && roomSearchActive && !roomLive
    ? 'Reconnecting to the room…'
    : resultCount
    ? resultCount + (resultCount === 1 ? ' result' : ' results')
    : publicCatalogActive
      ? !visibleBrowseSources.length ? '' : browseComplete ? (browsingKaraokeNerds ? 'No songs available to browse.' : 'No matching songs.')
        : visibleBrowsePages.some(page => !page) ? (browsingKaraokeNerds ? 'Loading Karaoke Nerds…' : 'Searching…') : ''
      : joined && roomSearchActive
      ? roomSearchFailed ? '' : roomSearchPending ? (browsingHost ? 'Loading the host library…' : 'Searching the room…')
        : browsingHost ? (guest?.nextOffset != null ? '' : 'The host has no saved songs to browse.')
        : activeFilter !== 'all' && !snapshot?.catalogSourceFilter && guest?.nextOffset != null
          ? 'No matching songs from this source on this page. Load more songs to continue.'
          : 'No matching songs in this room.' : '';
  const revokedSongSheet = sheet?.kind === 'song' && !sheet.reference && isSubscribedCatalogSource(sheet.song.source) &&
    (!joined || sheet.roomNumber !== room?.number || !!snapshot && sheet.hostEpoch !== snapshot.hostEpoch ||
      roomLive && !hasRoomCatalogSourceGrant(sheet.song.source, guest));
  const waitingForSongGrant = sheet?.kind === 'song' && !sheet.reference && isSubscribedCatalogSource(sheet.song.source) &&
    !revokedSongSheet && !roomLive;
  useLayoutEffect(() => {
    if (revokedSongSheet) navigate({ ...route, sheet: null }, true);
  }, [revokedSongSheet, route, navigate]);
  const reference = sheet?.kind === 'song' ? sheet.reference : undefined;
  const referenceClient = room?.client;
  const referenceScope = JSON.stringify([snapshot?.showId, snapshot?.hostEpoch, snapshot?.sources, snapshot?.subscribedSources]);
  useEffect(() => {
    if (!sheet || sheet.kind !== 'song' || !reference || !referenceClient || !roomLive) return;
    let cancelled = false;
    setReferenceLookup({ sheet, client: referenceClient, scope: referenceScope, status: 'loading', songs: [], nextOffset: null });
    void referenceClient.lookupReferenceSongs(reference.title).then(page => {
      if (!cancelled) setReferenceLookup({ sheet, client: referenceClient, scope: referenceScope, status: 'ready', ...page });
    }).catch(() => {
      if (!cancelled) setReferenceLookup({ sheet, client: referenceClient, scope: referenceScope, status: 'error', songs: [], nextOffset: null });
    });
    return () => { cancelled = true; referenceClient.clearReferenceCatalog(); };
  }, [sheet, reference, referenceClient, roomLive, referenceScope, referenceRetry]);
  const lookup = roomLive && referenceLookup?.sheet === sheet && referenceLookup.client === referenceClient &&
    referenceLookup.scope === referenceScope ? referenceLookup : undefined;
  const referenceSongs = (lookup?.songs ?? []).filter(song => canShowRoomCatalogSource(song.source, guest, hostSnapshotCurrent));
  const selectedReferenceSong = reference && room && (referenceSongs.find(song => song.id === lookup?.selectedId) ??
    exactReferenceSong(reference, referenceSongs, room.id));
  const referenceChoices = reference ? referenceSongChoices(reference, referenceSongs) : [];
  const sheetSong = sheet?.kind === 'song' && joined && !revokedSongSheet
    ? reference ? selectedReferenceSong || undefined : !sheet.browseSong && sheet.roomNumber === room?.number && sheet.hostEpoch === snapshot?.hostEpoch
      ? roomSongs.find(song => song.id === sheet.song.id ||
        (sheet.song.recordingId && sheet.song.recordingId === song.recordingId && sheet.song.source === song.source))
      : undefined : undefined;
  async function moreReferenceSongs() {
    if (!referenceClient || !reference || !sheet || !lookup || lookup.nextOffset === null || lookup.status !== 'ready') return;
    const loading = { ...lookup, status: 'loading' as const };
    setReferenceLookup(loading);
    try {
      const page = await referenceClient.lookupReferenceSongs(reference.title, lookup.nextOffset);
      setReferenceLookup(current => current === loading ? { ...lookup, ...page, status: 'ready' } : current);
    } catch {
      setReferenceLookup(current => current === loading ? { ...lookup, status: 'error' } : current);
    }
  }
  const detailRecording = sheet?.kind === 'song' ? sheetSong ? saveRecording(sheetSong) :
    reference ?? saveRecording(sheet.song, sheet.browseSong) : undefined;
  const sheetCanQueue = !!sheetSong;
  const preferencesApplied = useRef<{ sheet: Sheet; songId: string; edited: boolean } | undefined>(undefined);
  const adjustmentWrite = useRef(0);
  useEffect(() => {
    if (sheet?.kind !== 'song' || !sheetSong || account && !accountBook.ready) return;
    if (preferencesApplied.current?.sheet !== sheet || preferencesApplied.current.songId !== sheetSong.id)
      preferencesApplied.current = { sheet, songId: sheetSong.id, edited: false };
    if (preferencesApplied.current.edited || !snapshot?.requestAdjustments || !supportsSingerRequestAdjustments(sheetSong.source, sheetSong.metadata?.requestAdjustmentsUnavailable)) return;
    const preference = findSongPreference(book.data, saveRecording(sheetSong));
    setRequestKey(preference?.key); setRequestTempo(preference?.tempo);
  }, [sheet, sheetSong?.id, snapshot?.requestAdjustments, book.data.preferences, account, accountBook.ready]);
  const canAdjustRequest = !kiosk && roomLive && !!snapshot?.requestAdjustments && sheetCanQueue &&
    supportsSingerRequestAdjustments(sheetSong?.source, sheetSong?.metadata?.requestAdjustmentsUnavailable);
  function rememberAdjustment(key: number | undefined, tempo: number | undefined) {
    if (!canAdjustRequest || !detailRecording || sheet?.kind !== 'song' || !sheetSong || account && !accountBook.ready) return;
    const nextKey = key === 0 ? undefined : key;
    const nextTempo = tempo === 100 ? undefined : tempo;
    preferencesApplied.current = { sheet, songId: sheetSong.id, edited: true };
    setRequestKey(nextKey); setRequestTempo(nextTempo);
    setSheetError('');
    setAdjustmentFeedback(null);
    const write = ++adjustmentWrite.current;
    void book.apply({ type: 'preference', recording: detailRecording, key: nextKey, tempo: nextTempo }).then(() => {
      if (activeSheet.current === sheet && adjustmentWrite.current === write)
        setAdjustmentFeedback({ text: account ? 'Key and tempo remembered on this device.' : 'Key and tempo remembered.', failed: false });
    }).catch(error => {
      if (activeSheet.current === sheet && adjustmentWrite.current === write)
        setAdjustmentFeedback({ text: error instanceof Error ? error.message : 'Could not remember the adjustment. You can still queue with these settings.', failed: true });
    });
  }
  const lastUpdated = guest?.lastUpdatedAt ? new Date(guest.lastUpdatedAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : null;
  const closePlayer = () => goBack({ tab: 'queue', playlist: null, sheet: null });
  const songSelected = sheet?.kind === 'song' && !revokedSongSheet;
  const [softKeyboard, setSoftKeyboard] = useState(false);
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    let baseline = viewport.height;
    let width = viewport.width;
    const update = () => {
      const editing = !!document.activeElement?.matches('input:not([type="checkbox"]):not([type="radio"]):not([type="button"]),textarea,[contenteditable="true"]');
      if (Math.abs(viewport.width - width) > 1 || !editing) {
        width = viewport.width;
        baseline = viewport.height;
      }
      const viewportGap = window.innerHeight - viewport.height;
      const nativeGap = Capacitor.isNativePlatform() ? baseline - viewport.height : 0;
      setSoftKeyboard(editing && Math.abs(viewport.scale - 1) < .02 && Math.max(viewportGap, nativeGap) > 120);
    };
    viewport.addEventListener('resize', update);
    document.addEventListener('focusin', update);
    document.addEventListener('focusout', update);
    return () => {
      viewport.removeEventListener('resize', update);
      document.removeEventListener('focusin', update);
      document.removeEventListener('focusout', update);
    };
  }, []);
  const showTabs = !kiosk;
  const drawerHost = useRef<HTMLDivElement>(null);
  const drawerSwipeBlocked = Boolean(kiosk || connecting || saving || softKeyboard || sheet && sheet.kind !== 'song');
  const drawerPreview = useSingerDrawerSwipe(drawerHost, drawer, drawerSwipeBlocked, tab !== 'queue' || !!sheet, openDrawer, closeDrawer);
  const visibleDrawer = drawer ?? drawerPreview;
  const selectedTab = tab === 'room' || tab === 'queue' || tab === 'playing' ? joined ? 'queue' : 'room' : tab;
  const currentTabId = showTabs ? 'singer-tab-' + selectedTab : undefined;
  useEffect(() => {
    if (!publicLink || kiosk) return;
    navigate({ tab: 'profile', playlist: null, sheet: { kind: 'public-profile', link: publicLink } });
    setPublicLink(undefined);
  }, [publicLink, kiosk, navigate]);
  useEffect(() => {
    if (!directPublicView.current || publicLink || sheet?.kind === 'public-profile' || sheet?.kind === 'song') return;
    directPublicView.current = false;
    if (location.pathname !== '/app/') return;
    const url = new URL(location.href);
    url.searchParams.delete('profile'); url.searchParams.delete('playlist');
    window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash);
  }, [publicLink, sheet]);
  function changeBook(operation: SongbookOperation) {
    setBookFeedback('');
    return book.apply(operation).catch(error => { setBookFeedback(error.message); throw error; });
  }
  function searchArtist(artist: string) { search(artist.slice(0, 200)); changeTab('library'); }
  function toggleFavoriteRoom(slug: string, label: string) {
    const selected = !book.data.favoriteRooms.some(room => room.slug === slug);
    void changeBook({ type: 'room', room: { slug, name: label.trim().slice(0, 100) || slug }, selected }).catch(() => {});
  }
  function openPublic(link: PublicProfileLink) { openSheet({ kind: 'public-profile', link }, '', 'profile'); }
  function openRoomProfile(slug: string) { if (kiosk) return; openSheet({ kind: 'public-profile', link: { slug } }); }
  const joinNameError = sheet?.kind === 'join' && !!sheetError &&
    (joinView?.joinError === 'NAME_TAKEN' || joinView?.joinError === 'SINGER_PERFORMING');

  function renderQueue(drawerView = false) {
    return <section>
        {joined && room && guest ? <>
          <p className="mobile-quiet">{label}</p>
          {!drawerView && <SingerNotificationInvitation controller={notifications} />}
          {!drawerView && cohost && cohostState.kind !== 'unavailable' && cohostState.snapshot.queueOnly &&
            <GuestQueueManagement key={room.number} connection={cohost} state={cohostState} live={roomLive} />}
          {stage && <>
            {drawerView && playing && <><h2 className="singer-subheading">Now Playing</h2>
              <NowButton playing={playing} live={roomLive} onClick={openNowPlaying} onOpenSong={opener => openPlayingSong(playing, opener)} onOpenProfile={kiosk ? undefined : openRoomProfile} /></>}
            {!playing && <p className="mobile-quiet">The stage is between songs.</p>}
            <SingerMyTurn turn={turn} minutes={turnMinutes} live={roomLive} playing={playing}
              onOpen={opener => { if (turn) openReferencedSong(rotationReference(turn), opener); }}
              pending={pendingDescription} />
            <div className="singer-section-heading">
              <h2 className="singer-subheading">Coming Up</h2>
              {!!rotation.length && <span>{stage.queueTruncated ? 'Next ' : ''}{rotation.length} {rotation.length === 1 ? 'song' : 'songs'}</span>}
            </div>
            {rotation.length > 0 ? <ol className="singer-result-list">
              {rotation.map(row => <li className="singer-queue-row" key={row.position}>
                <span className="singer-queue-position">{String(row.position).padStart(2, '0')}</span>
                <div className="singer-profile-row-copy">
                  <button type="button" className="singer-song-link singer-queue-song" aria-label={'Song details for ' + row.title}
                    onClick={event => openReferencedSong(rotationReference(row), event.currentTarget)}>
                    <span className="singer-copy"><strong>{row.title}</strong>{(kiosk || !row.performers?.some(item => item.profileSlug)) && <small>{row.singer || row.artist}</small>}</span>
                    <IonIcon icon={chevronForwardOutline} aria-hidden="true" />
                  </button>
                  {!kiosk && row.performers?.some(item => item.profileSlug) && <small><SingerProfileNames label={row.singer} performers={row.performers} onOpen={openRoomProfile} /></small>}
                </div>
                <span className={'singer-badge' + (row.ownRequestId || row.participating ? ' singer-badge-mine' : '')}>{row.status === 'preparing' ? 'Preparing' : row.position === 1 ? 'Up Next' : 'Queued'}</span>
              </li>)}
            </ol> : <p className="mobile-quiet">No songs are queued yet.</p>}
          </>}
          {!stage && <p className="mobile-quiet">This host shares your requests. Live room rotation requires a compatible host and relay.</p>}
          {!kiosk && <SingerSongOffers client={room.client} view={confirmedView(guest)} listen={listener}
            onReport={offer => openSheet({ kind: 'room-safety', offer })} onOpenSong={openReferencedSong} onOpenProfile={kiosk ? undefined : openRoomProfile} />}
          {!stage && <SingerMyTurn live={roomLive} onOpen={() => {}} pending={pendingDescription} />}
          <SingerRequests client={room.client} view={confirmedView(guest)} listen={listener} names={requestNames.current} onOpenSong={openReferencedSong} />
        </> : <><p className="mobile-quiet">Join a room to see the queue and request songs.</p>
          <IonButton className="singer-ion-action" expand="block" fill="solid" shape="round" type="button" onClick={() => changeTab('room', true)}>Find a Room</IonButton></>}
      </section>;
  }

  function openNotifications(opener?: HTMLElement) {
    if (saving || connecting || sheet?.kind === 'notifications') return;
    notificationOpener.current = opener instanceof HTMLElement ? opener : roomActionButton.current;
    openSheet({ kind: 'notifications' });
  }

  function renderBrandMenu() {
    return <>
      <button ref={roomActionButton} type="button" className="singer-brand-action"
        aria-label="Room and account actions" aria-haspopup="dialog"
        aria-describedby={[songPlaying ? playbackStatusId : '', inbox.unreadCount ? unreadStatusId : ''].filter(Boolean).join(' ') || undefined} onClick={() => openDrawer('menu')}>
        {roomLive ? <ConnectedMark playing={songPlaying} /> : <img src={boothMark} alt="" />}
        <SingerNotificationBadge count={inbox.unreadCount} />
      </button>
      <span id={unreadStatusId} className="singer-visually-hidden">{inbox.unreadCount} unread notifications</span>
      <span id={playbackStatusId} className="singer-visually-hidden" role="status">
        {songPlaying ? 'Song playing in this room.' : ''}
      </span>
    </>;
  }

  return <div ref={drawerHost} className={'mobile-app singer-workspace' + (tab === 'playing' ? ' singer-player-open' : '')}
    data-mode="singer" data-dock={showTabs} data-keyboard={softKeyboard} data-drawer-swipes={!drawerSwipeBlocked}>
    {webInviteSlug && sheet?.kind !== 'join' && !softKeyboard && <RoomAppBanner slug={webInviteSlug} />}
    <main className={'singer-workspace-main' + (tab === 'profile' ? ' singer-account-main' : '') +
      (playlistDetail || tab === 'playback' ? ' ion-content-scroll-host' : '')} ref={workspace}
      onScroll={event => { if (scrollKey) scrollOffsets.current.set(scrollKey, event.currentTarget.scrollTop); }}>
      <div hidden={songSelected}>
      <header className={'singer-screen-heading' + (playlistDetail ? ' singer-playlist-heading' : '')}>
        {tab === 'playing'
          ? <IonButton type="button" className="singer-ion-icon" fill="clear" shape="round" aria-label="Close Now Playing"
            onClick={closePlayer}><IonIcon icon={chevronDownOutline} aria-hidden="true" /></IonButton>
          : tab === 'playlists' && currentPlaylist
            ? <IonButton type="button" className="singer-ion-icon" fill="clear" shape="round" aria-label="Back to My Music"
              onClick={() => {
                lastPlaylist.current = null;
                goBack({ tab: 'playlists', playlist: null, sheet: null },
                  parent => parent.tab === 'playlists' && !parent.playlist && !parent.sheet);
              }}><IonIcon icon={chevronBackOutline} aria-hidden="true" /></IonButton>
            : null}
        {tab === 'playing' ? <div className="singer-player-heading">
          <h1 className="singer-player-label">{heading}</h1>
          {joined && <p>{label}</p>}
        </div> : playlistDetail ? <PlaylistTitle key={playlistDetail.id} playlist={playlistDetail} store={store} /> : <h1 tabIndex={-1}>{heading}</h1>}
        {(tab === 'library' || tab === 'queue') && joined && <span className={'singer-badge' + (roomLive ? ' singer-badge-live' : '')}>
          {roomLive ? (tab === 'queue' ? 'Live' : 'In Room') : 'Reconnecting'}
        </span>}
        {tab === 'playlists' && !currentPlaylist && <IonButton type="button" className="singer-ion-icon" fill="clear" shape="round" aria-label="New playlist" disabled={!store.ready}
          onClick={() => openSheet({ kind: 'playlist' })}><IonIcon icon={addOutline} aria-hidden="true" /></IonButton>}
        {!kiosk && !songSelected && renderBrandMenu()}
        {kiosk && joined && <button type="button" onClick={finishKiosk}>Done</button>}
      </header>
      <div className={roomTipVisible ? 'singer-first-room-tip' : undefined}>
        <div role="status">{roomTipVisible && <p>{roomMenuTip}</p>}</div>
        {roomTipVisible && <button type="button" className="singer-text-action"
          onClick={() => dismissRoomTip(true)}>Got it</button>}
      </div>
      {notice && <p role="status" className="singer-workspace-status">{notice}</p>}
      {bookFeedback && <p role="alert" className="singer-workspace-status">{bookFeedback}</p>}
      {joined && guest?.message && !sheet && (roomLive || guest.uncertain) && !(tab === 'library' && roomSearchFailed) &&
        <p role="status" className="singer-workspace-status">{guest.message}</p>}
      {!kiosk && playbackDeferrals > 0 && <div className="singer-connection-notice" role="status">
        <p>{playbackDeferralMessage(playbackDeferrals)}</p>
      </div>}
      {joined && roomRules?.acceptedAt === null && <div className="singer-connection-notice">
        <p>Accept the Room Rules before sharing in this room.</p>
        <button type="button" className="singer-text-action" onClick={() => openSheet({ kind: 'room-rules' })}>
          Review Room Rules
        </button>
      </div>}
      {roomLive && !kiosk && tab !== 'queue' && incomingOffers.length > 0 &&
        <div className="singer-connection-notice" role="status">
          <button type="button" className="singer-text-action" onClick={() => changeTab('queue')}>
            {incomingOffers.length === 1 ? 'New song request for you' : incomingOffers.length + ' song requests for you'}
          </button>
        </div>}
      {joined && room && guest && !roomLive && <div className="singer-connection-notice">
        <p role="status">Reconnecting to this room automatically.{lastUpdated ? ' Last updated at ' + lastUpdated + '.' : ''}</p>
        <button type="button" className="singer-text-action" disabled={guest.busy} onClick={() => void room.client.reconnect(listener)}>Reconnect</button>
      </div>}

      <div id="singer-workspace-panel" role={showTabs ? 'tabpanel' : undefined} aria-labelledby={currentTabId}>
      {tab === 'playback' && cohost && cohostRoom && cohostState.kind !== 'unavailable' &&
        <CohostPlayback key={cohostRoom.number} connection={cohost} state={cohostState} onOpenSong={openReferencedSong} onOpenProfile={kiosk ? undefined : openRoomProfile} />}
      {tab === 'room' && <section>
        <div className={'singer-room-hero' + (joined ? ' singer-room-connected' : '')}>
          {(joined || firstNearby || returnRoom) && <span className={'singer-badge' + (!joined || roomLive ? ' singer-badge-live' : '')}>
            {joined ? roomLive ? 'Connected' : 'Reconnecting' : returnRoom ? 'Recent Room · Live' : 'Nearby · Live'}
          </span>}
          <div><h2>{joined ? label : (kiosk || returnRoom || firstNearby?.name || 'Find Your Room')}</h2>
            <p>{joined ? <>Joined as <SingerProfileName name={snapshot?.singerName || connectName} profileSlug={kiosk ? undefined : snapshot?.singerProfileSlug} onOpen={openRoomProfile} /></> : returnRoom ? 'The room you joined on this device is still open.' :
              firstNearby?.method === 'same-egress' ? 'Confirm the room with your host.' : firstNearby ? 'Available to join' : 'Find the show you want to sing in.'}</p>
            <IonButton type="button" className="singer-ion-action" fill="solid" shape="round" disabled={connecting} onClick={() => {
              if (joined) changeTab('queue');
              else if (kiosk || returnRoom || firstNearby) chooseRoom(kiosk || returnRoom || firstNearby!.slug, returnRoom || firstNearby?.name);
              else roomBox.current?.focus();
            }}>{joined ? 'Open Queue' : kiosk ? 'Continue as Guest' : returnRoom ? 'Return to Room' : firstNearby ? 'Join Room' : 'Enter Room Code'}</IonButton>
          </div>
        </div>
        <SingerNotificationInvitation controller={notifications} />
        {joined && room && guest ? <section className="singer-room-options" aria-labelledby="singer-room-options-heading">
          <h2 className="singer-subheading" id="singer-room-options-heading">Room Options</h2>
          {!kiosk && <SingerInviteActions slug={room.slug} name={label} />}
          {!kiosk && <IonList className="singer-settings-list" aria-label="Favorite room">
            <IonItem className="singer-settings-row" button lines="none" detail={false} disabled={!!account && !accountBook.ready}
              onClick={() => toggleFavoriteRoom(room.slug, label)}><IonIcon icon={starOutline} slot="start" aria-hidden="true" />
              <IonLabel>{book.data.favoriteRooms.some(favorite => favorite.slug === room.slug) ? 'Remove Favorite Room' : 'Favorite This Room'}</IonLabel>
            </IonItem>
          </IonList>}
          <SingerRoomActions client={room.client} view={confirmedView(guest)} listen={listener} openPhoto={() => openSheet({ kind: 'cast-photo' })} />
          <IonList className="singer-settings-list" aria-label="Room connection">
            {!kiosk && <IonItem className="singer-settings-row" button lines="none" detail detailIcon={chevronForwardOutline}
              aria-haspopup="dialog" onClick={() => openSheet({ kind: 'room-safety' })}>
              <IonIcon icon={shieldOutline} slot="start" aria-hidden="true" /><IonLabel>Room Safety</IonLabel>
            </IonItem>}
            {roomLive && <IonItem className="singer-settings-row" button lines="none" detail={false}
              disabled={guest.busy} onClick={() => void room.client.refresh(listener)}>
              <IonIcon icon={refreshOutline} slot="start" aria-hidden="true" /><IonLabel>Refresh</IonLabel>
            </IonItem>}
            <IonItem className="singer-settings-row singer-settings-danger" button lines="none" detail={false}
              onClick={() => closeRoom('You left this room. Your playlists and catalog choices are saved.')}>
              <IonIcon icon={logOutOutline} slot="start" aria-hidden="true" /><IonLabel>Leave Room</IonLabel>
            </IonItem>
          </IonList>
        </section> : !kiosk && <>
          {(returnRoom ? nearby.some(found => found.slug !== returnRoom) : nearby.length > 1) && <section>
            <h2 className="singer-subheading">More Nearby Rooms</h2>
            {(returnRoom ? nearby.filter(found => found.slug !== returnRoom) : nearby.slice(1)).map(found => <ListLink key={found.instance} icon={wifiOutline} title={found.name}
              subtitle="Nearby" onClick={() => chooseRoom(found.slug, found.name)} />)}
          </section>}
          <h2 className="singer-subheading">Join With a Code</h2>
          {pendingSong && <p className="mobile-quiet">Join a room to find a version of <strong>{pendingSong.title}</strong>
            {' '}<button type="button" className="singer-inline-clear" onClick={() => setPendingSong(null)}>Clear selection</button></p>}
          <form className="singer-room-code" onSubmit={event => { event.preventDefault(); chooseRoom(roomInput); }}>
            <input aria-label="Room code or invitation link" ref={roomBox} value={roomInput} maxLength={512}
              placeholder="Room code or invite link" autoCapitalize="none" autoCorrect="off" autoComplete="off" enterKeyHint="go" required disabled={connecting}
              onChange={event => { setRoomInput(event.currentTarget.value); if (room) closeRoom(); }} />
            {!manualLan && <IonButton className="singer-ion-action" fill="solid" shape="round" type="submit" disabled={connecting}>Go</IonButton>}
          </form>
          {manualLan && <p><a href={manualLan} target="_blank" rel="noopener noreferrer">Open Local Invitation</a> on the host’s Wi-Fi.</p>}
          {book.data.favoriteRooms.length > 0 && <section aria-label="Favorite Rooms"><h2 className="singer-subheading">Favorite Rooms</h2>
            <ul className="singer-result-list">{book.data.favoriteRooms.map(favorite => <li key={favorite.slug} className="singer-result-row">
              <button type="button" className="singer-song-link" onClick={() => chooseRoom(favorite.slug, favorite.name)}>
                <span className="singer-list-icon"><IonIcon icon={starOutline} aria-hidden="true" /></span>
                <span className="singer-copy"><strong>{favorite.name}</strong>{favorite.name !== favorite.slug && <small>{favorite.slug}</small>}</span></button>
              <button type="button" className="singer-text-action" aria-label={'Remove ' + favorite.name + ' from favorites'} onClick={() => toggleFavoriteRoom(favorite.slug, favorite.name)}>Remove</button>
            </li>)}</ul>
          </section>}
          {lastRoom && <section aria-label="Recently Joined"><h2 className="singer-subheading">Recently Joined</h2>
            <ListLink icon={wifiOutline} title={lastRoom} onClick={() => chooseRoom(lastRoom)} />
          </section>}
        </>}
      </section>}

      {tab === 'library' && <section aria-label="Search songs">
        <form className="singer-searchbar" role="search" onSubmit={event => { event.preventDefault(); searchBox.current?.blur(); }}>
          <IonIcon className="singer-search-icon" icon={searchOutline} aria-hidden="true" />
          <input ref={searchBox} type="search" aria-label="Song or artist" placeholder="Song or artist" inputMode="search"
            maxLength={200} enterKeyHint="search" autoComplete="off" value={query} onChange={event => search(event.currentTarget.value)} />
          {query && <button className="singer-search-clear" type="button" aria-label="Clear search" onClick={() => {
            search('');
            searchBox.current?.focus();
          }}><IonIcon icon={closeCircle} aria-hidden="true" /></button>}
        </form>
        <p className="singer-search-scope mobile-quiet">{joined ? 'Room catalog · ' + (room?.slug && catalogRoomLabel !== room.slug ? catalogRoomLabel + ' (' + room.slug + ')' : catalogRoomLabel) : 'Public catalogs · Browse and save songs'}</p>
        <SingerNotificationInvitation controller={notifications} />
        {!joined && !online && <p role="status">You’re offline. Your saved playlists are still available.</p>}
        {!queryReady && (joined || canBrowseKaraokeNerds) && <div className="singer-browse-libraries" aria-label="Browse a library" role="group">
          {joined && <button type="button" aria-pressed={browsingHost}
            onClick={() => toggleBrowse('host')}>Browse Host Library</button>}
          {canBrowseKaraokeNerds && <button type="button" aria-pressed={browsingKaraokeNerds}
            onClick={() => toggleBrowse('karaokenerds')}>Browse Karaoke Nerds</button>}
        </div>}
        {queryReady && availableSources.length > 1 && <div className="singer-source-chips" role="group" aria-label="Filter by source">
          <button type="button" aria-pressed={activeFilter === 'all'} onClick={() => setSourceFilter('all')}>All</button>
          {availableSources.map(source => <button type="button" key={source} aria-pressed={activeFilter === source}
            onClick={() => setSourceFilter(source)}>{SINGER_SOURCE_LABELS[source]}</button>)}
        </div>}
        {order && resultCount > 0 && <p className="singer-search-scope mobile-quiet">
          {browsingHost ? 'Host Library' : 'Karaoke Nerds'} · {order === 'recent' ? 'Recently added' : 'A–Z by title'}
        </p>}
        <p className="singer-result-count" ref={searchStatusRef} tabIndex={-1} role="status" aria-atomic="true">{searchStatus}</p>
        {joined && !browsingKaraokeNerds ? room && guest && roomSearchActive && !roomSearchPending && <>
          {roomSearchFailed && <p role="status">Could not load songs from this room. <button type="button"
            onClick={() => void room.client.search(queryReady ? normalizedQuery : '', listener, roomSearchSource)}>Try Again</button></p>}
          {liveSongs.length > 0 && <ul className="singer-result-list">{liveSongs.map(song => songRow(song))}</ul>}
          {guest.nextOffset !== null && <button type="button" className="singer-secondary-action"
            disabled={!roomLive || guest.busy || guest.searching} onClick={() => void room.client.more(listener)}>Load More Songs</button>}
        </> : <>
          {sources.length === 0 && <p>Choose a catalog in <button type="button" onClick={() => changeTab('profile')}>Account</button>.</p>}
          {publicCatalogActive && publicSongs.length > 0 && <ul className="singer-result-list">
            {publicSongs.map(song => songRow(song, song))}
          </ul>}
          {publicCatalogActive && visibleBrowseSources.map(source => {
            const page = browse.pages[source];
            if (!page?.next && page?.status !== 'error') return null;
            return <div className="singer-catalog-group" key={source}>
              {page?.status === 'error' && online && <p role="status">{BROWSE_LABELS[source]} unavailable. <button type="button" onClick={browse.retry}>{page.next ? 'Restart Search' : 'Try Again'}</button></p>}
              {page?.next && page.status !== 'error' && <button type="button" className="singer-secondary-action"
                disabled={page.status === 'loading'} onClick={() => browse.more(source)}>
                {page.status === 'loading' ? 'Loading…' : 'More ' + BROWSE_LABELS[source] + ' Results'}
              </button>}
            </div>;
          })}
        </>}
        {!kiosk && ((!queryReady && !joined && recentSearches.length > 0) || (!resultCount && queryReady &&
          (joined ? roomLive && !roomSearchPending && guest?.nextOffset == null : browseComplete))) && <div className="singer-search-help">
          {recentSearches.some(item => item !== query.trim()) && <>
            <h2 className="singer-subheading" id="singer-recent-searches-title">Recent Searches</h2>
            <ul className="singer-result-list singer-recent-searches" aria-labelledby="singer-recent-searches-title">
              {recentSearches.filter(item => item !== query.trim()).map(item => <li className="singer-result-row" key={item}>
                <button className="singer-song-link" type="button" onClick={event => {
                  search(item);
                  if (event.detail === 0) searchStatusRef.current?.focus({ preventScroll: true });
                }}>
                  <span className="singer-list-icon"><IonIcon icon={timeOutline} aria-hidden="true" /></span>
                  <span className="singer-copy"><strong>{item}</strong></span>
                </button>
              </li>)}
            </ul>
          </>}
          {queryReady && <p className="mobile-quiet">Try part of the title or the artist’s name.</p>}
          {queryReady && !joined && <CustomSongRequestAction />}
        </div>}
      </section>}

      {tab === 'queue' && renderQueue()}

      {tab === 'playing' && <section className="singer-player-view" aria-label="Now Playing">
        {playing && playingRecording && joined && room && guest ? <>
          <SingerStageArtwork key={playing.recordingId || playing.versionId} playing={playing} live={roomLive}>
            <SingerApplause animationId={applause} />
            <span className={'singer-badge' + (roomLive && playing.status === 'playing' ? ' singer-badge-live' : '')}>{!roomLive ? 'Last seen' : playing.status === 'paused' ? 'Paused' : 'On Stage'}</span>
          </SingerStageArtwork>
          <div className="singer-playing-details">
            <h2 className="singer-playing-title"><button type="button" className="singer-reference-title" aria-label={'Song details for ' + playing.title}
              onClick={event => openPlayingSong(playing, event.currentTarget)}>{playing.title} <IonIcon icon={chevronForwardOutline} aria-hidden="true" /></button></h2>
            <p className="singer-playing-identity">{playing.artist}{playing.singer && <>{playing.artist && ' · '}Sung by <SingerProfileNames label={playing.singer} performers={kiosk ? undefined : playing.performers} onOpen={openRoomProfile} /></>}</p>
            {playing.timing && <div className="singer-playing-timing">
              <progress aria-label="Song progress" value={playing.timing.position} max={playing.timing.duration} />
              <span>{elapsed(playing.timing.position)}</span><span>{elapsed(playing.timing.duration)}</span>
            </div>}
            <div className="singer-playing-actions">
              {snapshot?.applauseEnabled && <IonButton type="button" className="singer-ion-action" fill="solid" shape="round"
                disabled={!roomLive || guest.busy || guest.uncertain || (snapshot.applauseCredits ?? 3) === 0}
                onClick={() => void room.client.applaud(listener)}>Applaud ({snapshot.applauseCredits ?? 3})</IonButton>}
              {!kiosk && <SingerStarButton store={store} recording={playingRecording} displayName={snapshot?.singerName} showLabel />}
            </div>
            {!kiosk && <SaveToSingerPlaylist key={playing.versionId} store={store} recording={playingRecording} />}
            {!kiosk && <SingerPhotoSubmission client={room.client} view={confirmedView(guest)} listen={listener} />}
          </div>
          {next && <section className="singer-playing-next"><h2>Up Next</h2>
            <div className={!kiosk && next.performers?.some(item => item.profileSlug) ? 'singer-profile-next-row' : undefined}>
              <ListLink icon={listOutline} title={next.title} subtitle={!kiosk && next.performers?.some(item => item.profileSlug) ? next.artist : next.singer || next.artist} onClick={opener => openReferencedSong(rotationReference(next), opener)} />
              {!kiosk && next.performers?.some(item => item.profileSlug) && <p><SingerProfileNames label={next.singer} performers={next.performers} onOpen={openRoomProfile} /></p>}
            </div>
          </section>}
        </> : <div className="singer-search-help">
          <p className="mobile-quiet">{joined ? 'The stage is between songs.' : 'Join a room to see its stage.'}</p>
          <button type="button" className="singer-secondary-action" onClick={() => changeTab('room')}>Return to Room</button>
        </div>}
      </section>}

      {tab === 'playlists' && (currentPlaylist
        ? <section className="singer-playlist-detail">
          <div className="singer-playlist-summary">
            <p className="mobile-quiet">{currentPlaylist.recordings.length} {currentPlaylist.recordings.length === 1 ? 'song' : 'songs'}</p>
            {account && <button type="button" className="singer-text-action" onClick={() => openSheet({ kind: 'share-playlist', playlistId: currentPlaylist.id })}>Share</button>}
            {currentPlaylist.id !== stars?.id && <IonButton type="button" className="singer-ion-icon" fill="clear" shape="round"
              aria-label="Playlist options" aria-haspopup="dialog" onClick={() => openSheet({ kind: 'playlist-options', playlistId: currentPlaylist.id })}>
              <IonIcon icon={ellipsisHorizontal} aria-hidden="true" />
            </IonButton>}
          </div>
          <SingerPlaylistTracks key={currentPlaylist.id} playlist={currentPlaylist} store={store}
            onOpenRecording={openRecording} />
        </section>
        : <section>
          {account && <SongbookSyncBanner book={accountBook} devicePlaylistCount={store.devicePlaylistCount}
            importDevice={store.importDevicePlaylists} devicePlaylistsAvailable={store.devicePlaylistsAvailable}
            deviceHistoryCount={legacyHistory.filter(item => !accountBook.data.history.some(entry => entry.key === item.key)).length}
            importHistory={() => accountBook.apply({ type: 'history', entries: legacyHistory })} />}
          <button className="singer-playlist-hero" type="button" disabled={!stars} onClick={() => stars && openPlaylist(stars.id)}>
            <IonIcon icon={starOutline} aria-hidden="true" /><span><strong>{stars?.customName ? stars.name : 'Starred Songs'}</strong><small>{stars?.recordings.length ?? 0} {stars?.recordings.length === 1 ? 'song' : 'songs'}</small></span>
          </button>
          <div className="singer-section-heading">
            <h2 className="singer-subheading">My Playlists</h2>
            {!!collections.length && <span>{collections.length} {collections.length === 1 ? 'playlist' : 'playlists'}</span>}
          </div>
          {collections.map(item => <ListLink key={item.id} icon={musicalNotesOutline} title={item.name}
            subtitle={item.recordings.length + (item.recordings.length === 1 ? ' song' : ' songs')} onClick={() => openPlaylist(item.id)} />)}
          {store.ready && !collections.length && <p className="mobile-quiet">Save songs from search or create a playlist.</p>}
          {store.storageError && <p role="alert">{store.storageError}</p>}
          <SingerHistory history={history} signedIn={!!account} synced={!!account && accountBook.status === 'synced'} onOpenSong={openReferencedSong} />
          <SongbookDiscovery data={visibleBook} songs={joined && roomLive ? [...(snapshot?.catalog ?? []), ...roomSongs].filter(song => canShowRoomCatalogSource(song.source, guest, hostSnapshotCurrent)) : []}
            onOpenSong={openReferencedSong} onSearchArtist={searchArtist} />
        </section>)}

      <section className="singer-account-view" hidden={tab !== 'profile'} inert={tab !== 'profile'}>
        <SingerAccountProfile key={accountSession?.token ?? 'guest'} accountSession={accountSession} displayName={accountName}
          editorOpen={sheet?.kind === 'profile'} openEditor={() => openSheet({ kind: 'profile' })} closeEditor={dismissSheet} />
        {accountStatus === 'checking' && <p role="status">Checking your account…</p>}
        {accountStatus === 'unavailable' && <p role="status">Account service unavailable.{' '}
          {onRetryAccount && <button type="button" onClick={onRetryAccount}>Try Again</button>}</p>}
        {!account && !accountStatus && onSignIn && <IonButton type="button" className="singer-ion-action" expand="block" shape="round" onClick={onSignIn}>Sign In / Create Account</IonButton>}
        {!kiosk && <FavoriteArtists data={visibleBook} apply={changeBook} onSearchArtist={searchArtist} disabled={!!account && !accountBook.ready} />}
        {accountSession && !kiosk && <SpotifyArtistsControl token={accountSession.token} ownerKey={accountBook.receipt?.ownerKey} />}
        {account && !kiosk && <PublicProfileSettings book={accountBook} safety={profileSafety} openProfile={openPublic} />}
        {account && accountBook.pending > 0 && <p role="status" className="mobile-quiet">{accountBook.pending} Songbook {accountBook.pending === 1 ? 'change' : 'changes'} awaiting sync.</p>}
        <h2 className="singer-subheading" id="singer-settings-heading">Settings</h2>
        <IonList className="singer-settings-list" aria-labelledby="singer-settings-heading">
          <IonItem className="singer-settings-row" button detail detailIcon={chevronForwardOutline} lines="none" aria-haspopup="dialog"
            onClick={() => flushSync(() => openSheet({ kind: 'name' }, connectName))} disabled={!store.ready}>
            <IonLabel>Singer Name</IonLabel>
            <IonNote slot="end">{connectName || 'Not set'}</IonNote>
          </IonItem>
          {onVibeChange && <SingerVibeSetting value={vibe} onChange={onVibeChange} appearance={appearance} onAppearanceChange={onAppearanceChange} />}
          <IonItem className="singer-settings-row" button detail detailIcon={chevronForwardOutline} lines="none"
            aria-haspopup="dialog" onClick={event => openNotifications(event.currentTarget)}>
            <IonIcon icon={notificationsOutline} slot="start" aria-hidden="true" /><IonLabel>Notifications</IonLabel>
            {inbox.unreadCount > 0 && <IonNote slot="end">{inbox.unreadCount} unread</IonNote>}
          </IonItem>
          <SingerSettingsDisclosure title="Notification Settings" icon={notificationsOutline}>
            <SingerNotificationSettings controller={notifications} />
            <BackgroundAlertsControl controller={backgroundAlerts} />
            <SingerLiveActivitySetting controller={lockScreen} />
            {haptics.available && <div className="singer-live-setting">
              <IonToggle className="singer-settings-toggle" checked={haptics.enabled}
                onIonChange={event => haptics.setEnabled(event.detail.checked)}>Haptic Feedback</IonToggle>
              <p className="mobile-quiet">Feel a confirmation for successful requests, applause and your next turn.</p>
            </div>}
          </SingerSettingsDisclosure>
          <IonItem className="singer-settings-row" button detail detailIcon={chevronForwardOutline} lines="none" onClick={() => changeTab('playlists')}>
            <IonIcon slot="start" icon={albumsOutline} aria-hidden="true" />
            <IonLabel>Playlists<p>{account ? 'Account Songbook' : 'Saved on this device'}</p></IonLabel>
          </IonItem>
          <SingerSettingsDisclosure title="Browse Sources" icon={serverOutline}>
            {joined ? <p className="mobile-quiet">The host chooses the sources in this room.</p> :
              BROWSE_SOURCES.map(source => <IonToggle className="singer-settings-toggle" key={source}
                checked={sources.includes(source)} onIonChange={event => setSource(source, event.detail.checked)}>
                {BROWSE_LABELS[source]}
              </IonToggle>)}
          </SingerSettingsDisclosure>
          {cohostRoom && accountSession && <RoomEmailSharing
            key={cohostRoom.number + ':' + accountSession.token}
            client={cohostRoom.client} accountToken={accountSession.token} canShare={roomLive} />}
          <SingerSettingsDisclosure title="Room Tips">
            <ul className="singer-room-tips-list">
              <li>When you’re in a room, tap the microphone in the header to open Room &amp; Account.</li>
              <li>Use Catalog to find a song and send it to the host.</li>
              <li>Use Queue to see who’s singing and where your request stands.</li>
            </ul>
          </SingerSettingsDisclosure>
          <IonItem className="singer-settings-row" href="https://release.thepropervolume.com/booth/"
            target="_blank" rel="noopener noreferrer" detail detailIcon={openOutline} lines="none">
            <IonLabel>Get KaraBooth for Desktop<span className="singer-visually-hidden"> (opens in a new page)</span>
              <p>Host shows from your computer.</p>
            </IonLabel>
          </IonItem>
          <IonItem className="singer-settings-row" href="https://thepropervolume.com/privacy/#karabooth"
            target="_blank" rel="noopener noreferrer" detail detailIcon={chevronForwardOutline} lines="none">
            <IonLabel>Privacy Policy</IonLabel>
          </IonItem>
        </IonList>
        {accountSession && <IonList className="singer-settings-list" aria-label="Manage your account">
          {onAccountSessionEnded && <SingerAccountDeletion key={accountSession.token} session={accountSession} onFinished={(token, outcome) => {
            if (outcome === 'deleted') { inbox.clearDeletedAccount(); clearSpotifyDisconnectIntent(accountBook.receipt?.ownerKey); void clearDeletedSongbook(accountSession.account.email, accountSession.token).catch(() => setNotice('Booth account deleted. The local Songbook cache could not be cleared. Clear the app data to discard that device copy.')); putPerformances(accountSession.account.email, []); if (historyScope) putPerformances(historyScope, []); if (pendingHistoryScope) putPerformances(pendingHistoryScope, []); }
            onAccountSessionEnded(token);
            setNotice(outcome === 'deleted' ? 'Booth account deleted.' :
              'This Booth session is no longer valid. Contact Booth Support to confirm whether your account was deleted.');
          }} />}
          {onSignOut && <IonItem className="singer-settings-row singer-settings-danger" button detail={false} lines="none" onClick={() => void onSignOut()}>
            <IonLabel>Sign Out</IonLabel>
          </IonItem>}
        </IonList>}
        {store.storageError && <p role="alert">{store.storageError}</p>}
        <footer className="singer-account-footer">
          <a href="https://thepropervolume.com/contact/" target="_blank" rel="noopener noreferrer"
            aria-label="Help & Support (opens in a new page)">Help &amp; Support</a>
          <p className="singer-version-label">The Proper Volume Karaoke Booth <span className="mobile-version">{appVersion}</span></p>
        </footer>
      </section>
      </div>
      </div>
      {songSelected && <section className="singer-song-screen" aria-labelledby="singer-song-title"
        onKeyDown={event => {
          if (event.key === 'Escape' && !event.defaultPrevented) dismissSheet();
        }}>
        <header className="singer-screen-heading">
          <IonButton type="button" className="singer-ion-icon" fill="clear" shape="round" aria-label={'Back to ' + (playlistDetail?.name ?? titles[tab])}
            disabled={saving} onClick={dismissSheet}><IonIcon icon={chevronBackOutline} aria-hidden="true" /></IonButton>
          <h1 ref={songHeading} id="singer-song-title" tabIndex={-1}>{waitingForSongGrant ? 'Song Details' : sheet.song.title}</h1>
          {!kiosk && renderBrandMenu()}
        </header>
        {waitingForSongGrant && room && guest ? <div className="singer-connection-notice" role="status">
          <p>Reconnecting to verify this recording.</p>
          <button type="button" className="singer-text-action" disabled={guest.busy}
            onClick={() => void room.client.reconnect(listener)}>Reconnect</button>
        </div> : <SongDetails song={sheetSong ?? sheet.song} brand={sheet.browseSong?.brand} unknownSource={!!reference && !sheetSong && !reference.source}>
          <div className="singer-song-requests">
            {joined && room && guest ? <>
              {canAdjustRequest && <div className="singer-request-adjustments">
                <RequestAdjustment label="Key" value={requestKey ?? 0}
                  display={((requestKey ?? 0) > 0 ? '+' : '') + (requestKey ?? 0) + ' st'}
                  min={TRACK_ADJUSTMENT_LIMITS.key.min} max={TRACK_ADJUSTMENT_LIMITS.key.max} step={1}
                  setValue={key => rememberAdjustment(key, requestTempo)} disabled={saving || !!account && !accountBook.ready} />
                <RequestAdjustment label="Tempo" value={requestTempo ?? 100} display={(requestTempo ?? 100) + '%'}
                  min={TRACK_ADJUSTMENT_LIMITS.tempo.min} max={TRACK_ADJUSTMENT_LIMITS.tempo.max} step={5}
                  setValue={tempo => rememberAdjustment(requestKey, tempo)} disabled={saving || !!account && !accountBook.ready} />
                {(requestKey !== undefined || requestTempo !== undefined) && <button type="button" className="singer-text-action singer-adjustment-reset"
                  disabled={saving || !!account && !accountBook.ready}
                  onClick={() => rememberAdjustment(undefined, undefined)}>Use Defaults</button>}
              </div>}
              {canAdjustRequest && account && !accountBook.ready && <p className="mobile-quiet">Loading your saved adjustments…</p>}
              {canAdjustRequest && adjustmentFeedback && <p className="singer-adjustment-feedback" role={adjustmentFeedback.failed ? 'alert' : 'status'}>{adjustmentFeedback.text}</p>}
              {sheetCanQueue && sheetSong ? <IonButton type="button" className="singer-ion-action singer-queue-action" expand="block" shape="round"
                disabled={!roomLive || guest.busy || guest.uncertain || saving} onClick={async () => {
                  setSaving(true);
                  setSheetError('');
                  try {
                    const adjustments = canAdjustRequest && (requestKey !== undefined || requestTempo !== undefined)
                      ? { ...(requestKey !== undefined && { key: requestKey }), ...(requestTempo !== undefined && { tempo: requestTempo }) }
                      : undefined;
                    requestNames.current.set(sheetSong.id, sheetSong);
                    const queued = await room.client.request(sheetSong.id, listener, adjustments);
                    if (activeSheet.current !== sheet) return;
                    if (queued) navigate({ tab: kiosk ? 'library' : 'queue', playlist: null, sheet: null }, true);
                    else setSheetError(room.client.state().message || 'This recording could not be queued. Try again.');
                  } finally { setSaving(false); }
                }}>{saving ? 'Requesting…' : 'Add to Queue'}</IonButton> :
                reference && roomLive ? <div className="singer-reference-choices">
                  {lookup?.status === 'loading' || !lookup ? <p role="status">Checking available versions in this room…</p> :
                    lookup.status === 'error' ? <><p role="alert">Could not check available versions.</p>
                      <button type="button" className="singer-secondary-action" onClick={() => setReferenceRetry(value => value + 1)}>Try Again</button></> :
                    <>
                      <p role="status">{referenceChoices.length ? 'Choose an available version to queue.' : 'No matching version on this page.'}</p>
                      {!!referenceChoices.length && <ul className="singer-result-list" aria-label="Available versions">
                        {referenceChoices.map((candidate, index) => <li key={candidate.id} className="singer-result-row">
                          <button className="singer-song-link" type="button" onClick={() => {
                            setReferenceLookup({ ...lookup, selectedId: candidate.id });
                            setRequestKey(undefined); setRequestTempo(undefined); setSheetError(''); setAdjustmentFeedback(null);
                          }}><SongArtwork source={candidate.source} /><span className="singer-copy"><strong>{candidate.title}</strong>
                            <small>{[candidate.artist, SINGER_SOURCE_LABELS[candidate.source ?? 'local'], candidate.metadata?.brand, candidate.metadata?.djCode, candidate.metadata?.trackNumber, candidate.metadata?.channelName, candidate.metadata?.durationSeconds !== undefined ? elapsed(candidate.metadata.durationSeconds) : undefined].filter(Boolean).join(' · ')}{referenceChoices.length > 1 && ' · Version ' + (index + 1)}</small></span>
                            <IonIcon icon={chevronForwardOutline} aria-hidden="true" /></button>
                        </li>)}
                      </ul>}
                    </>}
                  {lookup?.nextOffset != null && lookup.status === 'ready' && <button type="button" className="singer-secondary-action" onClick={() => void moreReferenceSongs()}>Load More Versions</button>}
                  <button type="button" className="singer-secondary-action" onClick={() => {
                    search(sheet.song.title.slice(0, 200));
                    navigate({ tab: 'library', playlist: null, sheet: null }, true);
                  }}>Find in This Room</button>
                </div> : roomLive ? <button type="button" className="singer-secondary-action" onClick={() => {
                  search(sheet.song.title.slice(0, 200));
                  navigate({ tab: 'library', playlist: null, sheet: null }, true);
                }}>Find in This Room</button> : <p role="status">Checking this recording in the room…</p>}
              {!roomLive && <div className="singer-connection-notice">
                <p role="status">Reconnect before sending a request.</p>
                <button type="button" className="singer-text-action" disabled={guest.busy}
                  onClick={() => void room.client.reconnect(listener)}>Reconnect</button>
              </div>}
              {sheetError && <><p role="alert">{sheetError}</p>{reference && roomLive && !guest.uncertain &&
                <button type="button" className="singer-secondary-action" onClick={() => { setSheetError(''); setReferenceRetry(value => value + 1); }}>Check Available Versions Again</button>}</>}
            </> : <IonButton type="button" className="singer-ion-action" expand="block" fill="outline" shape="round" onClick={() => {
              setPendingSong(detailRecording ?? { title: sheet.song.title, artist: sheet.song.artist });
              changeTab('room', true);
            }}>Join a Room to Queue</IonButton>}
          </div>
          {!kiosk && detailRecording && <div className="singer-song-actions">
            <SingerStarButton store={store} recording={detailRecording} displayName={snapshot?.singerName} />
            <SaveToSingerPlaylist store={store} recording={detailRecording} />
          </div>}
          {!kiosk && (sheetSong ?? sheet.song).artist.trim() && <button type="button" className={'singer-secondary-action singer-favorite-artist-action' + (book.data.favoriteArtists.some(name => name.toLowerCase() === (sheetSong ?? sheet.song).artist.trim().toLowerCase()) ? ' singer-favorite-artist-remove' : '')} disabled={!!account && !accountBook.ready}
            onClick={() => { const artist = (sheetSong ?? sheet.song).artist; void changeBook({ type: 'artist', name: artist,
              selected: !book.data.favoriteArtists.some(name => name.toLowerCase() === artist.trim().toLowerCase()) }).then(() => setSongbookFeedback('Favorite artists updated.')).catch(error => setSheetError(error.message)); }}>
            {book.data.favoriteArtists.some(name => name.toLowerCase() === (sheetSong ?? sheet.song).artist.trim().toLowerCase()) ? 'Remove Favorite Artist' : 'Favorite Artist'}</button>}
          {songbookFeedback && <p className="singer-song-feedback" role="status">{songbookFeedback}</p>}
          {!kiosk && joined && room && guest && sheetCanQueue && sheetSong && <div className="singer-song-offer-last"><SingerSongOfferComposer key={sheetSong.id} song={sheetSong} client={room.client} view={confirmedView(guest)} listen={listener} requestLast onOpenProfile={openRoomProfile} /></div>}
          {!joined && sheetError && <p className="singer-song-feedback" role="alert">{sheetError}</p>}
        </SongDetails>}
      </section>}
    </main>

    {showTabs && <footer className="singer-workspace-dock">
      {playing && (tab !== 'playing' || songSelected) && <NowButton playing={playing} live={roomLive} mini onClick={openNowPlaying} onOpenSong={opener => openPlayingSong(playing, opener)} onOpenProfile={kiosk ? undefined : openRoomProfile} />}
      <SingerTabs tab={selectedTab} joined={joined} cohost={cohostEnabled} navigate={next =>
        changeTab(next, next === 'library' && (tab === 'library' || !scrollOffsets.current.get('library')))} />
    </footer>}

    {visibleDrawer && <SingerSideDrawer side={visibleDrawer} title={visibleDrawer === 'menu' ? 'Room & Account' : 'Queue'}
      active={!!drawer} dismiss={closeDrawer}>
      {visibleDrawer === 'queue' ? renderQueue(true) : <>
        <section className="singer-drawer-section" aria-label="Room">
          <h3>{joined ? label : 'Rooms'}</h3>
          <IonList className="singer-settings-list">
            <IonItem className="singer-settings-row" button lines="none" detail={false} onClick={() => changeTab('room')}>
              <IonIcon icon={wifiOutline} slot="start" aria-hidden="true" /><IonLabel>{joined ? 'Room Details' : 'Find a Room'}</IonLabel>
            </IonItem>
            {joined && <IonItem className="singer-settings-row" button lines="none" detail={false} onClick={() => changeTab('queue')}>
              <IonIcon icon={listOutline} slot="start" aria-hidden="true" /><IonLabel>Queue</IonLabel>
            </IonItem>}
            {joined && <IonItem className="singer-settings-row" button lines="none" detail={false} onClick={() => openSheet({ kind: 'room-safety' })}>
              <IonIcon icon={shieldOutline} slot="start" aria-hidden="true" /><IonLabel>Room Safety</IonLabel>
            </IonItem>}
            {joined && room && guest && snapshot?.applauseEnabled && <IonItem className="singer-settings-row"
              button lines="none" detail={false} disabled={!roomLive || guest.busy || guest.uncertain || (snapshot.applauseCredits ?? 3) === 0}
              onClick={() => { void room.client.applaud(listener); closeDrawer(); }}>
              <IonIcon icon={pulseOutline} slot="start" aria-hidden="true" /><IonLabel>Applause ({snapshot.applauseCredits ?? 3} remaining)</IonLabel>
            </IonItem>}
            {joined && canSubmitGuestPhoto(snapshot) && <IonItem className="singer-settings-row" button lines="none" detail={false}
              disabled={!roomLive || !!guest?.busy || !!guest?.uncertain || roomRules?.acceptedAt === null}
              onClick={() => openSheet({ kind: 'cast-photo' })}>
              <IonIcon icon={imagesOutline} slot="start" aria-hidden="true" /><IonLabel>Cast Photo</IonLabel>
            </IonItem>}
          </IonList>
          <SingerInviteActions slug={joined ? room?.slug : undefined} name={label} friend />
        </section>
        <section className="singer-drawer-section" aria-label="You">
          <h3>You</h3>
          <IonList className="singer-settings-list">
            <IonItem className="singer-settings-row" button lines="none" detail={false} onClick={() => changeTab('profile')}>
              <IonIcon icon={personOutline} slot="start" aria-hidden="true" /><IonLabel>View Profile</IonLabel>
            </IonItem>
            <IonItem className="singer-settings-row" button lines="none" detail={false} onClick={() => {
              lastPlaylist.current = null; changeTab('playlists');
            }}><IonIcon icon={albumsOutline} slot="start" aria-hidden="true" /><IonLabel>My Playlists</IonLabel></IonItem>
            <IonItem className="singer-settings-row" button lines="none" detail={false} onClick={event => openNotifications(event.currentTarget)}>
              <IonIcon icon={notificationsOutline} slot="start" aria-hidden="true" /><IonLabel>Notifications</IonLabel>
              {inbox.unreadCount > 0 && <IonNote slot="end">{inbox.unreadCount} unread</IonNote>}
            </IonItem>
            <IonItem className="singer-settings-row" button lines="none" detail={false} href="https://thepropervolume.com/contact/" target="_blank" rel="noopener noreferrer">
              <IonIcon icon={openOutline} slot="start" aria-hidden="true" /><IonLabel>Help &amp; Support</IonLabel>
            </IonItem>
            {account && onSignOut ? <IonItem className="singer-settings-row singer-settings-danger" button lines="none" detail={false}
              onClick={() => { closeDrawer(); void onSignOut(); }}><IonIcon icon={logOutOutline} slot="start" aria-hidden="true" /><IonLabel>Log Out</IonLabel></IonItem>
              : onSignIn && !accountStatus && <IonItem className="singer-settings-row" button lines="none" detail={false}
                onClick={() => { closeDrawer(); onSignIn(); }}><IonIcon icon={logInOutline} slot="start" aria-hidden="true" /><IonLabel>Log In</IonLabel></IonItem>}
          </IonList>
        </section>
        {joined && <IonList className="singer-settings-list">
          <IonItem className="singer-settings-row singer-settings-danger" button lines="none" detail={false} onClick={() => {
            changeTab('room');
            closeRoom('You left this room. Your playlists and catalog choices are saved.');
          }}><IonIcon icon={logOutOutline} slot="start" aria-hidden="true" /><IonLabel>Leave Room</IonLabel></IonItem>
        </IonList>}
      </>}
      {drawer && <SingerNotificationToast controller={inbox} onOpenNotifications={openNotifications} onOpenProfile={openRoomProfile} />}
    </SingerSideDrawer>}

    {!drawer && !kiosk && (!sheet || sheet.kind === 'song') && <SingerNotificationToast controller={inbox} onOpenNotifications={openNotifications} onOpenProfile={openRoomProfile} />}

    {sheet && sheet.kind !== 'profile' && sheet.kind !== 'song' && <SingerSheet
      key={sheet.kind === 'join' ? 'join:' + sheet.slug + ':' + !!sheet.automatic : 'singer-sheet'}
      title={sheet.kind === 'join' ? 'Join Room'
      : sheet.kind === 'playlist' ? 'New Playlist'
      : sheet.kind === 'notifications' ? 'Notifications'
      : sheet.kind === 'room-rules' ? 'Room Rules'
      : sheet.kind === 'room-safety' ? 'Room Safety'
      : sheet.kind === 'cast-photo' ? 'Cast Photo' : sheet.kind === 'playlist-options' ? 'Playlist Options' : sheet.kind === 'share-playlist' ? 'Share Playlist' : sheet.kind === 'public-profile' ? 'Public Profile' : 'Singer Name'}
      dismiss={dismissSheet} busy={connecting || saving || sheet.kind === 'room-rules' && !!guest?.busy}
      fullHeight={sheet.kind === 'notifications' || sheet.kind === 'public-profile' || sheet.kind === 'join' && !joinUnavailable}
      onPresented={() => {
        if (sheet.kind !== 'join' || !sheet.automatic || activeSheet.current !== sheet || automaticJoins.current.has(sheet)) return;
        automaticJoins.current.add(sheet);
        void join(sheet.slug, sheet.label, sheetValue);
      }}
      focusField={sheet.kind === 'name' ? 'select' : sheet.kind === 'playlist' ||
        (sheet.kind === 'join' && !sheet.automatic && !joinView?.joinUncertain && !joinUnavailable)}>
      {sheet.kind === 'join' && sheet.slug === webInviteSlug && <RoomAppBanner slug={sheet.slug} />}
      {sheet.kind === 'notifications' ? <SingerNotificationCenter controller={inbox} onOpenProfile={openRoomProfile} onOpenQueue={joined ? () => changeTab('queue') : undefined} /> : sheet.kind === 'room-rules' ? roomRules?.acceptedAt === null && roomRules.version === ROOM_RULES_VERSION ? <form onSubmit={event => {
        event.preventDefault();
        if (!room || !rulesAgreed || !roomLive) return;
        void room.client.acceptRoomRules(listener).then(accepted => {
          if (accepted && activeSheet.current === sheet) {
            if (!kiosk) saveValue(roomRulesConsentKey, rulesConsent(snapshot?.singerName || connectName));
            dismissSheet();
          }
        });
      }}>
        <SingerRoomRulesAgreement checked={rulesAgreed} disabled={guest?.busy} onChange={setRulesAgreed} remember={!kiosk} />
        <IonButton type="submit" className="singer-ion-action" expand="block" shape="round"
          disabled={!rulesAgreed || !roomLive || guest?.busy}>Agree to Room Rules</IonButton>
        {guest?.message && <p role="status">{guest.message}</p>}
      </form> : <p>{roomRules?.acceptedAt === null ? 'Update KaraBooth to accept the current Room Rules.' : 'Room Rules are up to date.'}</p>
        : sheet.kind === 'room-safety' ? room && guest?.joined
        ? <SingerRoomModeration key={`${room.number}:${snapshot?.hostEpoch ?? ''}:${sheet.offer?.id ?? ''}`}
          client={room.client} view={confirmedView(guest)} offer={sheet.offer} listen={listener} onOpenProfile={openRoomProfile} />
        : <p>Join a room to use Room Safety.</p> : sheet.kind === 'cast-photo' ? <>
        {room && guest && canSubmitGuestPhoto(snapshot) ? <SingerPhotoSubmission client={room.client} view={confirmedView(guest)} listen={listener} standalone />
          : <p>Photo sharing is unavailable in this room.</p>}
        {guest?.message && <p className="singer-photo-receipt" role="status">{guest.message}</p>}
      </> : sheet.kind === 'public-profile' ? <PublicSingerPage key={sheet.link.slug + ':' + (accountSession?.token ?? 'guest')} link={sheet.link} onOpenSong={openReferencedSong}
        token={accountSession?.token} onSignIn={onSignIn ? () => {
          publicSignInReturn.current = sheet.link;
          navigate({ tab: 'profile', playlist: null, sheet: null }, true);
          onSignIn();
        } : undefined} onSafetyChanged={profileSafety.refresh} />
      : sheet.kind === 'share-playlist' ? <PlaylistSharing book={accountBook} safety={profileSafety} playlistId={sheet.playlistId} openSettings={() => changeTab('profile')} />
      : sheet.kind === 'playlist-options' ? <>
        <p>Delete {currentPlaylist?.name} {account ? 'from your Songbook' : 'from this device'}?</p>
        <IonButton type="button" className="singer-ion-delete" expand="block" shape="round" disabled={saving}
          onClick={() => void deletePlaylist(sheet.playlistId)}>Delete Playlist</IonButton>
        <IonButton type="button" className="singer-ion-action" fill="clear" expand="block" shape="round" disabled={saving}
          onClick={dismissSheet}>Cancel</IonButton>
        {sheetError && <p role="alert">{sheetError}</p>}
      </> : sheet.kind === 'join' && joinUnavailable ? <p role="alert">{SHOW_UNAVAILABLE_MESSAGE}</p> : <form onSubmit={event => {
        event.preventDefault();
        if (sheet.kind === 'join') void join(sheet.slug, sheet.label, sheetValue);
        else void saveSheet();
      }}>
        {sheet.kind === 'join' && <p className="mobile-quiet">{sheet.label}</p>}
        <label><span className="singer-visually-hidden">{sheet.kind === 'playlist' ? 'Playlist name' : 'Singer name'}</span>
          <input value={sheetValue} placeholder={sheet.kind === 'playlist' ? 'Playlist name' : 'Singer name'}
            maxLength={sheet.kind === 'name' && account ? 60 : 100} autoComplete={sheet.kind === 'playlist' || kiosk ? 'off' : 'nickname'} required
            disabled={connecting || saving || (sheet.kind === 'join' && joinView?.joinUncertain)}
            aria-invalid={joinNameError || undefined} aria-describedby={joinNameError ? joinErrorId : undefined}
            onChange={event => {
              const value = event.currentTarget.value;
              if (sheet.kind === 'join') {
                if (!account && sheetValue.trim() !== value.trim()) setRulesAgreed(false);
                if (sheetError) setSheetError('');
              }
              setSheetValue(value);
            }} />
        </label>
        {sheet.kind === 'join' && <p className="mobile-quiet">The host uses this name to call you up.</p>}
        {joinNameError && <p id={joinErrorId} ref={joinFeedback} role="alert">{sheetError}</p>}
        {sheet.kind === 'join' && (rememberedJoinRules ? <p className="singer-room-rules">
          You’ve already accepted the <a href={roomRulesUrl} target="_blank" rel="noopener noreferrer">Room Rules</a>.
        </p> : <SingerRoomRulesAgreement checked={rulesAgreed} disabled={connecting} onChange={setRulesAgreed} remember={!kiosk} />)}
        {sheet.kind === 'name' && <p className="mobile-quiet">Used when you join a room.</p>}
        <IonButton type="submit" className="singer-ion-action" expand="block" shape="round"
          disabled={connecting || saving || !sheetValue.trim() || (sheet.kind === 'join' && !rulesAgreed && !rememberedJoinRules)}>{sheet.kind === 'join'
          ? connecting ? 'Connecting…' : joinView?.joinUncertain ? 'Retry Joining' : 'Join Room' : 'Save'}</IonButton>
        {sheetError && !joinNameError && <p ref={joinFeedback} role="alert">{sheetError}</p>}
      </form>}
    </SingerSheet>}
  </div>;
}

function SingerTabs({ tab, joined, cohost, navigate }: { tab: Screen; joined: boolean; cohost: boolean; navigate: (tab: Tab) => void }) {
  const destinations = joined ? [{ id: 'queue', label: 'Queue', icon: listOutline } as const, ...tabs.slice(1)] : tabs;
  const visibleTabs = cohost ? [{ id: 'playback', label: 'Playback', icon: playCircleOutline } as const, ...destinations] : destinations;
  return <nav aria-label="Singer workspace">
    <div className="singer-tab-bar" data-cohost={cohost} role="tablist" aria-label="Singer workspace pages" onKeyDown={event => {
      const keys = ['ArrowLeft', 'ArrowRight', 'Home', 'End'];
      if (!keys.includes(event.key)) return;
      const buttons = Array.from(event.currentTarget.querySelectorAll('button'));
      const from = buttons.indexOf(event.target as HTMLButtonElement);
      if (from < 0) return;
      event.preventDefault();
      const target = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 :
        (from + (event.key === 'ArrowLeft' ? -1 : 1) + buttons.length) % buttons.length;
      buttons[target]?.focus();
    }}>
      {visibleTabs.map(item => <button type="button" key={item.id} id={'singer-tab-' + item.id} role="tab" aria-selected={item.id === tab}
        aria-controls="singer-workspace-panel" onClick={() => navigate(item.id)}>
        <IonIcon icon={item.icon} aria-hidden="true" /><span>{item.label}</span>
      </button>)}
    </div>
  </nav>;
}

function PlaylistTitle({ playlist, store }: { playlist: SingerPlaylist; store: SingerProfileStore }) {
  const [originalName, setOriginalName] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const field = useRef<HTMLSpanElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const phase = useRef<'view' | 'edit' | 'saving'>('view');
  const composing = useRef(false);

  function finish(restoreFocus: boolean) {
    phase.current = 'view';
    const active = document.activeElement;
    const focusedEditor = active === field.current;
    flushSync(() => { setOriginalName(null); setError(''); setSaving(false); });
    if (restoreFocus && (focusedEditor || active === document.body || !active?.isConnected)) {
      trigger.current?.focus();
    }
  }

  async function save(editor: HTMLSpanElement, restoreFocus: boolean) {
    if (phase.current !== 'edit') return;
    const name = editor.textContent?.trim() ?? '';
    if (!name || name.length > 100) {
      if (!restoreFocus && !name) finish(false);
      else setError('Enter a playlist name of up to 100 characters.');
      return;
    }
    if (name === playlist.name) { finish(restoreFocus); return; }
    phase.current = 'saving';
    setSaving(true);
    setError('');
    try {
      await store.renamePlaylist(playlist.id, name);
      finish(restoreFocus);
    } catch (failure) {
      phase.current = 'edit';
      setSaving(false);
      setError(failure instanceof Error ? failure.message : 'Could not save the playlist name.');
    }
  }

  useLayoutEffect(() => {
    const editor = field.current;
    if (!editor) return;
    const beforeInput = (event: InputEvent) => {
      if (phase.current !== 'edit') { event.preventDefault(); return; }
      // Some software keyboards issue a paragraph input without a keydown.
      if ((event.inputType === 'insertParagraph' || event.inputType === 'insertLineBreak') &&
        !event.isComposing && !composing.current) {
        event.preventDefault();
        void save(editor, true);
      }
    };
    editor.addEventListener('beforeinput', beforeInput);
    return () => editor.removeEventListener('beforeinput', beforeInput);
  });

  function edit() {
    phase.current = 'edit';
    composing.current = false;
    // Mount and focus in the tap itself so iOS can open its keyboard.
    flushSync(() => setOriginalName(playlist.name));
    const editor = field.current;
    if (!editor) return;
    editor.focus();
    const selection = editor.ownerDocument.getSelection();
    if (!selection) return;
    const range = editor.ownerDocument.createRange();
    range.selectNodeContents(editor);
    selection.removeAllRanges();
    selection.addRange(range);
  }

  function paste(event: React.ClipboardEvent<HTMLSpanElement>) {
    event.preventDefault();
    if (phase.current !== 'edit') return;
    const editor = event.currentTarget;
    const selection = editor.ownerDocument.getSelection();
    if (!selection?.rangeCount) return;
    const range = selection.getRangeAt(0);
    if (!editor.contains(range.commonAncestorContainer)) return;
    const text = event.clipboardData.getData('text/plain').replace(/[\x00-\x1f\x7f]+/g, ' ');
    if (!text) return;
    if ((editor.textContent?.length ?? 0) - range.toString().length + text.length > 100) {
      setError('Enter a playlist name of up to 100 characters.');
      return;
    }
    range.deleteContents();
    range.insertNode(editor.ownerDocument.createTextNode(text));
    range.collapse(false);
    selection.removeAllRanges();
    selection.addRange(range);
    setError('');
  }

  return <h1>
    {originalName === null ? <button type="button" ref={trigger} className="singer-playlist-title" disabled={!store.ready}
      aria-label={'Rename ' + playlist.name} onClick={edit}>
      <span className="singer-playlist-title-text">{playlist.name}</span>
      <IonIcon icon={createOutline} aria-hidden="true" />
    </button> : <span className="singer-playlist-title">
      <span className="singer-playlist-title-text singer-playlist-title-editor" ref={field} role="textbox" aria-label="Playlist name"
        aria-multiline="false" aria-readonly={saving || undefined} aria-invalid={!!error || undefined}
        contentEditable="plaintext-only" suppressContentEditableWarning enterKeyHint="done" spellCheck={false}
        onInput={() => { if (error) setError(''); }} onPaste={paste} onDrop={event => event.preventDefault()}
        onCompositionStart={() => { composing.current = true; }}
        onCompositionEnd={() => { composing.current = false; }}
        onBlur={event => {
          const editor = event.currentTarget;
          if (!composing.current) void save(editor, false);
          else requestAnimationFrame(() => {
            if (field.current === editor && editor.ownerDocument.activeElement !== editor) void save(editor, false);
          });
        }}
        onKeyDown={event => {
          if (composing.current || event.nativeEvent.isComposing || event.keyCode === 229) return;
          if (event.key === 'Enter') { event.preventDefault(); void save(event.currentTarget, true); }
          if (event.key === 'Escape' && phase.current === 'edit') { event.preventDefault(); finish(true); }
        }}>{originalName}</span>
      <IonIcon className="singer-playlist-title-placeholder" icon={createOutline} aria-hidden="true" />
    </span>}
    {error && <span className="singer-playlist-title-error" role="alert">{error}</span>}
  </h1>;
}

function SongDetails({ song, brand, unknownSource, children }: { song: Song; brand?: string; unknownSource?: boolean; children: React.ReactNode }) {
  const metadata = song.metadata;
  const fields: [string, string | undefined][] = [
    ['Brand', metadata?.brand || brand],
    ['DJ code', metadata?.djCode],
    ['Track number', metadata?.trackNumber],
    ['Catalog number', metadata?.catalogNumber],
    ['Duration', metadata?.durationSeconds !== undefined ? elapsed(metadata.durationSeconds) : undefined],
    ['BPM', metadata?.bpm?.toString()],
    ['Musical key', metadata?.musicalKey],
    ['Released', metadata?.releaseDate || metadata?.releaseYear?.toString()],
    ['Added', metadata?.dateAdded],
    ['Uploaded', metadata?.uploadDate],
    ['Channel', metadata?.channelName],
    ['Genre', metadata?.genre],
    ['Language', metadata?.language],
    ['Arrangement', metadata?.isDuet ? 'Duet' : undefined],
    ['Content', metadata?.explicit ? 'Explicit' : undefined],
  ];
  const available = fields.filter(([, value]) => value);
  return <div className="singer-song-details">
    <div className="singer-song-identity">
      <SongArtwork source={song.source} />
      <div>
        <p>{song.artist || 'Unknown artist'}</p>
        {!unknownSource && <p className="singer-song-source">
          <span className="singer-visually-hidden">Source </span><span>{SINGER_SOURCE_LABELS[song.source ?? 'local']}</span>
        </p>}
      </div>
    </div>
    {children}
    {!!available.length && <dl>{available.map(([label, value]) => <React.Fragment key={label}>
      <dt>{label}</dt><dd>{value}</dd>
    </React.Fragment>)}</dl>}
  </div>;
}

function RequestAdjustment({ label, value, display, min, max, step, setValue, disabled }: {
  label: string; value: number; display: string; min: number; max: number; step: number;
  setValue: (value: number) => void; disabled: boolean;
}) {
  return <div role="group" aria-label={label}>
    <span className="singer-adjustment-label">{label}</span>
    <div className="singer-adjustment-stepper">
      <button type="button" aria-label={'Decrease ' + label.toLowerCase()} disabled={disabled || value <= min}
        onClick={() => setValue(Math.max(min, value - step))}>−</button>
      <output aria-live="polite">{display}</output>
      <button type="button" aria-label={'Increase ' + label.toLowerCase()} disabled={disabled || value >= max}
        onClick={() => setValue(Math.min(max, value + step))}>+</button>
    </div>
  </div>;
}

function ListLink({ icon, title, subtitle, onClick, disabled, tone }: {
  icon: string; title: string; subtitle?: string; onClick: (opener: HTMLButtonElement) => void; disabled?: boolean; tone?: 'danger' | 'success';
}) {
  return <button className="singer-list-link" data-tone={tone} type="button" onClick={event => onClick(event.currentTarget)} disabled={disabled}>
    <span className="singer-list-icon"><IonIcon icon={icon} aria-hidden="true" /></span>
    <span className="singer-copy"><strong>{title}</strong>{subtitle && <small>{subtitle}</small>}</span>
    <IonIcon icon={chevronForwardOutline} aria-hidden="true" />
  </button>;
}

function NowButton({ playing, live, onClick, onOpenSong, onOpenProfile, mini }: { playing: GuestNowPlaying; live: boolean; onClick: () => void; onOpenSong: (opener: HTMLButtonElement) => void; onOpenProfile?: OpenSingerProfile; mini?: boolean }) {
  const hasLinks = onOpenProfile && playing.performers?.some(item => item.profileSlug);
  const detail = playing.singer ? 'Sung by ' + playing.singer : playing.artist;
  const status = !live ? 'Last seen' : playing.status === 'paused' ? 'Paused' : 'Live';
  return <div className={'singer-now-button' + (mini ? ' singer-now-mini' : '')}>
    <div className="singer-profile-row-copy singer-now-copy">
      <button type="button" id={mini ? 'singer-mini-song' : undefined} className="singer-song-link singer-now-song" aria-label={'Song details for ' + playing.title}
      onClick={event => onOpenSong(event.currentTarget)}>
      <SongArtwork source={playing.source} />
      <span className="singer-copy"><strong>{playing.title}</strong>
        <small>{hasLinks ? status : <>{(mini || status !== 'Live') && detail ? status + ' · ' : ''}{detail || status}</>}</small></span>
      </button>
      {hasLinks && <small>Sung by <SingerProfileNames label={playing.singer} performers={playing.performers} onOpen={onOpenProfile} /></small>}
    </div>
    <button type="button" className="singer-now-player" aria-label={'Open Now Playing: ' + playing.title} onClick={onClick}>
      {live && playing.status === 'playing' ? <PlayingWave /> : <IonIcon icon={pulseOutline} aria-hidden="true" />}
    </button>
    {mini && playing.timing && <progress className="singer-now-progress" aria-hidden="true"
      value={playing.timing.position} max={playing.timing.duration} />}
  </div>;
}
