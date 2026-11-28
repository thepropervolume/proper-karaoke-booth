import { randomBytes } from 'node:crypto';
import { constants } from 'node:fs';
import { link, lstat, open, realpath, unlink, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, basename } from 'node:path';

const proof = /^[A-Za-z0-9_-]{43}$/;
type Cipher = { encrypt: (value: string) => Promise<Buffer>; decrypt: (value: Buffer) => Promise<string> };

async function windowsCipher(): Promise<Cipher | undefined> {
  if (process.platform !== 'win32') return;
  const { safeStorage } = await import('electron');
  if (!await safeStorage.isAsyncEncryptionAvailable()) throw new Error('Secure device storage is unavailable.');
  return {
    encrypt: value => safeStorage.encryptStringAsync(value),
    decrypt: async value => (await safeStorage.decryptStringAsync(value)).result,
  };
}

/** Persist only a random, non-account device proof. It never leaves Electron's main process except to obtain scoped relay access. */
export async function loadOrCreateRoomDeviceKey(file: string, cipherProvider = windowsCipher): Promise<string> {
  if (!isAbsolute(file)) throw new Error('Invalid room device storage.');
  const parent = await realpath(dirname(file));
  const directory = await lstat(parent);
  const posix = process.platform !== 'win32';
  if (!directory.isDirectory() || posix && (directory.uid !== process.getuid?.() || (directory.mode & 0o022) !== 0))
    throw new Error('Room device storage is not private.');
  const target = join(parent, basename(file));
  const cipher = await cipherProvider();
  try {
    const known = await lstat(target);
    if (!known.isFile() || known.size < 1 || known.size > 4096) throw new Error('Invalid room device storage.');
    const handle = await open(target, posix ? constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK : 'r');
    try {
      const candidate = await handle.stat();
      if (!candidate.isFile() || candidate.dev !== known.dev || candidate.ino !== known.ino || candidate.size !== known.size ||
          posix && (candidate.uid !== process.getuid?.() || (candidate.mode & 0o077) !== 0)) throw new Error('Room device storage is not private.');
      const bytes = Buffer.alloc(4097), { bytesRead } = await handle.read(bytes, 0, bytes.length, 0);
      const after = await lstat(target);
      if (bytesRead !== candidate.size || after.dev !== candidate.dev || after.ino !== candidate.ino || after.size !== candidate.size ||
          after.mtimeMs !== candidate.mtimeMs || after.ctimeMs !== candidate.ctimeMs) throw new Error('Room device storage changed.');
      const data = bytes.subarray(0, bytesRead), stored = cipher ? await cipher.decrypt(data) : data.toString('ascii');
      if (!proof.test(stored)) throw new Error('Invalid room device key.');
      return stored;
    } finally { await handle.close(); }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  const value = randomBytes(32).toString('base64url');
  const temporary = join(parent, '.room-device-' + randomBytes(12).toString('hex'));
  await writeFile(temporary, cipher ? await cipher.encrypt(value) : value, { mode: 0o600, flag: 'wx' });
  try { await link(temporary, target); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') return await loadOrCreateRoomDeviceKey(file, cipherProvider);
    throw error;
  } finally { await unlink(temporary); }
  return value;
}
