import { readFile, writeFile } from 'node:fs/promises';
import { setTimeout as wait } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { parseManifest, type EnrichmentRecord, type EnrichmentSource, type Manifest } from './enrichment-model';

const userAgent = 'KaraBoothMetadata/1.0 (https://github.com/thepropervolume/proper-karaoke-booth; hello@thepropervolume.com)';
const acousticUrl = 'https://acousticbrainz.org/api/v1/';
const popularityUrl = 'https://api.listenbrainz.org/1/popularity/recording';
const BATCH = 12;
const MAX_BATCH_RECORDINGS = 120;

type Data = Record<string, unknown>;
const object = (value: unknown): Data | undefined => value && typeof value === 'object' && !Array.isArray(value) ? value as Data : undefined;
const integer = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const identity = ({ title, artist, id }: EnrichmentRecord): EnrichmentRecord => ({ title, artist, id });

export function recordingFeatures(records: readonly EnrichmentRecord[], low: unknown, high: unknown) {
  const entry = (source: unknown, id: string) => object(object(object(source)?.[id])?.['0']);
  return records.flatMap(record => {
    const lowData = entry(low, record.id);
    const bpm = object(lowData?.rhythm)?.bpm;
    const tonal = object(lowData?.tonal);
    const tonic = tonal?.key_key;
    const mode = tonal?.key_scale;
    const result = identity(record);
    if (typeof bpm === 'number' && Number.isFinite(bpm) && bpm >= 1 && bpm <= 500) result.bpm = Number(bpm.toFixed(2));
    if (typeof tonic === 'string' && /^[A-G][#b]?$/.test(tonic) && (mode === 'major' || mode === 'minor')) result.keys = [{ tonic, mode }];
    const highLevels = object(entry(high, record.id)?.highlevel) ?? {};
    const moods = new Map<string, number>();
    for (const [name, value] of Object.entries(highLevels)) {
      if (!name.startsWith('mood_')) continue;
      const result = object(value);
      const label = result?.value;
      const confidence = result?.probability;
      if (typeof label !== 'string' || !/^[a-z][a-z_]{0,79}$/.test(label) || label.startsWith('not_') ||
          typeof confidence !== 'number' || !Number.isFinite(confidence) || confidence < 0.65 || confidence > 1) continue;
      moods.set(label, Math.max(moods.get(label) ?? 0, confidence));
    }
    if (moods.size) result.moods = [...moods].sort((a, b) => b[1] - a[1]).slice(0, 16).map(([label, probability]) => ({ label, probability }));
    return result.bpm !== undefined || result.keys || result.moods ? [result] : [];
  });
}

export function recordingPopularity(records: readonly EnrichmentRecord[], data: unknown) {
  if (!Array.isArray(data)) throw new Error('Invalid ListenBrainz recording response.');
  const metrics = new Map<string, Data>();
  for (const row of data.map(object)) {
    if (typeof row?.recording_mbid !== 'string' || metrics.has(row.recording_mbid))
      throw new Error('Invalid or duplicate ListenBrainz recording response.');
    metrics.set(row.recording_mbid, row);
  }
  return records.flatMap(record => {
    const result = metrics.get(record.id);
    if (!result) throw new Error('ListenBrainz did not account for a requested recording ID.');
    const listens = result.total_listen_count;
    const listeners = result.total_user_count;
    return integer(listens) && integer(listeners) && listeners <= listens ? [{ ...identity(record), listens, listeners }] : [];
  });
}

async function providerJson(url: string, init: RequestInit = {}) {
  const response = await fetch(url, { ...init, signal: AbortSignal.timeout(30000), credentials: 'omit', redirect: 'error',
    headers: { 'User-Agent': userAgent, Accept: 'application/json', ...init.headers } });
  if (!response.ok) throw new Error(new URL(url).hostname + ' returned HTTP ' + response.status + '. Retry later.');
  return response.json();
}

async function main() {
  const [source, input, output, offset = '0'] = process.argv.slice(2);
  if ((source !== 'acousticbrainz' && source !== 'listenbrainz') || !input || !output || !/^\d{1,6}$/.test(offset) || process.argv.length > 6)
    throw new Error('Provide acousticbrainz|listenbrainz MUSICBRAINZ.json OUTPUT.json [OFFSET].');
  const { manifest } = parseManifest(await readFile(input));
  if (manifest.source !== 'musicbrainz') throw new Error('Use a MusicBrainz recording manifest as input.');
  const start = Number(offset);
  const selected = manifest.records.slice(start, start + MAX_BATCH_RECORDINGS);
  if (!selected.length) throw new Error('The selected offset contains no recordings.');
  const records: EnrichmentRecord[] = [];
  for (let index = 0; index < selected.length; index += BATCH) {
    const batch = selected.slice(index, index + BATCH);
    const ids = batch.map(row => row.id);
    if (index) await wait(1200);
    if (source === 'acousticbrainz') {
      const search = '?' + new URLSearchParams({ recording_ids: ids.join(';') });
      const low = await providerJson(acousticUrl + 'low-level' + search);
      await wait(1200);
      const high = await providerJson(acousticUrl + 'high-level' + search);
      records.push(...recordingFeatures(batch, low, high));
    } else {
      const result = await providerJson(popularityUrl, { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ recording_mbids: ids }) });
      records.push(...recordingPopularity(batch, result));
    }
  }
  const next = start + selected.length < manifest.records.length ? start + selected.length : null;
  if (records.length) {
    const prepared: Manifest = { version: 1, source: source as EnrichmentSource, revision: manifest.revision, dataset: manifest.dataset,
      observedAt: new Date().toISOString(), records };
    const data = Buffer.from(JSON.stringify(prepared) + '\n');
    parseManifest(data);
    await writeFile(output, data, { flag: 'wx', mode: 0o600 });
  }
  console.log(JSON.stringify({ source, requested: selected.length, returned: records.length, nextOffset: next }));
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url)
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
