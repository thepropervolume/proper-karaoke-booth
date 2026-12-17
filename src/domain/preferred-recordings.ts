import type { Version } from './index';
import { karaokeTrackCode } from './karaoke-brand';
import { capturedMetadataValue } from './metadata';
import { songIdentity } from './song-identity';

export type RecordingFilenames = Readonly<Record<string, string>>;
export type RecordingSelection = { recordingFilenames?: () => RecordingFilenames };
export const SUPERSEDED_RECORDING = 'A newer version of this recording is in the library. Search for the song again.';

// Only imported files have an owner-assigned DJ code and local track sequence.
// Paid and community provider IDs identify separate playable recordings.
const fileProviders = new Set(['local', 'dropbox', 'google-drive', 'ftp', 'sftp']);

function filenameRecording(filename: string | undefined, version: Version) {
  if (!filename) return;
  const stem = filename.normalize('NFKC').replace(/\.(mp4|cdg|lrc|zip|mp3)$/i, '');
  const parts = /^(.+?)\s+[\u2010-\u2015-]\s+(.+?)\s+[\u2010-\u2015-]\s+(.+)$/u.exec(stem);
  if (!parts) return;
  const code = karaokeTrackCode(parts[1]);
  const identity = songIdentity({ artist: parts[2], title: parts[3] });
  if (!code?.trackNumber || !identity) return;
  // Accept the same saved song or an older import parsed with the default
  // two-field / filename-only pattern. An unrelated saved title owns its row.
  const saved = songIdentity(version);
  const legacy = saved === songIdentity({ artist: parts[1], title: parts[2] + ' - ' + parts[3] }) ||
    saved === songIdentity({ artist: parts[2] + ' - ' + parts[3], title: parts[1] }) ||
    (!version.artist.trim() && version.title.normalize('NFKC').trim() === stem.trim());
  if (saved === identity || legacy) return { code, identity };
}

function trackNumber(value: string | undefined): string {
  const normalized = value?.normalize('NFKC').trim() ?? '';
  return /^\d+$/.test(normalized) ? normalized.replace(/^0+(?=\d)/, '') : '';
}

function rankedRecording(version: Version, filenames: RecordingFilenames | undefined) {
  if (version.removedFromLibrary) return;
  const provider = version.source?.provider ?? 'local';
  if (!fileProviders.has(provider)) return;
  const savedIdentity = songIdentity(version);
  const savedCode = karaokeTrackCode(version.djCode ?? capturedMetadataValue(version.metadataFields, 'dj code'));
  const savedNumber = version.trackNumber ?? capturedMetadataValue(version.metadataFields, 'track number') ?? savedCode?.trackNumber;
  const date = version.localAddedDate ?? '';
  if (savedIdentity && savedCode && savedNumber !== undefined) {
    const number = trackNumber(savedNumber);
    if (number) return { id: version.id, group: JSON.stringify([savedIdentity, savedCode.code]), number, date };
  }
  const filename = filenames && Object.hasOwn(filenames, version.id) ? filenames[version.id] : undefined;
  const parsed = filenameRecording(filename ?? capturedMetadataValue(version.metadataFields, 'filename'), version);
  const catalog = karaokeTrackCode(capturedMetadataValue(version.metadataFields, 'catalog number'));
  const code = savedCode?.code ?? catalog?.code ?? parsed?.code.code;
  const identity = parsed?.identity ?? savedIdentity;
  if (!code || !identity) return;
  const number = trackNumber(savedNumber ?? (catalog?.code === code ? catalog.trackNumber : undefined) ??
    (parsed?.code.code === code ? parsed.code.trackNumber : undefined));
  return { id: version.id, group: JSON.stringify([identity, code]), number, date };
}

type RankedRecording = NonNullable<ReturnType<typeof rankedRecording>>;

function compare(left: RankedRecording, right: RankedRecording): number {
  return left.number.length - right.number.length ||
    (left.number > right.number ? 1 : left.number < right.number ? -1 : 0) ||
    (left.date > right.date ? 1 : left.date < right.date ? -1 : 0);
}

/** Rank before applying show/source filters, so a temporarily unavailable
 * replacement cannot bring a retired recording back into search. */
export function supersededRecordingIds(versions: readonly Version[], filenames?: RecordingFilenames): Set<string> {
  const newest = new Map<string, RankedRecording>(), superseded = new Set<string>();
  for (const version of versions) {
    const candidate = rankedRecording(version, filenames);
    if (!candidate) continue;
    const previous = newest.get(candidate.group);
    // Saved version order breaks ties when import dates have day precision.
    if (!previous || compare(candidate, previous) >= 0) {
      if (previous) superseded.add(previous.id);
      newest.set(candidate.group, candidate);
    } else superseded.add(candidate.id);
  }
  return superseded;
}

export function isVersionSuperseded(versions: readonly Version[], id: string, options: RecordingSelection = {}): boolean {
  const version = versions.find(item => item.id === id);
  if (!version || !fileProviders.has(version.source?.provider ?? 'local')) return false;
  const filenames = options.recordingFilenames?.();
  const candidate = rankedRecording(version, filenames);
  if (!candidate) return false;
  let after = false;
  return versions.some(item => {
    if (item.id === id) {
      after = true;
      return false;
    }
    const other = rankedRecording(item, filenames);
    if (!other || candidate.group !== other.group) return false;
    const order = compare(other, candidate);
    return order > 0 || order === 0 && after;
  });
}
