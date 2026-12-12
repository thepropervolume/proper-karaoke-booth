import test from 'node:test';
import assert from 'node:assert/strict';
import type { HistoryEntry } from '../../src/domain/collections';
import { recentPerformers } from '../../src/renderer/singer-activity';

test('recently active singers include completed partners and legacy leads, with an exact three-hour cutoff', () => {
  const now = Date.parse('2026-12-10T18:00:00.000Z');
  const event = (singerId: string, at: string, options: Partial<HistoryEntry> = {}): HistoryEntry => ({
    singerId, singer: singerId, at, generationId: singerId, versionId: 'example', title: 'Example', artist: '', outcome: 'completed', ...options,
  });
  const recent = recentPerformers([
    event('old', '2026-12-10T15:00:00.000Z'),
    event('legacy', '2026-12-10T15:00:00.001Z'),
    event('lead', '2026-12-10T17:00:00.000Z', { singerIds: ['lead', 'partner'] }),
    event('skipped', '2026-12-10T17:00:00.000Z', { outcome: 'skipped' }),
    event('future', '2026-12-10T18:00:00.001Z'),
    event('invalid', 'Unknown'),
  ], now);
  assert.deepEqual([...recent], ['legacy', 'lead', 'partner']);
});
