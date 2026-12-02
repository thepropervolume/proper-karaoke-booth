import { karaokeBrand, karaokeTrackCode } from '../domain/karaoke-brand';
import { capturedMetadataValue, metadataFieldKey } from '../domain/metadata';
import { songIdentity } from '../domain/song-identity';
import { catalogNumberForLibraryResult } from './library-song-code';
import type { SongResult } from './unified-song-results';

type Revision = { artist: string; title: string; brandCode: string; catalogNumbers: readonly string[] };
const verifiedRevisions: readonly Revision[] = [
  // The two source videos were checked and confirmed to use the same arrangement.
  { artist: 'Lola Young', title: 'Conceited', brandCode: 'PVOL', catalogNumbers: ['PVOL-0086', 'PVOL-0303'] },
];

const bySong = new Map<string, Revision[]>();
for (const revision of verifiedRevisions) {
  const song = songIdentity(revision);
  if (song) bySong.set(song, [...(bySong.get(song) ?? []), revision]);
}

function completeCatalogNumber(input: string | undefined): string | undefined {
  const code = karaokeTrackCode(input);
  return code?.trackNumber ? `${code.code}-${code.trackNumber}` : undefined;
}

function localRevision(row: SongResult, revision: Revision, filename?: string): string | undefined {
  const savedBrand = capturedMetadataValue(row.metadataFields, 'brand');
  if (savedBrand && karaokeBrand(savedBrand)?.code !== revision.brandCode) return undefined;
  const catalogNumber = completeCatalogNumber(catalogNumberForLibraryResult(row));
  if (!filename) return row.metadataAmbiguous ? undefined : catalogNumber;

  // Already imported profiles may lack saved filename metadata. Use the exact
  // basename when available, also avoiding mislabeled or renamed alternate takes.
  const exactFile = revision.catalogNumbers.find(number =>
    metadataFieldKey(filename) === metadataFieldKey(`${number} - ${revision.artist} - ${revision.title}.mp4`));
  return catalogNumber && catalogNumber !== exactFile ? undefined : exactFile;
}

function arrangement(row: SongResult) {
  const pick = (field: string) => capturedMetadataValue(row.metadataFields, field);
  return [row.isDuet ?? null, ...[
    row.musicalKey ?? pick('key'), pick('arrangement'), pick('version'),
    pick('vocal mix'), pick('vocal mode'), pick('vocals'),
  ].map(value => value === undefined ? null : metadataFieldKey(value))];
}

/** Search only. The saved rows and their exact media/queue identities stay intact. */
export function showNewestVerifiedRevisions(rows: readonly SongResult[], filenames?: Readonly<Record<string, string>>,
  missingMedia?: ReadonlySet<string>): SongResult[] {
  const candidates = new Map<SongResult, { group: string; rank: number }>();
  const newest = new Map<string, number>();

  for (const row of rows) {
    const local = row.resultProvider === 'local' && row.persisted;
    if (!local && row.resultProvider !== 'karaokenerds') continue;
    const song = songIdentity(row);
    if (!song) continue;
    for (const revision of bySong.get(song) ?? []) {
      // Community rows must carry the catalog's verified complete producer
      // number. A brand prefix, guessed video title or bare YouTube ID cannot qualify.
      const number = local ? localRevision(row, revision, filenames?.[row.id]) : completeCatalogNumber(row.catalogNumber);
      if (!number) continue;
      const rank = revision.catalogNumbers.indexOf(number);
      if (rank < 0) continue;

      const group = JSON.stringify([song, revision.catalogNumbers[0], arrangement(row)]);
      candidates.set(row, { group, rank });
      if (!missingMedia?.has(row.id)) newest.set(group, Math.max(rank, newest.get(group) ?? -1));
      break;
    }
  }

  return rows.filter(row => {
    const candidate = candidates.get(row);
    return !candidate || candidate.rank >= (newest.get(candidate.group) ?? -1);
  });
}
