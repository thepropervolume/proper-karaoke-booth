import React, { useEffect, useState } from 'react';
import type { DropboxCloudBridge, DropboxFolder, DropboxStatus } from '../domain/dropbox-cloud';

const UNCONFIGURED: DropboxStatus = { state: 'unconfigured', availableVersionIds: [] };

export function useDropboxStatus(bridge?: DropboxCloudBridge): DropboxStatus {
  const [status, setStatus] = useState(UNCONFIGURED);
  useEffect(() => {
    if (!bridge) return;
    let current = true, receivedUpdate = false;
    const unsubscribe = bridge.subscribe(value => { receivedUpdate = true; if (current) setStatus(value); });
    void bridge.status().then(value => {
      if (current && !receivedUpdate) setStatus(value);
    }).catch(() => {});
    return () => { current = false; unsubscribe(); };
  }, [bridge]);
  return status;
}

export function DropboxCloudSettings({ bridge, status }: { bridge: DropboxCloudBridge; status: DropboxStatus }) {
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [trail, setTrail] = useState<DropboxFolder[]>([]);
  const [folders, setFolders] = useState<DropboxFolder[] | null>(null);
  const current = trail.at(-1);
  const connected = status.state === 'connected';

  const run = async <T,>(message: string, action: () => Promise<T>, finished?: (value: T) => void) => {
    if (busy) return;
    setBusy(message); setError('');
    try { const result = await action(); finished?.(result); }
    catch (failure) {
      const message = failure instanceof Error ? failure.message : 'Dropbox could not complete the request.';
      setError(message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, ''));
    } finally { setBusy(''); }
  };

  const browse = (path: DropboxFolder[]) => run('Loading folders…', () => bridge.folders(path.at(-1)?.id ?? null), available => {
    setTrail(path); setFolders(available);
  });
  const select = (folder: DropboxFolder) => run('Reading MP4 filenames from Dropbox…', () => bridge.select(folder.id), () => {
    setFolders(null); setTrail([]);
  });

  if (status.state === 'unconfigured') return null;
  return <div className="dropbox-settings">
    <p className="dropbox-settings__status" role="status">
      {busy || (connected ? status.selection
        ? `${status.availableVersionIds.length} MP4 ${status.availableVersionIds.length === 1 ? 'track' : 'tracks'} · ${status.selection.path}`
        : 'Connected. Choose a cloud folder to add its MP4 tracks.'
        : status.state === 'unavailable' ? 'Dropbox couldn’t restore your connection.' : 'Sign in to Dropbox in your browser to choose a cloud folder.')}
    </p>
    {!connected ? <button type="button" disabled={!!busy}
      onClick={() => void run('Finish signing in to Dropbox in your browser…', bridge.connect)}>Connect Dropbox…</button>
      : <div className="dropbox-settings__actions">
        <button type="button" disabled={!!busy} onClick={() => void browse([])}>
          {status.selection ? 'Change Cloud Folder…' : 'Choose Cloud Folder…'}
        </button>
        {status.selection && <button type="button" disabled={!!busy} onClick={() => void select(status.selection!)}>Refresh Folder</button>}
        <button type="button" disabled={!!busy} onClick={() => void run('Disconnecting…', bridge.disconnect, () => {
          setFolders(null); setTrail([]);
        })}>Disconnect</button>
      </div>}
    {connected && folders && <section className="dropbox-settings__picker" aria-label="Dropbox cloud folders" aria-busy={!!busy}>
      <p className="dropbox-settings__path">{current?.path ?? 'Dropbox'}</p>
      <ul aria-label="Folders">
        {folders.map(folder => <li key={folder.id}>
          <button type="button" disabled={!!busy} onClick={() => void browse([...trail, folder])}>{folder.name} <span aria-hidden="true">›</span></button>
        </li>)}
      </ul>
      {!folders.length && <p>No subfolders.</p>}
      <div className="dropbox-settings__actions">
        {current && <button type="button" disabled={!!busy} onClick={() => void browse(trail.slice(0, -1))}>Back</button>}
        {current && <button type="button" disabled={!!busy} onClick={() => void select(current)}>Use This Folder</button>}
        <button type="button" disabled={!!busy} onClick={() => { setFolders(null); setTrail([]); }}>Close Folder Picker</button>
      </div>
    </section>}
    {error && <p role="alert">{error}</p>}
  </div>;
}
