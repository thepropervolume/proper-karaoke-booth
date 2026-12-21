import { Capacitor, registerPlugin } from '@capacitor/core';
import { useEffect, useRef, useState } from 'react';
import type { GuestView } from '../remote/client';
import type { GuestRotationEntry } from '../domain/guest-stage';

const key = 'tpv-singer-haptics';
const plugin = registerPlugin<{ haptic(options: { kind: 'success' | 'turn' }): Promise<void> }>('TPVLiveActivity');
export const nativeHapticsAvailable = () => Capacitor.isNativePlatform() && Capacitor.isPluginAvailable('TPVLiveActivity');

function readPreference(): boolean {
  try { return localStorage.getItem(key) !== 'no'; }
  catch { return true; }
}

function pulse(kind: 'success' | 'turn') {
  if (nativeHapticsAvailable() && document.visibilityState === 'visible') void plugin.haptic({ kind }).catch(() => {});
}


export function useSingerHaptics(allowed: boolean, guest: GuestView | null, turn: GuestRotationEntry | undefined, live: boolean) {
  const [enabled, setEnabled] = useState(readPreference);
  const previous = useRef<{ show?: string; receipt?: string; first?: string }>({});
  const receipt = guest?.confirmedInteraction?.commandId;
  const show = guest?.snapshot && JSON.stringify([guest.snapshot.showId, guest.snapshot.hostEpoch, guest.snapshot.singerId]);
  const first = turn?.position === 1 && turn.status === 'queued'
    ? turn.ownRequestId ?? (turn.participating ? turn.title : undefined) : undefined;

  useEffect(() => {
    const next = { show: show || undefined, receipt, first };
    const prior = previous.current;
    previous.current = next;
    if (!allowed || !enabled || !live || !show || prior.show !== show) return;
    if (receipt && receipt !== prior.receipt) pulse('success');
    else if (first && first !== prior.first) pulse('turn');
  }, [allowed, enabled, first, receipt, live, show]);

  return { enabled, available: nativeHapticsAvailable(), setEnabled(value: boolean) {
    try { localStorage.setItem(key, value ? 'yes' : 'no'); } catch { /* This session still uses the choice. */ }
    setEnabled(value);
  } };
}
