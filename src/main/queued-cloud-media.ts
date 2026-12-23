import type { DropboxSource } from '../domain/streaming-source';
import type { ManagedLibrarySource } from '../domain/managed-library';
import type { MediaIdentity } from './media-verification';
import type { StoredMedia } from './store';

export type CloudRecording = { versionId: string; source: DropboxSource | ManagedLibrarySource };
export type PreparedCloudMedia = { media: StoredMedia; identity: MediaIdentity };
type Result = { phase: 'ready'; value: PreparedCloudMedia } | { phase: 'failed'; error: unknown };
type Job = { key: string; provider: CloudRecording['source']['provider']; abort: AbortController; done: Promise<Result | undefined> };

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
export class QueuedCloudMedia {
  private candidates = new Map<string, CloudRecording>();
  private readonly results = new Map<string, Result>();
  private active?: Job;
  private foreground = false;
  private closed = false;

  constructor(private readonly load: (recording: CloudRecording, signal: AbortSignal) => Promise<PreparedCloudMedia>,
    private readonly changed: () => void,
    private readonly failed: (recording: CloudRecording, error: unknown) => void) {}

  reconcile(recordings: readonly CloudRecording[], priorityId?: string): void {
    if (this.closed) return;
    this.candidates = new Map(recordings.map(recording => [recordingKey(recording), recording]));
    for (const key of this.results.keys()) if (!this.candidates.has(key)) this.results.delete(key);
    const priority = [...this.candidates].find(([, entry]) => entry.versionId === priorityId);
    if (this.active && !this.foreground && (!this.candidates.has(this.active.key) ||
        priority && this.active.key !== priority[0] && !this.results.has(priority[0]))) this.active.abort.abort();
    this.pump();
  }

  status(recording: CloudRecording): Result | undefined { return this.results.get(recordingKey(recording)); }

  retainedIds(): Set<string> {
    return new Set([...this.candidates.values()].map(recording => recording.versionId));
  }

  preparingIds(): string[] {
    return [...this.candidates].filter(([key]) => !this.results.has(key)).map(([, recording]) => recording.versionId);
  }

  hasWork(): boolean { return !!this.active; }

  async resetProvider(provider: CloudRecording['source']['provider']): Promise<void> {
    const removed = [...this.candidates].filter(([, entry]) => entry.source.provider === provider);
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

  async forPlayback(recording: CloudRecording, signal: AbortSignal, refresh = false): Promise<PreparedCloudMedia> {
    signal.throwIfAborted();
    if (this.closed) throw new Error('KaraBooth is closing.');
    const key = recordingKey(recording);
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
      throw new Error('Video preparation was cancelled.');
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

  private start(key: string, recording: CloudRecording, background: boolean): Job {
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
    const job = { key, provider: recording.source.provider, abort, done };
    this.active = job;
    return job;
  }
}
