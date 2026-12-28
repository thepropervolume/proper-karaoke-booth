import React, { useEffect, useState } from 'react';
import type { InternetSessionBridge, InternetSessionStatus } from '../remote/internet-session-control';

export function LiveQueuePreferenceActions({ bridge }: { bridge: InternetSessionBridge }) {
  const [status, setStatus] = useState<InternetSessionStatus>();
  const [working, setWorking] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    let received = false;
    const unsubscribe = bridge.subscribe(value => {
      received = true;
      if (active) setStatus(value);
    });
    void bridge.status().then(value => {
      if (active && !received) setStatus(value);
    }).catch(() => { if (active && !received) setError('Could not read Live Queue status.'); });
    return () => { active = false; unsubscribe(); };
  }, [bridge]);

  const active = (status?.state === 'online' || status?.state === 'reconnecting') && status.admissionsOpen !== false;
  const busy = working || status?.state === 'starting' || status?.state === 'stopping';
  const requiresCode = status?.state === 'stopped' && !status.suggestedSlug;
  const run = async (action?: () => Promise<void>) => {
    if (busy || !action) return;
    setWorking(true);
    setCopied(false);
    setError('');
    try { await action(); }
    catch (error) {
      setError(error instanceof Error
        ? error.message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '')
        : 'Could not update Live Queue.');
    } finally { setWorking(false); }
  };
  return <>
    <div className="settings-inline-help" role="group" aria-label="Live Queue actions">
      <button type="button" aria-pressed={active} disabled={busy || !status?.available || requiresCode || !bridge.toggle || status.recoveryAvailable}
        onClick={() => void run(bridge.toggle)}>Enable Live Queue Mode</button>
      {status?.recoveryAvailable && <button type="button" disabled={busy || !status.available || !bridge.resume}
        onClick={() => void run(bridge.resume)}>Resume Live Queue</button>}
      {(status?.recoveryAvailable || status?.state === 'failed') && <button type="button" disabled={busy}
        onClick={() => void run(() => bridge.stop())}>End Session</button>}
      <button type="button" disabled={busy || status?.state !== 'online'} onClick={() => {
        setCopied(false);
        setError('');
        void window.tpv.runPreferenceAction('copyLiveQueueQr').then(() => setCopied(true))
          .catch(() => setError('Could not copy the Live Queue QR code.'));
      }}>Copy QR Code Image</button>
    </div>
    {requiresCode && <p className="muted">Choose a room code in the Live Queue workspace to start your first session.</p>}
    {copied && <p role="status">Live Queue QR code copied.</p>}
    {error && <p role="alert">{error}</p>}
  </>;
}
