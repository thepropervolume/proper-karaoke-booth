import React from 'react';
import type { SingaTurnOutcome } from '../domain/singa-browser';

// Recover only an existing browser turn saved by a previous release.
export function SingaTurnControls({ title, singer, disabled, onFinish }: {
  title: string; singer: string; disabled: boolean; onFinish(outcome: SingaTurnOutcome): void;
}) {
  const finish = (outcome: SingaTurnOutcome, action: string) => {
    if (!disabled && window.confirm(`Confirm you have stopped playback in Singa. ${action}`)) onFinish(outcome);
  };
  return <section className="singa-turn" aria-label="Singa performance recovery">
    <div className="singa-turn__track">
      <span className="eyebrow">Singa · Interrupted turn</span>
      <strong>{title}</strong><small>{singer}</small>
    </div>
    <div className="singa-turn__actions">
      <button className="primary" type="button" disabled={disabled} onClick={() => finish('complete', 'Mark this performance complete?')}>Complete Turn</button>
      <button type="button" disabled={disabled} onClick={() => finish('skip', 'Skip this performance and consume the singer’s turn?')}>Skip Turn</button>
      <button type="button" disabled={disabled} onClick={() => finish('return', 'Return this request to the queue as unavailable?')}>Return to Queue</button>
    </div>
    <p className="muted singa-turn__instructions">Singa browser turns have been retired. Stop playback in the browser, then finish or return the interrupted turn to continue the show.</p>
  </section>;
}
