import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { CatalogRequestTrack } from '../domain/catalog-request';
import { discoverRequestTrack, filterDiscover, type DiscoverFilters, type DiscoverRecording, type DiscoverResult, type DiscoverSong } from '../domain/discover';

type Facet = 'genres' | 'styles' | 'moods';
type DiscoverSort = 'title' | 'listened' | 'sung';
const PAGE_SIZE = 24;
const emptyFilters: DiscoverFilters = { genres: [], styles: [], moods: [], unclassified: false };
export type DiscoverView = { filters: DiscoverFilters; sort: DiscoverSort; limit: number; genresOpen: boolean; detailsOpen: boolean };
export const initialDiscoverView: DiscoverView = { filters: emptyFilters, sort: 'title', limit: PAGE_SIZE, genresOpen: true, detailsOpen: false };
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

export function DiscoverPanel({ load, allowed, recent, busy, openRecording, view, setView, scrollTop, backFocus }: {
  load(): Promise<DiscoverResult>;
  allowed(track: CatalogRequestTrack): boolean;
  recent: ReadonlyMap<string, number>;
  busy: boolean;
  openRecording(track: CatalogRequestTrack): void;
  view: DiscoverView;
  setView: React.Dispatch<React.SetStateAction<DiscoverView>>;
  scrollTop: React.RefObject<number>;
  backFocus: React.RefObject<string | null>;
}) {
  const [refresh, setRefresh] = useState(0);
  const [result, setResult] = useState<DiscoverResult | null>(null);
  const panel = useRef<HTMLElement>(null);
  const { filters, sort, limit, genresOpen, detailsOpen } = view;
  useEffect(() => {
    let active = true;
    void load().then(value => { if (active) setResult(value); }, () => { if (active) setResult({ status: 'unavailable' }); });
    return () => { active = false; };
  }, [load, refresh]);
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
  const input = result?.status === 'ready' ? result.snapshot.songs : noSongs;
  const songs = useMemo(() => input.flatMap(song => {
    const recordings = song.recordings.filter(allowed);
    return recordings.length ? [{ ...song, recordings }] : [];
  }), [input, allowed]);
  const facets = useMemo(() => {
    const terms: Record<Facet, Map<string, number>> = { genres: new Map(), styles: new Map(), moods: new Map() };
    for (const song of songs) for (const field of ['genres', 'styles', 'moods'] as const)
      for (const label of song[field]) terms[field].set(label, (terms[field].get(label) ?? 0) + 1);
    return terms;
  }, [songs]);
  const completed = (song: DiscoverSong) => song.recordings.reduce((count, row) => count + (recent.get(row.youtubeId) ?? 0), 0);
  const matches = filterDiscover(songs, filters).sort((a, b) => {
    const rank = sort === 'listened' ? (b.popularity?.listeners ?? -1) - (a.popularity?.listeners ?? -1) :
      sort === 'sung' ? completed(b) - completed(a) : 0;
    return rank || a.title.localeCompare(b.title) || a.artist.localeCompare(b.artist);
  });
  const changeFilter = (field: Facet, label: string) => {
    setView(current => {
      const previous = current.filters[field];
      const selected = previous.includes(label);
      return { ...current, limit: PAGE_SIZE, ...(field === 'genres' && !previous.length ? { genresOpen: false } : {}),
        filters: { ...current.filters, unclassified: false, [field]: selected ? previous.filter(value => value !== label) : [...previous, label] } };
    });
  };
  const options = (field: Facet) => <div className={'discover-facets' + (field === 'genres' ? ' discover-facets--genres' : '')}>
    {[...facets[field]].sort(field === 'genres' ? (a, b) => b[1] - a[1] || a[0].localeCompare(b[0]) : (a, b) => a[0].localeCompare(b[0]))
      .map(([label, count]) => <button key={label} type="button" aria-pressed={filters[field].includes(label)}
        aria-label={field === 'genres' ? label + ', ' + count + (count === 1 ? ' song' : ' songs') : label} onClick={() => changeFilter(field, label)}>
        <span>{label}</span>{field === 'genres' && <small>{number.format(count)}</small>}</button>)}
  </div>;
  if (!result) return <p role="status">Loading Discover…</p>;
  if (result.status === 'unavailable') return <div className="discover-empty">
    <p>Discover couldn’t load the published catalog.</p>
    <button type="button" onClick={() => { setResult(null); setRefresh(value => value + 1); }}>Retry</button>
  </div>;
  if (result.status === 'disabled') return <p className="empty">Enable Karaoke Nerds in Sources to use Discover.</p>;
  if (!songs.length) return <p className="empty">No reviewed songs are available to browse yet.</p>;
  return <section ref={panel} className="discover-panel" aria-label="Discover">
    <div className="discover-refinements">
      <details open={genresOpen} onToggle={event => {
        const open = event.currentTarget.open;
        setView(current => current.genresOpen === open ? current : { ...current, genresOpen: open });
      }}>
        <summary>Genres</summary>
        {facets.genres.size ? options('genres') : <p className="muted">No reviewed genre tags yet.</p>}
      </details>
      <details open={detailsOpen} onToggle={event => {
        const open = event.currentTarget.open;
        setView(current => current.detailsOpen === open ? current : { ...current, detailsOpen: open });
      }}>
        <summary>Style and mood{filters.styles.length + filters.moods.length > 0 ? ' · ' + [...filters.styles, ...filters.moods].join(', ') : ''}</summary>
        <h3>Styles</h3>{facets.styles.size ? options('styles') : <p className="muted">No reviewed styles yet.</p>}
        <h3>Moods</h3>{facets.moods.size ? options('moods') : <p className="muted">No reviewed moods yet.</p>}
      </details>
      {filters.genres.length > 0 && <div className="discover-chips" aria-label="Selected genres">
        {filters.genres.map(label => <button key={label} type="button" aria-label={'Remove ' + label + ' genre'} onClick={() => changeFilter('genres', label)}>{label} <span aria-hidden="true">×</span></button>)}
      </div>}
    </div>
    <div className="discover-controls">
      <label>Sort <select value={sort} onChange={event => {
        const value = event.target.value as DiscoverSort;
        setView(current => ({ ...current, sort: value, limit: PAGE_SIZE }));
      }}><option value="title">Song title</option><option value="listened">Most listened to</option><option value="sung">Most sung here (90 days)</option></select></label>
      <button type="button" aria-pressed={filters.unclassified} onClick={() => setView(current => ({
        ...current, limit: PAGE_SIZE, genresOpen: false, filters: { ...emptyFilters, unclassified: !current.filters.unclassified },
      }))}>Unclassified</button>
      {(filters.unclassified || filters.genres.length + filters.styles.length + filters.moods.length > 0) &&
        <button type="button" onClick={() => setView(current => ({ ...current, filters: emptyFilters, limit: PAGE_SIZE }))}>Clear filters</button>}
      <span role="status" title="Coverage in this reviewed catalog">{number.format(matches.length)} of {number.format(songs.length)} songs</span>
    </div>
    {matches.slice(0, limit).map(song => {
      const descriptions = [song.artist, song.releaseYear, ...song.genres].filter(value => value !== undefined && value !== '');
      const original = [song.originalBpm === undefined ? undefined : number.format(song.originalBpm) + ' BPM', song.originalKeys?.join(', ')].filter(Boolean);
      const listening = song.popularity;
      const recordingChoices = song.recordings.map(track => ({ track, label: track.title + ' · ' + (track.brandName ?? track.brandCode ?? 'Karaoke Nerds') }));
      return <article className="track-row discover-song" key={song.id}>
        <div className="discover-song__identity"><strong>{song.title}</strong><small>{descriptions.join(' · ')}</small></div>
        <div className="discover-song__metrics">
          {original.length > 0 && <small>Original recording · {original.join(' · ')}</small>}
          {sort === 'listened' && listening && <small title={'ListenBrainz snapshot ' + listening.observedAt.slice(0, 10)}>
            {number.format(listening.listeners)} listeners · {number.format(listening.listens)} listens · ListenBrainz</small>}
          {sort === 'sung' && <small>{number.format(completed(song))} completed here in 90 days</small>}
        </div>
        <div className="discover-song__action">{song.recordings.length === 1 ? <button type="button" disabled={busy} data-discover-video={song.recordings[0].youtubeId}
          onClick={() => openRecording(discoverRequestTrack(song.recordings[0]))}
          title={recordingDetails(song.recordings[0])} aria-label={'Find ' + song.title + ' in Library'}>Find in Library</button> :
          <details className="discover-recordings"><summary>{song.recordings.length} recordings</summary>
            {recordingChoices.map(({ label, track }) => {
              const detail = [recordingDetails(track), recordingChoices.filter(choice => choice.label === label).length > 1 ? track.youtubeId : undefined]
                .filter(Boolean).join(' · ');
              return <button key={track.youtubeId} type="button" disabled={busy} data-discover-video={track.youtubeId} aria-label={label} aria-description={detail}
                onClick={() => openRecording(discoverRequestTrack(track))}>
                <span>{label}</span><small>{detail}</small>
              </button>;
            })}</details>}</div>
      </article>;
    })}
    {!matches.length && <p className="empty">No songs match these filters.</p>}
    {matches.length > limit && <button type="button" onClick={() => setView(current => ({ ...current, limit: current.limit + PAGE_SIZE }))}>Show more songs</button>}
  </section>;
}
