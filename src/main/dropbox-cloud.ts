import { createHash, randomUUID } from 'node:crypto';
import { lstat, mkdir, mkdtemp, open, readdir, rm, rmdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { Version } from '../domain';
import { isDropboxId, type DropboxFolder, type DropboxStatus } from '../domain/dropbox-cloud';
import type { DropboxSource } from '../domain/streaming-source';
import { DropboxApi, DropboxApiError, type DropboxToken, type DropboxVideo } from './dropbox-api';
import { authorizeDropbox } from './dropbox-authorization';
import { ProtectedProviderVault } from './karafun-session-vault';
import type { StoredMedia } from './store';

type Connection = { accountScope: string; appKey: string; refresh: string; selection?: DropboxFolder };

export function parseDropboxConnection(value: unknown): Connection {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid Dropbox connection.');
  const record = value as Record<string, unknown>;
  const { appKey, accountScope, refresh, selection } = record;
  const folder = selection as Partial<DropboxFolder> | undefined;
  if (record.version !== 1 || typeof appKey !== 'string' || !/^[A-Za-z0-9]{8,64}$/.test(appKey) ||
      typeof accountScope !== 'string' || !/^[a-f0-9]{64}$/.test(accountScope) ||
      typeof refresh !== 'string' || !/^[A-Za-z0-9._~-]{16,4096}$/.test(refresh) ||
      selection !== undefined && (!folder || !isDropboxId(folder.id) || typeof folder.name !== 'string' || !folder.name ||
        folder.name.length > 255 || typeof folder.path !== 'string' || !folder.path.startsWith('/') || folder.path.length > 4096))
    throw new Error('Invalid Dropbox connection.');
  return { appKey, accountScope, refresh, ...(folder ? { selection: { id: folder.id!, name: folder.name!, path: folder.path! } } : {}) };
}

type Options = {
  key?: string;
  profile: string;
  openBrowser(url: string): Promise<void>;
  versions(): readonly Version[];
  changed(status: DropboxStatus): void;
  api?: DropboxApi;
  authorize?: typeof authorizeDropbox;
  vault?: Pick<ProtectedProviderVault<Connection>, 'load' | 'save' | 'clear'>;
};

export class DropboxCloud {
  private readonly api: DropboxApi;
  private readonly vault: Pick<ProtectedProviderVault<Connection>, 'load' | 'save' | 'clear'>;
  private connection: Connection | null = null;
  private token: DropboxToken | null = null;
  private statusState: DropboxStatus['state'];
  private operation: Promise<unknown> | null = null;
  private readonly lifetime = new AbortController();
  private readonly media = new Map<string, StoredMedia>();
  private directory: string | undefined;
  private pendingMedia: Promise<StoredMedia> | null = null;
  private readonly retired = new Set<Promise<void>>();

  constructor(private readonly options: Options) {
    this.api = options.api ?? new DropboxApi();
    this.vault = options.vault ?? new ProtectedProviderVault(join(options.profile, 'dropbox-connection.bin'), parseDropboxConnection);
    this.statusState = options.key ? 'disconnected' : 'unconfigured';
  }

  hasSelection(): boolean { return this.statusState === 'connected' && !!this.connection?.selection; }
  connectionStatus() { return { state: this.statusState, folderSelected: this.hasSelection() }; }

  hasShutdownWork(): boolean { return !!this.operation || !!this.directory || !!this.pendingMedia; }

  status(): DropboxStatus {
    const selection = this.connection?.selection;
    return { state: this.statusState, selection, availableVersionIds: selection && this.statusState === 'connected' ?
      this.options.versions().filter(version => !version.removedFromLibrary && this.available(version.source)).map(version => version.id) : [] };
  }

  available(source: Version['source']): boolean {
    const connection = this.connection;
    return source?.provider === 'dropbox' && this.statusState === 'connected' &&
      source.accountScope === connection?.accountScope && source.folderId === connection.selection?.id;
  }

  private publish() { this.options.changed(this.status()); }

  private exclusive<T>(operation: () => Promise<T>): Promise<T> {
    if (this.lifetime.signal.aborted) return Promise.reject(new Error('KaraBooth is closing.'));
    if (this.operation) return Promise.reject(new Error('Wait for the current Dropbox operation to finish.'));
    const running = operation();
    this.operation = running;
    return running.finally(() => { if (this.operation === running) this.operation = null; });
  }

  private async access(connection: Connection, signal: AbortSignal) {
    if (this.token && this.token.expiresAt > Date.now() + 30_000) return this.token.access;
    const token = await this.api.token(connection.appKey, { grant_type: 'refresh_token', refresh_token: connection.refresh }, signal);
    signal.throwIfAborted();
    if (this.connection !== connection) throw new Error('The Dropbox connection changed. Try again.');
    this.token = token;
    return token.access;
  }

  private async connected<T>(operation: (connection: Connection, access: string) => Promise<T>, signal: AbortSignal): Promise<T> {
    const connection = this.connection;
    if (!connection || this.statusState !== 'connected') throw new Error('Connect Dropbox in Preferences → Library & Sources.');
    try {
      const result = await operation(connection, await this.access(connection, signal));
      signal.throwIfAborted();
      if (connection !== this.connection) throw new Error('The Dropbox connection changed. Try again.');
      return result;
    } catch (error) {
      if (this.connection === connection && error instanceof DropboxApiError && error.reason === 'auth') {
        this.token = null; this.statusState = 'disconnected'; this.publish();
      }
      throw error;
    }
  }

  private cacheRoot(): string { return join(this.options.profile, 'dropbox-playback'); }

  private async clearAbandonedMedia(): Promise<void> {
    const root = this.cacheRoot();
    if (!(await lstat(root).catch(() => null))?.isDirectory()) return;
    const entries = await readdir(root, { withFileTypes: true });
    for (const entry of entries) {
      if (this.lifetime.signal.aborted || this.pendingMedia) return;
      if (!entry.isDirectory() || !/^playback-[A-Za-z0-9]{6}$/.test(entry.name)) continue;
      const folder = join(root, entry.name);
      for (const file of await readdir(folder, { withFileTypes: true }).catch(() => [])) {
        if (file.isFile() && /^[a-f0-9-]{36}\.mp4$/.test(file.name)) await rm(join(folder, file.name), { force: true }).catch(() => {});
      }
      await rmdir(folder).catch(() => {});
    }
  }

  restore(): Promise<void> {
    return this.exclusive(async () => {
      const signal = this.lifetime.signal;
      await this.clearAbandonedMedia().catch(() => {});
      if (!this.options.key || signal.aborted) return;
      try {
        const saved = await this.vault.load(signal);
        if (!saved || saved.appKey !== this.options.key) return;
        this.connection = saved;
        await this.access(saved, signal);
        this.statusState = 'connected';
      } catch (error) {
        if (!signal.aborted) this.statusState = error instanceof DropboxApiError && error.reason === 'auth' ? 'disconnected' : 'unavailable';
      }
      if (!signal.aborted) this.publish();
    });
  }

  connect(): Promise<DropboxStatus> {
    return this.exclusive(async () => {
      const key = this.options.key;
      if (!key) throw new Error('KaraBooth has no Dropbox App key configured.');
      const signal = AbortSignal.any([this.lifetime.signal, AbortSignal.timeout(180_000)]);
      const approval = await (this.options.authorize ?? authorizeDropbox)(key, this.options.openBrowser, signal);
      const token = await this.api.token(key, { grant_type: 'authorization_code', code: approval.code,
        code_verifier: approval.verifier, redirect_uri: approval.redirect }, signal);
      if (!token.refresh || !token.accountId)
        throw new Error('Dropbox did not grant offline read access. Verify the app’s Dropbox permissions and try again.');
      const accountScope = createHash('sha256').update(token.accountId).digest('hex');
      const previous = this.connection;
      const connection = { accountScope, appKey: key, refresh: token.refresh,
        ...(previous?.accountScope === accountScope && previous.selection ? { selection: previous.selection } : {}) };
      if (!await this.vault.save(connection, signal))
        throw new Error('Enable secure credential storage on this device before connecting Dropbox.');
      this.connection = connection;
      this.token = token;
      this.statusState = 'connected'; this.publish();
      return this.status();
    });
  }

  disconnect(): Promise<DropboxStatus> {
    return this.exclusive(async () => {
      await this.vault.clear();
      this.connection = null; this.token = null;
      this.statusState = this.options.key ? 'disconnected' : 'unconfigured';
      this.publish();
      return this.status();
    });
  }

  folders(parent: string | null): Promise<DropboxFolder[]> {
    return this.exclusive(() => this.connected((_connection, access) => this.api.folders(access, parent ?? '', this.lifetime.signal), this.lifetime.signal));
  }

  select(id: string, commit: (folder: DropboxFolder, owner: string, videos: DropboxVideo[]) => void): Promise<DropboxStatus> {
    return this.exclusive(async () => {
      const signal = AbortSignal.any([this.lifetime.signal, AbortSignal.timeout(180_000)]);
      const indexed = await this.connected(async (connection, access) => {
        const { lowerPath, ...selection } = await this.api.folder(access, id, signal);
        const videos = await this.api.videos(access, { ...selection, lowerPath }, signal);
        const updated = { ...connection, selection };
        return { previous: connection, updated, videos };
      }, signal);
      if (!await this.vault.save(indexed.updated, signal)) throw new Error('Could not save the Dropbox folder securely.');
      try {
        signal.throwIfAborted();
        commit(indexed.updated.selection, indexed.updated.accountScope, indexed.videos);
      } catch (error) {
        // Recover the previous selection if writing the show fails. An interruption
        // between stores still leaves a safe, refreshable empty selection.
        await this.vault.save(indexed.previous).catch(() => {});
        throw error;
      }
      this.connection = indexed.updated;
      this.publish();
      return this.status();
    });
  }

  mediaFor(id: string): StoredMedia | undefined { return this.media.get(id); }

  prepare(id: string, source: DropboxSource, abort: AbortSignal): Promise<StoredMedia> {
    if (this.pendingMedia) return Promise.reject(new Error('A Dropbox video is already being prepared.'));
    const task = this.download(id, source, abort);
    this.pendingMedia = task;
    return task.finally(() => { if (this.pendingMedia === task) this.pendingMedia = null; });
  }

  private async download(id: string, source: DropboxSource, abort: AbortSignal): Promise<StoredMedia> {
    const signal = AbortSignal.any([abort, this.lifetime.signal, AbortSignal.timeout(300_000)]);
    if (!this.available(source)) throw new Error('Connect Dropbox and choose this recording’s folder in My Sources.');
    let path: string | undefined;
    try {
      const media = await this.connected(async (_connection, access) => {
        const folder = await this.api.folder(access, source.folderId, signal);
        const video = await this.api.video(access, source.fileId, signal);
        if (!video.lowerPath.startsWith(folder.lowerPath + '/')) throw new DropboxApiError('missing');
        const body = await this.api.download(access, video, signal);
        try {
          if (!this.directory) {
            const parent = this.cacheRoot();
            await mkdir(parent, { recursive: true, mode: 0o700 });
            if (!(await lstat(parent)).isDirectory()) throw new Error('The Dropbox playback folder could not be opened.');
            this.directory = await mkdtemp(join(parent, 'playback-'));
          }
          path = join(this.directory, randomUUID() + '.mp4');
          return await saveDropboxVideo(id, path, body, video, signal);
        } finally {
          if (!body.locked) await body.cancel().catch(() => {});
        }
      }, signal);
      const previous = this.media.get(id);
      if (previous) this.remove(previous.path);
      this.media.set(id, media);
      return media;
    } catch (error) {
      if (path) this.remove(path);
      throw error;
    }
  }

  private remove(path: string) {
    const deleting = rm(path, { force: true, maxRetries: 2 }).catch(() => {});
    this.retired.add(deleting);
    void deleting.finally(() => this.retired.delete(deleting));
  }

  prune(playingId?: string, retainedIds?: ReadonlySet<string>) {
    if (this.pendingMedia) return;
    for (const [id, media] of this.media) {
      if (playingId === id || retainedIds?.has(id)) continue;
      this.media.delete(id);
      this.remove(media.path);
    }
  }

  async shutdown() {
    this.lifetime.abort();
    await Promise.allSettled([this.operation, this.pendingMedia]);
    this.prune();
    await Promise.all(this.retired);
    if (this.directory) await rm(this.directory, { recursive: true, force: true, maxRetries: 2 }).catch(() => {});
  }
}

const BLOCK = 4 * 1024 * 1024;

export async function saveDropboxVideo(id: string, path: string, body: ReadableStream<Uint8Array>, video: DropboxVideo, signal: AbortSignal): Promise<StoredMedia> {
  const handle = await open(path, 'wx', 0o600);
  const reader = body.getReader();
  const composite = createHash('sha256'), fingerprint = createHash('sha256');
  let block = createHash('sha256'), blockBytes = 0, received = 0;
  try {
    const cancel = () => { void reader.cancel().catch(() => {}); };
    signal.addEventListener('abort', cancel, { once: true });
    try {
      while (true) {
        signal.throwIfAborted();
        const { done, value } = await reader.read();
        if (done) break;
        received += value.length;
        if (received > video.size) throw new Error('Dropbox returned a video with an unexpected size.');
        fingerprint.update(value);
        for (let offset = 0; offset < value.length;) {
          const end = Math.min(value.length, offset + BLOCK - blockBytes);
          block.update(value.subarray(offset, end));
          blockBytes += end - offset;
          offset = end;
          if (blockBytes === BLOCK) {
            composite.update(block.digest());
            block = createHash('sha256');
            blockBytes = 0;
          }
        }
        for (let offset = 0; offset < value.length;) {
          const { bytesWritten } = await handle.write(value, offset, value.length - offset);
          if (!bytesWritten) throw new Error('Could not save the Dropbox video for playback.');
          offset += bytesWritten;
        }
      }
    } finally { signal.removeEventListener('abort', cancel); }
    signal.throwIfAborted();
    if (blockBytes) composite.update(block.digest());
    if (received !== video.size || composite.digest('hex') !== video.contentHash)
      throw new Error('The Dropbox video did not pass its integrity check. Try playing it again.');
    return { id, path, fingerprint: fingerprint.digest('hex') };
  } finally {
    await reader.cancel().catch(() => {});
    await handle.close();
  }
}
