import { useEffect, useState } from 'react';
import { EMPTY_SONGBOOK, parseSingerSongbook, scrubLegacySpotifyField } from '../domain/singer-songbook';
import { applySongbookOperation, type SongbookOperation } from './songbook-operations';

const key = 'tpv-guest-songbook-extras-v1';
function load() {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(key) ?? 'null');
    const scrubbed = scrubLegacySpotifyField(stored);
    if (scrubbed !== stored) localStorage.setItem(key, JSON.stringify(scrubbed));
    return parseSingerSongbook(scrubbed) ?? structuredClone(EMPTY_SONGBOOK);
  }
  catch { return structuredClone(EMPTY_SONGBOOK); }
}

/** Guests keep their private extras on this device; account data stays in the scoped cloud cache. */
export function useGuestSongbook() {
  const [data, setData] = useState(load);
  useEffect(() => {
    const sync = (event: StorageEvent) => { if (event.key === key || event.key === null) setData(load()); };
    window.addEventListener('storage', sync);
    return () => window.removeEventListener('storage', sync);
  }, []);
  async function apply(operation: SongbookOperation) {
    const next = applySongbookOperation(load(), operation, '');
    localStorage.setItem(key, JSON.stringify(next));
    setData(next);
  }
  return { data, apply };
}
