import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { LocalShowPresence, PresenceWriterExpired, type LocalPresenceTransport, type PresenceWriter } from '../../src/main/local-show-presence';

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}
const settled = () => new Promise<void>(resolve => setImmediate(resolve));

function fixture(t: TestContext, overrides: Partial<LocalPresenceTransport> = {}) {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 123_000 });
  const recorded = { enrollments: 0, beats: [] as string[], closes: [] as string[] };
  const expires = () => Date.now() + 75_000;
  const worker = new LocalShowPresence({
    async enroll() { return { token: 'writer-' + ++recorded.enrollments, expiresAt: expires() }; },
    async heartbeat(writer) { recorded.beats.push(writer.token); return expires(); },
    async close(writer) { recorded.closes.push(writer.token); },
    ...overrides,
  });
  t.after(() => worker.shutdown());
  const play = (generation = 'current') => { worker.observePlayback(generation, 0); worker.observePlayback(generation, 0.25); };
  const advance = async (ms: number) => { t.mock.timers.tick(ms); await settled(); };
  return { worker, recorded, play, advance, expires };
}

test('only advancing playback in one generation starts opted-in local presence', async t => {
  const { worker, recorded, play, advance } = fixture(t);
  play();
  await settled();
  assert.equal(recorded.enrollments, 0, 'The default choice cannot enroll.');
  worker.setEnabled(true);
  worker.observePlayback('first', 0);
  worker.observePlayback('second', 1);
  worker.observePlayback('second', 1);
  worker.resetObservation();
  worker.observePlayback('second', 30); // first clock after seek or pause
  await advance(60_000);
  assert.deepEqual(recorded.beats, []);
  worker.observePlayback('second', 30.25);
  await settled();
  assert.deepEqual(recorded.beats, ['writer-1']);
  await advance(19_999);
  assert.deepEqual(recorded.beats, ['writer-1']);
  await advance(1);
  assert.deepEqual(recorded.beats, ['writer-1', 'writer-1']);
});

test('explicit Stop closes local presence; short gaps keep it and long idle stops renewal', async t => {
  const { worker, recorded, play, advance } = fixture(t);
  worker.setEnabled(true);
  play();
  await settled();
  worker.resetObservation();
  await advance(20_000);
  assert.deepEqual(recorded.beats, ['writer-1', 'writer-1']);
  await advance(280_000);
  assert.deepEqual(recorded.closes, ['writer-1']);
  await advance(60_000);
  assert.equal(recorded.enrollments, 1);
  play('new');
  await settled();
  worker.stopShow();
  await settled();
  assert.deepEqual(recorded.closes, ['writer-1', 'writer-2']);
});

test('Internet mode suspends local activity and definitive closure allows a fresh writer for an ongoing show', async t => {
  const { worker, recorded, play, advance } = fixture(t);
  worker.setEnabled(true);
  play();
  await settled();
  worker.setInternetActive(true);
  await settled();
  assert.deepEqual(recorded.closes, ['writer-1']);
  play('new-while-online');
  await advance(60_000);
  assert.deepEqual(recorded.beats, ['writer-1']);
  worker.setInternetActive(false);
  await settled();
  assert.deepEqual(recorded.beats, ['writer-1', 'writer-2']);
});

test('opt-out aborts pending enrollment and a late token is closed without publishing', async t => {
  const access = deferred<PresenceWriter>();
  let signal: AbortSignal | undefined;
  const { worker, recorded, play, advance, expires } = fixture(t, {
    enroll(value) { signal = value; return access.promise; },
  });
  worker.setEnabled(true);
  play();
  await settled();
  assert.ok(signal);
  worker.setEnabled(false);
  assert.equal(signal.aborted, true);
  access.resolve({ token: 'late', expiresAt: expires() });
  await settled();
  assert.deepEqual(recorded.beats, []);
  assert.deepEqual(recorded.closes, ['late']);
  play('following');
  await advance(20_000);
  assert.deepEqual(recorded.beats, []);
});

test('an expired writer is re-enrolled on the next heartbeat; shutdown flushes close without more work', async t => {
  let visits = 0;
  const { worker, recorded, play, advance } = fixture(t, {
    async heartbeat() {
      if (++visits === 1) throw new PresenceWriterExpired();
      return Date.now() + 75_000;
    },
  });
  worker.setEnabled(true);
  play();
  await settled();
  assert.equal(recorded.enrollments, 1);
  await advance(20_000);
  assert.equal(recorded.enrollments, 2);
  assert.equal(visits, 2);
  await worker.shutdown();
  assert.deepEqual(recorded.closes, ['writer-2']);
  await advance(60_000);
  assert.equal(visits, 2);
});

test('unavailable transport never throws into show actions or queues multiple heartbeats', async t => {
  const blocked = deferred<number>();
  const { worker, recorded, play, advance } = fixture(t, {
    heartbeat() { return blocked.promise; },
  });
  worker.setEnabled(true);
  assert.doesNotThrow(() => play());
  await settled();
  await advance(80_000);
  assert.equal(recorded.enrollments, 1);
  assert.doesNotThrow(() => worker.stopShow());
  await settled();
  blocked.resolve(Date.now() + 75_000);
  await settled();
  assert.deepEqual(recorded.closes, ['writer-1']);
});
