import { createHash, timingSafeEqual } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { link, lstat, mkdir, mkdtemp, open, readdir, rm, rmdir } from 'node:fs/promises';
import { isIP } from 'node:net';
import { join, posix } from 'node:path';
import { Transform, type Writable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { Client as FtpClient } from 'basic-ftp';
import { Client as SshClient, type FileEntryWithStats, type SFTPWrapper } from 'ssh2';
import {
  isRemoteTransferPath, isRemoteTransferSegment, parseRemoteTransferConnection, type RemoteTransferConnection,
} from '../domain/remote-transfer';

export const REMOTE_TRANSFER_MAX_FILE_BYTES = 8 * 1024 ** 3;
const MAX_CACHE_BYTES = 24 * 1024 ** 3, MAX_ENTRIES = 50_000, MAX_DIRECTORIES = 2_000, MAX_DEPTH = 32;
const MAX_LISTING_BYTES = 4 * 1024 ** 2, MAX_SFTP_PAGES = 256, CONNECT_TIMEOUT = 12_000;
const SCAN_TIMEOUT = 120_000, DOWNLOAD_TIMEOUT = 15 * 60_000;
const hashPattern = /^[a-f0-9]{64}$/u;

export type RemoteTransferFile = { id: string; path: string; name: string; size: number; revision: string };

type Entry = {
  name: string;
  kind: 'file' | 'directory' | 'other';
  size: number;
  modified: string;
};
type Session = {
  list(path: string): Promise<Entry[]>;
  download(path: string, destination: Writable): Promise<unknown>;
  close(): void;
};
type Connect = (connection: RemoteTransferConnection, signal: AbortSignal) => Promise<Session>;

const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const inDirectory = (path: string, directory: string) => directory === '/' ? path !== '/' : path.startsWith(directory + '/');
const validSize = (size: unknown): size is number => typeof size === 'number' && Number.isSafeInteger(size) && size > 0 &&
  size <= REMOTE_TRANSFER_MAX_FILE_BYTES;
const isVideo = (name: string) => posix.extname(name).toLowerCase() === '.mp4';

export function remoteTransferScope(connection: RemoteTransferConnection): string {
  return digest([connection.protocol, connection.host, connection.port, connection.username, connection.directory, connection.hostKeyFingerprint]);
}

export function parseRemoteTransferFile(value: unknown): RemoteTransferFile | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const { id, path, name, size, revision } = value as Record<string, unknown>;
  if (typeof id !== 'string' || !hashPattern.test(id) || !isRemoteTransferPath(path) ||
      !isRemoteTransferSegment(name) || name !== posix.basename(path) || !isVideo(name) || !validSize(size) ||
      typeof revision !== 'string' || !hashPattern.test(revision)) return null;
  return { id, path, name, size, revision };
}

function remoteFile(scope: string, path: string, entry: Entry): RemoteTransferFile {
  return { id: digest([scope, path]), path, name: entry.name, size: entry.size, revision: digest([entry.size, entry.modified]) };
}

class TransferError extends Error {}

/** End the wait even when a network library does not immediately settle on socket close. */
async function withAbort<T>(operation: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) { void operation.catch(() => {}); throw signal.reason; }
  let abort: () => void;
  const cancelled = new Promise<never>((_, reject) => { abort = () => reject(signal.reason); });
  signal.addEventListener('abort', abort!, { once: true });
  try { return await Promise.race([operation, cancelled]); }
  finally { signal.removeEventListener('abort', abort!); }
}

async function connectFtp(connection: RemoteTransferConnection, signal: AbortSignal): Promise<Session> {
  const client = new FtpClient(CONNECT_TIMEOUT, { allowSeparateTransferHost: false, maxListingBytes: MAX_LISTING_BYTES });
  const close = () => client.close();
  signal.addEventListener('abort', close, { once: true });
  try {
    await withAbort(client.access({
      host: connection.host, port: connection.port, user: connection.username, password: connection.password,
      secure: connection.protocol === 'ftps',
      secureOptions: { rejectUnauthorized: true, minVersion: 'TLSv1.2', ...(!isIP(connection.host) && { servername: connection.host }) },
    }), signal);
    if (connection.protocol === 'ftps') {
      // Some servers accept TLS on the control channel while refusing private data transfers.
      await withAbort(client.send('PBSZ 0'), signal);
      await withAbort(client.send('PROT P'), signal);
    }
    return {
      async list(path) {
        const entries = await client.list(path);
        return entries.map(entry => ({
          name: entry.name, kind: entry.isSymbolicLink ? 'other' : entry.isDirectory ? 'directory' : entry.isFile ? 'file' : 'other',
          size: entry.size,
          modified: entry.modifiedAt && Number.isFinite(entry.modifiedAt.getTime()) ? entry.modifiedAt.toISOString() : entry.rawModifiedAt,
        }));
      },
      download: (path, destination) => client.downloadTo(destination, path),
      close() { signal.removeEventListener('abort', close); close(); },
    };
  } catch (error) { signal.removeEventListener('abort', close); close(); throw error; }
}

/** Read one SFTP directory reply at a time, including the server's explicit end marker. */
async function listSftp(sftp: SFTPWrapper, directory: string): Promise<Entry[]> {
  const canonical = await new Promise<string>((resolve, reject) => {
    sftp.realpath(directory, (error, value) => error ? reject(error) : resolve(value));
  });
  if (canonical !== directory) throw new TransferError('Choose a remote directory that does not use a symbolic link.');
  const handle = await new Promise<Buffer>((resolve, reject) => {
    sftp.opendir(directory, (error, value) => error ? reject(error) : resolve(value));
  });
  const rows: Entry[] = [];
  try {
    for (let page = 0; page < MAX_SFTP_PAGES; page++) {
      const list = await new Promise<FileEntryWithStats[] | null>((resolve, reject) => {
        sftp.readdir(handle, (error, value) => {
          if (!error) resolve(value);
          else if ((error as Error & {code?: unknown}).code === 1) resolve(null);
          else reject(error);
        });
      });
      if (!list) return rows;
      if (rows.length + list.length > MAX_ENTRIES) throw new TransferError('Choose a smaller remote folder.');
      for (const entry of list) rows.push({
        name: entry.filename,
        kind: entry.attrs.isDirectory() ? 'directory' : entry.attrs.isFile() ? 'file' : 'other',
        size: entry.attrs.size, modified: String(entry.attrs.mtime),
      });
    }
    throw new TransferError('Choose a smaller remote folder.');
  } finally { sftp.close(handle, () => {}); }
}

async function connectSftp(connection: RemoteTransferConnection, signal: AbortSignal): Promise<Session> {
  const client = new SshClient();
  const expected = Buffer.from(connection.hostKeyFingerprint!.slice(7), 'base64');
  let unverified = false;
  const close = () => { client.destroy(); };
  signal.addEventListener('abort', close, { once: true });
  try {
    const channel = await withAbort(new Promise<SFTPWrapper>((resolve, reject) => {
      client.on('error', reject);
      client.once('close', () => reject(new Error('SFTP connection closed.')));
      client.once('ready', () => {
        client.sftp((error, sftp) => error ? reject(error) : resolve(sftp));
      });
      client.connect({
        host: connection.host, port: connection.port, username: connection.username, password: connection.password,
        readyTimeout: CONNECT_TIMEOUT, keepaliveInterval: 10_000, keepaliveCountMax: 2,
        hostVerifier: (key: Buffer) => {
          unverified = !timingSafeEqual(expected, createHash('sha256').update(key).digest());
          return !unverified;
        },
      });
    }), signal);
    return {
      list: path => listSftp(channel, path),
      download: (path, destination) => pipeline(channel.createReadStream(path), destination, { signal }),
      close() { signal.removeEventListener('abort', close); close(); },
    };
  } catch (error) {
    signal.removeEventListener('abort', close); close();
    if (unverified) throw new TransferError('The SFTP server host key did not match the saved fingerprint.');
    throw error;
  }
}

const connect: Connect = (connection, signal) => connection.protocol === 'sftp' ? connectSftp(connection, signal) : connectFtp(connection, signal);

async function fileStat(path: string) {
  try { return await lstat(path); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null; throw error; }
}

export class RemoteTransferLibrary {
  private readonly cacheRoot: string;
  private readonly lifetime = new AbortController();
  private scanning = false;
  private downloading = false;
  private clearing = false;

  constructor(profile: string, private readonly openSession: Connect = connect) {
    this.cacheRoot = join(profile, 'remote-transfer-cache');
  }

  hasWork(): boolean { return this.scanning || this.downloading || this.clearing; }
  dispose(): void { this.lifetime.abort(new TransferError('KaraBooth is closing.')); }

  private signal(deadline: number, provided?: AbortSignal): AbortSignal {
    const limits = [this.lifetime.signal, AbortSignal.timeout(deadline)];
    if (provided) limits.push(provided);
    return AbortSignal.any(limits);
  }

  private async useSession<T>(connection: RemoteTransferConnection, signal: AbortSignal, action: (session: Session) => Promise<T>): Promise<T> {
    signal.throwIfAborted();
    const opening = this.openSession(connection, signal);
    let session: Session;
    try { session = await withAbort(opening, signal); }
    catch (error) { void opening.then(late => late.close(), () => {}); throw error; }
    try {
      signal.throwIfAborted();
      return await withAbort(action(session), signal);
    } finally { session.close(); }
  }

  async scan(input: RemoteTransferConnection, provided?: AbortSignal): Promise<RemoteTransferFile[]> {
    const connection = parseRemoteTransferConnection(input);
    if (this.scanning) throw new TransferError('Wait for the current remote library refresh to finish.');
    this.scanning = true;
    const signal = this.signal(SCAN_TIMEOUT, provided);
    const scope = remoteTransferScope(connection);
    try {
      return await this.useSession(connection, signal, async session => {
        const queue = [{ path: connection.directory, depth: 0 }], seen = new Set([connection.directory]);
        const files: RemoteTransferFile[] = [];
        let entries = 0;
        for (const folder of queue) {
          signal.throwIfAborted();
          for (const entry of await session.list(folder.path)) {
            if (++entries > MAX_ENTRIES) throw new TransferError('Choose a smaller remote folder.');
            if (!isRemoteTransferSegment(entry.name)) continue;
            const path = posix.join(folder.path, entry.name);
            if (!isRemoteTransferPath(path) || !inDirectory(path, connection.directory) || seen.has(path)) continue;
            seen.add(path);
            if (entry.kind === 'directory') {
              if (folder.depth >= MAX_DEPTH || queue.length >= MAX_DIRECTORIES) throw new TransferError('Choose a smaller remote folder.');
              queue.push({ path, depth: folder.depth + 1 });
            } else if (entry.kind === 'file' && isVideo(entry.name) && validSize(entry.size)) files.push(remoteFile(scope, path, entry));
          }
        }
        signal.throwIfAborted();
        return files;
      });
    } catch (error) {
      if (error instanceof TransferError || provided?.aborted) throw error;
      throw new TransferError('KaraBooth could not read the remote library. Check the server, credentials, and folder.');
    } finally { this.scanning = false; }
  }

  private async cacheDirectory() {
    try { await mkdir(this.cacheRoot, { mode: 0o700 }); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
    const directory = await lstat(this.cacheRoot);
    if (!directory.isDirectory() || directory.isSymbolicLink()) throw new TransferError('The remote video cache location is unavailable.');
    return this.cacheRoot;
  }

  private async checkSpace(directory: string, bytes: number) {
    let occupied = 0;
    for await (const file of this.cacheFiles(directory)) {
      occupied += file.size;
      if (occupied + bytes > MAX_CACHE_BYTES) throw new TransferError('The remote video cache is full.');
    }
  }

  private async *cacheFiles(directory: string) {
    for (const name of await readdir(directory)) {
      const path = join(directory, name);
      if (/^[a-f0-9]{64}\.mp4$/u.test(name)) {
        const info = await fileStat(path);
        if (info?.isFile()) yield { path, size: info.size, scratch: undefined };
      } else if (/^\.download-[A-Za-z0-9]{6}$/u.test(name)) {
        // A process interruption may leave a private, partially downloaded file.
        const info = await fileStat(path);
        if (!info?.isDirectory()) continue;
        const temporary = join(path, 'video.part'), part = await fileStat(temporary);
        if (part?.isFile()) yield { path: temporary, size: part.size, scratch: path };
      }
    }
  }

  async clearCache(provided?: AbortSignal): Promise<{ count: number; bytes: number }> {
    if (this.clearing || this.downloading) throw new TransferError('Wait for the current remote video operation to finish.');
    this.clearing = true;
    try {
      const signal = this.signal(SCAN_TIMEOUT, provided);
      signal.throwIfAborted();
      const directory = await this.cacheDirectory();
      let count = 0, bytes = 0;
      for await (const file of this.cacheFiles(directory)) {
        signal.throwIfAborted();
        await rm(file.path);
        if (file.scratch) {
          try { await rmdir(file.scratch); }
          catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOTEMPTY') throw error; }
        }
        count++;
        bytes += file.size;
      }
      return { count, bytes };
    } catch (error) {
      if (error instanceof TransferError || provided?.aborted) throw error;
      throw new TransferError('KaraBooth could not clear the remote video cache.');
    } finally { this.clearing = false; }
  }

  async materialize(input: RemoteTransferConnection, value: RemoteTransferFile, provided?: AbortSignal): Promise<string> {
    const connection = parseRemoteTransferConnection(input), scope = remoteTransferScope(connection);
    const file = parseRemoteTransferFile(value);
    if (!file || !inDirectory(file.path, connection.directory) || file.id !== digest([scope, file.path]))
      throw new TransferError('Refresh the remote library and select the video again.');
    const signal = this.signal(DOWNLOAD_TIMEOUT, provided);
    signal.throwIfAborted();
    const directory = await this.cacheDirectory();
    const target = join(directory, digest([scope, file.id, file.revision]) + '.mp4');
    const cached = await fileStat(target);
    if (this.clearing) throw new TransferError('Wait for the remote video cache to finish clearing.');
    if (cached?.isFile() && cached.size === file.size) { signal.throwIfAborted(); return target; }
    if (cached) throw new TransferError('The cached remote video failed verification.');
    if (this.downloading) throw new TransferError('Wait for the current remote video download to finish.');
    this.downloading = true;
    try {
      await this.checkSpace(directory, file.size);
      const work = await mkdtemp(join(directory, '.download-'));
      const temporary = join(work, 'video.part');
      let writing: Promise<void> | undefined;
      try {
        await this.useSession(connection, signal, async session => {
          const checkRemote = async () => {
            const matches = (await session.list(posix.dirname(file.path))).filter(entry => entry.name === file.name);
            const entry = matches[0];
            if (matches.length !== 1 || entry.kind !== 'file' || remoteFile(scope, file.path, entry).revision !== file.revision)
              throw new TransferError('The video changed on the server. Refresh the remote library and try again.');
          };
          await checkRemote();
          signal.throwIfAborted();
          let bytes = 0;
          const bounded = new Transform({
            transform(chunk: Buffer, _encoding, callback) {
              bytes += chunk.byteLength;
              if (bytes > file.size) callback(new TransferError('The server sent more bytes than its video listing.'));
              else callback(null, chunk);
            },
          });
          writing = pipeline(bounded, createWriteStream(temporary, { flags: 'wx', mode: 0o600 }), { signal });
          try { await Promise.all([writing, session.download(file.path, bounded)]); }
          catch (error) { bounded.destroy(); await writing.catch(() => {}); throw error; }
          if (bytes !== file.size) throw new TransferError('The remote video download ended early. Try again.');
          await checkRemote();
        });
        const output = await open(temporary, 'r+');
        try { await output.sync(); } finally { await output.close(); }
        signal.throwIfAborted();
        try { await link(temporary, target); }
        catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
          const existing = await fileStat(target);
          if (!existing?.isFile() || existing.size !== file.size) throw new TransferError('The cached remote video failed verification.');
        }
        return target;
      } finally {
        if (writing) await writing.catch(() => {});
        await rm(temporary, { force: true });
        await rmdir(work);
      }
    } catch (error) {
      if (error instanceof TransferError || provided?.aborted) throw error;
      throw new TransferError('KaraBooth could not cache the remote video. Check the connection and try again.');
    } finally { this.downloading = false; }
  }
}
