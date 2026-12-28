import { networkInterfaces } from 'node:os';
import { basename } from 'node:path';
import type { RemoteHostSettingsStatus, RemoteHostStart } from '../domain/remote-host-controller';
import { createRemoteHostApi, type RemoteHostAuthority } from './remote-host-api';
import { RemoteHostCredentials } from './remote-host-credentials';
import { startPrivateHttps, type LanTransport } from './remote-https';
import { privateV4, readSelected, verifyHost, verifyTrust } from './remote-provider';
import type { SingerStaticHandler } from './remote-static';

type TlsFile = 'certificate' | 'privateKey';
type Options = {
  file: string; authority: RemoteHostAuthority; staticHandler: () => SingerStaticHandler;
  pickFile(kind: TlsFile): Promise<string | null>;
};

function interfaces(): string[] {
  return [...new Set(Object.values(networkInterfaces()).flatMap(values => (values ?? [])
    .filter(item => !item.internal && privateV4(item.address)).map(item => item.address)))].sort();
}

export class RemoteHostController {
  private readonly credentials: RemoteHostCredentials;
  private readonly api: ReturnType<typeof createRemoteHostApi>;
  private readonly files: Partial<Record<TlsFile, string>> = {};
  private pending: Promise<void> | null = null;
  private transport: LanTransport | null = null;
  private closing: Promise<void> | null = null;
  private generation = 0;
  private url: string | null = null;

  constructor(private readonly options: Options) {
    this.credentials = new RemoteHostCredentials(options.file);
    this.api = createRemoteHostApi(options.authority, (username, password) => this.credentials.authenticate(username, password));
  }

  load(): Promise<void> { return this.credentials.load(); }
  running(): boolean { return !!this.pending || !!this.transport || !!this.closing; }
  status(): RemoteHostSettingsStatus {
    return { username: this.credentials.username(), url: this.url, interfaces: interfaces(),
      ...(this.credentials.canRevealPassword() && { canRevealPassword: true }),
      certificate: this.files.certificate ? basename(this.files.certificate) : '',
      privateKey: this.files.privateKey ? basename(this.files.privateKey) : '' };
  }

  revealPassword(): Promise<string> { return this.credentials.revealPassword(); }

  async setCredentials(input: unknown): Promise<RemoteHostSettingsStatus> {
    await this.credentials.save(input);
    this.api.rotate();
    return this.status();
  }

  async chooseFile(kind: unknown): Promise<RemoteHostSettingsStatus> {
    if (this.running() || kind !== 'certificate' && kind !== 'privateKey') throw new Error('Stop the controller before changing its TLS files.');
    const path = await this.options.pickFile(kind);
    if (path && !this.running()) this.files[kind] = path;
    return this.status();
  }

  async start(input: unknown): Promise<RemoteHostSettingsStatus> {
    if (this.running()) throw new Error('The controller is already starting or running.');
    if (!this.credentials.username()) throw new Error('Save a controller username and password first.');
    const value = input as Partial<RemoteHostStart> | null;
    const { certificate, privateKey } = this.files;
    if (!value || typeof value.address !== 'string' || !interfaces().includes(value.address) ||
        typeof value.hostname !== 'string' || value.hostname.length > 253 || !/^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/.test(value.hostname) ||
        !Number.isSafeInteger(value.port) || !value.port || value.port < 1 || value.port > 65535 || !certificate || !privateKey)
      throw new Error('Choose a private interface, HTTPS hostname, port, certificate and private key.');
    const config = { address: value.address, hostname: value.hostname, port: value.port };
    const run = ++this.generation;
    const check = () => { if (run !== this.generation) throw new Error('Controller startup was cancelled.'); };
    this.pending = (async () => {
      const staticHandler = this.options.staticHandler();
      await verifyHost(config.hostname, config.address);
      check();
      const cert = await readSelected(certificate);
      const key = await readSelected(privateKey);
      let transport: LanTransport | undefined;
      try {
        check();
        if (!interfaces().includes(config.address)) throw new Error('The selected interface is no longer available.');
        transport = await startPrivateHttps({ ...config, cert, key, staticHandler,
          onError: () => { if (run === this.generation) void this.stop().catch(() => {}); } }, this.api.handle);
        check();
        await verifyTrust(config.hostname, config.address, config.port);
        check();
        this.transport = transport;
        this.url = transport.origin + '/host/';
        this.api.setActive(true);
      } catch (error) {
        await transport?.close();
        throw error;
      } finally { key.fill(0); }
    })();
    try { await this.pending; return this.status(); }
    finally { this.pending = null; }
  }

  async stop(): Promise<RemoteHostSettingsStatus> {
    this.api.setActive(false);
    this.url = null;
    ++this.generation;
    if (!this.closing) {
      this.closing = Promise.all([this.pending?.catch(() => {}), this.transport?.close()]).then(() => {
        this.transport = null;
      });
      void this.closing.finally(() => { this.closing = null; }).catch(() => {});
    }
    await this.closing;
    return this.status();
  }
}
