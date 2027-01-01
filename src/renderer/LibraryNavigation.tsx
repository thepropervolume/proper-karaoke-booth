import React, { useMemo, useState } from 'react';
import type { SourceId } from '../domain/settings';
import { Icon, type IconName } from './Icon';
import { PinButton } from './PinButton';
import { useNavigationField } from './workspace-history';
import { acceptsTracks, readPins, sameLink, visiblePins, type LibraryLink } from './library-pins';
import { RESULT_PROVIDER_COLORS, RESULT_PROVIDER_INK, RESULT_PROVIDER_LABELS } from './unified-song-results';
import './library-navigation.css';

export { PinButton };
export type { LibraryLink } from './library-pins';
export { ArtistBrowser } from './ArtistBrowser';
export type LibraryNavigation = ReturnType<typeof useLibraryPins>;

function stored(key: string) {
  try { return readPins(localStorage.getItem(key)); } catch { return []; }
}

export function useLibraryPins(scope: string, onOpen: (link: LibraryLink) => void, accountScope?: string) {
  const key = 'karabooth.library-pins.v1.' + scope;
  const [saved, setSaved] = useState(() => ({ key, items: stored(key) }));
  const [temporary, setTemporary] = useState(false);
  // Never render a previous show's destinations while switching profiles.
  const items = useMemo(() => saved.key === key ? saved.items : stored(key), [key, saved]);
  const pins = useMemo(() => visiblePins(items, accountScope), [items, accountScope]);
  const scoped = (link: LibraryLink) => link.kind === 'account' ? { ...link, accountKey: link.accountKey ?? accountScope } : link;
  const isPinned = (link: LibraryLink) => pins.some(pin => sameLink(pin, scoped(link)));
  const togglePin = (link: LibraryLink) => {
    const target = scoped(link);
    if (target.kind === 'account' && (!accountScope || target.accountKey !== accountScope)) return;
    const changed = isPinned(target) ? items.filter(pin => !sameLink(pin, target)) : [...items, target];
    const next = readPins(JSON.stringify(changed));
    setSaved({ key, items: next });
    try {
      localStorage.setItem(key, JSON.stringify(next));
      setTemporary(false);
    } catch { setTemporary(true); }
  };
  return { pins, isPinned, togglePin, onOpen, temporary };
}

const linkIcons: Record<LibraryLink['kind'], IconName> = {
  collection: 'library', source: 'globe', screen: 'display', folder: 'folder', artist: 'singers', genre: 'bumper',
  playlist: 'playlist', account: 'account', imported: 'folder', favorites: 'playlist',
};
const shortcuts: LibraryLink[] = [
  { kind: 'collection', id: 'history', label: 'History' },
  { kind: 'collection', id: 'queue', label: 'Queue' },
  { kind: 'collection', id: 'latest', label: 'Latest Tracks' },
  { kind: 'collection', id: 'artists', label: 'Artists' },
];

function LinkIcon({ link }: { link: LibraryLink }) {
  if (link.kind === 'source' && Object.hasOwn(RESULT_PROVIDER_COLORS, link.id)) {
    return <span className="library-pin-source" style={{ background: RESULT_PROVIDER_COLORS[link.id as SourceId] }} aria-hidden="true" />;
  }
  if (link.kind === 'collection' && link.id === 'history') return <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeWidth="2">
    <path d="M3 10a9 9 0 1 1 2 8 M3 4v6h6 M12 7v5l3 2" />
  </svg>;
  if (link.kind === 'collection' && link.id === 'artists') return <Icon name="singers" />;
  if (link.kind === 'collection' && link.id === 'queue') return <Icon name="playlist" />;
  return <Icon name={linkIcons[link.kind]} />;
}

// A drag carries a disposable handle. Song IDs stay inside this renderer, and
// arbitrary text, files and foreign windows cannot initiate a playlist write.
const dragFormat = 'application/x-karabooth-host-tracks';
let activeDrag: { nonce: string; ids: string[] } | undefined;
export function startTrackDrag(event: React.DragEvent, ids: readonly string[]) {
  if (!ids.length) { event.preventDefault(); return; }
  const nonce = crypto.randomUUID();
  activeDrag = { nonce, ids: Array.from(new Set(ids)) };
  event.dataTransfer.setData(dragFormat, nonce);
  event.dataTransfer.effectAllowed = 'copyMove';
  event.currentTarget.addEventListener('dragend', () => {
    if (activeDrag?.nonce === nonce) activeDrag = undefined;
  }, { once: true });
}

export function PinnedLibrary({ navigation, active, onDropTracks }: {
  navigation: LibraryNavigation; active?: LibraryLink; onDropTracks: (link: LibraryLink, ids: string[]) => void;
}) {
  const [target, setTarget] = useState<LibraryLink>();
  if (!navigation.pins.length) return null;
  return <div className="library-pins" role="group" aria-label="Pinned" tabIndex={0}
    onFocus={event => event.target.closest('.library-pin-row')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })}>
    <div className="eyebrow">Pinned</div>
    {navigation.pins.map(link => {
      const droppable = acceptsTracks(link);
      const selected = sameLink(active, link);
      const highlighted = sameLink(target, link);
      const action = (link.kind === 'imported' ? 'Move to ' : 'Add to ') + link.label;
      return <div className="library-pin-row" key={link.kind + ':' + link.id} data-drop={highlighted || undefined}
        onDragOver={event => {
          if (!droppable || !activeDrag || !event.dataTransfer.types.includes(dragFormat)) return;
          event.preventDefault();
          event.dataTransfer.dropEffect = link.kind === 'imported' ? 'move' : 'copy';
          setTarget(link);
        }}
        onDragLeave={event => {
          if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setTarget(undefined);
        }}
        onDrop={event => {
          event.preventDefault();
          setTarget(undefined);
          if (!droppable || !activeDrag || event.dataTransfer.getData(dragFormat) !== activeDrag.nonce) return;
          const { ids } = activeDrag;
          activeDrag = undefined;
          onDropTracks(link, ids);
        }}>
        <button type="button" className={'nav-item' + (selected ? ' active' : '')} title={droppable ? 'Drop tracks · ' + action : link.label} aria-current={selected ? 'page' : undefined}
          onClick={() => navigation.onOpen(link)}><LinkIcon link={link} /><span>{highlighted ? action : link.label}</span></button>
        <PinButton navigation={navigation} link={link} onUnpin={button => {
          const row = button.closest('.library-pin-row');
          const next = row?.nextElementSibling?.querySelector<HTMLButtonElement>('.nav-item') ??
            row?.previousElementSibling?.querySelector<HTMLButtonElement>('.nav-item') ??
            row?.closest('.sidebar')?.querySelector<HTMLButtonElement>('.sidebar__workspace .nav-item');
          next?.focus();
        }} />
      </div>;
    })}
    {navigation.temporary && <small role="status">Pins are available for this session only.</small>}
  </div>;
}

function HomeSection({ title, links, navigation, active, empty }: {
  title: string; links: readonly LibraryLink[]; navigation: LibraryNavigation; active?: LibraryLink; empty?: string;
}) {
  const [limit, setLimit] = useNavigationField('libraryHome' + title + 'Limit', 8);
  return <section className="library-home-group" aria-label={title}>
    <h3>{title}{links.length > 0 && <span>{links.length.toLocaleString()}</span>}</h3>
    {!links.length && <p className="muted">{empty}</p>}
    <div className="library-home-items">
      {links.slice(0, limit).map(link => {
        const provider = link.kind === 'source' ? link.id as SourceId : undefined;
        return <div className="library-home-item" key={link.kind + ':' + link.id}>
          <button type="button" className="library-home-open" title={provider ? 'Latest tracks from ' + link.label : link.label}
            aria-current={sameLink(active, link) ? 'page' : undefined} onClick={() => navigation.onOpen(link)}>
            {provider ? <span className="library-home-source" data-provider={provider}
              style={{ background: RESULT_PROVIDER_COLORS[provider], color: RESULT_PROVIDER_INK[provider] }}>{link.label}</span>
              : <><LinkIcon link={link} /><span className="library-home-name">{link.label}{link.detail && <small>{link.detail}</small>}</span></>}
            {link.count != null && <small>{link.count.toLocaleString()}</small>}
          </button>
          <PinButton navigation={navigation} link={link} />
        </div>;
      })}
    </div>
    {links.length > limit && <button type="button" className="link" onClick={() => setLimit(limit + 32)}>Show more {title.toLowerCase()}</button>}
  </section>;
}

export function LibraryHome({ sources, folders, playlists, genres, navigation, active }: {
  sources: readonly SourceId[]; folders: readonly LibraryLink[]; playlists: readonly LibraryLink[];
  genres: readonly LibraryLink[]; navigation: LibraryNavigation; active?: LibraryLink;
}) {
  const props = { navigation, active };
  return <div className="library-home" role="region" aria-label="Browse song library" tabIndex={0}>
    <HomeSection {...props} title="Latest tracks by source" links={sources.map(id => ({ kind: 'source', id, label: RESULT_PROVIDER_LABELS[id] }))}
      empty="Enable a source to browse its latest tracks." />
    <HomeSection {...props} title="Collections" links={shortcuts} />
    <HomeSection {...props} title="Folders" links={folders.map(link => !link.id ? { ...link, label: 'Other files' } : link)} empty="Add a folder in Sources to browse its tracks." />
    <HomeSection {...props} title="Playlists" links={playlists} empty="Create a playlist in Collections." />
    <HomeSection {...props} title="Genres" links={genres} empty="Refresh Discover in Collections to update genres." />
  </div>;
}
