import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { pairEnrichment, parseManifest } from './enrichment-model';
import { matchMusicBrainz } from './match-musicbrainz-dump';
import { discoverProjection } from './export-discover';
import { discoverRequestTrack, filterDiscover } from '../../src/domain/discover';
import { recordingFeatures, recordingPopularity } from './prepare-recording-features';

const first = 'e1c1e70d-ba66-4f08-a26b-05fb748758b1';
const second = 'e1c1e70d-ba66-4f08-a26b-05fb748758b2';
const third = 'e1c1e70d-ba66-4f08-a26b-05fb748758b3';
const record = { id: first, artist: "Les Amis d'Été", title: 'The Song' };
const catalog = [
  { videoId: 'A1234567890', artist: 'LES AMIS D’ÉTÉ', title: 'The song' },
  { videoId: 'a1234567890', artist: record.artist, title: record.title },
  { videoId: 'B1234567890', artist: record.artist, title: 'The Song (Instrumental)' },
  { videoId: 'C1234567890', artist: 'Someone else', title: record.title },
];
const manifest = (source: string, records: unknown[]) => Buffer.from(JSON.stringify({
  version: 1, revision: '16', source, dataset: 'fixture', observedAt: '2026-12-06T01:02:03.000Z', records,
}));

test('candidate matching preserves case-sensitive video IDs, performers and full titles', () => {
  const unique = pairEnrichment(catalog, [record]);
  assert.deepEqual(unique.pairs.map(item => item.videoId), ['A1234567890', 'a1234567890']);
  assert.equal(unique.unmatched, 2);
  const sameCredit = { ...record, id: second, title: 'The song' };
  assert.deepEqual(pairEnrichment(catalog, [record, sameCredit]), { pairs: [], ambiguous: 2, unmatched: 2 });
});

test('each source has its own metadata fields and identity namespace', () => {
  assert.equal(parseManifest(manifest('musicbrainz', [{ ...record, releaseYear: 2012 }])).manifest.records[0].releaseYear, 2012);
  assert.equal(parseManifest(manifest('wikidata', [{ ...record, id: 'Q34', genres: [
    { id: 'Q42', label: 'Demo rock' }, { id: 'Q150', label: 'Demo pop' },
  ] }])).manifest.records[0].genres?.length, 2);
  assert.throws(() => parseManifest(manifest('musicbrainz', [{ ...record, genres: [{ id: 'Q42', label: 'Demo rock' }] }])), /Invalid/);
  assert.throws(() => parseManifest(manifest('acousticbrainz', [{ ...record, bpm: 0 }])), /Invalid/);
  assert.throws(() => parseManifest(manifest('listenbrainz', [{ ...record, listeners: 20, listens: 12 }])), /Invalid/);
  assert.throws(() => parseManifest(manifest('musicbrainz', [record, record])), /duplicate/);
  assert.throws(() => parseManifest(manifest('wikidata', [record])), /Invalid/);
});

test('provider adapters use exact recording IDs and retain unknown values', () => {
  const selected = [record, { ...record, id: second }];
  const low = { [first]: { 0: { rhythm: { bpm: 109.887 }, tonal: { key_key: 'D#', key_scale: 'minor' } } } };
  const high = { [first]: { 0: { highlevel: {
    mood_happy: { value: 'happy', probability: 0.8 },
    mood_sad: { value: 'not_sad', probability: 0.9 },
    mood_relaxed: { value: 'relaxed', probability: 0.55 },
  } } } };
  assert.deepEqual(recordingFeatures(selected, low, high),
    [{ ...record, bpm: 109.89, keys: [{ tonic: 'D#', mode: 'minor' }], moods: [{ label: 'happy', probability: 0.8 }] }]);
  assert.deepEqual(recordingPopularity(selected, [
    { recording_mbid: second, total_listen_count: null, total_user_count: null },
    { recording_mbid: first, total_listen_count: 17, total_user_count: 9 },
  ]), [{ ...record, listens: 17, listeners: 9 }]);
  assert.throws(() => recordingPopularity(selected, []), /did not account/);
});

test('offline MusicBrainz adapter gives the first official recording year and retains ambiguity', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'karaoke-mbdump-fixture-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const recording = (number: number, id: string, title: string, isVideo: 't' | 'f') =>
    [number, id, title, 1, 100000, '', 0, '2026-12-03', isVideo].join('\t');
  const exportCatalog = async function* () { for (const row of catalog) yield JSON.stringify(row); };
  await writeFile(join(dir, 'artist_credit'), ['1', record.artist, 1, 1, 'date', 0, first].join('\t') + '\n');
  const track = (recording: number, medium: number) =>
    [recording, first, recording, medium, 1, 1, 'The Song', 1, 120000, 0, '2026-12-03', 'f'].join('\t');
  await writeFile(join(dir, 'track'), [track(2, 1), track(3, 2), track(2, 3)].join('\n'));
  await writeFile(join(dir, 'medium'), '1\t1\n2\t2\n3\t3\n');
  await writeFile(join(dir, 'release'), '1\tx\tAlbum\rTitle\tx\tx\t1\n2\tx\tx\tx\tx\t1\n3\tx\tx\tx\tx\t2\n');
  await writeFile(join(dir, 'release_status'), '1\tOfficial\n2\tBootleg\n');
  await writeFile(join(dir, 'release_country'), '1\t1\t2013\t4\t5\n2\t1\t2002\t4\t5\n3\t1\t1950\t4\t5\n');
  await writeFile(join(dir, 'release_unknown_country'), '1\t2012\t1\t2\n');
  const dump = join(dir, 'recording');
  const rows = [recording(1, first, 'The Song', 't'), recording(2, second, 'The Song', 'f')];
  await writeFile(dump, rows.join('\n'));
  const result = await matchMusicBrainz(exportCatalog(), dir);
  assert.equal(result.uniqueGroups, 1);
  assert.deepEqual(result.records, [{ ...record, id: second, releaseYear: 2012 }]);
  await writeFile(dump, [...rows, recording(3, third, 'The Song', 'f')].join('\n'));
  const ambiguous = await matchMusicBrainz(exportCatalog(), dir);
  assert.equal(ambiguous.uniqueGroups, 0);
  assert.equal(ambiguous.ambiguousGroups, 1);
  assert.deepEqual(ambiguous.records.map(row => row.id), [second, third]);
});

test('Discover uses one song with distinct exact recordings and keeps the scope of facts', () => {
  const rows = [
    { youtubeId: 'A1234567890', title: 'One Song', artist: 'Example', brandCode: 'Demo', kind: 'work', videoEntityId: '103',
      namespace: 'wikidata', objectId: '101', externalId: 'Q1' },
    { youtubeId: 'a1234567890', title: 'One Song (Duet)', artist: 'Example', brandCode: 'Alt', kind: 'work', videoEntityId: '104',
      namespace: 'wikidata', objectId: '101', externalId: 'Q1' },
    { youtubeId: 'A1234567890', title: 'One Song', artist: 'Example', brandCode: 'Demo', kind: 'original_recording', videoEntityId: '103',
      namespace: 'musicbrainz', objectId: '102', externalId: first },
  ] as const;
  const snapshot = discoverProjection('16', rows, [
    { objectId: '101', field: 'genre', value: '"Rock"' }, { objectId: '101', field: 'genre', value: '"Pop"' },
    { objectId: '101', field: 'style', value: '"Indie"' },
    { objectId: '102', field: 'mood', value: '{"label":"Relaxed"}' },
    { objectId: '102', field: 'release_date', value: '{"year":1999}' },
    { objectId: '102', field: 'bpm', value: '95' },
    { objectId: '102', field: 'keys', value: '[{"tonic":"D","mode":"major"},{"tonic":"F","mode":"minor"}]' },
    { objectId: '104', field: 'producer_track_code', value: '"ALT-021"' },
    { objectId: '104', field: 'duration_seconds', value: '185.4' },
    { objectId: '104', field: 'bpm', value: '91' },
    { objectId: '104', field: 'keys', value: '[{"tonic":"E","mode":"minor"}]' },
  ], [{ objectId: '102', listens: '321', listeners: '65', observedAt: '2026-12-06T01:02:03.000Z' }]);
  assert.equal(snapshot.songs.length, 1);
  const [song] = snapshot.songs;
  assert.deepEqual(song.recordings.map(row => row.youtubeId), ['A1234567890', 'a1234567890']);
  assert.deepEqual(song.originalKeys, ['D major', 'F minor']);
  assert.equal(song.releaseYear, 1999);
  assert.equal(song.originalBpm, 95);
  assert.equal(song.recordings[0].arrangementBpm, undefined);
  assert.equal(song.recordings[1].arrangementBpm, 91);
  assert.equal(song.recordings[1].durationSeconds, 185);
  assert.equal(song.recordings[1].catalogNumber, 'ALT-021');
  assert.deepEqual(song.recordings[1].arrangementKeys, ['E minor']);
  assert.deepEqual(discoverRequestTrack(song.recordings[1]), {
    youtubeId: 'a1234567890', title: 'One Song (Duet)', artist: 'Example', brandCode: 'Alt',
  });
  assert.equal(song.popularity?.listeners, 65);
  assert.equal(filterDiscover(snapshot.songs, { genres: ['Jazz', 'Rock'], styles: ['Indie'], moods: ['Relaxed'], unclassified: false }).length, 1);
  assert.equal(filterDiscover(snapshot.songs, { genres: ['Pop'], styles: ['Metal'], moods: [], unclassified: false }).length, 0);
});
