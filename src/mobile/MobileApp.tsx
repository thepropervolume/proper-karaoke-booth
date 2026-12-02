import { useEffect, useState } from 'react';
import { SingerWorkspace } from './SingerWorkspace';
import { AccountAccess, Welcome } from './MobileOnboarding';
import { MobileHttpError } from './api';
import {
  accountLinkToken, knownSessionToken, readAccount, rememberSessionToken, signOut,
  type SignedInAccount,
} from './account';
import { takeWebsiteAccountReturn, takeWebsiteLaunch } from './website-sign-in';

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
  if (!location.hash.startsWith('#accountLink=')) return;
  const token = accountLinkToken(location.href);
  history.replaceState(null, '', location.pathname + location.search);
  return token ?? undefined;
}

export function MobileApp() {
  const [siteReturn, setSiteReturn] = useState(takeWebsiteAccountReturn);
  const [siteLaunch, setSiteLaunch] = useState(takeWebsiteLaunch);
  const [link, setLink] = useState(takeAccountLink);
  const [entered, setEntered] = useState(() => entersRooms() || welcomeComplete());
  const [showAccount, setShowAccount] = useState(() => !!link || !!siteReturn || siteLaunch ||
    location.pathname === '/app/' && new URLSearchParams(location.search).get('account') === '1');
  const [linkUsed, setLinkUsed] = useState(false);
  const [session, setSession] = useState<SignedInAccount | null>(null);
  const [accountDashboardRequest, setAccountDashboardRequest] = useState(0);

  useEffect(() => {
    const token = knownSessionToken();
    if (!token) return;
    const controller = new AbortController();
    void readAccount(token, controller.signal).then(account => {
      if (!controller.signal.aborted && knownSessionToken() === token) setSession({ token, account });
    }).catch(error => {
      if (!controller.signal.aborted && knownSessionToken() === token && error instanceof MobileHttpError && error.status === 401) {
        rememberSessionToken(null);
      }
    });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    const handleLink = () => {
      const website = takeWebsiteAccountReturn();
      if (website) {
        setSiteReturn(website);
        setShowAccount(true);
        return;
      }
      const next = takeAccountLink();
      if (!next) return;
      setSiteReturn(undefined);
      setSiteLaunch(false);
      setLink(next);
      setLinkUsed(false);
      setShowAccount(true);
    };
    window.addEventListener('hashchange', handleLink);
    return () => window.removeEventListener('hashchange', handleLink);
  }, []);

  function exitAccount() {
    setShowAccount(false);
    setLinkUsed(true);
    setSiteLaunch(false);
    setSiteReturn(undefined);
    if (location.pathname === '/app/') {
      const url = new URL(location.href);
      if (url.searchParams.has('account')) {
        url.searchParams.delete('account');
        history.replaceState(null, '', url.pathname + url.search + url.hash);
      }
    }
  }

  function enter() {
    try { localStorage.setItem(enteredKey, 'yes'); } catch { /* Guest access does not require storage. */ }
    setEntered(true);
    exitAccount();
  }

  function signedIn(next: SignedInAccount, intent?: 'registered') {
    rememberSessionToken(next.token);
    setSession(next);
    if (intent === 'registered') setAccountDashboardRequest(current => current + 1);
    enter();
  }

  function handleSignOut() {
    const token = session?.token ?? knownSessionToken();
    if (knownSessionToken() === token) rememberSessionToken(null);
    setSession(null);
    if (token) void signOut(token).catch(() => {});
  }

  function endAccountSession(token: string) {
    if (knownSessionToken() === token) rememberSessionToken(null);
    setSession(current => current?.token === token ? null : current);
  }

  return <>
    {entered && <div className="intro-hidden" hidden={showAccount} inert={showAccount}>
      <SingerWorkspace accountSession={session} onSignIn={() => setShowAccount(true)} onSignOut={handleSignOut}
        accountDashboardRequest={accountDashboardRequest} onAccountSessionEnded={endAccountSession} />
    </div>}
    {showAccount
      ? <AccountAccess key={siteReturn && 'code' in siteReturn ? siteReturn.code : linkUsed ? undefined : link}
        initialLink={linkUsed ? undefined : link} siteReturn={siteReturn} siteLaunch={siteLaunch}
        onBack={exitAccount} onGuest={enter} onSignedIn={signedIn} />
      : !entered && <Welcome onGuest={enter} onSignIn={() => setShowAccount(true)} />}
  </>;
}
