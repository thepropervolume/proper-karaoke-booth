import { createHash, randomUUID } from 'node:crypto';
import { lstat, open, readFile, rename, unlink } from 'node:fs/promises';
import { basename, extname, isAbsolute, join } from 'node:path';
import { isManagedLibrarySource, type ManagedLibraryProvider, type ManagedLibrarySource, type ManagedLibraryStatus } from '../domain/managed-library';
import { parseRemoteTransferConnection, type RemoteTransferConnection } from '../domain/remote-transfer';
import type { Version } from '../domain';
import { googleDriveFileAtPath, readGoogleDriveShortcut, resolveGoogleDriveSelection, scanGoogleDrive, supportsGoogleDriveDesktop,
  type GoogleDriveFile, type GoogleDriveSelection } from './google-drive-source';
import { ProtectedProviderVault } from './karafun-session-vault';
import { managedContentRevision, type ManagedLibraryEntry } from './managed-library-index';
import { RemoteTransferLibrary, parseRemoteTransferFile, remoteTransferScope, type RemoteTransferFile } from './remote-transfer';

type DriveIndex = { id: string; selection: GoogleDriveSelection; files: GoogleDriveFile[]; skippedUnavailable: number };
type TransferIndex = { id: string; files: RemoteTransferFile[] };
type TransferCredentials = { accountScope: string; connection: RemoteTransferConnection };
type Commit = (id: string, files: readonly ManagedLibraryEntry[]) => void;
const MAX_INDEX_BYTES = 48 * 1024 ** 2;
const hash = (value: string) => createHash('sha256').update(value).digest('hex');
const isHash = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const driveId = ({ directory, mount }: GoogleDriveSelection) =>
  hash(JSON.stringify(process.platform === 'win32' ? [mount.toLowerCase(), directory.toLowerCase()] : [mount, directory]));

function parseCredentials(value: unknown): TransferCredentials {
  const record = value as { version?: unknown; accountScope?: unknown; connection?: unknown } | null;
  if (record?.version !== 1) throw new Error('The saved server sign-in is invalid.');
  const connection = parseRemoteTransferConnection(record.connection);
  if (record.accountScope !== remoteTransferScope(connection)) throw new Error('The saved server sign-in is invalid.');
  return { accountScope: record.accountScope, connection };
}

function isDriveFile(value: unknown): value is GoogleDriveFile {
  if (!value || typeof value !== 'object') return false;
  const file = value as Partial<GoogleDriveFile>;
  return isHash(file.id) && typeof file.path === 'string' && isAbsolute(file.path) &&
    typeof file.name === 'string' && file.name === basename(file.path) && extname(file.name).toLowerCase() === '.mp4' &&
    typeof file.size === 'number' && Number.isSafeInteger(file.size) && file.size > 0 &&
    typeof file.mtimeMs === 'number' && Number.isSafeInteger(file.mtimeMs) && file.revision === `${file.size}:${file.mtimeMs}`;
}

async function readIndex(path: string): Promise<Record<string, unknown> | null> {
  try {
    const info = await lstat(path);
    if (!info.isFile() || info.isSymbolicLink() || info.size > MAX_INDEX_BYTES) return null;
    const data = JSON.parse(await readFile(path, 'utf8'));
    return data && typeof data === 'object' && !Array.isArray(data) ? data : null;
  } catch { return null; }
}

async function writeIndex(path: string, data: DriveIndex | TransferIndex | null): Promise<void> {
  const value = JSON.stringify(data);
  if (Buffer.byteLength(value) > MAX_INDEX_BYTES) throw new Error('This folder has too many tracks to index at once.');
  const temporary = `${path}.${randomUUID()}.tmp`;
  const handle = await open(temporary, 'wx', 0o600);
  try {
    try { await handle.writeFile(value, 'utf8'); await handle.sync(); }
    finally { await handle.close(); }
    await rename(temporary, path);
  } finally { await unlink(temporary).catch(() => {}); }
}

export class ManagedLibrary {
  private drive: DriveIndex | null = null;
  private driveOnline = false;
  private server: TransferIndex | null = null;
  private credentials: TransferCredentials | null = null;
  private driveFiles = new Map<string, GoogleDriveFile>();
  private serverFiles = new Map<string, RemoteTransferFile>();
  private readonly transfer: RemoteTransferLibrary;
  private readonly vault: ProtectedProviderVault<TransferCredentials>;
  private readonly closing = new AbortController();
  private action: Promise<unknown> | undefined;

  constructor(private readonly profile: string, private readonly changed: () => void,
    private readonly readWindowsLink: (path: string) => string) {
    this.transfer = new RemoteTransferLibrary(profile);
    this.vault = new ProtectedProviderVault(join(profile, 'remote-library-connection.vault'), parseCredentials);
  }

  private path(provider: ManagedLibraryProvider): string {
    return join(this.profile, `managed-library-${provider}.json`);
  }

  private updateMaps(): void {
    this.driveFiles = new Map(this.drive?.files.map(file => [file.id, file]));
    this.serverFiles = new Map(this.server?.files.map(file => [file.id, file]));
    this.changed();
  }

  restore(): Promise<void> {
    return this.exclusive(async signal => {
      const [drive, server, credentials] = await Promise.all([
        readIndex(this.path('google-drive')), readIndex(this.path('ftp')), this.vault.load(signal).catch(() => null),
      ]);
      signal.throwIfAborted();
      const selection = drive?.selection as Partial<GoogleDriveSelection> | undefined;
      if (supportsGoogleDriveDesktop() && selection && typeof selection.directory === 'string' &&
          typeof selection.mount === 'string' && isAbsolute(selection.directory) && isAbsolute(selection.mount) &&
          drive?.id === driveId(selection as GoogleDriveSelection) && Array.isArray(drive.files) &&
          drive.files.every(isDriveFile) && typeof drive.skippedUnavailable === 'number' &&
          Number.isSafeInteger(drive.skippedUnavailable) && drive.skippedUnavailable >= 0) {
        const current = await resolveGoogleDriveSelection(selection.directory).catch(() => null);
        signal.throwIfAborted();
        this.drive = drive as DriveIndex;
        this.driveOnline = current?.mount === selection.mount;
      }
      if (credentials && server?.id === credentials.accountScope && Array.isArray(server.files)) {
        const files = server.files.map(parseRemoteTransferFile);
        if (files.every(file => file !== null)) {
          this.server = { id: credentials.accountScope, files };
          this.credentials = credentials;
        }
      }
      this.updateMaps();
    });
  }

  status(versions: readonly Version[]): ManagedLibraryStatus {
    return {
      sources: {
        'google-drive': { supported: supportsGoogleDriveDesktop(), connected: this.driveOnline, count: this.driveFiles.size,
          ...(this.drive ? { label: basename(this.drive.selection.directory) || 'Google Drive', skippedUnavailable: this.drive.skippedUnavailable } : {}) },
        ftp: { supported: true, connected: !!this.credentials, count: this.serverFiles.size,
          ...(this.credentials ? { label: `${this.credentials.connection.protocol.toUpperCase()} · ${this.credentials.connection.host}` } : {}) },
      },
      availableVersionIds: versions.flatMap(version =>
        !version.removedFromLibrary && isManagedLibrarySource(version.source) && this.available(version.source) ? [version.id] : []),
    };
  }

  connected(provider: ManagedLibraryProvider): boolean {
    return provider === 'google-drive' ? this.driveOnline : !!this.credentials;
  }

  available(source: ManagedLibrarySource): boolean {
    const file = source.provider === 'google-drive'
      ? this.driveOnline && this.drive?.id === source.libraryId && this.driveFiles.get(source.fileId)
      : this.credentials && this.server?.id === source.libraryId && this.serverFiles.get(source.fileId);
    return !!file && source.contentRevision === managedContentRevision(file.revision);
  }

  private exclusive<T>(operation: (signal: AbortSignal) => Promise<T>): Promise<T> {
    if (this.action || this.closing.signal.aborted) return Promise.reject(new Error('Wait for the current source operation to finish.'));
    const work = operation(this.closing.signal);
    this.action = work;
    const done = () => { if (this.action === work) this.action = undefined; };
    void work.then(done, done);
    return work;
  }

  chooseDrive(directory: string, commit: Commit): Promise<void> {
    return this.exclusive(signal => this.indexDrive(directory, commit, signal));
  }

  private async indexDrive(directory: string, commit: Commit, signal: AbortSignal): Promise<void> {
    const selection = await resolveGoogleDriveSelection(directory);
    const { files, skippedUnavailable } = await scanGoogleDrive(selection, signal, {
      readShortcut: (path, info, abort) => readGoogleDriveShortcut(path, info, abort, this.readWindowsLink),
    });
    const id = driveId(selection);
    const next = { id, selection, files, skippedUnavailable };
    await writeIndex(this.path('google-drive'), next);
    try {
      signal.throwIfAborted();
      commit(id, files);
    } catch (error) {
      await writeIndex(this.path('google-drive'), this.drive);
      throw error;
    }
    this.drive = next;
    this.driveOnline = true;
    this.updateMaps();
  }

  connect(input: unknown, commit: Commit): Promise<void> {
    return this.exclusive(signal => this.indexTransfer(parseRemoteTransferConnection(input), commit, signal, true));
  }

  private async indexTransfer(connection: RemoteTransferConnection, commit: Commit, signal: AbortSignal, remember: boolean): Promise<void> {
    const id = remoteTransferScope(connection);
    const files = await this.transfer.scan(connection, signal);
    const credentials = { accountScope: id, connection };
    const next = { id, files };
    const path = this.path('ftp');
    let saved = false, indexed = false;
    try {
      if (remember) {
        saved = await this.vault.save(credentials, signal);
        if (!saved) throw new Error('Enable the system credential store before connecting a server.');
      }
      await writeIndex(path, next);
      indexed = true;
      signal.throwIfAborted();
      commit(id, files);
    } catch (error) {
      if (indexed) await writeIndex(path, this.server);
      if (saved) {
        if (this.credentials) await this.vault.save(this.credentials);
        else await this.vault.clear();
      }
      if (!saved && error instanceof Error && error.name === 'KaraFunSessionVaultError')
        throw new Error('The system could not securely save the server sign-in.');
      throw error;
    }
    this.credentials = credentials;
    this.server = next;
    this.updateMaps();
  }

  refresh(provider: ManagedLibraryProvider, commit: Commit): Promise<void> {
    return this.exclusive(async signal => {
      if (provider === 'google-drive' && this.drive) return this.indexDrive(this.drive.selection.directory, commit, signal);
      if (provider === 'ftp' && this.credentials) return this.indexTransfer(this.credentials.connection, commit, signal, false);
      throw new Error('Connect this source before refreshing it.');
    });
  }

  disconnect(provider: ManagedLibraryProvider): Promise<void> {
    return this.exclusive(async () => {
      if (provider === 'ftp') await this.vault.clear().catch(() => { throw new Error('The saved server sign-in could not be cleared.'); });
      await writeIndex(this.path(provider), null);
      if (provider === 'google-drive') { this.drive = null; this.driveOnline = false; }
      else { this.server = null; this.credentials = null; }
      this.updateMaps();
    });
  }

  async file(source: ManagedLibrarySource, signal: AbortSignal): Promise<string> {
    if (!this.available(source)) throw new Error('Reconnect this recording’s source in My Sources.');
    const combined = AbortSignal.any([this.closing.signal, signal]);
    if (source.provider === 'ftp') {
      const connection = this.credentials!.connection;
      const file = this.serverFiles.get(source.fileId)!;
      return this.transfer.materialize(connection, file, combined);
    }
    const file = this.driveFiles.get(source.fileId)!;
    const info = await googleDriveFileAtPath(this.drive!.selection.mount, file.path);
    combined.throwIfAborted();
    if (info.size !== file.size || Math.trunc(info.mtimeMs) !== file.mtimeMs)
      throw new Error('This Google Drive video changed. Refresh the folder in My Sources and try again.');
    return file.path;
  }

  clearTransferCache(): Promise<unknown> {
    return this.exclusive(signal => this.transfer.clearCache(signal));
  }

  hasWork(): boolean { return !!this.action || this.transfer.hasWork(); }
  async shutdown(): Promise<void> {
    this.closing.abort();
    await Promise.allSettled([this.action, this.transfer.dispose()]);
  }
}
