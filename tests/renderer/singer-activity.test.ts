import test from 'node:test';
import assert from 'node:assert/strict';
import type { HistoryEntry } from '../../src/domain/collections';
import { recentPerformers, singerRoster } from '../../src/renderer/singer-activity';

test('recently active singers include completed partners and legacy leads, with an exact three-hour cutoff', () => {
  const now = Date.parse('2026-12-10T18:00:00.000Z');
  const event = (singerId: string, at: string, options: Partial<HistoryEntry> = {}): HistoryEntry => ({
    singerId, singer: singerId, at, generationId: singerId, versionId: 'example', title: 'Example', artist: '', outcome: 'completed', ...options,
  });
  const recent = recentPerformers([
    event('old', '2026-12-10T15:00:00.000Z'),
    event('legacy', '2026-12-10T15:00:00.001Z'),
    event('lead', '2026-12-10T17:00:00.000Z', { singerIds: ['lead', 'partner'] }),
    event('lead', '2026-12-10T16:00:00.000Z'),
    event('skipped', '2026-12-10T17:00:00.000Z', { outcome: 'skipped' }),
    event('future', '2026-12-10T18:00:00.001Z'),
    event('invalid', 'Unknown'),
  ], now);
  assert.deepEqual([...recent.keys()].sort(), ['lead', 'legacy', 'partner']);
  assert.equal(recent.get('lead'), Date.parse('2026-12-10T17:00:00.000Z'));
});

test('active singers sort by their latest room check-in or performance with stable ties', () => {
  const archived = { id: 'archived', name: 'Archived', archived: true };
  const inactive = { id: 'inactive', name: 'Inactive' };
  const { active, inactive: other } = singerRoster([
    { id: 'first', name: 'First' }, { id: 'second', name: 'Second' }, { id: 'third', name: 'Third' },
    { id: 'retired', name: 'Retired Room Seat', archived: true, remoteReplaced: true },
    archived, inactive,
  ], new Map([['first', 100], ['second', 200], ['archived', 300]]), new Map([['first', 100], ['third', 200]]));
  assert.deepEqual(active.map(singer => singer.id), ['second', 'third', 'first']);
  assert.deepEqual(other, [archived, inactive]);
});
