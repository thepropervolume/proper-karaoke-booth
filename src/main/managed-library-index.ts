import { createHash, randomUUID } from 'node:crypto';
import type { ShowState } from '../domain';
import { metadataFromPath } from '../domain/metadata';
import type { Settings } from '../domain/settings';
import type { ManagedLibraryProvider } from '../domain/managed-library';

export type ManagedLibraryEntry = { id: string; name: string; revision: string };
export const managedContentRevision = (revision: string) => createHash('sha256').update(revision).digest('hex');

export function indexManagedLibrary(
  state: ShowState, provider: ManagedLibraryProvider, libraryId: string, files: readonly ManagedLibraryEntry[],
  settings: Pick<Settings, 'metadataTemplates' | 'metadataFormat'>,
): ShowState {
  const byId = new Map(files.map(file => [file.id, file]));
  const dateAdded = new Date().toISOString().slice(0, 10);
  const versions = state.versions.map(version => {
    const old = version.source;
    if (old?.provider !== provider || old.libraryId !== libraryId) return version;
    const file = byId.get(old.fileId);
    if (!file) return version.removedFromLibrary ? version : { ...version, removedFromLibrary: true as const };
    byId.delete(old.fileId);
    const { removedFromLibrary: _removed, ...rest } = version;
    const contentRevision = managedContentRevision(file.revision);
    return old.contentRevision === contentRevision ? rest : { ...rest, source: { ...old, contentRevision }, rating: 'unrated' as const };
  });
  for (const file of byId.values()) {
    const parsed = metadataFromPath(file.name, settings.metadataTemplates, settings.metadataFormat);
    versions.push({
      id: randomUUID(), title: parsed.title.trim() || file.name, artist: parsed.artist, rating: 'unrated',
      localAddedDate: dateAdded, source: { provider, libraryId, fileId: file.id, contentRevision: managedContentRevision(file.revision) },
      ...(parsed.djCode ? { djCode: parsed.djCode } : {}),
      ...(parsed.trackNumber ? { trackNumber: parsed.trackNumber } : {}),
      ...(parsed.metadataFields ? { metadataFields: parsed.metadataFields } : {}),
      ...(parsed.matchedTemplate ? { metadataTemplate: parsed.matchedTemplate } : {}),
      metadataAmbiguous: parsed.ambiguous,
    });
  }
  return { ...state, revision: state.revision + 1, versions };
}
