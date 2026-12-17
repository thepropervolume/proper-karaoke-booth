import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ShowAdvance, type ShowAdvanceClock, type ShowAdvanceSnapshot } from '../../src/main/show-advance';
function fixture() {
  let now = 0;
  const timers = new Set<{ at: number; run(): void }>();
  const clock: ShowAdvanceClock = { now: () => now, schedule(run, delay) { const timer = { at: now + delay, run }; timers.add(timer); return { cancel: () => timers.delete(timer) }; } };
  const state: ShowAdvanceSnapshot = { enabled: true, playing: false, requestId: 'next', notBeforeMs: 1000, ready: true };
  const advance = async (ms: number) => { now += ms; const due = [...timers].filter(timer => timer.at <= now); for (const timer of due) { timers.delete(timer); timer.run(); } await Promise.resolve(); await Promise.resolve(); };
  return { state, clock, advance, timers };
}
test('queue/launch changes never autoplay; a completed show advances exactly once after the gap', async () => {
  const f = fixture(), starts: string[] = [];
  const automation = new ShowAdvance(() => f.state, async (id, current) => { assert.equal(current(), true); starts.push(id); return { ok: true }; }, undefined, f.clock);
  automation.changed(); await f.advance(5000); assert.deepEqual(starts, []);
  f.state.notBeforeMs = 6000; automation.arm(); await f.advance(999); assert.deepEqual(starts, []);
  await f.advance(1); assert.deepEqual(starts, ['next']); await f.advance(5000); assert.deepEqual(starts, ['next']); automation.close();
});
test('waiting downloads and empty queues preserve the armed show until an eligible song is ready', async () => {
  const f = fixture(); f.state.requestId = null; f.state.notBeforeMs = 0; let starts = 0;
  const automation = new ShowAdvance(() => f.state, async () => { starts++; return { ok: true }; }, undefined, f.clock);
  automation.arm(); await f.advance(500); assert.equal(starts, 0);
  f.state.requestId = 'download'; f.state.ready = false; automation.changed(); await f.advance(500); assert.equal(starts, 0);
  f.state.ready = true; automation.changed(); await f.advance(0); assert.equal(starts, 1); assert.equal(automation.isArmed(), false); automation.close();
});
test('manual Stop/Pause, disabling and output loss cancel pending and in-flight starts', async () => {
  const f = fixture(); f.state.notBeforeMs = 0; let finish!: () => void, valid!: () => boolean;
  const gate = new Promise<void>(resolve => { finish = resolve; });
  const automation = new ShowAdvance(() => f.state, async (_id, current) => { valid = current; await gate; return { ok: current() }; }, () => assert.fail('Cancelled work must not report an error'), f.clock);
  automation.arm(); await f.advance(0); assert.equal(valid(), true);
  automation.cancel(); assert.equal(valid(), false); finish(); await Promise.resolve(); await Promise.resolve();
  assert.equal(automation.isArmed(), false); assert.equal(f.timers.size, 0);
  f.state.enabled = false; automation.arm(); assert.equal(automation.isArmed(), false); automation.close();
});
test('changed staged identity invalidates an in-flight start and a failed song stays for explicit recovery', async () => {
  const f = fixture(); f.state.notBeforeMs = 0; const errors: string[] = []; let observed!: () => boolean;
  const automation = new ShowAdvance(() => f.state, async (_id, current) => { observed = current; f.state.requestId = 'replacement'; assert.equal(current(), false); return { ok: false, error: 'The recording changed.' }; }, value => errors.push(value), f.clock);
  automation.arm(); await f.advance(0); assert.equal(observed(), false); assert.deepEqual(errors, ['The recording changed.']);
  assert.equal(f.state.requestId, 'replacement'); assert.equal(automation.isArmed(), false); automation.close();
});

test('failed media stops automatic advancement without silently consuming a turn or retrying forever', async () => {
  const f = fixture(); f.state.notBeforeMs = 0; f.state.ready = false; f.state.error = 'Relink the missing song.';
  const errors: string[] = [];
  const automation = new ShowAdvance(() => f.state, async () => assert.fail('A failed recording must never start'), value => errors.push(value), f.clock);
  automation.arm(); await f.advance(0); await f.advance(10000);
  assert.deepEqual(errors, ['Relink the missing song.']); assert.equal(f.state.requestId, 'next'); assert.equal(automation.isArmed(), false); automation.close();
});

test('automatic playback defers a track-specific failure with exact context and starts the next turn', async () => {
  const f = fixture(), attempted: string[] = [], reported: unknown[][] = [];
  const recovery = { kind: 'sources' as const, versionId: 'failed-version' };
  f.state.requestId = 'failed'; f.state.notBeforeMs = 0;
  const advance = new ShowAdvance(() => f.state, async requestId => {
    attempted.push(requestId);
    return requestId === 'failed' ? { ok: false, error: 'The server moved this file.', recordingFailed: true, mediaRecovery: recovery } : { ok: true };
  }, (...args) => { reported.push(args); }, f.clock, requestId => {
    assert.equal(requestId, 'failed'); f.state.requestId = 'next'; return 'continue';
  });
  advance.arm(); await f.advance(0); await f.advance(0); await f.advance(5000);
  assert.deepEqual(attempted, ['failed', 'next']);
  assert.deepEqual(reported, [['The server moved this file.', undefined, recovery, 'failed', true]]);
  assert.equal(advance.isArmed(), false);
});

test('automatic playback holds a sole failed turn once and preserves its actual error', async () => {
  const f = fixture(), deferred: string[] = [], reported: unknown[][] = [];
  Object.assign(f.state, { requestId: 'solo', notBeforeMs: 0, ready: false, error: 'The saved video is missing.', recordingFailed: true });
  const advance = new ShowAdvance(() => f.state, async () => assert.fail('Do not start a missing recording'),
    (...args) => { reported.push(args); }, f.clock, requestId => { deferred.push(requestId); f.state.requestId = null; return 'held'; });
  assert.equal(advance.hasStagedFailure(), false);
  advance.arm();
  assert.equal(advance.hasStagedFailure(), true);
  await f.advance(0); await f.advance(5000);
  assert.deepEqual(deferred, ['solo']);
  assert.deepEqual(reported, [['The saved video is missing.', undefined, undefined, 'solo', true]]);
  assert.equal(advance.isArmed(), false);
  assert.equal(advance.hasStagedFailure(), false);
});

test('window errors, preparation and cancelled starts leave the effective queue untouched', async () => {
  for (const result of [{ ok: false, error: 'Cannot open singer display' }, { ok: false, preparing: true as const, error: 'Preparing video' }]) {
    const f = fixture(); f.state.notBeforeMs = 0;
    const advance = new ShowAdvance(() => f.state, async () => result, undefined, f.clock, () => assert.fail('Do not defer a global or pending result'));
    advance.arm(); await f.advance(0);
    assert.equal(f.state.requestId, 'next');
    assert.equal(advance.isArmed(), false);
  }
  const f = fixture(); f.state.notBeforeMs = 0;
  let finish!: () => void;
  const starting = new Promise<void>(resolve => { finish = resolve; });
  const advance = new ShowAdvance(() => f.state, async () => {
    await starting;
    return { ok: false, error: 'The file disappeared.', recordingFailed: true };
  }, () => assert.fail('Cancelled starts cannot report a stale error'), f.clock, () => assert.fail('Cancelled starts cannot change the queue'));
  advance.arm(); await f.advance(0); advance.cancel(); finish(); await f.advance(0);
  assert.equal(f.state.requestId, 'next');
});

test('an expected preparation delay is reported as informational', async () => {
  const f = fixture();
  f.state.notBeforeMs = 0;
  const notices: unknown[] = [];
  const automation = new ShowAdvance(() => f.state, async () => ({ ok: false, preparing: true, error: 'Preparing audio.' }),
    (message, preparing) => notices.push({ message, preparing }), f.clock);
  automation.arm();
  await f.advance(0);
  assert.deepEqual(notices, [{ message: 'Preparing audio.', preparing: true }]);
  assert.equal(automation.isArmed(), false);
  assert.equal(f.state.requestId, 'next');
  automation.close();
});


test('a provider disconnecting during preflight defers the same turn and allows the next recording', async () => {
  const f = fixture(), deferred: string[] = [], starts: string[] = [];
  f.state.notBeforeMs = 0;
  const advance = new ShowAdvance(() => f.state, async (requestId, current) => {
    starts.push(requestId);
    if (requestId === 'replacement') return { ok: true };
    Object.assign(f.state, { ready: false, error: 'Sign in again in Sources.', recordingFailed: true });
    assert.equal(current(), false);
    return { ok: false, error: 'Playback was cancelled.' };
  }, (error, pending, _recovery, requestId, moved) => {
    assert.equal(error, 'Sign in again in Sources.');
    assert.equal(pending, undefined);
    assert.equal(requestId, 'next');
    assert.equal(moved, true);
  }, f.clock, requestId => {
    deferred.push(requestId);
    Object.assign(f.state, { requestId: 'replacement', ready: true, error: undefined, recordingFailed: undefined });
    return 'continue';
  });
  advance.arm(); await f.advance(0); await f.advance(0);
  assert.deepEqual(deferred, ['next']);
  assert.deepEqual(starts, ['next', 'replacement']);
  assert.equal(advance.isArmed(), false);
});
