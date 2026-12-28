import { isGuestSource } from '../domain/guest-sources';
import { isCatalogOnlySource } from '../domain/source-visibility';
import { supportsSingerRequestAdjustments } from '../shared/track-adjustments';

export function roomSupportsRequestAdjustments(
  capabilities: { requestAdjustments?: true; requestAdjustmentsAllSources?: true } | null | undefined,
  source?: string,
  unavailable?: boolean,
): boolean {
  if (!capabilities?.requestAdjustments || unavailable) return false;
  return capabilities.requestAdjustmentsAllSources && source !== undefined
    ? isGuestSource(source) && !isCatalogOnlySource(source)
    : supportsSingerRequestAdjustments(source);
}
