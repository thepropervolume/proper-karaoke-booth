import { isSubscribedCatalogSource } from '../domain/guest-sources';
import type { SourceId } from '../domain/settings';
import type { GuestView } from '../remote/client';

/** Keep the last host grant for context until a new snapshot changes it. */
export function hasRoomCatalogSourceGrant(source: SourceId | undefined, view: GuestView | null): boolean {
  if (!source) return true;
  const enabled = view?.snapshot?.sources?.includes(source);
  if (!isSubscribedCatalogSource(source)) return enabled ?? true;
  return view?.joined === true && enabled === true &&
    view.snapshot?.subscribedSources?.includes(source) === true;
}

/** Paid results are visible only with fresh, live confirmation from the joined host. */
export function canShowRoomCatalogSource(source: SourceId | undefined, view: GuestView | null, online: boolean): boolean {
  return hasRoomCatalogSourceGrant(source, view) &&
    (!isSubscribedCatalogSource(source) || online && view?.connection === 'live');
}
