import React, { useEffect, useState } from 'react';
import { INITIAL_MANAGED_LIBRARY_STATUS, type ManagedLibraryBridge, type ManagedLibraryStatus } from '../domain/managed-library';
import type { RemoteTransferProtocol } from '../domain/remote-transfer';

export function useManagedLibraryStatus(bridge?: ManagedLibraryBridge): ManagedLibraryStatus {
  const [status, setStatus] = useState(INITIAL_MANAGED_LIBRARY_STATUS);
  useEffect(() => {
    if (!bridge) return;
    let current = true, updated = false;
    const unsubscribe = bridge.subscribe(value => { updated = true; setStatus(value); });
    void bridge.status().then(value => { if (current && !updated) setStatus(value); }, () => {});
    return () => { current = false; unsubscribe(); };
  }, [bridge]);
  return status;
}

export function ManagedLibrarySettings({ bridge, status }: { bridge: ManagedLibraryBridge; status: ManagedLibraryStatus }) {
  const drive = status.sources['google-drive'];
  const server = status.sources.ftp;
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [protocol, setProtocol] = useState<RemoteTransferProtocol>('sftp');
  const [formOpen, setFormOpen] = useState(false);

  async function run(label: string, operation: () => Promise<ManagedLibraryStatus>, success?: string) {
    if (busy) return;
    setBusy(label); setError(''); setNotice('');
    try { await operation(); if (success) setNotice(success); }
    catch (error) {
      const message = error instanceof Error ? error.message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '') : '';
      setError(message || 'The source operation failed. Please try again.');
    } finally { setBusy(''); }
  }

  const count = (size: number) => `${size} MP4 ${size === 1 ? 'track' : 'tracks'}`;
  return <div className="managed-library-settings" aria-busy={!!busy}>
    {drive.supported && <section className="managed-library-source" aria-label="Google Drive">
      <h4>Google Drive</h4>
      <p>Choose a folder from Google Drive for desktop in Stream files mode. KaraBooth follows linked shared folders and opens videos when needed.</p>
      {drive.label && <p><strong>{drive.label}</strong> · {drive.connected ? count(drive.count) : 'Open Google Drive for desktop and refresh the folder.'}</p>}
      {!!drive.skippedUnavailable && <p>{drive.skippedUnavailable} folders or links could not be opened. Check access in Drive and refresh.</p>}
      <div className="managed-library-actions">
        <button type="button" disabled={!!busy} onClick={() => void run('Indexing Google Drive…', () => bridge.chooseDriveFolder())}>
          {drive.label ? 'Choose Another Drive Folder…' : 'Choose Google Drive Folder…'}
        </button>
        {drive.label && <>
          <button type="button" disabled={!!busy} onClick={() => void run('Refreshing Google Drive…', () => bridge.refresh('google-drive'), 'Google Drive refreshed.')}>Refresh Google Drive</button>
          <button type="button" disabled={!!busy} onClick={() => void run('Disconnecting Google Drive…', () => bridge.disconnect('google-drive'))}>Disconnect Google Drive</button>
        </>}
      </div>
    </section>}
    {server.supported && <section className="managed-library-source" aria-label="FTP and SFTP">
      <h4>FTP / SFTP</h4>
      <p>Connect a remote folder. KaraBooth indexes its MP4s and saves a local copy when a video is first played.</p>
      {server.connected && <p><strong>{server.label}</strong> · {count(server.count)}</p>}
      <div className="managed-library-actions">
        {server.connected ? <>
          <button type="button" disabled={!!busy} onClick={() => void run('Refreshing the server…', () => bridge.refresh('ftp'), 'Server folder refreshed.')}>Refresh Server Folder</button>
          <button type="button" disabled={!!busy} onClick={() => void run('Disconnecting the server…', () => bridge.disconnect('ftp'))}>Disconnect Server</button>
        </> : <button type="button" aria-expanded={formOpen} disabled={!!busy}
          onClick={() => { setError(''); setFormOpen(!formOpen); }}>{formOpen ? 'Cancel' : 'Connect Server…'}</button>}
        <button type="button" disabled={!!busy} onClick={() => void run('Clearing the video cache…', () => bridge.clearTransferCache(), 'Server video cache cleared.')}>Clear Server Video Cache</button>
      </div>
      {!server.connected && formOpen && <div className="managed-library-form">
        <label>Protocol<select value={protocol} disabled={!!busy} onChange={event => setProtocol(event.target.value as RemoteTransferProtocol)}>
          <option value="sftp">SFTP</option>
          <option value="ftps">FTPS (explicit TLS)</option>
          <option value="ftp">FTP (unencrypted)</option>
        </select></label>
        {protocol === 'ftp' && <p>FTP sends credentials and videos unencrypted. Use SFTP or FTPS on shared networks.</p>}
        <form className="managed-library-form" onSubmit={event => {
          event.preventDefault();
          const form = event.currentTarget;
          const fields = new FormData(form);
          const port = fields.get('port');
          void run('Connecting and indexing the server…', async () => {
            const result = await bridge.connectTransfer({
              protocol, host: String(fields.get('host')), port: port ? Number(port) : protocol === 'sftp' ? 22 : 21,
              username: String(fields.get('username')), password: String(fields.get('password')),
              directory: String(fields.get('directory')),
              ...(protocol === 'sftp' ? { hostKeyFingerprint: String(fields.get('host-key')) } : {}),
            });
            form.reset();
            setFormOpen(false);
            return result;
          });
        }}>
          <label>Server hostname or IP<input name="host" placeholder="media.example.com" maxLength={253} required disabled={!!busy} /></label>
          <label>Port<input name="port" type="number" min={1} max={65535} placeholder={protocol === 'sftp' ? '22' : '21'} disabled={!!busy} /></label>
          <label>Username<input name="username" autoComplete="off" maxLength={256} required disabled={!!busy} /></label>
          <label>Password<input name="password" type="password" autoComplete="new-password" maxLength={4096} required disabled={!!busy} /></label>
          <label>Remote folder<input name="directory" placeholder="/karaoke" defaultValue="/" maxLength={4096} required disabled={!!busy} /></label>
          {protocol === 'sftp' && <label>Server host key fingerprint<input name="host-key" placeholder="SHA256:…" maxLength={52} required disabled={!!busy} />
            <small>Use the SHA256 fingerprint from your server administrator.</small></label>}
          <div className="managed-library-actions"><button type="submit" disabled={!!busy}>Connect and Index Folder</button></div>
        </form>
      </div>}
    </section>}
    {error && <p role="alert">{error}</p>}
    {(busy || notice) && <p role="status">{busy || notice}</p>}
  </div>;
}
