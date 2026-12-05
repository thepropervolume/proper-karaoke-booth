import type { MediaRecovery, TransportResult } from './host-transport';

export type ShowAdvanceSnapshot = {
  enabled: boolean; playing: boolean; requestId: string | null;
  notBeforeMs: number; ready: boolean; error?: string; mediaRecovery?: MediaRecovery;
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
    private readonly report: (message: string, preparing?: true, recovery?: MediaRecovery) => void = () => {}, private readonly time: ShowAdvanceClock = clock) {}

  arm(reason: StartReason = 'advance'): void {
    if (this.closed || !this.snapshot(reason).enabled) return;
    this.cancel();
    this.armed = reason;
    this.changed();
  }
  cancel(): void { this.armed = null; this.revision++; this.timer?.cancel(); this.timer = null; }
  close(): void { this.closed = true; this.cancel(); }
  isArmed(reason?: StartReason): boolean { return !this.closed && this.armed !== null && (!reason || this.armed === reason); }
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
    if (selected.error) { this.cancel(); this.report(selected.error, undefined, selected.mediaRecovery); return; }
    if (!selected.requestId || !selected.ready || selected.notBeforeMs > this.time.now()) { this.changed(); return; }
    const requestId = selected.requestId;
    const current = () => {
      if (!this.armed || this.closed || revision !== this.revision) return false;
      const state = this.snapshot(reason);
      return state.enabled && !state.playing && state.requestId === requestId && state.ready && state.notBeforeMs <= this.time.now();
    };
    this.starting = true;
    try {
      const result = await this.start(requestId, current);
      if (revision !== this.revision || this.closed) return;
      this.cancel();
      if (!result.ok) this.report(result.error || 'The next song could not start. Check it and press Play.', result.preparing, result.mediaRecovery);
    } catch {
      if (revision === this.revision && !this.closed) { this.cancel(); this.report('The next song could not start. Check it and press Play.'); }
    } finally { this.starting = false; if (this.armed) this.changed(); }
  }
}
