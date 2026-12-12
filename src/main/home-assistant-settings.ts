import { randomBytes, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, mkdir, open, rename, unlink } from 'node:fs/promises';
import { isIP } from 'node:net';
import { hostname } from 'node:os';
import { dirname, isAbsolute } from 'node:path';
import { domainToASCII } from 'node:url';
import type { HomeAssistantMqttPublicSettings, HomeAssistantMqttSettings, HomeAssistantMqttSettingsInput } from '../shared/home-assistant-settings';
import { isLocalMqttAddress, LocalMqttAddressError } from './home-assistant-mqtt-network';
import { secureKaraFunVaultBackend } from './karafun-session-vault';

type StoredSettings = {
  version: 1;
  settings: HomeAssistantMqttSettings;
  deviceId: string;
  passwordCiphertext?: string;
  controlKeyCiphertext?: string;
};

export type HomeAssistantMqttConnectionSettings = HomeAssistantMqttSettings & {
  deviceId: string;
  password?: string;
  controlKey?: string;
};

type SettingsCipher = {
  available(): Promise<boolean>;
  encrypt(value: string): Promise<Buffer>;
  decrypt(value: Buffer): Promise<{ result: string; isTemporarilyUnavailable?: boolean }>;
};

const unsafeText = /[\x00-\x1f\x7f]/u;
const deviceIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const controlKeyPattern = /^[A-Za-z0-9_-]{43}$/;
const maxFileBytes = 16 * 1024;
const readError = () => new Error('Could not read the saved Home Assistant settings.');
const secureStorageError = () => new Error('Secure storage is unavailable. Unlock or configure your operating system credential store.');

function defaultSettings(): HomeAssistantMqttSettings {
  const name = `KaraBooth on ${hostname()}`;
  return {
    enabled: false, brokerHost: '', brokerPort: 8883, useTls: true, username: '',
    displayName: Buffer.byteLength(name) <= 128 && !unsafeText.test(name) ? name : 'KaraBooth',
    allowControl: false,
    allowBumperControl: false,
  };
}

function asRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid Home Assistant settings.');
  return value as Record<string, unknown>;
}

function normalizeHost(value: unknown): string {
  const invalid = () => new Error('Enter an MQTT broker hostname or IP address without a scheme, port, or path.');
  if (typeof value !== 'string' || value.length > 253) throw invalid();
  const host = value.trim().toLowerCase();
  if (!host) return '';
  const literal = host.startsWith('[') && host.endsWith(']') ? host.slice(1, -1) : host;
  if (!literal.includes('%') && isIP(literal) === 6) return new URL(`http://[${literal}]`).hostname.slice(1, -1);
  if (unsafeText.test(host) || /[\s/@:#?%\\[\]]/u.test(host)) throw invalid();
  const ascii = domainToASCII(host).replace(/\.$/, '');
  if (!ascii || ascii.length > 253 || !ascii.split('.').every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/u.test(label))) throw invalid();
  return ascii;
}

function parseSettings(value: unknown): HomeAssistantMqttSettings {
  const input = asRecord(value);
  if (typeof input.enabled !== 'boolean' || typeof input.useTls !== 'boolean' || typeof input.allowControl !== 'boolean' ||
      (input.allowBumperControl !== undefined && typeof input.allowBumperControl !== 'boolean')) throw new Error('Invalid Home Assistant settings.');
  const host = normalizeHost(input.brokerHost);
  const brokerHost = !input.useTls && host === 'localhost' ? '127.0.0.1' : host;
  if (input.enabled && !brokerHost) throw new Error('Enter the MQTT broker hostname or IP address.');
  if (!input.useTls && isIP(brokerHost) && !isLocalMqttAddress(brokerHost)) {
    throw new LocalMqttAddressError();
  }
  if (typeof input.brokerPort !== 'number' || !Number.isInteger(input.brokerPort) || input.brokerPort < 1 || input.brokerPort > 65535) {
    throw new Error('Enter an MQTT broker port from 1 to 65535.');
  }
  const username = typeof input.username === 'string' ? input.username.trim() : null;
  if (username === null || Buffer.byteLength(username) > 256 || unsafeText.test(username)) {
    throw new Error('Enter an MQTT username of up to 256 bytes without control characters.');
  }
  const displayName = typeof input.displayName === 'string' ? input.displayName.trim() : '';
  if (!displayName || Buffer.byteLength(displayName) > 128 || unsafeText.test(displayName)) {
    throw new Error('Enter a Home Assistant device name of up to 128 bytes without control characters.');
  }
  return { enabled: input.enabled, brokerHost, brokerPort: input.brokerPort, useTls: input.useTls, username, displayName,
    allowControl: input.allowControl, allowBumperControl: input.allowBumperControl ?? false };
}

function hasControl(settings: HomeAssistantMqttSettings): boolean {
  return settings.allowControl || settings.allowBumperControl;
}

function validPassword(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && Buffer.byteLength(value) <= 1024 && !value.includes('\0');
}

function parseInput(value: unknown): HomeAssistantMqttSettingsInput {
  const input = asRecord(value);
  const settings = parseSettings(input);
  if (input.password === undefined || input.password === null) return { ...settings, password: input.password };
  if (!validPassword(input.password)) throw new Error('Enter an MQTT password of 1 to 1024 bytes without null characters.');
  if (!settings.username) throw new Error('Enter the MQTT username before saving its password.');
  return { ...settings, password: input.password };
}

function parseStoredSettings(value: unknown): StoredSettings {
  const input = asRecord(value);
  if (input.version !== 1 || typeof input.deviceId !== 'string' || !deviceIdPattern.test(input.deviceId)) throw readError();
  const settings = parseSettings(input.settings);
  function ciphertext(field: 'passwordCiphertext' | 'controlKeyCiphertext'): string | undefined {
    const raw = input[field];
    if (raw === undefined) return;
    if (typeof raw !== 'string' || !raw || raw.length > 8192 || Buffer.from(raw, 'base64').toString('base64') !== raw) throw readError();
    return raw;
  }
  const passwordCiphertext = ciphertext('passwordCiphertext');
  const controlKeyCiphertext = ciphertext('controlKeyCiphertext');
  if ((passwordCiphertext && !settings.username) || (hasControl(settings) && !controlKeyCiphertext)) throw readError();
  return { version: 1, settings, deviceId: input.deviceId, passwordCiphertext, controlKeyCiphertext };
}

function publicSettings(stored: StoredSettings): HomeAssistantMqttPublicSettings {
  return { ...stored.settings, deviceId: stored.deviceId, hasPassword: !!stored.passwordCiphertext };
}

function sameBroker(a: HomeAssistantMqttSettings, b: HomeAssistantMqttSettings): boolean {
  return a.brokerHost === b.brokerHost && a.brokerPort === b.brokerPort && a.useTls === b.useTls && a.username === b.username;
}

async function systemCipher(): Promise<SettingsCipher> {
  const { safeStorage } = await import('electron');
  return {
    available: async () => await safeStorage.isAsyncEncryptionAvailable() &&
      secureKaraFunVaultBackend(process.platform, process.platform === 'linux' ? safeStorage.getSelectedStorageBackend() : undefined),
    encrypt: value => safeStorage.encryptStringAsync(value),
    decrypt: value => safeStorage.decryptStringAsync(value),
  };
}

export class HomeAssistantMqttSettingsStore {
  private tail: Promise<unknown> = Promise.resolve();

  constructor(private readonly path: string, private readonly createCipher = systemCipher) {
    if (!isAbsolute(path)) throw readError();
  }

  getSettings(): Promise<HomeAssistantMqttPublicSettings> {
    return this.enqueue(async () => publicSettings(await this.load()));
  }

  save(input: unknown): Promise<HomeAssistantMqttPublicSettings> {
    return this.enqueue(async () => {
      const { password, ...settings } = parseInput(input);
      const current = await this.load();
      let passwordCiphertext = sameBroker(current.settings, settings) ? current.passwordCiphertext : undefined;
      if (typeof password === 'string') passwordCiphertext = await this.encrypt(password);
      if (password === null) passwordCiphertext = undefined;
      let controlKeyCiphertext = current.controlKeyCiphertext;
      if (hasControl(settings) && !controlKeyCiphertext) {
        controlKeyCiphertext = await this.encrypt(randomBytes(32).toString('base64url'));
      } else if (settings.enabled && hasControl(settings) && (!current.settings.enabled || !hasControl(current.settings)) && controlKeyCiphertext) {
        await this.decryptControlKey(controlKeyCiphertext);
      }
      const updated = { ...current, settings, passwordCiphertext, controlKeyCiphertext };
      await this.write(updated);
      return publicSettings(updated);
    });
  }

  getConnection(): Promise<HomeAssistantMqttConnectionSettings> {
    return this.enqueue(async () => {
      const { deviceId, settings, passwordCiphertext, controlKeyCiphertext } = await this.load();
      const connection = { ...settings, deviceId };
      if (!settings.enabled) return connection;
      const password = passwordCiphertext ? await this.decrypt(passwordCiphertext) : undefined;
      if (password !== undefined && !validPassword(password)) throw readError();
      const controlKey = hasControl(settings) && controlKeyCiphertext ? await this.decryptControlKey(controlKeyCiphertext) : undefined;
      return { ...connection, password, controlKey };
    });
  }

  getControlKey(): Promise<string> {
    return this.enqueue(async () => {
      const { settings, controlKeyCiphertext } = await this.load();
      if (!settings.enabled || !hasControl(settings) || !controlKeyCiphertext) throw new Error('Enable and save Home Assistant controls before copying the control key.');
      return this.decryptControlKey(controlKeyCiphertext);
    });
  }

  private enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const pending = this.tail.then(operation, operation);
    this.tail = pending.catch(() => {});
    return pending;
  }

  private async cipher(): Promise<SettingsCipher> {
    try {
      const cipher = await this.createCipher();
      if (await cipher.available()) return cipher;
    } catch { /* Use the same user-facing message for unavailable backends. */ }
    throw secureStorageError();
  }

  private async encrypt(value: string): Promise<string> {
    const cipher = await this.cipher();
    const encrypted = await cipher.encrypt(value).catch(() => { throw secureStorageError(); });
    if (!Buffer.isBuffer(encrypted) || !encrypted.length || encrypted.length > 6144) throw secureStorageError();
    return encrypted.toString('base64');
  }

  private async decrypt(value: string): Promise<string> {
    const cipher = await this.cipher();
    const decrypted = await cipher.decrypt(Buffer.from(value, 'base64')).catch(() => { throw readError(); });
    if (decrypted.isTemporarilyUnavailable) throw secureStorageError();
    return decrypted.result;
  }

  private async decryptControlKey(value: string): Promise<string> {
    const key = await this.decrypt(value);
    if (!controlKeyPattern.test(key) || Buffer.from(key, 'base64url').toString('base64url') !== key) throw readError();
    return key;
  }

  private async load(): Promise<StoredSettings> {
    const named = await lstat(this.path).catch(error => {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw readError();
    });
    if (!named) {
      const initial: StoredSettings = { version: 1, deviceId: randomUUID(), settings: defaultSettings() };
      await this.write(initial);
      return initial;
    }
    if (!named.isFile() || named.size <= 0 || named.size > maxFileBytes) throw readError();
    try {
      const handle = await open(this.path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
      try {
        const opened = await handle.stat();
        if (opened.dev !== named.dev || opened.ino !== named.ino || opened.size !== named.size) throw readError();
        const buffer = Buffer.alloc(opened.size + 1);
        const { bytesRead } = await handle.read(buffer);
        if (bytesRead !== opened.size) throw readError();
        return parseStoredSettings(JSON.parse(buffer.subarray(0, bytesRead).toString('utf8')));
      } finally { await handle.close(); }
    } catch { throw readError(); }
  }

  private async write(stored: StoredSettings): Promise<void> {
    const temporary = `${this.path}.${randomUUID()}.tmp`;
    let created = false;
    try {
      await mkdir(dirname(this.path), { recursive: true, mode: 0o700 });
      const contents = `${JSON.stringify(stored, null, 2)}\n`;
      if (Buffer.byteLength(contents) > maxFileBytes) throw new Error('Settings file exceeds its size limit.');
      const file = await open(temporary, 'wx', 0o600);
      created = true;
      try {
        await file.writeFile(contents, 'utf8');
        await file.sync();
      } finally { await file.close(); }
      await rename(temporary, this.path);
      created = false;
    } catch {
      throw new Error('Could not save the Home Assistant settings.');
    } finally {
      if (created) await unlink(temporary).catch(() => {});
    }
  }
}
