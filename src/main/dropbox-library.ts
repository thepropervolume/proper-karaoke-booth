import { randomUUID } from 'node:crypto';
import type { ShowState } from '../domain';
import { metadataFromPath } from '../domain/metadata';
import type { Settings } from '../domain/settings';
import type { DropboxSource } from '../domain/streaming-source';
import type { DropboxVideo } from './dropbox-api';

export function indexDropboxFolder(state: ShowState, folderId: string, accountScope: string, videos: DropboxVideo[],
  settings: Pick<Settings, 'metadataTemplates' | 'metadataFormat'>): ShowState {
  const byFile = new Map(videos.map(video => [video.id, video]));
  const versions = state.versions.map(version => {
    const old = version.source;
    if (old?.provider !== 'dropbox' || old.accountScope !== accountScope) return version;
    if (!byFile.delete(old.fileId)) {
      return old.folderId === folderId ? { ...version, removedFromLibrary: true as const } : version;
    }
    const { removedFromLibrary: _removed, ...rest } = version;
    return { ...rest, source: { ...old, folderId } };
  });
  for (const video of byFile.values()) {
    const { title, artist, djCode, trackNumber, metadataFields, matchedTemplate, ambiguous } =
      metadataFromPath(video.path, settings.metadataTemplates, settings.metadataFormat);
    const source: DropboxSource = { provider: 'dropbox', accountScope, folderId, fileId: video.id };
    versions.push({ id: randomUUID(), title: title.trim() || video.name, artist, rating: 'unrated', source,
      ...(djCode ? { djCode } : {}), ...(trackNumber ? { trackNumber } : {}), ...(metadataFields ? { metadataFields } : {}),
      ...(matchedTemplate ? { metadataTemplate: matchedTemplate } : {}), metadataAmbiguous: ambiguous });
  }
  return { ...state, revision: state.revision + 1, versions };
}
