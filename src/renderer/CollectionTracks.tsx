import React, { createContext, useContext, useMemo, useRef, useState } from 'react';
import type { LibraryResultSort } from '../domain/library-result-fields';
import type { LibraryNavigation } from './LibraryNavigation';
import { SongResults, type ResultEntry } from './SongResults';
import type { SongResult } from './unified-song-results';

type GridProps = React.ComponentProps<typeof SongResults>;
export type TrackEntry = {
  key: string; versionId?: string; title: string; artist?: string; result?: SongResult; cells?: React.ReactNode[];
  requestId?: string; readOnly?: boolean; onFind?: (trigger: HTMLButtonElement) => void;
};
type GridContext = {
  navigation: LibraryNavigation;
  saved: ReadonlyMap<string, SongResult>;
  props: Omit<GridProps, 'listRef' | 'rows' | 'sort' | 'onSort'>;
};
export const CollectionGrid = createContext<GridContext | null>(null);
export const useCollectionNavigation = () => useContext(CollectionGrid)?.navigation ?? null;

export function CollectionTracks({ entries, columns, onMove, onDelete }: {
  entries: TrackEntry[]; columns?: GridProps['extraColumns']; onMove?: GridProps['onMove']; onDelete?: GridProps['onDelete'];
}) {
  const grid = useContext(CollectionGrid);
  const list = useRef<HTMLDivElement>(null);
  const [sort, setSort] = useState<LibraryResultSort>('import-oldest');
  const rows: ResultEntry[] = useMemo(() => entries.map(item => {
    const version = item.result ?? (item.versionId ? grid?.saved.get(item.versionId) : undefined);
    return {
      ...(version ?? { id: 'unresolved-' + item.key, title: item.title, artist: item.artist ?? '', rating: 'unrated' as const,
        resultProvider: 'local' as const, persisted: false }),
      entryKey: item.key, requestId: item.requestId, extraCells: item.cells, readOnlyEntry: !version || item.readOnly, onFind: item.onFind,
    };
  }), [entries, grid?.saved]);
  if (!entries.length) return null;
  if (!grid) return <>{entries.map(entry => <div className="track-row" key={entry.key}>{entry.title} {entry.artist}{entry.cells}</div>)}</>;
  return <div className="collection-grid">
    <SongResults {...grid.props} rows={rows} extraColumns={columns} onMove={onMove} onDelete={onDelete}
      listRef={list} sort={sort} onSort={setSort} />
  </div>;
}
