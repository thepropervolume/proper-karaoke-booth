import { randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, open, rename, unlink } from 'node:fs/promises';
import { promisify } from 'node:util';
import { ownerOnlyDiscoveryAccess } from '../control/discovery';
import { MIN_CONTROLLER_PASSWORD_LENGTH } from '../domain/remote-host-controller';
import { systemSecretCipher, type KaraFunVaultCipher } from './karafun-session-vault';

const derive = promisify(scrypt);
const usernamePattern = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/;
type Verifier = { version: 1; username: string; salt: string; hash: string; sealedPassword?: string };
const maxRecordBytes = 4096;
const passwordLimit = (value: string) => Buffer.byteLength(value, 'utf8') <= 256;
const matches = (a: Buffer, b: Buffer) => a.length === b.length && timingSafeEqual(a, b);

export class RemoteHostCredentials {
  private value: Verifier | null = null;
  private writing = false;

  constructor(private readonly path: string, private readonly makeCipher: () => Promise<KaraFunVaultCipher> = systemSecretCipher) {}

  username(): string { return this.value?.username ?? ''; }
  canRevealPassword(): boolean { return !!this.value?.sealedPassword; }

  async load(): Promise<void> {
    const named = await lstat(this.path).catch(() => null);
    if (!named?.isFile() || named.size < 1 || named.size > maxRecordBytes) return;
    try {
      await ownerOnlyDiscoveryAccess.verify(this.path);
      const file = await open(this.path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
      try {
        const opened = await file.stat();
        if (!opened.isFile() || opened.ino !== named.ino || opened.dev !== named.dev || opened.size !== named.size) return;
        const buffer = Buffer.alloc(opened.size + 1);
        const { bytesRead } = await file.read(buffer);
        const value = JSON.parse(buffer.subarray(0, bytesRead).toString('utf8')) as Partial<Verifier> | null;
        if (bytesRead === opened.size && value?.version === 1 && typeof value.username === 'string' && usernamePattern.test(value.username) &&
            typeof value.salt === 'string' && /^[a-f0-9]{32}$/.test(value.salt) &&
            typeof value.hash === 'string' && /^[a-f0-9]{64}$/.test(value.hash)) {
          const { sealedPassword } = value;
          this.value = { version: 1, username: value.username, salt: value.salt, hash: value.hash,
            ...(typeof sealedPassword === 'string' && sealedPassword.length <= 3072 &&
              Buffer.from(sealedPassword, 'base64').toString('base64') === sealedPassword && { sealedPassword }) };
        }
      } finally { await file.close(); }
    } catch { /* Fail closed until the local host saves new credentials. */ }
  }

  async save(input: unknown): Promise<void> {
    const value = input as { username?: unknown; password?: unknown } | null;
    const username = typeof value?.username === 'string' ? value.username.trim() : '';
    const password = value?.password;
    if (!usernamePattern.test(username) || typeof password !== 'string' || [...password].length < MIN_CONTROLLER_PASSWORD_LENGTH || !passwordLimit(password))
      throw new Error(`Use a username of up to 64 letters, digits, dots, underscores or hyphens and a password of at least ${MIN_CONTROLLER_PASSWORD_LENGTH} characters.`);
    if (this.writing) throw new Error('Credentials are already being saved.');
    this.writing = true;
    const temporary = this.path + '.' + randomUUID() + '.tmp';
    let created = false;
    try {
      const salt = randomBytes(16).toString('hex');
      const hash = (await derive(password, Buffer.from(salt, 'hex'), 32) as Buffer).toString('hex');
      const verifier: Verifier = { version: 1, username, salt, hash };
      try {
        const cipher = await this.makeCipher();
        if (await cipher.available()) {
          const sealed = (await cipher.encrypt(password)).toString('base64');
          if (sealed.length > 0 && sealed.length <= 3072) verifier.sealedPassword = sealed;
        }
      } catch { /* Sign-in keeps its verifier even when protected password storage is unavailable. */ }
      const file = await open(temporary, 'wx', 0o600);
      created = true;
      try {
        await ownerOnlyDiscoveryAccess.protect(temporary, false);
        await file.writeFile(JSON.stringify(verifier) + '\n');
        await file.sync();
      } finally { await file.close(); }
      await rename(temporary, this.path);
      created = false;
      this.value = verifier;
    } finally {
      if (created) await unlink(temporary).catch(() => {});
      this.writing = false;
    }
  }

  async revealPassword(): Promise<string> {
    const verifier = this.value;
    if (!verifier?.sealedPassword) throw new Error('This saved password cannot be displayed. Save a new password to use the eye button.');
    const cipher = await this.makeCipher();
    if (!await cipher.available()) throw new Error('Secure password storage is unavailable.');
    const opened = await cipher.decrypt(Buffer.from(verifier.sealedPassword, 'base64'));
    if (opened.isTemporarilyUnavailable || this.value !== verifier || !await this.authenticate(verifier.username, opened.result))
      throw new Error('The saved password could not be opened.');
    return opened.result;
  }

  async authenticate(username: unknown, password: unknown): Promise<boolean> {
    const verifier = this.value;
    if (!verifier || typeof username !== 'string' || username.length > 64 || typeof password !== 'string' || !passwordLimit(password)) return false;
    const digest = await derive(password, Buffer.from(verifier.salt, 'hex'), 32) as Buffer;
    return this.value === verifier && matches(Buffer.from(verifier.username), Buffer.from(username)) &&
      matches(Buffer.from(verifier.hash, 'hex'), digest);
  }
}
