import { isSubscribedCatalogSource } from '../domain/guest-sources';
import type { SourceId } from '../domain/settings';
import type { GuestView } from '../remote/client';

/** The host advertises enabled search sources and confirms paid access separately. */
export function canShowRoomCatalogSource(source: SourceId | undefined, view: GuestView | null, online: boolean): boolean {
  if (!source) return true;
  const enabled = view?.snapshot?.sources?.includes(source);
  if (!isSubscribedCatalogSource(source)) return enabled ?? true;
  return online && view?.joined === true && view.connection === 'live' && enabled === true &&
    view.snapshot?.subscribedSources?.includes(source) === true;
}
