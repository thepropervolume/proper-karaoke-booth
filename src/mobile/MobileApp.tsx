import { unregisterBackgroundAlerts } from './BackgroundAlertsControl';
import { useEffect, useLayoutEffect, useState, useRef } from 'react';
import { Capacitor, SystemBars, SystemBarsStyle } from '@capacitor/core';
import { SingerWorkspace, type RoomInviteRequest } from './SingerWorkspace';
import { AccountAccess, Welcome } from './MobileOnboarding';
import { MobileHttpError } from './api';
import { roomSlug } from './discovery';
import { parsePublicProfileLink } from './SingerCommunity';
import { MOBILE_ORIGIN } from './api';
import { listenForNativeRoomInvites } from './native-room-invite';
import type { ConnectCohost } from './cohost-connection';
import { readSingerVibe, saveSingerVibe, readSingerAppearance, saveSingerAppearance, type SingerVibe, type SingerAppearance } from './SingerVibe';
import {
  accountLinkToken, forgetDeviceSession, knownSessionToken, rememberAccountDevice, rememberSessionToken,
  restoreAccountSession, signOut, type MobileAccount, type SignedInAccount,
} from './account';

const enteredKey = 'tpv-mobile-welcome-complete';

function welcomeComplete(): boolean {
  try { return localStorage.getItem(enteredKey) === 'yes'; }
  catch { return false; }
}

function entersRooms(): boolean {
  const params = new URLSearchParams(location.search);
  return location.pathname === '/app/' && (params.get('rooms') === '1' || params.has('room') ||
    !!parsePublicProfileLink(MOBILE_ORIGIN + '/app/' + location.search));
}

function webRoomInvite(): RoomInviteRequest | undefined {
  if (location.pathname !== '/app/') return;
  const slug = roomSlug(new URLSearchParams(location.search).get('room') ?? '');
  return slug ? { slug, autoJoin: false } : undefined;
}

/** Read a mail link once and remove its credential from the browser address bar. */
function takeAccountLink(): string | undefined {
  if (Capacitor.isNativePlatform() || !location.hash.startsWith('#accountLink=')) return;
  const token = accountLinkToken(location.href);
  history.replaceState(history.state, '', location.pathname + location.search);
  return token ?? undefined;
}

export function MobileApp({ connectCohost }: { connectCohost?: ConnectCohost } = {}) {
  const [link, setLink] = useState(takeAccountLink);
  const [roomInvite, setRoomInvite] = useState(webRoomInvite);
  const [webInviteSlug] = useState(() => Capacitor.isNativePlatform() ? undefined : webRoomInvite()?.slug);
  const [entered, setEntered] = useState(() => entersRooms() || welcomeComplete());
  const [showAccount, setShowAccount] = useState(() => !!link ||
    location.pathname === '/app/' && new URLSearchParams(location.search).get('account') === '1');
  const [session, setSession] = useState<SignedInAccount | null>(null);
  const [accountStatus, setAccountStatus] = useState<'checking' | 'unavailable' | undefined>(
    () => knownSessionToken() ? 'checking' : undefined);
  const [accountRetry, setAccountRetry] = useState(0);
  const [accountDashboardRequest, setAccountDashboardRequest] = useState(0);
  const [vibe, setVibe] = useState(readSingerVibe);
  const [appearance, setAppearance] = useState(readSingerAppearance);
  const restore = useRef<AbortController | null>(null);

  useLayoutEffect(() => { document.documentElement.dataset.mobileVibe = vibe; }, [vibe]);
  useLayoutEffect(() => {
    document.documentElement.dataset.mobileAppearance = appearance;
    if (Capacitor.isNativePlatform()) void SystemBars.setStyle({ style: appearance === 'light' ? SystemBarsStyle.Light : SystemBarsStyle.Dark }).catch(() => {});
  }, [appearance]);

  useEffect(() => listenForNativeRoomInvites(slug => {
    setRoomInvite({ slug, autoJoin: true });
    setEntered(true);
  }), []);

  useEffect(() => {
    if (Capacitor.getPlatform() !== 'ios') return;
    const nativeWindow = window as Window & {
      webkit?: { messageHandlers?: { tpvLaunchReady?: { postMessage: (message: null) => void } } };
    };
    let paint = requestAnimationFrame(() => {
      // Let the first screen paint before the native launch overlay hands off.
      paint = requestAnimationFrame(() => nativeWindow.webkit?.messageHandlers?.tpvLaunchReady?.postMessage(null));
    });
    return () => cancelAnimationFrame(paint);
  }, []);

  useEffect(() => {
    let lastCheck = 0;
    function reconcile() {
      restore.current?.abort();
      const token = knownSessionToken();
      setSession(current => current?.token === token ? current : null);
      if (!token) {
        setAccountStatus(undefined);
        return;
      }
      const controller = new AbortController();
      restore.current = controller;
      lastCheck = Date.now();
      setAccountStatus('checking');
      const current = () => !controller.signal.aborted && knownSessionToken() === token;
      void restoreAccountSession(token, controller.signal).then(restored => {
        if (!current()) return;
        if (!restored) void unregisterBackgroundAlerts(token);
        rememberSessionToken(restored?.token ?? null);
        setSession(restored);
        setAccountStatus(undefined);
      }).catch(error => {
        if (!current()) return;
        if (error instanceof MobileHttpError && error.status === 401) {
          void unregisterBackgroundAlerts(token);
          rememberSessionToken(null);
          setSession(null);
          setAccountStatus(undefined);
        } else {
          setAccountStatus('unavailable');
        }
      });
    }
    const onStorage = (event: StorageEvent) => {
      if (event.key === null || event.key === 'tpv-mobile-account-session') reconcile();
    };
    const onShow = (event: PageTransitionEvent) => { if (event.persisted) reconcile(); };
    const onVisible = () => { if (!document.hidden && Date.now() - lastCheck > 30_000) reconcile(); };
    reconcile();
    window.addEventListener('storage', onStorage);
    window.addEventListener('pageshow', onShow);
    window.addEventListener('online', reconcile);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      restore.current?.abort();
      window.removeEventListener('storage', onStorage);
      window.removeEventListener('pageshow', onShow);
      window.removeEventListener('online', reconcile);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [accountRetry]);

  useEffect(() => {
    const handleLink = () => {
      const next = takeAccountLink();
      if (!next) return;
      setLink(next);
      setShowAccount(true);
    };
    window.addEventListener('hashchange', handleLink);
    return () => window.removeEventListener('hashchange', handleLink);
  }, []);

  function exitAccount() {
    setShowAccount(false);
    setLink(undefined);
    if (location.pathname === '/app/') {
      const url = new URL(location.href);
      if (url.searchParams.has('account')) {
        url.searchParams.delete('account');
        history.replaceState(history.state, '', url.pathname + url.search + url.hash);
      }
    }
  }

  function changeVibe(next: SingerVibe) {
    saveSingerVibe(next);
    setVibe(next);
  }

  function changeAppearance(next: SingerAppearance) {
    saveSingerAppearance(next);
    setAppearance(next);
  }

  function enter() {
    try { localStorage.setItem(enteredKey, 'yes'); } catch { /* Guest access does not require storage. */ }
    setEntered(true);
    exitAccount();
  }

  function signedIn(next: SignedInAccount) {
    restore.current?.abort();
    rememberSessionToken(next.token);
    void rememberAccountDevice(next);
    setSession(next);
    setAccountStatus(undefined);
    setAccountDashboardRequest(current => current + 1);
    enter();
  }

  function updateAccount(token: string, account: MobileAccount) {
    if (knownSessionToken() !== token) return;
    restore.current?.abort();
    setAccountStatus(undefined);
    setSession(current => current?.token === token ? { token, account } : current);
  }

  function handleSignOut() {
    restore.current?.abort();
    const token = session?.token ?? knownSessionToken();
    if (knownSessionToken() === token) rememberSessionToken(null);
    setSession(null);
    setAccountStatus(undefined);
    void unregisterBackgroundAlerts(token ?? undefined);
    if (token) void signOut(token).catch(() => {});
  }

  function endAccountSession(token: string) {
    if (knownSessionToken() === token) {
      restore.current?.abort();
      rememberSessionToken(null);
      void forgetDeviceSession();
      void unregisterBackgroundAlerts(token);
      setAccountStatus(undefined);
    }
    setSession(current => current?.token === token ? null : current);
  }

  return <>
    {entered && <div className="intro-hidden" hidden={showAccount} inert={showAccount}>
      <SingerWorkspace accountSession={session} connectCohost={connectCohost} onSignIn={() => setShowAccount(true)} onSignOut={handleSignOut}
        accountDashboardRequest={accountDashboardRequest} onAccountSessionEnded={endAccountSession}
        onAccountUpdated={updateAccount} roomInvite={showAccount || accountStatus === 'checking' ? undefined : roomInvite}
        vibe={vibe} onVibeChange={changeVibe} appearance={appearance} onAppearanceChange={changeAppearance} notificationInvitationBlocked={showAccount}
        accountStatus={accountStatus} webInviteSlug={webInviteSlug} onRetryAccount={() => setAccountRetry(attempt => attempt + 1)} />
    </div>}
    {showAccount
      ? <AccountAccess key={link} initialLink={link} onBack={exitAccount} onGuest={enter} onSignedIn={signedIn} />
      : !entered && <Welcome onGuest={enter} onSignIn={() => setShowAccount(true)} />}
  </>;
}
