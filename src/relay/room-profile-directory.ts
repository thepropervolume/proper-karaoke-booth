import { guestPerformerLabel, type GuestStage } from '../domain/guest-stage';
import type { RoomModerationReply } from '../domain/room-moderation';
import type { SongOfferBoard } from '../domain/song-offers';
import { isSingerOfferNotice, type SingerInboxEvent } from '../domain/singer-inbox';
import { isProfileSlug, type PrivateProfilePerformer, type RoomProfileMetadata } from '../domain/room-profile-links';
import { accountPushHash, generationParticipant } from './push-identifiers';
import type { RoomIdentity } from './protocol';

type PublicLookup = (owner: number, viewer?: number) => Promise<string | undefined>;
type RoomBindings = { expires: number; participants: Map<string, number> };
const ROOM_TTL = 12 * 60 * 60_000;
const CACHE_TTL = 15_000;
const MAX_ROOMS = 250;
const MAX_PARTICIPANTS = 200;
const MAX_CACHE = 1600;
const MAX_CONCURRENT_LOOKUPS = 12;

/** No public slug or account key comes from a guest. The host supplies a private
 * generation participant proven by its current queue authority, and the relay
 * resolves only verified admissions against current publication and block rules.
 */
export class RoomProfileDirectory {
  private inFlight = 0;
  private readonly rooms = new Map<string, RoomBindings>();
  private readonly cache = new Map<string, { expires: number; result: Promise<string | undefined> }>();
  constructor(private readonly lookup: PublicLookup, private readonly now = Date.now) {}
  private key(room: RoomIdentity) { return room.roomId + ':' + room.generation; }

  admit(room: RoomIdentity, owner: number): void {
    if (!Number.isSafeInteger(owner) || owner <= 0) return;
    const now = this.now();
    for (const [key, bindings] of this.rooms) if (bindings.expires <= now) this.rooms.delete(key);
    const key = this.key(room);
    let bindings = this.rooms.get(key);
    if (!bindings) {
      if (this.rooms.size >= MAX_ROOMS) return;
      bindings = { expires: now + ROOM_TTL, participants: new Map() };
      this.rooms.set(key, bindings);
    }
    const participant = generationParticipant(accountPushHash(owner), room.generation);
    if (bindings.participants.size < MAX_PARTICIPANTS || bindings.participants.has(participant))
      bindings.participants.set(participant, owner);
  }
  invalidate(): void { this.cache.clear(); }
  close(room: RoomIdentity): void { this.rooms.delete(this.key(room)); }

  private reference(owner: number, viewer?: number): Promise<string | undefined> {
    const key = owner + ':' + (viewer ?? 'guest');
    const now = this.now(), cached = this.cache.get(key);
    if (cached && cached.expires > now) return cached.result;
    for (const [id, item] of this.cache) if (item.expires <= now) this.cache.delete(id);
    if (this.cache.size >= MAX_CACHE || this.inFlight >= MAX_CONCURRENT_LOOKUPS) return Promise.resolve(undefined);
    this.inFlight++;
    const result = Promise.resolve().then(() => this.lookup(owner, viewer))
      .then(slug => isProfileSlug(slug) ? slug : undefined, () => undefined)
      .finally(() => { this.inFlight--; });
    this.cache.set(key, { expires: now + CACHE_TTL, result });
    return result;
  }

  async project(room: RoomIdentity, operation: string, body: Record<string, unknown>, metadata: RoomProfileMetadata): Promise<Record<string, unknown>> {
    const bindings = this.rooms.get(this.key(room));
    const entries = bindings && bindings.expires > this.now() ? bindings.participants : undefined;
    const viewer = metadata.viewer ? entries?.get(metadata.viewer) : undefined;
    // A linked host participant without a verified relay admission cannot be
    // treated as anonymous, because the account's block edges may be unknown.
    const canResolve = !!entries && (!metadata.viewer || viewer !== undefined);
    const pending = new Map<string, string>();
    const inboxActors = operation === 'snapshot' && Array.isArray(body.singerInbox) ? metadata.inboxActors ?? [] : [];
    const participants = new Set<string>([
      ...(metadata.playing ?? []).flatMap(row => row.participant ?? []),
      ...(metadata.queue ?? []).flatMap(row => row.flatMap(item => item.participant ?? [])),
      ...(metadata.singers ?? []).flatMap(item => item ?? []),
      ...(metadata.members ?? []).flatMap(item => item ?? []),
      ...(metadata.offers ?? []).flatMap(row => [row.requester, row.target].filter((item): item is string => !!item)),
      ...(metadata.own ? [metadata.own] : []),
      ...(metadata.roster ?? []).map(row => row.participant),
      ...inboxActors.map(row => row.participant),
    ]);
    if (canResolve) {
      // Profile lookup is optional. Limit work that can delay the live queue.
      // Pending results are cached and may become available on the next read.
      const work = Promise.all([...participants].map(async participant => {
        const owner = entries?.get(participant);
        if (owner === undefined) return;
        const slug = await this.reference(owner, viewer);
        if (slug) pending.set(participant, slug);
      }));
      let timer: ReturnType<typeof setTimeout> | undefined;
      try { await Promise.race([work, new Promise<void>(resolve => { timer = setTimeout(resolve, 750); })]); }
      finally { clearTimeout(timer); }
    }
    const ref = (participant?: string | null) => participant ? pending.get(participant) : undefined;
    const performers = (label: string, rows?: PrivateProfilePerformer[]) => {
      // Exact host-derived label alignment. A mismatching sidecar cannot
      // attach a profile to a different visible performer.
      if (!rows?.length || guestPerformerLabel(rows.map(row => row.name)) !== label) return {};
      const result = rows.map(({ name, participant }) => ({ name, ...(ref(participant) && { profileSlug: ref(participant) }) }));
      return result.some(row => row.profileSlug) ? { performers: result } : {};
    };
    if (operation === 'snapshot') {
      const stage = body.stage as GuestStage | undefined;
      const actorByEvent = new Map(inboxActors.map(actor => [actor.eventId, actor]));
      const singerInbox = body.singerInbox as SingerInboxEvent[] | undefined;
      return { ...body, ...(metadata.boothName && { roomBrand: metadata.boothName }),
        ...(ref(metadata.own) && { singerProfileSlug: ref(metadata.own) }),
        ...(singerInbox && { singerInbox: singerInbox.map(event => {
          const actor = actorByEvent.get(event.id), profileSlug = actor && ref(actor.participant);
          if (!actor || !profileSlug || !isSingerOfferNotice(event.kind)) return event;
          return { ...event, actor: { name: actor.name, message: actor.message, profileSlug } };
        }) }),
        ...(stage && { stage: { ...stage,
          nowPlaying: stage.nowPlaying && { ...stage.nowPlaying, ...performers(stage.nowPlaying.singer, metadata.playing) },
          queue: stage.queue.map((row, i) => ({ ...row,
            ...performers(row.singer, metadata.queue?.length === stage.queue.length ? metadata.queue[i] : undefined) })),
        } }),
      };
    }
    if ((operation === 'song-offers' || operation === 'song-invitations') && Array.isArray(body.singers) && Array.isArray(body.offers)) {
      const board = body as SongOfferBoard;
      return { ...body,
        singers: board.singers.map((row, i) => {
          const slug = ref(metadata.singers?.length === board.singers.length ? metadata.singers[i] : undefined);
          return { ...row, ...(slug && { profileSlug: slug }) };
        }),
        offers: board.offers.map((row, i) => {
          const subject = metadata.offers?.length === board.offers.length ? metadata.offers[i] : undefined;
          const requester = ref(subject?.requester), target = row.target && ref(subject?.target);
          return { ...row, ...(requester && { requesterProfileSlug: requester }), ...(target && { targetProfileSlug: target }) };
        }),
      };
    }
    if (operation === 'cohost' && body.show) {
      const show = body.show as import('../domain/cohost').CoHostShow;
      const roster = new Map(metadata.roster?.map(row => [row.id, row.participant]));
      return { ...body, show: { ...show, singers: show.singers.map(row => {
        const slug = ref(roster.get(row.id));
        return { ...row, ...(slug && { profileSlug: slug }) };
      }) } };
    }
    if (operation === 'moderation' && body.view) {
      const view = (body as RoomModerationReply).view;
      return { ...body, view: { ...view, members: view.members.map((row, i) => {
        const slug = ref(metadata.members?.length === view.members.length ? metadata.members[i] : undefined);
        return { ...row, ...(slug && { profileSlug: slug }) };
      }) } };
    }
    return body;
  }
}
