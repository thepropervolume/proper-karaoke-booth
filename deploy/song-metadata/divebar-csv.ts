import { createHash } from 'node:crypto';

export const DIVEBAR_IDENTITY_NAMESPACE = 'divebar-relative-path-v1';
const HEADER = ['brand', 'dj_code', 'artist', 'track_name', 'date_modified', 'source_path', 'review'] as const;
const MAX_BYTES = 32 * 1024 * 1024;
const MAX_ROWS = 100_000;
const MAX_PATH_LENGTH = 1024;

export type DivebarCsvRow = {
  sourcePath: string;
  identity: string;
  brand: string;
  djCode: string | null;
  artist: string | null;
  trackName: string | null;
  dateModified: string | null;
  review: string | null;
};

export type DivebarCsv = { sha256: string; rows: DivebarCsvRow[] };

function rowError(row: number, detail: string): Error {
  return new Error(`DiveBar CSV row ${row} ${detail}.`);
}

/** Windows-style path identity is case-insensitive and keeps accents distinct. */
export function divebarPathIdentity(path: string): string {
  const segments = path.replaceAll('\\', '/').normalize('NFC').split('/');
  const illegal = /[<>:"|?*\p{Cc}\p{Cf}]|[. ]$/u;
  const reserved = /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/iu;
  if ([...path].length > MAX_PATH_LENGTH || segments.some(segment =>
    !segment || segment === '.' || segment === '..' || illegal.test(segment) || reserved.test(segment))) {
    throw new Error('Invalid relative source path.');
  }
  const canonical = segments.join('/').toLowerCase().normalize('NFC');
  return createHash('sha256').update(DIVEBAR_IDENTITY_NAMESPACE + '\0' + canonical).digest('hex');
}

/** Read logical CSV records, including escaped quotes and embedded line breaks. */
function* records(text: string): Generator<string[]> {
  let fields: string[] = [], value = '', position = 1;
  let quoted = false, closedQuote = false;
  const appendField = () => {
    if (fields.length === HEADER.length) throw rowError(position, 'has too many fields');
    fields.push(value);
    value = '';
    closedQuote = false;
  };

  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (quoted) {
      if (char !== '"') value += char;
      else if (text[i + 1] === '"') { value += '"'; i++; }
      else { quoted = false; closedQuote = true; }
    } else if (char === ',') {
      appendField();
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && text[++i] !== '\n') throw rowError(position, 'has an invalid record separator');
      appendField();
      yield fields;
      fields = [];
      position++;
    } else if (char === '"' && !value && !closedQuote) {
      quoted = true;
    } else {
      if (char === '"' || closedQuote) throw rowError(position, 'has invalid CSV quoting');
      value += char;
    }
  }

  if (quoted) throw rowError(position, 'has an unterminated quoted field');
  if (fields.length || value || closedQuote) {
    appendField();
    yield fields;
  }
}

function optionalText(value: string, maximum: number, row: number, column: typeof HEADER[number]): string | null {
  if (/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/u.test(value) || [...value].length > maximum) {
    throw rowError(row, `has an invalid ${column}`);
  }
  return value.trim() ? value : null;
}

function calendarDate(value: string, row: number): string | null {
  if (!value.trim()) return null;
  if (!/^[1-9]\d{3}-\d{2}-\d{2}$/u.test(value)) throw rowError(row, 'has an invalid date_modified');
  const date = new Date(value + 'T00:00:00.000Z');
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
    throw rowError(row, 'has an invalid date_modified');
  }
  return value;
}

/** Validate and plan a private source snapshot without accessing files or a database. */
export function parseDivebarCsv(bytes: Uint8Array): DivebarCsv {
  if (bytes.byteLength === 0 || bytes.byteLength > MAX_BYTES) throw new Error('Invalid DiveBar CSV file size.');
  let text: string;
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
  catch { throw new Error('DiveBar CSV is not valid UTF-8.'); }

  const input = records(text);
  const header = input.next().value;
  if (!header || header.length !== HEADER.length || HEADER.some((name, index) => header[index] !== name)) {
    throw rowError(1, 'does not have the expected header');
  }
  const rows: DivebarCsvRow[] = [];
  const seen = new Map<string, number>();
  for (const fields of input) {
    const row = rows.length + 2;
    if (rows.length === MAX_ROWS) throw rowError(row, 'exceeds the row limit');
    if (fields.length !== HEADER.length) throw rowError(row, 'does not have the expected fields');
    const [rawBrand, rawCode, rawArtist, rawTitle, rawDate, sourcePath, rawReview] = fields;
    const brand = optionalText(rawBrand, 200, row, 'brand');
    if (brand === null) throw rowError(row, 'has a missing brand');

    let identity: string;
    try { identity = divebarPathIdentity(sourcePath); }
    catch { throw rowError(row, 'has an invalid relative source_path'); }
    const previous = seen.get(identity);
    if (previous !== undefined) throw rowError(row, `duplicates the source_path identity from row ${previous}`);
    seen.set(identity, row);

    rows.push({
      sourcePath, identity, brand,
      djCode: optionalText(rawCode, 200, row, 'dj_code'),
      artist: optionalText(rawArtist, 500, row, 'artist'),
      trackName: optionalText(rawTitle, 500, row, 'track_name'),
      dateModified: calendarDate(rawDate, row),
      review: optionalText(rawReview, 500, row, 'review'),
    });
  }
  if (!rows.length) throw new Error('DiveBar CSV has no catalog rows.');
  return { sha256: createHash('sha256').update(bytes).digest('hex'), rows };
}
