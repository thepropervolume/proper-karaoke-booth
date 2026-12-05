import React, { useRef, useState } from 'react';
import { LibraryOptionsPopover } from './LibraryOptionsPopover';
import { RESULT_PROVIDER_LABELS, type SongResultProvider } from './unified-song-results';

/** Independent of the global source switches in Preferences. */
export function LibrarySourceFilter({ choices, selected, busy, canReset, onChange, onReorder, onReset }: {
  choices: readonly SongResultProvider[]; selected: readonly SongResultProvider[]; busy: boolean; canReset: boolean;
  onChange(value: SongResultProvider[]): void;
  onReorder(value: SongResultProvider[]): void;
  onReset(): void;
}) {
  const dragging = useRef<SongResultProvider | null>(null);
  const [dropTarget, setDropTarget] = useState<SongResultProvider | null>(null);
  const [reorderMessage, setReorderMessage] = useState('');
  function move(source: SongResultProvider, destination: number) {
    const index = choices.indexOf(source);
    if (busy || index < 0 || index === destination || destination < 0 || destination >= choices.length) return;
    const order = [...choices];
    order.splice(index, 1);
    order.splice(destination, 0, source);
    onReorder(order);
    setReorderMessage(RESULT_PROVIDER_LABELS[source] + ' moved to position ' + (destination + 1) + ' of ' + choices.length + '.');
  }
  return <div className="library-source-filter">
    <LibraryOptionsPopover className="library-source-trigger" label="Filter Sources"
      tooltip="Choose sources to include. Drag them into priority order for results that otherwise sort equally."
      trigger={<>Filter Sources{selected.length > 0 && <span className="library-source-count">{selected.length}</span>} <span aria-hidden="true">▾</span></>}>
        {choices.map((source, index) => <div className="library-source-row" key={source} data-drop-target={dropTarget === source || undefined}
          onDragOver={event => {
            if (!busy && dragging.current && dragging.current !== source) {
              event.preventDefault();
              setDropTarget(source);
            }
          }}
          onDragLeave={event => {
            if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget))
              setDropTarget(current => current === source ? null : current);
          }}
          onDrop={event => {
            event.preventDefault();
            if (dragging.current) move(dragging.current, index);
            dragging.current = null;
            setDropTarget(null);
          }}>
          <label><input type="checkbox" disabled={busy} checked={selected.includes(source)}
            onChange={event => onChange(event.target.checked ? [...selected, source] : selected.filter(item => item !== source))} />
            {RESULT_PROVIDER_LABELS[source]}</label>
          <button className="library-source-grip" type="button" aria-label={'Reorder ' + RESULT_PROVIDER_LABELS[source]}
            title="Drag to reorder or press Up or Down while focused" aria-disabled={busy} draggable={!busy && choices.length > 1}
            onDragStart={event => {
              dragging.current = source;
              event.dataTransfer.effectAllowed = 'move';
              event.dataTransfer.setData('text/plain', source);
            }}
            onDragEnd={() => { dragging.current = null; setDropTarget(null); }}
            onKeyDown={event => {
              if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
              event.preventDefault();
              move(source, index + (event.key === 'ArrowUp' ? -1 : 1));
            }}><svg aria-hidden="true" viewBox="0 0 14 18" width="14" height="18" fill="currentColor">
              <circle cx="4" cy="4" r="1.5"/><circle cx="10" cy="4" r="1.5"/>
              <circle cx="4" cy="9" r="1.5"/><circle cx="10" cy="9" r="1.5"/>
              <circle cx="4" cy="14" r="1.5"/><circle cx="10" cy="14" r="1.5"/>
            </svg></button>
        </div>)}
        {choices.length === 0 && <span className="muted">Enable sources in Preferences.</span>}
        <button type="button" disabled={busy || selected.length === 0} onClick={() => onChange([])}>Show all Sources</button>
        <button type="button" disabled={busy || !canReset} onClick={onReset}>Reset to Default</button>
    </LibraryOptionsPopover>
    <span className="library-source-announcement" role="status">{reorderMessage}</span>
  </div>;
}
