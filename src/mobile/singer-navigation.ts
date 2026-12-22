import { useCallback, useEffect, useRef, useState } from 'react';

export type SingerScreen = 'room' | 'library' | 'queue' | 'playlists' | 'profile' | 'playing' | 'playback';
export type SingerDrawer = 'menu' | 'queue';
export type SingerRoute<Sheet> = { tab: SingerScreen; playlist: string | null; sheet: Sheet | null; drawer?: SingerDrawer };
const screens = new Set<SingerScreen>(['room', 'library', 'queue', 'playlists', 'profile', 'playing', 'playback']);
const locationKey = 'tpvSingerNavigation';
const maxEntries = 100;

function currentTab(): SingerScreen {
  const tab = /^#view=([a-z]+)$/.exec(location.hash)?.[1] as SingerScreen | undefined;
  return tab && screens.has(tab) ? tab : 'room';
}

function routeUrl(tab: SingerScreen) {
  // Preserve incoming fragments owned by an invitation or another feature.
  if (location.hash && !location.hash.startsWith('#view=')) return;
  return location.pathname + location.search + (tab === 'room' ? '' : '#view=' + tab);
}

export function useSingerNavigation<Sheet>(initialSheet: () => Sheet | null, kiosk: boolean, onRestore: (route: SingerRoute<Sheet>) => void) {
  const [route, setRoute] = useState<SingerRoute<Sheet>>(() => {
    const sheet = initialSheet();
    return { tab: sheet || kiosk ? 'room' : currentTab(), playlist: null, sheet };
  });
  // Browser history contains only an opaque entry number. Song selections and
  // playlist details are held in memory alongside the active room connection.
  const trail = useRef({
    owner: Math.random().toString(36).slice(2),
    serial: 0,
    active: 0,
    entries: new Map([[0, { route, parent: null as number | null }]]),
  });
  const restore = useRef(onRestore);
  restore.current = onRestore;

  useEffect(() => {
    if (kiosk) return;
    const state = trail.current;
    const stored = history.state?.[locationKey];
    try {
      history.replaceState({ ...history.state, [locationKey]: { owner: state.owner, id: state.active } }, '', routeUrl(route.tab));
    } catch { return; }
    const pop = (event: PopStateEvent) => {
      const entry = event.state?.[locationKey];
      const owned = entry?.owner === state.owner ? state.entries.get(entry.id)?.route : undefined;
      const destination = owned ?? { tab: currentTab(), playlist: null, sheet: null };
      state.active = owned ? entry.id : -1;
      restore.current(destination);
      setRoute(destination);
    };
    window.addEventListener('popstate', pop);
    return () => {
      window.removeEventListener('popstate', pop);
      if (history.state?.[locationKey]?.id === 0 && history.state?.[locationKey]?.owner === state.owner) {
        // The workspace can be hidden behind account onboarding or unmounted.
        // Only restore the baseline marker if the original entry is still active.
        try { history.replaceState({ ...history.state, [locationKey]: stored }, ''); } catch { /* Detached document. */ }
      }
    };
  // Baseline is attached once per workspace mount.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kiosk]);

  const navigate = useCallback((next: SingerRoute<Sheet>, replace = false) => {
    const state = trail.current;
    if (!kiosk) {
      const id = ++state.serial;
      const parent = replace ? state.entries.get(state.active)?.parent ?? null : state.active >= 0 ? state.active : null;
      const entry = { ...history.state, [locationKey]: { owner: state.owner, id } };
      try {
        if (replace) history.replaceState(entry, '', routeUrl(next.tab));
        else history.pushState(entry, '', routeUrl(next.tab));
        state.entries.set(id, { route: next, parent });
        state.active = id;
        if (state.entries.size > maxEntries) {
          const oldest = state.entries.keys().next().value;
          if (oldest !== undefined) state.entries.delete(oldest);
        }
      } catch { /* An embedded reader may restrict programmatic history. */ }
    }
    setRoute(next);
  }, [kiosk]);

  const goBack = useCallback((fallback: SingerRoute<Sheet>, matches?: (route: SingerRoute<Sheet>) => boolean) => {
    const state = trail.current;
    const marker = history.state?.[locationKey];
    const parent = state.entries.get(state.active)?.parent;
    const previous = parent != null ? state.entries.get(parent)?.route : undefined;
    if (!kiosk && previous && (!matches || matches(previous)) &&
      marker?.owner === state.owner && marker.id === state.active) history.back();
    else navigate(fallback, true);
  }, [kiosk, navigate]);

  return { route, navigate, goBack };
}
