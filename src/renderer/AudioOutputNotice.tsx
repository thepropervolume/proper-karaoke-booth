import React, { useEffect, useState } from 'react';
import type { AudioRouteNotice } from '../shared/audio-route-notice';
import { HostNotice } from './HostNotice';

const messages: Record<AudioRouteNotice, string> = {
  system: 'Using System Default.',
  fallback: 'Using System Default while the selected output is unavailable.',
  selected: 'Using the selected audio output.',
  unavailable: 'Check the output before playing.',
  paused: 'Playback paused. Check the output, then press Play.',
};

export function AudioOutputNotice({ subscribe, onOpenPreferences }: {
  subscribe?: (callback: (notice: AudioRouteNotice) => void) => () => void;
  onOpenPreferences(): void;
}) {
  const [notice, setNotice] = useState<AudioRouteNotice>();
  useEffect(() => subscribe?.(setNotice), [subscribe]);
  if (!notice) return null;
  const failed = notice === 'unavailable' || notice === 'paused';
  return <div className="audio-output-notice">
    <HostNotice label="Audio output notice" title={failed ? 'Audio output unavailable' : 'Audio output changed'}
      message={messages[notice]} tone={failed ? 'error' : 'info'} onDismiss={() => setNotice(undefined)}>
      {(failed || notice === 'fallback') && <div className="host-notice__actions">
        <button type="button" onClick={onOpenPreferences}>Open Audio Preferences</button>
      </div>}
    </HostNotice>
  </div>;
}
