import { useState } from 'react';
import type { CohostAction, CohostConnection, CohostQueueEntry, CohostState } from '../mobile/cohost-connection';
import './guest-queue-management.css';

type Removal = { id: string; kind: 'remove-request' | 'decline-request'; title: string };

export function GuestQueueManagement({ state, connection, live }: {
  state: CohostState; connection: CohostConnection; live: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [removal, setRemoval] = useState<Removal | null>(null);
  if (state.kind === 'unavailable' || !state.snapshot.queueOnly) return null;
  const { snapshot } = state;
  const pending = snapshot.pending ?? [];
  const locked = busy || !live || state.kind !== 'ready';
  async function change(action: CohostAction) {
    setBusy(true);
    setFeedback('');
    try {
      await connection.command(action, snapshot.revision);
      setRemoval(null);
      setFeedback('Queue updated.');
    } catch (error) {
      setFeedback(error instanceof Error ? error.message : 'Could not update the queue.');
    } finally { setBusy(false); }
  }
  function song(entry: CohostQueueEntry) {
    return <div className="guest-queue-song"><strong>{entry.song.title}</strong>
      <span>{entry.singers.map(value => value.name).join(' & ') || entry.song.artist}</span></div>;
  }
  function confirmRemoval(entry: CohostQueueEntry) {
    if (removal?.id !== entry.id) return null;
    const label = removal.kind === 'remove-request' ? 'Remove' : 'Decline';
    return <div className="guest-queue-confirm">
      <p>{label} {removal.title}?</p>
      <div className="guest-queue-actions">
        <button type="button" disabled={locked} onClick={() => void change({ type: removal.kind, requestId: removal.id })}>
          Confirm {label}
        </button>
        <button type="button" disabled={busy} onClick={() => setRemoval(null)}>Cancel</button>
      </div>
    </div>;
  }
  return <details className="guest-queue-management">
    <summary>Manage Queue</summary>
    {(!live || state.kind === 'stale') && <p role="status">Reconnect to update the queue.</p>}
    {feedback && <p role="status">{feedback}</p>}
    {pending.length > 0 && <>
      <h3>Waiting for Approval</h3>
      <ul>{pending.map(entry => <li key={entry.id}>{song(entry)}
        <div className="guest-queue-actions">
          <button type="button" disabled={locked} aria-label={'Approve ' + entry.song.title}
            onClick={() => void change({ type: 'approve-request', requestId: entry.id })}>Approve</button>
          <button type="button" disabled={locked} aria-label={'Decline ' + entry.song.title}
            onClick={() => setRemoval({ id: entry.id, kind: 'decline-request', title: entry.song.title })}>Decline</button>
        </div>
        {confirmRemoval(entry)}
      </li>)}</ul>
    </>}
    {snapshot.queue.length > 0 ? <>
      <h3>Upcoming Songs</h3>
      <ol>{snapshot.queue.map((entry, index, queue) => <li key={entry.id}>{song(entry)}
        <div className="guest-queue-actions">
          <button type="button" disabled={locked || !entry.canMove || !queue[index - 1]?.canMove} aria-label={'Move up ' + entry.song.title}
            onClick={() => void change({ type: 'move-request', requestId: entry.id, anchorId: queue[index - 1].id, position: 'before' })}>Up</button>
          <button type="button" disabled={locked || !entry.canMove || !queue[index + 1]?.canMove} aria-label={'Move down ' + entry.song.title}
            onClick={() => void change({ type: 'move-request', requestId: entry.id, anchorId: queue[index + 1].id, position: 'after' })}>Down</button>
          <button type="button" disabled={locked} aria-label={'Remove ' + entry.song.title}
            onClick={() => setRemoval({ id: entry.id, kind: 'remove-request', title: entry.song.title })}>Remove</button>
        </div>
        {confirmRemoval(entry)}
      </li>)}</ol>
    </> : <p>No songs are queued.</p>}
  </details>;
}
