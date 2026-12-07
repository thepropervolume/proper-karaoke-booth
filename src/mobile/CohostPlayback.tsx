import { useCallback, useRef, useState } from 'react';
import { IonButton } from '@ionic/react';
import { CohostQueue } from './CohostQueue';
import { CohostTransport } from './CohostTransport';
import { SingerSheet } from './SingerSheet';
import type { CohostAction, CohostConnection, CohostState } from './cohost-connection';
import './cohost-playback.css';

export function CohostPlayback({ connection, state }: {
  connection: CohostConnection;
  state: Exclude<CohostState, { kind: 'unavailable' }>;
}) {
  const { snapshot } = state;
  const [pending, setPending] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [liveQueueChange, setLiveQueueChange] = useState<boolean | null>(null);
  const sending = useRef(false);
  const stale = state.kind === 'stale';
  const disabled = pending || stale;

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
    {feedback && liveQueueChange === null && <p className="singer-workspace-status" role="alert">{feedback}</p>}
    <CohostTransport snapshot={snapshot} disabled={disabled} dispatch={dispatch} />
    <CohostQueue snapshot={snapshot} disabled={disabled} dispatch={dispatch} searchSongs={searchSongs} />
    <section className="cohost-live-queue" aria-labelledby="cohost-live-queue-title">
      <div>
        <h2 className="singer-subheading" id="cohost-live-queue-title">Live Queue</h2>
        <p className="mobile-quiet" role="status">{snapshot.liveQueueEnabled ? 'On' : 'Off'}</p>
      </div>
      <IonButton type="button" className="singer-ion-action" fill="outline" shape="round" disabled={disabled}
        onClick={() => { setFeedback(''); setLiveQueueChange(!snapshot.liveQueueEnabled); }}>
        {snapshot.liveQueueEnabled ? 'Turn Off' : 'Turn On'}
      </IonButton>
    </section>
    {liveQueueChange !== null && <SingerSheet title={liveQueueChange ? 'Turn On Live Queue?' : 'Turn Off Live Queue?'}
      dismiss={() => setLiveQueueChange(null)} busy={pending}>
      <p>{liveQueueChange ? 'Everyone in the room can use Live Queue again.'
        : 'Live Queue will pause for everyone in this room.'}</p>
      {stale && <p role="status">Reconnect before changing Live Queue.</p>}
      {feedback && <p role="alert">{feedback}</p>}
      <IonButton type="button" className="singer-ion-action" expand="block" shape="round"
        disabled={disabled || liveQueueChange === snapshot.liveQueueEnabled}
        onClick={async () => {
          if (await dispatch({ type: 'live-queue', enabled: liveQueueChange })) setLiveQueueChange(null);
        }}>{liveQueueChange ? 'Turn On Live Queue' : 'Turn Off Live Queue'}</IonButton>
    </SingerSheet>}
  </div>;
}
