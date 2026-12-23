import React, { useRef, useState } from 'react';
import type { SingaBridge } from '../domain/singa-browser';
import { normalizeSingaSongUrl } from '../domain/streaming-source';

/** Sign-in, search and playback stay in Singa's own browser player. */
export function SingaPanel({ bridge, onAdded, disabled }: {
  bridge: SingaBridge; onAdded(versionId: string): Promise<void> | void; disabled?: boolean;
}) {
  const [songUrl, setSongUrl] = useState('');
  const [title, setTitle] = useState('');
  const [artist, setArtist] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const pending = useRef(false);

  async function openCatalog() {
    if (pending.current) return;
    pending.current = true;
    setBusy(true); setError('');
    try { await bridge.openCatalog(); }
    catch { setError('Could not open Singa in your browser.'); }
    finally { pending.current = false; setBusy(false); }
  }

  async function addSong(event: React.FormEvent) {
    event.preventDefault();
    if (disabled || pending.current) return;
    const link = normalizeSingaSongUrl(songUrl);
    if (!link) { setError('Paste the song’s share link from Singa.'); return; }
    if (!title.trim() || !artist.trim()) { setError('Enter the song title and artist.'); return; }
    pending.current = true;
    setBusy(true); setError('');
    try {
      const result = await bridge.addSong({ songUrl: link, title: title.trim(), artist: artist.trim() });
      if (!result.ok || !result.versionId) { setError(result.error || 'Could not save the Singa song.'); return; }
      setSongUrl(''); setTitle(''); setArtist('');
      await onAdded(result.versionId);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not save the Singa song.');
    } finally { pending.current = false; setBusy(false); }
  }

  return <section className="provider-catalog singa-panel" aria-labelledby="singa-heading">
    <h2 id="singa-heading">Singa</h2>
    <p>Sign in to your Singa account and choose songs in your browser. Copy a song’s share link to save it in KaraBooth’s library and assign it to a singer.</p>
    <p className="muted">Playback and song versions are controlled in Singa. Use a subscription that permits your event. Singa Premium is for private use.</p>
    <div className="provider-catalog__actions"><button type="button" disabled={busy} onClick={() => void openCatalog()}>Open Singa in Browser</button></div>
    <form className="singa-panel__form" onSubmit={event => void addSong(event)}>
      <h3>Add a Singa Song</h3>
      <label>Song share link<input type="url" placeholder="https://singa.com/…" value={songUrl} onChange={event => { setSongUrl(event.target.value); setError(''); }} required maxLength={2048} disabled={busy || disabled} /></label>
      <label>Song title<input value={title} onChange={event => { setTitle(event.target.value); setError(''); }} required maxLength={200} disabled={busy || disabled} /></label>
      <label>Artist<input value={artist} onChange={event => { setArtist(event.target.value); setError(''); }} required maxLength={200} disabled={busy || disabled} /></label>
      <button className="primary" type="submit" disabled={busy || disabled || !songUrl.trim() || !title.trim() || !artist.trim()}>{busy ? 'Working…' : 'Save & Choose Singer'}</button>
    </form>
    {error && <p role="alert">{error}</p>}
  </section>;
}

type TurnOutcome = Parameters<SingaBridge['finish']>[0]['outcome'];

export function SingaTurnControls({ active, title, singer, disabled, canStart, status, onStart, onOpen, onFinish }: {
  active: boolean; title: string; singer: string; disabled: boolean; canStart: boolean; status?: string;
  onStart(): void; onOpen(): void; onFinish(outcome: TurnOutcome): void;
}) {
  const finish = (outcome: TurnOutcome, action: string) => {
    if (!disabled && window.confirm(`Confirm you have stopped playback in Singa. ${action}`)) onFinish(outcome);
  };
  return <section className="singa-turn" aria-label="Singa performance controls">
    <div className="singa-turn__track">
      <span className="eyebrow">{active ? 'Singa · Browser-managed turn' : 'Next · Singa'}</span>
      <strong>{title}</strong><small>{singer}</small>
    </div>
    <div className="singa-turn__actions">
      {active ? <>
        <button type="button" disabled={disabled} onClick={onOpen}>Open Song in Singa</button>
        <button className="primary" type="button" disabled={disabled} onClick={() => finish('complete', 'Mark this performance complete?')}>Complete Turn</button>
        <button type="button" disabled={disabled} onClick={() => finish('skip', 'Skip this performance and consume the singer’s turn?')}>Skip Turn</button>
        <button type="button" disabled={disabled} onClick={() => finish('return', 'Return this request to the queue?')}>Return to Queue</button>
      </> : <button className="primary" type="button" disabled={disabled || !canStart} onClick={onStart}>Start Singa Turn</button>}
    </div>
    <p className="muted singa-turn__instructions">{active ? 'Control playback in Singa. Stop its player before completing, skipping or returning this turn.' : 'Start this turn when ready, then play the song in Singa. Karaoke playback is controlled there.'}</p>
    {status && <p role="status" className="singa-turn__status">{status}</p>}
  </section>;
}
