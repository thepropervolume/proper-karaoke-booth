import React, { useMemo, useState } from 'react';
import { IMPORTED_OTHER_ID, type ImportedPlaylistAction, type ImportedPlaylistsSnapshot } from '../domain/collections';
import type { Version } from '../domain';

type Props = {
  data: ImportedPlaylistsSnapshot;
  versions: Version[];
  busy: boolean;
  mutate: (action: ImportedPlaylistAction) => Promise<boolean>;
  selectVersion: (id: string) => void;
};

export function ImportedPlaylists({ data, versions, busy, mutate, selectVersion }: Props) {
  const [selected, setSelected] = useState('');
  const [search, setSearch] = useState('');
  const [newName, setNewName] = useState('');
  const [rename, setRename] = useState<string | null>(null);
  const [move, setMove] = useState<{ songId: string; destination: string } | null>(null);
  const [working, setWorking] = useState(false);
  const [status, setStatus] = useState('');
  const playlists = useMemo(() => [...data.playlists].sort((a, b) =>
    Number(a.id === IMPORTED_OTHER_ID) - Number(b.id === IMPORTED_OTHER_ID) || a.name.localeCompare(b.name)), [data.playlists]);
  const songsByPlaylist = useMemo(() => {
    const local = new Map(versions.filter(version => !version.source).map(version => [version.id, version]));
    const byPlaylist = new Map<string, Version[]>();
    for (const item of data.items) {
      const song = local.get(item.versionId);
      if (!song) continue;
      const songs = byPlaylist.get(item.playlistId) ?? [];
      songs.push(song);
      byPlaylist.set(item.playlistId, songs);
    }
    return byPlaylist;
  }, [data.items, versions]);
  const playlist = playlists.find(item => item.id === selected) ?? playlists[0];
  const songs = playlist ? songsByPlaylist.get(playlist.id) ?? [] : [];
  const filtered = playlists.filter(item => item.name.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()));
  const disabled = busy || working;
  const run = async (action: ImportedPlaylistAction) => {
    if (disabled) return false;
    setWorking(true);
    setStatus('');
    try { return await mutate(action); }
    finally { setWorking(false); }
  };
  return <section className="playlist-browser" aria-label="Imported playlists">
    <h3>Imported</h3>
    <details><summary>Create an imported playlist</summary>
      <form className="inline-form" onSubmit={async event => {
        event.preventDefault();
        const id = 'imported-custom-' + crypto.randomUUID();
        if (await run({ type: 'create-imported', id, name: newName })) {
          setSelected(id); setSearch(''); setNewName(''); setRename(null); setMove(null);
        }
      }}>
        <label>New playlist name<input required maxLength={100} value={newName} onChange={event => setNewName(event.target.value)} /></label>
        <button type="submit" disabled={disabled || !newName.trim()}>Create playlist</button>
      </form>
    </details>
    <label>Find an imported playlist<input type="search" value={search} onChange={event => setSearch(event.target.value)} /></label>
    <div className="playlist-browser__list" aria-label="Imported playlist list">
      {filtered.map(item => {
        const count = songsByPlaylist.get(item.id)?.length ?? 0;
        return <button className="playlist-browser__item" key={item.id} type="button" aria-pressed={item.id === playlist?.id} disabled={working} onClick={() => {
          setSelected(item.id); setRename(null); setMove(null); setStatus('');
        }}><strong>{item.name}</strong><small>{count} {count === 1 ? 'song' : 'songs'}</small></button>;
      })}
    </div>
    {!filtered.length && <p className="empty">{search.trim() ? 'No imported playlists match.' : 'No imported playlists yet.'}</p>}
    {playlist && <>
      <div className="inline-form">
        <h4>{playlist.name}</h4>
        {rename === null && <button type="button" disabled={disabled} onClick={() => setRename(playlist.name)}>Rename playlist</button>}
      </div>
      {rename !== null && <form className="inline-form" onSubmit={async event => {
        event.preventDefault();
        if (await run({ type: 'rename-imported', playlistId: playlist.id, name: rename })) setRename(null);
      }}>
        <label>Playlist name<input autoFocus required maxLength={100} value={rename} onChange={event => setRename(event.target.value)} /></label>
        <button type="submit" disabled={disabled || !rename.trim() || rename.trim() === playlist.name}>Save name</button>
        <button type="button" disabled={working} onClick={() => setRename(null)}>Cancel</button>
      </form>}
      {songs.map(song => <div className="track-row" key={song.id}>
        <div><strong>{song.title}</strong><small>{song.artist || 'Unknown artist'}</small></div>
        {move?.songId === song.id ? <form className="inline-form" onSubmit={async event => {
          event.preventDefault();
          const destination = playlists.find(item => item.id === move.destination);
          if (destination && await run({ type: 'move-imported', playlistId: destination.id, versionId: song.id })) {
            setMove(null); setStatus(`Moved ${song.title} to ${destination.name}.`);
          }
        }}>
          <label>Move to<select autoFocus required value={move.destination} onChange={event => setMove({ songId: song.id, destination: event.target.value })}>
            <option value="">Choose a playlist</option>
            {playlists.filter(item => item.id !== playlist.id).map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select></label>
          <button type="submit" disabled={disabled || !move.destination}>Move song</button>
          <button type="button" disabled={working} onClick={() => setMove(null)}>Cancel</button>
        </form> : <div className="inline-form">
          <button type="button" onClick={() => selectVersion(song.id)}>Select</button>
          <button type="button" aria-label={`Move ${song.title}`} disabled={disabled || playlists.length < 2} onClick={() => setMove({ songId: song.id, destination: '' })}>Move</button>
        </div>}
      </div>)}
      {!songs.length && <p className="empty">This playlist has no available songs.</p>}
    </>}
    {status && <p role="status">{status}</p>}
  </section>;
}
