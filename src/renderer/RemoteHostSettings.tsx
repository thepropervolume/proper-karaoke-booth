import React, { useEffect, useRef, useState } from 'react';
import { canonicalAccountEmail } from '../domain/account-email';
import { MIN_CONTROLLER_PASSWORD_LENGTH, type RemoteHostSettingsBridge, type RemoteHostSettingsStatus } from '../domain/remote-host-controller';
import { mobileCoHostRoomLink, validateSessionSlug, type InternetSessionBridge, type InternetSessionStatus } from '../remote/internet-session-control';
import { SettingsHelp } from './SettingsHelp';
import { Icon } from './Icon';
import './remote-host-settings.scss';

export function RemoteHostSettings({ bridge, room, onManageLiveQueue, onManageCoHosts }: {
  bridge: RemoteHostSettingsBridge; room: InternetSessionBridge;
  onManageLiveQueue(): void; onManageCoHosts(): void;
}) {
  const [status, setStatus] = useState<InternetSessionStatus | null>(null);
  const [statusFailed, setStatusFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ text: string; error?: boolean }>();
  const [grantNotice, setGrantNotice] = useState<{ text: string; error?: boolean }>();
  const [email, setEmail] = useState('');
  const running = useRef(false);
  useEffect(() => {
    let active = true, received = false;
    const update = (value: InternetSessionStatus) => {
      if (!active) return;
      received = true;
      setStatus(value);
      setStatusFailed(false);
    };
    const unsubscribe = room.subscribe(update);
    void room.status().then(value => { if (!received) update(value); })
      .catch(() => { if (active && !received) setStatusFailed(true); });
    return () => { active = false; unsubscribe(); };
  }, [room]);

  async function run(action: () => Promise<void>, fallback: string, success = '', notify = setNotice, applied?: () => void) {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    notify(undefined);
    try {
      await action();
      applied?.();
      if (success) notify({ text: success });
    } catch (error) {
      notify({ text: error instanceof Error && error.message
        ? error.message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '') : fallback, error: true });
    } finally {
      running.current = false;
      setBusy(false);
    }
  }
  const link = mobileCoHostRoomLink(status);
  const roomCode = status?.suggestedSlug ?? '';
  const canStart = status?.state === 'stopped' && status.available && !!status.coHosts && !validateSessionSlug(roomCode);
  const connecting = status?.state === 'starting' || status?.state === 'reconnecting' || status?.state === 'stopping';
  const emailGrants = status?.coHosts?.emailGrants;
  const permanent = status?.coHosts?.permanent ?? [];
  const grantEmail = () => {
    if (running.current || !emailGrants) return;
    const address = canonicalAccountEmail(email);
    if (!address) { setGrantNotice({ text: 'Enter a valid KaraBooth account email address.', error: true }); return; }
    if (emailGrants?.some(grant => grant.email === address)) {
      setGrantNotice({ text: 'That email address already has permanent access.' });
      return;
    }
    if (room.changeCoHost) void run(() => room.changeCoHost!({ action: 'grant-email', email: address }),
      'Could not grant co-host access.', 'Permanent co-host access saved.', setGrantNotice, () => setEmail(''));
  };

  return <div className="settings-remote-host">
    <p>Send the room link to your co-host. To grant access for this room only, choose <strong>Manage Co-Hosts</strong> after they join. Playback will appear on their phone.</p>
    {link ? <>
      <label>Room link<input type="url" readOnly value={link} onFocus={event => event.currentTarget.select()} /></label>
      <div className="settings-inline-help">
        <button type="button" className="primary" disabled={busy || !room.useCoHostLink}
          onClick={() => void run(() => room.useCoHostLink!('copy'), 'Could not copy the room link.', 'Room link copied.')}>Copy Room Link</button>
        <button type="button" disabled={busy || !room.useCoHostLink}
          onClick={() => void run(() => room.useCoHostLink!('open'), 'Could not open the room link.')}>Open Room</button>
        <button type="button" onClick={onManageCoHosts}>Manage Co-Hosts…</button>
      </div>
    </> : <>
      <p className="muted" role="status">{statusFailed ? 'Could not read Live Queue status.' :
        status?.state === 'online' && status.admissionsOpen === false ? 'Turn Live Queue back on to let a phone join.' :
        status?.state === 'online' ? 'Co-host access is unavailable for this room.' :
        connecting || status?.state === 'failed' ? status?.message :
        status ? 'Start Live Queue to get a link for your phone.' : 'Checking Live Queue…'}</p>
      <div className="settings-inline-help">
        {canStart && <button type="button" className="primary" disabled={busy}
          onClick={() => void run(() => room.start({ slug: roomCode }), 'Could not start Live Queue.')}>Start Live Queue</button>}
        <button type="button" disabled={busy} onClick={onManageLiveQueue}>Go to Live Queue</button>
        <button type="button" onClick={onManageCoHosts}>Manage Co-Hosts…</button>
      </div>
    </>}
    {notice && <p role={notice.error ? 'alert' : 'status'}>{notice.text}</p>}
    <section className="settings-remote-host__cohosts" aria-labelledby="settings-permanent-cohosts">
      <h4 id="settings-permanent-cohosts">Permanent co-hosts</h4>
      <p>Add a verified The Proper Volume or KaraBooth account to let that singer control playback and the queue whenever they join an internet room on this desktop profile. Changes save immediately.</p>
      {emailGrants && room.changeCoHost ? <>
        <div className="settings-field">
          <div className="settings-control-help"><label htmlFor="cohost-account-email">Co-host account email</label>
            <SettingsHelp label="Verified co-host account help" text="For accounts created with a password and an unverified email, use Manage Co-Hosts after they join." /></div>
          <input id="cohost-account-email" type="text" inputMode="email" autoComplete="off" autoCapitalize="none" spellCheck={false}
          maxLength={254} value={email} onChange={event => { setEmail(event.currentTarget.value); setGrantNotice(undefined); }}
          onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); grantEmail(); } }} disabled={busy} />
        </div>
        <div><button type="button" className="primary" onClick={grantEmail} disabled={busy || !email.trim()}>Grant Permanent Access</button></div>
      </> : <p className="muted">{status || statusFailed ? 'The co-host email list is unavailable.' : 'Checking co-host email access…'}</p>}
      {!!(emailGrants?.length || permanent.length) && room.changeCoHost && <ul className="settings-remote-host__grants" aria-label="Permanent co-hosts">
        {emailGrants?.map(grant => <li key={grant.email}>
          <div><strong>{grant.email}</strong><small>{grant.linked ? 'Account linked' : 'Waiting for verified sign-in'}</small></div>
          <button type="button" disabled={busy} aria-label={'Revoke permanent access for ' + grant.email}
            onClick={() => void run(() => room.changeCoHost!({ action: 'remove-email', email: grant.email }),
              'Could not revoke co-host access.', 'Permanent co-host access revoked.', setGrantNotice)}>Revoke</button>
        </li>)}
        {permanent.map(grant => <li key={grant.key}>
          <div><strong>{grant.name}</strong><small>Granted from a room</small></div>
          <button type="button" disabled={busy} aria-label={'Revoke permanent access for ' + grant.name}
            onClick={() => void run(() => room.changeCoHost!({ action: 'remove-permanent', key: grant.key }),
              'Could not revoke co-host access.', 'Permanent co-host access revoked.', setGrantNotice)}>Revoke</button>
        </li>)}
      </ul>}
      {grantNotice && <p role={grantNotice.error ? 'alert' : 'status'}>{grantNotice.text}</p>}
    </section>
    <details className="settings-remote-host__advanced">
      <summary>Advanced private-network controller</summary>
      <div className="settings-remote-host__local"><PrivateNetworkControllerSettings bridge={bridge} /></div>
    </details>
  </div>;
}

function PrivateNetworkControllerSettings({ bridge }: { bridge: RemoteHostSettingsBridge }) {
  const [status, setStatus] = useState<RemoteHostSettingsStatus | null>(null);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [savedPassword, setSavedPassword] = useState('');
  const [passwordVisible, setPasswordVisible] = useState(false);
  const [address, setAddress] = useState('');
  const [hostname, setHostname] = useState('');
  const [port, setPort] = useState('8444');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [failed, setFailed] = useState(false);
  const [revealing, setRevealing] = useState(false);
  const revealAttempt = useRef(0);

  function hidePassword() {
    ++revealAttempt.current;
    setPasswordVisible(false);
    setSavedPassword('');
    setRevealing(false);
  }

  useEffect(() => {
    let active = true;
    void bridge.status().then(value => {
      if (!active) return;
      setUsername(value.username);
      setStatus(value);
    }).catch(() => { if (active) { setMessage('Could not read controller settings.'); setFailed(true); } });
    return () => { active = false; };
  }, [bridge]);
  useEffect(() => {
    const hide = () => hidePassword();
    window.addEventListener('blur', hide);
    return () => { ++revealAttempt.current; window.removeEventListener('blur', hide); };
  }, []);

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

  async function togglePassword() {
    if (revealing) return;
    if (passwordVisible) { hidePassword(); return; }
    if (password) { setPasswordVisible(true); return; }
    const attempt = ++revealAttempt.current;
    setRevealing(true);
    try {
      const value = await bridge.revealPassword();
      if (attempt !== revealAttempt.current) return;
      setSavedPassword(value);
      setPasswordVisible(true);
    } catch {
      if (attempt === revealAttempt.current) {
        setFailed(true);
        setMessage('Could not display the saved password. You can save a new password.');
      }
    } finally {
      if (attempt === revealAttempt.current) setRevealing(false);
    }
  }

  return <>
    <p className="muted">Control playback and approve song requests from a browser on your private network.</p>
    <label>Host username<input value={username} autoComplete="off" maxLength={64} onChange={event => setUsername(event.currentTarget.value)} /></label>
    <div className="settings-remote-host__password" onBlur={event => {
      if (!event.currentTarget.contains(event.relatedTarget)) hidePassword();
    }}>
      <label htmlFor="private-controller-password">Host password</label>
      <div>
        <input id="private-controller-password" type={passwordVisible ? 'text' : 'password'} value={password || savedPassword}
          autoComplete="new-password" maxLength={256} spellCheck={false}
          onChange={event => { ++revealAttempt.current; setRevealing(false); setSavedPassword(''); setPassword(event.currentTarget.value); }} />
        <button type="button" className="icon-button" aria-label={passwordVisible ? 'Hide controller password' : 'Show controller password'}
          aria-pressed={passwordVisible} aria-busy={revealing} disabled={!password && !status?.canRevealPassword}
          onClick={() => void togglePassword()}><Icon name={passwordVisible ? 'eye-off' : 'eye'} /></button>
      </div>
    </div>
    <div className="settings-inline-help">
      <button type="button" disabled={busy || !username.trim() || [...password].length < MIN_CONTROLLER_PASSWORD_LENGTH} onClick={() => void run(async () => {
        const result = await bridge.setCredentials({ username, password });
        setPassword('');
        hidePassword();
        return result;
      }, 'Sign-in saved. Remote browsers need to sign in again.')}>Save Host Sign-In</button>
      <SettingsHelp label="Host sign-in help" text={`Choose at least ${MIN_CONTROLLER_PASSWORD_LENGTH} characters. Saving signs out controller sessions. Saved passwords can be displayed when secure device storage is available.`} />
    </div>
    {status?.url ? <>
      <p><strong>Controller URL</strong> <code>{status.url}</code></p>
      <div className="settings-inline-help">
        <button type="button" disabled={busy} onClick={() => void bridge.copyUrl().then(() => {
          setFailed(false); setMessage('Controller URL copied.');
        }).catch(() => { setFailed(true); setMessage('Could not copy the controller URL.'); })}>Copy Controller URL</button>
        <button type="button" disabled={busy} onClick={() => void bridge.open().catch(() => {
          setFailed(true); setMessage('Could not open the controller in your browser.');
        })}>View Live Controller</button>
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
