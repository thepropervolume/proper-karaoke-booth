import React, { useState } from 'react';
import { MAX_FILENAME_METADATA_BATCH } from '../domain/metadata';
import type { MetadataProposal } from '../main/metadata-preview';

/** Explicit preview is necessary: older imports don't record whether metadata was manually edited. */
export function MetadataPreview({ onStatus }: { onStatus?: (message: string, kind: 'success' | 'error' | 'info') => void } = {}) {
  const [items, setItems] = useState<MetadataProposal[] | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [busy, setBusy] = useState(false), [message, setMessage] = useState('');
  const report = (text: string, kind: 'success' | 'error' | 'info') => { setMessage(text); onStatus?.(text, kind); };
  const preview = async () => {
    setBusy(true); setMessage(''); setSelected([]);
    try {
      const results = await window.tpv.previewFilenameMetadata();
      setItems(results);
      if (!results.length) report('No changes found using saved filename templates.', 'info');
    } catch (error) {
      setItems(null);
      report(`Preview failed: ${error instanceof Error ? error.message : String(error)}`, 'error');
    }
    finally { setBusy(false); }
  };
  const apply = async () => {
    if (!items || !selected.length) return;
    setBusy(true); setMessage(''); let saved = 0; const failures: string[] = [], failedIds = new Set<string>();
    const chosen = new Set(selected), requested = items.filter(item => chosen.has(item.id));
    try {
      for (let offset = 0; offset < requested.length; offset += MAX_FILENAME_METADATA_BATCH) {
        const batch = requested.slice(offset, offset + MAX_FILENAME_METADATA_BATCH);
        try {
          const result = await window.tpv.applyFilenameMetadata(batch.map(({ id, token }) => ({ id, token })));
          saved += result.updated;
          for (const id of result.failedIds) failedIds.add(id);
        } catch (error) {
          for (const item of batch) failedIds.add(item.id);
          failures.push(error instanceof Error ? error.message : String(error));
        }
      }
      const suffix = failedIds.size ? ` ${failedIds.size} could not be applied. Preview again before retrying.` : '';
      report(`${saved} ${saved === 1 ? 'song' : 'songs'} updated.${suffix}${failures.length ? ` ${failures[0]}` : ''}`, failedIds.size ? 'error' : 'success');
      setItems(current => current?.filter(item => !chosen.has(item.id) || failedIds.has(item.id)) ?? null);
      setSelected([]);
    } finally { setBusy(false); }
  };
  return <div>
    <button type="button" disabled={busy} onClick={() => void preview()}>Preview filename metadata changes</button>
    {items && <div>
      <p>{items.length} {items.length === 1 ? 'song has' : 'songs have'} proposed changes. Review the saved and extracted values before applying.</p>
      {items.length > 0 && <>
        <button type="button" disabled={busy} onClick={() => setSelected(items.map(item => item.id))}>Select all</button>{' '}
        <button type="button" disabled={busy} onClick={() => setSelected([])}>Clear selection</button>
        <div style={{ maxHeight: '16rem', overflowY: 'auto' }}>
          {items.map(item => <label key={item.id} className="settings-check"><input type="checkbox" disabled={busy} checked={selected.includes(item.id)} onChange={event => setSelected(current => event.target.checked ? [...current, item.id] : current.filter(id => id !== item.id))} />
            <span><strong>{item.filename}</strong>{item.ambiguous ? ' (ambiguous)' : ''}
              {item.fields.map(field => <React.Fragment key={field.name}><br />{field.name}: {field.before || '—'} → {field.after || '—'}</React.Fragment>)}</span></label>)}
        </div>
        <button type="button" disabled={busy || !selected.length} onClick={() => void apply()}>Apply {selected.length} selected</button>
      </>}
    </div>}
    {message && !onStatus && <p role="status">{message}</p>}
  </div>;
}
