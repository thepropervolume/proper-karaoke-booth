import { orderedFuture, visibleVersions, type ShowState, type SongRequest, type Version } from '../domain';
import type { Settings } from '../domain/settings';
import type { SingerQueueDisplayState, SingerQueuePerson, SingerQueueTurn, SingerQueueUpcoming } from '../shared/singer-queue-display';

type ProjectionOptions = Pick<SingerQueueDisplayState, 'content' | 'showPoints' | 'showSongsSung'>;
type QueueData = Pick<SingerQueueDisplayState, 'now' | 'next' | 'upcoming' | 'upcomingCount' | 'roster'>;
const performers = (request: SongRequest) => new Set([request.singerId, request.coSingerId]);
const byName = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true });

export function showFullQueueBetweenSongs(enabled: boolean, state: Pick<ShowState, 'playback' | 'nextStartAtMs'>, transitioning: boolean): boolean {
  return enabled && !state.playback && !transitioning && Number.isFinite(state.nextStartAtMs) && (state.nextStartAtMs ?? 0) > 0;
}

export function projectSingerQueue(state: ShowState, settings: Settings, now: number, options: ProjectionOptions,
  mediaReady: (versionId: string, provider: NonNullable<Version['source']>['provider'] | undefined) => boolean): QueueData {
  const versions = new Map(visibleVersions(state, settings).map(version => [version.id, version]));
  const singers = new Map(state.singers.filter(singer => !singer.archived).map(singer => [singer.id, singer]));
  const points = options.showPoints ? new Map(state.points?.accounts.map(account => [account.singerId, account.points])) : undefined;
  const completions = options.showSongsSung ? new Map<string, number>() : undefined;
  if (completions) for (const request of state.requests) {
    if (request.status !== 'completed') continue;
    for (const id of performers(request)) {
      if (id && singers.has(id)) completions.set(id, (completions.get(id) ?? 0) + 1);
    }
  }
  const people = new Map<string, SingerQueuePerson>();
  const person = (id: string): SingerQueuePerson => {
    const known = people.get(id);
    if (known) return known;
    const value = { name: singers.get(id)!.name, ...(points ? { points: points.get(id) ?? 0 } : {}),
      ...(completions ? { songsSung: completions.get(id) ?? 0 } : {}) };
    people.set(id, value);
    return value;
  };
  const turn = (request: SongRequest): SingerQueueTurn => {
    const version = versions.get(request.versionId)!;
    return { singers: [...performers(request)].flatMap(id => id && singers.has(id) ? [person(id)] : []),
      title: version.title, artist: version.artist };
  };
  const playback = state.playback;
  const current = playback && state.requests.find(request => request.id === playback.requestId && versions.has(request.versionId));
  const future = orderedFuture(state, settings.rotationMode, now).filter(request => versions.has(request.versionId));
  let next: QueueData['next'] = null;
  const upcoming: SingerQueueUpcoming[] = [];
  const readiness = new Map<string, boolean>();
  const available = (id: string | null | undefined) => id == null || (singers.has(id) && (singers.get(id)!.unavailableUntilMs ?? 0) <= now);
  for (const [index, request] of future.entries()) {
    const wait = !available(request.singerId) || !available(request.coSingerId);
    if (!wait && !readiness.has(request.versionId)) readiness.set(request.versionId, mediaReady(request.versionId, versions.get(request.versionId)?.source?.provider));
    const ready = !wait && readiness.get(request.versionId);
    const row = turn(request);
    if (!wait && request.status === 'staged' && request.id === state.stagedRequestId) {
      next = { ...row, status: ready ? 'ready' : 'preparing' };
    } else {
      upcoming.push({ ...row, position: index + 1, status: wait ? 'waiting' : ready ? 'queued' : 'preparing' });
    }
  }
  return {
    now: playback && current ? { ...turn(current), status: playback.status } : null,
    next, upcoming, upcomingCount: future.length,
    roster: options.content === 'all-singers' ? [...singers.keys()].map(person).sort((a, b) => byName.compare(a.name, b.name)) : [],
  };
}
