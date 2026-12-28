import React, { useCallback, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { canSubmitGuestPhoto, SingerClient, takeInvitation, type GuestView } from './client';
import { ROOM_RULES_VERSION } from '../domain/room-rules';
import { SingerProfileName, SingerProfileNames } from './SingerProfileName';
import { SingerSongOfferComposer, SingerSongOffers } from './SingerSongOffers';
import { SingerRoomModeration, type SingerOfferReport } from './SingerRoomModeration';
import { SingerRoomRulesAgreement } from './SingerRoomRules';
import { httpsGuestTransport } from './transport';
import './singer-page.css';
import { guestPhotoInstruction, prepareGuestPhoto } from './photo';
import { SINGER_ON_HOLD } from '../domain/singer-availability';
import { SingerStarButton, useSingerProfile } from '../mobile/SingerProfilePanel';
import { singerRecordingIdentity, starredPlaylist } from '../mobile/singer-profile';
import { prepareGuestCatalogQuery } from '../domain/guest-catalog-search';
import { playbackDeferralMessage } from './playback-deferral';
import { RoomAppBanner } from './RoomAppBanner';
import { GuestQueueManagement } from './GuestQueueManagement';
import { cohostUnavailable } from '../mobile/cohost-connection';
import { createRoomCohostConnection } from '../mobile/room-cohost-connection';

/** Embeddable page; a secure server and asset bundle are still required to use it. */
export function SingerPage({ client, publicSlug }: { client: SingerClient; publicSlug?: string }) {
  const [view, setView] = useState<GuestView>(() => client.state());
  const queueAccess = useMemo(() => createRoomCohostConnection(client), [client]);
  const subscribeQueue = useCallback((listen: () => void) =>
    view.joined ? queueAccess.subscribe(listen) : () => {}, [view.joined, queueAccess]);
  const queueState = useSyncExternalStore(subscribeQueue, queueAccess.getState);
  const [name, setName] = useState('');
  const [rulesAgreed, setRulesAgreed] = useState(false);
  const [query, setQuery] = useState('');
  const [browsing, setBrowsing] = useState(false);
  const [awayMinutes, setAwayMinutes] = useState(5);
  const [missingTitle, setMissingTitle] = useState('');
  const [missingArtist, setMissingArtist] = useState('');
  const [photo, setPhoto] = useState<File | null>(null);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [photoError, setPhotoError] = useState('');
  const [safety, setSafety] = useState<true | SingerOfferReport | null>(null);
  const safetyRegion = useId();
  const safetyTitle = useId();
  const safetyHeading = useRef<HTMLHeadingElement>(null);
  const singerProfile = useSingerProfile(view.snapshot?.singerName);
  useEffect(() => {
    if (safety) safetyHeading.current?.focus();
  }, [safety]);
  useEffect(() => {
    if (!view.joined) return;
    const refresh = () => { if (!document.hidden) void client.refresh(setView); };
    const timer = window.setInterval(refresh, 15000);
    document.addEventListener('visibilitychange', refresh);
    return () => { window.clearInterval(timer); document.removeEventListener('visibilitychange', refresh); };
  }, [client, view.joined]);
  const songs = view.songs;
  const searchQuery = prepareGuestCatalogQuery(query);
  const catalogActive = browsing || searchQuery.length >= 2;
  const catalogPending = view.searching || (view.catalogQuery ?? '') !== (browsing ? '' : searchQuery);
  const locked = view.busy || view.uncertain || view.connection !== 'live';
  const roomRules = view.snapshot?.roomRules;
  const photoLive = view.snapshot?.photoLive === true;
  const photoLocked = locked || photoBusy || roomRules?.acceptedAt === null;
  const sendPhoto = (live: boolean) => {
    if (!photo || photoLocked) return;
    setPhotoError('');
    setPhotoBusy(true);
    void prepareGuestPhoto(photo).then(dataUrl => client.sendPhoto(dataUrl, setView, live))
      .catch(error => setPhotoError(error instanceof Error ? error.message : 'Could not prepare the photo.'))
      .finally(() => setPhotoBusy(false));
  };
  const starred = singerProfile.ready ? starredPlaylist(singerProfile.profile) : undefined;
  const held = view.snapshot?.unavailableUntilMs === SINGER_ON_HOLD;
  const availableIn = Math.ceil(((view.snapshot?.unavailableUntilMs ?? 0) - (view.snapshot?.serverNowMs ?? Date.now())) / 60000);
  const playbackDeferrals = view.joined && view.connection === 'live' ? view.snapshot?.stage?.playbackDeferrals?.length ?? 0 : 0;
  return <main className="singer-page">
    {publicSlug && <RoomAppBanner slug={publicSlug} />}
    <header><h1>The Proper Volume Karaoke</h1><p>Find a song and join the rotation.</p></header>
    {view.message && <p role="status" className="singer-message">{view.message}</p>}
    {playbackDeferrals > 0 && <p role="status" className="singer-message">{playbackDeferralMessage(playbackDeferrals)}</p>}
    {!view.joined ? <form onSubmit={event => {
      event.preventDefault();
      if (rulesAgreed) void client.join(name, setView, { roomRulesVersion: ROOM_RULES_VERSION }).then(() => {
        if (client.state().joined) setRulesAgreed(false);
      });
    }}>
      <label>Your name<input autoComplete="nickname" maxLength={100} value={name} onChange={event => setName(event.target.value)} required /></label>
      <SingerRoomRulesAgreement checked={rulesAgreed} disabled={view.busy} onChange={setRulesAgreed} />
      <button disabled={view.busy || !rulesAgreed}>{view.joinUncertain ? 'Retry joining' : 'Join the show'}</button>
      <p>Your access lasts only for this open page. Ask the host for a new link if you close it.</p>
    </form> : <>
      <div className="singer-toolbar"><strong>{view.snapshot ? <>Hello, <SingerProfileName name={view.snapshot.singerName} profileSlug={view.snapshot.singerProfileSlug} />!</> : 'Connecting to the show…'}</strong>
        <button disabled={view.busy} onClick={() => void client.refresh(setView)}>Refresh</button>
        <button disabled={view.busy} onClick={() => void client.reconnect(setView)}>Reconnect</button>
        {view.snapshot && <button type="button" aria-expanded={!!safety} aria-controls={safety ? safetyRegion : undefined}
          onClick={() => setSafety(safety ? null : true)}>Room Safety</button>}
      </div>
      {queueState.kind !== 'unavailable' && queueState.snapshot.queueOnly &&
        <GuestQueueManagement connection={queueAccess} state={queueState} live={!locked} />}
      {roomRules?.acceptedAt === null && <section>
        <h2>Room Rules</h2>
        {roomRules.version === ROOM_RULES_VERSION ? <form onSubmit={event => {
          event.preventDefault();
          if (rulesAgreed) void client.acceptRoomRules(setView);
        }}>
          <SingerRoomRulesAgreement checked={rulesAgreed} disabled={view.busy} onChange={setRulesAgreed} />
          <button disabled={locked || !rulesAgreed}>Agree to Room Rules</button>
        </form> : <p>Update KaraBooth to accept the current Room Rules.</p>}
      </section>}
      {safety && view.snapshot && <section id={safetyRegion} aria-labelledby={safetyTitle}>
        <h2 id={safetyTitle} ref={safetyHeading} tabIndex={-1}>Room Safety</h2>
        <SingerRoomModeration key={`${view.snapshot.showId}:${view.snapshot.hostEpoch}:${safety === true ? '' : safety.id}`}
          client={client} view={view} offer={safety === true ? undefined : safety} listen={setView} />
      </section>}
      {view.connection === 'stale' && <p>Room status is out of date. {view.lastUpdatedAt !== null &&
        <>Last updated <time dateTime={new Date(view.lastUpdatedAt).toISOString()}>{new Date(view.lastUpdatedAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</time>.</>}</p>}
      {view.uncertain && <section className="singer-warning"><p>A previous request may have been received. Check its outcome before making another request.</p>
        <button disabled={view.busy} onClick={() => void client.checkOutcome(setView)}>Check request outcome</button>
        {view.retryAvailable && <><p>No outcome was found. You can retry the original action with its existing request ID.</p>
          <button disabled={view.busy} onClick={() => void client.retryPending(setView)}>Retry original action</button></>}</section>}
      {view.snapshot && <>
        {canSubmitGuestPhoto(view.snapshot) && <section>
          <h2>Share a photo</h2>
          <form onSubmit={event => {
            event.preventDefault();
            sendPhoto(false);
          }}>
            <p>{guestPhotoInstruction(photoLive)}</p>
            <label>JPEG or PNG<input type="file" accept="image/jpeg,image/png" disabled={photoLocked}
              onChange={event => setPhoto(event.target.files?.[0] ?? null)} /></label>
            {photoLive && <button type="button" className="singer-photo-primary" disabled={!photo || photoLocked}
              onClick={() => sendPhoto(true)}>Show on Screen</button>}
            <button type="submit" className={photoLive ? 'singer-photo-secondary' : 'singer-photo-primary'}
              disabled={!photo || photoLocked}>Send for Review</button>
            {photoBusy && <p role="status">Preparing and sending photo…</p>}
            {photoError && <p role="alert">{photoError}</p>}
          </form>
        </section>}
        {view.snapshot.applauseEnabled && <section>
          <h2>Applause</h2>
          <p>{view.snapshot.applauseCredits ?? 3} applause credits{view.snapshot.points !== undefined ? ` · ${view.snapshot.points} points` : ''}</p>
          <button disabled={locked || (view.snapshot.applauseCredits ?? 3) === 0}
            onClick={() => void client.applaud(setView)}>👏 Applaud</button>
        </section>}
        <section><h2>Your availability</h2>
          {held ? <p>On hold. Ask the host to return you to the rotation. Your existing requests stay saved.</p> : <>
            <p>{availableIn > 0 ? `Unavailable · return in about ${availableIn} min at last refresh.` : 'Available for your turn.'} You can keep one upcoming request while unavailable. A timed absence ends automatically.</p>
            <label>Minutes away<input type="number" min="1" max="60" step="1" value={awayMinutes} onChange={event => setAwayMinutes(Number(event.target.value))} /></label>
            <button disabled={locked || !Number.isInteger(awayMinutes) || awayMinutes < 1 || awayMinutes > 60} onClick={() => void client.setAvailability(awayMinutes, setView)}>Mark me unavailable</button>{' '}
            <button disabled={locked} onClick={() => void client.setAvailability(0, setView)}>I'm back</button>
          </>}
        </section>
        <SingerSongOffers client={client} view={view} listen={setView} onReport={setSafety} />
        <section><h2>Your requests</h2>{view.snapshot.requests.length ? <ul>{view.snapshot.requests.map(request => {
          const song = view.songs.find(item => item.id === request.versionId);
          const title = request.title ?? song?.title ?? 'Song';
          const artist = request.artist ?? song?.artist;
          return <li key={request.id}>{artist ? `${artist} — ${title}` : title} <strong>{request.status === 'staged' || request.status === 'accepted' ? 'Queued' : request.status}</strong>{['pending', 'accepted', 'staged'].includes(request.status) && <button disabled={locked} onClick={() => void client.withdraw(request.id, setView)}>Withdraw</button>}</li>;
        })}</ul> : <p>You have no current requests.</p>}{view.snapshot.requestsTruncated && <p>Showing up to 50 requests, prioritizing active requests.</p>}</section>
        {!!view.snapshot.stage?.queue.some(turn => turn.participating) && <section>
          <h2>Your group turns</h2>
          <ul>{view.snapshot.stage.queue.filter(turn => turn.participating).map(turn =>
            <li key={turn.position}><strong>{turn.title}</strong> · <SingerProfileNames label={turn.singer} performers={turn.performers} /> · Queue position {turn.position}</li>)}</ul>
        </section>}
        <section><h2>Song library</h2><label>Search host library<input type="search" disabled={!view.snapshot} maxLength={200} value={query} onChange={event => {
          const value = event.target.value;
          const text = prepareGuestCatalogQuery(value);
          setQuery(value);
          setBrowsing(false);
          void client.search(text.length >= 2 ? text : '', setView);
        }} /></label>
          {searchQuery.length < 2 && <button type="button" onClick={() => {
            setQuery('');
            setBrowsing(!browsing);
            if (!browsing) void client.search('', setView);
          }}>{browsing ? 'Stop Browsing' : 'Browse Host Library'}</button>}
          {singerProfile.storageError && <p role="status">Starred songs are unavailable in this browser.</p>}
          {catalogActive && <>{catalogPending ? <p role="status">{browsing ? 'Loading the host library…' : 'Searching…'}</p> : <>
          {browsing && songs.length > 0 && view.snapshot.catalogOrder && <p>{view.snapshot.catalogOrder === 'recent' ? 'Recently added' : 'A–Z by title'}</p>}
          {!songs.length && <p>{browsing ? 'The host has no saved songs to browse.' : 'No songs match your search.'}</p>}
          {songs.length > 0 && <ul className="singer-songs">{songs.map(song => <li key={song.id}><span><strong>{song.title}</strong><br />{song.artist}</span>
            <SingerStarButton store={singerProfile} recording={{ title: song.title, artist: song.artist, source: song.source,
              recordingKey: song.recordingId, roomId: view.snapshot?.showId, id: song.id }} />
            <button disabled={locked} onClick={() => void client.request(song.id, setView)}>Request</button>
            <SingerSongOfferComposer song={song} client={client} view={view} listen={setView} /></li>)}</ul>}
          {view.nextOffset !== null && <button disabled={view.busy || view.connection !== 'live'} onClick={() => void client.more(setView)}>Load more songs</button>}
          </>}</>}
        </section>
        {starred && <details>
          <summary>{starred.name} ({starred.recordings.length})</summary>
          <ul className="singer-songs">{starred.recordings.map(recording => <li key={singerRecordingIdentity(recording)}>
            <span><strong>{recording.title}</strong><br />{recording.artist}</span>
            <SingerStarButton store={singerProfile} recording={recording} />
          </li>)}</ul>
        </details>}
        <section><h2>Can't find your song?</h2><p>Send a request to the host. It will not be added to the singer rotation automatically.</p>
          <form onSubmit={event => { event.preventDefault(); void client.requestMissing(missingTitle, missingArtist, setView); }}>
            <label>Song title<input value={missingTitle} onChange={event => setMissingTitle(event.target.value)} maxLength={200} required /></label>
            <label>Artist (optional)<input value={missingArtist} onChange={event => setMissingArtist(event.target.value)} maxLength={200} /></label>
            <button disabled={locked}>Send to host</button>
          </form>
        </section>
      </>}
    </>}
  </main>;
}

/** Entry helper for a future trusted HTTPS page. The transport does not start a server. */
export function createSingerClient(location: Location, history: History): SingerClient {
  const invitation = takeInvitation(location, history);
  return new SingerClient(httpsGuestTransport(location.origin), invitation);
}
