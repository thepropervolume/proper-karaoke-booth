import type { YouTubeDownloadProgress } from './youtube-download';

type BackgroundDownload = { versionId: string; finish(result: YouTubeDownloadProgress | null): void };

/** Serial acquisition follows committed requests, never renderer playback state. */
export class QueuedVideoDownloads {
  private wanted = new Set<string>();
  private manual = new Set<string>();
  private pending: string[] = [];
  // Remember attempts for this launch: a failed file must not create an automatic
  // retry loop whenever the queue is republished. Explicit Retry clears the fence.
  private attempted = new Set<string>();
  private failures = new Map<string,string>();
  private running: string | null = null;
  private processing: Promise<void> | null = null;
  private closed = false;
  private blocked = false;
  private background: BackgroundDownload | null = null;
  constructor(private readonly acquire: (versionId:string) => Promise<YouTubeDownloadProgress | null>, private readonly changed: () => void = () => {}) {}
  snapshot() { return {pendingVersionIds:[...this.pending],activeVersionId:this.running,failures:[...this.failures].map(([versionId,message])=>({versionId,message})),blocked:this.blocked}; }
  private publish() { try { this.changed(); } catch {} }
  reconcile(ids: readonly string[]): void {
    if (this.closed) return;
    this.wanted = new Set(ids.slice(0,1000));
    this.pending = [];
    for (const id of new Set([...this.wanted,...this.manual])) this.add(id);
    this.pump(); this.publish();
  }
  enqueue(id: string, retry = false): void {
    if (this.closed) throw new Error('Video downloads are closing.');
    if (this.blocked) throw new Error('Automatic downloads are paused because temporary files need review.');
    if (retry && id !== this.running) {this.attempted.delete(id);this.failures.delete(id);}
    this.manual.add(id);this.add(id);this.pump();this.publish();
  }
  /** A single batch job yields to show requests and interactive downloads. */
  enqueueBackground(versionId: string, signal: AbortSignal): Promise<YouTubeDownloadProgress | null> {
    if (this.closed || this.blocked || signal.aborted || this.background) return Promise.resolve(null);
    if (this.attempted.has(versionId) && this.running !== versionId) {
      // A new batch may retry a prior failure. Honor explicit host cancellation.
      if (!this.failures.delete(versionId)) return Promise.resolve(null);
      this.attempted.delete(versionId);
    }
    return new Promise(resolve => {
      const stop = () => { if (this.running !== versionId) this.background?.finish(null); };
      this.background = { versionId, finish: result => {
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
  private pump(): void {
    if (this.processing || this.closed || this.blocked || (!this.pending.length && !this.background)) return;
    this.processing = this.run().finally(()=>{this.processing=null;this.pump();});
  }
  private async run(): Promise<void> {
    while (!this.closed && !this.blocked && (this.pending.length || this.background)) {
      const id=this.pending.shift() ?? this.background!.versionId;this.manual.delete(id);this.running=id;this.attempted.add(id);this.publish();
      let result: YouTubeDownloadProgress | null = null;
      try {
        result=await this.acquire(id);
        if(result?.phase==='failed')this.failures.set(id,result.message);
        if(result?.cleanupNeeded){this.blocked=true;this.failures.set(id,'Temporary download files need review before more videos can be downloaded.');}
      } catch(error) {this.failures.set(id,error instanceof Error ? error.message : 'The video could not be downloaded.');}
      finally {
        while (this.failures.size > 100) this.failures.delete(this.failures.keys().next().value!);
        this.running = null;
        if (this.background?.versionId === id) this.background.finish(result);
        else if (this.blocked) this.background?.finish(null);
        this.publish();
      }
    }
  }
  async idle(): Promise<void> { while(this.processing) await this.processing; }
  async shutdown(): Promise<void> {this.closed=true;this.pending=[];this.manual.clear();this.background?.finish(null);await this.processing;}
}
