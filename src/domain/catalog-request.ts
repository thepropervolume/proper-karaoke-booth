import { partnerIds, samePartners, validAdditionalSingers } from './performers';
import { applyCommand, isVersionAllowed, type LocalRecordingFor, type PointsHistoryContext, type ShowState, type Version } from './index';
import type { Settings } from './settings';
import { isVersionSuperseded, type RecordingSelection } from './preferred-recordings';
import { compileSongBlacklist } from './song-blacklist';
import { libraryDate } from './library-result-fields';

export type CatalogRequestTrack = { youtubeId: string; title: string; artist: string; brandSlug?: string; brandCode?: string; brandName?: string; dateAdded?: string };
export type CatalogRequestInput = { track: CatalogRequestTrack; singerId: string | null; requestId: string; additionalSingerIds?: readonly string[] };
export type CatalogRequestResult = { ok: boolean; error?: string; versionId?: string; notice?: string };
const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const text = (value: unknown, empty = false): value is string => typeof value === 'string' && (empty || !!value.trim()) && value.length <= 500 && !/[\x00-\x1f\x7f]/.test(value);

export function isCatalogRequestTrack(track: unknown): track is CatalogRequestTrack {
  return record(track) && !Object.keys(track).some(key => !['youtubeId', 'title', 'artist', 'brandSlug', 'brandCode', 'brandName', 'dateAdded'].includes(key)) &&
    typeof track.youtubeId === 'string' && /^[A-Za-z0-9_-]{11}$/.test(track.youtubeId) && text(track.title) && text(track.artist, true) &&
    (track.brandCode === undefined || typeof track.brandCode === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]{0,19}$/.test(track.brandCode)) &&
    (track.brandName === undefined || text(track.brandName) && !/[\/\\]/u.test(track.brandName)) &&
    (track.dateAdded === undefined || typeof track.dateAdded === 'string' && libraryDate(track.dateAdded) === track.dateAdded) &&
    (track.brandSlug === undefined || typeof track.brandSlug === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]{0,199}$/.test(track.brandSlug));
}

export function catalogRecording(track: CatalogRequestTrack, id: string, discoveryOrigin: 'karaokenerds' | 'youtube'): Version {
  const metadataFields = [
    ...(track.brandName ? [{ name: 'Brand', value: track.brandName }] : []),
    ...(track.dateAdded ? [{ name: 'Date Added', value: track.dateAdded }] : []),
  ];
  return { id, title: track.title.trim(), artist: track.artist.trim(), rating: 'unrated',
    ...(discoveryOrigin === 'youtube' && track.dateAdded ? { releaseDate: track.dateAdded } : {}),
    source: { provider: 'youtube', videoId: track.youtubeId, ...(track.brandSlug ? { brandSlug: track.brandSlug } : {}) },
    ...(discoveryOrigin === 'karaokenerds' ? { discoveryOrigin,
      ...(track.brandCode ? { djCode: track.brandCode } : {}),
      ...(metadataFields.length ? { metadataFields } : {}) } : {}) };
}

/** Plan the library addition and request together; the authority saves once. */
export function catalogRequest(state: ShowState, value: unknown, settings: Settings & RecordingSelection, ids: { versionId: string; commandId: string }, now: number, history?: PointsHistoryContext,
  discoveryOrigin: 'karaokenerds' | 'youtube' = 'karaokenerds', localRecordingFor?: LocalRecordingFor): { state: ShowState; result: CatalogRequestResult } {
  const fail = (error: string) => ({state,result:{ok:false,error}});
  if (!record(value) || Object.keys(value).some(key => !['track','singerId','requestId','additionalSingerIds'].includes(key)) || value.singerId !== null && !text(value.singerId) || !text(value.requestId) || !record(value.track) ||
      !(value.additionalSingerIds === undefined || validAdditionalSingers(value.additionalSingerIds, text))) return fail('Choose a valid song and optional singer.');
  const track = value.track;
  if (!isCatalogRequestTrack(track)) return fail('The selected catalog recording is invalid.');
  const blacklist = compileSongBlacklist(settings);
  if (blacklist.isBlocked({ artist: track.artist, title: track.title })) return fail('This song or artist is blacklisted by the host.');
  const matches = state.versions.filter(item => item.source?.provider === 'youtube' && item.source.videoId === track.youtubeId);
  if (matches.length > 1) return fail('This recording has conflicting library entries. Review them before queueing.');
  const existing = matches[0];
  if (existing && !isVersionAllowed(state,existing.id,settings)) return fail('This recording is unavailable under the current host and show policy.');
  const repeated = state.requests.find(item => item.id === value.requestId);
  if (repeated) {
    const sameRecording = repeated.catalogRequestVideoId !== undefined ? repeated.catalogRequestVideoId === track.youtubeId : repeated.versionId === existing?.id;
    return sameRecording && repeated.singerId === value.singerId && samePartners(partnerIds(repeated), value.additionalSingerIds ?? []) ?
      { state, result: { ok: true, versionId: repeated.versionId } } : fail('That request identifier is already in use.');
  }
  const version = existing ?? catalogRecording(track, ids.versionId, discoveryOrigin);
  const candidateId = localRecordingFor && isVersionAllowed(existing ? state : { ...state, versions: [...state.versions, version] }, version.id, settings)
    ? localRecordingFor(version, state) : undefined;
  const local = candidateId ? state.versions.find(item => item.id === candidateId && !item.source) : undefined;
  const substitute = local && (!value.additionalSingerIds?.length || !version.isDuet || local.isDuet) &&
    isVersionAllowed(state, local.id, settings) && !isVersionSuperseded(state.versions, local.id, settings) ? local : undefined;
  let next = state;
  const command = (input: Parameters<typeof applyCommand>[1]['command'], suffix: string) => applyCommand(next, {commandId:ids.commandId + suffix,showId:next.showId,hostEpoch:next.hostEpoch,expectedRevision:next.revision,actor:{role:'host',id:'host'},command:input},settings,now,history);
  if (!existing && !substitute) {
    const added = command({type:'addVersion',version},':catalog');
    if (!added.outcome.ok) return fail(added.outcome.message);
    next = added.state;
  }
  const requested = command({type:'request',requestId:value.requestId,singerId:value.singerId,versionId:substitute?.id ?? version.id, additionalSingerIds: value.additionalSingerIds},':request');
  if (!requested.outcome.ok) return fail(requested.outcome.message);
  if (substitute) {
    const request = requested.state.requests.find(item => item.id === value.requestId)!;
    request.catalogRequestVideoId = track.youtubeId;
    return { state: requested.state, result: { ok: true, versionId: substitute.id, notice: 'Queued the matching local video.' } };
  }
  return {state:requested.state,result:{ok:true,versionId:version.id}};
}
