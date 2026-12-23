import { SingerProfileName, type OpenSingerProfile } from './SingerProfileName';
import React, { useId, useRef, useState } from 'react';
import { SONG_OFFER_BONUS, type SongInvitationMode } from '../domain/song-offers';
import type { GuestView, SingerClient, Song } from './client';
import type { SingerOfferReport } from './SingerRoomModeration';
import type { OpenSingerSong, SingerSongReference } from '../mobile/SingerRoomActions';
import './singer-song-offers.css';

type Props = { client: SingerClient; view: GuestView; listen: (view: GuestView) => void };
const statusLabels = { offered: 'Waiting for a reply', open: 'Open to other singers',
  claimed: 'Accepted', fulfilled: 'Completed', closed: 'Closed' };
const locked = (view: GuestView) => view.busy || view.uncertain || view.connection !== 'live';

export function SingerSongOfferComposer({ client, view, listen, song, requestLast = false, onOpenProfile }: Props & { song: Song; requestLast?: boolean; onOpenProfile?: OpenSingerProfile }) {
  const board = view.songOffers;
  type OfferKind = 'request' | SongInvitationMode;
  const [mode, setMode] = useState<OfferKind | null>(null);
  const [targetId, setTargetId] = useState('');
  const [sent, setSent] = useState<{ mode: OfferKind; name: string }>();
  const [error, setError] = useState('');
  const composerId = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  if (!board) return null;
  const invitationsEnabled = view.snapshot?.songInvitationsEnabled === true;
  const open = mode === 'request' || invitationsEnabled ? mode : null;
  const eligibleSingers = open === 'request' ? board.singers : board.singers.filter(singer => singer.invitationEligible);
  const target = eligibleSingers.find(singer => singer.id === targetId);
  const sender = view.snapshot?.singerName?.trim();
  if (sent) return <p className="song-offers-note" role="status">
    {sent.mode === 'request' ? 'Offer' : sent.mode === 'duet' ? 'Duet invitation' : 'Song challenge'} sent to {sent.name}.
  </p>;
  const closeComposer = () => {
    setMode(null);
    setTargetId('');
    setError('');
    trigger.current?.focus();
  };
  const openComposer = (kind: OfferKind, event: React.MouseEvent<HTMLButtonElement>) => {
    if (open === kind) { closeComposer(); return; }
    setMode(kind);
    setTargetId('');
    setError('');
    trigger.current = event.currentTarget;
  };
  const action = (kind: OfferKind, label: string) => <button key={kind} type="button" className="song-offers-button" data-offer-kind={kind}
    disabled={open === kind ? view.busy : locked(view)} aria-expanded={open === kind}
    aria-controls={open === kind ? composerId : undefined} onClick={event => openComposer(kind, event)}>{label}</button>;
  return <div className="song-offer-request">
    {!requestLast && action('request', 'Request for a singer')}
    {invitationsEnabled && <>
      {action('duet', 'Invite to duet')}
      {action('challenge', 'Challenge a singer')}
    </>}
    {requestLast && action('request', 'Request for a singer')}
    {open && <form id={composerId} className="song-offers-composer" onSubmit={async event => {
      event.preventDefault();
      if (locked(view) || !sender || !target) return;
      setError('');
      if (await client.offerSong(song.id, target.id, listen, open === 'request' ? undefined : open)) setSent({ mode: open, name: target.name });
      else setError(client.state().message || 'This request could not be sent.');
    }}>
      {sender ? <p className="song-offers-note">Requesting as <SingerProfileName name={sender} profileSlug={view.snapshot?.singerProfileSlug} onOpen={onOpenProfile} /></p> : <p className="song-offers-note">Join with a display name to send a request.</p>}
      {eligibleSingers.length ? <>
        <label>Choose a singer<select value={target?.id ?? ''} disabled={locked(view)} onChange={event => setTargetId(event.target.value)}>
          <option value="">Select a singer</option>
          {eligibleSingers.map(singer => <option key={singer.id} value={singer.id}>{singer.name}</option>)}
        </select></label>
        {target?.profileSlug && <p><SingerProfileName name={target.name} profileSlug={target.profileSlug} onOpen={onOpenProfile} /></p>}
        {open !== 'request' && board.singers.length !== eligibleSingers.length &&
          <p className="song-offers-note">Only singers using an available, compatible KaraBooth app are listed.</p>}
        <p className="song-offers-note">{open === 'request' ? 'They get the first chance to sing it. If they decline, other singers can claim it.'
          : open === 'duet' ? 'If they accept, you will both be included in one queue request. They can decline privately.'
            : 'They can accept the challenge and queue a solo request, or decline privately.'}</p>
        <button type="submit" className="song-offers-button song-offers-primary"
          disabled={locked(view) || !sender || !target}>{open === 'request' ? 'Send offer' : open === 'duet' ? 'Send invitation' : 'Send challenge'}</button>
        {error && <p role="alert">{error}</p>}
      </> : <p className="song-offers-note">{open === 'request' ? 'Other singers can be selected after they join the room.'
        : 'Wait for another singer to open an invitation-compatible KaraBooth app in this room.'}</p>}
      <button type="button" className="song-offers-button song-offers-cancel" disabled={view.busy} onClick={closeComposer}>Cancel</button>
    </form>}
  </div>;
}

export function SingerSongOffers({ client, view, listen, onReport, onOpenSong, onOpenProfile }: Props & {
  onReport?: (offer: SingerOfferReport) => void;
  onOpenSong?: OpenSingerSong;
  onOpenProfile?: OpenSingerProfile;
}) {
  const board = view.songOffers;
  if (!board) return null;
  const incoming = board.offers.filter(row => row.direction === 'incoming');
  const available = board.offers.filter(row => row.direction === 'open');
  const sent = board.offers.filter(row => row.direction === 'sent');
  if (!incoming.length && !available.length && !sent.length) return null;
  const songTitle = (song: SingerSongReference) => onOpenSong
    ? <button type="button" className="song-offers-song-link"
      aria-label={'Song details for ' + song.title + (song.artist ? ' by ' + song.artist : '')}
      onClick={event => onOpenSong(song, event.currentTarget)}>
      <span><strong>{song.title}</strong>{song.artist && <small>{song.artist}</small>}</span>
    </button>
    : <><strong>{song.title}</strong>{song.artist && <span>{song.artist}</span>}</>;
  const reportButton = (offer: SingerOfferReport) => onReport && <button type="button"
    className="song-offers-button song-offers-cancel" aria-label={'Report request for ' + offer.title} disabled={locked(view)}
    onClick={() => onReport(offer)}>Report Request</button>;
  return <section className="song-offers" aria-label="Audience song requests">
    {incoming.length > 0 && <>
      <h2>Requests for you</h2>
      <ul>{incoming.map(offer => <li key={offer.id}>
        {songTitle({ title: offer.title, artist: offer.artist })}
        <p className="song-offers-note"><SingerProfileName name={offer.requester} profileSlug={offer.requesterProfileSlug} onOpen={onOpenProfile} />{offer.mode === 'duet' ? ' invited you to sing this together. Accept to request it as a duet.'
          : offer.mode === 'challenge' ? ' challenged you to perform this song. Accept to request it for yourself.'
            : ' requested this song for you. Declining opens it to other singers.'}</p>
        <div className="song-offers-actions">
          <button type="button" className="song-offers-button song-offers-primary" disabled={locked(view)}
            onClick={() => void client.respondToSongOffer(offer.id, 'accept', listen)}>
            {offer.mode === 'duet' ? 'Accept duet' : offer.mode === 'challenge' ? 'Accept challenge' : 'Accept request'}
          </button>
          <button type="button" className="song-offers-button" disabled={locked(view)}
            onClick={() => void client.respondToSongOffer(offer.id, 'decline', listen)}>Decline</button>
          {reportButton({ id: offer.id, title: offer.title })}
        </div>
      </li>)}</ul>
    </>}
    {available.length > 0 && <>
      <h2>Open Requests</h2>
      <ul>{available.map(offer => <li key={offer.id}>
        {songTitle({ title: offer.title, artist: offer.artist })}
        <p className="song-offers-note">Requested by <SingerProfileName name={offer.requester} profileSlug={offer.requesterProfileSlug} onOpen={onOpenProfile} /></p>
        <button type="button" className="song-offers-button" disabled={locked(view)}
          onClick={() => void client.respondToSongOffer(offer.id, 'claim', listen)}>Claim request</button>
        {reportButton({ id: offer.id, title: offer.title })}
      </li>)}</ul>
    </>}
    {sent.length > 0 && <details>
      <summary>Offers you sent ({sent.length})</summary>
      <ul>{sent.map(offer => <li key={offer.id}>
        {onOpenSong ? songTitle({ title: offer.title, artist: offer.artist }) : <strong>{offer.title}</strong>}
        <span>{offer.mode === 'duet' ? 'Duet · ' : offer.mode === 'challenge' ? 'Challenge · ' : ''}
          {offer.target && <><SingerProfileName name={offer.target} profileSlug={offer.targetProfileSlug} onOpen={onOpenProfile} /> · </>}{statusLabels[offer.status]}</span>
      </li>)}</ul>
    </details>}
    {board.pointsEnabled && <p className="song-offers-note">For ordinary song requests, the requester and singer each earn {SONG_OFFER_BONUS} bonus points when the song is completed.</p>}
  </section>;
}
