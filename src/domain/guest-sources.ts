import { SOURCE_IDS, type SourceId } from './settings';
import { isLocalRecordingKey, isRecordingKey, type LocalRecordingKey, type RecordingKey } from './song-rating';

export const GUEST_CATALOG_HEADER = 'x-tpv-guest-catalog';
export const GUEST_CATALOG_WITH_SOURCES = 'sources';
export const GUEST_ROTATION_HEADER = 'x-tpv-guest-rotation';
export const GUEST_SUBSCRIBED_CATALOG_HEADER = 'x-tpv-guest-subscribed-catalog';

export const SUBSCRIBED_CATALOG_SOURCES = ['karafun', 'partytyme'] as const;
export type SubscribedCatalogSource = typeof SUBSCRIBED_CATALOG_SOURCES[number];

export function isSubscribedCatalogSource(value: unknown): value is SubscribedCatalogSource {
  return value === 'karafun' || value === 'partytyme';
}

export function isSubscribedCatalogSourceList(value: unknown, sources: unknown): value is SubscribedCatalogSource[] {
  return Array.isArray(value) && value.length <= SUBSCRIBED_CATALOG_SOURCES.length && new Set(value).size === value.length &&
    Array.isArray(sources) && [...value].every(source => isSubscribedCatalogSource(source) && sources.includes(source));
}

const GUEST_SOURCE_IDS: readonly SourceId[] = SOURCE_IDS.filter(source => source !== 'singa');

export function isGuestSource(value: unknown): value is SourceId {
  return typeof value === 'string' && (GUEST_SOURCE_IDS as readonly string[]).includes(value);
}

export function isGuestSourceList(value: unknown): value is SourceId[] {
  return Array.isArray(value) && value.length <= GUEST_SOURCE_IDS.length && new Set(value).size === value.length && [...value].every(isGuestSource);
}

export function isGuestRecordingId(value: unknown, source: unknown): value is Exclude<RecordingKey, LocalRecordingKey> {
  // A host-local media fingerprint is private and has no meaning across rooms.
  if (!isRecordingKey(value) || isLocalRecordingKey(value)) return false;
  if (source === 'karaokenerds' || source === 'youtube') return value.startsWith('youtube:');
  return (source === 'karafun' || source === 'partytyme') && value.startsWith(source + ':');
}
