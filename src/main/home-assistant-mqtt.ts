import { createHmac, timingSafeEqual } from 'node:crypto';
import { createConnection, isIP } from 'node:net';
import { getCACertificates, type ConnectionOptions } from 'node:tls';
import { connect, MqttClient, type IClientOptions, type IClientPublishOptions } from 'mqtt';
import { ControlError } from '../control/protocol';
import { parseControlRoomAction, type ControlRoomStatus } from '../control/room';
import type { HomeAssistantMqttStatus } from '../shared/home-assistant-settings';
import { createLocalMqttLookup, isLocalMqttAddress, LOCAL_MQTT_ADDRESS_REQUIRED, LocalMqttAddressError } from './home-assistant-mqtt-network';
import type { HomeAssistantMqttConnectionSettings } from './home-assistant-settings';

const STATUS_INTERVAL_MS = 12_000;
const STATUS_EXPIRY_SECONDS = 45;
const COMMAND_EXPIRY_SECONDS = 15;
const ALLOWED_CLOCK_SKEW_SECONDS = 10;
const MAX_RECEIPTS = 128;
const RETAINED = { qos: 1, retain: true } as const;
const COMMAND_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const localMqttLookup = createLocalMqttLookup();

export type HomeAssistantRoomAction = { action: 'start'; slug?: string } | { action: 'stop' };
type CommandError = 'busy' | 'invalid-request' | 'room-unavailable' | 'unavailable';
type BumperAction = 'on' | 'off';
type BumperStatus = { state: 'stopped' | 'starting' | 'playing'; available: boolean; canStart: boolean };
type CommandKind = 'room' | 'bumper';
type Command = { requestId: string; sentAt: number; signature: string } & (
  { kind: 'room'; room: HomeAssistantRoomAction } | { kind: 'bumper'; action: BumperAction }
);
type Receipt = { sentAt: number; signature: string; error: CommandError | null };
type ActiveCommand = { connection: Connection; command: Command; cancellation: AbortController };

type HostSnapshot = {
  version: string;
  room: ControlRoomStatus | null;
  queue: { queued: number; pending: number; truncated: boolean };
  playback: 'playing' | 'paused' | 'idle';
  bumper: BumperStatus;
};

type Host = {
  snapshot(): HostSnapshot;
  roomAction(action: HomeAssistantRoomAction): Promise<void> | void;
  bumperAction(action: BumperAction, signal: AbortSignal): Promise<void> | void;
};

type Connection = {
  settings: HomeAssistantMqttConnectionSettings;
  client: MqttClient;
  topic(suffix: string): string;
  timer?: NodeJS.Timeout;
  ready: boolean;
  generation: number;
  lastRefresh: number;
  lastPublishedAt: number;
  lastBumper?: BumperStatus;
  bumperStatusQueued?: boolean;
};

function signature(key: string, fields: readonly (string | number | null)[]): string {
  return createHmac('sha256', key).update(JSON.stringify(fields)).digest('hex');
}

function readCommand(payload: Buffer, deviceId: string, key: string, kind: CommandKind): Command | null {
  if (payload.length > 512) return null;
  try {
    const value: unknown = JSON.parse(payload.toString('utf8'));
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
    const { request_id: requestId, sent_at: sentAt, action, slug, signature: digest } = value as Record<string, unknown>;
    if (typeof requestId !== 'string' || !COMMAND_ID.test(requestId) || typeof sentAt !== 'number' ||
        !Number.isSafeInteger(sentAt) || typeof digest !== 'string' || !/^[a-f0-9]{64}$/.test(digest) ||
        !Object.keys(value).every(field => ['request_id', 'sent_at', 'action', 'slug', 'signature'].includes(field))) return null;
    const header = { requestId, sentAt, signature: digest };
    let command: Command;
    let actionFields: readonly (string | null)[];
    if (kind === 'bumper') {
      if ((action !== 'on' && action !== 'off') || slug !== undefined) return null;
      command = { ...header, kind, action };
      actionFields = ['bumper', action];
    } else {
      const room = parseControlRoomAction(slug === undefined ? { action } : { action, slug });
      if (room.action !== 'start' && room.action !== 'stop') return null;
      if (room.action === 'stop' && slug !== undefined) return null;
      command = { ...header, kind, room: room.action === 'start' ? room : { action: 'stop' } };
      actionFields = [room.action, room.action === 'start' ? room.slug ?? null : null];
    }
    const expected = signature(key, [deviceId, requestId, sentAt, ...actionFields]);
    if (!timingSafeEqual(Buffer.from(expected, 'hex'), Buffer.from(digest, 'hex'))) return null;
    return command;
  } catch {
    return null;
  }
}

function hasAcknowledgement(publish: Promise<unknown>, timeoutMs: number): Promise<boolean> {
  return new Promise(resolve => {
    const timer = setTimeout(() => resolve(false), timeoutMs);
    void publish.then(() => {
      clearTimeout(timer);
      resolve(true);
    }, () => {
      clearTimeout(timer);
      resolve(false);
    });
  });
}

export class HomeAssistantMqtt {
  private active?: Connection;
  private connection: HomeAssistantMqttStatus['connection'] = { state: 'disabled' };
  private readonly receipts = new Map<string, Receipt>();
  private activeCommand?: ActiveCommand;
  private configurationGeneration = 0;
  private stopping?: Promise<void>;

  constructor(private readonly host: Host) {}

  status(): HomeAssistantMqttStatus['connection'] {
    return this.connection;
  }

  running(): boolean {
    return !!(this.active || this.stopping);
  }

  async configure(settings: HomeAssistantMqttConnectionSettings): Promise<void> {
    const closing = this.stop();
    const generation = this.configurationGeneration;
    await closing;
    if (!settings.enabled || generation !== this.configurationGeneration) return;
    if (!settings.useTls && isIP(settings.brokerHost) && !isLocalMqttAddress(settings.brokerHost)) {
      this.connection = { state: 'error', message: LOCAL_MQTT_ADDRESS_REQUIRED };
      return;
    }
    this.connection = { state: 'connecting' };
    const topic = (suffix: string) => ['karabooth/v1', settings.deviceId, suffix].join('/');
    const options: IClientOptions = {
      username: settings.username || undefined,
      password: settings.password,
      protocolVersion: 5,
      clientId: 'karabooth-' + settings.deviceId,
      clean: true,
      keepalive: 20,
      reconnectPeriod: 3_000,
      connectTimeout: 10_000,
      queueQoSZero: false,
      resubscribe: false,
      properties: { maximumPacketSize: 16_384 },
      will: { topic: topic('availability'), payload: Buffer.from('offline'), ...RETAINED },
    };
    const { brokerHost: host, brokerPort: port } = settings;
    const client = settings.useTls
      ? connect({
        ...options, protocol: 'mqtts', hostname: host, port,
        ...({
          minVersion: 'TLSv1.2', rejectUnauthorized: true,
          ca: [...getCACertificates('default'), ...getCACertificates('system')],
        } satisfies ConnectionOptions),
      })
      // The MQTT.js TCP builder does not pass through a lookup hook. Pin the
      // socket to a checked address on every connection, including reconnects.
      : new MqttClient(() => createConnection({ host, port, lookup: localMqttLookup }), options);
    const current: Connection = { settings, client, topic, ready: false, generation: 0, lastRefresh: 0, lastPublishedAt: 0 };
    this.active = current;
    client.on('error', error => this.connectionFailed(current, error));
    const disconnected = () => {
      current.generation++;
      current.ready = false;
      clearInterval(current.timer);
      this.cancelPendingBumper(current);
      if (this.active === current && this.connection.state === 'connected') this.connection = { state: 'connecting' };
    };
    client.on('close', disconnected);
    client.on('disconnect', disconnected);
    client.on('connect', () => {
      void this.onConnect(current).catch(() => this.connectionFailed(current));
    });
    client.on('message', (path, body, packet) => {
      if (!this.isReady(current) || packet.retain) return;
      if (path === topic('request/status') && body.equals(Buffer.from('{}'))) {
        const now = Date.now();
        if (now - current.lastRefresh < 1_000) return;
        current.lastRefresh = now;
        this.publishStatus(current);
        return;
      }
      const kind = path === topic('room/command') && settings.allowControl ? 'room'
        : path === topic('bumper/command') && settings.allowBumperControl ? 'bumper' : null;
      if (kind && settings.controlKey) {
        const command = readCommand(body, settings.deviceId, settings.controlKey, kind);
        if (command) void this.apply(current, settings.controlKey, command);
      }
    });
  }

  bumperChanged(status: BumperStatus): void {
    const current = this.active;
    if (!current || !this.isReady(current) || current.bumperStatusQueued) return;
    const previous = current.lastBumper;
    if (previous?.state === status.state && previous.available === status.available && previous.canStart === status.canStart) return;
    current.bumperStatusQueued = true;
    queueMicrotask(() => {
      current.bumperStatusQueued = false;
      this.publishStatus(current);
    });
  }

  stop(): Promise<void> {
    this.configurationGeneration++;
    this.connection = { state: 'disabled' };
    const current = this.active;
    this.active = undefined;
    if (!current) return this.stopping ?? Promise.resolve();
    current.ready = false;
    clearInterval(current.timer);
    this.cancelPendingBumper(current);
    this.stopping = this.disconnect(current).finally(() => { this.stopping = undefined; });
    return this.stopping;
  }

  private async disconnect(current: Connection): Promise<void> {
    const { client, topic } = current;
    const ack = client.connected && await hasAcknowledgement(Promise.all([
      client.publishAsync(topic('status'), '', RETAINED),
      client.publishAsync(topic('availability'), 'offline', RETAINED),
    ]), 800);
    await hasAcknowledgement(client.endAsync(!ack), 200);
  }

  private connectionFailed(current: Connection, error?: Error): void {
    if (this.active === current) {
      const code = (error as (Error & { code?: string | number }) | undefined)?.code;
      const message = error instanceof LocalMqttAddressError ? error.message
        : code === 0x86 || code === 0x87 ? 'The MQTT broker rejected the connection. Check the username, password and broker permissions.'
        : current.settings.useTls ? 'Check the MQTT broker address, port, TLS certificate and credentials.'
        : 'Check the MQTT broker address, port and credentials.';
      this.connection = { state: 'error', message };
    }
  }

  private isReady(current: Connection): boolean {
    return this.active === current && current.ready && current.client.connected;
  }

  private async onConnect(current: Connection): Promise<void> {
    if (this.active !== current) return;
    const { client, settings, topic } = current;
    const generation = ++current.generation;
    const subscriptions = [topic('request/status')];
    if (settings.allowControl && settings.controlKey) subscriptions.push(topic('room/command'));
    if (settings.allowBumperControl && settings.controlKey) subscriptions.push(topic('bumper/command'));
    const granted = await client.subscribeAsync(subscriptions, { qos: 1, rap: true, rh: 2 });
    if (this.active !== current || generation !== current.generation || !client.connected) return;
    if (granted.length !== subscriptions.length || granted.some(subscription => subscription.qos > 2)) {
      this.connectionFailed(current);
      return;
    }
    current.ready = true;
    await client.publishAsync(topic('availability'), 'online', RETAINED);
    if (!this.isReady(current) || generation !== current.generation) return;
    this.connection = { state: 'connected' };
    this.publishStatus(current);
    clearInterval(current.timer);
    current.timer = setInterval(() => this.publishStatus(current), STATUS_INTERVAL_MS);
    current.timer.unref();
  }

  private publishStatus(current: Connection): void {
    if (!this.isReady(current)) return;
    const { settings, client, topic } = current;
    const { version, room, queue, playback, bumper } = this.host.snapshot();
    current.lastBumper = bumper;
    current.lastPublishedAt = Math.max(Date.now(), current.lastPublishedAt + 1);
    const controls = settings.allowControl && Boolean(settings.controlKey);
    const bumperControl = settings.allowBumperControl && Boolean(settings.controlKey) && bumper.available;
    const payload = {
      api_version: 1,
      device_id: settings.deviceId,
      deviceName: settings.displayName,
      host_online: true,
      kara_booth_version: version,
      published_at: current.lastPublishedAt / 1_000,
      room: room && {
        state: room.state,
        available: controls && room.available,
        slug: controls ? room.slug : null,
        join_url: controls ? room.joinUrl : null,
      },
      queue,
      playback: { status: playback, title: null, artist: null, singer: null },
      bumper: { state: bumper.state, available: bumperControl, can_start: bumperControl && bumper.canStart },
      screen_configured: false,
      control_key_required: true,
    };
    this.publish(client, topic('status'), payload, {
      ...RETAINED, properties: { messageExpiryInterval: STATUS_EXPIRY_SECONDS },
    }, current);
  }

  private publish(client: MqttClient, topic: string, value: object, options: IClientPublishOptions, current: Connection): void {
    client.publish(topic, JSON.stringify(value), options, error => {
      if (error && this.isReady(current)) this.connectionFailed(current);
    });
  }

  private cancelPendingBumper(connection: Connection): void {
    const active = this.activeCommand;
    if (active?.connection !== connection || active.command.kind !== 'bumper') return;
    const { requestId, sentAt, signature } = active.command;
    this.activeCommand = undefined;
    // A reconnect may redeliver a QoS 1 request. A revoked start must stay revoked.
    this.receipts.set(requestId, { sentAt, signature, error: 'unavailable' });
    active.cancellation.abort();
  }

  private async apply(current: Connection, key: string, command: Command): Promise<void> {
    const { requestId, sentAt, kind } = command;
    const generation = current.generation;
    const reply = (error: CommandError | null) => {
      if (!this.isReady(current) || generation !== current.generation) return;
      this.publish(current.client, current.topic(`${kind}/reply`), {
        request_id: requestId, accepted: error === null, ...(error !== null && { error }),
        signature: signature(key, [current.settings.deviceId, requestId, ...(kind === 'bumper' ? [kind] : []), error]),
      }, { qos: 1, retain: false, properties: { messageExpiryInterval: COMMAND_EXPIRY_SECONDS } }, current);
    };
    const now = Date.now() / 1_000;
    if (now - sentAt > COMMAND_EXPIRY_SECONDS || sentAt - now > ALLOWED_CLOCK_SKEW_SECONDS) {
      reply('invalid-request');
      return;
    }
    for (const [id, receipt] of this.receipts) {
      if (now - receipt.sentAt > COMMAND_EXPIRY_SECONDS) this.receipts.delete(id);
    }
    const prior = this.receipts.get(requestId);
    if (prior) {
      reply(prior.signature === command.signature ? prior.error : 'invalid-request');
      return;
    }
    if (this.activeCommand?.command.requestId === requestId && this.activeCommand.command.signature === command.signature) return;
    if (this.activeCommand || this.receipts.size >= MAX_RECEIPTS) {
      reply('busy');
      return;
    }
    const active = { connection: current, command, cancellation: new AbortController() };
    this.activeCommand = active;
    let error: CommandError | null = null;
    try {
      if (command.kind === 'room') await this.host.roomAction(command.room);
      else await this.host.bumperAction(command.action, active.cancellation.signal);
    } catch (failure) {
      error = failure instanceof ControlError && (failure.code === 'busy' || failure.code === 'invalid-request')
        ? failure.code : 'unavailable';
    }
    if (this.activeCommand !== active) return;
    this.activeCommand = undefined;
    this.receipts.set(requestId, { sentAt, signature: command.signature, error });
    reply(error);
    this.publishStatus(current);
  }
}
