import type { Version } from '../domain';
import { sourceForVersion } from '../domain/source-visibility';
import type { SourceId } from '../domain/settings';

const kinds = ['screen', 'collection', 'source', 'folder', 'artist', 'genre', 'playlist', 'favorites', 'account', 'imported'] as const;
export type LibraryLink = {
  kind: typeof kinds[number];
  id: string;
  label: string;
  detail?: string;
  count?: number;
  accountKey?: string;
};

export function sameLink(a: LibraryLink | undefined, b: LibraryLink): boolean {
  return a?.kind === b.kind && a.id === b.id && (a.kind !== 'account' || a.accountKey === b.accountKey);
}

/** Persist only navigation identities and labels. Recompute track counts from the live library. */
export function readPins(text: string | null): LibraryLink[] {
  if (!text) return [];
  try {
    const links: unknown = JSON.parse(text);
    if (!Array.isArray(links)) return [];
    const result: LibraryLink[] = [];
    for (const item of links) {
      if (!item || !kinds.includes(item.kind) || typeof item.id !== 'string' || (!item.id && item.kind !== 'folder') ||
          typeof item.label !== 'string' || !item.label.trim()) continue;
      const link: LibraryLink = { kind: item.kind, id: item.id, label: item.label };
      if (item.kind === 'account') {
        if (typeof item.accountKey !== 'string' || !item.accountKey) continue;
        link.accountKey = item.accountKey;
      }
      if (!result.some(existing => sameLink(existing, link))) result.push(link);
    }
    return result;
  } catch { return []; }
}

export function visiblePins(pins: LibraryLink[], accountKey?: string): LibraryLink[] {
  return pins.filter(pin => pin.kind !== 'account' || !!accountKey && accountKey === pin.accountKey);
}

export function acceptsTracks(link: LibraryLink): boolean {
  return ['playlist', 'favorites', 'account', 'imported'].includes(link.kind);
}

export type ArtistSummary = { name: string; count: number; duets: number; sources: Set<SourceId> };
export function artistSummaries(versions: readonly Version[]): ArtistSummary[] {
  const byArtist = new Map<string, ArtistSummary>();
  for (const song of versions) {
    const name = song.artist.trim();
    if (!name || song.removedFromLibrary) continue;
    const row = byArtist.get(name) ?? { name, count: 0, duets: 0, sources: new Set<SourceId>() };
    row.count++;
    if (song.isDuet) row.duets++;
    row.sources.add(sourceForVersion(song));
    byArtist.set(name, row);
  }
  return Array.from(byArtist.values());
}
