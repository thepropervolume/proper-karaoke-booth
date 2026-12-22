import { libraryBpm, libraryDate, libraryMusicalKey } from './library-result-fields';
import { karaokeBrand, karaokeTrackCode } from './karaoke-brand';

export const GUEST_SONG_METADATA_HEADER = 'x-tpv-guest-song-metadata';

/** Only public display values. A media path, provider URL or credential never belongs here. */
export type GuestSongMetadata = {
  djCode?: string; brand?: string; trackNumber?: string; catalogNumber?: string; durationSeconds?: number;
  bpm?: number; musicalKey?: string; dateAdded?: string; releaseDate?: string; uploadDate?: string;
  channelName?: string; language?: string; genre?: string; releaseYear?: number; isDuet?: boolean; explicit?: boolean;
  requestAdjustmentsUnavailable?: true;
};

export const PROVIDER_RECORDING_METADATA = {
  karafun: { djCode: 'KV', brand: 'KaraFun' },
  partytyme: { djCode: 'PT', brand: 'Party Tyme Karaoke' },
} as const;

export function projectSongMetadata(value: unknown): GuestSongMetadata | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return;
  const raw = value as Record<string, unknown>;
  const fields: GuestSongMetadata = {};
  for (const [name, limit] of [['djCode', 40], ['brand', 200], ['trackNumber', 40], ['catalogNumber', 100],
    ['channelName', 200], ['language', 200], ['genre', 150]] as const) {
    const text = raw[name];
    if (typeof text === 'string' && text.length <= limit && text.trim() && !/[\x00-\x1f\x7f\ufffd\\/]/u.test(text)) fields[name] = text.trim();
  }
  const duration = raw.durationSeconds;
  if (typeof duration === 'number' && duration > 0 && duration <= 86400) fields.durationSeconds = duration;
  const year = raw.releaseYear;
  if (typeof year === 'number' && Number.isInteger(year) && year >= 1000 && year <= 9999) fields.releaseYear = year;
  const bpm = libraryBpm(raw.bpm), musicalKey = libraryMusicalKey(raw.musicalKey);
  if (bpm !== undefined) fields.bpm = bpm;
  if (musicalKey !== undefined) fields.musicalKey = musicalKey;
  for (const name of ['dateAdded', 'releaseDate', 'uploadDate'] as const) {
    const date = libraryDate(raw[name]);
    if (date !== undefined) fields[name] = date;
  }
  for (const name of ['isDuet', 'explicit'] as const) if (typeof raw[name] === 'boolean') fields[name] = raw[name];
  if (raw.requestAdjustmentsUnavailable === true) fields.requestAdjustmentsUnavailable = true;
  return Object.keys(fields).length ? fields : undefined;
}

export function karaokeNerdsSongMetadata(track: {
  brandSlug?: unknown; brand?: unknown; brandCode?: unknown; brandName?: unknown;
  catalogNumber?: unknown; dateAdded?: unknown; uploadDate?: unknown; publicationDate?: unknown; durationSeconds?: unknown;
}): GuestSongMetadata | undefined {
  const brand = projectSongMetadata({ brand: track.brandName })?.brand ??
    projectSongMetadata({ brand: track.brand })?.brand;
  const slug = projectSongMetadata({ brand: track.brandSlug })?.brand;
  const knownBrand = karaokeBrand(brand) ?? karaokeBrand(slug);
  const code = typeof track.brandCode === 'string' && track.brandCode.length <= 100 ? karaokeTrackCode(track.brandCode) : undefined;
  const catalogNumber = projectSongMetadata({ catalogNumber: track.catalogNumber })?.catalogNumber;
  return projectSongMetadata({
    djCode: code?.code ?? knownBrand?.code,
    brand: knownBrand?.name ?? brand ?? slug,
    trackNumber: karaokeTrackCode(catalogNumber)?.trackNumber,
    catalogNumber, durationSeconds: track.durationSeconds, dateAdded: track.dateAdded, uploadDate: track.publicationDate ?? track.uploadDate,
  });
}
