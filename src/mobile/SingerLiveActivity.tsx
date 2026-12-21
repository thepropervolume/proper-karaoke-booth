import { useEffect, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { IonToggle } from '@ionic/react';
import type { GuestNowPlaying, GuestRotationEntry } from '../domain/guest-stage';
import { clearNativeLiveActivity, getNativeLiveActivityStatus, holdNativeLiveActivity, updateNativeLiveActivity, type NativeLiveActivityStatus } from './native-live-activity';
import './singer-extras.css';

const setting = 'tpv-singer-lock-screen';

function storedLockScreen() {
  try { return localStorage.getItem(setting) === 'yes'; }
  catch { return false; }
}

export function useSingerLiveActivity(allowed: boolean, retainLastConfirmed: boolean, room: string,
  playing: GuestNowPlaying | null | undefined, turn?: GuestRotationEntry, minutes?: number) {
  const [enabled, setEnabled] = useState(storedLockScreen);
  const [status, setStatus] = useState<NativeLiveActivityStatus>('unsupported');

  useEffect(() => {
    let current = true;
    const check = () => void getNativeLiveActivityStatus().then(value => { if (current) setStatus(value); });
    check();
    window.addEventListener('focus', check);
    return () => {
      current = false;
      window.removeEventListener('focus', check);
    };
  }, []);
  useEffect(() => {
    if (allowed && enabled && status === 'available' && (playing || turn))
      void updateNativeLiveActivity(room, playing ?? null, turn, minutes);
    else if (!allowed && retainLastConfirmed && enabled && status === 'available')
      void holdNativeLiveActivity();
    else void clearNativeLiveActivity();
  }, [allowed, retainLastConfirmed, enabled, status, room, playing, turn, minutes]);
  useEffect(() => () => { void clearNativeLiveActivity(); }, []);

  return { enabled, status, setEnabled(value: boolean) {
    try { localStorage.setItem(setting, value ? 'yes' : 'no'); } catch { /* The choice still applies this session. */ }
    setEnabled(value);
  } };
}

export function SingerLiveActivitySetting({ controller }: { controller: ReturnType<typeof useSingerLiveActivity> }) {
  const { enabled, status, setEnabled } = controller;
  return <div className="singer-live-setting">
    <IonToggle className="singer-settings-toggle" checked={enabled} disabled={status !== 'available' && !enabled}
      onIonChange={event => setEnabled(event.detail.checked)}>Room & Your Turn on Lock Screen</IonToggle>
    <p className="mobile-quiet">{status === 'unsupported' ? 'Lock-screen status isn’t available in this build.' :
      status === 'blocked' ? Capacitor.getPlatform() === 'ios' ? 'Allow Live Activities for Booth in Settings to show room status.' :
      'Allow Booth notifications in your device settings to show room status.' :
        'See the current song and your upcoming turn while Booth receives room updates. Status becomes stale when updates stop, including while the system suspends Booth.'}</p>
  </div>;
}
