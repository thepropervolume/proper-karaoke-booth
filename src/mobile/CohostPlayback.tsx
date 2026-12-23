import { SingerProfileNames, type OpenSingerProfile } from '../remote/SingerProfileName';
import { useCallback, useRef, useState } from 'react';
import { IonButton } from '@ionic/react';
import { CohostQueue } from './CohostQueue';
import { CohostTransport } from './CohostTransport';
import { SingerSheet } from './SingerSheet';
import type { OpenSingerSong } from './SingerRoomActions';
import type { CohostAction, CohostConnection, CohostState, CohostTrack } from './cohost-connection';
import './cohost-playback.css';

type Confirmation = { kind: 'skip'; track: CohostTrack } | { kind: 'live-queue'; enabled: boolean };

export function CohostPlayback({ connection, state, onOpenSong, onOpenProfile }: {
  connection: CohostConnection;
  state: Exclude<CohostState, { kind: 'unavailable' }>;
  onOpenSong?: OpenSingerSong;
  onOpenProfile?: OpenSingerProfile;
}) {
  const { snapshot } = state;
  const [pending, setPending] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  const sending = useRef(false);
  const stale = state.kind === 'stale';
  const disabled = pending || stale;
  const skip = confirmation?.kind === 'skip' ? confirmation.track : undefined;
  const liveQueueChange = confirmation?.kind === 'live-queue' ? confirmation.enabled : undefined;
  const performanceChanged = !!skip && snapshot.playback?.requestId !== skip.requestId;

  function openConfirmation(next: Confirmation) {
    setFeedback('');
    setConfirmation(next);
  }

  function closeConfirmation() { setConfirmation(null); }

  async function dispatch(action: CohostAction): Promise<boolean> {
    if (sending.current || disabled) return false;
    const current = connection.getState();
    if (current.kind !== 'ready' || current.snapshot !== snapshot) {
      setFeedback('The show changed. Review the current state and try again.');
      return false;
    }
    sending.current = true;
    setPending(true);
    setFeedback('');
    try {
      await connection.command(action, snapshot.revision);
      return true;
    } catch (error) {
      setFeedback(error instanceof Error ? error.message : 'KaraBooth could not confirm the change.');
      return false;
    } finally {
      sending.current = false;
      setPending(false);
    }
  }

  const searchSongs = useCallback(async (query: string, signal: AbortSignal) => {
    if (connection.getState().kind !== 'ready') throw new Error('Reconnect to search the host library.');
    return connection.searchSongs(query, signal);
  }, [connection]);

  return <div className="cohost-playback">
    {stale && <p className="singer-workspace-status" role="status">Reconnecting to the host. Controls are paused.</p>}
    {feedback && !confirmation && <p className="singer-workspace-status" role="alert">{feedback}</p>}
    <CohostTransport snapshot={snapshot} disabled={disabled} dispatch={dispatch}
      requestSkip={track => openConfirmation({ kind: 'skip', track })} onOpenSong={onOpenSong} onOpenProfile={onOpenProfile} />
    <CohostQueue snapshot={snapshot} disabled={disabled} live={!stale} dispatch={dispatch}
      searchSongs={searchSongs} onOpenSong={onOpenSong} onOpenProfile={onOpenProfile} />
    <section className="cohost-live-queue" aria-labelledby="cohost-live-queue-title">
      <div>
        <h2 className="singer-subheading" id="cohost-live-queue-title">Live Queue</h2>
        <p className="mobile-quiet" role="status">{snapshot.liveQueueEnabled ? 'On' : 'Off'}</p>
      </div>
      <IonButton type="button" className="singer-ion-action" fill="outline" shape="round" disabled={disabled}
        aria-haspopup="dialog"
        onClick={() => openConfirmation({ kind: 'live-queue', enabled: !snapshot.liveQueueEnabled })}>
        {snapshot.liveQueueEnabled ? 'Turn Off' : 'Turn On'}
      </IonButton>
    </section>
    {skip && <SingerSheet title="Skip this performance?" dismiss={closeConfirmation} busy={pending}>
      <p>{skip.title}{skip.singers.length > 0 && <> · <SingerProfileNames label={skip.singers.join(' & ')} performers={skip.performers} onOpen={onOpenProfile} /></>}</p>
      <p>This uses the singer’s turn.</p>
      {performanceChanged && <p role="status">The current performance changed.</p>}
      {stale && <p role="status">Reconnect before skipping a performance.</p>}
      {feedback && <p role="alert">{feedback}</p>}
      <IonButton type="button" className="singer-ion-action" expand="block" shape="round"
        disabled={disabled || performanceChanged} onClick={async () => {
          if (await dispatch({ type: 'skip', requestId: skip.requestId })) closeConfirmation();
        }}>Skip Performance</IonButton>
      <IonButton type="button" className="singer-ion-action" expand="block" shape="round" fill="clear"
        disabled={pending} onClick={closeConfirmation}>Cancel</IonButton>
    </SingerSheet>}
    {liveQueueChange !== undefined && <SingerSheet title={liveQueueChange ? 'Turn On Live Queue?' : 'Turn Off Live Queue?'}
      dismiss={closeConfirmation} busy={pending}>
      <p>{liveQueueChange ? 'Singers can join the room and use Live Queue again.'
        : 'Singers won’t be able to join or use Live Queue. Connected co-hosts can still control playback.'}</p>
      {stale && <p role="status">Reconnect before changing Live Queue.</p>}
      {feedback && <p role="alert">{feedback}</p>}
      <IonButton type="button" className="singer-ion-action" expand="block" shape="round"
        disabled={disabled || liveQueueChange === snapshot.liveQueueEnabled}
        onClick={async () => {
          if (await dispatch({ type: 'live-queue', enabled: liveQueueChange })) closeConfirmation();
        }}>{liveQueueChange ? 'Turn On Live Queue' : 'Turn Off Live Queue'}</IonButton>
    </SingerSheet>}
  </div>;
}
