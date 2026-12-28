/** Validate public guest DTOs before a response can change client identity or receipts. */
import type { Outcome, RequestStatus } from '../domain';
import { isGuestRecordingId, isGuestSource, isGuestSourceList, isSubscribedCatalogSourceList, type SubscribedCatalogSource } from '../domain/guest-sources';
import type { SourceId } from '../domain/settings';
import type { RecordingKey } from '../domain/song-rating';
import type { GuestAdmission, GuestSnapshot, GuestTransport, Song } from './client';
import { isBoothName, isProfileSlug } from '../domain/room-profile-links';
import { projectGuestStage } from '../domain/guest-stage';
import { projectSongMetadata } from '../domain/guest-song-metadata';
import { isGuestCatalogVersion } from '../domain/guest-catalog-search';
import { parseGuestRoomRules } from '../domain/room-rules';
import { parseSingerInboxEvents } from '../domain/singer-inbox';

const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const fields = (value: Record<string, unknown>, required: string[], optional: string[] = []) =>
  required.every(key => Object.hasOwn(value, key)) && Object.keys(value).every(key => required.includes(key) || optional.includes(key));
const integer = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0;
const id = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9_-]{8,128}$/.test(value);
const text = (value: unknown, max: number, minimum = 0): value is string => typeof value === 'string' && value.length >= minimum && value.length <= max && (minimum === 0 || value.trim().length > 0) && !/[\u0000-\u001f\u007f\ufffd]/u.test(value);
const invalid = (): never => { throw new Error('The show response could not be validated.'); };
const statuses = new Set<RequestStatus>(['pending', 'accepted', 'staged', 'playing', 'completed', 'skipped', 'removed', 'rejected', 'withdrawn']);

function songs(value: unknown, limit: number): Song[] {
  if (!Array.isArray(value) || value.length > limit) return invalid();
  const seen = new Set<string>(), result: Song[] = [];
  for (const item of value) {
    if (!record(item) || !fields(item, ['id', 'title', 'artist'], ['source', 'recordingId', 'metadata']) || !id(item.id) || seen.has(item.id) || !text(item.title, 500, 1) || !text(item.artist, 500) ||
        item.source !== undefined && !isGuestSource(item.source) || item.recordingId !== undefined && !isGuestRecordingId(item.recordingId, item.source)) return invalid();
    seen.add(item.id);
    const metadata = projectSongMetadata(item.metadata);
    result.push({ id: item.id, title: item.title, artist: item.artist,
      ...(item.source !== undefined ? { source: item.source as SourceId } : {}),
      ...(item.recordingId !== undefined ? { recordingId: item.recordingId as RecordingKey } : {}), ...(metadata ? { metadata } : {}) });
  }
  return result;
}

export function parseGuestAdmission(value: unknown): GuestAdmission {
  if (!record(value) || !fields(value, ['showId', 'hostEpoch', 'revision'], ['singerIdentity']) || !id(value.showId) || !id(value.hostEpoch) ||
      !integer(value.revision) || Object.hasOwn(value, 'singerIdentity') && value.singerIdentity !== true) return invalid();
  return { showId: value.showId, hostEpoch: value.hostEpoch, revision: value.revision, ...(value.singerIdentity === true ? { singerIdentity: true } : {}) };
}

export function parseGuestJoinConflict(value: unknown): 'REVISION_CONFLICT' | 'NAME_TAKEN' | 'SINGER_PERFORMING' | undefined {
  if (!record(value) || !fields(value, ['error'])) return;
  const { error } = value;
  if (error === 'REVISION_CONFLICT' || error === 'NAME_TAKEN' || error === 'SINGER_PERFORMING') return error;
}

export function parseGuestJoin(value: unknown): { session: string; singerId: string } {
  if (!record(value) || !fields(value, ['session', 'singerId']) || typeof value.session !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(value.session) || !id(value.singerId)) return invalid();
  return { session: value.session, singerId: value.singerId };
}

export function parseGuestCatalog(value: unknown, offset: number, limit: number): Awaited<ReturnType<GuestTransport['catalog']>> {
  if (!record(value) || !fields(value, ['revision', 'items', 'nextOffset'], ['catalogVersion']) || !integer(value.revision) || !integer(offset) || !Number.isInteger(limit) || limit < 1 || limit > 100 ||
      (value.catalogVersion !== undefined && !isGuestCatalogVersion(value.catalogVersion)) ||
      !(value.nextOffset === null || integer(value.nextOffset) && value.nextOffset === offset + limit)) return invalid();
  const items = songs(value.items, limit);
  if (value.nextOffset !== null && items.length !== limit) return invalid();
  return { revision: value.revision, items, nextOffset: value.nextOffset, ...(value.catalogVersion ? { catalogVersion: value.catalogVersion } : {}) };
}

export function parseGuestSnapshot(value: unknown): GuestSnapshot {
  if (!record(value) || !fields(value, ['showId', 'hostEpoch', 'revision', 'singerId', 'singerName', 'catalog', 'catalogNextOffset', 'requests'], ['unavailableUntilMs', 'serverNowMs', 'requestsTruncated', 'applauseEnabled', 'applauseCredits', 'points', 'photoEnabled', 'photoReviewRequired', 'photoLive', 'sources', 'stage', 'songOffersEnabled', 'songInvitationsEnabled', 'requestAdjustments', 'requestAdjustmentsAllSources', 'subscribedSources', 'catalogOrder', 'catalogVersion', 'catalogSourceFilter', 'roomRules', 'singerInbox', 'roomBrand', 'singerProfileSlug']) ||
      !id(value.showId) || !id(value.hostEpoch) || !integer(value.revision) || !id(value.singerId) || !text(value.singerName, 100) ||
      value.roomBrand !== undefined && !isBoothName(value.roomBrand) || value.singerProfileSlug !== undefined && !isProfileSlug(value.singerProfileSlug) ||
      value.unavailableUntilMs !== undefined && !integer(value.unavailableUntilMs) || value.serverNowMs !== undefined && !integer(value.serverNowMs) ||
      value.requestsTruncated !== undefined && typeof value.requestsTruncated !== 'boolean' ||
      value.applauseEnabled !== undefined && typeof value.applauseEnabled !== 'boolean' ||
      value.photoEnabled !== undefined && typeof value.photoEnabled !== 'boolean' ||
      value.photoReviewRequired !== undefined && (value.photoReviewRequired !== true || value.photoEnabled !== true) ||
      value.photoLive !== undefined && (value.photoLive !== true || value.photoEnabled !== true || value.photoReviewRequired !== undefined) ||
      value.songOffersEnabled !== undefined && value.songOffersEnabled !== true ||
      value.songInvitationsEnabled !== undefined && (value.songInvitationsEnabled !== true || value.songOffersEnabled !== true) ||
      value.requestAdjustments !== undefined && value.requestAdjustments !== true ||
      value.requestAdjustmentsAllSources !== undefined && (value.requestAdjustmentsAllSources !== true || value.requestAdjustments !== true) ||
      value.catalogOrder !== undefined && value.catalogOrder !== 'recent' && value.catalogOrder !== 'title' ||
      value.catalogVersion !== undefined && !isGuestCatalogVersion(value.catalogVersion) ||
      value.catalogSourceFilter !== undefined && value.catalogSourceFilter !== true ||
      value.sources !== undefined && !isGuestSourceList(value.sources) ||
      value.subscribedSources !== undefined && !isSubscribedCatalogSourceList(value.subscribedSources, value.sources) ||
      value.applauseCredits !== undefined && (!integer(value.applauseCredits) || value.applauseCredits > 5) ||
      value.points !== undefined && !integer(value.points) || !Array.isArray(value.requests) || value.requests.length > 50) return invalid();
  const catalog = parseGuestCatalog({ revision: value.revision, items: value.catalog, nextOffset: value.catalogNextOffset }, 0, 50);
  const requests: GuestSnapshot['requests'] = [], seen = new Set<string>();
  for (const request of value.requests) {
    if (!record(request) || !fields(request, ['id', 'versionId', 'status'], ['title', 'artist']) || !text(request.id, 500, 1) ||
        seen.has(request.id) || !id(request.versionId) || typeof request.status !== 'string' || !statuses.has(request.status as RequestStatus)) return invalid();
    const metadata = request.title !== undefined || request.artist !== undefined;
    if (metadata && (!text(request.title, 500, 1) || !text(request.artist, 500))) return invalid();
    seen.add(request.id); requests.push({ id: request.id, versionId: request.versionId, status: request.status as RequestStatus,
      ...(metadata ? { title: request.title as string, artist: request.artist as string } : {}) });
  }
  const stage = value.stage === undefined ? undefined : projectGuestStage(value.stage);
  if (stage === null) return invalid();
  const roomRules = value.roomRules === undefined ? undefined : parseGuestRoomRules(value.roomRules);
  if (roomRules === null) return invalid();
  const singerInbox = value.singerInbox === undefined ? undefined : parseSingerInboxEvents(value.singerInbox);
  if (singerInbox === null) return invalid();
  return { showId: value.showId, hostEpoch: value.hostEpoch, revision: value.revision, singerId: value.singerId, singerName: value.singerName,
    ...(isBoothName(value.roomBrand) && { roomBrand: value.roomBrand }), ...(isProfileSlug(value.singerProfileSlug) && { singerProfileSlug: value.singerProfileSlug }),
    catalog: catalog.items, catalogNextOffset: catalog.nextOffset, requests, ...(stage ? { stage } : {}),
    ...(singerInbox === undefined ? {} : { singerInbox }),
    ...(value.catalogOrder ? { catalogOrder: value.catalogOrder } : {}),
    ...(value.catalogVersion ? { catalogVersion: value.catalogVersion } : {}),
    ...(value.catalogSourceFilter === true ? { catalogSourceFilter: true } : {}),
    ...(value.songOffersEnabled === true ? { songOffersEnabled: true } : {}),
    ...(value.songInvitationsEnabled === true ? { songInvitationsEnabled: true } : {}),
    ...(value.requestAdjustments === true ? { requestAdjustments: true } : {}),
    ...(value.requestAdjustmentsAllSources === true ? { requestAdjustmentsAllSources: true } : {}),
    ...(value.unavailableUntilMs !== undefined ? { unavailableUntilMs: value.unavailableUntilMs as number } : {}),
    ...(value.serverNowMs !== undefined ? { serverNowMs: value.serverNowMs as number } : {}),
    ...(value.requestsTruncated !== undefined ? { requestsTruncated: value.requestsTruncated as boolean } : {}),
    ...(value.applauseEnabled !== undefined ? { applauseEnabled: value.applauseEnabled as boolean } : {}),
    ...(value.photoEnabled !== undefined ? { photoEnabled: value.photoEnabled as boolean } : {}),
    ...(value.photoReviewRequired === true ? { photoReviewRequired: true } : {}),
    ...(value.photoLive === true ? { photoLive: true } : {}),
    ...(roomRules ? { roomRules } : {}),
    ...(value.sources !== undefined ? { sources: value.sources as SourceId[] } : {}),
    ...(value.subscribedSources !== undefined ? { subscribedSources: value.subscribedSources as SubscribedCatalogSource[] } : {}),
    ...(value.applauseCredits !== undefined ? { applauseCredits: value.applauseCredits as number } : {}),
    ...(value.points !== undefined ? { points: value.points as number } : {}) };
}

export function parseGuestOutcome(value: unknown): Outcome {
  if (!record(value) || !integer(value.revision)) return invalid();
  if (value.ok === true && fields(value, ['ok', 'revision'])) return { ok: true, revision: value.revision };
  if (value.ok === false && fields(value, ['ok', 'code', 'message', 'revision']) && typeof value.code === 'string' && /^[A-Z][A-Z0-9_]{0,63}$/.test(value.code) && text(value.message, 500, 1))
    return { ok: false, code: value.code, message: value.message, revision: value.revision };
  return invalid();
}
export function parseGuestOutcomeLookup(value: unknown): Outcome | null { return value === null ? null : parseGuestOutcome(value); }
