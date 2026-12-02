import { lstatSync, readFileSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import type { PoolOptions } from 'mysql2/promise';

function connectionOptions(value: unknown): PoolOptions {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid private database configuration.');
  const { database, user, password, socketPath, host = '127.0.0.1', port = 3306 } = value as Record<string, unknown>;
  if (typeof database !== 'string' || !/^[A-Za-z0-9_]{1,64}$/.test(database) ||
      typeof user !== 'string' || !user || (password !== undefined && typeof password !== 'string') ||
      (socketPath !== undefined ? typeof socketPath !== 'string' || !isAbsolute(socketPath) :
        (host !== '127.0.0.1' && host !== '::1' && host !== 'localhost') ||
        typeof port !== 'number' || !Number.isInteger(port) || port < 1 || port > 65535))
    throw new Error('Invalid private database configuration.');
  return { database, user, password, ...(typeof socketPath === 'string' ? { socketPath } : { host: host as string, port: port as number }),
    supportBigNumbers: true, bigNumberStrings: true, multipleStatements: false, connectionLimit: 1, connectTimeout: 10000 };
}

function readMetadataConfiguration(file: string | undefined) {
  if (!file || !isAbsolute(file)) throw new Error('Provide an absolute path to the private database configuration.');
  const info = lstatSync(file);
  if (!info.isFile() || info.isSymbolicLink() || info.size < 1 || info.size > 8192 || (process.platform !== 'win32' && (info.mode & 0o077) !== 0))
    throw new Error('Invalid private database configuration file.');
  return JSON.parse(readFileSync(file, 'utf8')) as { source?: unknown; target?: unknown } | null;
}

export function readMetadataTargetConfiguration(file: string | undefined): PoolOptions {
  return connectionOptions(readMetadataConfiguration(file)?.target);
}

export function readSeedConfiguration(file: string | undefined): { source: PoolOptions; target: PoolOptions } {
  const value = readMetadataConfiguration(file);
  const source = connectionOptions(value?.source);
  const target = connectionOptions(value?.target);
  if (source.database?.toLowerCase() === target.database?.toLowerCase() ||
      target.database?.toLowerCase() === 'tpv_karaoke_catalog')
    throw new Error('The metadata database must be separate from the source catalog.');
  return { source, target };
}
