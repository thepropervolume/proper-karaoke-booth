import React, { useId, useRef, useState } from 'react';
import { SONG_OFFER_BONUS } from '../domain/song-offers';
import type { GuestView, SingerClient, Song } from './client';
import type { SingerOfferReport } from './SingerRoomModeration';
import type { OpenSingerSong, SingerSongReference } from '../mobile/SingerRoomActions';
import './singer-song-offers.css';

type Props = { client: SingerClient; view: GuestView; listen: (view: GuestView) => void };
const statusLabels = { offered: 'Waiting for a reply', open: 'Open to other singers',
  claimed: 'Accepted', fulfilled: 'Completed', closed: 'Closed' };
const locked = (view: GuestView) => view.busy || view.uncertain || view.connection !== 'live';

export function SingerSongOfferComposer({ client, view, listen, song }: Props & { song: Song }) {
  const board = view.songOffers;
  const [open, setOpen] = useState(false);
  const [targetId, setTargetId] = useState('');
  const [sent, setSent] = useState('');
  const [error, setError] = useState('');
  const composerId = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  if (!board) return null;
  const target = board.singers.find(singer => singer.id === targetId);
  const sender = view.snapshot?.singerName?.trim();
  if (sent) return <p className="song-offers-note" role="status">Offer sent to {sent}.</p>;
  const closeComposer = () => {
    setOpen(false);
    setTargetId('');
    setError('');
    trigger.current?.focus();
  };
  return <div className="song-offer-request">
    <button type="button" className="song-offers-button" ref={trigger} disabled={open ? view.busy : locked(view)}
      aria-expanded={open} aria-controls={open ? composerId : undefined}
      onClick={open ? closeComposer : () => setOpen(true)}>Request for a singer</button>
    {open && <form id={composerId} className="song-offers-composer" onSubmit={async event => {
      event.preventDefault();
      if (locked(view) || !sender || !target) return;
      setError('');
      if (await client.offerSong(song.id, target.id, listen)) setSent(target.name);
      else setError(client.state().message || 'This request could not be sent.');
    }}>
      {sender ? <p className="song-offers-note">Requesting as {sender}</p> : <p className="song-offers-note">Join with a display name to send a request.</p>}
      {board.singers.length ? <>
        <label>Choose a singer<select value={target?.id ?? ''} disabled={locked(view)} onChange={event => setTargetId(event.target.value)}>
          <option value="">Select a singer</option>
          {board.singers.map(singer => <option key={singer.id} value={singer.id}>{singer.name}</option>)}
        </select></label>
        <p className="song-offers-note">They get the first chance to sing it. If they decline, other singers can claim it.</p>
        <button type="submit" className="song-offers-button song-offers-primary"
          disabled={locked(view) || !sender || !target}>Send offer</button>
        {error && <p role="alert">{error}</p>}
      </> : <p className="song-offers-note">Other singers can be selected after they join the room.</p>}
      <button type="button" className="song-offers-button song-offers-cancel" disabled={view.busy} onClick={closeComposer}>Cancel</button>
    </form>}
  </div>;
}

export function SingerSongOffers({ client, view, listen, onReport, onOpenSong }: Props & {
  onReport?: (offer: SingerOfferReport) => void;
  onOpenSong?: OpenSingerSong;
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
        <p className="song-offers-note">{offer.requester} requested this song for you. Declining opens it to other singers.</p>
        <div className="song-offers-actions">
          <button type="button" className="song-offers-button song-offers-primary" disabled={locked(view)}
            onClick={() => void client.respondToSongOffer(offer.id, 'accept', listen)}>Accept request</button>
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
        <p className="song-offers-note">Requested by {offer.requester}</p>
        <button type="button" className="song-offers-button" disabled={locked(view)}
          onClick={() => void client.respondToSongOffer(offer.id, 'claim', listen)}>Claim request</button>
        {reportButton({ id: offer.id, title: offer.title })}
      </li>)}</ul>
    </>}
    {sent.length > 0 && <details>
      <summary>Offers you sent ({sent.length})</summary>
      <ul>{sent.map(offer => <li key={offer.id}>
        {onOpenSong ? songTitle({ title: offer.title, artist: offer.artist }) : <strong>{offer.title}</strong>}
        <span>{offer.target ? offer.target + ' · ' : ''}{statusLabels[offer.status]}</span>
      </li>)}</ul>
    </details>}
    {board.pointsEnabled && <p className="song-offers-note">The requester and singer each earn {SONG_OFFER_BONUS} bonus points when the song is completed.</p>}
  </section>;
}
