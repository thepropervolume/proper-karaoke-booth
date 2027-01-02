import React, { useEffect, useMemo, useRef, useState } from 'react';
import { KJ_PICKS_ID, type CollectionsSnapshot, type KjDiscoverySelection, type Playlist } from '../domain/collections';
import type { Singer, Version } from '../domain/index';
import type { DesktopSongbookView } from '../domain/desktop-songbook';
import { isAccountTarget, PLAYLIST_SAVE_LIMIT, SONGBOOK_CHANGED, type PlaylistTarget, type SavePlaylistBridge } from '../domain/playlist-save';
import './add-to-playlist.css';

export type PlaylistSong = Version & { discovery?: KjDiscoverySelection };

export async function savePlaylistSongs(target: PlaylistTarget, songs: readonly PlaylistSong[]): Promise<CollectionsSnapshot> {
  const api = window.tpv as typeof window.tpv & SavePlaylistBridge;
  if (!songs.length || songs.length > PLAYLIST_SAVE_LIMIT) throw new Error('Select up to 1,000 songs at a time.');
  try {
    return await api.savePlaylistSongs({ target, tracks: songs.map(song => song.discovery ?? song.id) });
  } catch (reason) {
    const message = reason instanceof Error ? reason.message.replace(/^Error invoking remote method '[^']+': Error: /, '') : '';
    throw new Error(message || 'Could not save the selection. Check the playlist and try again.');
  } finally {
    if (isAccountTarget(target)) window.dispatchEvent(new Event(SONGBOOK_CHANGED));
  }
}

type Option = { label: string; value: PlaylistTarget; disabled?: boolean };
type Group = { label: string; options: Option[] };

export function playlistGroups(singers: Singer[], playlists: Playlist[], account?: DesktopSongbookView) {
  const groups: Group[] = [];
  const local = (p: Playlist, prefix = ''): Option => ({ label: prefix + p.name, value: { kind: 'playlist', id: p.id } });
  groups.push({ label: 'This show', options: playlists.filter(p => p.singerId === null).map(p => local(p)) });
  if (account && account.state !== 'signed-out') {
    const accountKey = account.accountKey ?? '';
    const disabled = account.state !== 'ready' || !accountKey;
    const options: Option[] = account.playlists.map(p => ({
      label: p.name + ' (' + p.tracks.length + ')' + (p.shared ? ' · Public' : ''),
      value: { kind: 'account', id: p.id, accountKey }, disabled,
    }));
    if (!account.playlists.some(p => p.starred)) options.unshift({
      label: 'Starred Songs (0)', value: { kind: 'account-starred', accountKey }, disabled,
    });
    groups.push({ label: 'Account Songbook · ' + account.name, options });
  }
  for (const singer of singers) {
    if (singer.archived) continue;
    const lists = playlists.filter(p => p.singerId === singer.id);
    const options: Option[] = lists.map(p => local(p, singer.name + ' · '));
    if (!lists.some(p => p.name.trim().toLowerCase() === 'favorites')) options.unshift({
      label: singer.name + ' · Favorites', value: { kind: 'favorites', singerId: singer.id },
    });
    groups.push({ label: singer.name, options });
  }
  return groups;
}

export function AddToPlaylistDialog({ songs, playlists, singers, onSaved, onClose }: {
  songs: readonly PlaylistSong[]; playlists: Playlist[]; singers: Singer[];
  onSaved: (next: CollectionsSnapshot) => void; onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [choice, setChoice] = useState(JSON.stringify({ kind: 'playlist', id: KJ_PICKS_ID }));
  const [account, setAccount] = useState<DesktopSongbookView>();
  const [creating, setCreating] = useState(false);
  const [owner, setOwner] = useState('show');
  const [name, setName] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => { ref.current?.showModal(); return () => ref.current?.close(); }, []);
  useEffect(() => {
    let mounted = true;
    window.tpv.desktopSongbookRefresh()
      .then(view => { if (mounted) setAccount(view); })
      .catch(() => { if (mounted) setAccount({ state: 'signed-out', message: 'Account Songbook unavailable.' }); });
    return () => { mounted = false; };
  }, [attempt]);

  const groups = useMemo(() => playlistGroups(singers, playlists, account), [singers, playlists, account]);
  const selected = groups.flatMap(g => g.options).find(o => JSON.stringify(o.value) === choice);
  const accountKey = account?.state === 'ready' ? account.accountKey : undefined;
  const canCreate = owner === 'show' || (owner.startsWith('singer:') && singers.some(s => s.id === owner.slice(7))) ||
    !!accountKey && owner === 'account:' + accountKey;
  const eligible = creating ? !!name.trim() && canCreate : !!selected && !selected.disabled;
  const cloud = creating ? owner.startsWith('account:') : !!selected && isAccountTarget(selected.value);
  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (saving || !eligible) return;
    const target: PlaylistTarget = !creating ? selected!.value :
      cloud ? { kind: 'new-account', accountKey: accountKey!, name: name.trim() } :
        { kind: 'new', singerId: owner === 'show' ? null : owner.slice(7), name: name.trim() };
    setSaving(true); setError('');
    try { onSaved(await savePlaylistSongs(target, songs)); onClose(); }
    catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not save the selection.');
      if (isAccountTarget(target)) setAttempt(n => n + 1);
    } finally { setSaving(false); }
  };
  return <dialog ref={ref} className="settings-dialog playlist-save" aria-labelledby="add-to-playlist-title"
    onCancel={event => { event.preventDefault(); if (!saving) onClose(); }}>
    <form onSubmit={event => void submit(event)}>
      <h2 id="add-to-playlist-title">Add to Playlist</h2>
      <div className="playlist-save-body">
        <p>{songs.length === 1 ? [songs[0].title, songs[0].artist].filter(Boolean).join(' · ') : songs.length + ' songs selected'}</p>
        {creating ? <>
          <label>Save to<select value={owner} disabled={saving} onChange={event => setOwner(event.target.value)}>
            <option value="show">This show</option>
            {account?.state === 'ready' && accountKey && <option value={'account:' + accountKey}>Account Songbook · {account.name}</option>}
            {singers.filter(s => !s.archived).map(s => <option value={'singer:' + s.id} key={s.id}>{s.name}</option>)}
          </select></label>
          <label>Playlist name<input autoFocus required maxLength={100} value={name} disabled={saving} onChange={event => setName(event.target.value)} /></label>
        </> : <label>Playlist<select value={choice} disabled={saving} onChange={event => setChoice(event.target.value)}>
          {!selected && <option value={choice} disabled>Choose a playlist</option>}
          {groups.map(g => <optgroup key={JSON.stringify(g.options[0]?.value) ?? g.label} label={g.label}>
            {g.options.map(o => <option key={JSON.stringify(o.value)} value={JSON.stringify(o.value)} disabled={o.disabled}>{o.label}</option>)}
          </optgroup>)}
        </select></label>}
        <button type="button" disabled={saving} onClick={() => { setCreating(!creating); setError(''); }}>
          {creating ? 'Choose existing playlist' : 'New playlist…'}
        </button>
        {cloud && account?.state === 'ready' && <p className="muted">Syncs song details to {account.name}’s account. No media uploads.</p>}
        {!account ? <p role="status" className="muted">Checking Account Songbook…</p> :
          !accountKey && <p className="muted">{account.message || (account.state === 'signed-out'
            ? 'Sign in under Collections → Account Songbook to save to your account.' : 'Refresh Account Songbook to enable saving.')}</p>}
        {error && <p role="alert">{error}</p>}
      </div>
      <div className="settings-actions"><button type="button" onClick={onClose} disabled={saving}>Cancel</button>
        <button className="primary" type="submit" disabled={saving || !eligible}>{saving ? 'Saving…' :
          creating ? 'Create and Add' : songs.length === 1 ? 'Add Song' : 'Add Songs'}</button></div>
    </form>
  </dialog>;
}
