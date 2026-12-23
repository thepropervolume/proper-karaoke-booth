export type MetadataFormat = 'artist-title' | 'title-artist' | 'filename';
type Field = 'artist' | 'title' | 'djCode' | 'trackNumber';
type Part = { literal: string } | { field: Field | undefined; label: string };
type Fields = Partial<Record<Field, string>> & { metadataFields?: CapturedMetadataField[] };

export type CapturedMetadataField = { name: string; value: string };
export const METADATA_TEMPLATE_FIELDS = [
  'Artist', 'Title', 'Track Name', 'DJ Code', 'Track Number', 'Brand', 'Key', 'BPM',
  'Duration', 'Source', 'Date Added', 'Filename', 'Catalog Number',
] as const;
export const MAX_CAPTURED_METADATA_FIELDS = 64;
export const MAX_FILENAME_METADATA_BATCH = 200;

export function metadataFieldKey(name: string): string {
  return name.normalize('NFKC').trim().replace(/\s+/gu, ' ').toLocaleLowerCase('en-US');
}

export function validMetadataFieldName(name: unknown): name is string {
  if (typeof name !== 'string' || name.length > 512 || /[{}\/\\\x00-\x1f\x7f]/u.test(name)) return false;
  const key = metadataFieldKey(name);
  return !!key && key.length <= 512 && !/[{}\/\\\x00-\x1f\x7f]/u.test(key);
}

export function validCapturedMetadata(value: unknown): value is CapturedMetadataField[] {
  if (!Array.isArray(value) || value.length > MAX_CAPTURED_METADATA_FIELDS) return false;
  const names = new Set<string>();
  for (const field of value) {
    if (!field || typeof field !== 'object' || !validMetadataFieldName(field.name) ||
        typeof field.value !== 'string' || !field.value.trim() || field.value.length > 4096 || /[\/\\\x00-\x1f\x7f]/u.test(field.value) ||
        Object.keys(field).some(key => key !== 'name' && key !== 'value')) return false;
    const key = metadataFieldKey(field.name);
    if (names.has(key)) return false;
    names.add(key);
  }
  return true;
}

export function capturedMetadataValue(fields: readonly CapturedMetadataField[] | undefined, field: string): string | undefined {
  return fields?.find(item => metadataFieldKey(item.name) === field)?.value;
}

export type ParsedMetadata = {
  title: string;
  artist: string;
  djCode?: string;
  trackNumber?: string;
  metadataFields?: CapturedMetadataField[];
  /** The first matching template wins; null indicates legacy fallback. */
  matchedTemplate: string | null;
  /** True if another parsing or a lower-priority template yields different metadata. */
  ambiguous: boolean;
};

/** Preserves the original filename-only behavior for existing settings. */
export function metadataFromFilename(stem: string, format: MetadataFormat): { title: string; artist: string } {
  const label = stem.trim();
  const split = label.indexOf(' - ');
  if (format === 'filename' || split <= 0 || !label.slice(split + 3).trim()) return { title: label, artist: '' };
  const first = label.slice(0, split).trim();
  const second = label.slice(split + 3).trim();
  return format === 'title-artist' ? { title: first, artist: second } : { title: second, artist: first };
}

function fieldName(name: string): Field | undefined {
  switch (name.replace(/[\s_-]/g, '').toLowerCase()) {
    case 'artist': return 'artist';
    case 'name': case 'nametitle': case 'title': case 'track': case 'trackname': return 'title';
    case 'djcode': return 'djCode';
    case 'tracknumber': return 'trackNumber';
    default: return undefined;
  }
}

function captureLabel(name: string): string {
  const key = name.replace(/[\s_-]/gu, '').toLowerCase();
  if (key === 'initialkey' || key === 'musicalkey') return 'Key';
  if (key === 'tempo') return 'BPM';
  return METADATA_TEMPLATE_FIELDS.find(label => label.replace(/ /g, '').toLowerCase() === key) ?? name.trim();
}

function compileTemplate(template: string): Part[] {
  if (!template || template.length > 512 || template !== template.trim() || template.includes('\\'))
    throw new Error('Each template must be 1–512 characters, without surrounding whitespace or backslashes. Use / between folders.');
  // Templates may include or omit the supported local media extension.
  const pattern = template.replace(/\.(?:mp4|tpvkit)$/i, '');
  const parts: Part[] = [];
  let hasTitle = false;
  let index = 0;
  while (index < pattern.length) {
    const open = pattern.indexOf('{', index);
    if (open < 0) {
      const literal = pattern.slice(index);
      if (literal.includes('}')) throw new Error('Unmatched brace in metadata template.');
      if (literal) parts.push({ literal });
      break;
    }
    // Both ${Artist} and {Artist} denote a field; $ is not a literal prefix.
    const literal = pattern.slice(index, open > index && pattern[open - 1] === '$' ? open - 1 : open);
    if (literal.includes('}')) throw new Error('Unmatched brace in metadata template.');
    if (literal) parts.push({ literal });
    const close = pattern.indexOf('}', open + 1);
    if (close < 0) throw new Error('Unmatched brace in metadata template.');
    const name = pattern.slice(open + 1, close);
    if (!validMetadataFieldName(name)) throw new Error('Metadata placeholders need a nonempty name without braces, slashes or control characters.');
    const field = fieldName(name);
    if (parts.length && 'field' in parts[parts.length - 1]) throw new Error('Metadata fields must be separated by a literal.');
    hasTitle ||= field === 'title';
    parts.push({ field, label: captureLabel(name) }); index = close + 1;
  }
  if (!hasTitle) throw new Error('Each template must include {title} or {trackName}.');
  if (template.startsWith('/') || template.endsWith('/') || template.includes('//'))
    throw new Error('Templates must describe complete path components separated by single slashes.');
  return parts;
}

/** Validate ordered templates at the settings boundary; an empty list uses the legacy format. */
export function validateMetadataTemplates(value: unknown): string[] {
  if (!Array.isArray(value) || value.length > 32 || !value.every(item => typeof item === 'string'))
    throw new Error('Metadata templates must be a list of at most 32 strings.');
  for (const template of value) compileTemplate(template);
  return [...value];
}

// Filename delimiters can occur inside artist/title text too. Explore bounded
// splits and report ambiguity rather than silently choosing incorrect metadata.
function matches(parts: Part[], input: string): { results: Fields[]; truncated: boolean } {
  const results: Fields[] = [];
  const resultKeys = new Set<string>();
  let steps = 0, truncated = false;
  const visit = (partIndex: number, offset: number, fields: Fields): void => {
    if (results.length >= 2) return;
    if (++steps > 4096) { truncated = true; return; }
    if (partIndex === parts.length) {
      if (offset === input.length) {
        const key = metadataKey(fields);
        if (!resultKeys.has(key)) { resultKeys.add(key); results.push(fields); }
      }
      return;
    }
    const part = parts[partIndex];
    if ('literal' in part) {
      if (input.startsWith(part.literal, offset)) visit(partIndex + 1, offset + part.literal.length, fields);
      return;
    }
    const following = parts[partIndex + 1];
    const literal = following && 'literal' in following ? following.literal : null;
    let end = literal === null ? input.length : input.indexOf(literal, offset);
    while (end >= 0) {
      const captured = input.slice(offset, end).trim();
      if (captured && captured.length <= 4096 && !/[\/\\\x00-\x1f\x7f]/u.test(captured) && (part.field !== 'trackNumber' || /^\d+$/.test(captured))) {
        const previous = part.field ? fields[part.field] : undefined;
        // Repeated known fields constrain the match rather than overwriting
        // one another. Preserve the first spelling, ignoring case differences.
        if (part.field) {
          if (previous === undefined || previous.toLocaleLowerCase('en-US') === captured.toLocaleLowerCase('en-US'))
            visit(partIndex + 1, end, previous === undefined ? { ...fields, [part.field]: captured } : fields);
        } else {
          // Earlier templates used arbitrary placeholders to consume segments.
          // When repeated, keep the first value without invalidating that match.
          const existing = fields.metadataFields ?? [];
          const alreadyCaptured = capturedMetadataValue(existing, metadataFieldKey(part.label)) !== undefined;
          visit(partIndex + 1, end, alreadyCaptured || existing.length >= MAX_CAPTURED_METADATA_FIELDS ? fields :
            { ...fields, metadataFields: [...existing, { name: part.label, value: captured }] });
        }
      }
      if (literal === null || results.length >= 2 || truncated) break;
      end = input.indexOf(literal, end + 1);
    }
  };
  visit(0, 0, {});
  return { results, truncated };
}

function metadataKey(fields: Fields): string {
  const custom = fields.metadataFields?.map(field => [metadataFieldKey(field.name), field.value]).sort((a, b) => a[0].localeCompare(b[0]));
  return JSON.stringify([fields.title ?? '', fields.artist ?? '', fields.djCode ?? '', fields.trackNumber ?? '', custom ?? []]);
}

/** Match against the path suffix; / or \\ in a source path both delimit folders.
 * The first matching template and first valid split win. Ambiguity is exposed,
 * so callers may offer a review instead of treating inferred values as certain. */
export function metadataFromPath(path: string, templates: readonly string[], fallback: MetadataFormat): ParsedMetadata {
  const components = path.replace(/\\/g, '/').split('/').filter(Boolean);
  const filename = (components.pop() ?? '').replace(/\.(?:mp4|tpvkit)$/i, '');
  const stem = filename.trim();
  components.push(filename);
  let winner: { fields: Fields; template: string } | undefined;
  let ambiguous = false;
  for (const template of templates) {
    const count = template.split('/').length;
    if (components.length < count) continue;
    const parts = compileTemplate(template);
    const input = components.slice(-count).join('/');
    const match = matches(parts, input);
    if (match.truncated) ambiguous = true;
    for (const fields of match.results) {
      if (!winner) winner = { fields, template };
      else if (metadataKey(fields) !== metadataKey(winner.fields)) ambiguous = true;
    }
  }
  if (!winner) return { ...metadataFromFilename(stem, fallback), matchedTemplate: null, ambiguous };
  return { title: winner.fields.title!, artist: winner.fields.artist ?? '',
    ...(winner.fields.djCode ? { djCode: winner.fields.djCode } : {}),
    ...(winner.fields.trackNumber ? { trackNumber: winner.fields.trackNumber } : {}),
    ...(winner.fields.metadataFields?.length ? { metadataFields: winner.fields.metadataFields } : {}),
    matchedTemplate: winner.template, ambiguous };
}
