import { randomUUID } from 'node:crypto';
import type { HostPhotoReviewState } from '../domain/photo';

const REVIEW_MS = 60_000;
const DISPLAY_MS = 10_000;
const MAX_PENDING = 3;

type Submission = {
  commandId: string;
  singerId: string;
  singer: string;
  dataUrl: string;
  fingerprint: string;
  authorized: () => boolean;
  present: (dataUrl: string, authorized: () => boolean) => Promise<void>;
};
type Pending = Submission & { id: string; expiresAt: number };
type Active = { authorized: () => boolean; live: boolean; expiresAt?: number };

/** Host-only previews and one active venue photo. The host preference survives show resets. */
export class DesktopPhotoReview {
  private readonly pending = new Map<string, Pending>();
  private reviewRequired = true;
  private active: Active | undefined;
  private timer: ReturnType<typeof setInterval> | undefined;

  constructor(private readonly changed: () => void, private readonly clearOutput: () => void,
    private readonly now: () => number = Date.now) {}

  snapshot(): HostPhotoReviewState {
    this.prune();
    return {
      reviewRequired: this.reviewRequired,
      pending: Array.from(this.pending.values(), ({ id, singer, dataUrl, expiresAt }) => ({ id, singer, dataUrl, expiresAt })),
      showing: this.active?.expiresAt !== undefined,
      presenting: !!this.active && this.active.expiresAt === undefined,
    };
  }

  requiresReview(): boolean { return this.reviewRequired; }

  setRequired(required: boolean): void {
    if (this.reviewRequired === required) return;
    this.reviewRequired = required;
    if (required && this.active?.live) this.clearDisplay();
    else this.publish();
  }

  submit(submission: Submission, normalize: (dataUrl: string) => string): void {
    this.prune();
    if (!submission.authorized()) throw new Error('Photo sharing is unavailable for this room.');
    const older = [...this.pending.values()].find(item => item.commandId === submission.commandId);
    if (older) {
      if (older.fingerprint !== submission.fingerprint) throw new Error('The photo request changed. Choose the photo again.');
      return;
    }
    if (this.pending.size >= MAX_PENDING || [...this.pending.values()].some(item => item.singerId === submission.singerId)) {
      throw new Error('The host is reviewing photos. Try again shortly.');
    }
    const dataUrl = normalize(submission.dataUrl);
    const id = randomUUID();
    this.pending.set(id, { ...submission, dataUrl, id, expiresAt: this.now() + REVIEW_MS });
    this.publish();
  }

  discard(id: string): void {
    if (this.pending.delete(id)) this.publish();
  }

  async show(id: string): Promise<void> {
    this.prune();
    if (this.active) throw new Error('Clear the current photo before showing another.');
    const item = this.pending.get(id);
    if (!item) throw new Error('This photo is no longer available for review.');
    this.pending.delete(id);
    await this.present(item, false);
  }

  async showLive(submission: Submission, normalize: (dataUrl: string) => string): Promise<void> {
    this.prune();
    if (this.reviewRequired) throw new Error('The host switched on photo review. Send your photo for review.');
    if (this.active) throw new Error('A photo is already on the singer display. Try again in a moment.');
    if (!submission.authorized()) throw new Error('Photo sharing is unavailable for this room.');
    await this.present({ ...submission, dataUrl: normalize(submission.dataUrl) }, true);
  }

  private async present(item: Submission, live: boolean): Promise<void> {
    const active: Active = { authorized: item.authorized, live };
    this.active = active;
    this.publish();
    const authorized = () => this.active === active && active.authorized();
    try {
      await item.present(item.dataUrl, authorized);
      if (!authorized()) throw new Error('This photo is no longer available for display.');
      active.expiresAt = this.now() + DISPLAY_MS;
      this.publish();
    } catch (error) {
      if (this.active === active) this.clearDisplay();
      throw error;
    }
  }

  clearDisplay(): void {
    if (!this.active) return;
    this.active = undefined;
    this.clearOutput();
    this.publish();
  }

  reset(required = this.reviewRequired): void {
    const hadPending = this.pending.size > 0;
    const modeChanged = this.reviewRequired !== required;
    this.reviewRequired = required;
    this.pending.clear();
    if (this.active) this.clearDisplay();
    else if (hadPending || modeChanged) this.publish();
  }

  private prune(): void {
    let removed = false;
    for (const [id, item] of this.pending) {
      if (item.expiresAt > this.now() && item.authorized()) continue;
      this.pending.delete(id);
      removed = true;
    }
    if (this.active && ((this.active.expiresAt ?? Infinity) <= this.now() || !this.active.authorized())) this.clearDisplay();
    else if (removed) this.publish();
  }

  private publish(): void {
    if ((this.pending.size || this.active) && !this.timer) {
      this.timer = setInterval(() => this.prune(), 1000);
      this.timer.unref();
    } else if (!this.pending.size && !this.active && this.timer) {
      clearInterval(this.timer);
      this.timer = undefined;
    }
    this.changed();
  }
}
