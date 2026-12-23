import { constants, closeSync, fstatSync, lstatSync, openSync, readSync, type Stats } from 'node:fs';
import { isAbsolute } from 'node:path';
import { createPool } from 'mysql2/promise';

const sameFile = (left: Stats, right: Stats) =>
  left.dev === right.dev && left.ino === right.ino && left.size === right.size &&
  left.mtimeMs === right.mtimeMs && left.ctimeMs === right.ctimeMs;

/** Read only the fixed operator credential, through a bounded verified file handle. */
export function privateReviewerPassword(path: string | undefined): string {
  if (!path || !isAbsolute(path)) throw new Error('Invalid reviewer password file.');
  const privateFile = (info: Stats) =>
    info.isFile() && !info.isSymbolicLink() && info.size > 0 && info.size <= 1024 && (info.mode & 0o077) === 0;
  const named = lstatSync(path);
  if (!privateFile(named)) throw new Error('Reviewer password file must be private.');
  const fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  try {
    const before = fstatSync(fd);
    if (!privateFile(before) || !sameFile(named, before)) throw new Error('Reviewer password file changed.');
    const bytes = Buffer.alloc(1025);
    let used = 0;
    while (used < bytes.length) {
      const count = readSync(fd, bytes, used, bytes.length - used, null);
      if (count === 0) break;
      used += count;
    }
    if (used !== before.size || !sameFile(before, fstatSync(fd)) || !sameFile(before, lstatSync(path)))
      throw new Error('Reviewer password file changed.');
    const password = new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, used)).replace(/\r?\n$/, '');
    if (!password) throw new Error('Reviewer password file is empty.');
    return password;
  } finally { closeSync(fd); }
}

export function openReviewerPool(env: NodeJS.ProcessEnv = process.env) {
  const socketPath = env.TPV_MYSQL_SOCKET;
  if (!socketPath || !isAbsolute(socketPath)) throw new Error('Set TPV_MYSQL_SOCKET to the private MySQL socket.');
  return createPool({ socketPath, database: 'tpv_booth_accounts', user: 'tpv_public_profile_reviewer',
    password: privateReviewerPassword(env.TPV_PUBLIC_PROFILE_REVIEW_PASSWORD_FILE), charset: 'utf8mb4',
    multipleStatements: false, connectionLimit: 1, connectTimeout: 5000 });
}
