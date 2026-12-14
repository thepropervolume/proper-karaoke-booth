import React, { useEffect, useState } from 'react';
import type { Settings } from '../domain/settings';
import type { SingerScreenBridge, SingerScreenUiStatus } from './SingerPreview';

export function SingerScreensPanel({ bridge, settings, onSave }: { bridge: SingerScreenBridge; settings: Settings; onSave(patch: Partial<Settings>): Promise<void> }) {
  const [status, setStatus] = useState<SingerScreenUiStatus | null>(null), [busy, setBusy] = useState(false), [message, setMessage] = useState('');
  useEffect(() => { let alive = true; const refresh = () => void bridge.status().then(value => { if (alive) setStatus(value); }).catch(() => { if (alive) setMessage('Singer-screen sharing status is unavailable.'); }); refresh(); const timer = window.setInterval(refresh, 2000); return () => { alive = false; window.clearInterval(timer); }; }, [bridge, settings]);
  const sharing = status?.status === 'running' || status?.status === 'error' && settings.singerScreenEnabled;
  const retry = async () => {
    setBusy(true);
    setMessage('');
    try { setStatus(await bridge.retry()); }
    catch { setMessage('Could not retry sharing.'); }
    finally { setBusy(false); }
  };
  const toggle = async () => {
    if (!sharing && settings.singerScreenEnabled) return retry();
    setBusy(true);
    setMessage('');
    try {
      await onSave({ singerScreenEnabled: !sharing });
      setStatus(await bridge.status());
    } catch { setMessage('Could not change singer-screen sharing.'); }
    finally { setBusy(false); }
  };
  const copy = (url: string) => void bridge.copyUrl(url).then(
    () => setMessage('Singer-screen link copied.'),
    () => setMessage('Could not copy the link. Refresh the addresses and try again.'),
  );
  return <details className="workspace-disclosure">
    <summary>LAN Singer Screens</summary>
    <section className="lan-screen-panel" aria-label="LAN singer screens">
      <p className="muted">Share lyrics on this network. Audio stays on the host.</p>
      <button type="button" className={sharing ? '' : 'primary'} disabled={busy || status === null} onClick={() => void toggle()}>{sharing ? 'Stop Singer-Screen Sharing' : 'Start Singer-Screen Sharing'}</button>
      {status?.status === 'running' && <>
        <p>{status.viewers} / {status.maximumViewers} browsers connected</p>
        {status.localUrl ? <SingerScreenAddress url={status.localUrl} useHostname onCopy={copy} />
          : <p className="muted">Local computer name unavailable. Use one of the addresses below.</p>}
        <details className="lan-screen-addresses">
          <summary>View All URLs</summary>
          <div>
            {status.urls.map(url => <SingerScreenAddress key={url} url={url} onCopy={copy} />)}
            <p className="muted">Use a private address on the same network as the host.</p>
            <button type="button" disabled={busy} onClick={() => void retry()}>Refresh Addresses</button>
          </div>
        </details>
      </>}
      {status?.status === 'error' && <><p role="alert">{status.message || 'Could not open the singer-screen port. Choose a different port in Preferences → Singer Display.'}</p><button type="button" disabled={busy} onClick={() => void retry()}>Retry Sharing</button></>}
      {message && <p role="status">{message}</p>}
      <p className="muted">Anyone who can reach this LAN port can view the singer screen while sharing is enabled. It does not expose host controls. Keep the port private to the venue; internet remote requests use a separate Remote Session link.</p>
    </section>
  </details>;
}

function SingerScreenAddress({ url, useHostname, onCopy }: { url: string; useHostname?: boolean; onCopy(url: string): void }) {
  const address = new URL(url);
  const loopback = address.hostname === '127.0.0.1' || address.hostname === '[::1]';
  return <div className="lan-screen-address">
    {loopback && <small>This computer only</small>}
    <div className="lan-screen-link">
      <input aria-label={useHostname ? 'Local computer address' : `Singer screen address ${url}`} readOnly
        value={useHostname ? address.host : url} onFocus={event => event.currentTarget.select()} />
      <button type="button" aria-label={`Copy ${useHostname ? 'local computer link' : `link for ${address.host}`}`}
        onClick={() => onCopy(url)}>Copy Link</button>
    </div>
  </div>;
}
