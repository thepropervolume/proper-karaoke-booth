import React, { useState } from 'react';
import { IonButton, IonIcon, IonItem, IonLabel, IonList, IonNote } from '@ionic/react';
import { chevronForwardOutline, imagesOutline, musicalNotesOutline, pulseOutline, starOutline, timeOutline } from 'ionicons/icons';
import { SINGER_ON_HOLD } from '../domain/singer-availability';
import { canSubmitGuestPhoto, type GuestView, type SingerClient, type Song } from '../remote/client';
import { guestPhotoInstruction, prepareGuestPhoto } from '../remote/photo';
import { SingerSettingsDisclosure } from './SingerSettingsDisclosure';

type Props = { client: SingerClient; view: GuestView; listen: (view: GuestView) => void };
export type SingerSongReference = Pick<Song, 'title' | 'artist' | 'source' | 'recordingId'> & { id?: string; roomId?: string };
export type OpenSingerSong = (reference: SingerSongReference, opener: HTMLButtonElement) => void;

export function SingerRequests({ client, view, listen, names, onOpenSong }: Props & {
  names: ReadonlyMap<string, Song>;
  onOpenSong?: OpenSingerSong;
}) {
  const locked = view.busy || view.uncertain || view.connection !== 'live';
  const requests = view.snapshot?.requests ?? [];
  return <section className="singer-catalog-group">
    <h2>My Requests</h2>
    {view.uncertain && <div className="singer-inline-actions">
      <button type="button" className="singer-secondary-action" disabled={view.busy || view.connection !== 'live'} onClick={() => void client.checkOutcome(listen)}>Check Request Outcome</button>
      {view.retryAvailable && <button type="button" className="singer-secondary-action"
        disabled={view.busy || view.connection !== 'live'} onClick={() => void client.retryPending(listen)}>Retry Original Request</button>}
    </div>}
    {requests.length > 0 ? <ul className="mobile-songs">
      {requests.map(request => {
        const song = names.get(request.versionId);
        const title = request.title ?? song?.title ?? 'Song Request';
        const artist = request.artist || song?.artist || '';
        const status = ({ pending: 'Awaiting approval', accepted: 'Queued', staged: 'Ready for stage', playing: 'On stage',
          completed: 'Completed', skipped: 'Skipped', removed: 'Removed by host', rejected: 'Declined by host', withdrawn: 'Withdrawn' })[request.status];
        const description = <>
          <strong>{title}</strong>
          {artist && <span>{artist}</span>}
          <span className="singer-request-status" data-status={request.status}>{status}{view.connection !== 'live' && ' · Last seen'}</span>
        </>;
        return <li key={request.id} className="mobile-song">
          <div>
            {onOpenSong ? <button type="button" className="singer-song-link singer-request-song"
              aria-label={'Song details for ' + title + (artist ? ' by ' + artist : '') + ' · ' + status}
              onClick={event => onOpenSong({ id: request.versionId, title, artist, source: song?.source,
                recordingId: song?.recordingId }, event.currentTarget)}>
              <span className="singer-request-song-copy">{description}</span>
              <IonIcon icon={chevronForwardOutline} aria-hidden="true" />
            </button> : description}
          </div>
          {['pending', 'accepted', 'staged'].includes(request.status) &&
            <button type="button" className="singer-destructive-action" disabled={locked} onClick={() => void client.withdraw(request.id, listen)}>Withdraw</button>}
        </li>;
      })}
    </ul> : <p>No requests yet.</p>}
  </section>;
}

export function SingerRoomActions({ client, view, listen, openPhoto }: Props & { openPhoto: () => void }) {
  const [title, setTitle] = useState('');
  const [artist, setArtist] = useState('');
  const [away, setAway] = useState(5);
  const snapshot = view.snapshot;
  if (!snapshot) return null;
  const locked = view.busy || view.uncertain || view.connection !== 'live';
  const credits = snapshot.applauseCredits ?? 3;
  const held = snapshot.unavailableUntilMs === SINGER_ON_HOLD;
  const minutes = Math.ceil(((snapshot.unavailableUntilMs ?? 0) - (snapshot.serverNowMs ?? Date.now())) / 60000);
  return <IonList className="singer-settings-list" aria-label="Show actions">
    {snapshot.applauseEnabled && <IonItem className="singer-settings-row" button lines="none" detail={false}
      disabled={locked || credits === 0} onClick={() => void client.applaud(listen)}>
      <IonIcon icon={pulseOutline} slot="start" aria-hidden="true" /><IonLabel>Applaud</IonLabel>
      <IonNote slot="end">{credits} {credits === 1 ? 'credit' : 'credits'} left</IonNote>
    </IonItem>}
    {snapshot.points !== undefined && <IonItem className="singer-settings-row" lines="none">
      <IonIcon icon={starOutline} slot="start" aria-hidden="true" /><IonLabel>Your points</IonLabel>
      <IonNote slot="end">{snapshot.points}</IonNote>
    </IonItem>}
    <SingerSettingsDisclosure title="Availability" icon={timeOutline}>
      {held ? <p>Ask the host to return you to the rotation.</p> : <>
        <p>{minutes > 0 ? 'Away for about ' + minutes + ' min as of last refresh.' : 'Available for your turn.'}</p>
        <label>Minutes away<input type="number" min="1" max="60" value={away} onChange={event => setAway(Number(event.currentTarget.value))} /></label>
        <div className="singer-inline-actions">
          <button type="button" disabled={locked || !Number.isInteger(away) || away < 1 || away > 60}
            onClick={() => void client.setAvailability(away, listen)}>Mark Unavailable</button>
          <button type="button" disabled={locked} onClick={() => void client.setAvailability(0, listen)}>I’m Back</button>
        </div>
      </>}
    </SingerSettingsDisclosure>
    <SingerSettingsDisclosure title="Suggest a Song" icon={musicalNotesOutline}>
      <form onSubmit={event => { event.preventDefault(); void client.requestMissing(title, artist, listen); }}>
        <label><span className="singer-visually-hidden">Song title</span><input placeholder="Song title"
          required value={title} maxLength={200} onChange={event => setTitle(event.currentTarget.value)} /></label>
        <label><span className="singer-visually-hidden">Artist (optional)</span><input placeholder="Artist (optional)"
          value={artist} maxLength={200} onChange={event => setArtist(event.currentTarget.value)} /></label>
        <button type="submit" className="singer-primary-action" disabled={locked}>Send Suggestion</button>
      </form>
    </SingerSettingsDisclosure>
    {canSubmitGuestPhoto(snapshot) && <IonItem className="singer-settings-row" button lines="none" detail detailIcon={chevronForwardOutline}
      aria-haspopup="dialog" disabled={locked || snapshot.roomRules?.acceptedAt === null} onClick={openPhoto}>
      <IonIcon icon={imagesOutline} slot="start" aria-hidden="true" /><IonLabel>Cast Photo</IonLabel>
    </IonItem>}
  </IonList>;
}

export function SingerPhotoSubmission({ client, view, listen, standalone = false }: Props & { standalone?: boolean }) {
  const [photo, setPhoto] = useState<File | null>(null);
  const [photoError, setPhotoError] = useState('');
  const [photoBusy, setPhotoBusy] = useState(false);
  if (!canSubmitGuestPhoto(view.snapshot)) return null;
  const photoLive = view.snapshot?.photoLive === true;
  const locked = view.busy || view.uncertain || view.connection !== 'live' || view.snapshot?.roomRules?.acceptedAt === null;
  const sendPhoto = (live: boolean) => {
    if (!photo || photoBusy || locked) return;
    setPhotoError('');
    setPhotoBusy(true);
    void prepareGuestPhoto(photo).then(data => client.sendPhoto(data, listen, live))
      .catch(error => setPhotoError(error instanceof Error ? error.message : 'Could not prepare the photo.'))
      .finally(() => setPhotoBusy(false));
  };
  const form = <form onSubmit={event => {
        event.preventDefault();
        sendPhoto(false);
      }}>
        <p>{guestPhotoInstruction(photoLive)}</p>
        <label>JPEG or PNG<input type="file" accept="image/jpeg,image/png" disabled={locked || photoBusy}
          onChange={event => setPhoto(event.currentTarget.files?.[0] ?? null)} /></label>
        <div className="singer-photo-actions">
          {photoLive && <IonButton type="button" className="singer-ion-action" expand="block" shape="round"
            disabled={locked || photoBusy || !photo} onClick={() => sendPhoto(true)}>Show on Screen</IonButton>}
          <IonButton type="submit" className="singer-ion-action" expand="block" shape="round"
            fill={photoLive ? 'outline' : undefined} disabled={locked || photoBusy || !photo}>Send for Review</IonButton>
        </div>
        {photoBusy && <p role="status">Preparing and sending photo…</p>}
        {photoError && <p role="alert">{photoError}</p>}
      </form>;
  return standalone ? form : <details><summary>Send a Photo to the Screen</summary>{form}</details>;
}
