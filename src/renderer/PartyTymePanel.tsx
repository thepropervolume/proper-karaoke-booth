import React, { useEffect, useState } from 'react';
import type { PartyTymeBridge, PartyTymeStatus } from '../domain/partytyme';
import type { Version } from '../domain';
import type { KaraFunPreparation } from '../domain/karafun';
import { Icon } from './Icon';
import { Tooltip } from './Tooltip';
export function usePartyTymeAccount(bridge?: PartyTymeBridge) {
    const [status, setStatus] = useState<PartyTymeStatus>({ state: 'disconnected', revision: 0, premium: false, persistence: 'memory-only' });
    useEffect(() => {
        if (!bridge)
            return;
        let alive = true;
        const accept = (value: PartyTymeStatus) => {
            if (alive) setStatus(current => value.revision >= current.revision ? value : current);
        };
        void bridge.status().then(v => {
            accept(v);
        }).catch(() => {
        });
        const unsubscribe = bridge.subscribe(accept);
        return () => {
            alive = false;
            unsubscribe();
        };
    }, [bridge]);
    return status;
}
export function PartyTymePanel({ bridge, status, versions }: {
    bridge?: PartyTymeBridge;
    status: PartyTymeStatus;
    versions: readonly Version[];
}) {
    const [busy, setBusy] = useState(false), [error, setError] = useState(''), [preparations, setPreparations] = useState<KaraFunPreparation[]>([]);
    useEffect(() => {
        if (!bridge)
            return;
        let alive = true;
        const refresh = () => {
            void bridge.preparations().then(v => {
                if (alive)
                    setPreparations(v);
            }).catch(() => {
            });
        };
        refresh();
        const timer = window.setInterval(refresh, 1000);
        return () => {
            alive = false;
            clearInterval(timer);
        };
    }, [bridge]);
    if (!bridge)
        return null;
    const connect = async (retry: boolean) => {
        setBusy(true);
        setError('');
        try {
            await (retry ? bridge.retrySavedSignIn() : bridge.signIn());
        }
        catch {
            setError(retry ? 'Could not check your saved sign-in. Try again.' : 'Choose a readable private credentials file containing one username:password line.');
        }
        finally {
            setBusy(false);
        }
    };
    const connected = status.state === 'connected';
    const ready = connected && status.premium;
    const signOut = async () => {
        setBusy(true); setError('');
        try { await bridge.signOut(); }
        catch { setError('Could not finish signing out.'); }
        finally { setBusy(false); }
    };
    return <section className="provider-catalog" aria-label="Party Tyme account" data-connected={ready || undefined}>
    <header className="provider-catalog__header"><h2>Party Tyme</h2>
      {ready && <span className="provider-catalog__check"><Icon name="check" /></span>}
    </header>
    <p>{ready ? 'Search and queue songs with your Karaoke Premium account.' : 'Connect your consumer Karaoke Premium account to search and queue songs.'}</p>
    <p role="status"><strong>{status.state === 'connected' ? status.premium ? 'Signed In · Premium' : 'Signed In · Premium Required' : status.state === 'connecting' ? 'Connecting…' : status.state === 'expired' ? 'Sign-In Expired' : 'Not Signed In'}</strong>{status.message ? ` · ${status.message}` : ''}</p>
    {connected && <p className="muted">{status.persistence === 'os-protected' ? 'Sign-in is remembered securely on this computer.' : 'Sign-in lasts until the app closes; secure storage is unavailable.'}</p>}
    <div className="provider-catalog__actions">
      {connected ? <button type="button" disabled>Sign In to Party Tyme…</button>
        : <Tooltip text="Choose a private text file with one username:password line for your Party Tyme consumer Premium account. A JSON file with username or email and password also works. KaraBooth remembers the verified credentials only when your operating system can encrypt them.">
          <button type="button" disabled={busy || status.state === 'connecting'} onClick={() => void connect(false)}>Sign In to Party Tyme…</button>
        </Tooltip>}
      {(connected || status.state === 'expired' || status.retrySavedSignIn) &&
        <button type="button" className="provider-catalog__sign-out" disabled={busy || status.state === 'connecting'} onClick={() => void signOut()}>Sign Out</button>}
      {!connected && status.retrySavedSignIn &&
        <button type="button" disabled={busy || status.state === 'connecting'} onClick={() => void connect(true)}>Retry Saved Sign-In</button>}
    </div>
    {connected && <button type="button" className="link provider-catalog__reconnect" disabled={busy} onClick={() => void connect(false)}>Reconnect Party Tyme…</button>}
    {error && <p role="alert">{error}</p>}
    {preparations.length > 0 && <div><h3>Song Preparation</h3>{preparations.map(item => <div key={item.versionId}><strong>{versions.find(v => v.id === item.versionId)?.title || 'Party Tyme Recording'}</strong>{' · '}{item.phase === 'ready' ? 'Ready to Play' : item.phase === 'failed' ? 'Preparation Failed' : item.phase === 'authorizing' ? 'Checking Account' : 'Preparing Video'}
      {item.phase === 'downloading' && <progress aria-label="Party Tyme preparation" value={item.total ? item.received : undefined} max={item.total || undefined}/>}
      {item.message && <p role="alert">{item.message}</p>}{item.phase === 'failed' && <button type="button" onClick={() => void bridge.retry(item.versionId).catch(() => setError('Connect and retry this recording.'))}>Retry</button>}</div>)}</div>}
  </section>;
}
