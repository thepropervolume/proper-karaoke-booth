import type { MediaRecovery, PlaybackDeferral, TransportResult } from './host-transport';

export type ShowAdvanceSnapshot = {
  enabled: boolean; playing: boolean; requestId: string | null;
  notBeforeMs: number; ready: boolean; error?: string; mediaRecovery?: MediaRecovery; recordingFailed?: true;
};
type Timer = { cancel(): void; unref?(): void };
export type ShowAdvanceClock = { now(): number; schedule(callback: () => void, delay: number): Timer };
const clock: ShowAdvanceClock = {
  now: () => Date.now(),
  schedule(callback, delay) { const timer = setTimeout(callback, delay); return { cancel: () => clearTimeout(timer), unref: () => timer.unref() }; },
};

type StartReason = 'advance' | 'queued';

/** Only a completion, Skip or a freshly approved request can arm a start. */
export class ShowAdvance {
  private armed: StartReason | null = null;
  private closed = false;
  private revision = 0;
  private timer: Timer | null = null;
  private starting = false;
  constructor(private readonly snapshot: (reason: StartReason) => ShowAdvanceSnapshot,
    private readonly start: (requestId: string, stillCurrent: () => boolean) => Promise<TransportResult>,
    private readonly report: (message: string, preparing?: true, recovery?: MediaRecovery, requestId?: string, deferred?: true) => void = () => {},
    private readonly time: ShowAdvanceClock = clock,
    private readonly defer: (requestId: string) => PlaybackDeferral | undefined = () => undefined) {}

  arm(reason: StartReason = 'advance'): void {
    if (this.closed || !this.snapshot(reason).enabled) return;
    this.cancel();
    this.armed = reason;
    this.changed();
  }
  cancel(): void { this.armed = null; this.revision++; this.timer?.cancel(); this.timer = null; }
  close(): void { this.closed = true; this.cancel(); }
  isArmed(reason?: StartReason): boolean { return !this.closed && this.armed !== null && (!reason || this.armed === reason); }
  hasStagedFailure(): boolean {
    if (!this.armed || this.closed) return false;
    const selected = this.snapshot(this.armed);
    return selected.enabled && !selected.playing && !!selected.requestId && !!selected.recordingFailed;
  }
  changed(): void {
    if (!this.armed || this.closed || this.starting) return;
    this.timer?.cancel();
    const state = this.snapshot(this.armed);
    if (!state.enabled || state.playing) { this.cancel(); return; }
    const remaining = Math.max(0, state.notBeforeMs - this.time.now());
    const delay = remaining > 0 ? Math.min(remaining, 2_147_483_647) : state.error || state.requestId && state.ready ? 0 : 250;
    const revision = this.revision;
    this.timer = this.time.schedule(() => { this.timer = null; if (revision === this.revision) void this.advance(revision); }, delay);
    this.timer.unref?.();
  }
  private async advance(revision: number): Promise<void> {
    if (!this.armed || this.closed || revision !== this.revision || this.starting) return;
    const reason = this.armed;
    const selected = this.snapshot(reason);
    if (!selected.enabled || selected.playing) { this.cancel(); return; }
    if (!selected.error && (!selected.requestId || !selected.ready || selected.notBeforeMs > this.time.now())) { this.changed(); return; }
    const requestId = selected.requestId;
    const current = () => {
      if (!this.armed || this.closed || revision !== this.revision) return false;
      const state = this.snapshot(reason);
      return state.enabled && !state.playing && state.requestId === requestId && state.ready && state.notBeforeMs <= this.time.now();
    };
    this.starting = true;
    try {
      let result: TransportResult = selected.error
        ? { ok: false, error: selected.error, mediaRecovery: selected.mediaRecovery, recordingFailed: selected.recordingFailed }
        : await this.start(requestId!, current);
      if (revision !== this.revision || this.closed) return;
      if (result.ok) { this.cancel(); return; }
      const latest = this.snapshot(reason);
      if (latest.enabled && !latest.playing && latest.requestId === requestId) {
        // A source can disconnect after preflight invalidates the original start.
        // Only reclassify a confirmed failure belonging to the still-staged turn.
        if (latest.error && latest.recordingFailed) result = { ok: false, error: latest.error, mediaRecovery: latest.mediaRecovery, recordingFailed: true };
        else if (!latest.ready && !latest.error) return;
      }
      const deferred = requestId && result.recordingFailed && !result.preparing ? this.defer(requestId) : undefined;
      if (deferred !== 'continue') this.cancel();
      this.report(result.error || 'The next song could not start. Check it and press Play.', result.preparing,
        result.mediaRecovery, requestId ?? undefined, deferred ? true : undefined);
    } catch {
      if (revision === this.revision && !this.closed) {
        this.cancel();
        this.report('The next song could not start. Check it and press Play.', undefined, undefined, requestId ?? undefined);
      }
    } finally { this.starting = false; if (this.armed) this.changed(); }
  }
}
