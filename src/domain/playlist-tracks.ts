import type { HistoryEntry, PlaylistItem } from './collections';
import { versionAllowedByShowPolicy, type ShowState, type Version } from './index';
import type { SourceVisibility } from './settings';
import type { SongBlacklistMatcher } from './song-blacklist';
import { sourceIsVisible } from './source-visibility';

type PlaylistTrackStatus = 'available' | 'removed' | 'missing-file' | 'missing-recording' | 'source-unavailable' | 'superseded' | 'hidden';
export type PlaylistTrack = { id: string; title?: string; artist?: string; status: PlaylistTrackStatus };

export type PlaylistAvailability = {
  show: Pick<ShowState, 'versions' | 'policy'>;
  availableVersions: Version[];
  missingMedia: ReadonlySet<string>;
  superseded?: ReadonlySet<string>;
  blacklist: SongBlacklistMatcher;
  sourceVisibility: SourceVisibility;
};

/** Keep the saved reference even when the library no longer returns a playable row. */
export function playlistTracks(items: readonly PlaylistItem[], history: readonly HistoryEntry[], availability: PlaylistAvailability): PlaylistTrack[] {
  const { show, availableVersions, missingMedia, blacklist, sourceVisibility } = availability;
  const savedIds = new Set(items.map(item => item.versionId));
  const versions = new Map(show.versions.filter(version => savedIds.has(version.id)).map(version => [version.id, version]));
  const availableIds = new Set(availableVersions.filter(version => savedIds.has(version.id)).map(version => version.id));
  const historical = new Map<string, HistoryEntry>();
  for (const entry of history) {
    if (!savedIds.has(entry.versionId) || versions.has(entry.versionId)) continue;
    const previous = historical.get(entry.versionId);
    if (!previous || entry.at > previous.at) historical.set(entry.versionId, entry);
  }

  return items.map(({ versionId: id }) => {
    const version = versions.get(id);
    const metadata = version ?? historical.get(id);
    if (!versionAllowedByShowPolicy(show.policy, { id, rating: version?.rating ?? 'unrated' }) ||
        (metadata && blacklist.isBlocked(metadata)) ||
        (version && !sourceIsVisible(version, sourceVisibility))) return { id, status: 'hidden' };
    if (!version) return { id, title: metadata?.title, artist: metadata?.artist, status: 'missing-recording' };
    const status = version.removedFromLibrary ? 'removed' : availability.superseded?.has(id) ? 'superseded'
      : missingMedia.has(id) ? 'missing-file' : availableIds.has(id) ? 'available' : 'source-unavailable';
    return { id, title: version.title, artist: version.artist, status };
  });
}
