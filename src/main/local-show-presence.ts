export type PresenceWriter = { token: string; expiresAt: number };
export type LocalPresenceTransport = {
  enroll(signal: AbortSignal): Promise<PresenceWriter>;
  heartbeat(writer: PresenceWriter, signal: AbortSignal): Promise<number>;
  close(writer: PresenceWriter, signal: AbortSignal): Promise<void>;
};

export class PresenceWriterExpired extends Error {}

const HEARTBEAT_MS = 20_000;
const IDLE_GRACE_MS = 5 * 60_000;
const REQUEST_TIMEOUT_MS = 5_000;

type ActiveRequest = { controller: AbortController; task: Promise<void> };

/** An optional, ephemeral report. This worker never participates in show commits or playback. */
export class LocalShowPresence {
  private enabled = false;
  private internet = false;
  private disposed = false;
  private observation: { generation: string; position: number } | null = null;
  private activeUntil = 0;
  private nextAttempt = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private timerAt = 0;
  private request: ActiveRequest | undefined;
  private writer: PresenceWriter | undefined;
  private readonly closing = new Set<Promise<void>>();

  constructor(private readonly transport: LocalPresenceTransport, private readonly now: () => number = Date.now) {}

  setEnabled(enabled: boolean): void {
    if (this.disposed || this.enabled === enabled) return;
    this.enabled = enabled;
    if (!enabled) this.stopShow();
  }

  setInternetActive(active: boolean): void {
    if (this.disposed || this.internet === active) return;
    this.internet = active;
    this.reconcile();
  }

  observePlayback(generation: string, position: number): void {
    if (!this.enabled || this.disposed || !generation || !Number.isFinite(position) || position < 0) return;
    const previous = this.observation;
    this.observation = { generation, position };
    if (previous?.generation === generation && position > previous.position) {
      this.activeUntil = this.now() + IDLE_GRACE_MS;
      this.reconcile();
    }
  }

  resetObservation(): void { this.observation = null; }

  stopShow(): void {
    this.observation = null;
    this.activeUntil = 0;
    this.reconcile();
  }

  shutdown(): Promise<void> | undefined {
    this.disposed = true;
    const pending = this.request?.task;
    this.stopShow();
    if (!pending && !this.closing.size) return undefined;
    // The caller can put an independent limit on waiting for optional cleanup.
    return Promise.allSettled(pending ? [pending] : []).then(async () => {
      await Promise.allSettled(this.closing);
    });
  }

  private eligible(now: number): boolean {
    return !this.disposed && this.enabled && !this.internet && this.activeUntil > now;
  }

  private reconcile(): void {
    const now = this.now();
    if (!this.eligible(now)) {
      this.clearTimer();
      const request = this.request;
      this.request = undefined;
      request?.controller.abort();
      this.nextAttempt = 0;
      const writer = this.writer;
      this.writer = undefined;
      if (writer) this.close(writer);
      return;
    }
    if (this.request) {
      this.schedule(this.activeUntil);
      return;
    }
    if (this.nextAttempt > now) {
      this.schedule(Math.min(this.nextAttempt, this.activeUntil));
      return;
    }
    this.nextAttempt = now + HEARTBEAT_MS;
    const controller = new AbortController();
    // Defer transport so no synchronous transport callback can reenter the show reducer.
    const task = Promise.resolve().then(() => this.pulse(controller)).finally(() => {
      if (this.request?.controller !== controller) return;
      this.request = undefined;
      this.reconcile();
    });
    this.request = { controller, task };
    this.schedule(this.activeUntil);
  }

  private schedule(at: number): void {
    if (this.timer && this.timerAt === at) return;
    this.clearTimer();
    this.timerAt = at;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      this.reconcile();
    }, Math.max(0, at - this.now()));
    this.timer.unref();
  }

  private clearTimer(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
  }

  private async pulse(controller: AbortController): Promise<void> {
    const current = () => this.request?.controller === controller && !controller.signal.aborted && this.eligible(this.now());
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(REQUEST_TIMEOUT_MS)]);
    let writer = this.writer;
    try {
      if (!current()) return;
      if (!writer || writer.expiresAt <= this.now()) {
        writer = await this.transport.enroll(signal);
        if (!current() || signal.aborted) { this.close(writer); return; }
        this.writer = writer;
      }
      const expiresAt = await this.transport.heartbeat(writer, signal);
      if (current() && this.writer === writer) this.writer = { ...writer, expiresAt };
    } catch (error) {
      if (error instanceof PresenceWriterExpired && current() && this.writer === writer) this.writer = undefined;
      // No console, diagnostic log, renderer notification, or offline queue.
    }
  }

  private close(writer: PresenceWriter): void {
    const task = Promise.resolve().then(() => this.transport.close(writer, AbortSignal.timeout(REQUEST_TIMEOUT_MS)))
      .catch(() => {}).finally(() => { this.closing.delete(task); });
    this.closing.add(task);
  }
}
