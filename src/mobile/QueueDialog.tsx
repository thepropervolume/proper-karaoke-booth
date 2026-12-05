import { MAX_QUEUE_PERFORMERS } from '../domain/performers';
import React, { useEffect, useRef, useState } from 'react';
import type { MobileSong } from './show';
/** Keyboard users stay in the dialog; closing restores the button that opened it. */
export function QueueDialog({ song, onClose, onSubmit }: { song: MobileSong; onClose(): void; onSubmit(name: string, partners: readonly string[]): void }) {
  const form = useRef<HTMLFormElement>(null);
  const [name, setName] = useState('');
  const [partners, setPartners] = useState<string[]>([]);
  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const target = form.current;
    target?.querySelector('input')?.focus();
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); onClose(); }
      if (event.key !== 'Tab') return;
      const controls = Array.from(target?.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled)') ?? []);
      const first = controls[0], last = controls.at(-1);
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
    };
    document.addEventListener('keydown', key);
    return () => { document.removeEventListener('keydown', key); if (previous?.isConnected) previous.focus(); };
  }, []);
  return <div className="mobile-dialog-backdrop">
    <form ref={form} className="mobile-dialog" role="dialog" aria-modal="true" aria-labelledby="queue-dialog-title"
      onSubmit={event => { event.preventDefault(); onSubmit(name, name.trim() ? partners : []); }}>
      <h2 id="queue-dialog-title">Add to Queue</h2>
      <strong>{song.title}</strong><p>{song.artist}</p>
      <label>Singer (optional)<input maxLength={100} value={name} onChange={event => setName(event.target.value)} /></label>
      {name.trim() && <>
        {partners.map((name, index) => <label key={index}>Additional singer {index + 1}
          <input maxLength={100} value={name} onChange={event => {
            const value = event.target.value;
            setPartners(names => names.map((item, position) => position === index ? value : item));
          }} />
        </label>)}
        {partners.length < MAX_QUEUE_PERFORMERS - 1 && <button type="button"
          onClick={() => setPartners(names => [...names, ''])}>Add another singer</button>}
      </>}
      <div><button type="button" onClick={onClose}>Cancel</button><button className="mobile-primary">Add Song</button></div>
    </form>
  </div>;
}
