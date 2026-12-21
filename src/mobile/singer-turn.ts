import type { GuestRotationEntry, GuestStage } from '../domain/guest-stage';

/** A singer's next visible queue entry. Positions exclude the song on stage. */
export function upcomingTurn(stage: GuestStage | undefined): GuestRotationEntry | undefined {
  return stage?.queue.find(row => row.ownRequestId || row.participating);
}

/** Estimate with a conservative four-minute placeholder for songs without duration.
 * This is a planning hint, not a promise of the host's timing or rotation. */
export function estimatedTurnMinutes(stage: GuestStage | undefined, turn: GuestRotationEntry | undefined, live: boolean): number | undefined {
  if (!stage || !turn || !live || turn.status !== 'queued' || stage.nowPlaying?.status === 'paused') return;
  const before = stage.queue.filter(row => row.position < turn.position);
  if (before.length !== turn.position - 1) return;
  const current = stage.nowPlaying;
  const remaining = current ? current.timing ? Math.max(0, current.timing.duration - current.timing.position) : 240 : 0;
  return Math.ceil((remaining + before.reduce((seconds, row) => seconds + (row.durationSeconds ?? 240), 0)) / 60);
}
