import { useEffect, useLayoutEffect, useState, useRef } from 'react';
import { Capacitor } from '@capacitor/core';
import { SingerWorkspace } from './SingerWorkspace';
import { AccountAccess, Welcome } from './MobileOnboarding';
import { MobileHttpError } from './api';
import type { ConnectCohost } from './cohost-connection';
import { readSingerVibe, saveSingerVibe, type SingerVibe } from './SingerVibe';
import {
  accountLinkToken, knownSessionToken, readAccount, rememberSessionToken, signOut,
  type SignedInAccount,
} from './account';

const enteredKey = 'tpv-mobile-welcome-complete';

function welcomeComplete(): boolean {
  try { return localStorage.getItem(enteredKey) === 'yes'; }
  catch { return false; }
}

function entersRooms(): boolean {
  const params = new URLSearchParams(location.search);
  return location.pathname === '/app/' && (params.get('rooms') === '1' || params.has('room'));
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
  const [entered, setEntered] = useState(() => entersRooms() || welcomeComplete());
  const [showAccount, setShowAccount] = useState(() => !!link ||
    location.pathname === '/app/' && new URLSearchParams(location.search).get('account') === '1');
  const [session, setSession] = useState<SignedInAccount | null>(null);
  const [accountStatus, setAccountStatus] = useState<'checking' | 'unavailable'>();
  const [accountRetry, setAccountRetry] = useState(0);
  const [accountDashboardRequest, setAccountDashboardRequest] = useState(0);
  const [vibe, setVibe] = useState(readSingerVibe);
  const restore = useRef<AbortController | null>(null);

  useLayoutEffect(() => { document.documentElement.dataset.mobileVibe = vibe; }, [vibe]);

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
      void readAccount(token, controller.signal).then(account => {
        if (!current()) return;
        setSession({ token, account });
        setAccountStatus(undefined);
      }).catch(error => {
        if (!current()) return;
        if (error instanceof MobileHttpError && error.status === 401) {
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

  function enter() {
    try { localStorage.setItem(enteredKey, 'yes'); } catch { /* Guest access does not require storage. */ }
    setEntered(true);
    exitAccount();
  }

  function signedIn(next: SignedInAccount) {
    restore.current?.abort();
    rememberSessionToken(next.token);
    setSession(next);
    setAccountStatus(undefined);
    setAccountDashboardRequest(current => current + 1);
    enter();
  }

  function handleSignOut() {
    restore.current?.abort();
    const token = session?.token ?? knownSessionToken();
    if (knownSessionToken() === token) rememberSessionToken(null);
    setSession(null);
    setAccountStatus(undefined);
    if (token) void signOut(token).catch(() => {});
  }

  function endAccountSession(token: string) {
    if (knownSessionToken() === token) {
      restore.current?.abort();
      rememberSessionToken(null);
      setAccountStatus(undefined);
    }
    setSession(current => current?.token === token ? null : current);
  }

  return <>
    {entered && <div className="intro-hidden" hidden={showAccount} inert={showAccount}>
      <SingerWorkspace accountSession={session} connectCohost={connectCohost} onSignIn={() => setShowAccount(true)} onSignOut={handleSignOut}
        accountDashboardRequest={accountDashboardRequest} onAccountSessionEnded={endAccountSession}
        vibe={vibe} onVibeChange={changeVibe} notificationInvitationBlocked={showAccount}
        accountStatus={accountStatus} onRetryAccount={() => setAccountRetry(attempt => attempt + 1)} />
    </div>}
    {showAccount
      ? <AccountAccess key={link} initialLink={link} onBack={exitAccount} onGuest={enter} onSignedIn={signedIn} />
      : !entered && <Welcome onGuest={enter} onSignIn={() => setShowAccount(true)} />}
  </>;
}
