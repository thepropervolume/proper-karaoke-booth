/** Memory-only, at-most-once RPC forwarding. The host remains the show authority. */
import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { parseGuestRequest, parseHostReplyEnvelope, projectGuestResponse, type GuestRequest, type GuestResponse,
  type RelayOperation, type RoomIdentity } from './protocol';
import { RelayError, type RelayStoreApi, type HostOpenResult, type RoomLease } from './store';
import { HOST_RECOVERY_GRACE_MS, isRelaySecret, parseHostOpen, parseHostRecover, parseHostRelease, type HostOpen, type HostRecover, type HostRelease } from './protocol';
import { parseRoomProfileMetadata } from '../domain/room-profile-links';
import type { LocalShowPresence } from './local-presence';

export type RpcEnvelope = { requestId: string; operation: RelayOperation; payload: GuestRequest['payload']; session?: string; profileLinks?: true };
export type PublicRoom = RoomIdentity & { slug: string; expiresAt: number; online: boolean };
type Timer = unknown;
type Options = { now?: () => number; pollTimeoutMs?: number; rpcTimeoutMs?: number; offlineAfterMs?: number;
  setTimer?: (callback: () => void, delay: number) => Timer; clearTimer?: (timer: Timer) => void };
type Poll = { resolve: (value: { requests: RpcEnvelope[] }) => void; reject: (error: RelayError) => void; cleanup: () => void };
type Rpc = { envelope: RpcEnvelope; delivered: boolean; verifiedEmailProof?: string;
  livePhoto?: true; profileLinks?: true;
  resolve: (reply: GuestResponse) => void; reject: (error: RelayError) => void; cleanup: () => void };
type Recovery = { secretHash: Buffer; attachmentHash: Buffer; publicUrl: string; recoverUntil: number; detached: boolean; timer?: Timer;
  operations: Map<string, { attachmentHash: Buffer; previousAttachmentHash: Buffer; recoverUntil: number }> };
export type HostPollResult = { requests: RpcEnvelope[]; recovery?: { version: 1; recoverUntil: number } };
type Room = { lease: RoomLease; lastPoll: number | null; activityId: string; songOffersEnabled?: boolean; singerIdentityEnabled?: boolean;
  coHostMode?: 'open' | 'closed'; roomModerationEnabled?: boolean; roomRulesEnabled?: boolean; livePhotoSupported?: boolean; catalogSourceFilterSupported?: boolean;
  songInvitationsSupported?: boolean;
  singerInboxSupported?: boolean;
  profileLinksSupported?: boolean;
  coHostEmailProofs?: ReadonlySet<string>;
  queue: string[]; pending: Map<string, Rpc>; poll?: Poll; expiry?: Timer; recovery?: Recovery };
export type RelayActivitySnapshot = { ok: true; observedAt: string; onlineWindowSeconds: number; onlineCount: number;
  sessions: { id: string; lastHostPollAt: string; expiresAt: string }[]; truncated: boolean };
export type ReportingShowSnapshot = { ok: true; version: 2; observedAt: string; scope: 'reporting-shows';
  internetWindowSeconds: number; localWindowSeconds: 75; onlineCount: number; counts: { internet: number; local: number };
  sessions: { id: string; mode: 'internet' | 'local'; lastContactAt: string; expiresAt: string }[]; truncated: boolean; localReportingEnabled: boolean };
type Receipt = { operation: RelayOperation; hash?: string; expiresAt: number; profileLinks?: true };
type Gate = { identity: RoomIdentity; fail: (error: unknown) => void };

export class RelayBroker {
  private readonly rooms = new Map<string, Room>();
  private readonly receipts = new Map<string, Receipt>();
  private readonly gates = new Set<Gate>();
  private readonly now: () => number;
  private readonly setTimer: NonNullable<Options['setTimer']>;
  private readonly clearTimer: NonNullable<Options['clearTimer']>;
  private readonly pollTimeout: number;
  private readonly rpcTimeout: number;
  private readonly offlineAfter: number;
  private readonly unsubscribe: () => void;
  private outstanding = 0;
  private stopped = false;
  private stopTask?: Promise<void>;
  private readonly blocked = new Map<string, number>();
  private blockedOverflowUntil = 0;

  constructor(private readonly store: RelayStoreApi, options: Options = {}) {
    this.now = options.now ?? store.now;
    this.setTimer = options.setTimer ?? ((callback, delay) => setTimeout(callback, delay));
    this.clearTimer = options.clearTimer ?? (timer => clearTimeout(timer as ReturnType<typeof setTimeout>));
    this.pollTimeout = options.pollTimeoutMs ?? 20_000;
    this.rpcTimeout = options.rpcTimeoutMs ?? 15_000;
    this.offlineAfter = options.offlineAfterMs ?? 45_000;
    if ([this.pollTimeout, this.rpcTimeout, this.offlineAfter].some(value => !Number.isSafeInteger(value) || value < 1) ||
        this.pollTimeout > 20_000 || this.rpcTimeout > 15_000 || this.offlineAfter > 45_000)
      throw new RelayError(400, 'invalid-configuration');
    this.unsubscribe = store.onFence(identity => this.fence(identity, new RelayError(410, 'room-ended')));
  }
  private running(): void {
    if (this.stopped) throw new RelayError(503, 'relay-stopped');
    if (this.blockedOverflowUntil > this.now()) throw new RelayError(503, 'fence-capacity');
  }
  private key(identity: RoomIdentity): string { return `${identity.roomId}:${identity.generation}`; }
  private rememberFence(identity: RoomIdentity, expiresAt?: number): void {
    if (this.stopped) return;
    const now = this.now();
    for (const [key, expiry] of this.blocked) if (expiry <= now) this.blocked.delete(key);
    const key = this.key(identity), expiry = expiresAt ?? now + 12 * 60 * 60 * 1000;
    if (expiry <= now) return;
    if (!this.blocked.has(key) && this.blocked.size >= 8192) {
      // Never evict a live fence: a delayed database read could still return it.
      // Capacity exhaustion gates the broker until that unrecorded lease ends.
      this.blockedOverflowUntil = Math.max(this.blockedOverflowUntil, expiry); return;
    }
    this.blocked.set(key, Math.min(this.blocked.get(key) ?? expiry, expiry));
  }
  private lease(lease: RoomLease, expected?: RoomIdentity, ownerId?: string): RoomLease {
    this.running();
    if (ownerId !== undefined && lease.ownerId !== ownerId) throw new RelayError(403, 'owner-forbidden');
    if (expected && (lease.roomId !== expected.roomId || lease.generation !== expected.generation)) throw new RelayError(410, 'room-ended');
    const room = this.rooms.get(lease.roomId);
    if (room?.lease.generation === lease.generation && room.recovery && room.recovery.recoverUntil <= this.now())
      this.endRecovery(room);
    if (!lease.active || lease.expiresAt <= this.now() || this.blocked.has(this.key(lease))) {
      this.fence(lease, new RelayError(410, 'room-ended'), lease.expiresAt);
      throw new RelayError(410, 'room-ended');
    }
    return lease;
  }
  private hash(secret: string): Buffer { return createHash('sha256').update(secret).digest(); }
  private matches(secret: unknown, hash: Buffer): boolean { return isRelaySecret(secret) && timingSafeEqual(this.hash(secret), hash); }
  private hostAttachment(room: Room, attachment?: string, allowDetached = false): void {
    if (room.recovery && !this.matches(attachment, room.recovery.attachmentHash)) throw new RelayError(403, 'host-attachment-rejected');
    if (room.recovery?.detached && !allowDetached) throw new RelayError(409, 'host-detached');
  }
  private recoveryStatus(room: Room): { recovery: { version: 1; recoverUntil: number } } | Record<string, never> {
    return room.recovery ? { recovery: { version: 1, recoverUntil: room.recovery.recoverUntil } } : {};
  }
  private renewRecovery(room: Room): void {
    if (!room.recovery) return;
    room.recovery.recoverUntil = Math.min(room.lease.expiresAt, this.activityTime() + HOST_RECOVERY_GRACE_MS);
    this.armRecovery(room);
  }
  private armRecovery(room: Room): void {
    const recovery = room.recovery; if (!recovery) return;
    if (recovery.timer !== undefined) this.clearTimer(recovery.timer);
    recovery.timer = this.setTimer(() => {
      if (this.rooms.get(room.lease.roomId) !== room || room.recovery !== recovery) return;
      if (this.now() >= recovery.recoverUntil) this.endRecovery(room); else this.armRecovery(room);
    }, Math.max(0, recovery.recoverUntil - this.now()));
  }
  private endRecovery(room: Room): void {
    this.fence(room.lease, new RelayError(410, 'room-ended'), room.lease.expiresAt);
    // Fence synchronously even if the metadata database is slow or unavailable.
    void Promise.resolve().then(() => this.store.close(room.lease.ownerId, room.lease)).catch(() => {});
  }
  private retireAttachment(room: Room): void {
    const poll = room.poll; room.poll = undefined;
    if (poll) { poll.cleanup(); poll.reject(new RelayError(503, 'host-detached')); }
    for (const [id, rpc] of room.pending) {
      if (rpc.delivered) this.remember(`${room.lease.roomId}:${room.lease.generation}:${id}`,
        { operation: rpc.envelope.operation, expiresAt: this.now() + 60_000, ...(rpc.envelope.profileLinks && { profileLinks: true }) });
      rpc.cleanup(); this.outstanding--; rpc.reject(new RelayError(503, rpc.delivered ? 'request-uncertain' : 'host-offline'));
    }
    room.pending.clear(); room.queue.length = 0; room.lastPoll = null;
    room.coHostMode = undefined; room.coHostEmailProofs = undefined;
    room.songOffersEnabled = room.singerIdentityEnabled = room.roomModerationEnabled = room.roomRulesEnabled = false;
    room.livePhotoSupported = room.catalogSourceFilterSupported = room.songInvitationsSupported = false;
    room.singerInboxSupported = room.profileLinksSupported = false;
  }
  private memory(lease: RoomLease): Room {
    this.lease(lease);
    let room = this.rooms.get(lease.roomId);
    if (!room) {
      room = { lease, lastPoll: null, activityId: randomBytes(18).toString('base64url'), queue: [], pending: new Map() };
      this.rooms.set(lease.roomId, room);
      this.armExpiry(room);
    }
    return room;
  }
  private armExpiry(room: Room): void {
    room.expiry = this.setTimer(() => { void this.expireRoom(room); }, Math.max(0, room.lease.expiresAt - this.now()));
  }
  private async expireRoom(room: Room): Promise<void> {
    try {
      await this.store.expire();
      if (this.stopped) return;
      if (!this.rooms.has(room.lease.roomId)) return;
      if (this.now() >= room.lease.expiresAt) this.fence(room.lease, new RelayError(410, 'room-ended'));
      else this.armExpiry(room);
    } catch {
      if (!this.stopped) this.fence(room.lease, new RelayError(503, 'relay-unavailable'));
    }
  }
  private fence(identity: RoomIdentity, error: RelayError, expiresAt?: number): void {
    const room = this.rooms.get(identity.roomId);
    this.rememberFence(identity, expiresAt ?? room?.lease.expiresAt);
    for (const gate of this.gates) if (this.key(gate.identity) === this.key(identity)) gate.fail(error);
    if (!room || room.lease.generation !== identity.generation) return;
    this.rooms.delete(identity.roomId);
    if (room.expiry !== undefined) this.clearTimer(room.expiry);
    if (room.recovery?.timer !== undefined) this.clearTimer(room.recovery.timer);
    const poll = room.poll; room.poll = undefined;
    if (poll) { poll.cleanup(); poll.reject(error); }
    for (const rpc of room.pending.values()) { rpc.cleanup(); this.outstanding--; rpc.reject(error); }
    room.pending.clear(); room.queue.length = 0;
    const prefix = `${identity.roomId}:`;
    for (const key of this.receipts.keys()) if (key.startsWith(prefix)) this.receipts.delete(key);
  }
  async open(ownerId: string, input: HostOpen): Promise<HostOpenResult> {
    this.running(); const parsed = parseHostOpen(input);
    if (!parsed) throw new RelayError(400, 'invalid-open');
    const result = await this.store.open(ownerId, { slug: parsed.slug, openId: parsed.openId });
    this.running();
    if (this.blocked.has(this.key(result)) || result.expiresAt <= this.now()) throw new RelayError(410, 'room-ended');
    const lease = await this.store.assertActive(ownerId, result);
    const room = this.memory(this.lease(lease, result, ownerId));
    if (room.recovery) {
      if (!parsed.recovery || !this.matches(parsed.recovery.secret, room.recovery.secretHash) ||
          !this.matches(parsed.recovery.attachment, room.recovery.attachmentHash)) throw new RelayError(409, 'open-conflict');
    } else if (parsed.recovery) {
      room.recovery = { secretHash: this.hash(parsed.recovery.secret), attachmentHash: this.hash(parsed.recovery.attachment), publicUrl: result.publicUrl,
        recoverUntil: Math.min(room.lease.expiresAt, this.activityTime() + HOST_RECOVERY_GRACE_MS), detached: false, operations: new Map() };
      this.armRecovery(room);
    }
    return { ...result, ...this.recoveryStatus(room) };
  }
  async recover(ownerId: string, input: HostRecover, onReattached?: () => void): Promise<HostOpenResult> {
    this.running(); const parsed = parseHostRecover(input);
    if (!parsed) throw new RelayError(400, 'invalid-recovery');
    const lease = await this.store.assertActive(ownerId, parsed); this.lease(lease, parsed, ownerId);
    const room = this.rooms.get(parsed.roomId), recovery = room?.recovery;
    if (!room || !recovery || !this.matches(parsed.secret, recovery.secretHash)) throw new RelayError(403, 'recovery-rejected');
    const prior = recovery.operations.get(parsed.operationId);
    if (prior) {
      if (!this.matches(parsed.attachment, prior.attachmentHash) || !this.matches(parsed.previousAttachment, prior.previousAttachmentHash) ||
          !timingSafeEqual(prior.attachmentHash, recovery.attachmentHash))
        throw new RelayError(409, 'recovery-conflict');
      return { ...this.result(room), recovery: { version: 1, recoverUntil: prior.recoverUntil } };
    }
    if (recovery.operations.size >= 64) throw new RelayError(429, 'recovery-limit');
    if (!this.matches(parsed.previousAttachment, recovery.attachmentHash)) throw new RelayError(409, 'recovery-conflict');
    if (this.matches(parsed.attachment, recovery.attachmentHash)) throw new RelayError(409, 'recovery-conflict');
    this.retireAttachment(room);
    const previousAttachmentHash = recovery.attachmentHash;
    recovery.attachmentHash = this.hash(parsed.attachment); recovery.detached = false;
    recovery.operations.set(parsed.operationId, { attachmentHash: recovery.attachmentHash, previousAttachmentHash, recoverUntil: recovery.recoverUntil });
    try { onReattached?.(); } catch { /* Optional projections never renew or replace room authority. */ }
    return { ...this.result(room), ...this.recoveryStatus(room) };
  }
  private result(room: Room): HostOpenResult {
    return { roomId: room.lease.roomId, generation: room.lease.generation, slug: room.lease.slug,
      publicUrl: room.recovery!.publicUrl, expiresAt: room.lease.expiresAt, pollAfterMs: 0 };
  }
  async detach(ownerId: string, identity: RoomIdentity, attachment?: string): Promise<{ ok: true; recovery: { version: 1; recoverUntil: number } }> {
    const lease = await this.store.assertActive(ownerId, identity);
    const room = this.memory(this.lease(lease, identity, ownerId)); this.hostAttachment(room, attachment, true);
    if (!room.recovery) throw new RelayError(409, 'recovery-not-enabled');
    if (!room.recovery.detached) { this.retireAttachment(room); this.renewRecovery(room); room.recovery.detached = true; }
    return { ok: true, recovery: { version: 1, recoverUntil: room.recovery.recoverUntil } };
  }
  async release(ownerId: string, input: HostRelease): Promise<{ ok: true }> {
    this.running(); const parsed = parseHostRelease(input);
    if (!parsed) throw new RelayError(400, 'invalid-release');
    await this.store.release(ownerId, parsed); this.running(); return { ok: true };
  }
  async close(ownerId: string, identity: RoomIdentity, attachment?: string): Promise<{ ok: true }> {
    this.running();
    const known = identity && this.rooms.get(identity.roomId);
    if (known && known.lease.generation === identity.generation && known.lease.ownerId === ownerId) {
      this.hostAttachment(known, attachment, true);
      this.fence(identity, new RelayError(410, 'room-ended'), known.lease.expiresAt);
    } else {
      const lease = await this.store.assertActive(ownerId, identity);
      this.running();
      if (lease.ownerId !== ownerId) throw new RelayError(403, 'owner-forbidden');
      if (lease.roomId !== identity.roomId || lease.generation !== identity.generation) throw new RelayError(410, 'room-ended');
      const current = this.rooms.get(identity.roomId);
      if (current?.lease.generation === identity.generation) this.hostAttachment(current, attachment, true);
      this.fence(identity, new RelayError(410, 'room-ended'), lease.expiresAt);
    }
    await this.store.close(ownerId, identity); this.running(); return { ok: true };
  }
  async lookup(slug: string): Promise<PublicRoom | null> {
    this.running(); const lease = await this.store.lookup(slug); this.running();
    if (!lease) return null;
    const room = this.rooms.get(lease.roomId);
    if (room?.lease.generation === lease.generation && room.coHostMode === 'closed') return null;
    return { roomId: lease.roomId, generation: lease.generation, slug: lease.slug, expiresAt: lease.expiresAt,
      online: lease.active && lease.expiresAt > this.now() && !this.blocked.has(this.key(lease)) &&
        room?.lastPoll !== null && room?.lastPoll !== undefined && this.now() - room.lastPoll <= this.offlineAfter };
  }
  async hasMobileCoHosts(slug: string): Promise<boolean> {
    const room = await this.lookup(slug);
    if (!room?.online) return false;
    return this.rooms.get(room.roomId)?.coHostMode === 'open';
  }
  private activityTime(): number {
    this.running();
    const now = this.now();
    if (!Number.isSafeInteger(now) || now < 0 || !Number.isFinite(new Date(now).getTime())) throw new RelayError(503, 'clock-unavailable');
    return now;
  }
  private onlineRoom(room: Room, now: number): boolean {
    const poll = room.lastPoll, lease = room.lease;
    return lease.active && lease.expiresAt > now && !this.blocked.has(this.key(lease)) && poll !== null && poll <= now && now - poll <= this.offlineAfter;
  }
  private internetActivity(now: number) {
    const sessions: RelayActivitySnapshot['sessions'] = [];
    const ownerIds = new Set<string>();
    let onlineCount = 0;
    for (const room of this.rooms.values()) {
      if (!this.onlineRoom(room, now)) continue;
      onlineCount++; ownerIds.add(room.lease.ownerId);
      if (sessions.length < 100) sessions.push({ id: room.activityId, lastHostPollAt: new Date(room.lastPoll!).toISOString(), expiresAt: new Date(room.lease.expiresAt).toISOString() });
    }
    return { sessions, onlineCount, ownerIds };
  }
  /** Read-only memory projection. No lease/store reads, expiry work, or presence renewal. */
  activitySnapshot(): RelayActivitySnapshot {
    const now = this.activityTime(), { sessions, onlineCount } = this.internetActivity(now);
    return { ok: true, observedAt: new Date(now).toISOString(), onlineWindowSeconds: this.offlineAfter / 1000,
      onlineCount, sessions, truncated: onlineCount > sessions.length };
  }
  /** Online internet rows supersede opt-in local rows for the same private host authority. */
  activitySnapshotV2(localPresence?: LocalShowPresence): ReportingShowSnapshot {
    const now = this.activityTime(), internet = this.internetActivity(now);
    const local = localPresence?.snapshot(internet.ownerIds, now) ?? { onlineCount: 0, sessions: [], truncated: false };
    const sessions: ReportingShowSnapshot['sessions'] = internet.sessions.map(row => ({ id: row.id, mode: 'internet', lastContactAt: row.lastHostPollAt, expiresAt: row.expiresAt }));
    sessions.push(...local.sessions.slice(0, Math.max(0, 100 - sessions.length)));
    const onlineCount = internet.onlineCount + local.onlineCount;
    return { ok: true, version: 2, observedAt: new Date(now).toISOString(), scope: 'reporting-shows', internetWindowSeconds: this.offlineAfter / 1000,
      localWindowSeconds: 75, onlineCount, counts: { internet: internet.onlineCount, local: local.onlineCount }, sessions,
      truncated: onlineCount > sessions.length, localReportingEnabled: !!localPresence };
  }
  /** Screen publishers must own the current active lease, just like queue hosts. */
  async screenLease(ownerId: string, identity: RoomIdentity, attachment?: string): Promise<RoomLease> {
    this.running();
    const lease = await this.store.assertActive(ownerId, identity);
    const current = this.lease(lease, identity, ownerId);
    this.hostAttachment(this.memory(current), attachment); return current;
  }
  private dispatch(room: Room): void {
    if (this.stopped || this.blocked.has(this.key(room.lease)) || this.rooms.get(room.lease.roomId) !== room) return;
    if (!room.poll || !room.queue.length) return;
    const requests: RpcEnvelope[] = [];
    while (requests.length < 8 && room.queue.length) {
      const id = room.queue.shift()!;
      const rpc = room.pending.get(id);
      if (!rpc) continue;
      const unsupported = rpc.envelope.operation === 'moderation' && !room.roomModerationEnabled ? 'moderation-unavailable'
        : rpc.envelope.operation === 'song-invitations' && !room.songInvitationsSupported ? 'song-invitations-unavailable'
        : rpc.livePhoto && !room.livePhotoSupported ? 'photo-live-unavailable'
          : rpc.envelope.operation === 'catalog' && rpc.envelope.payload.source !== undefined && !room.catalogSourceFilterSupported
            ? 'catalog-source-filter-unavailable' : undefined;
      if (unsupported) {
        // A queued call might outlast the poll that advertised support.
        room.pending.delete(id); this.outstanding--;
        rpc.cleanup(); rpc.reject(new RelayError(404, unsupported));
        continue;
      }
      if (!room.roomRulesEnabled) {
        delete rpc.envelope.payload.roomRules;
        delete rpc.envelope.payload.roomRulesVersion;
      }
      if (!room.singerInboxSupported) delete rpc.envelope.payload.singerInbox;
      if (rpc.envelope.operation === 'cohost' && rpc.verifiedEmailProof && room.coHostEmailProofs?.has(rpc.verifiedEmailProof))
        rpc.envelope.payload.emailProof = rpc.verifiedEmailProof;
      if (room.profileLinksSupported && rpc.profileLinks) rpc.envelope.profileLinks = true;
      rpc.delivered = true; requests.push(rpc.envelope);
    }
    if (!requests.length) return;
    const poll = room.poll; room.poll = undefined;
    poll.cleanup(); poll.resolve({ requests });
  }
  private gate<T>(identity: RoomIdentity, operation: () => T | Promise<T>, deadline: number, signal: AbortSignal | undefined,
    timeoutCode: string, cancelCode: string): Promise<T> {
    return new Promise((resolve, reject) => {
      let settled = false, timer: Timer, gate: Gate;
      const cleanup = () => { this.clearTimer(timer); signal?.removeEventListener('abort', abort); this.gates.delete(gate); };
      const fail = (error: unknown) => { if (settled) return; settled = true; cleanup(); reject(error); };
      const abort = () => fail(new RelayError(503, cancelCode));
      gate = { identity, fail }; this.gates.add(gate);
      if (signal?.aborted) { fail(new RelayError(503, cancelCode)); return; }
      const remaining = deadline - this.now();
      if (remaining <= 0) { fail(new RelayError(503, timeoutCode)); return; }
      timer = this.setTimer(() => fail(new RelayError(503, timeoutCode)), remaining);
      signal?.addEventListener('abort', abort, { once: true });
      try {
        // Both late fulfillment and late rejection are observed, but neither can
        // resume the caller after the gate has timed out or been cancelled.
        Promise.resolve(operation()).then(value => {
          if (settled) return; settled = true; cleanup(); resolve(value);
        }, fail);
      } catch (error) { fail(error); }
    });
  }
  async poll(ownerId: string, identity: RoomIdentity, signal?: AbortSignal, coHostMode?: 'open' | 'closed',
    roomModerationEnabled = false, roomRulesEnabled = false, coHostEmailProofs: readonly string[] = [], livePhotoSupported = false,
    catalogSourceFilterSupported = false, songInvitationsSupported = false,
    onAuthenticatedPoll?: (lease: RoomLease) => void, singerInboxSupported = false, profileLinksSupported = false, attachment?: string): Promise<HostPollResult> {
    this.running(); const deadline = this.now() + this.pollTimeout;
    const lease = await this.gate(identity, () => this.store.assertActive(ownerId, identity), deadline, signal, 'poll-timeout', 'poll-cancelled');
    const remaining = deadline - this.now();
    if (remaining <= 0) throw new RelayError(503, 'poll-timeout');
    const room = this.memory(this.lease(lease, identity, ownerId));
    this.hostAttachment(room, attachment);
    if (signal?.aborted) throw new RelayError(503, 'poll-cancelled');
    if (room.poll) throw new RelayError(409, 'poll-already-pending');
    room.coHostMode = coHostMode;
    room.coHostEmailProofs = coHostMode && coHostEmailProofs.length ? new Set(coHostEmailProofs) : undefined;
    room.roomModerationEnabled = roomModerationEnabled;
    room.roomRulesEnabled = roomRulesEnabled;
    room.livePhotoSupported = livePhotoSupported;
    room.catalogSourceFilterSupported = catalogSourceFilterSupported;
    room.songInvitationsSupported = songInvitationsSupported;
    room.singerInboxSupported = singerInboxSupported;
    room.profileLinksSupported = profileLinksSupported;
    if (room.lastPoll === null || this.now() - room.lastPoll > this.offlineAfter)
      room.activityId = randomBytes(18).toString('base64url');
    room.lastPoll = this.now();
    this.renewRecovery(room);
    try { onAuthenticatedPoll?.(lease); } catch { /* Optional delivery must not interfere with live queue traffic. */ }
    return new Promise((resolve, reject) => {
      let timer: Timer;
      const abort = () => { if (room.poll !== poll) return; room.poll = undefined; poll.cleanup(); reject(new RelayError(503, 'poll-cancelled')); };
      const poll: Poll = { resolve: value => resolve({ ...value, ...this.recoveryStatus(room) }), reject,
        cleanup: () => { this.clearTimer(timer); signal?.removeEventListener('abort', abort); } };
      timer = this.setTimer(() => {
        if (room.poll !== poll) return;
        // A suspended event loop can run this timeout after the recovery timer
        // was due. It must not renew a deadline that has already expired.
        try { this.lease(room.lease, identity, ownerId); this.hostAttachment(room, attachment); }
        catch (error) {
          if (room.poll === poll) { room.poll = undefined; poll.cleanup(); poll.reject(error instanceof RelayError ? error : new RelayError(503, 'relay-unavailable')); }
          return;
        }
        room.poll = undefined; room.lastPoll = this.now(); this.renewRecovery(room); poll.cleanup(); poll.resolve({ requests: [] });
      }, remaining);
      room.poll = poll; signal?.addEventListener('abort', abort, { once: true });
      this.dispatch(room);
    });
  }
  async invoke(identity: RoomIdentity, input: GuestRequest, signal?: AbortSignal, verifiedEmailProof?: string, profileLinks = false): Promise<GuestResponse> {
    this.running();
    const deadline = this.now() + this.rpcTimeout;
    const request = input && parseGuestRequest(input.operation, input.payload, input.session, true);
    if (!request) throw new RelayError(400, 'invalid-request');
    const lease = await this.gate(identity, () => this.store.assertActive(undefined, identity), deadline, signal, 'request-uncertain', 'request-cancelled');
    const remaining = deadline - this.now();
    if (remaining <= 0) throw new RelayError(503, 'request-uncertain');
    const room = this.memory(this.lease(lease, identity));
    if (room.lastPoll === null || this.now() - room.lastPoll > this.offlineAfter) throw new RelayError(503, 'host-offline');
    if (signal?.aborted) throw new RelayError(503, 'request-cancelled');
    if (request.operation === 'cohost' && !room.coHostMode) throw new RelayError(404, 'cohost-unavailable');
    if (request.operation === 'cohost') delete request.payload.emailProof;
    const canWithdrawContact = request.operation === 'account-contact' && request.payload.action !== 'share';
    if (room.coHostMode === 'closed' && request.operation !== 'cohost' && request.operation !== 'resume' && !canWithdrawContact)
      throw new RelayError(403, 'live-queue-paused');
    if (request.operation === 'song-offers' && !room.songOffersEnabled) throw new RelayError(404, 'song-offers-unavailable');
    if (request.operation === 'song-invitations' && (!room.songInvitationsSupported || !room.songOffersEnabled))
      throw new RelayError(404, 'song-invitations-unavailable');
    if (request.operation === 'moderation' && !room.roomModerationEnabled) throw new RelayError(404, 'moderation-unavailable');
    if (request.operation === 'catalog' && request.payload.source !== undefined && !room.catalogSourceFilterSupported)
      throw new RelayError(404, 'catalog-source-filter-unavailable');
    const livePhoto = request.operation === 'photo' && (request.payload.command as { live?: true }).live === true;
    if (livePhoto && !room.livePhotoSupported) throw new RelayError(404, 'photo-live-unavailable');
    if (room.pending.size >= 16 || this.outstanding >= 1000) throw new RelayError(503, 'request-capacity');
    // One photo per room and a small global cap bound large payloads in memory.
    if (request.operation === 'photo') {
      const photos = [...this.rooms.values()].flatMap(item => [...item.pending.values()].filter(rpc => rpc.envelope.operation === 'photo'));
      if (photos.length >= 32 || [...room.pending.values()].some(rpc => rpc.envelope.operation === 'photo')) throw new RelayError(503, 'photo-capacity');
    }
    if (request.operation === 'join' && !room.singerIdentityEnabled) {
      // A new guest can reach an older host or a room that changed during admission.
      delete request.payload.singerIdentity;
      delete request.payload.accountKey;
      delete request.payload.deviceProof;
    }
    if (!room.roomRulesEnabled) {
      delete request.payload.roomRules;
      delete request.payload.roomRulesVersion;
    }
    const requestId = randomUUID();
    const envelope: RpcEnvelope = { requestId, operation: request.operation, payload: request.payload,
      ...(request.session === undefined ? {} : { session: request.session }) };
    return new Promise((resolve, reject) => {
      let timer: Timer;
      const remove = (error: RelayError) => {
        if (!room.pending.delete(requestId)) return;
        const queued = room.queue.indexOf(requestId); if (queued >= 0) room.queue.splice(queued, 1);
        this.outstanding--; rpc.cleanup();
        // The host may already be executing this RPC. Keep only its operation
        // and identity so a legitimate late response can be acknowledged without
        // retaining guest credentials/payloads or redelivering the operation.
        if (rpc.delivered) this.remember(`${room.lease.roomId}:${room.lease.generation}:${requestId}`,
          { operation: rpc.envelope.operation, expiresAt: this.now() + 60_000, ...(rpc.envelope.profileLinks && { profileLinks: true }) });
        reject(error);
      };
      const abort = () => remove(new RelayError(503, 'request-cancelled'));
      const rpc: Rpc = { envelope, delivered: false, resolve, reject,
        ...(envelope.operation === 'cohost' && envelope.payload.accountKey && verifiedEmailProof ? { verifiedEmailProof } : {}),
        ...(livePhoto ? { livePhoto: true } : {}),
        ...(profileLinks && ['snapshot', 'song-offers', 'song-invitations', 'moderation', 'cohost'].includes(envelope.operation) ? { profileLinks: true } : {}),
        cleanup: () => { this.clearTimer(timer); signal?.removeEventListener('abort', abort); } };
      timer = this.setTimer(() => remove(new RelayError(503, 'request-uncertain')), remaining);
      room.pending.set(requestId, rpc); room.queue.push(requestId); this.outstanding++;
      signal?.addEventListener('abort', abort, { once: true }); this.dispatch(room);
    });
  }
  private projectReply(operation: RelayOperation, status: unknown, value: unknown, negotiated?: true): GuestResponse | null {
    if (!negotiated || !value || typeof value !== 'object' || Array.isArray(value)) return projectGuestResponse(operation, status, value);
    const { profileLinks, ...body } = value as Record<string, unknown>;
    const result = projectGuestResponse(operation, status, body);
    const metadata = result?.status === 200 && parseRoomProfileMetadata(profileLinks);
    return result && { ...result, ...(metadata && { privateProfileLinks: metadata }) };
  }
  async reply(ownerId: string, input: unknown, attachment?: string): Promise<{ ok: true }> {
    this.running(); const batch = parseHostReplyEnvelope(input);
    if (!batch) throw new RelayError(400, 'invalid-reply');
    const lease = await this.store.assertActive(ownerId, batch); this.lease(lease, batch, ownerId);
    const room = this.rooms.get(batch.roomId);
    if (room) this.hostAttachment(room, attachment);
    this.pruneReceipts();
    const prepared: { id: string; rpc?: Rpc; projected: GuestResponse; operation: RelayOperation; key: string; hash: string }[] = [];
    for (const response of batch.responses) {
      const key = `${batch.roomId}:${batch.generation}:${response.requestId}`;
      const rpc = room?.pending.get(response.requestId);
      const receipt = this.receipts.get(key);
      if (!rpc) {
        if (!receipt) throw new RelayError(409, 'reply-not-pending');
        const projected = this.projectReply(receipt.operation, response.status, response.body, receipt.profileLinks);
        if (!projected) throw new RelayError(400, 'invalid-reply');
        const hash = createHash('sha256').update(JSON.stringify(projected)).digest('hex');
        if (receipt.hash !== undefined && receipt.hash !== hash) throw new RelayError(409, 'reply-conflict');
        if (receipt.hash === undefined)
          prepared.push({ id: response.requestId, projected, operation: receipt.operation, key, hash });
        continue;
      }
      if (!rpc.delivered) throw new RelayError(409, 'reply-not-delivered');
      const projected = this.projectReply(rpc.envelope.operation, response.status, response.body, rpc.envelope.profileLinks);
      if (!projected) throw new RelayError(400, 'invalid-reply');
      const hash = createHash('sha256').update(JSON.stringify(projected)).digest('hex');
      prepared.push({ id: response.requestId, rpc, projected, operation: rpc.envelope.operation, key, hash });
    }
    // No promises resolve until every member of the batch has been checked.
    for (const entry of prepared) {
      if (entry.rpc) {
        room!.pending.delete(entry.id); entry.rpc.cleanup(); this.outstanding--;
        if (entry.operation === 'snapshot' && entry.projected.status === 200)
          room!.songOffersEnabled = entry.projected.body?.songOffersEnabled === true;
        if (entry.operation === 'admission' && entry.projected.status === 200)
          room!.singerIdentityEnabled = entry.projected.body?.singerIdentity === true;
      }
      this.remember(entry.key, { operation: entry.operation, hash: entry.hash, expiresAt: this.now() + 60_000, ...((entry.rpc?.envelope.profileLinks || this.receipts.get(entry.key)?.profileLinks) && { profileLinks: true }) });
    }
    for (const entry of prepared) {
      // Preserve the canonical receipt hash, but do not offer a request field
      // to guests if the currently authenticated polling host cannot accept it.
      if (entry.rpc && entry.operation === 'snapshot' && entry.projected.body &&
          (!room?.catalogSourceFilterSupported && entry.projected.body.catalogSourceFilter === true ||
            !room?.songInvitationsSupported && entry.projected.body.songInvitationsEnabled === true ||
            (!room?.singerInboxSupported || entry.rpc.envelope.payload.singerInbox !== true) && entry.projected.body.singerInbox !== undefined)) {
        const body = { ...entry.projected.body };
        if (!room?.catalogSourceFilterSupported) delete body.catalogSourceFilter;
        if (!room?.songInvitationsSupported) delete body.songInvitationsEnabled;
        if (!room?.singerInboxSupported || entry.rpc.envelope.payload.singerInbox !== true) delete body.singerInbox;
        entry.rpc.resolve({ ...entry.projected, body });
      } else entry.rpc?.resolve(entry.projected);
    }
    return { ok: true };
  }
  private pruneReceipts(): void {
    for (const [key, receipt] of this.receipts) if (receipt.expiresAt <= this.now()) this.receipts.delete(key);
  }
  private remember(key: string, receipt: Receipt): void {
    this.pruneReceipts(); this.receipts.set(key, receipt);
    while (this.receipts.size > 2000) this.receipts.delete(this.receipts.keys().next().value!);
  }
  stop(): Promise<void> {
    if (this.stopTask) return this.stopTask;
    this.stopped = true;
    for (const gate of this.gates) gate.fail(new RelayError(503, 'relay-stopped'));
    for (const room of [...this.rooms.values()]) this.fence(room.lease, new RelayError(503, 'relay-stopped'));
    this.receipts.clear(); this.blocked.clear(); this.unsubscribe();
    this.stopTask = (async () => { await this.store.deactivateAll(); })();
    return this.stopTask;
  }
}
