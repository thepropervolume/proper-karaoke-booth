import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { CatalogRequestTrack } from '../domain/catalog-request';
import { discoverRequestTrack, DISCOVER_PAGE_SIZE as PAGE_SIZE, type DiscoverQuery, type DiscoverFilters, type DiscoverRecording, type DiscoverResult, type DiscoverSong } from '../domain/discover';

import { catalogRecording } from '../domain/catalog-request';
import { CollectionTracks, type TrackEntry } from './CollectionTracks';
import { useNavigationField } from './workspace-history';
import { HostTrackActions, HostTrackTitle, type OpenHostTrack, type OpenCatalogHostTrack } from './HostTrackTitle';

type Facet = 'genres' | 'styles' | 'moods';
type DiscoverSort = 'title' | 'listened' | 'sung';
const emptyFilters: DiscoverFilters = { genres: [], styles: [], moods: [], unclassified: false };
export type DiscoverView = { filters: DiscoverFilters; sort: DiscoverSort; offset: number; libraryOnly: boolean; refresh: number; genresOpen: boolean; detailsOpen: boolean };
export const initialDiscoverView: DiscoverView = { filters: emptyFilters, sort: 'title', offset: 0, libraryOnly: false, refresh: 0, genresOpen: true, detailsOpen: false };
const noSongs: DiscoverSong[] = [];
const number = new Intl.NumberFormat();

function recordingDetails(track: DiscoverRecording) {
  const duration = track.durationSeconds;
  const time = duration === undefined ? undefined : Math.floor(duration / 60) + ':' + String(duration % 60).padStart(2, '0');
  const arrangement = [track.arrangementBpm === undefined ? undefined : number.format(track.arrangementBpm) + ' BPM',
    track.arrangementKeys?.join(', ')].filter(Boolean).join(' · ');
  return ['Karaoke Nerds', track.catalogNumber, time, arrangement ? 'Karaoke arrangement · ' + arrangement : undefined]
    .filter(Boolean).join(' · ');
}

export function DiscoverPanel({ load, refreshMetadata, refreshing, allowed, openSaved, openSavedDetails, busy, openRecording, openTrackDetails, view, setView, scrollTop, backFocus }: {
  load(query: DiscoverQuery): Promise<DiscoverResult>;
  refreshMetadata(): void;
  refreshing: boolean;
  allowed(track: CatalogRequestTrack): boolean;
  openSaved(id: string): void;
  openSavedDetails: OpenHostTrack;
  busy: boolean;
  openRecording(track: CatalogRequestTrack): void;
  openTrackDetails?: OpenCatalogHostTrack;
  view: DiscoverView;
  setView: React.Dispatch<React.SetStateAction<DiscoverView>>;
  scrollTop: React.RefObject<number>;
  backFocus: React.RefObject<string | null>;
}) {
  const actions = React.useContext(HostTrackActions);
  const [table, setTable] = useNavigationField('discoverRecordings', false);
  const reference = (recording: DiscoverRecording) => {
    const track = discoverRequestTrack(recording);
    return {title:track.title, artist:track.artist, result:{
      ...catalogRecording(track, 'catalog:youtube:' + track.youtubeId, 'karaokenerds'),
      catalogTrack:track, resultProvider:'karaokenerds' as const, persisted:false,
    }};
  };
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<DiscoverResult | null>(null);
  const panel = useRef<HTMLElement>(null);
  const { filters, sort, offset, libraryOnly, refresh, genresOpen, detailsOpen } = view;
  useEffect(() => {
    let active = true;
    setPending(true);
    void load({ filters, sort, offset, libraryOnly })
      .then(value => { if (active) setResult(value); }, () => { if (active) setResult({ status: 'unavailable' }); })
      .finally(() => { if (active) setPending(false); });
    return () => { active = false; };
  }, [load, refresh, filters, sort, offset, libraryOnly]);
  const ready = result?.status === 'ready';
  useLayoutEffect(() => {
    const workspace = panel.current?.closest('.main-panel');
    if (!ready || !workspace) return;
    workspace.scrollTop = scrollTop.current;
    if (!backFocus.current) return;
    const button = panel.current?.querySelector<HTMLElement>('[data-discover-video="' + CSS.escape(backFocus.current) + '"]');
    (button?.closest('details')?.querySelector('summary') ?? button)?.focus({ preventScroll: true });
    backFocus.current = null;
  }, [ready, scrollTop, backFocus]);
  const page = result?.status === 'ready' ? result.page : null;
  const matches = (result?.status === 'ready' ? result.snapshot.songs : noSongs).flatMap(song => {
    const recordings = song.recordings.filter(allowed);
    return recordings.length || song.library?.length ? [{ ...song, recordings }] : [];
  });
  const facets = page?.facets ?? { genres: [], styles: [], moods: [] };
  const changeFilter = (field: Facet, label: string) => {
    setView(current => {
      const previous = current.filters[field];
      const selected = previous.includes(label);
      return { ...current, offset: 0, ...(field === 'genres' && !previous.length ? { genresOpen: false } : {}),
        filters: { ...current.filters, unclassified: false, [field]: selected ? previous.filter(value => value !== label) : [...previous, label] } };
    });
  };
  const options = (field: Facet) => <div className={'discover-facets' + (field === 'genres' ? ' discover-facets--genres' : '')}>
    {facets[field]
      .map(([label, count]) => <button key={label} type="button" aria-pressed={filters[field].includes(label)}
        aria-label={field === 'genres' ? label + ', ' + count + (count === 1 ? ' song' : ' songs') : label} onClick={() => changeFilter(field, label)}>
        <span>{label}</span>{field === 'genres' && <small>{number.format(count)}</small>}</button>)}
  </div>;
  if (!result) return <p role="status">Loading Discover…</p>;
  if (result.status === 'unavailable') return <div className="discover-empty">
    <p>Discover couldn’t load the published catalog.</p>
    <button type="button" disabled={pending || refreshing} onClick={refreshMetadata}>Retry</button>
  </div>;
  if (result.status === 'disabled') return <p className="empty">Enable Karaoke Nerds in Sources to use Discover.</p>;
  if (!page) return null;
  return <section ref={panel} className="discover-panel" aria-label="Discover">
    <div className="discover-refinements">
      <details className="discover-edition">
        <summary>Catalog{page.source === 'cached' ? ' · Saved' : page.source === 'legacy' ? ' · Limited' : page.source === 'offline' ? ' · Offline' : ''}</summary>
        <div className="discover-controls">
      <button type="button" disabled={pending || refreshing} onClick={refreshMetadata}>{pending || refreshing ? 'Updating…' : 'Refresh'}</button>
      <button type="button" aria-pressed={libraryOnly} onClick={() => setView(current => ({ ...current, libraryOnly: !libraryOnly, offset: 0 }))}>My library</button>
      {page.source !== 'current' && <small role="status">{page.source === 'cached' ? 'Using saved metadata' :
        page.source === 'legacy' ? 'Limited catalog' : 'Local library only'}</small>}
        </div>
        <p>{number.format(page.classified)} of {number.format(page.total)} {page.total === 1 ? 'song has' : 'songs have'} tags. Matched tags for {number.format(page.tagged)} of {number.format(page.scanned)} library {page.scanned === 1 ? 'recording' : 'recordings'}.</p>
        <p className="muted">Artist and release tags describe a broader context. Estimated moods describe the original recording. Matches keep your recordings separate.</p>
      </details>
      {libraryOnly && <button type="button" onClick={() => setView(current => ({ ...current, libraryOnly: false, offset: 0 }))}>My library ×</button>}
      <details open={genresOpen} onToggle={event => {
        const open = event.currentTarget.open;
        setView(current => current.genresOpen === open ? current : { ...current, genresOpen: open });
      }}>
        <summary>Genres</summary>
        {facets.genres.length ? options('genres') : <p className="muted">No genre tags in this selection.</p>}
      </details>
      <details open={detailsOpen} onToggle={event => {
        const open = event.currentTarget.open;
        setView(current => current.detailsOpen === open ? current : { ...current, detailsOpen: open });
      }}>
        <summary>Style and mood{filters.styles.length + filters.moods.length > 0 ? ' · ' + [...filters.styles, ...filters.moods].join(', ') : ''}</summary>
        <h3>Styles</h3>{facets.styles.length ? options('styles') : <p className="muted">No styles in this selection.</p>}
        <h3>Moods</h3>{facets.moods.length ? options('moods') : <p className="muted">No moods in this selection.</p>}
      </details>
      {filters.genres.length > 0 && <div className="discover-chips" aria-label="Selected genres">
        {filters.genres.map(label => <button key={label} type="button" aria-label={'Remove ' + label + ' genre'} onClick={() => changeFilter('genres', label)}>{label} <span aria-hidden="true">×</span></button>)}
      </div>}
    </div>
    <div className="discover-controls">
      <label>Sort <select value={sort} onChange={event => {
        const value = event.target.value as DiscoverSort;
        setView(current => ({ ...current, sort: value, offset: 0 }));
      }}><option value="title">Song title</option><option value="listened">Most listened to</option><option value="sung">Most sung here (90 days)</option></select></label>
      <button type="button" aria-pressed={filters.unclassified} onClick={() => setView(current => ({
        ...current, offset: 0, genresOpen: false, filters: { ...emptyFilters, unclassified: !current.filters.unclassified },
      }))}>Unclassified</button>
      {(filters.unclassified || filters.genres.length + filters.styles.length + filters.moods.length > 0) &&
        <button type="button" onClick={() => setView(current => ({ ...current, filters: emptyFilters, offset: 0 }))}>Clear filters</button>}
      <button type="button" aria-pressed={table} onClick={() => setTable(!table)}>{table ? 'Group by song' : 'Show recordings'}</button>
      <span role="status" title="Matching songs">{number.format(page.matches)} of {number.format(page.total)} songs</span>
    </div>
    {table ? <CollectionTracks columns={[{label:'Find',width:130}]} entries={matches.flatMap((song): TrackEntry[] => [
      ...(song.library ?? []).map(item => ({key:item.id, versionId:item.id, title:song.title, artist:song.artist,
        cells:[<button key="find" disabled={busy} onClick={() => openSaved(item.id)}>Find in Library</button>]})),
      ...song.recordings.map(track => ({key:track.youtubeId, ...reference(track),
        cells:[<button key="find" data-discover-video={track.youtubeId} disabled={busy} onClick={() => openRecording(discoverRequestTrack(track))}>Find in Library</button>]})),
    ])} /> : matches.map(song => {
      const local = song.library ?? [];
      const count = song.recordings.length + local.length;
      const evidence = [...new Set(Object.values(song.metadataEvidence ?? {}).map(item =>
        ({ reviewed: 'Reviewed', 'release-context': 'Release', 'artist-fallback': 'Artist', 'model-estimate': 'Estimated' })[item.basis] +
        ' · ' + ({ tpv: 'TPV', wikidata: 'Wikidata', acousticbrainz: 'AcousticBrainz', discogs: 'Discogs' })[item.source]))];
      const descriptions = [song.artist, song.releaseYear, ...new Set([...song.genres, ...song.styles, ...song.moods])].filter(value => value !== undefined && value !== '');
      const original = [song.originalBpm === undefined ? undefined : number.format(song.originalBpm) + ' BPM', song.originalKeys?.join(', ')].filter(Boolean);
      const listening = song.popularity;
      const recordingChoices = song.recordings.map(track => ({ track, label: track.title + ' · ' + (track.brandName ?? track.brandCode ?? 'Karaoke Nerds') }));
      const ref = (item: typeof local[number]) => ({versionId:item.id,title:song.title,artist:song.artist});
      const single = count === 1 ? (local.length ? ref(local[0]) : reference(song.recordings[0])) : undefined;
      const interaction = (track: ReturnType<typeof ref> | ReturnType<typeof reference>) => ({
        draggable:true,
        onDragStart:(event:React.DragEvent) => actions?.drag(track,event),
        onContextMenu:(event:React.MouseEvent) => { event.preventDefault(); actions?.menu(track,event); },
      });
      return <article className="track-row discover-song" key={song.id} {...(single && interaction(single))}>
        <div className="discover-song__identity"><strong>{count > 1 ?
          <button type="button" className="host-track-title" title="Choose a recording"
            onContextMenu={event => { event.preventDefault(); event.currentTarget.click(); }} onClick={event => {
            const disclosure = event.currentTarget.closest('article')?.querySelector('details');
            if (disclosure) { disclosure.open = !disclosure.open; disclosure.querySelector('summary')?.focus(); }
          }}>{song.title}</button> : local.length
          ? <HostTrackTitle track={{ versionId: local[0].id, title: song.title, artist: song.artist }} onOpen={openSavedDetails} />
          : openTrackDetails
          ? <HostTrackTitle track={reference(song.recordings[0])}
              onOpen={(_, trigger) => openTrackDetails(discoverRequestTrack(song.recordings[0]), trigger)} />
          : song.title}</strong><small>{descriptions.join(' · ')}</small></div>
        <div className="discover-song__metrics">
          {evidence.length > 0 && <small>{evidence.join(' / ')}</small>}
          {original.length > 0 && <small>Original recording · {original.join(' · ')}</small>}
          {sort === 'listened' && listening && <small title={'ListenBrainz snapshot ' + listening.observedAt.slice(0, 10)}>
            {number.format(listening.listeners)} listeners · {number.format(listening.listens)} listens · ListenBrainz</small>}
          {sort === 'sung' && <small>{number.format(song.performed ?? 0)} completed here in 90 days</small>}
        </div>
        <div className="discover-song__action">{count === 1 && local.length ?
          <button type="button" disabled={busy} onClick={() => openSaved(local[0].id)} title={local[0].label}>Find in Library</button>
          : count === 1 ? <button type="button" disabled={busy} data-discover-video={song.recordings[0].youtubeId}
          onClick={() => openRecording(discoverRequestTrack(song.recordings[0]))}
          title={recordingDetails(song.recordings[0])} aria-label={'Find ' + song.title + ' in Library'}>Find in Library</button> :
          <details className="discover-recordings"><summary>{count} recordings</summary>
            {local.map((item, index) => <button type="button" key={item.id} {...interaction(ref(item))} disabled={busy} onClick={() => openSaved(item.id)}>
              <span>{item.label}</span><small>My library{local.length > 1 ? ' · ' + (index + 1) : ''}</small>
            </button>)}
            {recordingChoices.map(({ label, track }) => {
              const detail = [recordingDetails(track), recordingChoices.filter(choice => choice.label === label).length > 1 ? track.youtubeId : undefined]
                .filter(Boolean).join(' · ');
              return <button key={track.youtubeId} {...interaction(reference(track))} type="button" disabled={busy} data-discover-video={track.youtubeId} aria-label={label} aria-description={detail}
                onClick={() => openRecording(discoverRequestTrack(track))}>
                <span>{label}</span><small>{detail}</small>
              </button>;
            })}</details>}</div>
      </article>;
    })}
    {!matches.length && <p className="empty">No songs match these filters.</p>}
    {page.matches > PAGE_SIZE && <div className="discover-controls" aria-label="Discover pages">
      <button type="button" disabled={pending || page.offset === 0} onClick={() => {
        setView(current => ({ ...current, offset: page.offset - PAGE_SIZE })); panel.current?.scrollIntoView({ block: 'start' });
      }}>Previous</button>
      <span>{number.format(page.offset + 1)}–{number.format(page.offset + matches.length)} of {number.format(page.matches)}</span>
      <button type="button" disabled={pending || page.offset + PAGE_SIZE >= page.matches} onClick={() => {
        setView(current => ({ ...current, offset: page.offset + PAGE_SIZE })); panel.current?.scrollIntoView({ block: 'start' });
      }}>Next</button>
    </div>}
  </section>;
}
