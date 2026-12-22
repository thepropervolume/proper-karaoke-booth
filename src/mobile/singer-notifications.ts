import type { GuestSnapshot } from '../remote/client';
import { playbackDeferralMessage } from '../remote/playback-deferral';
import type { GuestRotationEntry } from '../domain/guest-stage';
import type { DiscoveredRoom } from './discovery';
import type { SingerInboxKind } from '../domain/singer-inbox';

export type SingerNoticePreferences = { enabled: boolean; turn: 0 | 1 | 2 | 3; nearby: boolean; ready: boolean; favoriteRooms?: boolean };
export const DEFAULT_SINGER_NOTICE_PREFERENCES: SingerNoticePreferences = { enabled: false, turn: 2, nearby: false, ready: true, favoriteRooms: false };
export type SingerNotice = { title: string; body: string };
export type SingerNoticeDetail = SingerNotice & {
  kind: SingerInboxKind; key: string; requestId?: string; position?: number; roomInstance?: string;
};
const plainNotice = ({ title, body }: SingerNoticeDetail): SingerNotice => ({ title, body });
export type SingerNoticeInvitation = 'waiting' | 'pending' | 'offered' | 'seen' | 'dismissed';
type Sample = {
  snapshot?: GuestSnapshot | null;
  nearby: readonly DiscoveredRoom[];
  joined: boolean;
  active: boolean;
};
type OwnRow = GuestRotationEntry & { ownRequestId: string };

export function advanceSingerNoticeInvitation(
  current: SingerNoticeInvitation,
  { active, nearby, joined, snapshot }: Sample,
  canPresent: boolean,
): SingerNoticeInvitation {
  if (current === 'seen') return canPresent ? current : 'dismissed';
  if (!active || current === 'dismissed') return current;
  // A valid event can arrive while a join or account sheet is still open.
  if (current === 'waiting' && !nearby.length && !(joined && snapshot?.singerId)) return current;
  return canPresent ? 'offered' : 'pending';
}

export function parseSingerNoticePreferences(value: string | null): SingerNoticePreferences {
  try {
    const data: unknown = value ? JSON.parse(value) : null;
    if (!data || typeof data !== 'object' || Array.isArray(data)) return { ...DEFAULT_SINGER_NOTICE_PREFERENCES };
    const prefs = data as Record<string, unknown>;
    return { enabled: prefs.enabled === true, nearby: prefs.nearby === true, ready: prefs.ready !== false, favoriteRooms: prefs.favoriteRooms === true,
      turn: prefs.turn === 0 || prefs.turn === 1 || prefs.turn === 2 || prefs.turn === 3 ? prefs.turn : DEFAULT_SINGER_NOTICE_PREFERENCES.turn };
  } catch { return { ...DEFAULT_SINGER_NOTICE_PREFERENCES }; }
}

function displayLabel(value: string): string {
  const safe = value.replace(/[\u0000-\u001f\u007f]/g, ' ').trim();
  const characters = [...safe];
  return characters.length > 110 ? characters.slice(0, 109).join('') + '…' : safe;
}
function nameReady(names: readonly string[]): string {
  if (names.length === 1) return displayLabel(names[0]) + ' is available.';
  return names.length + ' of your requests are available.';
}
function recordBounded(seen: Set<string>, id: string): void {
  seen.add(id);
  if (seen.size > 256) seen.delete(seen.values().next().value!);
}

/** Uses only fresh, validated room snapshots or the native Wi-Fi discovery results. */
export class SingerNoticeTracker {
  private readonly nearbySeen = new Set<string>();
  private sampledNearby = false;
  private show: string | null = null;
  private revision = -1;
  private serverTime = -1;
  private previous = new Map<string, OwnRow>();
  private readonly reminded = new Set<string>();
  private readonly preparedSeen = new Set<string>();
  private readonly knownFulfillments = new Set<string>();
  private readonly knownPlaybackDeferrals = new Set<string>();

  observe(sample: Sample, prefs: SingerNoticePreferences): SingerNotice[] {
    return this.observeDetailed(sample, prefs).map(plainNotice);
  }

  observeDetailed(sample: Sample, prefs: SingerNoticePreferences): SingerNoticeDetail[] {
    if (!sample.joined) this.clearShow();
    if (!sample.active) {
      // A resumed app establishes a new discovery baseline. No Wi-Fi alert is
      // derived from room observations that might have arrived while hidden.
      this.sampledNearby = false;
      return [];
    }
    if (sample.joined) return sample.snapshot ? this.roomNotices(sample.snapshot, prefs) : [];
    return this.nearbyNotices(sample.nearby, prefs);
  }

  private clearShow(): void {
    this.show = null;
    this.revision = -1;
    this.serverTime = -1;
    this.previous.clear();
    this.reminded.clear();
    this.preparedSeen.clear();
    this.knownFulfillments.clear();
    this.knownPlaybackDeferrals.clear();
  }

  private nearbyNotices(rooms: readonly DiscoveredRoom[], prefs: SingerNoticePreferences): SingerNoticeDetail[] {
    const fresh: DiscoveredRoom[] = [];
    for (const room of rooms) {
      if (room.method !== 'bonjour' || this.nearbySeen.has(room.instance)) continue;
      recordBounded(this.nearbySeen, room.instance);
      if (this.sampledNearby) fresh.push(room);
    }
    this.sampledNearby = true;
    if (!prefs.enabled || !prefs.nearby || !fresh.length) return [];
    return [{ kind: 'nearby-room', key: JSON.stringify(fresh.map(room => room.instance).sort()), title: 'Karaoke Room Nearby',
      body: fresh.length === 1 ? displayLabel(fresh[0].name) + ' is open.' : fresh.length + ' karaoke rooms are open nearby.' }];
  }

  private roomNotices(snapshot: GuestSnapshot, prefs: SingerNoticePreferences): SingerNoticeDetail[] {
    const stage = snapshot.stage;
    if (!stage) return [];
    const show = JSON.stringify([snapshot.showId, snapshot.hostEpoch, snapshot.singerId]);
    const baseline = this.show !== show;
    if (baseline) {
      this.clearShow();
      this.show = show;
    }
    if (snapshot.revision < this.revision || (snapshot.serverNowMs !== undefined && snapshot.revision === this.revision &&
        snapshot.serverNowMs < this.serverTime)) return [];
    this.revision = snapshot.revision;
    this.serverTime = snapshot.serverNowMs ?? -1;
    const rows = stage.queue.filter((row): row is OwnRow => typeof row.ownRequestId === 'string');
    const available: string[] = [], availableIds: string[] = [], deferrals: string[] = [];
    let deferred = 0;
    for (const request of stage.playbackDeferrals ?? []) {
      const key = JSON.stringify([request.requestId, request.revision]);
      if (request.revision > snapshot.revision || this.knownPlaybackDeferrals.has(key)) continue;
      recordBounded(this.knownPlaybackDeferrals, key);
      deferred++;
      deferrals.push(key);
    }
    const prepared: OwnRow[] = [];
    for (const row of rows) {
      if (row.status === 'queued' && this.previous.get(row.ownRequestId)?.status === 'preparing' && !this.preparedSeen.has(row.ownRequestId)) {
        recordBounded(this.preparedSeen, row.ownRequestId);
        prepared.push(row);
      }
    }
    for (const request of stage.fulfilledSuggestions ?? []) {
      if (this.knownFulfillments.has(request.id)) continue;
      recordBounded(this.knownFulfillments, request.id);
      if (!baseline) { available.push(request.title); availableIds.push(request.id); }
    }
    const next = rows.find(row => row.status === 'queued');
    const prior = next && this.previous.get(next.ownRequestId);
    this.previous = new Map(rows.map(row => [row.ownRequestId, row]));
    if (baseline || !prefs.enabled) return [];
    const notices: SingerNoticeDetail[] = [];
    if (deferred) notices.push({ kind: 'playback-deferral', key: JSON.stringify(deferrals.sort()), title: 'Song Moved Later', body: playbackDeferralMessage(deferred) });
    const approaching = next && prefs.turn > 0 && next.position <= prefs.turn && !this.reminded.has(next.ownRequestId) &&
      (!prior || prior.position > prefs.turn || prior.status === 'preparing');
    if (approaching && next) {
      recordBounded(this.reminded, next.ownRequestId);
      notices.push({ kind: 'my-turn', key: next.ownRequestId, requestId: next.ownRequestId, position: next.position,
        title: next.position === 1 ? 'You’re Up Next' : 'Your Turn is Coming Up', body:
        next.position === 1 ? displayLabel(next.title) + ' is next in the queue.' :
          displayLabel(next.title) + ' is #' + next.position + ' in the upcoming queue.' });
    }
    if (prefs.ready) {
      for (const row of prepared) if (!approaching || row.ownRequestId !== next?.ownRequestId) {
        available.push(row.title);
        availableIds.push(row.ownRequestId);
      }
      if (available.length) notices.push({ kind: 'request-ready', key: JSON.stringify(availableIds.sort()),
        title: 'Song Request Available', body: nameReady(available) });
    }
    return notices;
  }
}

export type FavoriteRoom = { slug: string; name: string };
export type FavoriteRoomObservation = FavoriteRoom & { instance: string | null };

/** Only authoritative open/closed observations are passed here. A network
 * error is not a closure. Baseline after visibility or favorites changes. */
export class FavoriteRoomNoticeTracker {
  private readonly previous = new Map<string, string | null>();

  reset() { this.previous.clear(); }

  observe(observation: FavoriteRoomObservation): SingerNotice | undefined {
    const notice = this.observeDetailed(observation);
    return notice && plainNotice(notice);
  }

  observeDetailed(observation: FavoriteRoomObservation): SingerNoticeDetail | undefined {
    const { slug, name, instance } = observation;
    const known = this.previous.has(slug);
    const old = this.previous.get(slug);
    this.previous.set(slug, instance);
    if (known && instance && old !== instance) {
      return { kind: 'favorite-room', key: instance, roomInstance: instance,
        title: 'Favorite Karaoke Room Open', body: displayLabel(name) + ' is open.' };
    }
  }
}
