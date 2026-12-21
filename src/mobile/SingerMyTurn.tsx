import type { ReactNode } from 'react';
import { IonIcon } from '@ionic/react';
import { chevronForwardOutline } from 'ionicons/icons';
import type { GuestNowPlaying, GuestRotationEntry } from '../domain/guest-stage';

export function SingerMyTurn({ turn, minutes, live, onOpen, pending, playing }: {
  turn?: GuestRotationEntry; minutes?: number; live: boolean;
  onOpen: (opener: HTMLButtonElement) => void; pending?: ReactNode; playing?: GuestNowPlaying | null;
}) {
  if (!turn && !pending) return null;
  return <section className="singer-queue-turn" aria-label="My Turn">
    {turn ? <>
      <div className="singer-turn-heading">
        <strong>Your turn · #{turn.position}</strong>
        <span className={'singer-badge' + (live && turn.status === 'queued' ? ' singer-badge-mine' : '')}>
          {!live ? 'Last seen' : turn.status === 'preparing' ? 'Preparing' : turn.position === 1 ? 'Up Next' : 'Queued'}
        </span>
      </div>
      <button className="singer-reference-title singer-turn-song" type="button" aria-label={'Song details for ' + turn.title}
        onClick={event => onOpen(event.currentTarget)}>
        <span>{turn.title}{turn.artist && <small>{turn.artist}</small>}</span><IonIcon icon={chevronForwardOutline} aria-hidden="true" />
      </button>
      <div className="singer-turn-status">
        <span>{turn.position === 1 ? 'Next in the rotation' : (turn.position - 1) + (turn.position === 2 ? ' song ahead' : ' songs ahead')}</span>
        {minutes !== undefined ? <strong>{minutes === 0 ? 'Soon' : '~' + minutes + ' min'}</strong> : <small>Wait time unavailable</small>}
      </div>
      {live && playing?.status === 'playing' && playing.timing && <progress className="singer-turn-progress"
        aria-label="Progress of the current performance" value={playing.timing.position} max={playing.timing.duration} />}
      {minutes !== undefined && <p className="singer-turn-estimate">Estimated from the current rotation; song lengths and host changes can affect timing.</p>}
    </> : <>
      <strong>Your next request</strong>
      {pending}
    </>}
  </section>;
}
