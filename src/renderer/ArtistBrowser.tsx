import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Version } from '../domain';
import { PinButton } from './PinButton';
import { useNavigationField } from './workspace-history';
import type { LibraryNavigation } from './LibraryNavigation';
import { artistSummaries, type ArtistSummary, type LibraryLink } from './library-pins';
import { RESULT_PROVIDER_LABELS } from './unified-song-results';

const pageSize = 40;
const artistLink = (name: string): LibraryLink => ({ kind: 'artist', id: name, label: name });
const trackCount = (count: number) => count.toLocaleString() + (count === 1 ? ' track' : ' tracks');

type MenuState = { name: string; x: number; y: number; trigger: HTMLButtonElement };
function ArtistActions({ menu, navigation, onSelect, onClose }: {
  menu: MenuState; navigation: LibraryNavigation; onSelect(name: string): void; onClose(): void;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const link = artistLink(menu.name);
  const dismiss = () => { onClose(); menu.trigger.focus({ preventScroll: true }); };
  useLayoutEffect(() => {
    const node = panel.current!;
    const box = node.getBoundingClientRect();
    node.style.left = Math.max(8, Math.min(menu.x, window.innerWidth - box.width - 8)) + 'px';
    node.style.top = Math.max(8, Math.min(menu.y, window.innerHeight - box.height - 8)) + 'px';
    node.querySelector('button')?.focus({ preventScroll: true });
  }, [menu]);
  useEffect(() => {
    const outside = (event: Event) => {
      if (!(event.target instanceof Node) || !panel.current?.contains(event.target)) onClose();
    };
    window.addEventListener('pointerdown', outside, true);
    window.addEventListener('scroll', outside, true);
    window.addEventListener('resize', outside);
    return () => {
      window.removeEventListener('pointerdown', outside, true);
      window.removeEventListener('scroll', outside, true);
      window.removeEventListener('resize', outside);
    };
  }, [onClose]);
  return createPortal(<div role="menu" className="artist-actions" ref={panel} aria-label={'Actions for ' + menu.name}
    onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) onClose(); }}
    onKeyDown={event => {
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); dismiss(); }
      if (!['Home', 'End', 'ArrowUp', 'ArrowDown'].includes(event.key)) return;
      event.preventDefault(); event.stopPropagation();
      const actions = Array.from(event.currentTarget.querySelectorAll('button'));
      const current = actions.indexOf(document.activeElement as HTMLButtonElement);
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? actions.length - 1 :
        (current + (event.key === 'ArrowUp' ? -1 : 1) + actions.length) % actions.length;
      actions[next]?.focus();
    }}>
    <button type="button" role="menuitem" onClick={() => { onClose(); onSelect(menu.name); }}>View tracks</button>
    <button type="button" role="menuitem" onClick={() => { navigation.togglePin(link); dismiss(); }}>
      {navigation.isPinned(link) ? 'Unpin from sidebar' : 'Pin to sidebar'}
    </button>
  </div>, document.body);
}

function ArtistRow({ row, navigation, onSelect, setMenu, expanded }: {
  row: ArtistSummary; navigation: LibraryNavigation; onSelect(value: string): void; setMenu(value: MenuState): void; expanded: boolean;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  const open = (target?: EventTarget | null, x?: number, y?: number) => {
    const button = target instanceof Element ? target.closest('button') ?? trigger.current! : trigger.current!;
    const box = button.getBoundingClientRect();
    setMenu({ name: row.name, x: x ?? box.left, y: y ?? box.bottom, trigger: button });
  };
  const sources = Array.from(row.sources, source => RESULT_PROVIDER_LABELS[source]).sort().join(', ');
  return <li className="artist-row" onKeyDown={event => {
    if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
      event.preventDefault(); event.stopPropagation(); open(event.target);
    }
  }} onContextMenu={event => {
    event.preventDefault();
    if (event.clientX || event.clientY) open(event.target, event.clientX, event.clientY);
    else open(event.target);
  }}>
    <button type="button" className="artist-open" onClick={() => onSelect(row.name)}>
      <span className="artist-name">{row.name}<small>{sources}{row.duets > 0 && ' · ' + row.duets + (row.duets === 1 ? ' duet' : ' duets')}</small></span>
      <span className="artist-count">{trackCount(row.count)}</span>
    </button>
    <PinButton navigation={navigation} link={artistLink(row.name)} />
    <button type="button" ref={trigger} className="artist-more" aria-label={'Actions for ' + row.name}
      aria-haspopup="menu" aria-expanded={expanded} onClick={() => open()}>•••</button>
  </li>;
}

export function ArtistBrowser({ versions, navigation, artist, onSelect }: {
  versions: readonly Version[]; navigation: LibraryNavigation; artist: string; onSelect(value: string): void;
}) {
  const [search, setSearch] = useNavigationField('artistSearch', '');
  const [sortByCount, setSortByCount] = useNavigationField('artistSortByCount', false);
  const [limit, setLimit] = useNavigationField('artistLimit', pageSize);
  const [menu, setMenu] = useState<MenuState>();
  const summaries = useMemo(() => artistSummaries(versions), [versions]);
  const matches = useMemo(() => {
    const query = search.trim().toLocaleLowerCase();
    const compare = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true }).compare;
    return summaries.filter(row => row.name.toLocaleLowerCase().includes(query))
      .sort((a, b) => (sortByCount ? b.count - a.count : 0) || compare(a.name, b.name));
  }, [summaries, search, sortByCount]);
  if (artist) {
    const count = summaries.find(row => row.name === artist)?.count ?? 0;
    return <div className="artist-heading">
      <button type="button" onClick={() => onSelect('')}>All artists</button>
      <h3>{artist}</h3><PinButton navigation={navigation} link={artistLink(artist)} />
      <small>{trackCount(count)}</small>
    </div>;
  }
  if (!summaries.length) return <p className="empty">No artist metadata is available.</p>;
  return <section aria-label="Artists" className="artist-browser">
    <div className="artist-toolbar">
      <label><span>Find an artist <small role="status">{matches.length.toLocaleString()} {matches.length === 1 ? 'artist' : 'artists'}</small></span>
        <input type="search" aria-label="Find an artist" placeholder="Search artists" value={search}
        onChange={event => { setSearch(event.target.value); setLimit(pageSize); }} /></label>
      <label>Sort by<select value={sortByCount ? 'count' : 'name'} onChange={event => {
        setSortByCount(event.target.value === 'count'); setLimit(pageSize);
      }}><option value="name">Name (A–Z)</option><option value="count">Most tracks</option></select></label>
    </div>
    {!matches.length && <p className="empty">No artists match your search.</p>}
    <ul className="artist-list">
      {matches.slice(0, limit).map(row => <ArtistRow key={row.name} row={row} navigation={navigation}
        onSelect={onSelect} setMenu={setMenu} expanded={menu?.name === row.name} />)}
    </ul>
    {limit < matches.length && <button type="button" onClick={() => setLimit(limit + pageSize)}>Show more artists</button>}
    {menu && <ArtistActions menu={menu} navigation={navigation} onSelect={onSelect} onClose={() => setMenu(undefined)} />}
  </section>;
}
