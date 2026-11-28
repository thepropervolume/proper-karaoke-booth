import React, { useState } from 'react';
import { SettingsHelp } from './SettingsHelp';
import type { Settings } from '../domain/settings';
import { MAX_FILENAME_METADATA_BATCH } from '../domain/metadata';
import type { MetadataProposal } from '../main/metadata-preview';

/** Explicit preview is necessary: older imports don't record whether metadata was manually edited. */
const PAGE_SIZE = 25;

export function MetadataPreview({ draft, canApply }: {
  draft: Pick<Settings, 'metadataTemplates' | 'metadataFormat'>; canApply: boolean;
}) {
  const [items, setItems] = useState<MetadataProposal[] | null>(null);
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState<string[]>([]);
  const [busy, setBusy] = useState(false), [message, setMessage] = useState('');
  const [previewKey, setPreviewKey] = useState('');
  const key = JSON.stringify(draft);
  const stale = key !== previewKey;
  const changes = items?.filter(item => item.changed) ?? [];
  const preview = async () => {
    setBusy(true); setMessage(''); setSelected([]); setPage(0);
    try {
      const results = await window.tpv.previewFilenameMetadata(draft);
      setItems(results);
      setPreviewKey(key);
      if (!results.length) setMessage('No library filenames matched these templates.');
    } catch (error) {
      setItems(null);
      setMessage(`Preview failed: ${error instanceof Error ? error.message : String(error)}`);
    }
    finally { setBusy(false); }
  };
  const apply = async () => {
    if (!items || !selected.length || stale || !canApply) return;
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
      setMessage(`${saved} ${saved === 1 ? 'song' : 'songs'} updated.${suffix}${failures.length ? ` ${failures[0]}` : ''}`);
      setItems(current => current?.filter(item => !chosen.has(item.id) || failedIds.has(item.id)) ?? null);
      setSelected([]); setPage(0);
    } finally { setBusy(false); }
  };
  return <div className="metadata-results">
    <div className="settings-inline-help">
      <button type="button" disabled={busy} onClick={() => void preview()}>Preview filename metadata changes</button>
      <SettingsHelp info label="Filename metadata preview help" text="Shows which fields your current templates extract from library filenames, including values already saved. Previewing makes no changes. Save edited templates before applying changes to existing tracks." />
    </div>
    {items && items.length > 0 && !stale && <>
      <p>{items.length} matched · {changes.length} with changes</p>
      {changes.length > 0 && <div className="settings-inline-help">
        <button type="button" disabled={busy} onClick={() => setSelected(changes.map(item => item.id))}>Select changed songs</button>
        <button type="button" disabled={busy || !selected.length} onClick={() => setSelected([])}>Clear selection</button>
        <button type="button" disabled={busy || !selected.length || !canApply} onClick={() => void apply()}>Apply {selected.length} selected</button>
        {!canApply && <SettingsHelp info label="Apply preview help" text="Save preferences, reopen the preview, and select the songs you want to update." />}
      </div>}
      <div className="metadata-results__table" tabIndex={0} aria-label="Extracted filename metadata">
        <table><thead><tr><th scope="col">File</th><th scope="col">Field</th><th scope="col">Saved value</th><th scope="col">Extracted value</th><th scope="col">Status</th></tr></thead>
          <tbody>{items.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE).map(item => <React.Fragment key={item.id}>
            {item.fields.map((field, index) => <tr key={field.name}>
              {index === 0 && <th scope="rowgroup" rowSpan={item.fields.length}>
                {item.changed && <input type="checkbox" aria-label={`Update ${item.filename}`} disabled={busy} checked={selected.includes(item.id)}
                  onChange={event => setSelected(current => event.target.checked ? [...current, item.id] : current.filter(id => id !== item.id))} />}
                {item.filename}{item.ambiguous && ' (ambiguous)'}
              </th>}
              <td>{field.name}</td><td>{field.before || '—'}</td><td>{field.after || '—'}</td>
              <td>{field.before === field.after ? 'Unchanged' : 'Changed'}</td>
            </tr>)}
          </React.Fragment>)}</tbody>
        </table>
      </div>
      {items.length > PAGE_SIZE && <div className="settings-inline-help">
        <button type="button" disabled={busy || page === 0} onClick={() => setPage(page - 1)}>Previous</button>
        <span>{page * PAGE_SIZE + 1}–{Math.min(items.length, (page + 1) * PAGE_SIZE)} of {items.length}</span>
        <button type="button" disabled={busy || (page + 1) * PAGE_SIZE >= items.length} onClick={() => setPage(page + 1)}>Next</button>
      </div>}
    </>}
    {items && stale && <p role="status">The templates changed. Run Preview again.</p>}
    {message && <p role="status">{message}</p>}
  </div>;
}
