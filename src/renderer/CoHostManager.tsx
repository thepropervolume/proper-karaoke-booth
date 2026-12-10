import React from 'react';
import type { Singer } from '../domain';
import type { CoHostChange } from '../domain/cohost';
import type { InternetSessionStatus } from '../remote/internet-session-control';

export function CoHostManager({ status, singers, onLiveQueue, onCopyLink, onChange }: {
  status?: InternetSessionStatus;
  singers: readonly Singer[];
  onLiveQueue: () => void;
  onCopyLink: () => void;
  onChange: (change: CoHostChange) => void;
}) {
  const room = status?.state === 'online' ? status.coHosts : undefined;
  const permanent = status?.coHosts?.permanent ?? [];

  return <section className="cohost-manager" aria-labelledby="manage-cohosts">
    <h3 id="manage-cohosts" tabIndex={-1}>Manage Co-Hosts</h3>
    <p className="muted">Co-hosts can manage playback and the queue from the Playback tab on their phones.</p>
    {room ? <>
      <p>Share the Live Queue link and ask your co-host to join. Then choose <strong>Grant Co-Host</strong> next to their name.</p>
      <div className="cohost-manager__actions">
        {status?.admissionsOpen !== false && status?.joinUrl
          ? <button type="button" onClick={onCopyLink}>Copy Live Queue Link</button>
          : <button type="button" onClick={onLiveQueue}>Open Live Queue</button>}
      </div>
      <h4>This Room</h4>
      {room.singers.filter(singer => singer.scope === 'session').map(({ singerId }) => <div className="track-row" key={singerId}>
        <strong>{singers.find(singer => singer.id === singerId)?.name ?? 'Singer'}</strong>
        <button type="button" onClick={() => onChange({ action: 'revoke', singerId })}>Revoke</button>
      </div>)}
      {!room.singers.some(singer => singer.scope === 'session') && <p className="muted">No room co-hosts.</p>}
    </> : <>
      <p>Open an internet Live Queue room to invite someone and grant co-host access.</p>
      <button type="button" onClick={onLiveQueue}>Open Live Queue</button>
    </>}
    {permanent.length > 0 && <>
      <h4>Permanent Co-Hosts</h4>
      {permanent.map(({ key, name }) => <div className="track-row" key={key}>
        <strong>{name}</strong>
        <button type="button" onClick={() => onChange({ action: 'remove-permanent', key })}>Revoke</button>
      </div>)}
    </>}
  </section>;
}
