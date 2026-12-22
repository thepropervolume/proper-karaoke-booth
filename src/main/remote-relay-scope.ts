/** Host-owned, separate relay room on the same show authority. No network is opened here. */
import type { RemoteQueue } from './remote-queue';
import { RoomCoHosts, type CoHostAuthority, type PermanentCoHosts } from './cohost-access';
import { isCoHostAccountKey } from '../domain/cohost';
import type { RemoteSingerIdentity } from '../domain/remote-singer-identity';
import type { RoomIdentity } from '../relay/protocol';
import type { SourceId } from '../domain/settings';

export class RemoteRelayScope {
  private readonly scope: string;
  private active = true;
  private revoked = false;
  readonly coHosts?: RoomCoHosts;
  constructor(private readonly queue: RemoteQueue, private readonly notify: { guests?: () => void; missing?: () => void } = {},
    private readonly coHost?: { permanent: PermanentCoHosts; operate: CoHostAuthority }, room?: () => RoomIdentity | undefined) {
    this.scope = queue.beginRelayScope();
    if (coHost) this.coHosts = new RoomCoHosts(coHost.permanent, token => {
      this.requireActive();
      return this.queue.coHostSinger(token, this.scope);
    }, () => this.guests(), () => this.changed(this.notify.guests), room);
  }
  private requireActive(): void { if (!this.active) throw new Error('Guest access denied.'); }
  private changed(callback: (() => void) | undefined): void { try { callback?.(); } catch { /* Never turn a committed request into a failure. */ } }
  createInvitation(ttlMs: number): string { this.requireActive(); return this.queue.createInvitation(ttlMs, this.scope); }
  revokeInvitations(): void { this.requireActive(); this.queue.revokeInvitations(this.scope); }
  revokeGuest(singerId: string): void { this.requireActive(); this.queue.revokeGuest(singerId, this.scope); this.coHosts?.forgetAccount(singerId); this.changed(this.notify.guests); }
  guests() { this.requireActive(); return this.queue.listGuests(this.scope); }
  sendDjAlert(input: unknown) { this.requireActive(); return this.queue.sendDjAlert(input, this.scope); }
  backgroundTurn(generation: string) { this.requireActive(); return this.queue.backgroundTurn(generation, this.scope); }
  backgroundInbox(generation: string) { this.requireActive(); return this.queue.backgroundInbox(generation, this.scope); }
  /** Synchronously blocks access first; persistent revocation can be retried if it fails. */
  close(): void {
    this.active = false;
    if (!this.revoked) { this.queue.closeRoom(this.scope); this.revoked = true; }
  }
  readonly authority = {
    accountContact: (token: string, input: Record<string, unknown>) => {
      this.requireActive();
      if (!this.coHosts) throw new Error('Account contact is unavailable.');
      return this.coHosts.accountContact(token, input);
    },
    coHost: (token: string, input: Record<string, unknown>) => {
      this.requireActive();
      if (!this.coHosts || !this.coHost) return Promise.resolve({ role: 'guest' } as const);
      if (isCoHostAccountKey(input.accountKey)) this.queue.bindVerifiedAccount(token, this.scope, input.accountKey);
      return this.coHosts.invoke(token, input, this.coHost.operate);
    },
    admissionInfo: (invitation: unknown) => { this.requireActive(); return this.queue.admissionInfo(invitation, this.scope); },
    join: (invitation: unknown, id: unknown, secret: unknown, name: unknown, revision: unknown, _scope?: string, identity?: RemoteSingerIdentity) => {
      this.requireActive();
      const result = this.queue.join(invitation, id, secret, name, revision, this.scope, identity);
      this.changed(this.notify.guests);
      return result;
    },
    resume: (secret: unknown) => { this.requireActive(); return this.queue.resume(secret, this.scope); },
    guestRoomRules: (session: unknown, _scope?: string, acceptedVersion?: string) => {
      this.requireActive();
      return this.queue.guestRoomRules(session, this.scope, acceptedVersion);
    },
    snapshot: (session: unknown) => { this.requireActive(); return { ...this.queue.snapshot(session, this.scope), songOffersEnabled: true, songInvitationsEnabled: true as const }; },
    notifications: (session: unknown) => { this.requireActive(); return this.queue.notifications(session, this.scope); },
    catalog: (session: unknown, offset = 0, limit = 50, query = '', _scope?: string, source?: SourceId) => {
      this.requireActive(); return this.queue.catalog(session, offset, limit, query, this.scope, source);
    },
    searchCatalog: async (session: unknown, offset = 0, limit = 50, query = '', _scope?: string, source?: SourceId) => {
      this.requireActive();
      const result = await this.queue.searchCatalog(session, offset, limit, query, this.scope, source);
      this.requireActive();
      return result;
    },
    outcome: (session: unknown, command: unknown) => { this.requireActive(); return this.queue.outcome(session, command, this.scope); },
    songOffers: (session: unknown) => { this.requireActive(); return this.queue.songOffers(session, this.scope); },
    changeSongOffer: (session: unknown, command: unknown) => {
      this.requireActive();
      return this.queue.requireRoomRules(session, this.scope) ?? this.queue.changeSongOffer(session, command, this.scope);
    },
    songInvitations: (session: unknown) => { this.requireActive(); return this.queue.songInvitations(session, this.scope); },
    changeSongInvitation: (session: unknown, command: unknown) => {
      this.requireActive();
      return this.queue.requireRoomRules(session, this.scope) ?? this.queue.changeSongInvitation(session, command, this.scope);
    },
    roomModeration: (session: unknown, command?: unknown) => { this.requireActive(); return this.queue.roomModeration(session, command, this.scope); },
    submit: (session: unknown, command: unknown) => {
      this.requireActive();
      return this.queue.requireRoomRules(session, this.scope) ?? this.queue.submit(session, command, this.scope);
    },
    setAvailability: (session: unknown, command: unknown) => { this.requireActive(); return this.queue.setAvailability(session, command, this.scope); },
    applaud: (session: unknown, command: unknown) => { this.requireActive(); return this.queue.applaud(session, command, this.scope); },
    submitPhoto: async (session: unknown, command: unknown) => {
      this.requireActive();
      return this.queue.requireRoomRules(session, this.scope) ?? this.queue.submitPhoto(session, command, this.scope);
    },
    withdraw: (session: unknown, command: unknown) => { this.requireActive(); return this.queue.withdraw(session, command, this.scope); },
    submitMissing: (session: unknown, command: unknown) => {
      this.requireActive();
      const result = this.queue.requireRoomRules(session, this.scope) ?? this.queue.submitMissing(session, command, this.scope);
      if (result.ok) this.changed(this.notify.missing);
      return result;
    },
  };
}

