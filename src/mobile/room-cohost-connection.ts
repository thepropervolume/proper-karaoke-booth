import type { CoHostCommand, CoHostReply, CoHostShow } from '../domain/cohost';
import { prepareGuestCatalogQuery } from '../domain/guest-catalog-search';
import type { SingerClient } from '../remote/client';
import { canSelectCohostReplacement, cohostUnavailable, type CohostAction, type CohostConnection, type CohostSnapshot, type CohostState } from './cohost-connection';

const controllerRefreshMs = 3_000;
const guestRoleRefreshMs = 10_000;
const changed = 'The host changed the show. Review the current state and try again.';
const accessEnded = 'Co-host access ended.';

function projectShow(show: CoHostShow): CohostSnapshot {
  const singers = new Map(show.singers.map(singer => [singer.id, singer]));
  const performers = (ids: readonly string[]) => ids.map(id => singers.get(id) ?? { id, name: 'Unknown singer' });
  const { playback } = show;
  return {
    revision: show.revision,
    liveQueueEnabled: show.liveQueue,
    volume: show.volume,
    canPlayNext: !!show.upcoming.length,
    singers: show.singers,
    ...(show.subscribedSources !== undefined && { subscribedSources: show.subscribedSources }),
    playback: playback && {
      // Playback controls identify an attempt. Restarting the same request gets a different target.
      requestId: playback.generation,
      title: playback.title,
      artist: playback.artist,
      singers: performers(playback.singerIds).map(singer => singer.name),
      status: playback.status,
      positionSeconds: playback.position,
      durationSeconds: playback.duration,
      stems: playback.stems,
    },
    queue: show.upcoming.map(item => ({
      id: item.id,
      song: { id: item.versionId, title: item.title, artist: item.artist },
      leadSingerId: item.singerIds[0] ?? null,
      partnerIds: item.singerIds.slice(1),
      singers: performers(item.singerIds),
      status: 'accepted',
      canMove: true,
      canEdit: true,
      canRemove: true,
    })),
  };
}

function commandBase(show: CoHostShow) {
  return { id: crypto.randomUUID(), showId: show.showId, hostEpoch: show.hostEpoch, revision: show.revision };
}

function wireCommand(show: CoHostShow, action: CohostAction): CoHostCommand {
  const base = commandBase(show);
  switch (action.type) {
    case 'play': return { ...base, action: 'play' };
    case 'pause': case 'resume': case 'skip': case 'seek': case 'stem-volume': {
      const generation = show.playback?.generation;
      if (!generation || generation !== action.requestId) throw new Error(changed);
      if (action.type === 'seek') return { ...base, action: 'seek', generation, position: action.seconds };
      if (action.type === 'stem-volume') return { ...base, action: 'stem', generation, stemId: action.stemId, volume: action.volume };
      return { ...base, action: action.type, generation };
    }
    case 'volume': return { ...base, action: 'volume', volume: action.volume };
    case 'live-queue': return { ...base, action: 'live-queue', enabled: action.enabled };
    case 'rename-singer': return { ...base, action: 'rename', singerId: action.singerId, name: action.name };
    case 'remove-request': return { ...base, action: 'remove', requestId: action.requestId };
    case 'edit-request': {
      const item = show.upcoming.find(turn => turn.id === action.requestId);
      if (!item) throw new Error(changed);
      return { ...base, action: 'edit', requestId: item.id, versionId: action.versionId,
        singerIds: [...item.singerIds.slice(0, 1), ...action.partnerIds] };
    }
    case 'move-request': {
      const remaining = show.upcoming.filter(turn => turn.id !== action.requestId);
      const anchor = remaining.findIndex(turn => turn.id === action.anchorId);
      if (anchor < 0 || remaining.length === show.upcoming.length) throw new Error(changed);
      const before = remaining[anchor + (action.position === 'after' ? 1 : 0)];
      return { ...base, action: 'move', requestId: action.requestId, beforeRequestId: before?.id ?? null };
    }
  }
}

export function createRoomCohostConnection(client: Pick<SingerClient, 'coHost'>, accountToken?: string): CohostConnection {
  const listeners = new Set<() => void>();
  let state: CohostState = cohostUnavailable;
  let show: CoHostShow | undefined;
  let timer: ReturnType<typeof setTimeout>;
  let lifecycle = 0;
  let issued = 0;
  let latest = 0;
  let polling = false;
  let writing = false;

  function publish(next: CohostState) {
    if (state === next) return;
    state = next;
    listeners.forEach(listener => listener());
  }

  function acceptReply(reply: CoHostReply, sequence: number) {
    // Both a foreground refresh and a search can carry a snapshot. Neither may roll back a write.
    if (sequence < latest) return;
    latest = sequence;
    show = reply.role === 'guest' ? undefined : reply.show;
    publish(show ? { kind: 'ready', snapshot: projectShow(show) } : cohostUnavailable);
  }

  function connectionLost(sequence: number) {
    if (sequence < latest) return;
    latest = sequence;
    if (state.kind === 'ready') publish({ kind: 'stale', snapshot: state.snapshot });
  }

  async function refresh() {
    if (polling || writing || !listeners.size || document.hidden) return;
    const active = lifecycle, sequence = ++issued;
    polling = true;
    try {
      const reply = await client.coHost(accountToken);
      if (lifecycle === active && !writing) acceptReply(reply, sequence);
    } catch {
      if (lifecycle === active && !writing) connectionLost(sequence);
    } finally {
      if (lifecycle === active) polling = false;
    }
  }

  function scheduleRefresh() {
    const active = lifecycle;
    timer = setTimeout(async () => {
      await refresh();
      if (lifecycle === active && listeners.size) scheduleRefresh();
    }, state.kind === 'unavailable' ? guestRoleRefreshMs : controllerRefreshMs);
  }

  return {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      if (listeners.size === 1) {
        document.addEventListener('visibilitychange', refresh);
        const active = lifecycle;
        void refresh().then(() => {
          if (lifecycle === active && listeners.size) scheduleRefresh();
        });
      }
      return () => {
        listeners.delete(listener);
        if (listeners.size) return;
        clearTimeout(timer);
        document.removeEventListener('visibilitychange', refresh);
        ++lifecycle;
        polling = writing = false;
        show = undefined;
        state = cohostUnavailable;
      };
    },
    async command(action, expectedRevision) {
      if (!show || state.kind !== 'ready' || !listeners.size) throw new Error('Reconnect before changing the show.');
      if (writing || show.revision !== expectedRevision) throw new Error(changed);
      const command = wireCommand(show, action);
      const active = lifecycle, sequence = ++issued;
      writing = true;
      let reply: CoHostReply;
      try {
        reply = await client.coHost(accountToken, command);
      } catch {
        if (lifecycle === active) connectionLost(sequence);
        throw new Error('KaraBooth could not confirm the change. Check the show before trying again.');
      } finally {
        if (lifecycle === active) writing = false;
      }
      if (active !== lifecycle) throw new Error(accessEnded);
      acceptReply(reply, sequence);
      if (reply.role === 'guest') throw new Error(accessEnded);
      if (reply.outcome === 'conflict') throw new Error(changed);
      if (reply.outcome !== 'applied') throw new Error('The host could not apply that change.');
    },
    async searchSongs(query, signal) {
      signal.throwIfAborted();
      if (!show || state.kind !== 'ready' || writing || !listeners.size) {
        throw new Error('Reconnect to search the host library.');
      }
      if (show.subscribedSources === undefined) throw new Error('Update the desktop host to search for replacement songs.');
      const text = prepareGuestCatalogQuery(query);
      if (text.length < 2) return [];
      const active = lifecycle, sequence = ++issued;
      const command = { ...commandBase(show), action: 'search' as const, query: text };
      let reply: CoHostReply;
      try {
        reply = await client.coHost(accountToken, command);
      } catch {
        signal.throwIfAborted();
        if (lifecycle === active && !writing) connectionLost(sequence);
        throw new Error('KaraBooth could not search the host library.');
      }
      signal.throwIfAborted();
      if (active !== lifecycle) throw new Error(accessEnded);
      if (!writing) acceptReply(reply, sequence);
      if (reply.role === 'guest') throw new Error(accessEnded);
      if (reply.outcome === 'conflict') throw new Error(changed);
      if (!reply.songs) throw new Error('The host library search is unavailable.');
      if (state.kind !== 'ready' || show?.showId !== reply.show.showId || show.hostEpoch !== reply.show.hostEpoch) throw new Error(changed);
      return reply.songs.filter(song => canSelectCohostReplacement(song, show?.subscribedSources, true));
    },
  };
}
