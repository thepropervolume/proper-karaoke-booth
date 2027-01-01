import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { activeLibrarySort, compareLibrarySortValues, cycleLibrarySort, isCustomLibraryResultField, libraryBpm, libraryDate,
  libraryDuration, libraryMusicalKey, type BuiltInLibraryResultField, type LibraryColumn,
  type LibraryResultField, type LibraryResultMetadata, type LibraryResultSort } from '../domain/library-result-fields';
import { capturedMetadataValue } from '../domain/metadata';
import { KARASTUDIO_RELEASE_URL, LIBRARY_RECORDING_FORMATS, libraryRecordingFormat } from '../domain/library-recording-format';
import { HostTrackTitle, type OpenHostTrack } from './HostTrackTitle';
import { RESULT_PROVIDER_COLORS, RESULT_PROVIDER_INK, RESULT_PROVIDER_LABELS, type SongResult } from './unified-song-results';
import { LibraryFieldPicker } from './LibraryFieldPicker';
import { Tooltip } from './Tooltip';
import { pageSelection, renderedRowRanges } from './rendered-rows';
import { useLibraryResultMetadata, type LibraryMetadataReader } from './use-library-result-metadata';
import { brandBrowse, type LibraryBrowse } from './library-browse';
import { brandForLibraryResult, catalogNumberForLibraryResult, djCodeForLibraryResult, trackNumberForLibraryResult } from './library-song-code';

const columnsLayout: Record<BuiltInLibraryResultField, { min: number; flex?: number }> = {
  title: { min: 137, flex: 2 }, artist: { min: 105, flex: 1.45 }, duration: { min: 65 },
  source: { min: 90, flex: 1 }, format: { min: 98 }, code: { min: 88 }, brand: { min: 105, flex: 0.8 }, trackNumber: { min: 105 }, catalogNumber: { min: 122 },
  bpm: { min: 43 }, key: { min: 43 }, date: { min: 95 },
  filename: { min: 145, flex: 1.5 },
};
const dateFormat = new Intl.DateTimeFormat(undefined, { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' });
const optionalMetadataColumns = new Set<LibraryResultField>(['bpm', 'key']);
const localMetadataColumns = new Set<LibraryResultField>(['code', 'brand', 'trackNumber', 'catalogNumber', 'duration', 'bpm', 'key', 'date']);

function localResultIds(rows: readonly SongResult[], filenames: Readonly<Record<string, string>>): string[] {
  return rows.filter(row => row.resultProvider === 'local' && row.persisted && Object.hasOwn(filenames, row.id)).map(row => row.id);
}

/** Imports save a date with each song. Only songs from before that need the date of their file. */
export function undatedLocalResultIds(rows: readonly SongResult[], filenames: Readonly<Record<string, string>>): string[] {
  return localResultIds(rows.filter(row => resultValue('date', row, undefined, undefined) === undefined), filenames);
}

function duration(seconds: number | null | undefined): string {
  if (seconds == null) return '';
  const rounded = Math.round(seconds);
  return `${Math.floor(rounded / 60)}:${String(rounded % 60).padStart(2, '0')}`;
}

function resultValue(field: LibraryResultField, row: SongResult, file: string | undefined, metadata: LibraryResultMetadata | undefined):
  string | number | null | undefined {
  if (isCustomLibraryResultField(field)) return capturedMetadataValue(row.metadataFields, field.slice(7));
  switch (field) {
    case 'title': return row.title;
    case 'artist': return row.artist;
    case 'source': return RESULT_PROVIDER_LABELS[row.resultProvider];
    case 'format': {
      const format = libraryRecordingFormat(row, file);
      return format === 'unknown' ? undefined : LIBRARY_RECORDING_FORMATS[format].label;
    }
    case 'duration': return row.localDurationSeconds ?? libraryDuration(capturedMetadataValue(row.metadataFields, 'duration')) ?? metadata?.durationSeconds ?? row.durationSeconds;
    case 'code': return djCodeForLibraryResult(row, metadata);
    case 'brand': return brandForLibraryResult(row, metadata);
    case 'trackNumber': return trackNumberForLibraryResult(row, metadata);
    case 'catalogNumber': return catalogNumberForLibraryResult(row, metadata);
    case 'bpm': return libraryBpm(capturedMetadataValue(row.metadataFields, 'bpm')) ?? row.bpm ?? metadata?.bpm;
    case 'key': return libraryMusicalKey(capturedMetadataValue(row.metadataFields, 'key')) ?? row.musicalKey ?? metadata?.musicalKey;
    case 'date': return libraryDate(capturedMetadataValue(row.metadataFields, 'date added')) ?? row.dateAdded ?? row.localAddedDate ?? metadata?.dateAdded;
    case 'filename': return row.resultProvider === 'local' ? file ?? '' : '';
  }
}

function cellText(field: LibraryResultField, value: string | number | null | undefined): string {
  if (value == null || value === '') return '';
  if (field === 'duration' && typeof value === 'number') return duration(value);
  if (field === 'date') return dateFormat.format(new Date(value + 'T00:00:00Z'));
  return String(value);
}

export type ResultEntry = SongResult & {
  entryKey?: string; extraCells?: React.ReactNode[]; requestId?: string;
  readOnlyEntry?: boolean; onFind?: (trigger: HTMLButtonElement) => void;
};
const keyFor = (row: ResultEntry) => row.entryKey ?? row.id;

export function SongResults({ rows, extraColumns = [], onDragTracks, onMove, onDelete, selected, onSelect, onQueue, onContext, onOpenTrack, star, listRef, columns,
  columnChoices, filenames, cachedVideoIds, readMetadata, readDates, metadataRevision, missingMedia, newTrackIds, onBrowseArtist, onBrowseBrand,
  sort, onSort, savingColumns, onColumnsChange, emptyMessage, searching }: {
  extraColumns?: readonly { label: string; width: number }[];
  onDragTracks?(event: React.DragEvent, rows: ResultEntry[]): void;
  onMove?(id: string, target: string, after: boolean): void;
  onDelete?(id: string): void;
  rows: readonly ResultEntry[]; selected: string; onSelect(id: string): void; onQueue(row: SongResult): void;
  onContext(row: SongResult, x: number, y: number, metadata?: LibraryResultMetadata, selection?: ResultEntry[]): void;
  onOpenTrack?: OpenHostTrack;
  onBrowseArtist(artist: string): void;
  onBrowseBrand(browse: Extract<LibraryBrowse, { kind: 'brand' }>): void;
  star(row: SongResult): React.ReactNode;
  listRef: React.RefObject<HTMLDivElement | null>;
  columns: readonly LibraryResultField[]; columnChoices: readonly LibraryColumn[]; filenames: Readonly<Record<string, string>>;
  cachedVideoIds: readonly string[];
  readMetadata: LibraryMetadataReader; readDates: LibraryMetadataReader;
  metadataRevision: string; missingMedia?: ReadonlySet<string>; newTrackIds?: ReadonlySet<string>;
  sort: LibraryResultSort; onSort(value: LibraryResultSort): void;
  savingColumns: boolean; onColumnsChange(value: readonly LibraryResultField[]): void; emptyMessage: string; searching: boolean;
}) {
  // Only rows near the visible part of the list are drawn. Blank space stands in for the others.
  const [{ start: windowStart, size: windowSize, rowHeight }, setRowWindow] = useState({ start: 0, size: 64, rowHeight: 34 });
  const measureRows = useCallback(() => {
    const list = listRef.current, height = list?.querySelector<HTMLElement>('.song-option')?.offsetHeight;
    if (!list || !height) return;
    const start = Math.floor(list.scrollTop / height / 16) * 16, size = Math.ceil(list.clientHeight / height) + 16;
    setRowWindow(current => current.start === start && current.size === size && current.rowHeight === height ? current : { start, size, rowHeight: height });
  }, [listRef]);
  const hasRows = rows.length > 0;
  useEffect(() => {
    if (!hasRows || !listRef.current) return;
    const observer = new ResizeObserver(measureRows);
    observer.observe(listRef.current);
    return () => observer.disconnect();
  }, [hasRows, listRef, measureRows]);
  const [focusedId, setFocusedId] = useState('');
  const focusRow = (index: number) => {
    const row = listRef.current?.querySelector<HTMLElement>(`[data-song-index="${index}"]`);
    // Focusing a row above the visible area would center it. Move the list only as far as needed.
    row?.focus({ preventScroll: true });
    row?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  };
  /** Select the last or first visible row. When it is already selected, move on by a page. */
  const pageFrom = (index: number, direction: 1 | -1) => {
    const list = listRef.current;
    if (!list) return;
    const top = list.querySelector('.song-list__columns')?.getBoundingClientRect().bottom ?? list.getBoundingClientRect().top;
    const bottom = list.getBoundingClientRect().top + list.clientTop + list.clientHeight;
    // Allow for rounding, so a row resting against either edge counts as visible.
    const visible = [...list.querySelectorAll<HTMLElement>('[data-song-index]')].filter(row => {
      const box = row.getBoundingClientRect();
      return box.top >= top - 2 && box.bottom <= bottom + 2;
    }).map(row => Number(row.dataset.songIndex));
    const next = pageSelection(index, direction, visible, orderedRows.length);
    // The new row may not be drawn yet, and only a drawn row can take focus.
    flushSync(() => selectIndex(next, false, index));
    focusRow(next);
    flushSync(measureRows);
  };
  const [studioLinkError, setStudioLinkError] = useState(false);
  const openKaraStudio = async () => {
    const bridge = window.tpv as typeof window.tpv & { openKaraStudio?: () => Promise<void> };
    setStudioLinkError(false);
    try {
      if (!bridge.openKaraStudio) { setStudioLinkError(true); return; }
      await bridge.openKaraStudio();
    } catch { setStudioLinkError(true); }
  };
  const columnsTrigger = useRef<HTMLButtonElement>(null);
  const visibleStart = windowStart < rows.length ? windowStart : 0;
  const cachedCommunityVideos = useMemo(() => new Set(cachedVideoIds), [cachedVideoIds]);
  const resultMetadata = useCallback((field: LibraryResultField, row: SongResult, values?: ReadonlyMap<string, LibraryResultMetadata>) => {
    if (row.resultProvider === 'karaokenerds' && (field !== 'duration' || !cachedCommunityVideos.has(row.id))) return;
    return values?.get(row.id);
  }, [cachedCommunityVideos]);
  const sortColumn = useMemo(() => onMove ? null : activeLibrarySort(sort), [sort, onMove]);
  const dateSort = sortColumn?.field === 'date';
  const metadataSort = Boolean(sortColumn && !dateSort && localMetadataColumns.has(sortColumn.field));
  const dateIds = useMemo(() => dateSort ? undatedLocalResultIds(rows, filenames) : [], [dateSort, rows, filenames]);
  const { values: dates, loading: datesLoading } = useLibraryResultMetadata(dateIds, metadataRevision, readDates);
  const ordered = useCallback((values?: ReadonlyMap<string, LibraryResultMetadata>) => {
    if (!sortColumn) return rows;
    const { field, direction } = sortColumn;
    const order = rows.map(row => ({ row, value: resultValue(field, row, filenames[row.id], resultMetadata(field, row, values)) }));
    return order.sort((a, b) => compareLibrarySortValues(a.value, b.value, direction)).map(item => item.row);
  }, [sortColumn, rows, filenames, resultMetadata]);
  const simpleOrder = useMemo(() => metadataSort ? rows : ordered(dateSort ? dates : undefined), [metadataSort, rows, ordered, dateSort, dates]);
  const metadataIds = useMemo(() => {
    const candidates = metadataSort ? rows : simpleOrder.slice(visibleStart, visibleStart + windowSize);
    const needsLocal = metadataSort || columns.some(field => localMetadataColumns.has(field) && !(dateSort && field === 'date'));
    const needsDuration = sortColumn?.field === 'duration' || columns.includes('duration');
    const local = needsLocal ? localResultIds(candidates, filenames) : [];
    const community = needsDuration ? candidates.filter(row => row.persisted && row.resultProvider === 'karaokenerds' &&
      cachedCommunityVideos.has(row.id)).map(row => row.id) : [];
    return [...local, ...community];
  }, [metadataSort, rows, columns, dateSort, simpleOrder, visibleStart, windowSize, filenames, sortColumn, cachedCommunityVideos]);
  const { values: metadata, loading } = useLibraryResultMetadata(metadataIds, metadataRevision, readMetadata);
  const orderedRows: readonly ResultEntry[] = useMemo(() => metadataSort ? ordered(metadata) : simpleOrder, [metadataSort, metadata, ordered, simpleOrder]);
  const anchor = useRef('');
  const [extent, setExtent] = useState('');
  const drag = useRef('');
  const first = anchor.current ? orderedRows.findIndex(r => keyFor(r) === anchor.current) : -1;
  const last = extent ? orderedRows.findIndex(r => keyFor(r) === extent) : -1;
  const active = first >= 0 && last >= 0 && orderedRows[last].id === selected;
  const isSelected = (index: number) => active ? index >= Math.min(first, last) && index <= Math.max(first, last) : orderedRows[index].id === selected;
  const selection = (index: number) => active && isSelected(index)
    ? orderedRows.slice(Math.min(first, last), Math.max(first, last) + 1) : [orderedRows[index]];
  function selectIndex(index: number, extend: boolean, origin: number) {
    const row = orderedRows[index];
    if (!extend || first < 0) anchor.current = keyFor(orderedRows[extend ? origin : index]);
    setExtent(keyFor(row));
    onSelect(row.id);
  }
  // The selected and focused rows stay in the page when scrolled away, so focus and arrow keys keep working.
  const rowRanges = useMemo(() => renderedRowRanges(orderedRows.length, visibleStart, windowSize,
    [active ? last : orderedRows.findIndex(row => row.id === selected), orderedRows.findIndex(row => keyFor(row) === focusedId)]), [orderedRows, visibleStart, windowSize, selected, focusedId, active, last]);
  const valuesFor = (field: LibraryResultField, row: SongResult) => resultValue(field, row, filenames[row.id], resultMetadata(field, row, dateSort && field === 'date' ? dates : metadata));
  const fieldLabels = useMemo(() => new Map(columnChoices.map(field => [field.id, field.label])), [columnChoices]);
  const openColumns = (event: React.SyntheticEvent) => {
    event.preventDefault();
    const trigger = columnsTrigger.current;
    const id = trigger?.getAttribute('popovertarget');
    if (id && !document.getElementById(id)?.matches(':popover-open')) trigger?.click();
  };

  // Keep the song and artist readable when a whole optional column is empty.
  const visibleColumns = columns.filter(field => !optionalMetadataColumns.has(field) ||
    rows.some(row => valuesFor(field, row)));
  const layout = [...extraColumns.map(c => ({ min: c.width, flex: 0 })), ...visibleColumns.map(column => isCustomLibraryResultField(column) ? { min: 112, flex: 0.8 } : columnsLayout[column]), { min: 40 }];
  const grid = layout.map(({ min, flex }) => flex ? `minmax(${min}px, ${flex}fr)` : `${min}px`).join(' ');
  const gridWidth = layout.reduce((width, { min }) => width + min + 8, 16);
  return <div className="library-results-frame">
    {studioLinkError && <p className="library-sort-status" role="alert">Could not open KaraStudio downloads. Visit {KARASTUDIO_RELEASE_URL} in your browser.</p>}
    <div className="library-results-searching" role="status">
      {searching && <><span className="library-results-spinner" aria-hidden="true" /> Searching connected catalogs…</>}
    </div>
    <div ref={listRef} className="library-results" aria-busy={searching} style={{ '--result-grid': grid, '--result-min-width': `${gridWidth}px` } as React.CSSProperties} onScroll={measureRows}><div className="song-list">
    <div className="song-list__columns" role="group" aria-label="Sort or choose result columns"
      onContextMenu={openColumns}
      onKeyDown={event => { if (event.key === 'ContextMenu' || event.key === 'F10' && event.shiftKey) openColumns(event); }}>
      {extraColumns.map(column => <strong key={column.label}>{column.label}</strong>)}
      {visibleColumns.map(field => {
        const name = fieldLabels.get(field) ?? field;
        if (onMove) return <strong key={field} className="song-column-label">{name}</strong>;
        const direction = sortColumn?.field === field ? sortColumn.direction : null;
        const status = direction === 'asc' ? 'ascending' : direction === 'desc' ? 'descending' : 'unsorted';
        const hint = direction === 'desc' ? `Clear ${name} sorting and return to import order.` :
          `Sort by ${name} in ${direction === 'asc' ? 'descending' : 'ascending'} order.`;
        return <Tooltip key={field} text={hint}><button type="button" className="song-column-sort"
          data-sort-field={field} data-direction={direction ?? 'off'} aria-label={`${name}, ${status}`}
          onClick={() => onSort(cycleLibrarySort(sort, field))}>
          <span className="song-column-label">{name}</span><span className="song-column-direction" aria-hidden="true">{direction === 'asc' ? '↑' : direction === 'desc' ? '↓' : '↕'}</span>
        </button></Tooltip>;
      })}
      <LibraryFieldPicker value={columns} options={columnChoices} disabled={savingColumns} onChange={onColumnsChange} triggerRef={columnsTrigger} />
    </div>
    {(loading && metadataSort || datesLoading) && <p className="library-sort-status" role="status">Reading saved media details for sorting…</p>}
    <div role="list" aria-label="Songs">
    {/* One flat list, so a row keeps its element and focus while the ranges around it change. */}
    {rowRanges.flatMap(({ blankBefore, start, end }, range) => [
    blankBefore > 0 && <div key={`blank-${range}`} role="presentation" style={{ height: blankBefore * rowHeight }} />,
    ...orderedRows.slice(start, end).map((row, offset) => {
      const index = start + offset;
      const missing = missingMedia?.has(row.id);
      return <div key={`row-${keyFor(row)}`} className={`track-row song-option ${isSelected(index) ? 'selected' : ''}`} data-provider={row.resultProvider} data-missing={missing || undefined}
      style={{ '--provider-color': RESULT_PROVIDER_COLORS[row.resultProvider],
        '--provider-ink': RESULT_PROVIDER_INK[row.resultProvider] } as React.CSSProperties} role="listitem" aria-setsize={orderedRows.length} aria-posinset={index + 1}
      data-song-result data-song-index={index} onFocus={() => setFocusedId(keyFor(row))} aria-current={isSelected(index) || undefined} tabIndex={0}
      draggable={!!onDragTracks && !row.readOnlyEntry}
      onDragStart={event => { drag.current = row.requestId ?? ''; onDragTracks?.(event, selection(index)); }}
      onDragEnd={() => { drag.current = ''; }}
      onDragOver={event => {
        if (!onMove || !drag.current || !row.requestId || row.requestId === drag.current) return;
        event.preventDefault();
        event.currentTarget.dataset.drop = event.clientY > event.currentTarget.getBoundingClientRect().top + event.currentTarget.offsetHeight / 2 ? 'after' : 'before';
      }}
      onDragLeave={event => { if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) delete event.currentTarget.dataset.drop; }}
      onDrop={event => {
        event.preventDefault();
        const after = event.currentTarget.dataset.drop === 'after';
        delete event.currentTarget.dataset.drop;
        if (drag.current && row.requestId) onMove?.(drag.current, row.requestId, after);
        drag.current = '';
      }}
      onClickCapture={event => {
        if (event.shiftKey) {
          event.preventDefault(); event.stopPropagation();
          selectIndex(index, true, index);
          focusRow(index);
        }
      }}
      onClick={() => selectIndex(index, false, index)}
      onDoubleClick={() => { selectIndex(index, false, index); if (!missing && !row.readOnlyEntry) onQueue(row); }}
      onContextMenu={event => { event.preventDefault(); if (!isSelected(index)) selectIndex(index, false, index); onContext(row, event.clientX, event.clientY, resultMetadata('code', row, metadata), selection(index)); }}
      onKeyDown={event => {
        if (event.target !== event.currentTarget && !event.shiftKey) return;
        if (event.key === 'Delete' && row.requestId && onDelete) { event.preventDefault(); if (!event.repeat) onDelete(row.requestId); }
        else if (event.key === 'Enter') { event.preventDefault(); if (!missing && !row.readOnlyEntry) onQueue(row); }
        else if (event.key === 'ContextMenu' || event.key === 'F10' && event.shiftKey) { event.preventDefault(); const rect = event.currentTarget.getBoundingClientRect(); onContext(row, rect.left, rect.bottom, resultMetadata('code', row, metadata), selection(index)); }
        else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
          event.preventDefault();
          const next = Math.max(0, Math.min(orderedRows.length - 1, index + (event.key === 'ArrowDown' ? 1 : -1)));
          flushSync(() => selectIndex(next, event.shiftKey, index));
          focusRow(next);
        }
        else if ((event.key === 'PageDown' || event.key === 'PageUp') && !event.ctrlKey && !event.altKey && !event.metaKey && !event.shiftKey) { event.preventDefault(); pageFrom(index, event.key === 'PageDown' ? 1 : -1); }
      }}>
      {row.extraCells?.map((cell,i) => <span key={i} className="song-option__cell collection-extra">{cell}</span>)}
      {visibleColumns.map(field => {
        if (row.readOnlyEntry && !row.persisted && field !== 'title' && field !== 'artist') return <span key={field}>—</span>;
        if (field === 'format') {
          const format = libraryRecordingFormat(row, filenames[row.id]);
          const { label, help } = LIBRARY_RECORDING_FORMATS[format];
          const description = format === 'stream' ? `An online provider recording from ${RESULT_PROVIDER_LABELS[row.resultProvider]}.` : help;
          return <Tooltip key={field} text={description}>
            {format === 'tpvkit'
              ? <button type="button" className="song-option__cell song-option__artist" data-field={field} aria-label="TPVKIT. Open KaraStudio downloads."
                  onClick={event => { event.stopPropagation(); void openKaraStudio(); }} onDoubleClick={event => event.stopPropagation()}>{label}</button>
              : <span className="song-option__cell" data-field={field} tabIndex={0}>{label}</span>}
          </Tooltip>;
        }
        const value = cellText(field, valuesFor(field, row));
        if (field === 'title') {
          const catalogNumber = row.resultProvider === 'karafun' ? catalogNumberForLibraryResult(row) : '';
          return <span className="song-option__title" key={field}>
          <strong title={catalogNumber ? `${value} · ${catalogNumber}` : value}>
            <HostTrackTitle track={{ title: row.title, artist: row.artist, versionId: row.persisted ? row.id : undefined, result: row.readOnlyEntry ? undefined : row, requestId: row.requestId }} onOpen={row.onFind ? (_, trigger) => row.onFind!(trigger) : onOpenTrack} />
          </strong>
          {newTrackIds?.has(row.id) && <span className="song-option__new badge">New</span>}
          {row.isDuet && <span className="song-option__duet badge">Duet</span>}
          {missing && <span className="song-option__notice">File missing</span>}</span>;
        }
        if (field === 'artist' && value.trim()) return <button type="button" className="song-option__artist song-option__cell" key={field} data-field={field}
          title={'Browse songs by ' + value} aria-label={'Browse songs by ' + value} onClick={event => { event.stopPropagation(); onBrowseArtist(value); }}
          onDoubleClick={event => event.stopPropagation()}>{value}</button>;
        if ((field === 'code' || field === 'brand') && value) {
          const browse = brandBrowse(row, resultMetadata(field, row, metadata));
          if (browse) return <button type="button" className="song-option__artist song-option__cell" key={field} data-field={field}
            title={`Browse songs from ${value}`} aria-label={`Browse songs from ${value}`}
            onClick={event => { event.stopPropagation(); onBrowseBrand(browse); }} onDoubleClick={event => event.stopPropagation()}>{value}</button>;
        }
        if (field === 'source') return <span className="song-option__cell song-option__source" data-field={field} key={field} title={value}>{value}</span>;
        return <span className="song-option__cell" data-field={field} key={field} title={value || undefined}>{value}</span>;
      })}
      <span className="song-option__actions">{!row.readOnlyEntry && star(row)}</span>
    </div>;
    })])}
    </div>
  </div>
    {!rows.length && !searching && <p className="empty">{emptyMessage}</p>}
    </div>
  </div>;
}
