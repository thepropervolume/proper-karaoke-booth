import { useState, type ReactNode } from 'react';
import { IonModal, IonContent, IonIcon } from '@ionic/react';
import { closeOutline, expandOutline } from 'ionicons/icons';
import type { GuestNowPlaying } from '../domain/guest-stage';

import { playingArtworkUrl } from './singer-stage-artwork';

export function SingerStageArtwork({ playing, live, children }: { playing: GuestNowPlaying; live: boolean; children: ReactNode }) {
  const url = live ? playingArtworkUrl(playing) : undefined;
  const [failed, setFailed] = useState(false);
  const [ready, setReady] = useState(false);
  const [expanded, setExpanded] = useState(false);
  return <>
    <div className="singer-stage-art" data-song-artwork={!!url && ready && !failed}>
    {url && !failed && <img className="singer-stage-song-image" src={url} alt="" referrerPolicy="no-referrer"
      onLoad={() => setReady(true)} onError={() => { setFailed(true); setExpanded(false); }} />}
    {children}
    {url && ready && !failed && live && <button type="button" className="singer-stage-expand" aria-label="View full-screen song artwork"
      onClick={() => setExpanded(true)}><IonIcon icon={expandOutline} aria-hidden="true" /></button>}
    </div>
    <IonModal isOpen={expanded && live} onDidDismiss={() => setExpanded(false)} className="singer-artwork-modal"
      aria-label={'Artwork for ' + playing.title}>
      <IonContent fullscreen className="singer-artwork-content">
      <div className="singer-artwork-full">
        <button type="button" aria-label="Close artwork" onClick={() => setExpanded(false)}><IonIcon icon={closeOutline} aria-hidden="true" /></button>
        {url && ready && !failed && <img src={url} alt={'Video thumbnail for ' + playing.title} referrerPolicy="no-referrer" onError={() => setFailed(true)} />}
        <p>{playing.title}{playing.artist && ' · ' + playing.artist}</p>
      </div>
      </IonContent>
    </IonModal>
  </>;
}
