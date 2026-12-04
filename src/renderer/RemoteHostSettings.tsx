import React, { useEffect, useState } from 'react';
import type { RemoteHostSettingsBridge, RemoteHostSettingsStatus } from '../domain/remote-host-controller';
import { SettingsHelp } from './SettingsHelp';

export function RemoteHostSettings({ bridge }: { bridge: RemoteHostSettingsBridge }) {
  const [status, setStatus] = useState<RemoteHostSettingsStatus | null>(null);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [address, setAddress] = useState('');
  const [hostname, setHostname] = useState('');
  const [port, setPort] = useState('8444');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    void bridge.status().then(value => {
      if (!active) return;
      setUsername(value.username);
      setStatus(value);
    }).catch(() => { if (active) { setMessage('Could not read controller settings.'); setFailed(true); } });
    return () => { active = false; };
  }, [bridge]);

  async function run(operation: () => Promise<RemoteHostSettingsStatus>, success = '') {
    if (busy) return;
    setBusy(true);
    setMessage('');
    setFailed(false);
    try {
      setStatus(await operation());
      setMessage(success);
    } catch (error) {
      setFailed(true);
      setMessage(error instanceof Error ? error.message.replace(/^Error invoking remote method '[^']+': Error: /, '') : 'Could not update the controller.');
    } finally { setBusy(false); }
  }

  return <>
    <p className="muted">Control playback and approve song requests from a browser on your private network.</p>
    <label>Host username<input value={username} autoComplete="off" maxLength={64} onChange={event => setUsername(event.currentTarget.value)} /></label>
    <label>New host password<input type="password" value={password} autoComplete="new-password" maxLength={256}
      onChange={event => setPassword(event.currentTarget.value)} /></label>
    <div className="settings-inline-help">
      <button type="button" disabled={busy || !username.trim() || password.length < 12} onClick={() => void run(async () => {
        const result = await bridge.setCredentials({ username, password });
        setPassword('');
        return result;
      }, 'Sign-in saved. Remote browsers need to sign in again.')}>Save Host Sign-In</button>
      <SettingsHelp label="Host sign-in help" text="Choose a password of at least 12 characters. Saving applies immediately on this computer and signs out existing controller sessions." />
    </div>
    {status?.url ? <>
      <p><strong>Controller URL</strong> <code>{status.url}</code></p>
      <div className="settings-inline-help">
        <button type="button" disabled={busy} onClick={() => void bridge.open().catch(() => {
          setFailed(true); setMessage('Could not open the controller in your browser.');
        })}>Open Controller</button>
        <button type="button" disabled={busy} onClick={() => void run(bridge.stop, 'Remote host controller stopped.')}>Stop Controller</button>
      </div>
    </> : <>
      <label>Private network address<select value={address} onChange={event => setAddress(event.currentTarget.value)}>
        <option value="">Choose an address</option>
        {status?.interfaces.map(item => <option value={item} key={item}>{item}</option>)}
      </select></label>
      <label>Certificate hostname<input value={hostname} onChange={event => setHostname(event.currentTarget.value)} placeholder="booth.example.net" maxLength={253} /></label>
      <label>Port<input inputMode="numeric" value={port} maxLength={5} onChange={event => setPort(event.currentTarget.value)} /></label>
      <div className="settings-inline-help">
        <button type="button" disabled={busy} onClick={() => void run(() => bridge.chooseFile('certificate'))}>Choose TLS Certificate…</button>
        {status?.certificate && <span>{status.certificate}</span>}
      </div>
      <div className="settings-inline-help">
        <button type="button" disabled={busy} onClick={() => void run(() => bridge.chooseFile('privateKey'))}>Choose TLS Private Key…</button>
        {status?.privateKey && <span>{status.privateKey}</span>}
      </div>
      <div className="settings-inline-help">
        <button type="button" disabled={busy || !status?.username || !address || !hostname.trim() || !status.certificate || !status.privateKey ||
          !/^\d{1,5}$/.test(port) || Number(port) < 1 || Number(port) > 65535}
          onClick={() => void run(() => bridge.start({ address, hostname: hostname.trim().toLowerCase(), port: Number(port) }), 'Controller is ready.')}>Start Controller</button>
        <SettingsHelp label="Controller connection help" text="The hostname must resolve to the selected address. Both KaraBooth and the controller browser must trust the matching certificate." />
      </div>
    </>}
    {message && <p role={failed ? 'alert' : 'status'}>{message}</p>}
  </>;
}
