import { SingerProfileName, SingerProfileNames, type OpenSingerProfile } from '../remote/SingerProfileName';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { IonButton, IonIcon, IonReorder, IonReorderGroup, type ReorderEndCustomEvent } from '@ionic/react';
import { createOutline, ellipsisHorizontal, personOutline, reorderThreeOutline } from 'ionicons/icons';
import { MAX_QUEUE_PERFORMERS, samePartners } from '../domain/performers';
import { SINGER_SOURCE_LABELS } from './browse-catalog';
import { canSelectCohostReplacement, type CohostAction, type CohostQueueEntry, type CohostSinger, type CohostSnapshot, type CohostSong } from './cohost-connection';
import { SingerSheet } from './SingerSheet';
import { SongArtwork } from './SingerSongArtwork';
import type { OpenSingerSong } from './SingerRoomActions';
import './cohost-queue.css';

type Props = {
  snapshot: CohostSnapshot;
  disabled: boolean;
  live: boolean;
  dispatch: (action: CohostAction) => Promise<boolean>;
  searchSongs: (query: string, signal: AbortSignal) => Promise<readonly CohostSong[]>;
  onOpenSong?: OpenSingerSong;
  onOpenProfile?: OpenSingerProfile;
};

type Editor = { kind: 'request'; initial: CohostQueueEntry } | { kind: 'singer'; initial: CohostSinger };
type Move = Extract<CohostAction, { type: 'move-request' }>;

export function CohostQueue({ snapshot, disabled, live, dispatch, searchSongs, onOpenSong, onOpenProfile }: Props) {
  const { queue, singers } = snapshot;
  const [editor, setEditor] = useState<Editor | null>(null);
  const [moveError, setMoveError] = useState('');
  const [moving, setMoving] = useState(false);
  const dragOrder = useRef<readonly CohostQueueEntry[]>(queue);
  const movable = queue.filter(entry => entry.canMove);
  const request = editor?.kind === 'request' ? queue.find(entry => entry.id === editor.initial.id) : undefined;
  const singer = editor?.kind === 'singer' ? singers.find(entry => entry.id === editor.initial.id) : undefined;

  function finishDrag(event: ReorderEndCustomEvent) {
    const { from, to, complete } = event.detail;
    // Keep the displayed order tied to the host's acknowledged snapshot.
    complete(false);
    const item = dragOrder.current[from];
    const anchor = dragOrder.current[to];
    if (disabled || moving || from === to || !event.target.isConnected ||
        !movable.some(entry => entry.id === item?.id) || !movable.some(entry => entry.id === anchor?.id)) return;
    setMoveError('');
    setMoving(true);
    void dispatch({ type: 'move-request', requestId: item.id, anchorId: anchor.id, position: from < to ? 'after' : 'before' })
      .then(ok => { if (!ok) setMoveError('Could not move that song.'); })
      .catch(() => setMoveError('Could not move that song.'))
      .finally(() => setMoving(false));
  }

  return <>
    <section aria-labelledby="cohost-queue-heading">
      <div className="singer-section-heading">
        <h2 className="singer-subheading" id="cohost-queue-heading">Up Next</h2>
        {!!queue.length && <span>{queue.length} {queue.length === 1 ? 'song' : 'songs'}</span>}
      </div>
      {moveError && <p role="alert">{moveError}</p>}
      {queue.length ? <IonReorderGroup className="cohost-track-list" role="list" aria-label="Upcoming songs"
        disabled={disabled || moving || !!editor || movable.length < 2}
        onIonReorderStart={() => { dragOrder.current = queue; }}
        onIonReorderEnd={finishDrag}>
        {queue.map((entry, index) => {
          const names = entry.singers.map(value => value.name).join(' & ');
          const hasLinks = entry.singers.some(value => value.profileSlug);
          const canManage = entry.canEdit || entry.canRemove || (entry.canMove && movable.length > 1);
          const song = <>
            <SongArtwork source={entry.song.source} />
            <span className="singer-copy">
              <strong>{entry.song.title}</strong>
              {entry.song.artist && <small>{entry.song.artist}</small>}
              {!hasLinks && <small>{names || 'Unassigned'}{entry.status === 'staged' ? ' · Staged' : ''}</small>}
            </span>
          </>;
          return <div className="singer-result-row cohost-track-row" key={entry.id} role="listitem">
            <span className="cohost-position">{index + 1}</span>
            <div className="singer-profile-row-copy">
              {onOpenSong ? <button type="button" className="singer-song-link"
                aria-label={'Song details for ' + entry.song.title + (entry.song.artist ? ' by ' + entry.song.artist : '')}
                onClick={event => onOpenSong(entry.song, event.currentTarget)}>{song}</button> : song}
              {hasLinks && <small><SingerProfileNames label={names} performers={entry.singers} onOpen={onOpenProfile} />{entry.status === 'staged' ? ' · Staged' : ''}</small>}
            </div>
            {canManage && <button type="button" className="singer-icon-button singer-icon-quiet"
              aria-label={'Edit ' + entry.song.title} aria-haspopup="dialog" disabled={disabled || moving}
              onClick={() => setEditor({ kind: 'request', initial: entry })}>
              <IonIcon icon={ellipsisHorizontal} aria-hidden="true" />
            </button>}
            {entry.canMove && movable.length > 1 && <IonReorder className="cohost-drag" aria-hidden="true">
              <IonIcon icon={reorderThreeOutline} />
            </IonReorder>}
          </div>;
        })}
      </IonReorderGroup> : <p className="mobile-quiet">The queue is empty.</p>}
    </section>
    <section aria-labelledby="cohost-roster-heading">
      <div className="singer-section-heading">
        <h2 className="singer-subheading" id="cohost-roster-heading">Active Singers</h2>
        {!!singers.length && <span>{singers.length} {singers.length === 1 ? 'singer' : 'singers'}</span>}
      </div>
      {singers.length ? <ul className="cohost-roster">
        {singers.map(value => <li className="singer-queue-row cohost-track-row" key={value.id}>
          <span className="singer-list-icon"><IonIcon icon={personOutline} aria-hidden="true" /></span>
          <span className="singer-copy"><strong><SingerProfileName name={value.name} profileSlug={value.profileSlug} onOpen={onOpenProfile} /></strong></span>
          <button type="button" className="singer-icon-button singer-icon-quiet" aria-label={'Rename ' + value.name}
            aria-haspopup="dialog" disabled={disabled || moving} onClick={() => setEditor({ kind: 'singer', initial: value })}>
            <IonIcon icon={createOutline} aria-hidden="true" />
          </button>
        </li>)}
      </ul> : <p className="mobile-quiet">No active singers.</p>}
    </section>
    {/* Keep the open sheet mounted if an acknowledged snapshot removes its row. */}
    {editor?.kind === 'request' && <QueueEditor key={editor.initial.id} request={request ?? editor.initial}
      requestPresent={!!request} movable={movable} singers={singers} disabled={disabled} onOpenProfile={onOpenProfile}
      live={live} subscribedSources={snapshot.subscribedSources}
      dismiss={() => setEditor(null)} dispatch={dispatch} searchSongs={searchSongs} />}
    {editor?.kind === 'singer' && <SingerNameEditor key={editor.initial.id} singer={singer ?? editor.initial}
      singerPresent={!!singer} disabled={disabled} dismiss={() => setEditor(null)} dispatch={dispatch} />}
  </>;
}

function QueueEditor({ request, requestPresent, movable, singers, disabled, live, subscribedSources, dispatch, searchSongs, dismiss, onOpenProfile }: {
  request: CohostQueueEntry;
  requestPresent: boolean;
  movable: readonly CohostQueueEntry[];
  singers: readonly CohostSinger[];
  onOpenProfile?: OpenSingerProfile;
  disabled: boolean;
  live: boolean;
  subscribedSources: CohostSnapshot['subscribedSources'];
  dispatch: Props['dispatch'];
  searchSongs: Props['searchSongs'];
  dismiss: () => void;
}) {
  const [original] = useState(request);
  const [replacement, setReplacement] = useState<CohostSong | null>(null);
  const [partners, setPartners] = useState<readonly string[]>(request.partnerIds);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<readonly CohostSong[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState('');
  const [swapping, setSwapping] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const inFlight = useRef(false);
  const searchController = useRef<AbortController | null>(null);
  const searchSupported = subscribedSources !== undefined;
  const visibleResults = results?.filter(result => canSelectCohostReplacement(result, subscribedSources, live));
  const replacementRevoked = !!replacement && !canSelectCohostReplacement(replacement, subscribedSources, live);
  const song = replacement && !replacementRevoked ? replacement : original.song;
  const locked = !requestPresent || disabled || saving;
  const changed = song.id !== original.song.id || !samePartners(partners, original.partnerIds);
  const stale = request.song.id !== original.song.id || request.leadSingerId !== original.leadSingerId ||
    !samePartners(request.partnerIds, original.partnerIds);
  const editable = request.canEdit && !stale;
  const lead = request.singers.find(value => value.id === request.leadSingerId);
  const available = singers.filter(value => value.id !== request.leadSingerId && !partners.includes(value.id));
  const index = movable.findIndex(value => value.id === request.id);
  const previous = index > 0 ? movable[index - 1] : undefined;
  const next = index >= 0 ? movable[index + 1] : undefined;

  useEffect(() => () => searchController.current?.abort(), []);

  useEffect(() => {
    if (!replacementRevoked) return;
    setReplacement(null);
    setMessage('The replacement is unavailable. The original song is selected.');
  }, [replacementRevoked]);

  async function send(action: CohostAction, failure: string, close: boolean) {
    if (locked || inFlight.current) return;
    inFlight.current = true;
    setSaving(true);
    setMessage('');
    setError('');
    try {
      if (await dispatch(action)) {
        if (close) dismiss();
        else setMessage('Song moved.');
      } else setError(failure);
    } catch { setError(failure); }
    finally {
      inFlight.current = false;
      setSaving(false);
    }
  }

  function move(anchor: CohostQueueEntry, position: Move['position']) {
    void send({ type: 'move-request', requestId: request.id, anchorId: anchor.id, position }, 'Could not move that song.', false);
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (editable && changed) {
      void send({ type: 'edit-request', requestId: request.id, versionId: song.id, partnerIds: partners },
        'Could not save changes to this song.', true);
    }
  }

  function resetSearch() {
    searchController.current?.abort();
    setSearching(false);
    setResults(null);
    setSearchError('');
  }

  async function search() {
    const value = query.trim();
    if (locked || !searchSupported || value.length < 2) return;
    resetSearch();
    const controller = new AbortController();
    searchController.current = controller;
    setSearching(true);
    try {
      const songs = await searchSongs(value, controller.signal);
      if (!controller.signal.aborted) setResults(songs);
    } catch {
      if (!controller.signal.aborted) setSearchError('Could not search the host library. Try again.');
    } finally {
      if (!controller.signal.aborted) setSearching(false);
    }
  }

  return <SingerSheet title={!requestPresent && !saving ? 'Item unavailable' : confirming ? 'Remove Song' : 'Edit Queue Item'} fullHeight
    busy={saving} dismiss={dismiss}>
    {!requestPresent && !saving ? <p>This song has left the queue.</p> : confirming ? <div className="cohost-editor">
      <p>Remove <strong>{request.song.title}</strong> from the queue?</p>
      {error && <p role="alert">{error}</p>}
      <div className="cohost-editor-actions">
        <button type="button" disabled={saving} onClick={() => { setConfirming(false); setError(''); }}>Cancel</button>
        <button type="button" className="cohost-destructive" disabled={locked || !request.canRemove}
          onClick={() => void send({ type: 'remove-request', requestId: request.id }, 'Could not remove that song.', true)}>
          Remove song
        </button>
      </div>
    </div> : <form className="cohost-editor" onSubmit={submit}>
      <div className="cohost-selected-track">
        <SongArtwork source={song.source} />
        <span className="singer-copy">
          <strong>{song.title}</strong>
          <small>{song.artist}{song.source ? (song.artist ? ' · ' : '') + SINGER_SOURCE_LABELS[song.source] : ''}</small>
        </span>
      </div>
      {stale && <p role="status">The host updated this turn. Reopen it to continue editing.</p>}
      {editable && <>
        <div className="cohost-editor-actions">
          <button type="button" className="singer-secondary-action" disabled={locked || !searchSupported}
            aria-expanded={searchSupported && swapping} onClick={() => {
            if (swapping) resetSearch();
            setSwapping(!swapping);
          }}>{searchSupported && swapping ? 'Hide song search' : 'Swap song'}</button>
          {song.id !== original.song.id && <button type="button" className="singer-text-action"
            disabled={locked} onClick={() => setReplacement(null)}>Keep original song</button>}
        </div>
        {!searchSupported && <p className="mobile-quiet">Update the desktop host to search for replacement songs.</p>}
        {searchSupported && swapping && <div className="cohost-search">
          <label>Search host library
            <input type="search" value={query} maxLength={200} disabled={locked} enterKeyHint="search"
              onChange={event => { setQuery(event.currentTarget.value); resetSearch(); }}
              onKeyDown={event => {
                if (event.key === 'Enter' && !event.nativeEvent.isComposing) { event.preventDefault(); void search(); }
              }} />
          </label>
          <button type="button" disabled={locked || searching || query.trim().length < 2} onClick={() => void search()}>
            Search
          </button>
          {searching && <p role="status">Searching the host library…</p>}
          {searchError && <p role="alert">{searchError}</p>}
          {visibleResults && (visibleResults.length ? <fieldset>
            <legend>Replacement song</legend>
            <div className="cohost-choices">
              {visibleResults.map(result => <label key={result.id} className="cohost-choice">
                <input type="radio" name="cohost-replacement-song" value={result.id} checked={song.id === result.id}
                  disabled={locked} onChange={() => setReplacement(result)} />
                <SongArtwork source={result.source} />
                <span className="singer-copy">
                  <strong>{result.title}</strong>
                  <small>{[result.artist, result.source && SINGER_SOURCE_LABELS[result.source]].filter(Boolean).join(' · ')}</small>
                </span>
              </label>)}
            </div>
          </fieldset> : <p role="status">No songs found in the host library.</p>)}
        </div>}
        <p>Lead singer: {lead ? <SingerProfileName {...lead} onOpen={onOpenProfile} /> : 'Unassigned'}</p>
        {request.leadSingerId && <fieldset disabled={locked}>
          <legend>Additional singers ({partners.length} of {MAX_QUEUE_PERFORMERS - 1})</legend>
          {partners.length > 0 && <ul className="cohost-partners">
            {partners.map(id => {
              const member = singers.find(value => value.id === id) ?? request.singers.find(value => value.id === id);
              const name = member?.name ?? 'Singer unavailable';
              return <li key={id}>
                <span><SingerProfileName name={name} profileSlug={member?.profileSlug} onOpen={onOpenProfile} /></span>
                <button type="button" className="singer-icon-button singer-icon-quiet" aria-label={'Remove ' + name}
                  onClick={() => setPartners(ids => ids.filter(value => value !== id))}>&times;</button>
              </li>;
            })}
          </ul>}
          {partners.length < MAX_QUEUE_PERFORMERS - 1 && available.length > 0 && <label>
            Add another singer
            <select value="" onChange={event => {
              const id = event.currentTarget.value;
              if (id) setPartners(ids => [...ids, id]);
            }}>
              <option value="">Choose a singer</option>
              {available.map(value => <option key={value.id} value={value.id}>{value.name}</option>)}
            </select>
          </label>}
        </fieldset>}
        <IonButton type="submit" className="singer-ion-action" expand="block" disabled={locked || !changed}>Save queue item</IonButton>
      </>}
      {message && <p role="status">{message}</p>}
      {error && <p role="alert">{error}</p>}
      <div className="cohost-editor-actions">
        {previous && <button type="button" disabled={locked} onClick={() => move(previous, 'before')}>Move up</button>}
        {next && <button type="button" disabled={locked} onClick={() => move(next, 'after')}>Move down</button>}
        {request.canRemove && <button type="button" className="cohost-destructive" disabled={locked}
          onClick={() => { setConfirming(true); setError(''); }}>Remove from queue</button>}
      </div>
    </form>}
  </SingerSheet>;
}

function SingerNameEditor({ singer, singerPresent, disabled, dispatch, dismiss }: {
  singer: CohostSinger;
  singerPresent: boolean;
  disabled: boolean;
  dispatch: Props['dispatch'];
  dismiss: () => void;
}) {
  const [original] = useState(singer.name);
  const [name, setName] = useState(original);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const inFlight = useRef(false);
  const stale = singer.name !== original;
  const cannotSubmit = !singerPresent || disabled || saving || stale || !name.trim() || name.trim() === original;

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (cannotSubmit || inFlight.current) return;
    inFlight.current = true;
    setSaving(true);
    setError('');
    try {
      if (await dispatch({ type: 'rename-singer', singerId: singer.id, name: name.trim() })) dismiss();
      else setError('Could not rename that singer.');
    } catch { setError('Could not rename that singer.'); }
    finally {
      inFlight.current = false;
      setSaving(false);
    }
  }

  return <SingerSheet title={!singerPresent && !saving ? 'Item unavailable' : 'Rename Singer'} busy={saving} dismiss={dismiss} focusField>
    {!singerPresent && !saving ? <p>This singer is no longer active.</p> :
    <form className="cohost-editor" onSubmit={event => void submit(event)}>
      <label>Singer name
        <input required maxLength={100} value={name} onChange={event => setName(event.currentTarget.value)} disabled={disabled || saving || stale} />
      </label>
      {stale && <p role="status">The host changed this name. Reopen it to make another edit.</p>}
      {error && <p role="alert">{error}</p>}
      <IonButton type="submit" className="singer-ion-action" expand="block" disabled={cannotSubmit}>Save name</IonButton>
    </form>}
  </SingerSheet>;
}
