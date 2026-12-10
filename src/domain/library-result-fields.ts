import { metadataFieldKey, validMetadataFieldName, type CapturedMetadataField } from './metadata';

export const LIBRARY_RESULT_FIELDS = {
  title: 'Name / Title', artist: 'Artist', duration: 'Duration', source: 'Source',
  code: 'DJ Code', brand: 'Brand', trackNumber: 'Track Number', catalogNumber: 'Catalog Number',
  bpm: 'BPM', key: 'Key', date: 'Date Added', filename: 'Filename',
} as const;
export type BuiltInLibraryResultField = keyof typeof LIBRARY_RESULT_FIELDS;
export type CustomLibraryResultField = `custom:${string}`;
export type LibraryResultField = BuiltInLibraryResultField | CustomLibraryResultField;
export type LibraryResultSort = 'import-oldest' | 'import-newest' | `${LibraryResultField}-${'asc' | 'desc'}`;
export const DEFAULT_LIBRARY_SORT: LibraryResultSort = 'date-desc';
export const DEFAULT_LIBRARY_RESULT_FIELDS: readonly LibraryResultField[] =
  ['title', 'artist', 'duration', 'source', 'code', 'brand', 'date'];
export const MAX_LIBRARY_RESULT_FIELDS = 128;
const builtInColumnIds = Object.keys(LIBRARY_RESULT_FIELDS) as BuiltInLibraryResultField[];
const builtInCaptureKeys = new Set(Object.values(LIBRARY_RESULT_FIELDS).map(metadataFieldKey));

export type LibraryColumn = { id: LibraryResultField; label: string };

export function isCustomLibraryResultField(field: LibraryResultField): field is CustomLibraryResultField {
  return field.startsWith('custom:');
}

export function libraryColumns(versions: Iterable<{ metadataFields?: readonly CapturedMetadataField[] }>,
  selected: readonly LibraryResultField[]): LibraryColumn[] {
  const results = new Map<LibraryResultField, string>(builtInColumnIds.map(id => [id, LIBRARY_RESULT_FIELDS[id]]));
  for (const version of versions) for (const field of version.metadataFields ?? []) {
    const key = metadataFieldKey(field.name), id = `custom:${key}` as const;
    if (!builtInCaptureKeys.has(key) && !results.has(id)) results.set(id, field.name);
  }
  // Preferences keep columns from previously imported tracks, including a library
  // that was cleared or imported from an older settings snapshot.
  for (const id of selected) if (isCustomLibraryResultField(id) && !results.has(id)) results.set(id, id.slice(7));
  return [...results].map(([id, label]) => ({ id, label }));
}

export type LibraryResultMetadata = {
  durationSeconds?: number | null;
  bpm?: number;
  musicalKey?: string;
  dateAdded?: string;
  releaseDate?: string;
  djCatalogNumber?: string;
  filenameDjCode?: string;
  filenameTrackNumber?: string;
};

export function libraryDuration(value: unknown): number | undefined {
  if (typeof value === 'number') return value > 0 && value <= 86400 ? value : undefined;
  if (typeof value !== 'string') return undefined;
  const text = value.trim();
  const seconds = /^\d+(?:\.\d+)?$/.test(text) ? Number(text) :
    /^(?:\d+:)?\d+:[0-5]\d$/.test(text) ? text.split(':').reduce((result, part) => result * 60 + Number(part), 0) : NaN;
  return seconds > 0 && seconds <= 86400 ? seconds : undefined;
}

export function isLibraryResultField(value: unknown): value is LibraryResultField {
  if (typeof value !== 'string') return false;
  if (Object.hasOwn(LIBRARY_RESULT_FIELDS, value)) return true;
  const custom = value.startsWith('custom:') ? value.slice(7) : '';
  return validMetadataFieldName(custom) && custom === metadataFieldKey(custom) && !builtInCaptureKeys.has(custom);
}

export function parseLibraryResultFields(value: unknown): LibraryResultField[] {
  const columns = Array.isArray(value) ? value.map(field => field === 'custom:catalog number' ? 'catalogNumber' : field) : [];
  if (columns.length > MAX_LIBRARY_RESULT_FIELDS || !columns.every(isLibraryResultField) ||
      !columns.includes('title') || new Set(columns).size !== columns.length)
    throw new Error('Invalid library result fields. Keep the title field and list each field once.');
  return [...builtInColumnIds.filter(field => columns.includes(field)),
    // Brand is a new default next to DJ Code. Preserve older preferences that
    // predate Brand through the settings migration, rather than forcing it here.
    ...columns.filter(isCustomLibraryResultField)];
}

export function activeLibrarySort(sort: string): { field: LibraryResultField; direction: 'asc' | 'desc' } | null {
  const separator = sort.lastIndexOf('-');
  const field = sort.slice(0, separator), direction = sort.slice(separator + 1);
  return isLibraryResultField(field) && (direction === 'asc' || direction === 'desc') ? { field, direction } : null;
}

export function isLibraryResultSort(value: unknown): value is LibraryResultSort {
  return typeof value === 'string' &&
    (value === 'import-oldest' || value === 'import-newest' || activeLibrarySort(value) !== null);
}

export function cycleLibrarySort(sort: LibraryResultSort, field: LibraryResultField): LibraryResultSort {
  if (sort === `${field}-asc`) return `${field}-desc`;
  return sort === `${field}-desc` ? 'import-oldest' : `${field}-asc`;
}

const sortText = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true });

/** Sort display values without moving unavailable values to the top or changing equal-value order. */
export function compareLibrarySortValues(left: string | number | null | undefined, right: string | number | null | undefined,
  direction: 'asc' | 'desc'): number {
  const known = (value: typeof left): value is string | number => typeof value === 'number' ? Number.isFinite(value) : !!value?.trim();
  if (!known(left)) return known(right) ? 1 : 0;
  if (!known(right)) return -1;
  const order = typeof left === 'number' && typeof right === 'number' ? left - right : sortText.compare(String(left), String(right));
  return direction === 'asc' ? order : -order;
}

/** Calendar-day metadata is displayed as supplied rather than shifted to the host's time zone. */
export function libraryDate(value: unknown): string | undefined {
  if (typeof value !== 'string' || !/^\d{4}-?\d{2}-?\d{2}(?:$|T)/.test(value)) return undefined;
  const day = value.slice(0, value.indexOf('T') < 0 ? 10 : value.indexOf('T')).replace(/^(\d{4})(\d\d)(\d\d)$/, '$1-$2-$3');
  if (!/^\d{4}-\d\d-\d\d$/.test(day)) return undefined;
  const time = new Date(day + 'T00:00:00Z');
  return Number.isFinite(time.valueOf()) && time.toISOString().slice(0, 10) === day ? day : undefined;
}

export function libraryBpm(value: unknown): number | undefined {
  const number = typeof value === 'number' ? value : typeof value === 'string' && /^\d+(?:\.\d+)?$/.test(value.trim()) ? Number(value) : NaN;
  return number > 0 && number <= 1000 ? number : undefined;
}

export function libraryMusicalKey(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const key = value.trim();
  return /^(?:[A-G](?:#|♯|b|♭)?(?:\s*(?:major|minor|maj|min|m))?|\d{1,2}[AB])$/i.test(key) ? key : undefined;
}
