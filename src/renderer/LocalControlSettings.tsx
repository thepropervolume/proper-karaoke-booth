import React, { useEffect, useState } from 'react';
import { SettingsHelp } from './SettingsHelp';

export type LocalControlUiStatus = { enabled: boolean; status: 'disabled' | 'stopped' | 'ready' | 'failed'; port?: number; message?: string };
export function LocalApiSettings({ enabled, queueEnabled, playbackEnabled, onChange, onQueueChange, onPlaybackChange }:
  { enabled: boolean; queueEnabled: boolean; playbackEnabled: boolean; onChange: (enabled: boolean) => void; onQueueChange: (enabled: boolean) => void; onPlaybackChange: (enabled: boolean) => void }) {
  const [status, setStatus] = useState<LocalControlUiStatus | null>(null);
  const [error, setError] = useState('');
  const check = async () => {
    setError('');
    try { setStatus(await window.tpv.getLocalControlStatus()); }
    catch { setError('The local control status could not be read.'); }
  };
  useEffect(() => { void check(); }, []);
  return <>
    <div className="settings-control-help">
      <label className="settings-check"><input type="checkbox" checked={enabled} onChange={event => onChange(event.target.checked)} /> Enable Local API and CLI</label>
      <SettingsHelp label="Local API help" text="Save preferences to enable access from this computer. KaraBooth creates a private connection file for the running app, which the CLI reads automatically." />
    </div>
    <div className="settings-control-help">
      <label className="settings-check"><input type="checkbox" checked={enabled && queueEnabled} disabled={!enabled} onChange={event => onQueueChange(event.target.checked)} /> Allow Local API to change the queue</label>
      <SettingsHelp label="Local queue control help" text="Allow trusted local scripts to submit, moderate and reorder requests." />
    </div>
    <div className="settings-control-help">
      <label className="settings-check"><input type="checkbox" checked={enabled && playbackEnabled} disabled={!enabled} onChange={event => onPlaybackChange(event.target.checked)} /> Allow Local API to control playback</label>
      <SettingsHelp label="Local playback control help" text="Allow trusted local scripts to start, pause, seek, skip or stop playback in this workspace." />
    </div>
    <button type="button" onClick={() => void check()}>Check Local API</button>
    {status && <p role="status">{status.status === 'ready' ? `Local API ready on 127.0.0.1:${status.port}.` : status.status === 'disabled' ? 'Local API is disabled.' : status.message || 'Local API is not running.'}{enabled !== status.enabled ? ' Save Preferences to apply your draft.' : ''}</p>}
    {error && <p role="alert">{error}</p>}
  </>;
}

export function LocalCliSettings() {
  const [error, setError] = useState('');
  const [installing, setInstalling] = useState(false);
  const [installed, setInstalled] = useState('');
  const install = async () => {
    if (installing) return;
    setInstalling(true); setError(''); setInstalled('');
    try {
      const result = await window.tpv.installControlCli();
      if (result.ok) setInstalled(result.message);
      else setError(result.message);
    } catch { setError('Could not install the CLI. Reopen Preferences and try again.'); }
    finally { setInstalling(false); }
  };
  return <>
    <div className="settings-inline-help">
      <code>karabooth-cli --help</code>
      <SettingsHelp label="CLI command help" text="Run this in a new terminal on this computer. With KaraBooth running and the Local API enabled, run karabooth-cli status to check the connection." />
      <button className="link" type="button" onClick={() => void window.tpv.showControlDocumentation().catch(() => setError('Could not open the Local API and CLI guide.'))}>Local API and CLI documentation</button>
    </div>
    <div className="settings-inline-help">
      <button type="button" onClick={() => { void window.tpv.showControlCli().catch(() => setError('The CLI files are not built yet. Build or install the latest app first.')); }}>Show CLI Tool</button>
      <button type="button" disabled={installing} onClick={() => void install()}>{installing ? 'Installing…' : 'Install CLI to PATH'}</button>
    </div>
    {installed && <p role="status">{installed}</p>}
    {error && <p role="alert">{error}</p>}
  </>;
}
