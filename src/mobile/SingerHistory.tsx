import { useEffect, useRef, useState } from 'react';
import { IonIcon } from '@ionic/react';
import { chevronForwardOutline, timeOutline } from 'ionicons/icons';
import type { GuestSnapshot, Song } from '../remote/client';
import type { OpenSingerSong } from './SingerRoomActions';
import { getPerformances, mergePerformances, putPerformances, type SingerPerformance } from './singer-performance-history';

export function useSingerHistory(snapshot: GuestSnapshot | null | undefined, names: ReadonlyMap<string, Song>, email = '', roomId?: string) {
  const scope = email.trim().toLowerCase();
  const [current, setCurrent] = useState(() => ({ scope, entries: getPerformances(scope) }));
  const latest = useRef(current);
  useEffect(() => {
    const saved = latest.current.scope === scope ? latest.current.entries : getPerformances(scope);
    const entries = snapshot ? mergePerformances(saved, snapshot, names, Date.now(), roomId) : saved;
    if (latest.current.scope === scope && entries === latest.current.entries) return;
    if (entries !== saved) putPerformances(scope, entries);
    latest.current = { scope, entries };
    setCurrent(latest.current);
  }, [scope, snapshot, names, roomId]);
  return current.scope === scope ? current.entries : [];
}

export function SingerHistory({ history, signedIn, synced, onOpenSong }: {
  history: readonly SingerPerformance[];
  signedIn: boolean;
  synced?: boolean;
  onOpenSong?: OpenSingerSong;
}) {
  return <section className="singer-history" aria-label="Performance history">
    <h2><IonIcon icon={timeOutline} aria-hidden="true" /> Performance History</h2>
    {history.length ? <ul className="singer-result-list">
      {history.map(song => {
        const description = <span className="singer-copy"><strong>{song.title}</strong>{song.artist && <small>{song.artist}</small>}</span>;
        return <li key={song.key} className="singer-result-row">
          {onOpenSong ? <button type="button" className="singer-song-link"
            aria-label={'Song details for ' + song.title + (song.artist ? ' by ' + song.artist : '')}
            onClick={event => onOpenSong(song, event.currentTarget)}>
            {description}
            <IonIcon icon={chevronForwardOutline} aria-hidden="true" />
          </button> : description}
        </li>;
      })}
    </ul> : <p className="mobile-quiet">Songs confirmed as completed by your host will appear here.</p>}
    {history.length > 0 && <p className="mobile-quiet">{signedIn ? synced ? 'Synced to your Songbook' : 'Saved on this device' : 'Available for this session'}</p>}
  </section>;
}
