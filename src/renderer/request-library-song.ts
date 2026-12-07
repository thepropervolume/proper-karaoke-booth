import type { Command } from '../domain/index';
import type { CatalogRequestInput } from '../domain/catalog-request';
import type { LibrarySearchVersion } from '../domain/unified-library';
type Result = { ok: boolean; error?: string; notice?: string; versionId?: string };

/** Catalog selection is committed and queued by the authority; the renderer never imports first. */
export function requestLibrarySong(version: LibrarySearchVersion, singerId: string | null, requestId: string, bridge: {
  requestCatalogTrack(input: CatalogRequestInput): Promise<Result>;
  command(command: Command): Promise<Result>;
}, additionalSingerIds: readonly string[] = []): Promise<Result> {
  const assignment = { singerId, requestId, ...(additionalSingerIds.length ? { additionalSingerIds } : {}) };
  return version.catalogTrack ? bridge.requestCatalogTrack({ track: version.catalogTrack, ...assignment }) :
    bridge.command({ type: 'request', versionId: version.id, ...assignment });
}
