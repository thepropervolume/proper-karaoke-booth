import { useEffect, useState } from 'react';
import type { InternetSessionBridge, InternetSessionStatus } from '../remote/internet-session-control';
import { Icon } from './Icon';
import { Tooltip } from './Tooltip';
import './room-toggle.css';

export function RoomToggleButton({ bridge, hint, onToggle }: {
  bridge: InternetSessionBridge; hint: string; onToggle(): void;
}) {
  const [room, setRoom] = useState<InternetSessionStatus | null>(null);
  useEffect(() => {
    let active = true, received = false;
    const unsubscribe = bridge.subscribe(value => { if (active) { received = true; setRoom(value); } });
    void bridge.status().then(value => { if (active && !received) setRoom(value); }).catch(() => {});
    return () => { active = false; unsubscribe(); };
  }, [bridge]);
  const live = room?.state === 'online' || room?.state === 'reconnecting';
  const busy = room?.state === 'starting' || room?.state === 'stopping';
  const status = room?.state === 'starting' ? 'Opening room.' : room?.state === 'stopping' ? 'Closing room.' :
    room?.state === 'reconnecting' ? 'Reconnecting room.' : live ? 'Room is live.' : 'Room is closed.';
  return <Tooltip text={`${hint}. ${status}`}>
    <button type="button" className="icon-button room-toggle" aria-label="Toggle Remote Room" aria-pressed={live}
      aria-busy={busy} disabled={!room?.available || busy || !bridge.toggle} onClick={onToggle}>
      <Icon name="remote-room" />
    </button>
  </Tooltip>;
}
