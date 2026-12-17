import { isIP } from 'node:net';

export type RemoteTransferProtocol = 'sftp' | 'ftps' | 'ftp';

/** Main-process connection data. Passwords and remote paths stay out of singer projections. */
export type RemoteTransferConnection = {
  protocol: RemoteTransferProtocol;
  host: string;
  port: number;
  username: string;
  password: string;
  directory: string;
  hostKeyFingerprint?: string;
};

const controls = /[\x00-\x1f\x7f]/u;
const hostLabel = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i;

export function isRemoteTransferSegment(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && Buffer.byteLength(value) <= 1024 &&
    value !== '.' && value !== '..' && !/[\\/]/u.test(value) && !controls.test(value);
}

export function isRemoteTransferPath(value: unknown): value is string {
  return typeof value === 'string' && Buffer.byteLength(value) <= 4096 &&
    (value === '/' || value.startsWith('/') && value.slice(1).split('/').every(isRemoteTransferSegment));
}

export function parseRemoteTransferConnection(value: unknown): RemoteTransferConnection {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Enter the remote server connection details.');
  const input = value as Record<string, unknown>;
  const { protocol, username, password } = input;
  if (protocol !== 'sftp' && protocol !== 'ftps' && protocol !== 'ftp') throw new Error('Choose SFTP, FTPS, or FTP.');
  const host = typeof input.host === 'string' ? input.host.trim().toLowerCase() : '';
  if (!host || host.length > 253 || !isIP(host) && !host.split('.').every(part => hostLabel.test(part)))
    throw new Error('Enter a server hostname or IP address.');
  const port = input.port === '' || input.port === undefined ? protocol === 'sftp' ? 22 : 21
    : typeof input.port === 'string' && /^\d{1,5}$/u.test(input.port) ? Number(input.port) : input.port;
  if (!Number.isSafeInteger(port) || (port as number) < 1 || (port as number) > 65535)
    throw new Error('Enter a port from 1 to 65535.');
  if (typeof username !== 'string' || !username.trim() || Buffer.byteLength(username) > 256 || controls.test(username) ||
      typeof password !== 'string' || !password || Buffer.byteLength(password) > 4096 || controls.test(password))
    throw new Error('Enter the server username and password.');
  const directory = typeof input.directory === 'string' && input.directory !== '/' ? input.directory.replace(/\/+$/u, '') : input.directory;
  if (!isRemoteTransferPath(directory)) throw new Error('Enter an absolute remote folder path such as /karaoke.');
  if (protocol !== 'sftp') return { protocol, host, port: port as number, username, password, directory };
  const hostKeyFingerprint = typeof input.hostKeyFingerprint === 'string' ? input.hostKeyFingerprint.trim().replace(/=$/u, '') : '';
  if (!/^SHA256:[A-Za-z0-9+/]{43}$/u.test(hostKeyFingerprint) ||
      Buffer.from(hostKeyFingerprint.slice(7), 'base64').toString('base64').replace(/=$/u, '') !== hostKeyFingerprint.slice(7))
    throw new Error('Enter the server’s SHA256 host key fingerprint for SFTP.');
  return { protocol, host, port: port as number, username, password, directory, hostKeyFingerprint };
}
