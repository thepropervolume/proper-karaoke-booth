import React, { useEffect, useMemo, useState } from 'react';
import type { CatalogRequestTrack } from '../domain/catalog-request';
import { filterDiscover, type DiscoverFilters, type DiscoverResult, type DiscoverSong } from '../domain/discover';

type Facet = 'genres' | 'styles' | 'moods';
type DiscoverSort = 'title' | 'listened' | 'sung';
const PAGE_SIZE = 24;
const emptyFilters: DiscoverFilters = { genres: [], styles: [], moods: [], unclassified: false };
const noSongs: DiscoverSong[] = [];
const number = new Intl.NumberFormat();

export function DiscoverPanel({ load, allowed, recent, busy, request }: {
  load(): Promise<DiscoverResult>;
  allowed(track: CatalogRequestTrack): boolean;
  recent: ReadonlyMap<string, number>;
  busy: boolean;
  request(track: CatalogRequestTrack): void;
}) {
  const [refresh, setRefresh] = useState(0);
  const [result, setResult] = useState<DiscoverResult | null>(null);
  const [filters, setFilters] = useState(emptyFilters);
  const [sort, setSort] = useState<DiscoverSort>('title');
  const [limit, setLimit] = useState(PAGE_SIZE);
  useEffect(() => {
    let active = true;
    void load().then(value => { if (active) setResult(value); }, () => { if (active) setResult({ status: 'unavailable' }); });
    return () => { active = false; };
  }, [load, refresh]);
  const input = result?.status === 'ready' ? result.snapshot.songs : noSongs;
  const songs = useMemo(() => input.flatMap(song => {
    const recordings = song.recordings.filter(allowed);
    return recordings.length ? [{ ...song, recordings }] : [];
  }), [input, allowed]);
  const vocabulary = useMemo(() => {
    const terms = { genres: new Set<string>(), styles: new Set<string>(), moods: new Set<string>() };
    for (const song of songs) for (const field of ['genres', 'styles', 'moods'] as const)
      for (const label of song[field]) terms[field].add(label);
    return Object.fromEntries(Object.entries(terms).map(([key, values]) => [key, [...values].sort((a, b) => a.localeCompare(b))])) as Record<Facet, string[]>;
  }, [songs]);
  const completed = (song: DiscoverSong) => song.recordings.reduce((count, row) => count + (recent.get(row.youtubeId) ?? 0), 0);
  const matches = filterDiscover(songs, filters).sort((a, b) => {
    const rank = sort === 'listened' ? (b.popularity?.listeners ?? -1) - (a.popularity?.listeners ?? -1) :
      sort === 'sung' ? completed(b) - completed(a) : 0;
    return rank || a.title.localeCompare(b.title) || a.artist.localeCompare(b.artist);
  });
  const changeFilter = (field: Facet, label: string) => {
    setLimit(PAGE_SIZE);
    setFilters(current => ({ ...current, unclassified: false, [field]: current[field].includes(label)
      ? current[field].filter(value => value !== label) : [...current[field], label] }));
  };
  const options = (field: Facet) => <div className="discover-facets">
    {vocabulary[field].map(label => <button key={label} type="button" aria-pressed={filters[field].includes(label)}
      onClick={() => changeFilter(field, label)}>{label}</button>)}
  </div>;
  if (!result) return <p role="status">Loading Discover…</p>;
  if (result.status === 'unavailable') return <div className="discover-empty">
    <p>Discover couldn’t load the published catalog.</p>
    <button type="button" onClick={() => { setResult(null); setRefresh(value => value + 1); }}>Retry</button>
  </div>;
  if (result.status === 'disabled') return <p className="empty">Enable Karaoke Nerds in Sources to use Discover.</p>;
  if (!songs.length) return <p className="empty">No reviewed songs are available to browse yet.</p>;
  return <section className="discover-panel" aria-label="Discover">
    <details open={!filters.genres.length}>
      <summary>Genres{filters.genres.length ? ' · ' + filters.genres.join(', ') : ''}</summary>
      {vocabulary.genres.length ? options('genres') : <p className="muted">No reviewed genre tags yet.</p>}
    </details>
    <details>
      <summary>Style and mood{filters.styles.length + filters.moods.length > 0 ? ' · ' + [...filters.styles, ...filters.moods].join(', ') : ''}</summary>
      <h3>Styles</h3>{vocabulary.styles.length ? options('styles') : <p className="muted">No reviewed styles yet.</p>}
      <h3>Moods</h3>{vocabulary.moods.length ? options('moods') : <p className="muted">No reviewed moods yet.</p>}
    </details>
    <div className="discover-controls">
      <label>Sort <select value={sort} onChange={event => { setSort(event.target.value as DiscoverSort); setLimit(PAGE_SIZE); }}>
        <option value="title">Song title</option><option value="listened">Most listened to</option><option value="sung">Most sung here (90 days)</option>
      </select></label>
      <button type="button" aria-pressed={filters.unclassified} onClick={() => {
        setLimit(PAGE_SIZE); setFilters(current => ({ ...emptyFilters, unclassified: !current.unclassified }));
      }}>Unclassified</button>
      {(filters.unclassified || filters.genres.length + filters.styles.length + filters.moods.length > 0) &&
        <button type="button" onClick={() => { setLimit(PAGE_SIZE); setFilters(emptyFilters); }}>Clear filters</button>}
      <span role="status">{number.format(matches.length)} {matches.length === 1 ? 'song' : 'songs'}</span>
    </div>
    {matches.slice(0, limit).map(song => {
      const descriptions = [song.artist, song.releaseYear, ...song.genres].filter(value => value !== undefined && value !== '');
      const original = [song.originalBpm === undefined ? undefined : number.format(song.originalBpm) + ' BPM', song.originalKeys?.join(', ')].filter(Boolean);
      const listening = song.popularity;
      return <article className="track-row discover-song" key={song.id}>
        <div><strong>{song.title}</strong><small>{descriptions.join(' · ')}</small>
          {original.length > 0 && <small>Original recording · {original.join(' · ')}</small>}
          {sort === 'listened' && listening && <small title={'ListenBrainz snapshot ' + listening.observedAt.slice(0, 10)}>
            {number.format(listening.listeners)} listeners · {number.format(listening.listens)} listens · ListenBrainz</small>}
          {sort === 'sung' && <small>{number.format(completed(song))} completed here in 90 days</small>}
        </div>
        {song.recordings.length === 1 ? <button type="button" disabled={busy} onClick={() => request(song.recordings[0])}
          aria-label={'Queue ' + song.title}>Queue…</button> :
          <details className="discover-recordings"><summary>{song.recordings.length} recordings</summary>
            {song.recordings.map(track => <button key={track.youtubeId} type="button" disabled={busy} onClick={() => request(track)}>
              {track.title} · {track.brandName ?? track.brandCode ?? 'Karaoke Nerds'}</button>)}</details>}
      </article>;
    })}
    {!matches.length && <p className="empty">No songs match these filters.</p>}
    {matches.length > limit && <button type="button" onClick={() => setLimit(count => count + PAGE_SIZE)}>Show more songs</button>}
  </section>;
}
