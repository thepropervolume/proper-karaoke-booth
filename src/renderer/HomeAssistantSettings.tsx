import React, { useEffect, useState } from 'react';
import type { HomeAssistantMqttSettings, HomeAssistantMqttSettingsInput, HomeAssistantMqttStatus } from '../shared/home-assistant-settings';
import { SettingsHelp } from './SettingsHelp';

type MqttDraft = Omit<HomeAssistantMqttSettings, 'brokerPort'> & { brokerPort: string; password: string; removePassword: boolean };

function draftFromSettings({ enabled, brokerHost, brokerPort, useTls, username, displayName, allowControl, allowBumperControl }: HomeAssistantMqttSettings): MqttDraft {
  return { enabled, brokerHost, brokerPort: String(brokerPort), useTls, username, displayName, allowControl, allowBumperControl, password: '', removePassword: false };
}

function connectionUsesSavedPassword(draft: MqttDraft, saved: HomeAssistantMqttStatus['settings']): boolean {
  return saved.hasPassword && draft.brokerHost.trim().toLowerCase() === saved.brokerHost && Number(draft.brokerPort) === saved.brokerPort &&
    draft.useTls === saved.useTls && draft.username.trim() === saved.username;
}

function displayError(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message.replace(/^Error invoking remote method '[^']+': Error: /, '') : fallback;
}

const connectionLabels: Record<HomeAssistantMqttStatus['connection']['state'], string> = {
  disabled: 'Home Assistant publishing is off.',
  connecting: 'Connecting to the MQTT broker…',
  connected: 'Connected to the MQTT broker. Look for KaraBooth under Discovered in Home Assistant.',
  error: 'Could not connect to the MQTT broker. Check your broker settings.',
};

export function HomeAssistantSettings({ active }: { active: boolean }) {
  const [status, setStatus] = useState<HomeAssistantMqttStatus | null>(null);
  const [draft, setDraft] = useState<MqttDraft | null>(null);
  const [busy, setBusy] = useState(false);
  const [statusUnavailable, setStatusUnavailable] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (!active || busy) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    const refresh = async () => {
      try {
        const value = await window.tpv.getHomeAssistantMqttStatus();
        if (cancelled) return;
        setStatus(value);
        setDraft(current => current ?? draftFromSettings(value.settings));
        setStatusUnavailable(false);
      } catch {
        if (!cancelled) setStatusUnavailable(true);
      } finally {
        if (!cancelled) timer = setTimeout(() => void refresh(), 2500);
      }
    };
    void refresh();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [active, busy]);

  if (!status || !draft) return <p role="status">{statusUnavailable ? 'Could not read Home Assistant settings. Retrying…' : 'Loading Home Assistant settings…'}</p>;

  const saved = status.settings;
  const pending = JSON.stringify(draft) !== JSON.stringify(draftFromSettings(saved));
  const keepPassword = connectionUsesSavedPassword(draft, saved);
  const change = (patch: Partial<MqttDraft>) => {
    setDraft({ ...draft, ...patch });
    setMessage('');
    setError('');
  };

  const save = async () => {
    if (busy || !pending) return;
    setMessage('');
    setError('');
    const { brokerPort, password, removePassword, ...settings } = draft;
    const port = Number(brokerPort);
    if (settings.enabled && !settings.brokerHost.trim()) {
      setError('Enter the MQTT broker host.');
      return;
    }
    if (!/^\d+$/.test(brokerPort) || port < 1 || port > 65535) {
      setError('Enter a broker port from 1 to 65535.');
      return;
    }
    if (password && !settings.username.trim()) {
      setError('Enter a broker username to use a password.');
      return;
    }
    const input: HomeAssistantMqttSettingsInput = { ...settings, brokerPort: port };
    if (password || removePassword) input.password = password || null;
    setBusy(true);
    try {
      const value = await window.tpv.saveHomeAssistantMqttSettings(input);
      setStatus(value);
      setDraft(draftFromSettings(value.settings));
      setMessage('Home Assistant settings saved.');
    } catch (reason) {
      setError(displayError(reason, 'Could not save Home Assistant settings.'));
    } finally {
      setBusy(false);
    }
  };

  const copyControlKey = async () => {
    if (busy) return;
    setMessage('');
    setError('');
    try {
      await window.tpv.copyHomeAssistantMqttControlKey();
      setMessage('Control key copied. Paste it into the KaraBooth integration options in Home Assistant.');
    } catch (reason) {
      setError(displayError(reason, 'Could not copy the control key.'));
    }
  };

  return <div className="home-assistant-settings" onKeyDown={event => {
    if (event.key !== 'Enter' || event.nativeEvent.isComposing || !(event.target instanceof HTMLInputElement) || event.target.type === 'checkbox') return;
    event.preventDefault();
    void save();
  }}>
    <p className="muted">Use the same MQTT broker as Home Assistant. The KaraBooth integration discovers this device through MQTT.</p>
    <label className="settings-check"><input type="checkbox" checked={draft.enabled} disabled={busy} onChange={event => change({ enabled: event.currentTarget.checked })} /> Publish to Home Assistant</label>
    <div className="home-assistant-settings__broker">
      <label>Broker host<input value={draft.brokerHost} placeholder="mqtt.example.net" maxLength={253} autoComplete="off" disabled={busy} onChange={event => change({ brokerHost: event.currentTarget.value })} /></label>
      <label>Port<input value={draft.brokerPort} inputMode="numeric" maxLength={5} autoComplete="off" disabled={busy} onChange={event => change({ brokerPort: event.currentTarget.value })} /></label>
    </div>
    <div className="settings-control-help">
      <label className="settings-check"><input type="checkbox" checked={draft.useTls} disabled={busy} onChange={event => {
        const useTls = event.currentTarget.checked;
        const brokerPort = draft.brokerPort === (draft.useTls ? '8883' : '1883') ? (useTls ? '8883' : '1883') : draft.brokerPort;
        change({ useTls, brokerPort });
      }} /> Use TLS</label>
      <SettingsHelp label="MQTT TLS help" text="TLS encrypts the broker connection and usually uses port 8883. A broker on a trusted private network can use unencrypted MQTT, usually on port 1883." />
    </div>
    {!draft.useTls && <p className="muted">Use unencrypted MQTT only on a trusted private network. Broker credentials travel without encryption.</p>}
    <div className="settings-field-pair">
      <label>Broker username<input value={draft.username} autoComplete="off" maxLength={256} disabled={busy} onChange={event => change({ username: event.currentTarget.value })} /></label>
      <label>Broker password<input type="password" value={draft.password} autoComplete="new-password" maxLength={1024} disabled={busy}
        placeholder={keepPassword && !draft.removePassword ? 'Saved password' : undefined}
        onChange={event => change({ password: event.currentTarget.value, removePassword: false })} /></label>
    </div>
    {keepPassword && <div className="settings-inline-help">
      <button type="button" disabled={busy} onClick={() => change({ password: '', removePassword: !draft.removePassword })}>{draft.removePassword ? 'Keep saved password' : 'Remove saved password'}</button>
      <SettingsHelp label="Saved broker password help" text="Leave the password field blank to keep the saved password for this broker. Changing the broker connection or username clears its saved password unless you enter a replacement." />
    </div>}
    <label>Device name<input value={draft.displayName} maxLength={128} disabled={busy} onChange={event => change({ displayName: event.currentTarget.value })} /></label>
    <div className="settings-control-help">
      <label className="settings-check"><input type="checkbox" checked={draft.allowControl} disabled={busy || !draft.enabled}
        onChange={event => change({ allowControl: event.currentTarget.checked })} /> Allow Home Assistant to start and stop Live Queue</label>
    </div>
    <div className="settings-control-help">
      <label className="settings-check"><input type="checkbox" checked={draft.allowBumperControl} disabled={busy || !draft.enabled}
        onChange={event => change({ allowBumperControl: event.currentTarget.checked })} /> Allow Home Assistant to control Bumper Music</label>
      <SettingsHelp label="Home Assistant controls help" text="Save with control enabled, then copy the control key to the KaraBooth integration options in Home Assistant. Bumper Music controls actual playback." />
    </div>
    <div className="settings-inline-help">
      <button type="button" disabled={busy || !pending} onClick={() => void save()}>{busy ? 'Saving…' : 'Save Home Assistant Settings'}</button>
      <SettingsHelp label="Saving Home Assistant help" text="This button saves the Home Assistant settings and applies them immediately." />
      {saved.enabled && (saved.allowControl || saved.allowBumperControl) && draft.enabled && (draft.allowControl || draft.allowBumperControl) &&
        <button type="button" disabled={busy} onClick={() => void copyControlKey()}>Copy Control Key</button>}
    </div>
    <p role="status" className="home-assistant-settings__status" data-state={statusUnavailable ? 'error' : status.connection.state}>
      {statusUnavailable ? 'Could not read broker connection status.' : status.connection.message || connectionLabels[status.connection.state]}
    </p>
    {message && <p role="status">{message}</p>}
    {error && <p role="alert">{error}</p>}
  </div>;
}
