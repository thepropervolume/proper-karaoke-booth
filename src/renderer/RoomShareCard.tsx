import { useEffect, useMemo, useState } from 'react';
import { roomShareUrl, type BoothTheme } from '../domain/booth-workspace-settings';
import { liveQueueQrSvg } from '../domain/live-queue-qr';
import type { InternetSessionBridge, InternetSessionStatus } from '../remote/internet-session-control';
import { Tooltip } from './Tooltip';

export function RoomShareCard({ bridge, override, enabled, theme, onError }: {
  bridge: InternetSessionBridge;
  override: string;
  enabled: boolean;
  theme: BoothTheme;
  onError(message: string, tone: 'error'): void;
}) {
  const [status, setStatus] = useState<InternetSessionStatus | null>(null);
  useEffect(() => {
    let active = true, received = false;
    const unsubscribe = bridge.subscribe(value => { received = true; if (active) setStatus(value); });
    void bridge.status().then(value => { if (active && !received) setStatus(value); }).catch(() => {});
    return () => { active = false; unsubscribe(); };
  }, [bridge]);
  const url = enabled ? roomShareUrl(status, override) : null;
  const image = useMemo(() => url ? liveQueueQrSvg(url, theme) : null, [url, theme]);
  if (!image) return null;
  const openMenu = (source: 'mouse' | 'keyboard') => {
    void bridge.openShareMenu?.(source).catch(() => onError('Could not open the Live Queue menu.', 'error'));
  };
  return <div className="room-share-card">
    <Tooltip text="Open Live Queue URL">
      <button type="button" className="room-share-card__button" aria-label="Open Live Queue URL" aria-keyshortcuts="Shift+F10"
        onClick={() => void bridge.openShareLink?.().catch(() => onError('Could not open the Live Queue URL.', 'error'))}
        onContextMenu={event => { event.preventDefault(); openMenu('mouse'); }}
        onKeyDown={event => {
          if (event.key === 'ContextMenu' || event.shiftKey && event.key === 'F10') {
            event.preventDefault();
            openMenu('keyboard');
          }
        }}>
        <img alt="" src={image} width="112" height="112" />
      </button>
    </Tooltip>
  </div>;
}
