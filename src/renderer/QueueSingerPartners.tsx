import React from 'react';
import type { Singer } from '../domain';
import { MAX_QUEUE_PERFORMERS } from '../domain/performers';

export function QueueSingerPartners({ singers, primary, partners, disabled, onChange }: {
  singers: Singer[]; primary: string; partners: readonly string[]; disabled: boolean; onChange(ids: string[]): void;
}) {
  if (!primary) return null;
  const available = singers.filter(singer => singer.id !== primary && !partners.includes(singer.id));
  if (!available.length && !partners.length) return null;

  return <fieldset className="queue-singer-partners" disabled={disabled}>
    <legend>Additional singers</legend>
    {partners.map(id => {
      const name = singers.find(singer => singer.id === id)?.name ?? 'Unknown singer';
      return <div key={id} className="queue-singer-partner">
        <span>{name}</span>
        <button type="button" aria-label={'Remove ' + name} onClick={() => onChange(partners.filter(value => value !== id))}>Remove</button>
      </div>;
    })}
    {available.length > 0 && partners.length < MAX_QUEUE_PERFORMERS - 1 &&
      <select aria-label="Add another singer" value="" onChange={event => {
        if (event.target.value) onChange([...partners, event.target.value]);
      }}>
        <option value="">Add another singer…</option>
        {available.map(singer => <option key={singer.id} value={singer.id}>{singer.name}</option>)}
      </select>}
  </fieldset>;
}
