import { useEffect, useState } from 'react';
import type { QueueDisplayBridge, QueueDisplayStatus } from '../shared/singer-queue-display';
import { Icon } from './Icon';
import { Tooltip } from './Tooltip';

export function DisplayToolbar({ bridge, singerHint, toggleSinger, toggleQueue }: {
  bridge: QueueDisplayBridge; singerHint: string; toggleSinger(): Promise<void>; toggleQueue(): Promise<void>;
}) {
  const [status, setStatus] = useState<QueueDisplayStatus>();
  const [switching, setSwitching] = useState<'singer' | 'queue'>();
  useEffect(() => {
    let alive = true, received = false;
    const stop = bridge.onStatus(value => { if (alive) { received = true; setStatus(value); } });
    void bridge.status().then(value => { if (alive && !received) setStatus(value); }).catch(() => {});
    return () => { alive = false; stop(); };
  }, [bridge]);

  const toggle = async (display: 'singer' | 'queue') => {
    if (switching) return;
    setSwitching(display);
    try { await (display === 'singer' ? toggleSinger() : toggleQueue()); }
    finally { setSwitching(undefined); }
  };

  return <>
    <Tooltip text={status?.singerVisible ? 'Hide Singer Display' : `Show ${singerHint}`}>
      <button type="button" className="icon-button display-toggle" aria-label="Singer Display"
        aria-pressed={status?.singerVisible ?? false} disabled={!!switching} onClick={() => void toggle('singer')}>
        <Icon name="singer-display" />
      </button>
    </Tooltip>
    <Tooltip text={status?.visible ? 'Close Queue Display' : 'Open Queue Display'}>
      <button type="button" className="icon-button display-toggle" aria-label="Queue Display"
        aria-pressed={status?.visible ?? false} disabled={!!switching} onClick={() => void toggle('queue')}>
        <Icon name="queue-display" />
      </button>
    </Tooltip>
  </>;
}
