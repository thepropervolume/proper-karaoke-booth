import type { CollectionsSnapshot } from './collections';
import type { ShowState, Version } from './index';
import { libraryDate } from './library-result-fields';
import { capturedMetadataValue } from './metadata';

export const DEFAULT_LATEST_TRACK_DAYS = 30;
export const MAX_LATEST_TRACK_DAYS = 365;
const DAY_MS = 86_400_000;

export function recentTrackRange(days: number, now: number): { from: string; through: string } | null {
  if (!Number.isInteger(days) || days < 1 || days > MAX_LATEST_TRACK_DAYS || !Number.isFinite(now)) return null;
  const today = Math.floor(now / DAY_MS) * DAY_MS;
  return { from: new Date(today - (days - 1) * DAY_MS).toISOString().slice(0, 10), through: new Date(today).toISOString().slice(0, 10) };
}

export function validTrackDate(value: unknown): boolean {
  return value === undefined || libraryDate(value) === value;
}

export function trackReleaseDay(track: Pick<Version, 'releaseDate' | 'metadataFields'>): string | undefined {
  return libraryDate(capturedMetadataValue(track.metadataFields, 'release date')) ?? libraryDate(track.releaseDate);
}

export function recentTrackDay(track: Pick<Version, 'releaseDate' | 'localAddedDate' | 'metadataFields'> & {
  dateAdded?: string; catalogTrack?: unknown; source?: Version['source'];
}, filesystemDay: string | undefined, days: number, now: number): string | undefined {
  if (!days) return;
  const local = !track.source && !track.catalogTrack;
  const providerDate = libraryDate(capturedMetadataValue(track.metadataFields, 'video publication date')) ??
    libraryDate(capturedMetadataValue(track.metadataFields, 'video upload date')) ??
    libraryDate(capturedMetadataValue(track.metadataFields, 'date added')) ?? libraryDate(track.dateAdded);
  const day = trackReleaseDay(track) ?? (local ? libraryDate(track.localAddedDate) ?? libraryDate(filesystemDay) : providerDate);
  if (!day) return;
  const age = Math.floor(now / DAY_MS) - Date.parse(day) / DAY_MS;
  return age >= 0 && age < days ? day : undefined;
}

type LatestTrack = {
  song: Pick<Version, 'title' | 'id' | 'localImportTime' | 'localFileTime'> & { resultProvider: string };
  date: string;
};

// A folder import shares one batch time. Preserve file order within that batch.
export function compareLatestTracks(a: LatestTrack, b: LatestTrack): number {
  return Number(b.song.resultProvider === 'local') - Number(a.song.resultProvider === 'local') ||
    (b.song.localImportTime ?? 0) - (a.song.localImportTime ?? 0) || (b.song.localFileTime ?? 0) - (a.song.localFileTime ?? 0) ||
    b.date.localeCompare(a.date) || a.song.title.localeCompare(b.song.title) || a.song.id.localeCompare(b.song.id);
}

export function knownTracks(data: CollectionsSnapshot, requests: ShowState['requests']): ReadonlySet<string> {
  return new Set([
    ...(data.everPlaylistedVersionIds ?? []),
    ...data.items.map(item => item.versionId),
    ...data.history.filter(entry => entry.outcome === 'completed').map(entry => entry.versionId),
    ...requests.filter(entry => entry.status === 'completed').map(entry => entry.versionId),
  ]);
}
