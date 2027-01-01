import React, { useEffect, useId, useRef, useState } from 'react';
import { useNavigationField } from './workspace-history';
import type { DesktopSongbookBridge, DesktopSongbookTrack, DesktopSongbookView } from '../domain/desktop-songbook';
import { catalogRecording } from '../domain/catalog-request';
import { CollectionTracks, type TrackEntry, useCollectionNavigation } from './CollectionTracks';
import { PinButton } from './PinButton';
import { SONGBOOK_CHANGED } from '../domain/playlist-save';

type Props = {
  bridge: DesktopSongbookBridge;
  busy: boolean;
  canQueue(track: DesktopSongbookTrack): boolean;
  onOpen(track: DesktopSongbookTrack, trigger: HTMLButtonElement): void;
  onQueue(track: DesktopSongbookTrack): void;
};

const initial: DesktopSongbookView = { state: 'signed-out' };
const failed = 'Could not reach Account Sync. Try refreshing.';
const signedOut = (view: DesktopSongbookView): view is Extract<DesktopSongbookView, { state: 'signed-out' }> => view.state === 'signed-out';

export function DesktopSongbookPanel({ bridge, busy, canQueue, onOpen, onQueue }: Props) {
  const id = useId();
  const navigation = useCollectionNavigation();
  const [view, setView] = useState<DesktopSongbookView>(initial);
  const [loading, setLoading] = useState(true);
  const [action, setAction] = useState(false);
  const [notice, setNotice] = useState('');
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [remember, setRemember] = useState(false);
  const [selected, setSelected] = useNavigationField('accountPlaylist', '');
  const mounted = useRef(false);
  const generation = useRef(0);
  const working = useRef(false);
  const accountScope = useRef<string | undefined>(undefined);

  // Never restore the previous host's form values on a shared computer,
  // including when the account expires without an explicit sign-out.
  useEffect(() => {
    if (view.state !== 'signed-out') {
      setIdentifier('');
      setPassword('');
      setRemember(false);
    }
  }, [view.state]);

  async function refresh() {
    if (working.current) return;
    const current = generation.current;
    working.current = true;
    setLoading(true);
    try {
      const next = await bridge.desktopSongbookRefresh();
      if (mounted.current && generation.current === current) {
        const scope = signedOut(next) ? undefined : next.accountKey;
        // An expired session must remove the previous account's sidebar pins too.
        if (accountScope.current && scope !== accountScope.current) window.dispatchEvent(new Event(SONGBOOK_CHANGED));
        accountScope.current = scope;
        setView(next);
        setNotice('');
      }
    } catch {
      if (mounted.current && generation.current === current) setNotice(failed);
    } finally {
      if (generation.current === current) {
        working.current = false;
        if (mounted.current) setLoading(false);
      }
    }
  }

  useEffect(() => {
    mounted.current = true;
    void refresh();
    const refreshVisible = () => { if (!document.hidden) void refresh(); };
    const timer = window.setInterval(refreshVisible, 30_000);
    window.addEventListener('focus', refreshVisible);
    window.addEventListener('online', refreshVisible);
    window.addEventListener(SONGBOOK_CHANGED, refreshVisible);
    const clear = () => {
      mounted.current = false;
      generation.current++;
      working.current = false;
      window.clearInterval(timer);
      window.removeEventListener('focus', refreshVisible);
      window.removeEventListener('online', refreshVisible);
      window.removeEventListener(SONGBOOK_CHANGED, refreshVisible);
    };
    return clear;
  }, [bridge]);

  async function changeAccount(update: () => Promise<DesktopSongbookView>) {
    const current = ++generation.current;
    working.current = true;
    setLoading(false);
    setAction(true);
    setNotice('');
    setSelected('');
    try {
      const next = await update();
      if (mounted.current && generation.current === current) {
        accountScope.current = signedOut(next) ? undefined : next.accountKey;
        setView(next);
      }
    } catch {
      if (mounted.current && generation.current === current) setNotice('Could not change the account sign-in. Try again.');
    } finally {
      // Sign-out may finish after the host has navigated to a different panel.
      window.dispatchEvent(new Event(SONGBOOK_CHANGED));
      if (generation.current === current) {
        working.current = false;
        if (mounted.current) setAction(false);
      }
    }
  }

  const playlists = signedOut(view) ? [] : view.playlists;
  const playlist = playlists.find(item => item.id === selected) ?? playlists.find(item => item.starred) ?? playlists[0];

  return <section className="desktop-songbook" aria-labelledby={id}>
    <header className="desktop-songbook-header">
      <div><h3 id={id}>Account Songbook</h3><p className="muted">Open playlists and starred songs saved to your KaraBooth account.</p></div>
      {!signedOut(view) && <div className="desktop-songbook-actions">
        <button type="button" disabled={loading || action} onClick={() => void refresh()}>{loading ? 'Refreshing…' : 'Refresh'}</button>
        <button type="button" disabled={action} onClick={() => {
          setView(initial);
          setIdentifier('');
          setPassword('');
          setRemember(false);
          void changeAccount(() => bridge.desktopSongbookSignOut());
        }}>Sign Out</button>
      </div>}
    </header>
    {(notice || view.message) && <p className="desktop-songbook-feedback" role="status">{notice || view.message}</p>}
    {signedOut(view) ? <form className="desktop-songbook-signin" onSubmit={event => {
      event.preventDefault();
      const input = { identifier, password, remember };
      setPassword('');
      void changeAccount(() => bridge.desktopSongbookSignIn(input));
    }}>
      {loading && <p className="muted" role="status">Checking for a saved sign-in…</p>}
      <label htmlFor={id + '-identifier'}>Email or username</label>
      <input disabled={action} autoComplete="username" id={id + '-identifier'} required maxLength={254} value={identifier}
        onChange={event => setIdentifier(event.target.value)} />
      <label htmlFor={id + '-password'}>Password</label>
      <input disabled={action} type="password" autoComplete="current-password" id={id + '-password'} required maxLength={256}
        value={password} onChange={event => setPassword(event.target.value)} />
      <label className="desktop-songbook-remember"><input type="checkbox" disabled={action} checked={remember}
        onChange={event => setRemember(event.target.checked)} /> Remember on this computer</label>
      <div className="desktop-songbook-actions">
        <button type="submit" className="primary" disabled={action || loading}>{action ? 'Signing in…' : 'Sign In'}</button>
        {view.message && <button type="button" disabled={action || loading} onClick={() => void refresh()}>Refresh Sign-In</button>}
      </div>
      <p className="muted">Use the same account as on your phone. Keep Remember off on shared computers.</p>
    </form> : <>
      <p><strong>{view.name}</strong> <span className="muted">· {view.remembered ? 'Remembered on this device' : 'Signed in for this session'}</span></p>
      {!playlist ? <p className="muted">{view.refreshedAt ? 'No playlists yet. Use Add to Playlist on a song to create one.' : 'Waiting for your first account sync.'}</p> : <>
        <div className="desktop-songbook-picker-row">
          <label className="desktop-songbook-picker" htmlFor={id + '-playlist'}>Playlist
            <select id={id + '-playlist'} value={playlist.id} onChange={event => setSelected(event.target.value)}>
              {playlists.map(item => <option key={item.id} value={item.id}>{item.name} ({item.tracks.length})</option>)}
            </select>
          </label>
          {navigation && view.accountKey && <PinButton navigation={navigation} link={{
            kind: 'account', id: playlist.id, label: playlist.name, accountKey: view.accountKey,
          }} />}
        </div>
        {!playlist.tracks.length && <p className="muted">This playlist has no songs.</p>}
        <CollectionTracks columns={[{ label: 'Actions', width: 160 }]} entries={playlist.tracks.map<TrackEntry>((track, index) => {
          const queueable = view.state === 'ready' && canQueue(track);
          const catalog = queueable && !track.versionId ? track.catalogTrack : undefined;
          return {
            key: playlist.id + '-' + index,
            title: track.title, artist: track.artist, versionId: queueable ? track.versionId : undefined,
            readOnly: !queueable,
            result: catalog ? {
              ...catalogRecording(catalog, 'catalog:youtube:' + catalog.youtubeId, 'karaokenerds'),
              catalogTrack: catalog, catalogBrandCode: catalog.brandCode, catalogBrandName: catalog.brandName,
              dateAdded: catalog.dateAdded, resultProvider: 'karaokenerds', persisted: false,
            } : undefined,
            onFind: trigger => { if (!busy) onOpen(track, trigger); },
            cells: [<span key="actions" onClick={event => event.stopPropagation()} onDoubleClick={event => event.stopPropagation()}>
              {queueable ? <button type="button" disabled={busy} onClick={() => onQueue(track)} aria-label={`Add ${track.title} to Queue`}>
                Add to Queue
              </button> : <button type="button" disabled={busy} onClick={event => onOpen(track, event.currentTarget)}
                title="No exact match available here. Search the library for this song."
                aria-label={`Find ${track.title} in Library`}>Find in Library</button>}
            </span>],
          };
        })} />
      </>}
      <p className="muted">Use Add to Playlist to save songs here. Singer Playlists stay in this show.</p>
    </>}
  </section>;
}
