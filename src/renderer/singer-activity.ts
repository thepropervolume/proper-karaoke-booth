import type { HistoryEntry } from '../domain/collections';

const RECENT_PERFORMANCE_MS = 3 * 60 * 60 * 1000;

export type SingerActivity = { connected: boolean; recentPerformance: boolean };

export function recentPerformers(history: readonly HistoryEntry[], now: number): Set<string> {
  const singers = new Set<string>();
  for (const entry of history) {
    const age = now - Date.parse(entry.at);
    if (entry.outcome !== 'completed' || !(age >= 0 && age < RECENT_PERFORMANCE_MS)) continue;
    if (entry.singerId) singers.add(entry.singerId);
    for (const id of entry.singerIds ?? []) singers.add(id);
  }
  return singers;
}
