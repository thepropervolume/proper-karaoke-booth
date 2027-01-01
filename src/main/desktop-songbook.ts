import { createHash, randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type { DesktopSongbookLogin, DesktopSongbookPlaylist, DesktopSongbookView } from '../domain/desktop-songbook';
import type { CatalogRequestTrack } from '../domain/catalog-request';
import type { Version } from '../domain';
import { parseSongbookMutation, parseSongbookReceipt, songbookRecordingIdentity, type SongbookReceipt, type SongbookRecording } from '../domain/singer-songbook';
import type { AccountPlaylistTarget } from '../domain/playlist-save';
import { sourceForVersion } from '../domain/source-visibility';
import { isRecordingKey, recordingKeyFor, type RecordingKey } from '../domain/song-rating';
import { INTERNET_QUEUE_ORIGIN } from '../remote/internet-session-control';
import { ProtectedProviderVault } from './karafun-session-vault';

type StoredSession = { token: string; accountScope: string };
type Session = StoredSession & { name: string; remembered: boolean };
type Action = 'password/login' | 'session' | 'songbook' | 'logout';
type Vault = Pick<ProtectedProviderVault<StoredSession>, 'load' | 'save' | 'clear'>;
const tokenFormat = /^[A-Za-z0-9_-]{43}$/;
const responseLimit = 2 * 1024 * 1024;
const scopeFor = (token: string) => createHash('sha256').update(token).digest('hex');

// Stable only within this account and show. No media fingerprint, folder name,
// provider file ID, real room ID or raw show identifier leaves the desktop.
function desktopRoom(ownerKey: string, showId: string) {
  return 'desktop-' + scopeFor(JSON.stringify(['local-show', ownerKey, showId]));
}
const localTrack = (room: string, versionId: string) => scopeFor(JSON.stringify([room, versionId]));

function recordingFor(version: Version, ownerKey: string, showId: string): SongbookRecording {
  const shared = { title: version.title, artist: version.artist, source: sourceForVersion(version) };
  const recordingKey = recordingKeyFor(version.source);
  if (recordingKey) return { ...shared, recordingKey };
  const roomId = desktopRoom(ownerKey, showId);
  return { ...shared, roomId, id: localTrack(roomId, version.id) };
}

function tokenRecord(value: unknown): StoredSession {
  const saved = object(value);
  const token = saved?.token;
  if (typeof token !== 'string' || !tokenFormat.test(token) || saved?.version !== 1 ||
      saved.accountScope !== scopeFor(token) || Object.keys(saved).length !== 3) throw new Error('Invalid saved sign-in');
  return { token, accountScope: saved.accountScope };
}

export const desktopSongbookVault = (file: string) => new ProtectedProviderVault(file, tokenRecord);
const object = (value: unknown): Record<string, unknown> | undefined =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;

function accountName(value: unknown): string {
  const name = object(object(value)?.account)?.name;
  if (typeof name !== 'string' || !name.trim() || [...name].length > 100 || /[\x00-\x1f\x7f]/.test(name))
    throw new Error('Invalid account response');
  return name.trim();
}

function loginInput(value: unknown): DesktopSongbookLogin {
  const input = object(value);
  if (!input || Object.keys(input).length !== 3 || typeof input.identifier !== 'string' ||
      !input.identifier.trim() || input.identifier.length > 254 || /[\x00-\x1f\x7f]/.test(input.identifier) ||
      typeof input.password !== 'string' || !input.password || [...input.password].length > 128 || typeof input.remember !== 'boolean')
    throw new Error('Enter your KaraBooth email or username and password.');
  return { identifier: input.identifier.trim(), password: input.password, remember: input.remember };
}

class AccountResponseError extends Error {
  constructor(readonly status: number) { super('Account request failed'); }
}

export function projectDesktopSongbook(receipt: SongbookReceipt, versions: readonly Version[],
  fingerprints: ReadonlyMap<string, string>, roomId?: string,
  catalog?: ReadonlyMap<string, CatalogRequestTrack>, showId?: string): DesktopSongbookPlaylist[] {
  const keys = new Set(receipt.data.playlists.flatMap(playlist => playlist.recordings.flatMap(track =>
    isRecordingKey(track.recordingKey) ? [track.recordingKey] : [])));
  const matches = new Map<RecordingKey, string | null>();
  if (keys.size) for (const version of versions) {
    const key = recordingKeyFor(version.source, fingerprints.get(version.id));
    if (key && keys.has(key)) matches.set(key, matches.has(key) ? null : version.id);
  }
  const versionIds = roomId ? new Set(versions.map(version => version.id)) : undefined;
  const local = showId && receipt.ownerKey ? desktopRoom(receipt.ownerKey, showId) : undefined;
  const localVersions = new Map<string, string>();
  if (local && receipt.data.playlists.some(p => p.recordings.some(track => track.roomId === local))) {
    const wanted = new Set(receipt.data.playlists.flatMap(p => p.recordings.filter(t => t.roomId === local).map(t => t.id)));
    for (const version of versions) {
      const key = localTrack(local, version.id);
      if (wanted.has(key)) localVersions.set(key, version.id);
    }
  }
  return receipt.data.playlists.map(playlist => ({
    id: playlist.id, name: playlist.name, starred: playlist.kind === 'starred',
    ...(receipt.data.visibility.publicProfile && receipt.data.visibility.playlists.includes(playlist.id) && { shared: true as const }),
    tracks: playlist.recordings.map(track => {
      const versionId = track.recordingKey ? matches.get(track.recordingKey) :
        local && track.roomId === local && track.id ? localVersions.get(track.id) :
        roomId && track.roomId === roomId && track.id && versionIds?.has(track.id) ? track.id : undefined;
      // An account reference can select an ID, never supply playback metadata.
      const video = track.source === 'karaokenerds' && track.recordingKey?.startsWith('youtube:') &&
        !matches.has(track.recordingKey) ? track.recordingKey.slice(8) : undefined;
      const trusted = video && catalog?.get(video);
      if (trusted && trusted.youtubeId === video)
        return { title: trusted.title, artist: trusted.artist, source: track.source, catalogTrack: trusted };
      return { title: track.title, artist: track.artist, ...(track.source && { source: track.source }), ...(versionId && { versionId }) };
    }),
  }));
}

/** Only the desktop host process owns the bearer and the authenticated Songbook document. */
export class DesktopSongbook {
  private session?: Session;
  private receipt?: SongbookReceipt;
  private refreshedAt?: number;
  private message?: string;
  private offline = false;
  private restored = false;
  private flight?: Promise<void>;
  private active = new AbortController();

  constructor(private readonly vault: Vault, private readonly fetcher: typeof fetch = fetch) {}

  catalogVideos() {
    const ids = new Set<string>();
    if (this.receipt && !this.offline) for (const playlist of this.receipt.data.playlists) {
      for (const track of playlist.recordings) {
        if (track.source === 'karaokenerds' && track.recordingKey?.startsWith('youtube:')) ids.add(track.recordingKey.slice(8));
      }
    }
    return [...ids];
  }

  view(versions: readonly Version[] = [], fingerprints: ReadonlyMap<string, string> = new Map(), roomId?: string,
      catalog?: ReadonlyMap<string, CatalogRequestTrack>, showId?: string): DesktopSongbookView {
    return this.session ? { state: this.offline ? 'offline' : 'ready', name: this.session.name, remembered: this.session.remembered,
      playlists: this.receipt ? projectDesktopSongbook(this.receipt, versions, fingerprints, roomId, this.offline ? undefined : catalog, showId) : [],
      ...(this.receipt?.ownerKey && { accountKey: this.accountKey() }),
      refreshedAt: this.refreshedAt, message: this.message } : { state: 'signed-out', message: this.message };
  }

  private accountKey() {
    return this.receipt?.ownerKey && scopeFor('desktop-playlists-' + this.receipt.ownerKey);
  }

  /** One optimistic account write. A stale or uncertain write must never overwrite a newer mobile edit. */
  async addRecordings(target: AccountPlaylistTarget, versions: readonly Version[], showId: string,
    local?: { fingerprint(id: string): string | undefined; roomId?: string }) {
    const { session, receipt } = this;
    if (!session || !receipt?.ownerKey || this.accountKey() !== target.accountKey || this.offline)
      throw new Error('Refresh Account Songbook and choose a playlist for the current account.');
    if (this.flight) throw new Error('Wait for Account Songbook to finish syncing.');
    const owner = receipt.ownerKey;
    const data = structuredClone(receipt.data);
    let playlist = target.kind === 'account' ? data.playlists.find(p => p.id === target.id) :
      target.kind === 'account-starred' ? data.playlists.find(p => p.kind === 'starred') : undefined;
    if (!playlist) {
      if (target.kind === 'account') throw new Error('That account playlist is no longer available.');
      const name = target.kind === 'new-account' ? target.name.trim() :
        session.name.slice(0, 85).trimEnd() + "'s Starred Songs";
      if (data.playlists.some(p => p.name.toLowerCase() === name.toLowerCase())) throw new Error('Choose a different playlist name.');
      playlist = { name, id: randomUUID(), recordings: [], ...(target.kind === 'account-starred' && { kind: 'starred' as const }) };
      data.playlists.push(playlist);
    }
    const existing = new Set(playlist.recordings.map(songbookRecordingIdentity));
    const hasLegacyLocal = playlist.recordings.some(t => t.recordingKey?.startsWith('sha256:'));
    for (const v of versions) {
      // The older mobile/room identity and the private desktop identity may
      // both resolve to this version. Compare locally without sending new hashes.
      if (local?.roomId && existing.has(`room:${local.roomId}:${v.id}`)) continue;
      if (hasLegacyLocal && !v.source && local) {
        const previous = recordingKeyFor(undefined, local.fingerprint(v.id));
        if (previous && existing.has(previous)) continue;
      }
      const recording = recordingFor(v, owner, showId);
      const key = songbookRecordingIdentity(recording);
      if (!existing.has(key)) { existing.add(key); playlist.recordings.push(recording); }
    }
    const input = parseSongbookMutation({ operationId: randomUUID(), expectedRevision: receipt.revision, data });
    if (!input) throw new Error('Check the playlist name and Songbook limits of 50 playlists and 300 recordings per playlist.');
    if (isDeepStrictEqual(input.data, receipt.data)) return;
    return this.run(async signal => {
      try {
        const saved = parseSongbookReceipt(await this.request('songbook', { input, token: session.token, signal }));
        if (signal.aborted || this.session !== session || !saved || saved.ownerKey !== owner ||
            saved.revision !== receipt.revision + 1 || !isDeepStrictEqual(saved.data, input.data)) throw new Error('Unconfirmed');
        this.receipt = saved;
        this.refreshedAt = Date.now();
        this.message = undefined;
      } catch (error) {
        if (signal.aborted) throw new Error('The account changed during the save. Refresh to check your playlist.');
        if (error instanceof AccountResponseError && error.status === 401) {
          this.reset('Your sign-in expired. Sign in to Account Songbook again.');
          await this.vault.clear(session.accountScope).catch(() => {});
          throw new Error('Your sign-in expired. Sign in to Account Songbook again.');
        }
        this.offline = true;
        this.message = error instanceof AccountResponseError && error.status === 409 ?
          'Account Songbook changed on another device. Refresh before saving again.' :
          'Could not confirm this save. Refresh Account Songbook to check your playlist.';
        throw new Error(this.message);
      }
    });
  }

  /** Safe to expose to the authenticated loopback CLI. */
  status() {
    return { signedIn: !!this.session, synced: !!this.receipt && !this.offline, playlistCount: this.receipt?.data.playlists.length ?? 0 };
  }

  private reset(message?: string) {
    this.active.abort();
    this.active = new AbortController();
    this.flight = undefined;
    this.session = undefined;
    this.receipt = undefined;
    this.refreshedAt = undefined;
    this.message = message;
    this.offline = false;
    this.restored = true;
  }

  private run(work: (signal: AbortSignal) => Promise<void>) {
    const task = work(this.active.signal).finally(() => { if (this.flight === task) this.flight = undefined; });
    this.flight = task;
    return task;
  }

  private async request(action: Action, options: { input?: {email: string; password: string} | {}; token?: string; signal: AbortSignal }) {
    const response = await this.fetcher(`${INTERNET_QUEUE_ORIGIN}/v1/mobile/account/${action}`, {
      method: options.input ? 'POST' : 'GET', credentials: 'omit', redirect: 'error', cache: 'no-store',
      headers: { Accept: 'application/json', Origin: INTERNET_QUEUE_ORIGIN,
        ...(options.token && { Authorization: `Bearer ${options.token}` }),
        ...(options.input && { 'Content-Type': 'application/json' }) },
      ...(options.input && { body: JSON.stringify(options.input) }),
      signal: AbortSignal.any([options.signal, AbortSignal.timeout(25_000)]),
    });
    if (!response.ok || action === 'logout') {
      void response.body?.cancel().catch(() => {});
      if (!response.ok) throw new AccountResponseError(response.status);
      return null;
    }
    if (!response.body || !/^application\/json(?:;|$)/i.test(response.headers.get('Content-Type') ?? '')) {
      void response.body?.cancel().catch(() => {});
      throw new Error('Invalid response');
    }
    const chunks: Uint8Array[] = [], reader = response.body.getReader();
    let size = 0;
    try {
      for (;;) {
        const part = await reader.read();
        if (part.done) break;
        size += part.value.length;
        if (size > responseLimit) throw new Error('Response too large');
        chunks.push(part.value);
      }
    } finally { void reader.cancel().catch(() => {}); }
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)));
  }

  private async readSongbook(session: Session, signal: AbortSignal) {
    try {
      const receipt = parseSongbookReceipt(await this.request('songbook', { token: session.token, signal }));
      if (!receipt) throw new Error('Invalid Songbook');
      if (signal.aborted) return;
      const previous = this.receipt;
      if (previous?.ownerKey && previous.ownerKey !== receipt.ownerKey) {
        this.reset('The account changed. Sign in again to open its Songbook.');
        await this.vault.clear(session.accountScope).catch(() => {});
        return;
      }
      if (!previous || previous.revision <= receipt.revision) this.receipt = receipt;
      this.offline = false;
      this.message = undefined;
      this.refreshedAt = Date.now();
    } catch (error) {
      if (signal.aborted) return;
      if (error instanceof AccountResponseError && error.status === 401) {
        this.reset('Your sign-in expired. Sign in again to open your Songbook.');
        await this.vault.clear(session.accountScope).catch(() => {});
        return;
      }
      this.offline = true;
      this.message = this.receipt ? 'Could not refresh. Showing the last confirmed Songbook.' : 'Account Sync is unavailable. Try refreshing.';
    }
  }

  refresh() {
    return this.flight ?? this.run(async signal => {
      if (!this.restored && !this.session) {
        try {
          const stored = await this.vault.load(signal);
          if (signal.aborted) return;
          if (stored) {
            try {
              const name = accountName(await this.request('session', { token: stored.token, signal }));
              if (!signal.aborted) this.session = { ...stored, name, remembered: true };
            } catch (error) {
              if (signal.aborted) return;
              if (error instanceof AccountResponseError && error.status === 401) {
                await this.vault.clear(stored.accountScope).catch(() => {});
                if (!signal.aborted) this.message = 'Your sign-in expired. Sign in again to open your Songbook.';
              } else {
                this.message = 'Could not verify your saved sign-in. Refresh or sign in again.';
                return;
              }
            }
          }
          this.restored = true;
        } catch {
          if (!signal.aborted) this.message = 'Could not open your saved sign-in. Refresh or sign in again.';
        }
      }
      if (this.session && !signal.aborted) await this.readSongbook(this.session, signal);
    });
  }

  async signIn(value: unknown) {
    const { identifier, password, remember } = loginInput(value);
    if (this.session) throw new Error('Sign out before connecting another account.');
    this.reset();
    return this.run(async signal => {
      try {
        const wire = await this.request('password/login', { input: { email: identifier, password }, signal });
        const token = object(wire)?.token, name = accountName(wire);
        if (typeof token !== 'string' || !tokenFormat.test(token)) throw new Error('Invalid session');
        if (signal.aborted) return;
        const accountScope = scopeFor(token);
        await this.vault.clear();
        const remembered = remember && await this.vault.save({ token, accountScope }, signal).catch(() => false);
        if (signal.aborted) return;
        this.session = { token, name, remembered, accountScope };
        await this.readSongbook(this.session, signal);
      } catch (error) {
        if (signal.aborted) return;
        if (error instanceof AccountResponseError && [400, 401, 403].includes(error.status))
          this.message = 'That email, username or password did not match.';
        else if (error instanceof AccountResponseError && error.status === 429)
          this.message = 'Too many sign-in attempts. Wait a moment and try again.';
        else this.message = 'Could not sign in. Try again or check that your KaraBooth account works on mobile.';
      }
    });
  }

  async signOut() {
    const token = this.session?.token;
    this.reset();
    const signal = this.active.signal;
    const cleared = await this.vault.clear().then(() => true, () => false);
    // A failed local cleanup must not keep a reusable bearer. Try revoking the session as well.
    const revoked = token ? await this.request('logout', { token, input: {}, signal }).then(() => true, () => false) : false;
    if (!signal.aborted && !cleared && !revoked) this.message = 'Could not remove the remembered sign-in. Retry Sign Out before restarting.';
  }
}
