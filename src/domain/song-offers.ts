import { isProfileSlug } from './room-profile-links';
import { partnerIds, type SingerPartners } from './performers';

export const SONG_OFFERS_HEADER = 'x-tpv-song-offers';
export const SONG_INVITATIONS_HEADER = 'x-tpv-song-invitations';
export const SONG_INVITATIONS_HOST_HEADER = 'x-tpv-song-invitations-host';

export const SONG_OFFER_BONUS = 50;
export const MAX_SONG_OFFERS = 100;
export const MAX_OPEN_SONG_OFFERS = 30;
export const MAX_OFFERS_PER_REQUESTER = 3;

export type SongOfferStatus = 'offered' | 'open' | 'claimed' | 'fulfilled' | 'closed';
export type SongOffer = {
  id: string; scope: string; versionId: string; requesterId: string; targetId: string; status: SongOfferStatus;
  claim?: { singerId: string; requestId: string };
};
export type SongInvitationMode = 'duet' | 'challenge';
export type SongInvitation = SongOffer & { mode: SongInvitationMode };
export const isSongInvitationMode = (value: unknown): value is SongInvitationMode => value === 'duet' || value === 'challenge';
export function invitationMatchesRequest(invitation: SongInvitation, request: SingerPartners & { singerId: string | null; versionId: string }): boolean {
  if (request.singerId !== invitation.targetId || request.versionId !== invitation.versionId) return false;
  const partners = partnerIds(request);
  return invitation.mode === 'duet' ? partners.length === 1 && partners[0] === invitation.requesterId : partners.length === 0;
}
export function allSongOffers(state: { songOffers?: SongOffer[]; songInvitations?: SongInvitation[] }): (SongOffer | SongInvitation)[] {
  return [...state.songOffers ?? [], ...state.songInvitations ?? []];
}
type CommandIdentity = { commandId: string; showId: string; hostEpoch: string; expectedRevision: number };
export type SongOfferInput = CommandIdentity & (
  { action: 'offer'; targetId: string; versionId: string; mode?: SongInvitationMode } |
  { action: 'accept' | 'decline' | 'claim'; offerId: string }
);
export type SongOfferBoard = {
  revision: number;
  pointsEnabled: boolean;
  singers: { id: string; name: string; invitationEligible?: true; profileSlug?: string }[];
  offers: { id: string; title: string; artist: string; requester: string; target?: string; requesterProfileSlug?: string; targetProfileSlug?: string;
    status: SongOfferStatus; direction: 'incoming' | 'open' | 'sent'; mode?: SongInvitationMode }[];
};

const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const exact = (value: Record<string, unknown>, fields: string[]) => Object.keys(value).length === fields.length &&
  fields.every(field => Object.hasOwn(value, field));
const id = (value: unknown): value is string => typeof value === 'string' && /^[a-z0-9_-]{8,128}$/i.test(value);
const offerId = (value: unknown): value is string => typeof value === 'string' && value.length <= 300 && /^[a-z0-9_-]+$/i.test(value);
const revision = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
export const validSongOfferLabel = (value: unknown, max: number, allowEmpty = false): value is string =>
  typeof value === 'string' && value.length <= max && (allowEmpty || !!value.trim()) && !/[\x00-\x1f\x7f\ufffd]/u.test(value);

export function parseSongOfferInput(value: unknown, invitations = false): SongOfferInput | null {
  if (!record(value) || !id(value.commandId) || !id(value.showId) || !id(value.hostEpoch) || !revision(value.expectedRevision)) return null;
  const required = ['commandId', 'showId', 'hostEpoch', 'expectedRevision', 'action'];
  const identity = { commandId: value.commandId, showId: value.showId, hostEpoch: value.hostEpoch, expectedRevision: value.expectedRevision };
  if (value.action === 'offer' && exact(value, [...required, 'targetId', 'versionId', ...(invitations ? ['mode'] : [])]) &&
      id(value.targetId) && id(value.versionId) && (!invitations || isSongInvitationMode(value.mode)))
    return { ...identity, action: 'offer', targetId: value.targetId, versionId: value.versionId,
      ...(isSongInvitationMode(value.mode) && { mode: value.mode }) };
  if ((invitations ? ['accept', 'decline'] : ['accept', 'decline', 'claim']).some(action => action === value.action) &&
      exact(value, [...required, 'offerId']) && offerId(value.offerId))
    return { ...identity, action: value.action as 'accept' | 'decline' | 'claim', offerId: value.offerId };
  return null;
}

/** Whitelist the public room projection. Private offer and account identifiers stay on the host. */
export function parseSongOfferBoard(value: unknown, invitations = false, includeProfileLinks = true): SongOfferBoard | null {
  if (!record(value) || !exact(value, ['revision', 'pointsEnabled', 'singers', 'offers']) || !revision(value.revision) ||
      typeof value.pointsEnabled !== 'boolean' || !Array.isArray(value.singers) || value.singers.length > 200 ||
      !Array.isArray(value.offers) || value.offers.length > MAX_SONG_OFFERS * (invitations ? 2 : 1)) return null;
  const singers: SongOfferBoard['singers'] = [], offers: SongOfferBoard['offers'] = [];
  for (const singer of value.singers) {
    if (!record(singer) || !exact(singer, ['id', 'name', ...(invitations && Object.hasOwn(singer, 'invitationEligible') ? ['invitationEligible'] : []), ...(Object.hasOwn(singer, 'profileSlug') ? ['profileSlug'] : [])]) ||
      !id(singer.id) || !validSongOfferLabel(singer.name, 100) ||
      includeProfileLinks && singer.profileSlug !== undefined && !isProfileSlug(singer.profileSlug) ||
      (Object.hasOwn(singer, 'invitationEligible') && (!invitations || singer.invitationEligible !== true))) return null;
    singers.push({ id: singer.id, name: singer.name, ...(includeProfileLinks && isProfileSlug(singer.profileSlug) && { profileSlug: singer.profileSlug }), ...(singer.invitationEligible === true ? { invitationEligible: true } : {}) });
  }
  for (const offer of value.offers) {
    if (!record(offer) || !exact(offer, ['id', 'title', 'artist', 'requester', 'status', 'direction',
      ...(Object.hasOwn(offer, 'target') ? ['target'] : []), ...(invitations && Object.hasOwn(offer, 'mode') ? ['mode'] : []), ...(Object.hasOwn(offer, 'requesterProfileSlug') ? ['requesterProfileSlug'] : []),
      ...(Object.hasOwn(offer, 'targetProfileSlug') ? ['targetProfileSlug'] : [])]) ||
      includeProfileLinks && (offer.requesterProfileSlug !== undefined && !isProfileSlug(offer.requesterProfileSlug) ||
        offer.targetProfileSlug !== undefined && (!isProfileSlug(offer.targetProfileSlug) || offer.target === undefined)) ||
      !offerId(offer.id) || !validSongOfferLabel(offer.title, 500) || !validSongOfferLabel(offer.artist, 500, true) ||
      !validSongOfferLabel(offer.requester, 100) || typeof offer.status !== 'string' || !['offered', 'open', 'claimed', 'fulfilled', 'closed'].includes(offer.status) ||
      typeof offer.direction !== 'string' || !['incoming', 'open', 'sent'].includes(offer.direction) ||
      (offer.direction === 'incoming' && offer.status !== 'offered') || (offer.direction === 'open' && offer.status !== 'open') ||
      (offer.direction !== 'sent' && Object.hasOwn(offer, 'target')) ||
      (Object.hasOwn(offer, 'mode') && (!invitations || !isSongInvitationMode(offer.mode) || offer.status === 'open' || offer.direction === 'open')) ||
      (offer.target !== undefined && !validSongOfferLabel(offer.target, 100))) return null;
    offers.push({ id: offer.id, title: offer.title, artist: offer.artist, requester: offer.requester,
      ...(includeProfileLinks && isProfileSlug(offer.requesterProfileSlug) && { requesterProfileSlug: offer.requesterProfileSlug }),
      ...(includeProfileLinks && isProfileSlug(offer.targetProfileSlug) && { targetProfileSlug: offer.targetProfileSlug }),
      status: offer.status as SongOfferStatus, direction: offer.direction as SongOfferBoard['offers'][number]['direction'],
      ...(typeof offer.target === 'string' ? { target: offer.target } : {}),
      ...(isSongInvitationMode(offer.mode) ? { mode: offer.mode } : {}) });
  }
  return { revision: value.revision, pointsEnabled: value.pointsEnabled, singers, offers };
}
