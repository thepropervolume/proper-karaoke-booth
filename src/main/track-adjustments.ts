import { createHash, randomUUID } from 'node:crypto';
import { lstatSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import {
  EMPTY_TRACK_ADJUSTMENTS, TRACK_ADJUSTMENT_LIMITS, type DisplayTrackAdjustment, type TrackAdjustmentKind,
  type TrackAdjustmentSnapshot, type TrackAdjustmentValue,
} from '../shared/track-adjustments';

type Performance = {
  generation: string;
  trackId: string;
  singerId: string | null;
  trackTitle: string;
  artist: string;
  singer: string;
  tempoSupported: boolean;
  keySupported?: boolean;
};
const confirmationMs = 3000;
const maxDefaults = 25000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isAdjustment(kind: TrackAdjustmentKind, value: unknown): value is number {
  const { min, max, step } = TRACK_ADJUSTMENT_LIMITS[kind];
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max && (value - min) % step === 0;
}

function defaultId(kind: TrackAdjustmentKind, trackId: string, singerId: string | null): string {
  return createHash('sha256').update(JSON.stringify([kind, trackId, singerId])).digest('hex');
}

export class TrackAdjustmentDefaults {
  private readonly values = new Map<string, number>();
  private readError = false;

  constructor(private readonly path: string) {
    try {
      const info = lstatSync(path);
      if (!info.isFile() || info.size > 4 * 1024 * 1024) throw new Error('Invalid track defaults file.');
      const saved: unknown = JSON.parse(readFileSync(path, 'utf8'));
      if (!isRecord(saved) || saved.version !== 1 || !isRecord(saved.values)) throw new Error('Invalid track defaults file.');
      const entries = Object.entries(saved.values);
      if (entries.length > maxDefaults || entries.some(([id, value]) => !/^[a-f0-9]{64}$/.test(id) ||
        (!isAdjustment('tempo', value) && !isAdjustment('key', value)))) throw new Error('Invalid track defaults file.');
      for (const [id, value] of entries) this.values.set(id, value as number);
    } catch (error) {
      this.readError = (error as NodeJS.ErrnoException).code !== 'ENOENT';
    }
  }

  get(kind: TrackAdjustmentKind, trackId: string, singerId: string | null): number {
    const specific = singerId === null ? undefined : this.values.get(defaultId(kind, trackId, singerId));
    const value = specific ?? this.values.get(defaultId(kind, trackId, null));
    return isAdjustment(kind, value) ? value : TRACK_ADJUSTMENT_LIMITS[kind].original;
  }

  save(kind: TrackAdjustmentKind, trackId: string, singerId: string | null, value: number): void {
    if (this.readError) throw new Error('The saved Key & Tempo defaults file could not be read.');
    if (!isAdjustment(kind, value)) throw new Error('Invalid adjustment.');
    const id = defaultId(kind, trackId, singerId);
    if (this.values.get(id) === value) return;
    if (this.values.size >= maxDefaults && !this.values.has(id)) throw new Error('The saved Key & Tempo defaults are full.');
    const values = { ...Object.fromEntries(this.values), [id]: value };
    const temporary = this.path + '.' + randomUUID() + '.tmp';
    try {
      writeFileSync(temporary, JSON.stringify({ version: 1, values }), { encoding: 'utf8', flag: 'wx', mode: 0o600 });
      renameSync(temporary, this.path);
      this.values.set(id, value);
    } catch {
      throw new Error('Could not save the Key & Tempo default. Check access to the KaraBooth data folder.');
    } finally {
      try { unlinkSync(temporary); } catch { /* Already renamed or never created. */ }
    }
  }
}

const adjustmentKinds = ['tempo', 'key'] as const;
type AdjustmentChannel = { value: TrackAdjustmentValue; command?: { revision: number; value: number }; timer?: ReturnType<typeof setTimeout> };

export class TrackAdjustments {
  private performance: Performance | null = null;
  private readonly channels: Record<TrackAdjustmentKind, AdjustmentChannel> = {
    tempo: { value: EMPTY_TRACK_ADJUSTMENTS.tempo },
    key: { value: EMPTY_TRACK_ADJUSTMENTS.key },
  };
  private revision = 0;
  private connected = false;
  private displayCommand: DisplayTrackAdjustment | undefined;

  constructor(private readonly defaults: TrackAdjustmentDefaults, private readonly changed: () => void) {}

  sync(performance: Performance | null): void {
    const previous = this.performance;
    this.performance = performance;
    if (previous?.generation === performance?.generation && previous?.tempoSupported === performance?.tempoSupported &&
        previous?.keySupported === performance?.keySupported && previous?.trackId === performance?.trackId && previous?.singerId === performance?.singerId) {
      if (previous?.trackTitle !== performance?.trackTitle || previous?.artist !== performance?.artist || previous?.singer !== performance?.singer) this.changed();
      return;
    }
    for (const kind of adjustmentKinds) {
      const channel = this.channels[kind];
      this.clearTimer(channel);
      channel.command = undefined;
      channel.value = EMPTY_TRACK_ADJUSTMENTS[kind];
      if (performance && this.supports(kind)) {
        this.send(kind, this.defaults.get(kind, performance.trackId, performance.singerId), 'checking');
      } else if (performance) {
        channel.value = { state: 'unavailable', value: TRACK_ADJUSTMENT_LIMITS[kind].original, target: null,
          reason: `${kind === 'key' ? 'Key' : 'Tempo'} adjustment is unavailable for this playback source.` };
      }
    }
    this.publishCommand();
  }

  snapshot(): TrackAdjustmentSnapshot {
    if (!this.performance) return EMPTY_TRACK_ADJUSTMENTS;
    const { generation, trackTitle, artist, singer, singerId } = this.performance;
    return { generation, trackTitle, artist, singer, canSaveForSinger: singerId !== null,
      key: this.channels.key.value, tempo: this.channels.tempo.value };
  }

  displayAdjustment(): DisplayTrackAdjustment | undefined { return this.displayCommand; }

  apply(input: unknown): void {
    const { kind, options, channel } = this.selection(input);
    if (channel.value.state !== 'ready') throw new Error(`The ${kind} is not ready to change.`);
    if (!isAdjustment(kind, options.value)) throw new Error(kind === 'tempo'
      ? 'Choose a whole percentage from 75% to 125%.' : 'Choose a key change from −6 to +6 semitones.');
    if (options.value === channel.value.value) return;
    this.send(kind, options.value, 'applying');
    this.publishCommand();
  }

  save(input: unknown): void {
    const { kind, options, channel } = this.selection(input);
    const performance = this.performance!;
    if (options.scope !== 'track' && options.scope !== 'singer') throw new Error(`Choose where to save the ${kind}.`);
    if (channel.value.state !== 'ready') throw new Error(`Wait for the player to confirm the ${kind} before saving.`);
    if (options.scope === 'singer' && !performance.singerId) throw new Error('Assign one singer to save a personal default.');
    this.defaults.save(kind, performance.trackId, options.scope === 'singer' ? performance.singerId : null, channel.value.value);
  }

  check(input: unknown): void {
    const { kind, channel } = this.selection(input);
    if (channel.value.state !== 'unconfirmed' || !channel.command) throw new Error(`The ${kind} does not need to be checked.`);
    this.send(kind, channel.command.value, 'applying');
    this.publishCommand();
  }

  outputLost(): void {
    if (!this.connected) return;
    this.connected = false;
    for (const channel of Object.values(this.channels)) {
      if (!channel.command) continue;
      this.clearTimer(channel);
      channel.value = { ...channel.value, state: 'checking', reason: 'Waiting for the singer player to reconnect.' };
    }
    this.changed();
  }

  outputReady(): void {
    if (this.connected) return;
    this.connected = true;
    for (const kind of adjustmentKinds) {
      const { command } = this.channels[kind];
      if (command) this.send(kind, command.value, 'checking');
    }
    this.publishCommand();
  }

  acknowledge(value: Record<string, unknown>): void {
    if (!this.connected || value.generation !== this.performance?.generation) return;
    const kind = value.type === 'keyApplied' || value.type === 'keyUnavailable' ? 'key' : 'tempo';
    const channel = this.channels[kind], command = channel.command;
    if (!command || value.revision !== command.revision ||
        (channel.value.state !== 'checking' && channel.value.state !== 'applying' && channel.value.state !== 'unconfirmed')) return;
    if (value.type === `${kind}Applied` && value[kind] === command.value) {
      this.clearTimer(channel);
      channel.value = { state: 'ready', value: command.value, target: null, reason: '' };
      this.changed();
    } else if (value.type === `${kind}Unavailable`) {
      this.clearTimer(channel);
      // New decoders receive the last confirmed value, never a rejected target.
      channel.command = { ...command, value: channel.value.value };
      channel.value = { ...channel.value, state: 'unavailable', target: null, reason: kind === 'tempo'
        ? 'The singer player could not apply pitch-preserving tempo.' : 'The singer player could not change the key on this audio output.' };
      this.publishCommand();
    }
  }

  private supports(kind: TrackAdjustmentKind): boolean {
    return (kind === 'key' ? this.performance?.keySupported : this.performance?.tempoSupported) === true;
  }

  private selection(input: unknown): { kind: TrackAdjustmentKind; options: Record<string, unknown>; channel: AdjustmentChannel } {
    if (!isRecord(input) || !this.performance || input.generation !== this.performance.generation) throw new Error('The song changed.');
    const kind = input.kind;
    if ((kind !== 'tempo' && kind !== 'key') || !this.supports(kind)) throw new Error('This adjustment is unavailable for this song.');
    return { kind, options: input, channel: this.channels[kind] };
  }

  private send(kind: TrackAdjustmentKind, value: number, state: 'checking' | 'applying'): void {
    const channel = this.channels[kind];
    this.clearTimer(channel);
    const command = { revision: ++this.revision, value };
    channel.command = command;
    channel.value = { ...channel.value, state, target: value, reason: state === 'checking' ? 'Checking with the singer player.' : '' };
    if (!this.connected) return;
    channel.timer = setTimeout(() => {
      if (channel.command !== command) return;
      channel.value = { ...channel.value, state: 'unconfirmed', reason: `Couldn’t confirm the ${kind} with the singer player.` };
      this.changed();
    }, confirmationMs);
    channel.timer.unref();
  }

  private publishCommand(): void {
    const tempo = this.channels.tempo.command, key = this.channels.key.command;
    this.displayCommand = this.performance && tempo
      ? { generation: this.performance.generation, revision: tempo.revision, tempo: tempo.value, ...(key ? { key } : {}) }
      : undefined;
    this.changed();
  }

  private clearTimer(channel: AdjustmentChannel): void { clearTimeout(channel.timer); channel.timer = undefined; }
}
