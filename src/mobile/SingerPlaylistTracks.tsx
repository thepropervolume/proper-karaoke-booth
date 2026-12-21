import { useLayoutEffect, useRef, useState } from 'react';
import { IonActionSheet, IonIcon, IonItem, IonItemOption, IonItemOptions, IonItemSliding, IonReorder, IonReorderGroup,
  type ActionSheetButton, type ReorderEndCustomEvent } from '@ionic/react';
import { ellipsisHorizontal, listOutline, reorderThreeOutline, starOutline, trashOutline } from 'ionicons/icons';
import { SINGER_SOURCE_LABELS } from './browse-catalog';
import type { SingerProfileStore } from './SingerProfilePanel';
import { singerRecordingIdentity, starredPlaylist, type SingerPlaylist, type SingerPlaylistRecording } from './singer-profile';
import { SongArtwork } from './SingerSongArtwork';
import './singer-playlist-tracks.css';

type Track = { key: string; recording: SingerPlaylistRecording };
type TrackMenuAction = { kind: 'move'; anchor: string; position: 'before' | 'after' } | { kind: 'delete' };

export function SingerPlaylistTracks({ playlist, store, onOpenRecording }: {
  playlist: SingerPlaylist;
  store: SingerProfileStore;
  onOpenRecording?: (recording: SingerPlaylistRecording, opener: HTMLButtonElement) => void;
}) {
  const rows = playlist.recordings.flatMap(recording => {
    const key = singerRecordingIdentity(recording);
    return key ? [{ key, recording }] : [];
  });
  const group = useRef<HTMLIonReorderGroupElement>(null);
  const dragOrder = useRef<Track[] | null>(null);
  const menuTrigger = useRef<HTMLButtonElement | null>(null);
  const working = useRef(false);
  const [busy, setBusy] = useState(false);
  const [menu, setMenu] = useState<string | null>(null);
  const [status, setStatus] = useState<{ text: string; failed?: boolean }>();
  const locked = busy || !store.ready;

  useLayoutEffect(() => {
    const trigger = menuTrigger.current;
    if (menu !== null || busy || !trigger) return;
    menuTrigger.current = null;
    if (document.activeElement && document.activeElement !== document.body) return;
    const target = trigger.isConnected ? trigger : group.current?.querySelector<HTMLButtonElement>('.singer-playlist-track-menu');
    target?.focus();
  }, [busy, menu]);

  function closeSlider() {
    return group.current?.querySelector<HTMLIonItemSlidingElement>('ion-item-sliding')?.closeOpened();
  }

  async function apply(action: () => Promise<void>, success: string) {
    if (working.current || !store.ready) return;
    working.current = true;
    setBusy(true);
    setStatus(undefined);
    try {
      await closeSlider();
      await action();
      setStatus({ text: success });
    } catch (error) {
      setStatus({ text: error instanceof Error ? error.message : 'Couldn’t save this playlist change.', failed: true });
    } finally {
      working.current = false;
      setBusy(false);
    }
  }

  function remove(track: Track) {
    void apply(() => store.removeRecording(playlist.id, track.key), track.recording.title + ' removed.');
  }

  function move(track: Track, anchor: string, position: 'before' | 'after') {
    void apply(() => store.moveRecording(playlist.id, track.key, anchor, position), track.recording.title + ' moved.');
  }

  function finishDrag(event: ReorderEndCustomEvent) {
    const { from, to, complete } = event.detail;
    const order = dragOrder.current ?? rows;
    dragOrder.current = null;
    // Keep React's keyed row order authoritative after the profile transaction.
    complete(false);
    if (event.target.isConnected && from !== to && order[from] && order[to]) {
      move(order[from], order[to].key, from < to ? 'after' : 'before');
    }
  }

  const selected = rows.findIndex(track => track.key === menu);
  const track = rows[selected];
  const actions: ActionSheetButton<TrackMenuAction>[] = [];
  if (track) {
    const previous = rows[selected - 1], next = rows[selected + 1];
    if (previous) actions.push({ text: 'Move Up', disabled: locked, data: { kind: 'move', anchor: previous.key, position: 'before' } });
    if (next) actions.push({ text: 'Move Down', disabled: locked, data: { kind: 'move', anchor: next.key, position: 'after' } });
    actions.push({ text: 'Delete', role: 'destructive', disabled: locked, data: { kind: 'delete' } },
      { text: 'Cancel', role: 'cancel' });
  }

  return <>
    {rows.length ? <IonReorderGroup ref={group} className="singer-playlist-tracks" role="list" aria-label="Playlist tracks"
      disabled={locked || !!menu || rows.length < 2}
      onIonReorderStart={() => { dragOrder.current = rows; void closeSlider(); }}
      onIonReorderEnd={finishDrag}>
      {rows.map(track => {
        const { key, recording } = track;
        const starred = starredPlaylist(store.profile)?.recordings.some(item => singerRecordingIdentity(item) === key) ?? false;
        const sourceLabel = recording.source ? SINGER_SOURCE_LABELS[recording.source] : '';
        const song = <>
          <SongArtwork source={recording.source} />
          <span className="singer-copy"><strong>{recording.title}</strong>
            <small>{recording.artist || 'Unknown artist'}{sourceLabel && ' · ' + sourceLabel}</small></span>
        </>;
        return <IonItemSliding key={key} role="listitem" disabled={locked || !!menu}>
          <IonItem className="singer-playlist-item" lines="none">
            <div className="singer-result-row singer-playlist-track">
              {onOpenRecording ? <button type="button" className="singer-song-link"
                aria-label={'Song details for ' + recording.title + (recording.artist ? ' by ' + recording.artist : '') +
                  (sourceLabel ? ' · ' + sourceLabel : '')}
                onClick={event => { void closeSlider(); onOpenRecording(recording, event.currentTarget); }}>
                {song}
              </button> : <div className="singer-song-link">{song}</div>}
              <button type="button" className="singer-icon-button singer-icon-quiet singer-playlist-track-menu"
                aria-label={'Options for ' + recording.title} aria-haspopup="dialog" disabled={locked} onClick={event => {
                  void closeSlider();
                  menuTrigger.current = event.detail === 0 ? event.currentTarget : null;
                  setMenu(key);
                }}><IonIcon icon={ellipsisHorizontal} aria-hidden="true" /></button>
              {rows.length > 1 && <IonReorder className="singer-playlist-reorder" aria-hidden="true">
                <IonIcon icon={reorderThreeOutline} />
              </IonReorder>}
            </div>
          </IonItem>
          {onOpenRecording && <IonItemOptions side="start" className="singer-playlist-swipe-quick">
            <IonItemOption className="singer-playlist-quick-action" disabled={locked} onClick={() => void apply(
              () => store.setStarred(recording, !starred), starred ? recording.title + ' unstarred.' : recording.title + ' starred.')}>
              <IonIcon icon={starOutline} aria-hidden="true" /><span>{starred ? 'Unstar' : 'Star'}</span>
            </IonItemOption>
            <IonItemOption className="singer-playlist-quick-action" disabled={locked} onClick={event => {
              const opener = event.currentTarget.closest('ion-item-sliding')?.querySelector<HTMLButtonElement>('.singer-song-link');
              if (opener) { void closeSlider(); onOpenRecording(recording, opener); }
            }}><IonIcon icon={listOutline} aria-hidden="true" /><span>Queue…</span></IonItemOption>
          </IonItemOptions>}
          <IonItemOptions side="end" className="singer-playlist-swipe-actions">
            <IonItemOption className="singer-playlist-swipe-delete" disabled={locked} onClick={() => remove(track)}>
              <IonIcon icon={trashOutline} aria-hidden="true" />
              <span className="singer-visually-hidden">Delete {recording.title}</span>
            </IonItemOption>
          </IonItemOptions>
        </IonItemSliding>;
      })}
    </IonReorderGroup> : <p>No songs saved here yet.</p>}
    {status && <p className={status.failed ? undefined : 'singer-visually-hidden'}
      role={status.failed ? 'alert' : 'status'}>{status.text}</p>}
    {menu !== null && <IonActionSheet isOpen={!!track} header={track?.recording.title} cssClass="singer-playlist-track-actions"
      buttons={actions} onDidDismiss={event => {
        const action: TrackMenuAction | undefined = event.detail.data;
        setMenu(null);
        // Let the overlay finish before moving or removing its focus target.
        if (track && action?.kind === 'move') move(track, action.anchor, action.position);
        if (track && action?.kind === 'delete') remove(track);
      }} />}
  </>;
}
