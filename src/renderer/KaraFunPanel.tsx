import React, { useEffect, useState } from 'react';
import { karaFunAccountReady, type KaraFunAccountStatus, type KaraFunBridge, type KaraFunPreparation } from '../domain/karafun';
import type { Version } from '../domain';
import { Icon } from './Icon';
import { Tooltip } from './Tooltip';
export function useKaraFunAccount(bridge: KaraFunBridge) {
  const [status, setStatus] = useState<KaraFunAccountStatus>({ state: 'disconnected', revision: 0, persistence: 'memory-only' });
  useEffect(() => {
    let alive = true, received = false;
    const update = (value: KaraFunAccountStatus) => {
      if (alive) setStatus(current => value.revision >= current.revision ? value : current);
    };
    const unsubscribe = bridge.subscribe(value => { received = true; update(value); });
    void bridge.status().then(value => { if (!received) update(value); }).catch(() => {});
    return () => { alive = false; unsubscribe(); };
  }, [bridge]);
  return status;
}
export function KaraFunPanel({ bridge, status, versions }: { bridge: KaraFunBridge; status: KaraFunAccountStatus; versions: readonly Version[] }) {
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const connected = karaFunAccountReady(status);
  const playbackSignInRequired = status.state === 'connected' && status.reauthenticationRequired;
  const [preparations, setPreparations] = useState<KaraFunPreparation[]>([]);
  useEffect(() => { let alive = true; const refresh = () => { void bridge.preparations().then(value => { if (alive) setPreparations(value); }).catch(() => {}); }; refresh(); const timer = window.setInterval(refresh, 1000); return () => { alive = false; clearInterval(timer); }; }, [bridge]);
  const connect = async (mode: 'retry' | 'manual' | 'file') => {
    setBusy(true); setError('');
    try {
      if (mode === 'retry') await bridge.retrySavedSignIn();
      else if (mode === 'file') await bridge.signInWithCredentials();
      else await bridge.signIn();
    } catch {
      setError(mode === 'file' ? 'Choose a readable private credentials file containing one username:password line.' :
        mode === 'retry' ? 'Could not check your saved sign-in. Try again.' : 'Sign-in did not finish. Retry in the KaraFun sign-in window.');
    } finally { setBusy(false); }
  };
  const signOut = async () => {
    setBusy(true); setError('');
    try { await bridge.signOut(); }
    catch { setError('Could not finish signing out.'); }
    finally { setBusy(false); }
  };
  return <section className="provider-catalog" aria-label="KaraFun account" data-connected={connected || undefined}>
    <header className="provider-catalog__header"><h2>KaraFun</h2>
      {connected && <span className="provider-catalog__check"><Icon name="check" /></span>}
    </header>
    <p>Search and queue with your existing subscription.</p>
    <p role="status"><strong>{connected ? 'Signed In' : playbackSignInRequired ? 'Playback Sign-In Required' : status.state === 'connecting' ? 'Signing In…' : status.state === 'expired' ? 'Sign-In Expired' : 'Not Signed In'}</strong>{status.message ? ` · ${status.message}` : ''}</p>
    {status.state === 'connected' && <p className="muted">{status.persistence === 'os-protected' ? 'Sign-in is remembered securely on this computer.' : 'Secure session storage is unavailable; sign-in lasts until the app closes.'}</p>}
    {status.state === 'expired' && <p className="muted">Sign in again to renew your KaraFun session. KaraBooth can submit the official form once with your securely saved credentials.</p>}
    <div className="provider-catalog__actions">
      <button type="button" disabled={connected || busy || status.state === 'connecting'} onClick={() => void connect('manual')}>{playbackSignInRequired ? 'Re-authenticate KaraFun' : 'Sign In to KaraFun'}</button>
      {connected && status.playbackReconnectAvailable && <button type="button" disabled={busy} onClick={() => void connect('manual')}>Re-authenticate KaraFun</button>}
      {(status.state === 'connected' || status.state === 'expired' || status.retrySavedSignIn) &&
        <button type="button" className="provider-catalog__sign-out" disabled={busy || status.state === 'connecting'} onClick={() => void signOut()}>Sign Out</button>}
      {!connected && status.retrySavedSignIn &&
        <button type="button" disabled={busy || status.state === 'connecting'} onClick={() => void connect('retry')}>Retry Saved Sign-In</button>}
      {!connected && <Tooltip text="Choose a private text file with one username:password line. Submit the filled official form to verify your credentials. KaraBooth can remember verified credentials in your operating system’s secure storage.">
        <button type="button" disabled={busy || status.state === 'connecting'} onClick={() => void connect('file')}>Use Credentials File…</button>
      </Tooltip>}
    </div>
    {error && <p role="alert">{error}</p>}
    {preparations.length > 0 && <div><h3>Song Preparation</h3>{preparations.map(item => <div key={item.versionId}>
      <strong>{versions.find(version => version.id === item.versionId)?.artist} — {versions.find(version => version.id === item.versionId)?.title || 'KaraFun Recording'}</strong>{' · '}
      <span>{item.phase === 'ready' ? 'Ready to Play' : item.phase === 'failed' ? 'Preparation Failed' : item.phase === 'authorizing' ? 'Checking Account' : item.phase === 'checking' ? 'Verifying Song' : 'Downloading Song'}</span>
      {item.phase === 'downloading' && <progress aria-label="KaraFun download" value={item.total ? item.received : undefined} max={item.total || undefined} />}
      {item.message && <p role="alert">{item.message}</p>}
      {item.phase === 'failed' && <button type="button" onClick={() => void bridge.retry(item.versionId).catch(() => setError('Sign in and retry this recording.'))}>Retry</button>}
    </div>)}</div>}
  </section>;
}
