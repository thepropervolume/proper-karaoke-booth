import { RESULT_PROVIDER_LABELS, type SongResult } from './unified-song-results';
import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { useNavigationField } from './workspace-history';
import type { CollectionsAction, CollectionsSnapshot } from '../domain/collections';
import type { Singer } from '../domain/index';
import { playlistTracks, type PlaylistAvailability, type PlaylistTrack } from '../domain/playlist-tracks';
import { historyView } from '../domain/history-view';
import { sourceIsVisible } from '../domain/source-visibility';
import type { HistoryExportResult } from '../main/history-export';
import { PlaylistTransferPanel } from './PlaylistTransferPanel';
import { ImportedPlaylists } from './ImportedPlaylists';
import { DesktopSongbookPanel } from './DesktopSongbookPanel';
import './desktop-songbook.css';
import { ShowReportsPanel } from './ShowReportsPanel';
import { DiscoverPanel } from './DiscoverPanel';
import { Tooltip } from './Tooltip';
import { Icon } from './Icon';
import { CollectionTracks, useCollectionNavigation } from './CollectionTracks';
import { ArtistBrowser, PinButton } from './LibraryNavigation';
import { type OpenHostTrack } from './HostTrackTitle';

export type CollectionView = 'queue' | 'playlists' | 'account-songbook' | 'latest' | 'imported' | 'kj' | 'artists' | 'discover' | 'history' | 'reports';
export type CollectionSingerTarget = { view: 'playlists' | 'history'; singerId: string };
const collectionViews = [
  ['playlists', 'Singer Playlists', 'Browse and manage playlists saved for individual singers.'],
  ['account-songbook', 'Account Songbook', 'Open playlists and starred songs from your KaraBooth account.'],
  ['latest', 'Latest Tracks', 'Browse recently added tracks from available sources.'],
  ['imported', 'Imported', 'Organize songs imported from folders and files.'],
  ['kj', 'KJ Picks', 'Curate tracks you recommend for the show.'],
  ['discover', 'Discover', 'Browse songs by genre, style, and mood.'],
  ['artists', 'Artists', 'Browse your saved songs by artist.'],
  ['queue', 'Queue', 'Manage the current singing order.'],
  ['history', 'History', 'See completed and skipped performances.'],
  ['reports', 'Show Reports', 'Review show totals and individual show summaries.'],
] as const;

const playlistTrackStatus: Record<Exclude<PlaylistTrack['status'], 'available'>, string> = {
  removed: 'Removed from the library',
  'missing-file': 'Source file missing',
  'missing-recording': 'Recording no longer in the library',
  'source-unavailable': 'Source unavailable',
  superseded: 'Newer recording available in the library',
  hidden: 'Hidden by library or show settings',
};

type Props = {
  queue?: React.ReactNode;
  view: CollectionView;
  singerTarget?: CollectionSingerTarget;
  setView(view: CollectionView): void;
  data: CollectionsSnapshot;
  latest: readonly { song: SongResult; date: string }[];
  latestLoading: boolean;
  latestError: string;
  onLatestVisibility(open: boolean): void;
  loadMoreLatest?: () => void;
  findLatestTrack(song: SongResult): void;
  singers: Singer[];
  playlistAvailability: PlaylistAvailability;
  selectedVersionId: string;
  busy: boolean;
  mutate: (action: CollectionsAction) => Promise<boolean>;
  refreshCollections: () => Promise<void>;
  selectVersion: (versionId: string) => void;
  onOpenTrack?: OpenHostTrack;
  discover: Omit<React.ComponentProps<typeof DiscoverPanel>, 'busy'>;
  accountSongbook: Omit<React.ComponentProps<typeof DesktopSongbookPanel>, 'busy'>;
};

/** Host-managed lists are tied to local singer IDs. No account or sharing is implied. */
export function CollectionsPanel({ queue, view, singerTarget, setView, data, latest, latestLoading, latestError, onLatestVisibility, loadMoreLatest, findLatestTrack, singers, playlistAvailability, selectedVersionId, busy, mutate, refreshCollections, selectVersion, onOpenTrack, accountSongbook, discover }: Props) {
  const navigation = useCollectionNavigation();
  const versions = playlistAvailability.availableVersions;
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    onLatestVisibility(view === 'latest');
    return () => onLatestVisibility(false);
  }, [view, onLatestVisibility]);
  const latestGroups = useMemo(() => {
    const groups = new Map<SongResult['resultProvider'], typeof latest[number][]>();
    for (const track of latest) {
      const provider = track.song.resultProvider, group = groups.get(provider);
      if (group) group.push(track);
      else groups.set(provider, [track]);
    }
    return groups;
  }, [latest]);
  const [playlistId, setPlaylistId] = useNavigationField('playlistId', '');
  const [playlistSearch, setPlaylistSearch] = useNavigationField('playlistSearch', '');
  const [playlistSinger, setPlaylistSinger] = useNavigationField('playlistSinger', singerTarget?.view === 'playlists' ? singerTarget.singerId : '');
  const [ownerId, setOwnerId] = useState('');
  const [name, setName] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const [createSaving, setCreateSaving] = useState(false);
  const [createError, setCreateError] = useState('');
  const [createMessage, setCreateMessage] = useState('');
  const createPanelId = useId();
  const createButton = useRef<HTMLButtonElement>(null);
  const playlistHeading = useRef<HTMLHeadingElement>(null);
  const pendingPlaylistFocus = useRef('');
  const eligibleSingers = singers.filter(singer => !singer.archived);
  const owner = eligibleSingers.find(singer => singer.id === ownerId);
  const [artist, setArtist] = useNavigationField('artist', '');
  const [historySinger, setHistorySinger] = useNavigationField('historySinger', singerTarget?.view === 'history' ? singerTarget.singerId : '');
  const [historySearch, setHistorySearch] = useNavigationField('historySearch', '');
  const [exportBusy, setExportBusy] = useState(false);
  const [exportCleanup, setExportCleanup] = useState(false);
  const [exportMessage, setExportMessage] = useState('');
  const currentPlaylistId = view === 'kj' ? 'kj-picks' : playlistId;
  useEffect(() => { if (singerTarget) heading.current?.focus(); }, [singerTarget]);
  const playlist = data.playlists.find(p => p.id === currentPlaylistId && (view === 'kj' || !playlistSinger || p.singerId === playlistSinger));
  useEffect(() => {
    if (view !== 'playlists' || !playlist || playlist.id !== pendingPlaylistFocus.current) return;
    pendingPlaylistFocus.current = '';
    playlistHeading.current?.focus({ preventScroll: true });
    playlistHeading.current?.scrollIntoView({ block: 'start' });
  }, [playlist, view]);
  const tracks = playlist && (view === 'playlists' || view === 'kj')
    ? playlistTracks(data.items.filter(item => item.playlistId === playlist.id), data.history, playlistAvailability) : [];
  const canAddSelected = versions.some(version => version.id === selectedVersionId &&
    !playlistAvailability.missingMedia.has(version.id) && sourceIsVisible(version, playlistAvailability.sourceVisibility));
  const searchTerm = playlistSearch.trim().toLocaleLowerCase();
  const matchesPlaylist = (name: string, singer: string) => `${name} ${singer}`.toLocaleLowerCase().includes(searchTerm);
  const playlists = data.playlists.filter(p => p.id !== 'kj-picks' && (!playlistSinger || p.singerId === playlistSinger)).map(p => ({ playlist: p,
    singer: !p.singerId ? 'This show' : singers.find(s => s.id === p.singerId)?.name ?? 'Unknown singer',
    count: data.items.filter(item => item.playlistId === p.id).length,
  })).filter(({ playlist: item, singer }) => matchesPlaylist(item.name, singer))
    .sort((a, b) => a.playlist.name.localeCompare(b.playlist.name) || a.singer.localeCompare(b.singer));
  const history = useMemo(() => view === 'history' ? historyView(data.history, historySearch, historySinger) : [], [view, data.history, historySearch, historySinger]);
  const applyExportResult = (result: HistoryExportResult) => {
    setExportCleanup(result.status === 'cleanup-needed');
    switch (result.status) {
      case 'saved': setExportMessage(`Exported ${result.count} ${result.count === 1 ? 'performance' : 'performances'} to CSV.`); break;
      case 'cleanup-needed': setExportMessage(result.published ? 'CSV saved, but temporary export cleanup needs attention.' : 'CSV not saved; temporary export cleanup needs attention.'); break;
      case 'already-exists': setExportMessage('That file already exists. Choose a new filename; existing files are never replaced.'); break;
      case 'no-results': setExportMessage('No performances match the current search and singer filter.'); break;
      case 'cancelled': setExportMessage(''); break;
      case 'busy': setExportMessage('Another history export is in progress.'); break;
      default: setExportMessage('Could not export history. Check the destination, free space and hard-link support, then choose a new filename.');
    }
  };
  useEffect(() => {
    if (view !== 'history') return;
    let alive = true;
    void window.tpv.historyExportStatus().then(status => {
      if (alive && status.cleanupNeeded) applyExportResult({ status: 'cleanup-needed', published: status.published });
    }).catch(() => { if (alive) setExportMessage('Could not check the history export status.'); });
    return () => { alive = false; };
  }, [view]);
  const exportHistory = async () => {
    if (exportBusy) return;
    setExportBusy(true); setExportMessage('');
    try { applyExportResult(await window.tpv.exportHistory({ query: historySearch, singerId: historySinger })); }
    catch { setExportMessage('Could not export history. Please try again.'); }
    finally { setExportBusy(false); }
  };
  const retryExportCleanup = async () => {
    if (exportBusy) return;
    setExportBusy(true);
    try { applyExportResult(await window.tpv.retryHistoryExportCleanup()); }
    catch { setExportMessage('Could not complete history export cleanup. Please try again.'); }
    finally { setExportBusy(false); }
  };
  const closeCreate = () => {
    setCreateOpen(false);
    createButton.current?.focus();
  };
  const toggleCreate = () => {
    if (createOpen) { closeCreate(); return; }
    setOwnerId(eligibleSingers.find(singer => singer.id === playlistSinger)?.id ?? '');
    setName('');
    setCreateError('');
    setCreateMessage('');
    setCreateOpen(true);
  };
  const make = async (event: React.FormEvent) => {
    event.preventDefault();
    const playlistName = name.trim();
    if (busy || createSaving || !owner || !playlistName) return;
    setCreateSaving(true);
    setCreateError('');
    const id = crypto.randomUUID();
    try {
      if (!await mutate({ type: 'create', id, name: playlistName, singerId: owner.id })) {
        setCreateError('Could not create the playlist. Try again.');
        return;
      }
      pendingPlaylistFocus.current = id;
      setPlaylistId(id);
      if (playlistSinger) setPlaylistSinger(owner.id);
      if (!matchesPlaylist(playlistName, owner.name)) setPlaylistSearch('');
      setCreateOpen(false);
      setCreateMessage('Playlist created.');
    } finally {
      setCreateSaving(false);
    }
  };
  return <section aria-label="Library collections">
    <div className="section-heading collections-heading">
      <h2 ref={heading} tabIndex={-1}>Collections</h2>
      <Tooltip placement="right" text="Update Discover tags and match them to your library.">
        <button type="button" className="icon-button" aria-label="Refresh Discover Metadata"
          aria-busy={discover.refreshing} aria-disabled={busy || discover.refreshing}
          onClick={() => { if (!busy && !discover.refreshing) discover.refreshMetadata(); }}>
          {discover.refreshing ? <span className="spinner" aria-hidden="true" /> : <Icon name="refresh" />}
        </button>
      </Tooltip>
      {navigation && <PinButton navigation={navigation} link={{ kind: 'collection', id: view, label: collectionViews.find(row => row[0] === view)![1] }} />}
    </div>
    <nav className="collections-nav" aria-label="Collection views">
      {collectionViews.map(([id, label, hint]) => <Tooltip key={id} text={hint} hoverOnly>
        <button type="button" aria-label={label} aria-pressed={view === id} onClick={() => setView(id)}>
          {id === 'latest' ? <>Latest<span className="collection-long-label"> Tracks</span></> :
            id === 'reports' ? <><span className="collection-long-label">Show </span>Reports</> : label}
        </button>
      </Tooltip>)}
    </nav>
    {view === 'queue' && queue}
    {view === 'account-songbook' && <DesktopSongbookPanel {...accountSongbook} busy={busy} />}
    {view === 'latest' && <section aria-label="Latest Tracks">
      {latestLoading && <p role="status">Checking recent tracks…</p>}
      {latestError && <p role="alert">{latestError}</p>}
      {!latestLoading && !latest.length && <p className="empty">No new tracks found.</p>}
      {[...latestGroups].map(([provider, tracks]) => <section key={provider} aria-label={RESULT_PROVIDER_LABELS[provider]}>
        <h3>{RESULT_PROVIDER_LABELS[provider]}</h3>
        <CollectionTracks entries={tracks.map(({ song }) => ({
          key: song.id, result: song, title: song.title, artist: song.artist,
          cells: [<button key="find" type="button" onClick={() => findLatestTrack(song)} aria-label={`Find ${song.title} in Song Library`}>Find in Library</button>],
        }))} columns={[{label: 'Library', width: 130}]} />
      </section>)}
      {loadMoreLatest && <button type="button" disabled={latestLoading} onClick={loadMoreLatest}>More Karaoke Nerds Tracks</button>}
    </section>}
    {view === 'imported' && <ImportedPlaylists data={data.imported} versions={versions} busy={busy} mutate={mutate} selectVersion={selectVersion} onOpenTrack={onOpenTrack} />}
    {(view === 'playlists' || view === 'kj') && <>
      <PlaylistTransferPanel onOpenTrack={onOpenTrack} bridge={window.tpv} busy={busy} selected={playlist?.id} singers={singers} leadingAction={view === 'playlists' &&
        <button type="button" className="primary new-playlist-button" ref={createButton}
          aria-expanded={createOpen} aria-controls={createPanelId} disabled={!eligibleSingers.length || createSaving} onClick={toggleCreate}>
          <span aria-hidden="true">+</span> New Playlist
        </button>} onImported={async id => {
        await refreshCollections();
        setView(id === 'kj-picks' ? 'kj' : 'playlists');
        setPlaylistId(id);
        setPlaylistSearch('');
        setPlaylistSinger('');
      }} />
      {view === 'playlists' && <>
        {!eligibleSingers.length && <p className="muted">Add a singer before creating a playlist.</p>}
        {createMessage && <p role="status">{createMessage}</p>}
        <div id={createPanelId} hidden={!createOpen}>
          {createOpen && <form className="playlist-create" aria-label="New playlist" onSubmit={make}
            onKeyDown={event => {
              if (event.key !== 'Escape' || createSaving) return;
              event.preventDefault();
              event.stopPropagation();
              closeCreate();
            }}>
            <div className="playlist-create__fields">
              <label>Singer<select required autoFocus={!owner} value={owner?.id ?? ''} disabled={createSaving}
                onChange={event => setOwnerId(event.target.value)}>
                <option value="">Choose a singer</option>
                {eligibleSingers.map(singer => <option value={singer.id} key={singer.id}>{singer.name}</option>)}
              </select></label>
              <label>Playlist name<input required autoFocus={!!owner} value={name} disabled={createSaving}
                onChange={event => setName(event.target.value)} maxLength={100} /></label>
            </div>
            {createError && <p role="alert">{createError}</p>}
            <div className="playlist-create__actions">
              <button className="primary" type="submit" disabled={busy || createSaving || !owner || !name.trim()}>
                {createSaving ? 'Creating…' : 'Create playlist'}
              </button>
              <button type="button" disabled={createSaving} onClick={closeCreate}>Cancel</button>
            </div>
          </form>}
        </div>
      </>}
      {view === 'playlists' ? <div className="playlist-browser">
        <label>Filter by singer<select value={playlistSinger} onChange={event => { setPlaylistSinger(event.target.value); setPlaylistId(''); }}>
          <option value="">All singers</option>{singers.map(singer => <option value={singer.id} key={singer.id}>{singer.name}</option>)}
        </select></label>
        <label>Find a playlist<input type="search" value={playlistSearch} onChange={e => setPlaylistSearch(e.target.value)} placeholder="Playlist or singer" /></label>
        {playlists.length > 0 && <ul className="playlist-browser__list" aria-label="Singer playlists">{playlists.map(({ playlist: item, singer, count }) =>
          <li key={item.id}>
            <button type="button" className="playlist-browser__item" aria-pressed={playlistId === item.id} onClick={() => {
              if (playlistId === item.id) {
                playlistHeading.current?.focus({ preventScroll: true });
                playlistHeading.current?.scrollIntoView({ block: 'start' });
                return;
              }
              pendingPlaylistFocus.current = item.id;
              setPlaylistId(item.id);
            }}>
              <Icon name="playlist" />
              <span className="playlist-browser__title"><strong>{item.name}</strong><small>{singer}</small></span>
              <small className="playlist-browser__count">{count} {count === 1 ? 'song' : 'songs'}</small>
            </button>
          </li>)}</ul>}
        {!playlists.length && <p className="empty">{playlistSearch.trim() ? 'No playlists match.' : playlistSinger ? 'No playlists for this singer yet.' : 'No singer playlists yet.'}</p>}
        {playlist && <h3 ref={playlistHeading} tabIndex={-1}>{playlist.name}</h3>}
      </div> : <h3>KJ Picks</h3>}
      <p className="muted">Select a song in the library to add it here.</p>
      <button disabled={busy || !playlist || !canAddSelected} onClick={() => void mutate({ type: 'add', playlistId: currentPlaylistId, versionId: selectedVersionId })}>Add selected song</button>
      {playlist && navigation && <PinButton navigation={navigation} link={{kind:'playlist', id:playlist.id, label:playlist.name}} />}
      <CollectionTracks columns={[{ label: 'Playlist actions', width: 285 }]} entries={tracks.map((track, index) => ({
        key: track.id, versionId: track.id, title: track.title || 'Unavailable track', artist: track.artist, readOnly: track.status !== 'available',
        cells: [<React.Fragment key="actions">
          {track.status !== 'available' ? playlistTrackStatus[track.status] :
            <button type="button" onClick={() => selectVersion(track.id)}>Select</button>}
          <button type="button" disabled={busy} onClick={() => void mutate({ type: 'remove', playlistId: currentPlaylistId, versionId: track.id })}
            aria-label={`Remove ${track.title || `saved track ${index + 1}`} from ${playlist?.name ?? 'playlist'}`}>Remove</button>
        </React.Fragment>],
      }))} />
      {playlist && !tracks.length && <p className="empty">This playlist is empty.</p>}
    </>}
    {view === 'artists' && navigation && <>
      <ArtistBrowser navigation={navigation} versions={versions} artist={artist} onSelect={setArtist} />
      {artist && <CollectionTracks key={artist} entries={versions.filter(v => v.artist.trim() === artist).map(v => ({
        key: v.id, versionId: v.id, title: v.title, artist: v.artist,
      }))} />}
    </>}
    {view === 'discover' && <DiscoverPanel {...discover} busy={busy} />}
    {view === 'reports' && <ShowReportsPanel bridge={window.tpv.showReports} history={data.history} />}
    {view === 'history' && <><p className="muted">Shows completed and skipped performances recorded since history became available; earlier performances are not included.</p>
      <div className="history-filters">
      <label>Search history<input type="search" value={historySearch} maxLength={200} placeholder="Singer, artist or title" onChange={e => setHistorySearch(e.target.value)} /></label>
      <label>Filter by singer<select value={historySinger} onChange={e => setHistorySinger(e.target.value)}><option value="">All singers</option>{singers.map(s => <option value={s.id} key={s.id}>{s.name}</option>)}</select></label>
      </div>
      <p className="muted">Export the matching saved history to a new CSV file. Formula-like text is prefixed with an apostrophe to reduce spreadsheet risk; saving or reopening it may remove that protection.</p>
      <button type="button" onClick={() => void exportHistory()} disabled={busy || exportBusy || exportCleanup || !history.length}>Export matching history…</button>
      {exportCleanup && <button type="button" onClick={() => void retryExportCleanup()} disabled={exportBusy}>Retry export cleanup</button>}
      {exportMessage && <p role="status">{exportMessage}</p>}
      <CollectionTracks columns={[{label:'Singer',width:120},{label:'Performed',width:186},{label:'Outcome',width:100}]}
        entries={history.map(item => ({ key:item.generationId, versionId:item.versionId, title:item.title, artist:item.artist,
          cells:[item.singer || 'Unassigned', new Date(item.at).toLocaleString(), item.outcome] }))} />
      {!history.length && <p className="empty">{data.history.length ? 'No performances match the current search and singer filter.' : 'No completed or skipped performances yet.'}</p>}
    </>}
  </section>;
}
