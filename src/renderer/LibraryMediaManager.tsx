import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigationField } from './workspace-history';
import type { Version } from '../domain';
import type { ImportSelection } from '../domain/import-job';
import type { LibraryMediaEntry, LibraryMediaRemoval } from '../domain/media-review';
import { ImportPanel, type ImportBridge } from './ImportPanel';
import { HostTrackTitle, type OpenHostTrack } from './HostTrackTitle';
import '../styles/library-media-manager.scss';

type ActionResult = { ok: boolean; cancelled?: boolean; error?: string; notice?: string };
type ManagerBridge = { getLibraryMediaEntries(): Promise<LibraryMediaEntry[]>; imports: ImportBridge };
const PAGE_SIZE = 40;

export function LibraryMediaManager({ bridge, versions, refresh, importing, fileOperation, onAdd, onRemove, onOpenTrack, onClose }: {
  bridge: ManagerBridge;
  versions: readonly Version[];
  refresh: number;
  importing: boolean;
  fileOperation: boolean;
  onAdd(kind: ImportSelection): Promise<ActionResult>;
  onRemove(input: LibraryMediaRemoval): Promise<ActionResult>;
  onOpenTrack?: OpenHostTrack;
  onClose(): void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [entries, setEntries] = useState<LibraryMediaEntry[] | null>(null);
  const [tab, setTab] = useNavigationField<'songs' | 'folders'>('mediaTab', 'songs');
  const [query, setQuery] = useNavigationField('mediaSearch', '');
  const [page, setPage] = useNavigationField('mediaPage', 0);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [adding, setAdding] = useState(false);
  const [showProgress, setShowProgress] = useState(false);
  const [editing, setEditing] = useState(false);
  const localVersions = useMemo(() => new Map(versions.filter(song => !song.source && !song.removedFromLibrary)
    .map(song => [song.id, song])), [versions]);
  const localIds = useMemo(() => JSON.stringify([...localVersions.keys()]), [localVersions]);

  useEffect(() => {
    const window = dialog.current;
    window?.showModal();
    return () => window?.close();
  }, []);
  useEffect(() => {
    let active = true;
    void bridge.getLibraryMediaEntries().then(items => { if (active) setEntries(items); })
      .catch(() => { if (active) setError('Could not read the imported library. Close and reopen this window to retry.'); });
    return () => { active = false; };
  }, [bridge, localIds, refresh]);

  const songs = useMemo(() => (entries ?? []).flatMap(entry => {
    const song = localVersions.get(entry.id);
    return song ? [{ ...entry, title: song.title, artist: song.artist }] : [];
  }).sort((a, b) => a.title.localeCompare(b.title) || a.artist.localeCompare(b.artist)), [entries, localVersions]);
  const folders = useMemo(() => {
    const unique = new Map<string, { id: string; path: string; count: number }>();
    for (const song of songs) if (song.folder) {
      const existing = unique.get(song.folder);
      if (existing) existing.count++;
      else unique.set(song.folder, { id: song.id, path: song.folder, count: 1 });
    }
    return [...unique.values()].sort((a, b) => a.path.localeCompare(b.path));
  }, [songs]);
  const term = query.trim().toLocaleLowerCase();
  const matchedSongs = songs.filter(song => `${song.title} ${song.artist} ${song.filename} ${song.folder}`.toLocaleLowerCase().includes(term));
  const matchedFolders = folders.filter(folder => folder.path.toLocaleLowerCase().includes(term));
  const count = tab === 'songs' ? matchedSongs.length : matchedFolders.length;
  const pages = Math.ceil(count / PAGE_SIZE);
  const activePage = Math.max(0, Math.min(page, pages - 1));
  const start = activePage * PAGE_SIZE;
  const disabled = importing || fileOperation || adding || editing;
  const switchTab = (next: typeof tab) => { setTab(next); setQuery(''); setPage(0); };
  const add = async (kind: ImportSelection) => {
    setAdding(true); setError(''); setMessage('');
    try {
      const result = await onAdd(kind);
      if (!result.ok) setError(result.error || 'Could not open the import picker. Try again.');
      else if (!result.cancelled) setShowProgress(true);
    }
    catch { setError('Could not open the import picker. Try again.'); }
    finally { setAdding(false); }
  };
  const remove = async (selection: LibraryMediaRemoval) => {
    setEditing(true); setError(''); setMessage('');
    try {
      const result = await onRemove(selection);
      if (!result.ok) setError(result.error || 'Could not remove the selected library entries.');
      else if (!result.cancelled) setMessage(result.notice || 'Library updated.');
    } catch { setError('Could not remove the selected library entries.'); }
    finally { setEditing(false); }
  };

  return <dialog ref={dialog} className="settings-dialog library-media-manager" aria-labelledby="library-media-manager-title"
    onCancel={event => { event.preventDefault(); if (!editing && !adding) onClose(); }}>
    <div className="library-media-manager__heading">
      <h2 id="library-media-manager-title">Manage Library Files and Folders</h2>
      <button type="button" disabled={editing || adding} onClick={onClose}>Close</button>
    </div>
    <div className="library-media-manager__controls">
      <div role="group" aria-label="View imported items">
        <button type="button" aria-pressed={tab === 'songs'} onClick={() => switchTab('songs')}>Songs ({songs.length})</button>
        <button type="button" aria-pressed={tab === 'folders'} onClick={() => switchTab('folders')}>Folders ({folders.length})</button>
      </div>
      <div role="group" aria-label="Manage library files">
        <button type="button" disabled={disabled} onClick={() => void add('files')}>Add Files…</button>
        <button type="button" disabled={disabled} onClick={() => void add('folder')}>Add Folder…</button>
        <button type="button" disabled={disabled} onClick={() => void remove({ kind: 'folder' })}>Choose Folder to Remove…</button>
      </div>
    </div>
    <label>Find {tab}<input type="search" value={query} autoFocus onChange={event => { setQuery(event.target.value); setPage(0); }} /></label>
    {showProgress || importing ? <ImportPanel bridge={bridge.imports} /> : null}
    {message && <p role="status">{message}</p>}
    {error && <p role="alert">{error}</p>}
    {entries === null && !error && <p role="status">Reading the library…</p>}
    {entries !== null && !count && <p className="muted">{term ? 'No matching items.' : tab === 'songs' ? 'No imported songs.' : 'No source folders.'}</p>}
    {count > 0 && <ul className="library-media-manager__list" aria-label={tab === 'songs' ? 'Imported songs' : 'Source folders'}>
      {tab === 'songs' ? matchedSongs.slice(start, start + PAGE_SIZE).map(song => <li className="track-row" key={song.id}>
        <div><strong><HostTrackTitle track={{ versionId: song.id, title: song.title, artist: song.artist }} onOpen={onOpenTrack} /></strong>{song.artist && <small>{song.artist}</small>}{song.filename && <small>{song.filename}</small>}</div>
        <button type="button" disabled={disabled} aria-label={`Remove ${song.title} from library`} onClick={() => void remove({ kind: 'file', id: song.id })}>Remove…</button>
      </li>) : matchedFolders.slice(start, start + PAGE_SIZE).map(folder => <li className="track-row" key={folder.path}>
        <div><strong>{folder.path}</strong><small>{folder.count} {folder.count === 1 ? 'song' : 'songs'} directly in this folder. Removal includes subfolders.</small></div>
        <button type="button" disabled={disabled} aria-label={`Remove folder ${folder.path} from library`} onClick={() => void remove({ kind: 'parent', id: folder.id })}>Remove Folder…</button>
      </li>)}
    </ul>}
    {pages > 1 && <div className="library-media-manager__pagination">
      <button type="button" disabled={activePage === 0} onClick={() => setPage(activePage - 1)}>Previous</button>
      <span>Page {activePage + 1} of {pages}</span>
      <button type="button" disabled={activePage === pages - 1} onClick={() => setPage(activePage + 1)}>Next</button>
    </div>}
  </dialog>;
}
