import type { HistoryEntry } from '../domain/collections';
import type { Singer } from '../domain';

const RECENT_PERFORMANCE_MS = 3 * 60 * 60 * 1000;

export type SingerActivity = { connected: boolean; recentPerformance: boolean };

export function recentPerformers(history: readonly HistoryEntry[], now: number): Map<string, number> {
  const singers = new Map<string, number>();
  for (const entry of history) {
    const performedAt = Date.parse(entry.at);
    const age = now - performedAt;
    if (entry.outcome !== 'completed' || !(age >= 0 && age < RECENT_PERFORMANCE_MS)) continue;
    const ids = new Set(entry.singerIds);
    if (entry.singerId) ids.add(entry.singerId);
    for (const id of ids) singers.set(id, Math.max(performedAt, singers.get(id) ?? -Infinity));
  }
  return singers;
}

export function singerRoster(singers: readonly Singer[], connected: ReadonlyMap<string, number>, performances: ReadonlyMap<string, number>) {
  const active: Singer[] = [], inactive: Singer[] = [];
  const lastSeen = (id: string) => Math.max(connected.get(id) ?? -Infinity, performances.get(id) ?? -Infinity);
  for (const singer of singers) {
    if (singer.remoteReplaced) continue;
    (singer.archived || !connected.has(singer.id) && !performances.has(singer.id) ? inactive : active).push(singer);
  }
  active.sort((a, b) => lastSeen(b.id) - lastSeen(a.id));
  return { active, inactive };
}
