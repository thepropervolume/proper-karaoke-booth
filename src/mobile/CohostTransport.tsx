import { SingerProfileNames, type OpenSingerProfile } from '../remote/SingerProfileName';
import { useEffect, useRef, useState } from 'react';
import { IonButton, IonIcon } from '@ionic/react';
import { chevronDownOutline, chevronForwardOutline, optionsOutline, pauseOutline, playOutline, playSkipForwardOutline } from 'ionicons/icons';
import { formatPlaybackTime } from '../domain/playback-timeline';
import type { CohostAction, CohostSnapshot, CohostTrack } from './cohost-connection';
import { SongArtwork } from './SingerSongArtwork';
import type { OpenSingerSong } from './SingerRoomActions';
import './cohost-transport.css';

const percent = (value: number) => Math.round(value) + '%';

export function CohostTransport({ snapshot, disabled, dispatch, requestSkip, onOpenSong, onOpenProfile }: {
  snapshot: CohostSnapshot;
  disabled: boolean;
  dispatch: (action: CohostAction) => Promise<boolean>;
  requestSkip: (track: CohostTrack) => void;
  onOpenSong?: OpenSingerSong;
  onOpenProfile?: OpenSingerProfile;
}) {
  const { playback } = snapshot;
  const playing = playback?.status === 'playing';
  const duration = playback?.durationSeconds ?? 0;
  const seekable = playback?.positionSeconds != null && duration > 0;
  const primaryLabel = playing ? 'Pause' : playback ? 'Resume' : 'Play Next';
  const hasLinks = playback?.performers?.some(item => item.profileSlug);
  const track = playback && <>
    <SongArtwork source={playback.source} />
    <span className="cohost-transport-track-text">
      <strong>{playback.title}</strong>
      {playback.artist && <span>{playback.artist}</span>}
      {!hasLinks && playback.singers.length > 0 && <span className="cohost-transport-singer">{playback.singers.join(' & ')}</span>}
    </span>
  </>;

  function playOrPause() {
    if (playback) void dispatch({ type: playing ? 'pause' : 'resume', requestId: playback.requestId });
    else void dispatch({ type: 'play' });
  }

  return <div className="cohost-transport">
    <section className="cohost-transport-panel" aria-label="Now Playing">
      <div className="cohost-transport-heading">
        <h2>Now Playing</h2>
        {playback && <span className="cohost-transport-status" data-playing={playing}>{playing ? 'Playing' : 'Paused'}</span>}
      </div>
      {playback ? onOpenSong ? <button type="button" className="cohost-transport-track singer-song-link"
        aria-label={'Song details for ' + playback.title + (playback.artist ? ' by ' + playback.artist : '')}
        onClick={event => onOpenSong({ title: playback.title, artist: playback.artist, source: playback.source }, event.currentTarget)}>
        {track}
        <IonIcon icon={chevronForwardOutline} aria-hidden="true" />
      </button> : <div className="cohost-transport-track">{track}</div>
        : <p className="cohost-transport-idle">No song is playing.</p>}
      {playback && hasLinks && <p><SingerProfileNames label={playback.singers.join(' & ')} performers={playback.performers} onOpen={onOpenProfile} /></p>}
      {playback && (seekable ? <CohostSlider key={playback.requestId} label="Playback Position"
        disabled={disabled} value={playback.positionSeconds ?? 0} max={duration} step={0.1}
        display={value => formatPlaybackTime(value) + ' / ' + formatPlaybackTime(duration)}
        valueText={value => formatPlaybackTime(value) + ' of ' + formatPlaybackTime(duration)}
        commit={seconds => { void dispatch({ type: 'seek', requestId: playback.requestId, seconds }); }} />
        : <p className="cohost-transport-idle cohost-transport-unavailable">Seeking is unavailable for this track.</p>)}
      <div className="cohost-transport-actions">
        <IonButton type="button" className="singer-ion-action" shape="round" disabled={disabled || (!playback && !snapshot.canPlayNext)}
          onClick={playOrPause}>
          <IonIcon slot="start" icon={playing ? pauseOutline : playOutline} aria-hidden="true" />
          {primaryLabel}
        </IonButton>
        <IonButton type="button" className="singer-ion-action" shape="round" fill="outline" disabled={disabled || !playback}
          aria-haspopup="dialog"
          onClick={() => { if (playback) requestSkip(playback); }}>
          <IonIcon slot="start" icon={playSkipForwardOutline} aria-hidden="true" />
          Skip Song
        </IonButton>
      </div>
    </section>

    <section className="cohost-transport-panel cohost-audio-panel" aria-label="Audio">
      <CohostSlider label="Output Volume" disabled={disabled} value={Math.round(snapshot.volume * 100)}
        max={100} step={1} display={percent}
        commit={volume => { void dispatch({ type: 'volume', volume: volume / 100 }); }} />
      {playback && playback.stems.length > 0 && <details key={playback.requestId} className="cohost-mix">
        <summary>
          <IonIcon icon={optionsOutline} aria-hidden="true" />
          <span>Vocal Mix</span>
          <IonIcon icon={chevronDownOutline} aria-hidden="true" className="cohost-mix-chevron" />
        </summary>
        <div className="cohost-mix-stems">
          {playback.stems.map(stem => <CohostSlider key={stem.id} label={stem.label + ' Volume'} disabled={disabled}
            value={Math.round(stem.volume * 100)} max={100} step={1} display={percent}
            commit={volume => { void dispatch({ type: 'stem-volume', requestId: playback.requestId, stemId: stem.id, volume: volume / 100 }); }} />)}
        </div>
      </details>}
    </section>
  </div>;
}

function CohostSlider({ label, value, max, step, display, valueText = display, disabled, commit }: {
  label: string;
  value: number;
  max: number;
  step: number;
  display: (value: number) => string;
  valueText?: (value: number) => string;
  disabled: boolean;
  commit: (value: number) => void;
}) {
  const [draft, setDraft] = useState<number | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const dragging = useRef(false);
  useEffect(() => { if (disabled) setDraft(null); }, [disabled]);
  useEffect(() => {
    const control = input.current;
    if (!control) return;
    // Native change fires when a drag is committed or an accessible control is adjusted.
    // React's onChange also fires during a drag, which would issue repeated host commands.
    const finish = () => {
      // A browser can fire change while removing a focused slider mid-drag.
      if (dragging.current || !control.isConnected || control.disabled) return;
      const next = control.valueAsNumber;
      setDraft(null);
      if (Number.isFinite(next) && next !== value) commit(next);
    };
    control.addEventListener('change', finish);
    return () => control.removeEventListener('change', finish);
  }, [commit, value]);
  const shown = Math.min(max, Math.max(0, disabled ? value : draft ?? value));
  return <label className="cohost-slider">
    <span>{label}</span>
    <span className="cohost-slider-value" aria-hidden="true">{display(shown)}</span>
    <input ref={input} type="range" min={0} max={max} step={step} value={shown} disabled={disabled}
      aria-valuetext={valueText(shown)} onInput={event => setDraft(event.currentTarget.valueAsNumber)}
      onPointerDown={event => {
        dragging.current = true;
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerUp={() => { dragging.current = false; }}
      onPointerCancel={() => { dragging.current = false; setDraft(null); }} />
  </label>;
}
