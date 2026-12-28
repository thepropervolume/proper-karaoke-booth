import type { CoHostCommand, CoHostReply, CoHostShow } from '../domain/cohost';
import { prepareGuestCatalogQuery } from '../domain/guest-catalog-search';
import { listenForNativeAppState } from './native-room-invite';
import type { SingerClient } from '../remote/client';
import { canSelectCohostReplacement, cohostUnavailable, type CohostAction, type CohostConnection, type CohostSnapshot, type CohostState } from './cohost-connection';

const controllerRefreshMs = 3_000;
const guestRoleRefreshMs = 10_000;
const suspendedReadMs = 20_000;
const changed = 'The host changed the show. Review the current state and try again.';
const accessEnded = 'Co-host access ended.';

function projectShow(show: CoHostShow, queueOnly: boolean): CohostSnapshot {
  const singers = new Map(show.singers.map(singer => [singer.id, singer]));
  const performers = (ids: readonly string[]) => ids.map(id => singers.get(id) ?? { id, name: 'Unknown singer' });
  const { playback } = show;
  const queueEntry = (item: CoHostShow['upcoming'][number]) => ({
    id: item.id,
    song: { id: item.versionId, title: item.title, artist: item.artist },
    leadSingerId: item.singerIds[0] ?? null,
    partnerIds: item.singerIds.slice(1),
    singers: performers(item.singerIds),
    status: item.locked ? 'staged' as const : 'accepted' as const,
    canMove: !item.locked,
    canEdit: !queueOnly,
    canRemove: true,
  });
  return {
    revision: show.revision,
    ...(queueOnly && { queueOnly: true as const, pending: show.pending.map(queueEntry) }),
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
      performers: performers(playback.singerIds),
      status: playback.status,
      positionSeconds: playback.position,
      durationSeconds: playback.duration,
      stems: playback.stems,
    },
    queue: show.upcoming.map(queueEntry),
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
    case 'approve-request': return { ...base, action: 'approve', requestId: action.requestId };
    case 'decline-request': return { ...base, action: 'decline', requestId: action.requestId };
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

export function createRoomCohostConnection(client: Pick<SingerClient, 'coHost'>, accountToken?: string,
  observeAppState = listenForNativeAppState): CohostConnection {
  const listeners = new Set<() => void>();
  let state: CohostState = cohostUnavailable;
  let show: CoHostShow | undefined;
  let timer: ReturnType<typeof setTimeout>;
  let lifecycle = 0;
  let issued = 0;
  let latest = 0;
  let polling: object | undefined;
  let writing = false;
  let foreground = true;
  let freshness = 0;
  let schedule = 0;
  let nativeActive: boolean | undefined;
  let lastReadStartedAt: number | undefined;
  let unsubscribeNative: (() => void) | undefined;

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
    publish(reply.role === 'guest' ? cohostUnavailable : { kind: 'ready', snapshot: projectShow(reply.show, reply.role === 'queue') });
  }

  function connectionLost(sequence: number) {
    if (sequence < latest) return;
    latest = sequence;
    if (state.kind === 'ready') publish({ kind: 'stale', snapshot: state.snapshot });
  }

  async function refresh() {
    if (polling || writing || !listeners.size || !foreground) return;
    const active = lifecycle, readFreshness = freshness, sequence = ++issued, poll = {};
    polling = poll;
    lastReadStartedAt = Date.now();
    const current = () => lifecycle === active && freshness === readFreshness && polling === poll;
    try {
      const reply = await client.coHost(accountToken);
      if (current() && !writing) acceptReply(reply, sequence);
    } catch {
      if (current() && !writing) connectionLost(sequence);
    } finally {
      if (current()) polling = undefined;
    }
  }

  function startRefresh() {
    clearTimeout(timer);
    const active = lifecycle, task = ++schedule;
    if (!foreground || !listeners.size) return;
    void refresh().then(() => {
      if (lifecycle === active && task === schedule && foreground && listeners.size)
        timer = setTimeout(startRefresh, state.kind === 'unavailable' ? guestRoleRefreshMs : controllerRefreshMs);
    });
  }

  function suspend() {
    if (!foreground) return;
    foreground = false;
    ++freshness;
    ++schedule;
    clearTimeout(timer);
    polling = undefined;
    if (state.kind === 'ready') publish({ kind: 'stale', snapshot: state.snapshot });
  }

  function foregroundChanged() {
    if (!(nativeActive ?? !document.hidden)) { suspend(); return; }
    // An OS-suspended WebView may never deliver its inactive event. A late
    // foreground signal still invalidates a read older than its transport bound.
    if (foreground && lastReadStartedAt !== undefined && Date.now() - lastReadStartedAt >= suspendedReadMs) suspend();
    foreground = true;
    startRefresh();
  }

  function visibilityChanged() {
    if (nativeActive === undefined) foregroundChanged();
  }
  function networkOffline() {
    suspend();
    // Native networking can still reach the host when WebView connectivity is stale.
    if (nativeActive === true) foregroundChanged();
  }

  return {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      if (listeners.size === 1) {
        foreground = !document.hidden;
        document.addEventListener('visibilitychange', visibilityChanged);
        if (typeof window !== 'undefined') {
          window.addEventListener('pagehide', suspend);
          window.addEventListener('pageshow', foregroundChanged);
          window.addEventListener('offline', networkOffline);
          window.addEventListener('online', foregroundChanged);
        }
        unsubscribeNative = observeAppState(active => {
          nativeActive = active;
          foregroundChanged();
        });
        startRefresh();
      }
      return () => {
        listeners.delete(listener);
        if (listeners.size) return;
        clearTimeout(timer);
        document.removeEventListener('visibilitychange', visibilityChanged);
        if (typeof window !== 'undefined') {
          window.removeEventListener('pagehide', suspend);
          window.removeEventListener('pageshow', foregroundChanged);
          window.removeEventListener('offline', networkOffline);
          window.removeEventListener('online', foregroundChanged);
        }
        unsubscribeNative?.();
        unsubscribeNative = undefined;
        nativeActive = undefined;
        lastReadStartedAt = undefined;
        ++lifecycle;
        ++schedule;
        polling = undefined;
        writing = false;
        show = undefined;
        state = cohostUnavailable;
      };
    },
    async command(action, expectedRevision) {
      if (!show || state.kind !== 'ready' || !listeners.size) throw new Error('Reconnect before changing the show.');
      if (writing || show.revision !== expectedRevision) throw new Error(changed);
      if (state.snapshot.queueOnly && !['move-request', 'remove-request', 'approve-request', 'decline-request'].includes(action.type))
        throw new Error('This action requires co-host access.');
      const command = wireCommand(show, action);
      const active = lifecycle, writeFreshness = freshness, sequence = ++issued;
      writing = true;
      let reply: CoHostReply;
      try {
        reply = await client.coHost(accountToken, command);
      } catch {
        if (lifecycle === active && freshness === writeFreshness) connectionLost(sequence);
        throw new Error('KaraBooth could not confirm the change. Check the show before trying again.');
      } finally {
        if (lifecycle === active) {
          writing = false;
          if (freshness !== writeFreshness && foreground) startRefresh();
        }
      }
      if (active !== lifecycle) throw new Error(accessEnded);
      if (freshness === writeFreshness) acceptReply(reply, sequence);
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
      const active = lifecycle, readFreshness = freshness, sequence = ++issued;
      const command = { ...commandBase(show), action: 'search' as const, query: text };
      let reply: CoHostReply;
      try {
        reply = await client.coHost(accountToken, command);
      } catch {
        signal.throwIfAborted();
        if (lifecycle === active && freshness === readFreshness && !writing) connectionLost(sequence);
        throw new Error('KaraBooth could not search the host library.');
      }
      signal.throwIfAborted();
      if (active !== lifecycle) throw new Error(accessEnded);
      if (freshness !== readFreshness) throw new Error('Reconnect to search the host library.');
      if (!writing) acceptReply(reply, sequence);
      if (reply.role === 'guest') throw new Error(accessEnded);
      if (reply.outcome === 'conflict') throw new Error(changed);
      if (!reply.songs) throw new Error('The host library search is unavailable.');
      if (state.kind !== 'ready' || show?.showId !== reply.show.showId || show.hostEpoch !== reply.show.hostEpoch) throw new Error(changed);
      return reply.songs.filter(song => canSelectCohostReplacement(song, show?.subscribedSources, true));
    },
  };
}
