import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { EventLog } from '../../src/main/event-log';

test('playback source persists without changing legacy or batch log records', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'tpv-event-log-'));
  try {
    const time = '2026-01-02T20:03:00.000Z';
    const previous = { time, level: 'info', category: 'Library', message: 'Cache batch started.', context: 'batch-1' };
    await writeFile(join(directory, 'events.jsonl'), JSON.stringify(previous) + '\n');
    const log = new EventLog(directory, () => {});
    log.record('error', 'Playback', 'The video did not pass its integrity check.', undefined, 'Dropbox');
    const [legacy, playback] = new EventLog(directory, () => {}).snapshot();
    assert.deepEqual(legacy, previous);
    assert.equal(playback.source, 'Dropbox');
    assert.equal(playback.message, 'The video did not pass its integrity check.');
    assert.equal(playback.context, undefined);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
