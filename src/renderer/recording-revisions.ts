import { karaokeTrackCode } from '../domain/karaoke-brand';
import { capturedMetadataValue, metadataFieldKey } from '../domain/metadata';
import { songIdentity } from '../domain/song-identity';
import { catalogNumberForLibraryResult } from './library-song-code';
import type { SongResult } from './unified-song-results';

const verifiedRevisions = [
  // The creator confirmed the same arrangement and checked the audio.
  { artist: 'Lola Young', title: 'Conceited', catalogNumbers: ['PVOL-0086', 'PVOL-0303'] },
] as const;

const bySong = new Map(verifiedRevisions.map(recording => [songIdentity(recording), recording]));
type Revision = (typeof verifiedRevisions)[number];

function localRevision(row: SongResult, revision: Revision, filename?: string): string | undefined {
  const code = karaokeTrackCode(catalogNumberForLibraryResult(row));
  const catalogNumber = code?.trackNumber ? `${code.code}-${code.trackNumber}` : undefined;
  if (!filename) return row.metadataAmbiguous ? undefined : catalogNumber;

  // Already imported profiles may lack saved filename metadata. Use the exact
  // basename when available, also avoiding mislabeled or renamed alternate takes.
  const exactFile = revision.catalogNumbers.find(number =>
    metadataFieldKey(filename) === metadataFieldKey(`${number} - ${revision.artist} - ${revision.title}.mp4`));
  return catalogNumber && catalogNumber !== exactFile ? undefined : exactFile;
}

function arrangement(row: SongResult): string {
  const pick = (field: string) => capturedMetadataValue(row.metadataFields, field);
  return JSON.stringify([row.isDuet ?? null, ...[
    row.musicalKey ?? pick('key'), pick('arrangement'), pick('version'),
    pick('vocal mix'), pick('vocal mode'), pick('vocals'),
  ].map(value => value === undefined ? null : metadataFieldKey(value))]);
}

/** Search only. The saved rows and their exact media/queue identities stay intact. */
export function showNewestVerifiedRevisions(rows: readonly SongResult[], filenames?: Readonly<Record<string, string>>,
  missingMedia?: ReadonlySet<string>): SongResult[] {
  const candidates = new Map<SongResult, { group: string; rank: number }>();
  const newest = new Map<string, number>();

  for (const row of rows) {
    if (row.resultProvider !== 'local' || !row.persisted) continue;
    const revision = bySong.get(songIdentity(row));
    if (!revision) continue;
    const number = localRevision(row, revision, filenames?.[row.id]);
    const rank = revision.catalogNumbers.findIndex(code => code === number);
    if (rank < 0) continue;

    const group = JSON.stringify([revision.catalogNumbers[0], arrangement(row)]);
    candidates.set(row, { group, rank });
    if (!missingMedia?.has(row.id)) newest.set(group, Math.max(rank, newest.get(group) ?? -1));
  }

  return rows.filter(row => {
    const candidate = candidates.get(row);
    return !candidate || candidate.rank >= (newest.get(candidate.group) ?? -1);
  });
}
