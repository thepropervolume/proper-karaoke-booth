import { constants } from 'node:fs';
import { lstat, open, unlink, writeFile } from 'node:fs/promises';
import { isAbsolute } from 'node:path';
import { ProtectedProviderVault, type KaraFunVaultCipher } from './karafun-session-vault';

export type ProviderCredentials = { username: string; password: string };
export type ProtectedProviderCredentials = ProviderCredentials & { accountScope: string };
export type ProviderCredentialStore = Pick<ProtectedProviderVault<ProtectedProviderCredentials>, 'load' | 'save' | 'clear'>;
export type ProviderReauthenticationStore = { required(): Promise<boolean>; require(): Promise<void>; clear(): Promise<void> };

/** A local empty marker remembers confirmed expiry after the private credential is removed. */
export class ProviderReauthenticationMarker implements ProviderReauthenticationStore {
  private tail: Promise<unknown> = Promise.resolve();
  constructor(private readonly file: string) {}

  private afterPrevious<T>(operation: () => Promise<T>): Promise<T> {
    const task = this.tail.then(operation);
    this.tail = task.catch(() => {});
    return task;
  }
  required(): Promise<boolean> {
    return this.afterPrevious(async () => (await lstat(this.file).catch(() => null))?.isFile() === true);
  }
  require(): Promise<void> {
    return this.afterPrevious(() => writeFile(this.file, '', { flag: 'wx', mode: 0o600 }).catch(error => {
      if (error.code !== 'EEXIST') throw error;
    }));
  }
  clear(): Promise<void> {
    return this.afterPrevious(() => unlink(this.file).catch(error => {
      if (error.code !== 'ENOENT') throw error;
    }));
  }
}

const limit = 16 * 1024;
const invalid = () => new Error('Choose a readable credentials file containing one username:password line.');
const identity = (a: Awaited<ReturnType<typeof lstat>>, b: typeof a) =>
  a.dev === b.dev && a.ino === b.ino && a.size === b.size && a.mtimeMs === b.mtimeMs && a.ctimeMs === b.ctimeMs;
const clean = (value: unknown, limit: number): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= limit && !/[\x00-\x1f\x7f\ufffd]/u.test(value);
function fields(value: unknown): ProviderCredentials {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw invalid();
  const { username, email, password } = value as Record<string, unknown>;
  const login = username ?? email;
  if (!clean(login, 500) || !login.trim() || !clean(password, 4096)) throw invalid();
  return { username: login, password };
}

export function parseProviderCredentials(raw: string): ProviderCredentials {
  if (Buffer.byteLength(raw) > limit) throw invalid();
  const line = raw.replace(/^\uFEFF/, '').replace(/(?:\r\n|\n|\r)$/, '');
  if (line.trimStart().startsWith('{')) {
    try { return fields(JSON.parse(line)); } catch { throw invalid(); }
  }
  const separator = line.indexOf(':');
  if (separator <= 0) throw invalid();
  return fields({ username: line.slice(0, separator), password: line.slice(separator + 1) });
}

export async function readProviderCredentials(path: string): Promise<ProviderCredentials> {
  let handle: Awaited<ReturnType<typeof open>> | undefined;
  const bytes = Buffer.alloc(limit + 1);
  try {
    if (!isAbsolute(path)) throw invalid();
    const before = await lstat(path);
    if (!before.isFile() || before.isSymbolicLink() || before.size < 1 || before.size > limit) throw invalid();
    handle = await open(path, constants.O_RDONLY | (process.platform === 'win32' ? 0 : constants.O_NOFOLLOW | constants.O_NONBLOCK));
    const opened = await handle.stat();
    if (!opened.isFile() || !identity(before, opened)) throw invalid();
    let size = 0;
    while (size < bytes.length) {
      const part = await handle.read(bytes, size, bytes.length - size, size);
      if (!part.bytesRead) break;
      size += part.bytesRead;
    }
    const after = await handle.stat(), current = await lstat(path);
    if (!identity(opened, after) || !identity(after, current) || size !== opened.size) throw invalid();
    return parseProviderCredentials(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, size)));
  } catch { throw invalid(); }
  finally { bytes.fill(0); await handle?.close().catch(() => {}); }
}

export function validProviderCredentials(value: ProviderCredentials): boolean {
  try { fields(value); return true; } catch { return false; }
}

export class ProviderCredentialVault extends ProtectedProviderVault<ProtectedProviderCredentials> {
  constructor(file: string, dependencies: { cipher?: () => Promise<KaraFunVaultCipher> } = {}) {
    super(file, value => {
      if (!value || typeof value !== 'object' || Array.isArray(value)) throw invalid();
      const record = value as Record<string, unknown>;
      if (Object.keys(record).some(key => !['version', 'username', 'password', 'accountScope'].includes(key)) ||
          record.version !== 1 || typeof record.accountScope !== 'string' || !/^[a-f0-9]{64}$/.test(record.accountScope)) throw invalid();
      return { ...fields(record), accountScope: record.accountScope };
    }, dependencies);
  }
}
