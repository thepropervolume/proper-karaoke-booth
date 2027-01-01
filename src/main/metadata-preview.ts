import { createHash } from 'node:crypto';
import { KARAOKE_FILENAME_EXTENSION, MAX_FILENAME_METADATA_BATCH, metadataFieldKey, metadataForImport, validCapturedMetadata, type MetadataFormat } from '../domain/metadata';
import type { ShowState, Version } from '../domain';

type PreviewMedia = (id: string) => { path: string; sourcePath?: string } | undefined;
export type MetadataProposal = {
  id: string; filename: string; oldArtist: string; oldTitle: string; artist: string; title: string; ambiguous: boolean;
  token: string; changed: boolean; fields: { name: string; before: string; after: string }[];
};
export type MetadataApplySelection = { id: string; token: string };
export type MetadataApplyResult = { updated: number; failedIds: string[] };

function proposal(version: Version, media: PreviewMedia, templates: readonly string[], fallback: MetadataFormat, includeUnchanged = false) {
  if (version.source || version.removedFromLibrary) return null;
  const stored = media(version.id);
  const path = stored?.sourcePath ?? stored?.path;
  // ZIP imports take metadata from the matched CDG member. The stored source
  // names the container only, so re-parsing it would silently rename the song.
  if (!path || /\.zip$/i.test(path) || !(version.localFormat === 'tpvkit' ? /\.tpvkit$/i.test(path) : KARAOKE_FILENAME_EXTENSION.test(path))) return null;
  const parsed = metadataForImport(path, templates, fallback);
  if (!parsed.matchedTemplate || !parsed.title.trim() || parsed.title.length > 500 || parsed.artist.length > 500) return null;
  // A template can capture a subset of the metadata. Preserve the previously
  // saved optional fields that this pattern did not describe.
  const fields = new Map((version.metadataFields ?? []).map(field => [metadataFieldKey(field.name), field]));
  for (const field of parsed.metadataFields ?? []) fields.set(metadataFieldKey(field.name), field);
  const captured = [...fields.values()];
  if (!validCapturedMetadata(captured)) return null;
  const next: Version = { ...version, artist: parsed.artist, title: parsed.title, metadataTemplate: parsed.matchedTemplate,
    metadataAmbiguous: false, ...(parsed.djCode ? { djCode: parsed.djCode } : {}),
    ...(parsed.trackNumber ? { trackNumber: parsed.trackNumber } : {}),
    ...(captured.length ? { metadataFields: captured } : {}) };
  const extracted = [
    { name: 'Artist', before: version.artist, after: next.artist },
    { name: 'Title', before: version.title, after: next.title },
    { name: 'DJ Code', before: version.djCode ?? '', after: next.djCode ?? '' },
    { name: 'Track Number', before: version.trackNumber ?? '', after: next.trackNumber ?? '' },
    ...(parsed.metadataFields ?? []).map(({ name, value }) => ({
      name, before: version.metadataFields?.find(field => metadataFieldKey(field.name) === metadataFieldKey(name))?.value ?? '', after: value,
    })),
  ].filter(field => field.after || field.before && field.before !== field.after);
  const changes = extracted.filter(field => field.before !== field.after);
  if (!changes.length && !includeUnchanged) return null;
  const token = createHash('sha256').update(JSON.stringify([path, templates, fallback, version, next])).digest('hex');
  const result: MetadataProposal = { id: version.id, filename: path.split(/[\\/]/).pop() ?? '', oldArtist: version.artist,
    oldTitle: version.title, artist: parsed.artist, title: parsed.title, ambiguous: parsed.ambiguous, token, changed: changes.length > 0, fields: includeUnchanged ? extracted : changes };
  return { result, next };
}

// The Library refresh button is an explicit request to apply all saved templates.
// Apply against one state revision and commit once, regardless of preview page size.
export function refreshFilenameMetadata(state: ShowState, media: PreviewMedia, templates: readonly string[], fallback: MetadataFormat) {
  let updated = 0;
  const versions = state.versions.map(version => {
    const match = proposal(version, media, templates, fallback);
    if (!match) return version;
    updated++;
    return match.next;
  });
  return { state: updated ? { ...state, versions, revision: state.revision + 1 } : state, updated };
}

/** Preferences retains the selective review workflow. */
export function previewMetadata(versions: readonly Version[], media: PreviewMedia,
  templates: readonly string[], fallback: MetadataFormat, includeUnchanged = false): MetadataProposal[] {
  return versions.flatMap(version => {
    const planned = proposal(version, media, templates, fallback, includeUnchanged);
    return planned ? [planned.result] : [];
  });
}

/** Recompute the reviewed changes against the authoritative state and saved preferences before writing. */
export function applyFilenameMetadata(state: ShowState, selected: unknown, media: PreviewMedia,
  templates: readonly string[], fallback: MetadataFormat): { state: ShowState; result: MetadataApplyResult } {
  if (!Array.isArray(selected) || selected.length === 0 || selected.length > MAX_FILENAME_METADATA_BATCH ||
      selected.some(item => !item || typeof item !== 'object' || typeof item.id !== 'string' || item.id.length > 200 ||
        typeof item.token !== 'string' || !/^[a-f0-9]{64}$/.test(item.token)) ||
      new Set(selected.map(item => item.id)).size !== selected.length) throw new Error('Invalid filename metadata selection.');
  const requested = new Map<string, string>(selected.map(({ id, token }: MetadataApplySelection) => [id, token]));
  const failedIds = new Set(requested.keys());
  const versions = state.versions.map(version => {
    const token = requested.get(version.id);
    if (!token) return version;
    const planned = proposal(version, media, templates, fallback);
    if (!planned || planned.result.token !== token) return version;
    failedIds.delete(version.id);
    return planned.next;
  });
  const updated = requested.size - failedIds.size;
  return { state: updated ? { ...state, versions, revision: state.revision + 1 } : state, result: { updated, failedIds: [...failedIds] } };
}
