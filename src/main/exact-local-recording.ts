import { basename } from 'node:path';
import { fullProducerCatalogNumber } from '../catalog/producer-track-code';
import { isVersionAllowed, type ShowState, type Version } from '../domain';
import { capturedMetadataValue } from '../domain/metadata';
import type { Settings } from '../domain/settings';
import { supersededRecordingIds, type RecordingSelection } from '../domain/preferred-recordings';
import { songIdentity } from '../domain/song-identity';
import { sourceIsVisible } from '../domain/source-visibility';

type CatalogRecording = { youtubeId: string | null; artist: string; title: string; catalogNumber?: string };
type LibraryFile = { path: string; catalogTag?: string | null };
const MAX_CONFIRMED_RECORDINGS = 4_000;
const CONFIRMATION_MS = 15 * 60_000;

function localFullNumber(value: string | undefined): string | undefined {
  return fullProducerCatalogNumber(value?.trim().replace(/[- _](?=\d+$)/u, '-'));
}

/** Only the main process supplies these bindings, from a verified catalog read. */
export class ConfirmedCommunityRecordings {
  private scope = '';
  private readonly entries = new Map<string, { number: string; identity: string; expires: number }>();

  remember(scope: string, tracks: readonly CatalogRecording[], now: number): void {
    if (scope !== this.scope) {
      this.scope = scope;
      this.entries.clear();
    }
    const bindings = new Map<string, { number: string; identity: string; expires: number } | null>();
    for (const track of tracks) {
      if (!track.youtubeId) continue;
      const number = fullProducerCatalogNumber(track.catalogNumber), identity = songIdentity(track);
      const prior = bindings.get(track.youtubeId);
      const conflicting = prior === null || (prior && (prior.number !== number || prior.identity !== identity));
      bindings.set(track.youtubeId, !conflicting && number && identity ? { number, identity, expires: now + CONFIRMATION_MS } : null);
    }
    for (const [videoId, binding] of bindings) {
      this.entries.delete(videoId);
      if (binding) this.entries.set(videoId, binding);
    }
    while (this.entries.size > MAX_CONFIRMED_RECORDINGS) this.entries.delete(this.entries.keys().next().value!);
  }

  numberFor(scope: string, version: Version, now: number): string | undefined {
    if (scope !== this.scope || version.source?.provider !== 'youtube') return;
    const match = this.entries.get(version.source.videoId);
    if (match && now < match.expires && match.identity === songIdentity(version)) return match.number;
  }
}

function localCatalogNumber(version: Version, file: LibraryFile): string | undefined {
  if (file.catalogTag === undefined || version.metadataAmbiguous) return;
  const embedded = localFullNumber(file.catalogTag ?? undefined);
  if (file.catalogTag !== null && !embedded) return;
  const djCode = version.djCode?.trim();
  const fullDjCode = localFullNumber(djCode);
  const savedTrack = version.trackNumber && /^\d+$/.test(version.trackNumber) ? version.trackNumber : undefined;
  const prefix = fullDjCode?.slice(0, fullDjCode.lastIndexOf('-')) ?? djCode;
  const name = /^([A-Za-z0-9][A-Za-z0-9_-]{0,38}?[- _]\d+) - /.exec(basename(file.path));
  const numbers = new Set([
    embedded,
    localFullNumber(capturedMetadataValue(version.metadataFields, 'catalog number')),
    fullDjCode,
    prefix && savedTrack ? fullProducerCatalogNumber(`${prefix}-${savedTrack}`) : undefined,
    localFullNumber(name?.[1]),
  ].filter((number): number is string => number !== undefined));
  if (numbers.size === 1) return numbers.values().next().value;
}

/** Select a single playable local video, after the caller authorizes the original recording. */
export function exactLocalRecording(state: ShowState, remote: Version, settings: Settings & RecordingSelection, catalogNumber: string | undefined,
  hasRemoteMedia: () => boolean, localVideo: (id: string) => LibraryFile | undefined): string | undefined {
  if (!catalogNumber || !settings.sourceVisibility.local || !settings.sourceVisibility.karaokenerds ||
      !sourceIsVisible(remote, settings.sourceVisibility) || hasRemoteMedia()) return;
  const identity = songIdentity(remote);
  if (!identity) return;
  const superseded = supersededRecordingIds(state.versions, settings.recordingFilenames?.());
  let match: string | undefined;
  for (const version of state.versions) {
    if (version.source || version.removedFromLibrary || superseded.has(version.id) || songIdentity(version) !== identity || !isVersionAllowed(state, version.id, settings)) continue;
    const file = localVideo(version.id);
    if (!file) continue;
    if (file.catalogTag === undefined) return;
    if (localCatalogNumber(version, file) !== catalogNumber) continue;
    if (match) return;
    match = version.id;
  }
  return match;
}
