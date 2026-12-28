import React from 'react';
import type { Settings } from '../domain/settings';
import { SettingsHelp } from './SettingsHelp';
import './live-queue-advanced.css';

export type LiveQueuePreferences = Pick<Settings, 'autoEnableLiveQueue' | 'smartLiveQueueRecovery'>;

/** Desktop-only preferences; recovery credentials remain in Electron main. */
export function LiveQueueAdvancedOptions({ value, onChange, disabled = false }: {
  value: LiveQueuePreferences;
  onChange: (patch: Partial<LiveQueuePreferences>) => void;
  disabled?: boolean;
}) {
  return <details className="live-queue-advanced">
    <summary>Advanced Queue Options</summary>
    <div className="settings-control-help">
      <label className="settings-check"><input type="checkbox" checked={value.autoEnableLiveQueue} disabled={disabled}
        onChange={event => onChange({ autoEnableLiveQueue: event.target.checked })} /> Auto-Enable Live Queue</label>
      <SettingsHelp label="Auto-Enable Live Queue help" text="Reopen Live Queue on launch only if it was enabled when KaraBooth closed. Ending the session or show prevents automatic reopening. This never starts song playback." />
    </div>
    <div className="settings-control-help">
      <label className="settings-check"><input type="checkbox" checked={value.smartLiveQueueRecovery} disabled={disabled}
        onChange={event => onChange({ smartLiveQueueRecovery: event.target.checked })} /> Smart Live Queue Recovery</label>
      <SettingsHelp label="Smart Live Queue Recovery help" text="Keep an opted-in room recoverable for up to 15 minutes after quit, crash or restart so admitted singers can reconnect to the same show. End Session or End Show cancels recovery. Enabling this during an existing room applies to the next session." />
    </div>
    <p className="muted">Both options are off by default. Recovery needs the same private KaraBooth profile and a compatible relay. Song playback stays paused after restart.</p>
  </details>;
}
