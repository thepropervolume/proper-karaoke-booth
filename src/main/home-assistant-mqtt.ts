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
type Command = { requestId: string; sentAt: number; signature: string; room: HomeAssistantRoomAction };
type Receipt = { sentAt: number; signature: string; error: CommandError | null };

type HostSnapshot = {
  version: string;
  room: ControlRoomStatus | null;
  queue: { queued: number; pending: number; truncated: boolean };
  playback: 'playing' | 'paused' | 'idle';
};

type Host = {
  snapshot(): HostSnapshot;
  roomAction(action: HomeAssistantRoomAction): Promise<void> | void;
};

type Connection = {
  settings: HomeAssistantMqttConnectionSettings;
  client: MqttClient;
  topic(suffix: string): string;
  timer?: NodeJS.Timeout;
  ready: boolean;
  generation: number;
  lastRefresh: number;
};

function signature(key: string, fields: readonly (string | number | null)[]): string {
  return createHmac('sha256', key).update(JSON.stringify(fields)).digest('hex');
}

function readCommand(payload: Buffer, deviceId: string, key: string): Command | null {
  if (payload.length > 512) return null;
  try {
    const value: unknown = JSON.parse(payload.toString('utf8'));
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
    const { request_id: requestId, sent_at: sentAt, action, slug, signature: digest } = value as Record<string, unknown>;
    if (typeof requestId !== 'string' || !COMMAND_ID.test(requestId) || typeof sentAt !== 'number' ||
        !Number.isSafeInteger(sentAt) || typeof digest !== 'string' || !/^[a-f0-9]{64}$/.test(digest) ||
        !Object.keys(value).every(field => ['request_id', 'sent_at', 'action', 'slug', 'signature'].includes(field))) return null;
    const room = parseControlRoomAction(slug === undefined ? { action } : { action, slug });
    if (room.action !== 'start' && room.action !== 'stop') return null;
    if (room.action === 'stop' && slug !== undefined) return null;
    const expected = signature(key, [deviceId, requestId, sentAt, room.action, room.action === 'start' ? room.slug ?? null : null]);
    if (!timingSafeEqual(Buffer.from(expected, 'hex'), Buffer.from(digest, 'hex'))) return null;
    return { requestId, sentAt, signature: digest, room: room.action === 'start' ? room : { action: 'stop' } };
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
  private activeCommand?: Command;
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
    const current: Connection = { settings, client, topic, ready: false, generation: 0, lastRefresh: 0 };
    this.active = current;
    client.on('error', error => this.connectionFailed(current, error));
    client.on('close', () => {
      current.generation++;
      current.ready = false;
      clearInterval(current.timer);
      if (this.active === current && this.connection.state === 'connected') this.connection = { state: 'connecting' };
    });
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
      } else if (path === topic('room/command') && settings.allowControl && settings.controlKey) {
        const command = readCommand(body, settings.deviceId, settings.controlKey);
        if (command) void this.apply(current, settings.controlKey, command);
      }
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
    const { version, room, queue, playback } = this.host.snapshot();
    const controls = settings.allowControl && Boolean(settings.controlKey);
    const payload = {
      api_version: 1,
      device_id: settings.deviceId,
      deviceName: settings.displayName,
      host_online: true,
      kara_booth_version: version,
      published_at: Date.now() / 1_000,
      room: room && {
        state: room.state,
        available: controls && room.available,
        slug: controls ? room.slug : null,
        join_url: controls ? room.joinUrl : null,
      },
      queue,
      playback: { status: playback, title: null, artist: null, singer: null },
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

  private async apply(current: Connection, key: string, command: Command): Promise<void> {
    const { requestId, sentAt } = command;
    const generation = current.generation;
    const reply = (error: CommandError | null) => {
      if (!this.isReady(current) || generation !== current.generation) return;
      this.publish(current.client, current.topic('room/reply'), {
        request_id: requestId, accepted: error === null, ...(error !== null && { error }),
        signature: signature(key, [current.settings.deviceId, requestId, error]),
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
    if (this.activeCommand?.requestId === requestId && this.activeCommand.signature === command.signature) return;
    if (this.activeCommand || this.receipts.size >= MAX_RECEIPTS) {
      reply('busy');
      return;
    }
    this.activeCommand = command;
    let error: CommandError | null = null;
    try {
      await this.host.roomAction(command.room);
    } catch (failure) {
      error = failure instanceof ControlError && (failure.code === 'busy' || failure.code === 'invalid-request')
        ? failure.code : 'unavailable';
    } finally {
      this.activeCommand = undefined;
    }
    this.receipts.set(requestId, { sentAt, signature: command.signature, error });
    reply(error);
    this.publishStatus(current);
  }
}
