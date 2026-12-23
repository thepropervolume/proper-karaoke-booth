import type { DropboxSource } from '../domain/streaming-source';
import type { ManagedLibrarySource } from '../domain/managed-library';
import type { MediaIdentity } from './media-verification';
import type { StoredMedia } from './store';

export type CloudRecording = { versionId: string; source: DropboxSource | ManagedLibrarySource };
export type PreparedCloudMedia = { media: StoredMedia; identity: MediaIdentity };
type Result<Value> = { phase: 'ready'; value: Value } | { phase: 'failed'; error: unknown };
type Job<Value, Group> = { key: string; provider: Group; abort: AbortController; done: Promise<Result<Value> | undefined> };

function recordingKey({ versionId, source }: CloudRecording): string {
  return JSON.stringify(source.provider === 'dropbox'
    ? [versionId, source.provider, source.accountScope, source.folderId, source.fileId]
    : [versionId, source.provider, source.libraryId, source.fileId, source.contentRevision]);
}

function waitFor<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    if (signal.aborted) { reject(signal.reason); return; }
    const cancel = () => reject(signal.reason);
    signal.addEventListener('abort', cancel, { once: true });
    void promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', cancel));
  });
}

/** One worker shares verified results between queue lookahead and Play. */
export class QueuedMediaPreparation<Recording extends { versionId: string }, Value, Group = string> {
  private candidates = new Map<string, Recording>();
  private readonly results = new Map<string, Result<Value>>();
  private active?: Job<Value, Group>;
  private foreground = false;
  private closed = false;

  constructor(private readonly load: (recording: Recording, signal: AbortSignal) => Promise<Value>,
    private readonly changed: () => void,
    private readonly failed: (recording: Recording, error: unknown) => void,
    private readonly keyFor: (recording: Recording) => string,
    private readonly groupFor: (recording: Recording) => Group) {}

  reconcile(recordings: readonly Recording[], priorityId?: string): void {
    if (this.closed) return;
    this.candidates = new Map(recordings.map(recording => [this.keyFor(recording), recording]));
    for (const key of this.results.keys()) if (!this.candidates.has(key)) this.results.delete(key);
    const priority = [...this.candidates].find(([, entry]) => entry.versionId === priorityId);
    if (this.active && !this.foreground && (!this.candidates.has(this.active.key) ||
        priority && this.active.key !== priority[0] && !this.results.has(priority[0]))) this.active.abort.abort();
    this.pump();
  }

  status(recording: Recording): Result<Value> | undefined { return this.results.get(this.keyFor(recording)); }

  invalidate(recording: Recording): void { this.results.delete(this.keyFor(recording)); }

  retainedIds(): Set<string> {
    return new Set([...this.candidates.values()].map(recording => recording.versionId));
  }

  preparingIds(): string[] {
    return [...this.candidates].filter(([key]) => !this.results.has(key)).map(([, recording]) => recording.versionId);
  }

  readyValues(): Value[] {
    return [...this.results.values()].flatMap(result => result.phase === 'ready' ? [result.value] : []);
  }

  hasWork(): boolean { return !!this.active; }

  async resetProvider(provider: Group): Promise<void> {
    const removed = [...this.candidates].filter(([, entry]) => this.groupFor(entry) === provider);
    const active = this.active;
    for (const [key] of removed) {
      this.candidates.delete(key);
      this.results.delete(key);
    }
    if (active?.provider === provider && !this.foreground) {
      active.abort.abort();
      await active.done;
    }
  }

  async forPlayback(recording: Recording, signal: AbortSignal, refresh = false): Promise<Value> {
    signal.throwIfAborted();
    if (this.closed) throw new Error('KaraBooth is closing.');
    const key = this.keyFor(recording);
    if (!refresh) {
      const existing = this.results.get(key);
      if (existing?.phase === 'ready') return existing.value;
    }
    this.foreground = true;
    try {
      if (this.active && (this.active.key !== key || this.active.abort.signal.aborted)) {
        this.active.abort.abort();
        await waitFor(this.active.done, signal);
      }
      signal.throwIfAborted();
      if (this.closed) throw new Error('KaraBooth is closing.');
      const job = this.active ?? this.start(key, recording, false);
      const result = await waitFor(job.done, signal);
      if (result?.phase === 'ready') return result.value;
      if (result?.phase === 'failed') throw result.error;
      throw new Error('Media preparation was cancelled.');
    } finally {
      this.foreground = false;
      if (signal.aborted && this.active && !this.candidates.has(this.active.key)) this.active.abort.abort();
      this.pump();
    }
  }

  close(): Promise<unknown> {
    this.closed = true;
    this.candidates.clear();
    this.results.clear();
    this.active?.abort.abort();
    return this.active?.done ?? Promise.resolve();
  }

  private pump(): void {
    if (this.closed || this.active || this.foreground) return;
    const candidate = [...this.candidates].find(([key]) => !this.results.has(key));
    if (candidate) this.start(candidate[0], candidate[1], true);
  }

  private start(key: string, recording: Recording, background: boolean): Job<Value, Group> {
    const abort = new AbortController();
    const done = Promise.resolve().then(async () => {
      abort.signal.throwIfAborted();
      const value = await this.load(recording, abort.signal);
      return { phase: 'ready' as const, value };
    }).catch(error => ({ phase: 'failed' as const, error })).then(result => {
      if (this.active === job) this.active = undefined;
      if (!abort.signal.aborted && this.candidates.has(key)) {
        // Preserve an existing readiness result during foreground verification.
        // A failed actual Play is returned to the transport with its own detail.
        if (background || result.phase === 'ready' || !this.results.has(key)) this.results.set(key, result);
        if (background && result.phase === 'failed') this.failed(recording, result.error);
      }
      this.changed();
      this.pump();
      return abort.signal.aborted ? undefined : result;
    });
    const job = { key, provider: this.groupFor(recording), abort, done };
    this.active = job;
    return job;
  }
}

export class QueuedCloudMedia extends QueuedMediaPreparation<CloudRecording, PreparedCloudMedia, CloudRecording['source']['provider']> {
  constructor(load: (recording: CloudRecording, signal: AbortSignal) => Promise<PreparedCloudMedia>,
    changed: () => void, failed: (recording: CloudRecording, error: unknown) => void) {
    super(load, changed, failed, recordingKey, recording => recording.source.provider);
  }
}
