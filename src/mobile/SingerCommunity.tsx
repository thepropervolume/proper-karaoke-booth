import { useEffect, useMemo, useState } from 'react';
import { IonIcon } from '@ionic/react';
import { chevronDownOutline, chevronForwardOutline, musicalNotesOutline, starOutline } from 'ionicons/icons';
import { isSongbookPublicId, parsePublicSingerProfile, type PublicSingerProfile, type SingerSongbook } from '../domain/singer-songbook';
import { canonicalAccountUsername } from '../domain/account-username';
import type { Song } from '../remote/client';
import type { OpenSingerSong } from './SingerRoomActions';
import { mobileJson, MOBILE_ORIGIN, MobileHttpError } from './api';
import { PUBLIC_PROFILE_RULES_VERSION, PUBLIC_PROFILE_REASONS, isPublicProfileContentHash, type PublicProfileReason } from '../domain/public-profile-safety';
import { PUBLIC_SAFETY_PATH, type PublicProfileSafetyView } from './usePublicProfileSafety';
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
    <button type="button" className="singer-primary-action" onClick={() => void share()}>{label}</button>
    <button type="button" className="singer-text-action" aria-expanded={showQr} onClick={() => setShowQr(value => !value)}>{showQr ? 'Hide QR Code' : 'Show QR Code'}</button>
    {qr && <img className="singer-community-qr" src={qr} alt="QR code for this public KaraBooth link" />}
    <a href={url} target="_blank" rel="noopener noreferrer">Preview public page</a>
    {manual && <input aria-label="Public link" value={url} readOnly onFocus={event => event.target.select()} />}
    {message && <p role="status">{message}</p>}
  </div>;
}

export function SongbookSyncBanner({ book, devicePlaylistCount, importDevice, deviceHistoryCount, importHistory, devicePlaylistsAvailable = false }: {
  book: AccountSongbook; devicePlaylistCount: number; importDevice: () => Promise<void>; deviceHistoryCount: number; importHistory: () => Promise<void>;
  devicePlaylistsAvailable?: boolean;
}) {
  const [message, setMessage] = useState<{ kind: 'playlists' | 'history'; owner?: string; error?: string }>();
  const [working, setWorking] = useState(false);
  const connected = book.status === 'synced' && !!book.receipt && !book.pending;
  const owner = book.tokenProof;
  async function importData(kind: 'playlists' | 'history', action: () => Promise<void>) {
    if (!connected || working) return;
    setWorking(true);
    setMessage(undefined);
    try { await action(); setMessage({ kind, owner }); }
    catch (error) { setMessage({ kind, owner, error: error instanceof Error ? error.message : 'Could not save the device data.' }); }
    finally { setWorking(false); }
  }
  return <section className="singer-community-panel" aria-label="Account synchronization">
    <div className="singer-section-heading"><h2 className="singer-subheading">Account Sync</h2>
      <span role="status">{connected ? 'Synced' : book.status === 'loading' || book.status === 'syncing' ? 'Syncing…' : book.pending ? `${book.pending} pending` : 'On this device'}</span>
    </div>
    <p className="mobile-quiet">Syncs your music using your KaraBooth account across iPhone, Android and web.</p>
    {book.storageError && <p role="status" className="mobile-quiet">{book.storageError}</p>}
    {book.status === 'review' && book.pending > 0 ? <div className="singer-community-actions">
      <button type="button" className="singer-secondary-action" onClick={() => void book.resolveReview(true)}>Keep My Change</button>
      <button type="button" className="singer-secondary-action" onClick={() => void book.resolveReview(false)}>Use Account Version for This Change</button>
    </div> : book.status === 'offline' &&
      <button type="button" className="singer-secondary-action" onClick={book.retry}>Retry Sync</button>}
    {!connected && devicePlaylistsAvailable && <p className="mobile-quiet">Your device playlists are still available here. Import them after account sync connects.</p>}
    {connected && devicePlaylistCount > 0 && <><p className="mobile-quiet">{devicePlaylistCount} device {devicePlaylistCount === 1 ? 'playlist has' : 'playlists have'} music that hasn’t been imported into this account.</p>
      <button type="button" className="singer-secondary-action" disabled={working} onClick={() => void importData('playlists', importDevice)}>Import Device Playlists</button></>}
    {connected && deviceHistoryCount > 0 && <><p className="mobile-quiet">Import {deviceHistoryCount} previously recorded {deviceHistoryCount === 1 ? 'performance' : 'performances'} from this device.</p>
      <button type="button" className="singer-secondary-action" disabled={working} onClick={() => void importData('history', importHistory)}>Import Device History</button></>}
    {message && message.owner === owner && <p role={message.error ? 'alert' : 'status'}>{message.error ||
      (connected && (message.kind === 'playlists' ? !devicePlaylistCount : !deviceHistoryCount)
        ? 'Device data synchronized to your account.' : 'Device data is saved locally. Check account sync to confirm it was synchronized.')}</p>}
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

export function PublicProfileSettings({ book, safety, openProfile }: { book: AccountSongbook; safety: PublicProfileSafetyView;
  openProfile: (link: PublicProfileLink) => void }) {
  const [input, setInput] = useState('');
  const [message, setMessage] = useState('');
  const [agreed, setAgreed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [lookingUp, setLookingUp] = useState(false);
  const { data, receipt } = book;
  const state = safety.status;
  const confirmed = state?.publication === 'published' && !book.pending && data.visibility.publicProfile && receipt?.data.visibility.publicProfile ? receipt.publicSlug : null;
  const mutate = (operation: SongbookOperation) => { setMessage(''); void book.apply(operation).catch(error => setMessage(error.message)); };
  const safetyChange = async (action: Parameters<typeof safety.mutate>[0]) => {
    setBusy(true); setMessage('');
    try { await safety.mutate(action); }
    catch { setMessage('The safety service could not confirm this change. Try again.'); }
    finally { setBusy(false); }
  };
  async function acceptRules() {
    if (!agreed || busy) return;
    setBusy(true); setMessage('');
    try {
      await safety.mutate({ action: 'consent', version: PUBLIC_PROFILE_RULES_VERSION });
      if (!data.visibility.publicProfile) await book.apply({ type: 'visibility', field: 'publicProfile', value: true });
      setAgreed(false);
    } catch { setMessage('Could not request publication. Try again.'); }
    finally { setBusy(false); }
  }
  return <section className="singer-community-panel" aria-label="Public profile sharing">
    <h2 className="singer-subheading">Public Profile</h2>
    <p className="mobile-quiet">Choose what others can see using your public link or custom username. Your email, private songbook and Spotify listening data are never included.</p>
    {safety.unavailable && <p role="status">Public profile sharing is currently unavailable. Your private Songbook is still available.</p>}
    {!state && !safety.unavailable && <p role="status">Checking public profile availability…</p>}
    {state && !state.consent && state.publication !== 'suspended' && <div className="singer-community-panel">
      <h3>Public Profile Rules</h3>
      <p>Share only content you have permission to publish. Harassment, threats, hate, sexual or otherwise inappropriate content and spam are prohibited. The Proper Volume reviews public content and may remove profiles that violate these rules.</p>
      <label className="singer-community-checkbox"><input type="checkbox" checked={agreed} disabled={busy} onChange={event => setAgreed(event.target.checked)} /> I agree to the Public Profile Rules</label>
      <button type="button" className="singer-secondary-action" disabled={!agreed || busy || !book.ready} onClick={() => void acceptRules()}>Agree and Request Publication</button>
    </div>}
    {(state?.consent || data.visibility.publicProfile) && <label className="singer-community-checkbox"><input type="checkbox" checked={data.visibility.publicProfile}
      disabled={!book.ready || busy || !data.visibility.publicProfile && (!state?.consent || state.publication === 'suspended')}
      onChange={event => mutate({ type: 'visibility', field: 'publicProfile', value: event.target.checked })} /> Publish my profile</label>}
    {receipt?.data.visibility.publicProfile && !data.visibility.publicProfile && <p role="status">Your link stays active until this change syncs.</p>}
    {state?.publication === 'suspended' && <p role="status">Your public profile has been suspended. You can contact <a href="https://thepropervolume.com/contact/" target="_blank" rel="noopener noreferrer">Help &amp; Support</a> for assistance.</p>}
    {data.visibility.publicProfile && state?.publication !== 'suspended' && <>
      <label className="singer-community-checkbox"><input type="checkbox" checked={data.visibility.avatar === true} disabled={!book.ready}
        onChange={event => mutate({ type: 'visibility', field: 'avatar', value: event.target.checked })} /> Profile photo</label>
      <label className="singer-community-checkbox"><input type="checkbox" checked={data.visibility.artists} disabled={!book.ready}
        onChange={event => mutate({ type: 'visibility', field: 'artists', value: event.target.checked })} /> Favorite artists</label>
      <label className="singer-community-checkbox"><input type="checkbox" checked={data.visibility.history} disabled={!book.ready}
        onChange={event => mutate({ type: 'visibility', field: 'history', value: event.target.checked })} /> Performance history</label>
      {!!data.playlists.length && <><h3>Shared Playlists</h3>{data.playlists.map(playlist => <label className="singer-community-checkbox" key={playlist.id}>
        <input type="checkbox" checked={data.visibility.playlists.includes(playlist.id)} disabled={!book.ready}
          onChange={event => mutate({ type: 'share-playlist', playlistId: playlist.id, selected: event.target.checked })} /> {playlist.name}</label>)}</>}
      <p className="mobile-quiet">Each public change, including new shared performances or a changed photo, requires review. Your public profile is temporarily unavailable while changed content awaits review.</p>
      {confirmed ? <ShareLink url={shareProfileUrl(confirmed)} label="Share My Profile" /> :
        <p role="status">{state?.publication === 'pending' ? 'Awaiting review of your public profile.' : 'Your share link becomes available after synchronization and review.'}</p>}
      {!confirmed && <button type="button" className="singer-secondary-action" onClick={safety.refresh}>Check Review Status</button>}
    </>}
    {!!state?.blocked.length && <section className="singer-community-panel" aria-label="Blocked public profiles">
      <h3>Blocked Profiles</h3><p className="mobile-quiet">Blocking hides profiles between signed-in accounts. Unblock a profile to allow future viewing.</p>
      <ul className="singer-result-list">{state.blocked.map(profile => <li className="singer-result-row" key={profile.id}>
        <strong>{profile.name}</strong><button type="button" className="singer-text-action" disabled={busy}
          aria-label={'Unblock ' + profile.name} onClick={() => void safetyChange({ action: 'unblock', id: profile.id })}>Unblock</button>
      </li>)}</ul>
    </section>}
    <h3 className="singer-community-open-heading">Open a Shared Link</h3>
    <form className="singer-community-inline" onSubmit={event => {
      event.preventDefault();
      if (lookingUp) return;
      const link = parsePublicProfileLink(input);
      if (link) { setInput(''); setMessage(''); openProfile(link); return; }
      const username = canonicalAccountUsername(input.trim().replace(/^@/, ''));
      if (!username) { setMessage('Enter a valid public username, profile link or playlist link.'); return; }
      setLookingUp(true); setMessage('');
      void safety.lookupUsername(username).then(slug => {
        setInput(''); openProfile({ slug });
      }).catch(error => {
        setMessage(error instanceof MobileHttpError && error.status === 503
          ? 'Public username lookup is temporarily unavailable.' : 'No available public profile for that username.');
      }).finally(() => setLookingUp(false));
    }}>
      <input value={input} onChange={event => setInput(event.target.value)} aria-label="Username, public profile or playlist link"
        placeholder="Username or shared link" autoCapitalize="none" autoCorrect="off" spellCheck={false} autoComplete="off" disabled={lookingUp} />
      <button className="singer-secondary-action" type="submit" disabled={!input.trim() || lookingUp}>{lookingUp ? 'Opening…' : 'Open'}</button>
    </form>
    {message && <p role="alert">{message}</p>}
  </section>;
}

export function PlaylistSharing({ book, safety, playlistId, openSettings }: { book: AccountSongbook; safety: PublicProfileSafetyView; playlistId: string; openSettings: () => void }) {
  const [message, setMessage] = useState('');
  const selected = book.data.visibility.playlists.includes(playlistId);
  const confirmed = book.receipt?.publicPlaylists.find(item => item.playlistId === playlistId);
  const publicSlug = book.receipt?.publicSlug;
  return <section className="singer-community-panel" aria-label="Share playlist">
    {book.data.visibility.publicProfile ? <>
      <label className="singer-community-checkbox"><input type="checkbox" checked={selected} disabled={!book.ready} onChange={event => {
        setMessage(''); void book.apply({ type: 'share-playlist', playlistId, selected: event.target.checked }).catch(error => setMessage(error.message));
      }} /> Show this playlist on my public profile</label>
      {selected && confirmed && publicSlug && safety.status?.publication === 'published' && !book.pending ? <ShareLink url={shareProfileUrl(publicSlug, confirmed.publicId)} label="Share Playlist Link" /> : selected && <p role="status">The playlist link will be available after synchronization and review.</p>}
      {!selected && confirmed && <p role="status">The playlist stays visible until sync completes.</p>}
    </> : <><p className="mobile-quiet">Enable your public profile to share specific playlists. Other playlists stay private unless you select them.</p>
      <button type="button" className="singer-secondary-action" onClick={openSettings}>Public Profile Settings</button></>}
    {message && <p role="alert">{message}</p>}
  </section>;
}

const hiddenProfileKey = 'tpv-mobile-hidden-public-profiles';
function hiddenProfiles(): string[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(hiddenProfileKey) || '[]');
    return Array.isArray(value) ? value.filter(isSongbookPublicId).slice(-200) : [];
  } catch { return []; }
}
function setProfileHidden(slug: string, hidden: boolean): boolean {
  try {
    const others = hiddenProfiles().filter(value => value !== slug);
    localStorage.setItem(hiddenProfileKey, JSON.stringify((hidden ? [...others, slug] : others).slice(-200)));
    return true;
  } catch { return false; }
}
const reportLabels: Record<PublicProfileReason, string> = { harassment: 'Harassment or bullying', threats: 'Threats or hate',
  inappropriate: 'Inappropriate content', spam: 'Spam', other: 'Other' };

export function PublicSingerPage({ link, onOpenSong, token, onSignIn, onSafetyChanged }: { link: PublicProfileLink; onOpenSong: OpenSingerSong;
  token?: string; onSignIn?: () => void; onSafetyChanged: () => void }) {
  const [profile, setProfile] = useState<PublicSingerProfile>();
  const [contentHash, setContentHash] = useState<string>();
  const [ownProfile, setOwnProfile] = useState(false);
  const [status, setStatus] = useState('Loading public profile…');
  const [retry, setRetry] = useState(0);
  const [expanded, setExpanded] = useState<string | undefined>(link.playlist);
  const [hidden, setHidden] = useState(() => !token && hiddenProfiles().includes(link.slug));
  const [hidePersisted, setHidePersisted] = useState(true);
  const [blocked, setBlocked] = useState(false);
  const [mode, setMode] = useState<'report' | 'block' | null>(null);
  const [reason, setReason] = useState<PublicProfileReason | ''>('');
  const [details, setDetails] = useState('');
  const [requestId, setRequestId] = useState<string>();
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [reportSent, setReportSent] = useState(false);
  const [profileChanged, setProfileChanged] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    setProfile(undefined); setContentHash(undefined); setOwnProfile(false); setProfileChanged(false); setStatus('Loading public profile…'); setExpanded(link.playlist);
    setHidden(!token && hiddenProfiles().includes(link.slug)); setBlocked(false); setMode(null); setMessage(''); setReportSent(false);
    if (!token && hiddenProfiles().includes(link.slug)) return () => controller.abort();
    void mobileJson('/v1/mobile/account/public/' + link.slug, undefined, { signal: controller.signal, token }).then(result => {
      if (controller.signal.aborted) return;
      const found = parsePublicSingerProfile((result as { profile?: unknown } | null)?.profile);
      const digest = (result as { contentHash?: unknown } | null)?.contentHash;
      if (!found || found.slug !== link.slug || !isPublicProfileContentHash(digest)) throw new Error('The public profile could not be verified.');
      setOwnProfile((result as { ownProfile?: unknown }).ownProfile === true);
      const username = (result as { username?: unknown }).username;
      setContentHash(digest); setProfile({ ...found,
        ...(typeof username === 'string' && canonicalAccountUsername(username) === username && { username }) }); setStatus('');
    }).catch(() => { if (!controller.signal.aborted) setStatus('This profile is private, unavailable or no longer shared.'); });
    return () => controller.abort();
  }, [link.slug, link.playlist, token, retry]);
  async function submitReport() {
    if (!token || !reason || !contentHash || busy || profileChanged) return;
    const id = requestId ?? crypto.randomUUID(); setRequestId(id); setBusy(true); setMessage('');
    try {
      const result = await mobileJson(PUBLIC_SAFETY_PATH, { action: 'report', slug: link.slug, contentHash, requestId: id, reason,
        details: details.trim().replace(/\s+/g, ' ') }, { token }) as { ok?: unknown; receipt?: unknown };
      if (result?.ok !== true || !isSongbookPublicId(result.receipt)) throw new Error('Report not confirmed.');
      setReportSent(true); setMode(null); setReason(''); setDetails(''); setRequestId(undefined);
    } catch (error) {
      if (error instanceof MobileHttpError && (error.status === 409 && error.code === 'PROFILE_CHANGED' || error.status === 404)) {
        setProfileChanged(true); setMessage('This profile changed or was withdrawn. Reload it before reporting current content.');
      } else setMessage('Your report could not be confirmed. Try again to submit the same report.');
    }
    finally { setBusy(false); }
  }
  async function blockProfile() {
    if (!token || busy) return;
    setBusy(true); setMessage('');
    try {
      const result = await mobileJson(PUBLIC_SAFETY_PATH, { action: 'block', slug: link.slug }, { token }) as { ok?: unknown };
      if (result?.ok !== true) throw new Error('Block not confirmed.');
      setBlocked(true); setProfile(undefined); setMode(null); onSafetyChanged();
    } catch { onSafetyChanged(); setMessage('Could not confirm the block. Check Blocked Profiles in Account or try again.'); }
    finally { setBusy(false); }
  }
  function trackRow(track: { title: string; artist: string }, index: number) {
    return <li key={index} className="singer-result-row"><button type="button" className="singer-song-link" onClick={event => onOpenSong(track, event.currentTarget)}>
      <SongArtwork /><span className="singer-copy"><strong>{track.title}</strong><small>{track.artist || 'Unknown artist'}</small></span>
      <IonIcon icon={chevronForwardOutline} aria-hidden="true" /></button></li>;
  }
  return <section className="singer-community-public" aria-label="Shared singer profile">
    {hidden ? <><p role="status">{hidePersisted ? 'This profile link is hidden on this device.' : 'This profile link is hidden for this visit. Device storage is unavailable.'}</p>
      <button type="button" className="singer-secondary-action" onClick={() => {
        if (hidePersisted && !setProfileHidden(link.slug, false)) { setMessage('Could not remove the saved hide. Try again.'); return; }
        setHidden(false); setRetry(value => value + 1);
      }}>Show This Profile</button>{message && <p role="alert">{message}</p>}</>
      : blocked ? <p role="status">Profile blocked. Manage public-profile blocks in Account.</p>
      : !profile ? <><p role="status">{status}</p>{status !== 'Loading public profile…' && <button type="button" className="singer-secondary-action" onClick={() => setRetry(value => value + 1)}>Try Again</button>}</> : <>
      <div className="singer-community-public-identity">
        <span className="singer-profile-portrait">{profile.avatar ? <img src={profile.avatar} alt="" /> : <span aria-hidden="true">{profile.name.trim().split(/\s+/).slice(0, 2).map(value => Array.from(value)[0]).join('').toUpperCase()}</span>}</span>
        <div><h2>{profile.name}</h2>{profile.username && <p>@{profile.username}</p>}{profile.bio && <p>{profile.bio}</p>}</div>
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
      {!ownProfile && <section className="singer-community-panel" aria-label="Public profile safety">
        <h3>Profile Safety</h3>
        {token ? <><button className="singer-secondary-action" type="button" disabled={busy || reportSent} aria-expanded={mode === 'report'}
          onClick={() => { setMode(mode === 'report' ? null : 'report'); setMessage(''); }}>Report Profile</button>
          {reportSent && <p role="status">Report received by The Proper Volume for review.</p>}
          {mode === 'report' && <form className="singer-community-panel" onSubmit={event => { event.preventDefault(); void submitReport(); }}>
            <label>Reason<select aria-label="Report reason" value={reason} disabled={busy} onChange={event => {
              setReason(event.target.value as PublicProfileReason | ''); setRequestId(undefined);
            }}><option value="">Choose a reason</option>{PUBLIC_PROFILE_REASONS.map(value => <option key={value} value={value}>{reportLabels[value]}</option>)}</select></label>
            <label>Details (optional)<textarea aria-label="Report details" value={details} maxLength={1000} disabled={busy}
              onChange={event => { setDetails(event.target.value); setRequestId(undefined); }} /></label>
            <p className="mobile-quiet">Your report is sent privately to The Proper Volume.</p>
            <button className="singer-secondary-action" type="submit" disabled={!reason || busy || profileChanged}>Send Report</button>
            {profileChanged && <button className="singer-secondary-action" type="button" onClick={() => {
              setRequestId(undefined); setRetry(value => value + 1);
            }}>Reload Profile</button>}
            <button className="singer-secondary-action" type="button" disabled={busy} onClick={() => setMode(null)}>Cancel</button>
          </form>}
          <button className="singer-secondary-action" type="button" disabled={busy} aria-expanded={mode === 'block'}
            onClick={() => { setMode(mode === 'block' ? null : 'block'); setMessage(''); }}>Block Profile</button>
          {mode === 'block' && <div className="singer-community-panel">
            <p>Block {profile.name}? You won't see each other's public profile while signed in. Public links may still be accessible when signed out.</p>
            <button className="singer-secondary-action" type="button" disabled={busy} onClick={() => void blockProfile()}>Confirm Block</button>
            <button className="singer-secondary-action" type="button" disabled={busy} onClick={() => setMode(null)}>Cancel</button>
          </div>}</> : <>
          <p className="mobile-quiet">Sign in to report or block a profile across your devices.</p>
          {onSignIn && <button className="singer-secondary-action" type="button" onClick={onSignIn}>Sign In to Report or Block</button>}
          <button className="singer-secondary-action" type="button" onClick={() => { setHidePersisted(setProfileHidden(link.slug, true)); setHidden(true); setProfile(undefined); }}>Hide This Profile on This Device</button>
        </>}
        {message && <p role="alert">{message}</p>}
      </section>}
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
