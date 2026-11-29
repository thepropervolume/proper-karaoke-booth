import React, { useEffect, useState } from 'react';
import { DESKTOP_UPDATE_LABELS, DESKTOP_UPDATE_MODES, isDesktopUpdateMode, type DesktopUpdateMode, type DesktopUpdateStatus } from '../domain/desktop-update-preference';
import { SettingsHelp } from './SettingsHelp';

export function DesktopUpdateSettings({ mode, onChange }: { mode: DesktopUpdateMode; onChange: (value: DesktopUpdateMode) => void }) {
  const [status, setStatus] = useState<DesktopUpdateStatus>({ phase: 'idle' });
  const [installError, setInstallError] = useState('');
  useEffect(() => {
    let mounted = true;
    let received = false;
    const unsubscribe = window.tpv.onDesktopUpdate(value => { received = true; setStatus(value); });
    void window.tpv.desktopUpdateStatus().then(value => { if (mounted && !received) setStatus(value); }).catch(() => {});
    return () => { mounted = false; unsubscribe(); };
  }, []);
  const unavailable = status.phase === 'unavailable';
  const message = status.message ?? (status.phase === 'checking' ? 'Checking or downloading updates…' :
    status.phase === 'current' ? 'You’re running the latest available version.' :
    status.phase === 'available' ? 'Booth ' + status.version + ' is available.' :
    status.phase === 'downloaded' ? 'Booth ' + status.version + ' is ready.' : '');
  return <>
      <div className="settings-field">
        <div className="settings-control-help"><label htmlFor="desktop-update-mode">Available Updates Mechanism</label>
          <SettingsHelp label="Update behavior help" text="Notify me checks on startup. Download Only saves an installer for later. Download and Install applies the update when you quit normally. Do Nothing turns off automatic checks. Your system installer may ask for confirmation." /></div>
        <select id="desktop-update-mode" value={mode} onChange={event => {
          const selected = event.currentTarget.value;
          if (isDesktopUpdateMode(selected)) onChange(selected);
        }}>
          {DESKTOP_UPDATE_MODES.map(value => <option key={value} value={value}>{DESKTOP_UPDATE_LABELS[value]}</option>)}
        </select>
      </div>
      <div className="settings-inline-help">
        <button type="button" disabled={unavailable || status.phase === 'checking'} onClick={() => void window.tpv.checkDesktopUpdate().catch(() => {})}>Check Now</button>
        {status.phase === 'available' && <button type="button" onClick={() => void window.tpv.downloadDesktopUpdate().catch(() => {})}>Download Update</button>}
        {status.phase === 'downloaded' && <button type="button" onClick={() => void window.tpv.revealDesktopUpdate().catch(() => setStatus({ phase: 'error', message: 'The downloaded update could not be opened. Check for updates again.' }))}>Show Download</button>}
        {status.installable && ['available', 'downloaded'].includes(status.phase) && <button type="button" onClick={() => {
          setInstallError('');
          void window.tpv.installDesktopUpdate().catch(error => setInstallError(error instanceof Error ?
            error.message.replace(/^Error invoking remote method 'host:desktop-update-install': (?:Error: )?/, '') : 'Could not start the upgrade.'));
        }}>Upgrade Now</button>}
      </div>
      {message && <p role="status">{message}</p>}
      {installError && <p role="alert">{installError}</p>}
  </>;
}
