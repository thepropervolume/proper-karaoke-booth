import type { Version } from './index';
import type { Settings, SourceId, SourceVisibility } from './settings';
import { isManagedLibraryProvider } from './managed-library';

export function isCatalogOnlySource(source: SourceId): boolean {
  return source === 'sunfly' || source === 'stingray';
}

/** Determine discovery origin without confusing cached provider media with imports. */
export function sourceForVersion(version: Pick<Version, 'source' | 'discoveryOrigin'> & { catalogTrack?: unknown }): SourceId {
  if (isManagedLibraryProvider(version.source?.provider)) return version.source.provider;
  if (version.source?.provider === 'dropbox') return 'dropbox';
  if (version.source?.provider === 'karafun') return 'karafun';
  if (version.source?.provider === 'partytyme') return 'partytyme';
  if (version.source?.provider === 'singa') return 'singa';
  if (version.catalogTrack || version.source?.provider === 'youtube' && (version.source.brandSlug || version.discoveryOrigin === 'karaokenerds')) return 'karaokenerds';
  return version.source?.provider === 'youtube' ? 'youtube' : 'local';
}

/** Guest clients treat host-owned mounted and server files as Host Library recordings. */
export function guestSourceForVersion(version: Pick<Version, 'source' | 'discoveryOrigin'>): SourceId {
  const source = sourceForVersion(version);
  return isManagedLibraryProvider(source) ? 'local' : source;
}

export function sourceIsVisible(version: Pick<Version, 'source' | 'discoveryOrigin'> & { catalogTrack?: unknown }, visibility?: Partial<SourceVisibility>): boolean {
  const source = sourceForVersion(version);
  return source !== 'singa' && visibility?.[source] !== false;
}

export function searchSourceChoices(settings: Settings): SourceVisibility {
  return { ...settings.sourceVisibility, singa: false, youtube: settings.sourceVisibility.youtube && settings.youtubeSearchEnabled };
}

export function sourceSearchPatch(settings: Settings, sourceVisibility: SourceVisibility): Partial<Settings> {
  const enablesCatalog = (['karafun', 'partytyme', 'sunfly', 'stingray'] as const)
    .some(id => sourceVisibility[id] && !settings.sourceVisibility[id]);
  return { sourceVisibility, youtubeSearchEnabled: sourceVisibility.youtube,
    providerCatalogEnabled: settings.providerCatalogEnabled || enablesCatalog };
}
