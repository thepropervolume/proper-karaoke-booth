import { useEffect, useMemo, useState } from 'react';
import { IonIcon } from '@ionic/react';
import { chevronDownOutline, chevronForwardOutline, musicalNotesOutline, starOutline } from 'ionicons/icons';
import { isSongbookPublicId, parsePublicSingerProfile, type PublicSingerProfile, type SingerSongbook } from '../domain/singer-songbook';
import type { Song } from '../remote/client';
import type { OpenSingerSong } from './SingerRoomActions';
import { mobileJson, MOBILE_ORIGIN } from './api';
import type { AccountSongbook } from './useAccountSongbook';
import type { SongbookOperation } from './songbook-operations';
import { SongArtwork } from './SingerSongArtwork';
import { canShareInvitation, shareSingerLink } from './singer-invite';
import { liveQueueQrSvg } from '../domain/live-queue-qr';
import { countNames, songbookStats, recommendRoomSongs } from './songbook-insights';
import './singer-community.css';

export type PublicProfileLink = { slug: string; playlist?: string };
export function parsePublicProfileLink(value: string): PublicProfileLink | undefined {
  const input = value.trim();
  if (isSongbookPublicId(input)) return { slug: input };
  try {
    const url = new URL(input, MOBILE_ORIGIN);
    if (url.origin !== MOBILE_ORIGIN || url.pathname !== '/app/' || url.username || url.password || url.hash) return;
    const slug = url.searchParams.get('profile'), playlist = url.searchParams.get('playlist');
    if (!isSongbookPublicId(slug) || playlist !== null && !isSongbookPublicId(playlist) ||
        [...url.searchParams.keys()].some(key => key !== 'profile' && key !== 'playlist') ||
        url.searchParams.getAll('profile').length !== 1 || url.searchParams.getAll('playlist').length > 1) return;
    return playlist ? { slug, playlist } : { slug };
  } catch { return; }
}
export function shareProfileUrl(slug: string, playlist?: string): string {
  return MOBILE_ORIGIN + '/app/?profile=' + slug + (playlist ? '&playlist=' + playlist : '');
}

function ShareLink({ url, label }: { url: string; label: string }) {
  const [message, setMessage] = useState('');
  const [manual, setManual] = useState(false);
  const [showQr, setShowQr] = useState(false);
  const qr = useMemo(() => showQr ? liveQueueQrSvg(url, 'day') : undefined, [showQr, url]);
  useEffect(() => { setMessage(''); setManual(false); setShowQr(false); }, [url]);
  async function share() {
    setMessage('');
    try {
      if (canShareInvitation()) await shareSingerLink({ title: 'KaraBooth', text: 'Open this KaraBooth share', url }, label);
      else { await navigator.clipboard.writeText(url); setMessage('Link copied.'); }
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return;
      setManual(true);
      setMessage('Copy the public link below.');
    }
  }
  return <div className="singer-community-share">
    <button type="button" className="singer-secondary-action" onClick={() => void share()}>{label}</button>
    <button type="button" className="singer-text-action" aria-expanded={showQr} onClick={() => setShowQr(value => !value)}>{showQr ? 'Hide QR Code' : 'Show QR Code'}</button>
    {qr && <img className="singer-community-qr" src={qr} alt="QR code for this public KaraBooth link" />}
    <a href={url} target="_blank" rel="noopener noreferrer">Preview public page</a>
    {manual && <input aria-label="Public link" value={url} readOnly onFocus={event => event.target.select()} />}
    {message && <p role="status">{message}</p>}
  </div>;
}

export function SongbookSyncBanner({ book, devicePlaylistCount, importDevice, deviceHistoryCount, importHistory }: {
  book: AccountSongbook; devicePlaylistCount: number; importDevice: () => Promise<void>; deviceHistoryCount: number; importHistory: () => Promise<void>;
}) {
  const [message, setMessage] = useState('');
  return <section className="singer-community-panel" aria-label="Songbook synchronization">
    <div className="singer-section-heading"><h2 className="singer-subheading">My Songbook</h2>
      <span role="status">{book.status === 'synced' ? 'Synced' : book.status === 'loading' || book.status === 'syncing' ? 'Syncing…' : book.pending ? `${book.pending} pending` : 'On this device'}</span>
    </div>
    {book.storageError && <p role="status" className="mobile-quiet">{book.storageError}</p>}
    {book.status === 'review' && book.pending > 0 ? <div className="singer-community-actions">
      <button type="button" className="singer-secondary-action" onClick={() => void book.resolveReview(true)}>Keep My Change</button>
      <button type="button" className="singer-secondary-action" onClick={() => void book.resolveReview(false)}>Use Cloud Version for This Change</button>
    </div> : book.status !== 'synced' && book.status !== 'syncing' && book.status !== 'loading' &&
      <button type="button" className="singer-secondary-action" onClick={book.retry}>Retry Sync</button>}
    {devicePlaylistCount > 0 && <><p className="mobile-quiet">You have {devicePlaylistCount} {devicePlaylistCount === 1 ? 'playlist' : 'playlists'} saved separately on this device.</p>
      <button type="button" className="singer-secondary-action" disabled={!book.ready} onClick={() => {
        setMessage(''); void importDevice().then(() => setMessage('Device playlists added to your Songbook.')).catch(error => setMessage(error.message));
      }}>Import Device Playlists</button></>}
    {deviceHistoryCount > 0 && <><p className="mobile-quiet">Import {deviceHistoryCount} previously recorded {deviceHistoryCount === 1 ? 'performance' : 'performances'} from this device.</p>
      <button type="button" className="singer-secondary-action" disabled={!book.ready} onClick={() => {
        setMessage(''); void importHistory().then(() => setMessage('Device performance history added to your Songbook.')).catch(error => setMessage(error.message));
      }}>Import Device History</button></>}
    {message && <p role="status">{message}</p>}
  </section>;
}

export function FavoriteArtists({ data, apply, onSearchArtist, disabled = false }: {
  data: SingerSongbook; apply: (operation: SongbookOperation) => Promise<void>; onSearchArtist: (artist: string) => void; disabled?: boolean;
}) {
  const [artist, setArtist] = useState('');
  const [message, setMessage] = useState('');
  function change(name: string, selected: boolean) {
    setMessage('');
    void apply({ type: 'artist', name, selected }).then(() => { if (selected) setArtist(''); }).catch(error => setMessage(error.message));
  }
  return <section className="singer-community-panel" aria-label="Favorite artists">
    <h2 className="singer-subheading">Favorite Artists</h2>
    <form className="singer-community-inline" onSubmit={event => { event.preventDefault(); if (artist.trim()) change(artist, true); }}>
      <input aria-label="Artist name" value={artist} maxLength={200} disabled={disabled} placeholder="Add an artist" onChange={event => setArtist(event.target.value)} />
      <button type="submit" className="singer-secondary-action" disabled={disabled || !artist.trim()}>Add</button>
    </form>
    {data.favoriteArtists.length > 0 && <ul className="singer-result-list">
      {data.favoriteArtists.map(name => <li className="singer-result-row" key={name}>
        <button type="button" className="singer-song-link" onClick={() => onSearchArtist(name)}><span className="singer-copy"><strong>{name}</strong></span><IonIcon icon={chevronForwardOutline} aria-hidden="true" /></button>
        <button type="button" className="singer-text-action" aria-label={`Remove ${name} from favorite artists`} disabled={disabled} onClick={() => change(name, false)}>Remove</button>
      </li>)}
    </ul>}
    {message && <p role="alert">{message}</p>}
  </section>;
}

export function PublicProfileSettings({ book, openProfile }: { book: AccountSongbook; openProfile: (link: PublicProfileLink) => void }) {
  const [input, setInput] = useState('');
  const [message, setMessage] = useState('');
  const { data, receipt } = book;
  const confirmed = data.visibility.publicProfile && receipt?.data.visibility.publicProfile ? receipt.publicSlug : null;
  const mutate = (operation: SongbookOperation) => { setMessage(''); void book.apply(operation).catch(error => setMessage(error.message)); };
  return <section className="singer-community-panel" aria-label="Public profile sharing">
    <h2 className="singer-subheading">Public Profile</h2>
    <p className="mobile-quiet">Choose what others can see using your public link. Your email, private songbook and Spotify listening data are never included.</p>
    <label className="singer-community-checkbox"><input type="checkbox" checked={data.visibility.publicProfile} disabled={!book.ready}
      onChange={event => mutate({ type: 'visibility', field: 'publicProfile', value: event.target.checked })} /> Publish my profile</label>
    {receipt?.data.visibility.publicProfile && !data.visibility.publicProfile && <p role="status">Your link stays active until this change syncs.</p>}
    {data.visibility.publicProfile && <>
      <label className="singer-community-checkbox"><input type="checkbox" checked={data.visibility.avatar === true} disabled={!book.ready}
        onChange={event => mutate({ type: 'visibility', field: 'avatar', value: event.target.checked })} /> Profile photo</label>
      <label className="singer-community-checkbox"><input type="checkbox" checked={data.visibility.artists} disabled={!book.ready}
        onChange={event => mutate({ type: 'visibility', field: 'artists', value: event.target.checked })} /> Favorite artists</label>
      <label className="singer-community-checkbox"><input type="checkbox" checked={data.visibility.history} disabled={!book.ready}
        onChange={event => mutate({ type: 'visibility', field: 'history', value: event.target.checked })} /> Performance history</label>
      {!!data.playlists.length && <><h3>Shared Playlists</h3>{data.playlists.map(playlist => <label className="singer-community-checkbox" key={playlist.id}>
        <input type="checkbox" checked={data.visibility.playlists.includes(playlist.id)} disabled={!book.ready}
          onChange={event => mutate({ type: 'share-playlist', playlistId: playlist.id, selected: event.target.checked })} /> {playlist.name}</label>)}</>}
      {confirmed ? <ShareLink url={shareProfileUrl(confirmed)} label="Share My Profile" /> : <p role="status">Your share link will be available after the profile syncs.</p>}
    </>}
    <h3 className="singer-community-open-heading">Open a Shared Link</h3>
    <form className="singer-community-inline" onSubmit={event => {
      event.preventDefault(); const link = parsePublicProfileLink(input);
      if (link) { setInput(''); setMessage(''); openProfile(link); }
      else setMessage('Enter a valid KaraBooth public profile or playlist link.');
    }}>
      <input value={input} onChange={event => setInput(event.target.value)} aria-label="Public profile or playlist link" placeholder="Public profile or playlist link" autoCapitalize="none" autoComplete="off" />
      <button className="singer-secondary-action" type="submit" disabled={!input.trim()}>Open</button>
    </form>
    {message && <p role="alert">{message}</p>}
  </section>;
}

export function PlaylistSharing({ book, playlistId, openSettings }: { book: AccountSongbook; playlistId: string; openSettings: () => void }) {
  const [message, setMessage] = useState('');
  const selected = book.data.visibility.playlists.includes(playlistId);
  const confirmed = book.receipt?.publicPlaylists.find(item => item.playlistId === playlistId);
  const publicSlug = book.receipt?.publicSlug;
  return <section className="singer-community-panel" aria-label="Share playlist">
    {book.data.visibility.publicProfile ? <>
      <label className="singer-community-checkbox"><input type="checkbox" checked={selected} disabled={!book.ready} onChange={event => {
        setMessage(''); void book.apply({ type: 'share-playlist', playlistId, selected: event.target.checked }).catch(error => setMessage(error.message));
      }} /> Show this playlist on my public profile</label>
      {selected && confirmed && publicSlug ? <ShareLink url={shareProfileUrl(publicSlug, confirmed.publicId)} label="Share Playlist Link" /> : selected && <p role="status">The playlist link will be available after sync.</p>}
      {!selected && confirmed && <p role="status">The playlist stays visible until sync completes.</p>}
    </> : <><p className="mobile-quiet">Enable your public profile to share specific playlists. Other playlists stay private unless you select them.</p>
      <button type="button" className="singer-secondary-action" onClick={openSettings}>Public Profile Settings</button></>}
    {message && <p role="alert">{message}</p>}
  </section>;
}

export function PublicSingerPage({ link, onOpenSong }: { link: PublicProfileLink; onOpenSong: OpenSingerSong }) {
  const [profile, setProfile] = useState<PublicSingerProfile>();
  const [status, setStatus] = useState('Loading public profile…');
  const [retry, setRetry] = useState(0);
  const [expanded, setExpanded] = useState<string | undefined>(link.playlist);
  useEffect(() => {
    const controller = new AbortController();
    setProfile(undefined); setStatus('Loading public profile…'); setExpanded(link.playlist);
    void mobileJson('/v1/mobile/account/public/' + link.slug, undefined, { signal: controller.signal }).then(result => {
      if (controller.signal.aborted) return;
      const found = parsePublicSingerProfile((result as { profile?: unknown } | null)?.profile);
      if (!found || found.slug !== link.slug) throw new Error('The public profile could not be verified.');
      setProfile(found); setStatus('');
    }).catch(() => { if (!controller.signal.aborted) setStatus('This profile is private, unavailable or no longer shared.'); });
    return () => controller.abort();
  }, [link.slug, link.playlist, retry]);
  function trackRow(track: { title: string; artist: string }, index: number) {
    return <li key={index} className="singer-result-row"><button type="button" className="singer-song-link" onClick={event => onOpenSong(track, event.currentTarget)}>
      <SongArtwork /><span className="singer-copy"><strong>{track.title}</strong><small>{track.artist || 'Unknown artist'}</small></span>
      <IonIcon icon={chevronForwardOutline} aria-hidden="true" /></button></li>;
  }
  return <section className="singer-community-public" aria-label="Shared singer profile">
    {!profile ? <><p role="status">{status}</p>{status !== 'Loading public profile…' && <button type="button" className="singer-secondary-action" onClick={() => setRetry(value => value + 1)}>Try Again</button>}</> : <>
      <div className="singer-community-public-identity">
        <span className="singer-profile-portrait">{profile.avatar ? <img src={profile.avatar} alt="" /> : <span aria-hidden="true">{profile.name.trim().split(/\s+/).slice(0, 2).map(value => Array.from(value)[0]).join('').toUpperCase()}</span>}</span>
        <div><h2>{profile.name}</h2>{profile.bio && <p>{profile.bio}</p>}</div>
      </div>
      {profile.favoriteArtists.length > 0 && <><h3>Favorite Artists</h3><ul className="singer-community-artists">{profile.favoriteArtists.map(artist => <li key={artist}>{artist}</li>)}</ul></>}
      {profile.playlists.length > 0 && <><h3>Playlists</h3>{profile.playlists.map(playlist => <section className="singer-community-panel" key={playlist.id}>
        <button className="singer-list-link" type="button" aria-expanded={expanded === playlist.id} onClick={() => setExpanded(current => current === playlist.id ? undefined : playlist.id)}>
          <IonIcon icon={musicalNotesOutline} aria-hidden="true" /><span className="singer-copy"><strong>{playlist.name}</strong><small>{playlist.tracks.length} {playlist.tracks.length === 1 ? 'song' : 'songs'}</small></span><IonIcon icon={expanded === playlist.id ? chevronDownOutline : chevronForwardOutline} aria-hidden="true" /></button>
        {expanded === playlist.id && <ul className="singer-result-list">{playlist.tracks.map(trackRow)}</ul>}
      </section>)}</>}
      {link.playlist && !profile.playlists.some(playlist => playlist.id === link.playlist) && <p role="status">That playlist is no longer shared.</p>}
      {profile.history.length > 0 && <><h3>Performance History</h3><ul className="singer-result-list">{profile.history.map(trackRow)}</ul></>}
      {!profile.favoriteArtists.length && !profile.playlists.length && !profile.history.length && <p className="mobile-quiet">This singer hasn’t shared any songs or artists yet.</p>}
    </>}
  </section>;
}

export function SongbookDiscovery({ data, songs, onOpenSong, onSearchArtist }: {
  data: SingerSongbook; songs: readonly Song[]; onOpenSong: OpenSingerSong; onSearchArtist: (artist: string) => void;
}) {
  const year = new Date().getFullYear();
  const years = [...new Set([year, ...data.history.map(item => new Date(item.observedAt).getFullYear())])].sort((a, b) => b - a);
  const [selectedYear, setSelectedYear] = useState(year);
  const summary = songbookStats(data.history, selectedYear);
  const recommendations = recommendRoomSongs(data, songs);
  const artists = [...new Set([...data.favoriteArtists, ...countNames(data.history.map(item => item.artist)).map(item => item.name)])].slice(0, 5);
  return <>
    {(recommendations.length > 0 || artists.length > 0) && <section className="singer-community-panel" aria-label="Song recommendations">
      <h2 className="singer-subheading">Songs for You</h2>
      {recommendations.length > 0 && <><p className="mobile-quiet">Available in this room, based on your Songbook.</p><ul className="singer-result-list">
        {recommendations.map(song => <li key={song.id} className="singer-result-row"><button type="button" className="singer-song-link" onClick={event => onOpenSong(song, event.currentTarget)}>
          <SongArtwork source={song.source} /><span className="singer-copy"><strong>{song.title}</strong><small>{song.artist || 'Unknown artist'}</small></span><IonIcon icon={chevronForwardOutline} aria-hidden="true" /></button></li>)}
      </ul></>}
      {artists.length > 0 && <div className="singer-community-actions">{artists.map(artist => <button type="button" className="singer-secondary-action" key={artist} onClick={() => onSearchArtist(artist)}>Find songs by {artist}</button>)}</div>}
    </section>}
    {data.history.length > 0 && <section className="singer-community-panel singer-wrapped" aria-label="Karaoke Wrapped">
      <div className="singer-section-heading"><h2 className="singer-subheading"><IonIcon icon={starOutline} aria-hidden="true" /> Karaoke Wrapped</h2>
        <select aria-label="Performance year" value={selectedYear} onChange={event => setSelectedYear(Number(event.target.value))}>{years.map(value => <option key={value}>{value}</option>)}</select></div>
      <div className="singer-wrapped-totals"><div><strong>{summary.performances}</strong><span>{summary.performances === 1 ? 'Performance' : 'Performances'}</span></div><div><strong>{summary.uniqueSongs}</strong><span>{summary.uniqueSongs === 1 ? 'Different song' : 'Different songs'}</span></div></div>
      {summary.topArtist && <p><strong>Top Artist</strong> {summary.topArtist.name} · {summary.topArtist.count} {summary.topArtist.count === 1 ? 'performance' : 'performances'}</p>}
      {summary.topSong && <p><strong>Most Sung</strong> {summary.topSong.name} · {summary.topSong.count} {summary.topSong.count === 1 ? 'time' : 'times'}</p>}
      <p className="mobile-quiet">Based on recorded performance history.</p>
    </section>}
  </>;
}
