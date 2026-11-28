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
  const label = room?.state === 'starting' ? 'Opening' : room?.state === 'stopping' ? 'Closing' :
    room?.state === 'reconnecting' ? 'Reconnecting' : live ? 'Room Live' : 'Remote Room';
  return <Tooltip text={hint}>
    <button type="button" className="room-toggle" aria-label="Toggle Remote Room" aria-pressed={live}
      disabled={!room?.available || busy || !bridge.toggle} onClick={onToggle}>
      <Icon name="remote" /><span>{label}</span>
    </button>
  </Tooltip>;
}
