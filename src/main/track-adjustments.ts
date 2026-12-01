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

export class TrackAdjustments {
  private performance: Performance | null = null;
  private tempo: TrackAdjustmentValue = EMPTY_TRACK_ADJUSTMENTS.tempo;
  private command: DisplayTrackAdjustment | undefined;
  private revision = 0;
  private connected = false;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly defaults: TrackAdjustmentDefaults, private readonly changed: () => void) {}

  sync(performance: Performance | null): void {
    const previous = this.performance;
    this.performance = performance;
    if (previous?.generation === performance?.generation && previous?.tempoSupported === performance?.tempoSupported &&
        previous?.trackId === performance?.trackId && previous?.singerId === performance?.singerId) {
      if (previous?.trackTitle !== performance?.trackTitle || previous?.artist !== performance?.artist || previous?.singer !== performance?.singer) this.changed();
      return;
    }
    this.clearTimer();
    this.command = undefined;
    if (!performance) {
      this.tempo = EMPTY_TRACK_ADJUSTMENTS.tempo;
    } else if (!performance.tempoSupported) {
      this.tempo = { state: 'unavailable', value: 100, target: null, reason: 'Tempo adjustment is unavailable for this playback source.' };
    } else {
      this.tempo = { state: 'checking', value: 100, target: null, reason: 'Checking tempo support.' };
      this.send(this.defaults.get('tempo', performance.trackId, performance.singerId), 'checking');
      return;
    }
    this.changed();
  }

  snapshot(): TrackAdjustmentSnapshot {
    if (!this.performance) return EMPTY_TRACK_ADJUSTMENTS;
    const { generation, trackTitle, artist, singer, singerId } = this.performance;
    return { generation, trackTitle, artist, singer, canSaveForSinger: singerId !== null,
      key: { state: 'unavailable', value: 0, target: null, reason: 'Independent key adjustment is unavailable for this playback source.' },
      tempo: this.tempo };
  }

  displayAdjustment(): DisplayTrackAdjustment | undefined { return this.command; }

  apply(input: unknown): void {
    this.validateSelection(input);
    if (this.tempo.state !== 'ready') throw new Error('Tempo is not ready to change.');
    if (!isAdjustment('tempo', input.value)) throw new Error('Choose a tempo from 75% to 125% in 5-point increments.');
    if (input.value !== this.tempo.value) this.send(input.value, 'applying');
  }

  save(input: unknown): void {
    this.validateSelection(input);
    const performance = this.performance!;
    if (input.scope !== 'track' && input.scope !== 'singer') throw new Error('Choose where to save the tempo.');
    if (this.tempo.state !== 'ready') throw new Error('Wait for the player to confirm the tempo before saving.');
    if (input.scope === 'singer' && !performance.singerId) throw new Error('Assign one singer to save a personal default.');
    this.defaults.save('tempo', performance.trackId, input.scope === 'singer' ? performance.singerId : null, this.tempo.value);
  }

  check(input: unknown): void {
    this.validateSelection(input);
    if (this.tempo.state !== 'unconfirmed' || !this.command) throw new Error('Tempo does not need to be checked.');
    this.send(this.command.tempo, 'applying');
  }

  outputLost(): void {
    if (!this.connected) return;
    this.connected = false;
    if (!this.command) return;
    this.clearTimer();
    this.tempo = { ...this.tempo, state: 'checking', reason: 'Waiting for the singer player to reconnect.' };
    this.changed();
  }

  outputReady(): void {
    if (this.connected) return;
    this.connected = true;
    if (this.command) this.send(this.command.tempo, 'checking');
  }

  acknowledge(value: Record<string, unknown>): void {
    const command = this.command;
    if (!this.connected || !command || value.generation !== command.generation || value.revision !== command.revision ||
        (this.tempo.state !== 'checking' && this.tempo.state !== 'applying' && this.tempo.state !== 'unconfirmed')) return;
    if (value.type === 'tempoApplied' && value.tempo === command.tempo) {
      this.clearTimer();
      this.tempo = { state: 'ready', value: command.tempo, target: null, reason: '' };
    } else if (value.type === 'tempoUnavailable') {
      this.clearTimer();
      // A replacement decoder must receive the last confirmed rate, never a rejected target.
      this.command = { ...command, tempo: this.tempo.value };
      this.tempo = { ...this.tempo, state: 'unavailable', target: null, reason: 'The singer player could not apply pitch-preserving tempo.' };
    } else {
      return;
    }
    this.changed();
  }

  private validateSelection(input: unknown): asserts input is Record<string, unknown> {
    if (!isRecord(input) || !this.performance || input.generation !== this.performance.generation) throw new Error('The song changed.');
    if (input.kind !== 'tempo' || !this.performance.tempoSupported) throw new Error('This adjustment is unavailable for this song.');
  }

  private send(tempo: number, state: 'checking' | 'applying'): void {
    this.clearTimer();
    this.command = { generation: this.performance!.generation, revision: ++this.revision, tempo };
    this.tempo = { ...this.tempo, state, target: tempo, reason: state === 'checking' ? 'Checking with the singer player.' : '' };
    const command = this.command;
    if (this.connected) {
      this.timer = setTimeout(() => {
        if (this.command !== command) return;
        this.tempo = { ...this.tempo, state: 'unconfirmed', reason: 'Couldn’t confirm the tempo with the singer player.' };
        this.changed();
      }, confirmationMs);
      this.timer.unref();
    }
    this.changed();
  }

  private clearTimer(): void { clearTimeout(this.timer); this.timer = undefined; }
}
