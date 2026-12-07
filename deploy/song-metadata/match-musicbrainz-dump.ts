import { createReadStream } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { mbid, parseManifest, songCreditKey, validRevision, type CatalogSong, type EnrichmentRecord, type Manifest } from './enrichment-model';

export function decodeCopyText(text: string): string {
  return text.replace(/\\([\\btnfrv])/g, (_, char: string) =>
    ({ '\\': '\\', b: '\b', t: '\t', n: '\n', f: '\f', r: '\r', v: '\v' }[char] ?? char));
}

// Retained substrings otherwise keep the entire streaming input chunk alive.
const ownedText = (value: string): string => Buffer.from(value).toString('utf8');

async function* lines(file: string) {
  const stream = createReadStream(file, { encoding: 'utf8' });
  let pending = '';
  for await (const chunk of stream) {
    // COPY rows end at LF. A bare CR inside a source label is not a row break.
    const rows = (pending + chunk).split('\n');
    pending = rows.pop()!;
    for (const row of rows) yield row.endsWith('\r') ? row.slice(0, -1) : row;
  }
  if (pending) yield pending;
}

async function officialReleaseYears(dumpDir: string, records: ReadonlyMap<string, EnrichmentRecord>) {
  const media = new Map<string, Set<string>>();
  for await (const line of lines(join(dumpDir, 'track'))) {
    const [id, , recording, medium, , , , , , , , isData] = line.split('\t', 12);
    if (!/^\d+$/.test(id) || !/^\d+$/.test(recording) || !/^\d+$/.test(medium) || !['t', 'f'].includes(isData))
      throw new Error('Unexpected track dump schema.');
    if (isData === 't' || !records.has(recording)) continue;
    const set = media.get(medium) ?? new Set<string>();
    set.add(recording);
    media.set(medium, set);
  }
  const releases = new Map<string, Set<string>>();
  for await (const line of lines(join(dumpDir, 'medium'))) {
    const [id, release] = line.split('\t', 2);
    if (!/^\d+$/.test(id) || !/^\d+$/.test(release)) throw new Error('Unexpected medium dump schema.');
    const matches = media.get(id);
    if (!matches) continue;
    const set = releases.get(release) ?? new Set<string>();
    for (const recording of matches) set.add(recording);
    releases.set(release, set);
  }
  let official: string | undefined;
  for await (const line of lines(join(dumpDir, 'release_status'))) {
    const [id, name] = line.split('\t', 2);
    if (name === 'Official') official = id;
  }
  if (!official || !/^\d+$/.test(official)) throw new Error('The MusicBrainz release status table has no Official status.');
  const eligible = new Set<string>();
  for await (const line of lines(join(dumpDir, 'release'))) {
    const [id, , , , , status] = line.split('\t', 6);
    if (!/^\d+$/.test(id) || status === undefined) throw new Error('Unexpected release dump schema.');
    if (status === official && releases.has(id)) eligible.add(id);
  }
  for (const [file, yearIndex] of [['release_country', 2], ['release_unknown_country', 1]] as const) {
    for await (const line of lines(join(dumpDir, file))) {
      const parts = line.split('\t');
      if (parts.length !== yearIndex + 3 || !/^\d+$/.test(parts[0])) throw new Error('Unexpected release date dump schema.');
      const year = Number(parts[yearIndex]);
      if (!eligible.has(parts[0]) || !Number.isInteger(year) || year < 1000 || year > 2100) continue;
      for (const id of releases.get(parts[0])!) {
        const record = records.get(id)!;
        if (record.releaseYear === undefined || record.releaseYear > year) record.releaseYear = year;
      }
    }
  }
}

export async function matchMusicBrainz(catalog: AsyncIterable<string>, dumpDir: string, releaseDir = dumpDir,
  progress: (message: string) => void = () => {}) {
  const wanted = new Set<string>();
  const creditNames = new Set<string>();
  for await (const line of catalog) {
    const song = JSON.parse(line) as CatalogSong;
    if (typeof song.title !== 'string' || typeof song.artist !== 'string') throw new Error('Invalid catalog export.');
    if (!song.artist.trim() || !song.title.trim()) continue;
    wanted.add(songCreditKey(song));
    creditNames.add(songCreditKey({ artist: song.artist, title: '' }));
  }
  if (!wanted.size) throw new Error('The catalog export contains no eligible song credits.');
  const artistCredits = new Map<string, string>();
  for await (const line of lines(join(dumpDir, 'artist_credit'))) {
    const [id, name, , , , , gid] = line.split('\t');
    if (!/^\d+$/.test(id) || !mbid.test(gid)) throw new Error('Unexpected artist_credit dump schema.');
    const artist = decodeCopyText(name).trim();
    if (creditNames.has(songCreditKey({ artist, title: '' }))) artistCredits.set(id, ownedText(artist));
  }
  progress('Matched MusicBrainz artist credits.');
  type Match = { recordingNumber: string; record: EnrichmentRecord };
  const found = new Map<string, Match[]>();
  for await (const line of lines(join(dumpDir, 'recording'))) {
    const [recordingNumber, id, name, creditId, , , , , video] = line.split('\t');
    if (!/^\d+$/.test(recordingNumber) || !mbid.test(id) || !['t', 'f'].includes(video))
      throw new Error('Unexpected recording dump schema.');
    if (video === 't' || !artistCredits.has(creditId)) continue;
    const artist = artistCredits.get(creditId)!;
    const title = decodeCopyText(name).trim();
    const key = songCreditKey({ title, artist });
    if (!wanted.has(key) || title.length > 500 || artist.length > 500 || /[\p{Cc}\p{Cs}]/u.test(title + artist)) continue;
    const group = found.get(key) ?? [];
    // A second distinct MusicBrainz recording is sufficient to mark a match ambiguous.
    if (group.length < 2 && !group.some(match => match.record.id === id)) {
      group.push({ recordingNumber, record: { id: ownedText(id), title: ownedText(title), artist } });
      found.set(key, group);
    }
  }
  const candidates = [...found.values()].flat();
  progress('Scanned MusicBrainz audio recordings. Resolving official release years.');
  const recordByNumber = new Map(candidates.map(({ recordingNumber, record }) => [recordingNumber, record]));
  await officialReleaseYears(releaseDir, recordByNumber);
  return { groupsScanned: wanted.size, uniqueGroups: [...found.values()].filter(group => group.length === 1).length,
    ambiguousGroups: [...found.values()].filter(group => group.length > 1).length, records: candidates.map(({ record }) => record) };
}

async function main() {
  const [revision, catalog, dumpDir, dataset, observedAt, output, releaseDir] = process.argv.slice(2);
  if (!validRevision.test(revision) || !catalog || !dumpDir || !dataset || !observedAt || !output || process.argv.length > 9)
    throw new Error('Provide REVISION CATALOG.jsonl EXTRACTED_MBDUMP DATASET OBSERVED_AT OUTPUT.json [RELEASE_TABLE_DIR].');
  const { records, ...summary } = await matchMusicBrainz(lines(catalog), dumpDir, releaseDir, message => console.error(message));
  const manifest: Manifest = { version: 1, revision, source: 'musicbrainz', dataset, observedAt, records };
  const data = Buffer.from(JSON.stringify(manifest) + '\n');
  const { sha256 } = parseManifest(data);
  await writeFile(output, data, { flag: 'wx', mode: 0o600 });
  console.log(JSON.stringify({ ...summary, records: records.length, sha256 }));
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url)
  main().catch((error: Error) => { console.error(error.message); process.exitCode = 1; });
