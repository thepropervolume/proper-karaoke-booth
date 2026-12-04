import type { YouTubeDownloadProgress } from './youtube-download';

type BackgroundDownload = { versionId: string; signal: AbortSignal; finish(result: YouTubeDownloadProgress | null): void };

/** Serial acquisition follows committed requests, never renderer playback state. */
export class QueuedVideoDownloads {
  private wanted = new Set<string>();
  private manual = new Set<string>();
  private pending: string[] = [];
  // Remember attempts for this launch: a failed file must not create an automatic
  // retry loop whenever the queue is republished. Explicit Retry clears the fence.
  private attempted = new Set<string>();
  private failures = new Map<string, { message: string; foreground: boolean }>();
  private running: string | null = null;
  private runningForeground = false;
  private acquisition: AbortController | null = null;
  private lastBackgroundVideo: string | null = null;
  private foregroundOutcome: YouTubeDownloadProgress | null = null;
  private processing: Promise<void> | null = null;
  private closed = false;
  private background: BackgroundDownload | null = null;
  constructor(private readonly acquire: (versionId: string, signal: AbortSignal) => Promise<YouTubeDownloadProgress | null>, private readonly changed: () => void = () => {}) {}
  snapshot() {
    return { pendingVersionIds: [...this.pending], activeVersionId: this.running,
      activeBackground: this.running !== null && this.isBackground(this.running),
      failures: [...this.failures].filter(([id, failure]) => failure.foreground || this.wanted.has(id))
        .map(([versionId, { message }]) => ({ versionId, message })), blocked: false };
  }
  isBackground(id: string): boolean {
    return id === this.running ? !this.runningForeground : id === this.lastBackgroundVideo;
  }
  lastForegroundOutcome(): YouTubeDownloadProgress | null { return this.foregroundOutcome; }
  private publish() { try { this.changed(); } catch {} }
  reconcile(ids: readonly string[]): void {
    if (this.closed) return;
    this.wanted = new Set(ids.slice(0, 1000));
    this.refreshPending();
    this.prioritizeForeground();
    this.pump(); this.publish();
  }
  private refreshPending(): void {
    this.pending = [];
    for (const id of new Set([...this.wanted, ...this.manual])) this.add(id);
  }
  private prioritizeForeground(): void {
    if (!this.running || this.runningForeground || !this.acquisition || this.acquisition.signal.aborted) return;
    if (this.wanted.values().next().value === this.running) this.runningForeground = true;
    else if (this.pending.length) this.acquisition.abort();
  }
  enqueue(id: string, retry = false): boolean {
    if (this.closed) throw new Error('Video downloads are closing.');
    if (id === this.running) {
      if (this.acquisition?.signal.aborted) this.manual.add(id);
      else this.runningForeground = true;
      this.publish();
      return true;
    }
    if (retry) { this.attempted.delete(id); this.failures.delete(id); }
    if (this.attempted.has(id)) return false;
    this.add(id);
    if (!this.pending.includes(id)) return false;
    this.manual.add(id);
    this.prioritizeForeground();
    this.pump();
    this.publish();
    return true;
  }
  /** A single batch job yields to show requests and interactive downloads. */
  enqueueBackground(versionId: string, signal: AbortSignal): Promise<YouTubeDownloadProgress | null> {
    if (this.closed || signal.aborted || this.background) return Promise.resolve(null);
    if (this.attempted.has(versionId) && this.running !== versionId) {
      // A new batch may retry a prior failure. Honor explicit host cancellation.
      if (!this.failures.delete(versionId)) return Promise.resolve(null);
      this.attempted.delete(versionId);
    }
    return new Promise(resolve => {
      const stop = () => { if (this.running !== versionId) this.background?.finish(null); };
      this.background = { versionId, signal, finish: result => {
        this.background = null;
        signal.removeEventListener('abort', stop);
        resolve(result);
      } };
      signal.addEventListener('abort', stop, { once: true });
      this.pump();
    });
  }
  private add(id:string): void {
    if (id !== this.running && !this.attempted.has(id) && !this.pending.includes(id) && this.pending.length < 1000) this.pending.push(id);
  }
  cancelPending(id: string): boolean {
    if (id === this.running) return false;
    const index=this.pending.indexOf(id);if(index<0)return false;
    this.pending.splice(index,1);this.manual.delete(id);this.attempted.add(id);
    if (this.background?.versionId === id) this.background.finish(null);
    this.publish();return true;
  }
  /** Explicit cache removal makes the same recording eligible for a fresh request. */
  forgetRetiredCache(id: string): void {
    if (id === this.running) return;
    this.attempted.delete(id);
    this.failures.delete(id);
  }
  private pump(): void {
    if (this.processing || this.closed || (!this.pending.length && !this.background)) return;
    this.processing = this.run().finally(()=>{this.processing=null;this.pump();});
  }
  private async run(): Promise<void> {
    while (!this.closed && (this.pending.length || this.background)) {
      const next = this.pending.shift();
      const id = next ?? this.background!.versionId;
      this.manual.delete(id);
      this.running = id;
      this.runningForeground = next !== undefined;
      const acquisition = this.acquisition = new AbortController();
      this.attempted.add(id);
      this.publish();
      const recordFailure = (message: string) => this.failures.set(id, { message, foreground: this.runningForeground || this.wanted.has(id) });
      let result: YouTubeDownloadProgress | null = null;
      try {
        result = await this.acquire(id, acquisition.signal);
        if (result?.phase === 'failed') recordFailure(result.message);
      } catch (error) {
        if (!acquisition.signal.aborted) recordFailure(error instanceof Error ? error.message : 'The video could not be downloaded.');
      } finally {
        while (this.failures.size > 100) this.failures.delete(this.failures.keys().next().value!);
        if (result?.versionId === id) {
          const background = this.isBackground(id);
          this.lastBackgroundVideo = background ? id : null;
          if (!background) this.foregroundOutcome = result;
        }
        this.running = null;
        this.acquisition = null;
        const yielded = !this.closed && acquisition.signal.aborted && (!result || result.phase === 'cancelled');
        if (yielded) {
          // The cancelled worker has finished stopping. Keep the batch item
          // waiting behind every show download without counting it as a failure.
          this.attempted.delete(id);
          this.refreshPending();
        }
        if (this.background?.versionId === id && (!yielded || this.background.signal.aborted)) this.background.finish(result);
        this.publish();
      }
    }
  }
  async idle(): Promise<void> { while(this.processing) await this.processing; }
  async shutdown(): Promise<void> {
    this.closed = true;
    this.pending = [];
    this.manual.clear();
    this.background?.finish(null);
    this.acquisition?.abort();
    await this.processing;
  }
}
