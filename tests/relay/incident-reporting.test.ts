import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { chmodSync, linkSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, truncateSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { buildSync } from 'esbuild';
import { DailyIncidentCounts, INCIDENT_ROUTE, IncidentRateLimits, configureIncidentCounts, parseIncident, parseIncidentJson,
  type Incident, type IncidentRecorder } from '../../src/relay/incident-reporting';
import { startQueueRelayService } from '../../src/relay/http';
import { RelayBroker } from '../../src/relay/broker';
import { RelayStore } from '../../src/relay/store';
import { WorkerIncidentReporter, configureIncidentReporter } from '../../src/relay/incident-reporting-worker';

const incident: Incident = { version: 1, appVersion: '1.2.0', platform: 'linux', category: 'preparation' };
const posix = { skip: process.platform === 'win32' ? 'Private aggregate storage is a Linux relay feature.' : false };
function directory() { const path = realpathSync(mkdtempSync(join(tmpdir(), 'tpv-incident-'))); chmodSync(path, 0o700); return path; }
function rows(file: string) { const db = new DatabaseSync(file, { readOnly: true }); try { return db.prepare('SELECT * FROM incident_daily_counts ORDER BY day,app_version,category').all(); } finally { db.close(); } }

test('incident wire is a closed duplicate-aware flat projection with bounded numeric release versions', () => {
  assert.deepEqual(parseIncident(incident), incident);
  assert.deepEqual(parseIncidentJson(JSON.stringify(incident)), incident);
  assert.deepEqual(parseIncidentJson(' { "category":"manual", "platform":"darwin", "appVersion":"999.0.12", "version":1 } '),
    { version: 1, appVersion: '999.0.12', platform: 'darwin', category: 'manual' });
  for (const appVersion of ['user@example.test', '/private/file', '01.2.0', '1.2', '1.2.0-beta', '1.2.0+id', '1.2.1000', '1.2.0\n', '', 123])
    assert.equal(parseIncident({ ...incident, appVersion }), null);
  for (const value of [null, [], { ...incident, path: '/private' }, { ...incident, source: 'karafun' }, { ...incident, track: 'name' },
    { ...incident, roomId: randomUUID() }, { ...incident, version: 2 }, { ...incident, platform: 'ios' }, { ...incident, category: 'raw exception' }])
    assert.equal(parseIncident(value), null);
  for (const text of [
    JSON.stringify(incident).replace('"version":1', '"version":1,"version":1'),
    JSON.stringify(incident).replace('"appVersion":"1.2.0"', '"appVersion":"1.2.0","appVers\\u0069on":"1.2.0"'),
    JSON.stringify(incident).replace('"category":"preparation"', '"category":"preparation","category":"manual"'),
    JSON.stringify(incident) + 'x', '[' + JSON.stringify(incident) + ']', '{"version":1,"nested":{}}', ' '.repeat(257),
  ]) assert.equal(parseIncidentJson(text), null);
});

test('diagnostic quotas are ephemeral, bounded, and reset independently of the relay', () => {
  let now = 0; const limits = new IncidentRateLimits(() => now);
  for (let i = 0; i < 6; i++) assert.equal(limits.take('192.0.2.1'), true);
  assert.equal(limits.take('192.0.2.1'), false);
  for (let i = 7; i < 120; i++) assert.equal(limits.take('192.0.2.' + i), true);
  assert.equal(limits.take('198.51.100.1'), false);
  now = 60_000; assert.equal(limits.take('192.0.2.1'), true);
  now = NaN; assert.equal(limits.take('192.0.2.1'), false);
});

test('private daily aggregate commits durable counts and stores only its five selected dimensions', posix, () => {
  const dir = directory(), file = join(dir, 'counts.sqlite');
  let counts: DailyIncidentCounts | undefined;
  try {
    counts = new DailyIncidentCounts(file, () => Date.UTC(2026, 11, 28, 23, 59));
    assert.equal(counts.record(incident), true); assert.equal(counts.record(incident), true);
    assert.equal(counts.record({ ...incident, category: 'manual' }), true);
    assert.deepEqual(rows(file).map(row => ({ ...row })), [
      { day: '2026-12-28', app_version: '1.2.0', platform: 'linux', category: 'manual', count: 1 },
      { day: '2026-12-28', app_version: '1.2.0', platform: 'linux', category: 'preparation', count: 2 },
    ]);
    assert.equal(statSync(file).mode & 0o777, 0o600);
    counts.close(); counts = new DailyIncidentCounts(file, () => Date.UTC(2026, 11, 28));
    assert.equal(counts.record(incident), true); assert.equal(rows(file)[1].count, 3);
    const db = new DatabaseSync(file, { readOnly: true });
    try {
      assert.deepEqual(db.prepare('PRAGMA table_info(incident_daily_counts)').all().map(row => row.name), ['day', 'app_version', 'platform', 'category', 'count']);
      assert.deepEqual(db.prepare("SELECT name FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%'").all().map(row => row.name), ['incident_daily_counts']);
    } finally { db.close(); }
    assert.ok(statSync(file).size <= 4 * 1024 * 1024);
  } finally { counts?.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('retention is thirty UTC calendar days and reopening prunes old counts without importing history', posix, () => {
  const dir = directory(), file = join(dir, 'counts.sqlite'); let now = Date.UTC(2026, 0, 1, 23, 59), counts: DailyIncidentCounts | undefined;
  try {
    counts = new DailyIncidentCounts(file, () => now); assert.equal(counts.record(incident), true);
    now = Date.UTC(2026, 0, 30); assert.equal(counts.record(incident), true); assert.equal(rows(file).length, 2);
    counts.close(); now = Date.UTC(2026, 0, 31);
    counts = new DailyIncidentCounts(file, () => now);
    assert.deepEqual(rows(file).map(row => row.day), ['2026-01-30']);
    assert.equal(counts.record(incident), true);
    assert.deepEqual(rows(file).map(row => row.day), ['2026-01-30', '2026-01-31']);
  } finally { counts?.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('version cardinality and counter bounds fail closed while existing permitted counters remain usable', posix, () => {
  const dir = directory(), file = join(dir, 'counts.sqlite'); let counts: DailyIncidentCounts | undefined, now = Date.UTC(2026, 0, 1);
  try {
    counts = new DailyIncidentCounts(file, () => now);
    for (let i = 0; i < 16; i++) assert.equal(counts.record({ ...incident, appVersion: `1.2.${i}` }), true);
    assert.equal(counts.record({ ...incident, appVersion: '1.2.16' }), false); assert.equal(rows(file).length, 16);
    assert.equal(counts.record(incident), true);
    const db = new DatabaseSync(file); db.exec("UPDATE incident_daily_counts SET count=2147483647 WHERE app_version='1.2.0'"); db.close();
    assert.equal(counts.record(incident), false); assert.equal(counts.record({ ...incident, category: 'manual' }), true);
    now = Date.UTC(2026, 1, 1);
    assert.equal(counts.record({ ...incident, appVersion: '1.3.0' }), true); assert.equal(rows(file).length, 1);
  } finally { counts?.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('optional configuration rejects unsafe paths and unrelated databases without modifying them', posix, () => {
  const dir = directory(), file = join(dir, 'unrelated.sqlite');
  try {
    const db = new DatabaseSync(file); db.exec('CREATE TABLE keep(value TEXT); INSERT INTO keep VALUES(\'fixture\')'); db.close(); chmodSync(file, 0o600);
    const before = readFileSync(file); let notices = 0;
    assert.equal(configureIncidentCounts({}, () => notices++), undefined); assert.equal(notices, 0);
    assert.equal(configureIncidentCounts({ TPV_QUEUE_INCIDENT_AGGREGATE_FILE: file }, () => notices++), undefined);
    assert.equal(notices, 1); assert.deepEqual(readFileSync(file), before);
    assert.equal(configureIncidentCounts({ TPV_QUEUE_INCIDENT_AGGREGATE_FILE: 'relative.sqlite' }), undefined);
    symlinkSync(file, join(dir, 'link.sqlite')); assert.equal(configureIncidentCounts({ TPV_QUEUE_INCIDENT_AGGREGATE_FILE: join(dir, 'link.sqlite') }), undefined);
    linkSync(file, join(dir, 'hard.sqlite')); assert.equal(configureIncidentCounts({ TPV_QUEUE_INCIDENT_AGGREGATE_FILE: join(dir, 'hard.sqlite') }), undefined);
    const large = join(dir, 'large.sqlite'); writeFileSync(large, '', { mode: 0o600 }); truncateSync(large, 4 * 1024 * 1024 + 1);
    assert.equal(configureIncidentCounts({ TPV_QUEUE_INCIDENT_AGGREGATE_FILE: large }), undefined);
    chmodSync(dir, 0o755); assert.equal(configureIncidentCounts({ TPV_QUEUE_INCIDENT_AGGREGATE_FILE: join(dir, 'new.sqlite') }), undefined);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a database failure rolls back, disables only diagnostics, and never claims accepted data', posix, () => {
  const dir = directory(), file = join(dir, 'counts.sqlite'); let counts: DailyIncidentCounts | undefined, lock: DatabaseSync | undefined, notices = 0;
  try {
    counts = new DailyIncidentCounts(file, () => Date.UTC(2026, 0, 1), () => notices++);
    lock = new DatabaseSync(file); lock.exec('BEGIN IMMEDIATE');
    assert.equal(counts.record(incident), false); assert.equal(notices, 1);
    lock.exec('ROLLBACK'); lock.close(); lock = undefined;
    assert.equal(counts.record(incident), false); assert.equal(notices, 1); assert.equal(rows(file).length, 0);
    counts.close(); counts = new DailyIncidentCounts(file, () => Date.UTC(2026, 0, 1));
    assert.equal(counts.record(incident), true);
  } finally { lock?.close(); counts?.close(); rmSync(dir, { recursive: true, force: true }); }
});

type CallOptions = { raw?: Buffer | string; headers?: Record<string, string>; method?: string; path?: string; declaredLength?: number };
async function httpFixture(run: (call: (options?: CallOptions) => Promise<Response>, seen: Incident[]) => Promise<void>, enabled = true, fail = false, supplied?: IncidentRecorder) {
  const db = new DatabaseSync(':memory:'), owner = randomUUID(), token = 'a'.repeat(43), seen: Incident[] = [];
  const recorder: IncidentRecorder = { async record(value) { if (fail) throw new Error('private storage path'); seen.push(value); return true; } };
  const service = await startQueueRelayService({ port: 0, publicOrigin: 'https://queue.example.test', trustProxy: true, bodyTimeoutMs: 100,
    owners: [{ id: owner, tokenSha256: createHash('sha256').update(token).digest('hex') }], broker: new RelayBroker(new RelayStore(db)),
    staticHandler: async () => false, ...(enabled ? { incidents: supplied ?? recorder } : {}), closeDependencies: () => db.close() });
  try {
    await run((options = {}) => new Promise((resolve, reject) => {
      const body = options.raw ?? JSON.stringify(incident);
      const req = request({ hostname: '127.0.0.1', port: service.port, path: options.path ?? INCIDENT_ROUTE, method: options.method ?? 'POST',
        headers: { Host: 'queue.example.test', 'X-TPV-Client-IP': '192.0.2.1', 'Content-Type': 'application/json',
          ...(options.declaredLength === undefined ? {} : { 'Content-Length': String(options.declaredLength) }), ...options.headers } }, response => {
        const chunks: Buffer[] = []; response.on('data', chunk => chunks.push(chunk)); response.once('error', reject);
        response.once('end', () => resolve(new Response(Buffer.concat(chunks).length ? Buffer.concat(chunks) : null,
          { status: response.statusCode, headers: Object.fromEntries(Object.entries(response.headers).filter((entry): entry is [string, string] => typeof entry[1] === 'string')) })));
      });
      req.once('error', reject); req.end(body);
    }), seen);
  } finally { await service.stop(); }
}

test('actual isolated HTTP accepts exactly204 empty and diagnostics is default-off', async () => {
  await httpFixture(async (call, seen) => {
    const response = await call(); assert.equal(response.status, 204); assert.equal(await response.text(), '');
    assert.equal(response.headers.get('content-type'), null); assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.deepEqual(seen, [incident]);
  });
  await httpFixture(async (call, seen) => {
    assert.equal((await call()).status, 404); assert.equal(seen.length, 0);
    assert.equal((await call({ path: '/healthz', method: 'GET', raw: '' })).status, 200);
  }, false);
});

test('actual HTTP validates fixed origin, credentials, exact DTO, duplicates, media type and body cap before writes', async () => {
  const cases: [CallOptions, number][] = [
    [{ headers: { Host: 'other.example.test' } }, 400], [{ headers: { Origin: 'https://other.example.test' } }, 403],
    [{ headers: { 'X-TPV-Client-IP': 'unknown' } }, 400], [{ headers: { Authorization: 'Bearer ' + 's'.repeat(43) } }, 400],
    [{ headers: { Cookie: 'session=fixture' } }, 400], [{ headers: { 'Content-Type': 'text/plain' } }, 415],
    [{ raw: JSON.stringify({ ...incident, song: 'private' }) }, 400], [{ raw: JSON.stringify({ ...incident, appVersion: '1.2.0-device' }) }, 400],
    [{ raw: JSON.stringify(incident).replace('"version":1', '"version":1,"version":1') }, 400],
    [{ raw: Buffer.from([0xff]) }, 400], [{ raw: 'x', declaredLength: 257 }, 413], [{ raw: '', declaredLength: 1 }, 408], [{ method: 'GET' }, 405],
  ];
  for (const [options, status] of cases) await httpFixture(async (call, seen) => {
    assert.equal((await call(options)).status, status); assert.equal(seen.length, 0);
    assert.equal((await call({ path: '/healthz', method: 'GET', raw: '' })).status, 200);
  });
});

test('actual esbuild bundle worker opens only private aggregates, and HTTP204 follows a committed transaction', posix, async () => {
  const dir = directory(), file = join(dir, 'counts.sqlite'), entry = join(dir, 'queue-relay.cjs');
  buildSync({ entryPoints: ['scripts/queue-relay.ts'], outfile: entry, bundle: true, platform: 'node', format: 'cjs', logLevel: 'silent' });
  let reporter = await configureIncidentReporter(entry, { TPV_QUEUE_INCIDENT_AGGREGATE_FILE: file });
  assert.ok(reporter, 'the actual single bundle initializes in worker mode without relay/MySQL environment');
  let lock: DatabaseSync | undefined;
  try {
    await httpFixture(async call => {
      assert.equal((await call()).status, 204); assert.equal(rows(file)[0].count, 1);
      lock = new DatabaseSync(file); lock.exec('BEGIN IMMEDIATE');
      assert.equal((await call()).status, 503); assert.equal(rows(file)[0].count, 1);
      assert.equal((await call({ path: '/healthz', method: 'GET', raw: '' })).status, 200);
      lock.exec('ROLLBACK'); lock.close(); lock = undefined;
      assert.equal((await call()).status, 503); assert.equal(rows(file)[0].count, 1);
    }, true, false, reporter);
    await reporter.close(); reporter = undefined;
    assert.equal(rows(file)[0].count, 1);
  } finally { lock?.close(); await reporter?.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('one fixed worker permits one write and rejects concurrent work without a backlog or retry', async () => {
  const entry = resolve('tests/relay/fixtures/incident-worker.cjs');
  let notices = 0;
  const reporter = await WorkerIncidentReporter.open(entry, resolve('slow.sqlite'), () => notices++);
  assert.ok(reporter);
  try {
    const first = reporter.record(incident);
    assert.equal(await reporter.record(incident), false);
    assert.equal(await first, true);
    assert.equal(await reporter.record(incident), true);
    assert.equal(notices, 0);
  } finally { await reporter.close(); }
});

test('worker init failure, termination and invalid acknowledgements disable only diagnostics', async () => {
  const entry = resolve('tests/relay/fixtures/incident-worker.cjs');
  assert.equal(await configureIncidentReporter(entry, {}), undefined);
  for (const mode of ['init-stall', 'init-exit', 'bad-ready']) {
    let notices = 0;
    assert.equal(await WorkerIncidentReporter.open(entry, resolve(mode + '.sqlite'), () => notices++, { initTimeoutMs: 200 }), undefined);
    assert.equal(notices, 1);
  }
  for (const mode of ['exit', 'bad-ack']) {
    let notices = 0;
    const reporter = await WorkerIncidentReporter.open(entry, resolve(mode + '.sqlite'), () => notices++);
    assert.ok(reporter);
    try {
      assert.equal(await reporter.record(incident), false); assert.equal(await reporter.record(incident), false);
      assert.equal(notices, 1);
    } finally { await reporter.close(); }
  }
});

test('a blocked aggregate worker cannot block health or legacy host operations and never yields204 on timeout', async () => {
  const entry = resolve('tests/relay/fixtures/incident-worker.cjs');
  const reporter = await WorkerIncidentReporter.open(entry, resolve('stall.sqlite'), () => {});
  assert.ok(reporter);
  try {
    await httpFixture(async call => {
      let settled = false;
      const pending = call().then(value => { settled = true; return value; });
      assert.equal((await call({ path: '/healthz', method: 'GET', raw: '' })).status, 200);
      const opened = await call({ path: '/v1/relay/host/open', raw: JSON.stringify({ slug: 'synthetic-worker-room', openId: randomUUID() }),
        headers: { Authorization: 'Bearer ' + 'a'.repeat(43) } });
      assert.equal(opened.status, 200); assert.equal(settled, false);
      const room = await opened.json(), identity = { roomId: room.roomId, generation: room.generation };
      const host = { Authorization: 'Bearer ' + 'a'.repeat(43) };
      const poll = call({ path: '/v1/relay/host/poll', raw: JSON.stringify(identity), headers: host });
      for (let i = 0; i < 100; i++) {
        const lookup = await call({ path: '/v1/relay/lookup/' + room.slug, method: 'GET', raw: '' });
        if ((await lookup.json()).online) break;
        await new Promise(resolve => setImmediate(resolve));
      }
      const guest = call({ path: `/v1/relay/rooms/${room.roomId}/${room.generation}/guest/admission`, raw: '{}',
        headers: { Origin: 'https://queue.example.test' } });
      const delivery = await (await poll).json(); assert.equal(delivery.requests.length, 1);
      assert.equal((await call({ path: '/v1/relay/host/reply', headers: host, raw: JSON.stringify({ ...identity, responses: [{
        requestId: delivery.requests[0].requestId, status: 200, body: { showId: 'synthetic-show', hostEpoch: 'synthetic-host', revision: 1 },
      }] }) })).status, 200);
      assert.equal((await guest).status, 200); assert.equal(settled, false);
      assert.equal((await call()).status, 503); // No second worker write is queued.
      assert.equal((await pending).status, 503);
      assert.equal((await call()).status, 503); // Timeout latches even if the worker later wakes.
      assert.equal((await call({ path: '/healthz', method: 'GET', raw: '' })).status, 200);
    }, true, false, reporter);
  } finally { await reporter.close(); }
});

test('malformed diagnostics and abusive traffic have independent quotas and storage errors leave queue health usable', async () => {
  await httpFixture(async (call, seen) => {
    for (let i = 0; i < 6; i++) assert.equal((await call({ raw: '{}' })).status, 400);
    assert.equal((await call()).status, 429); assert.equal(seen.length, 0);
    assert.equal((await call({ path: '/healthz', method: 'GET', raw: '' })).status, 200);
  });
  await httpFixture(async (call, seen) => {
    for (let i = 0; i < 120; i++) assert.equal((await call({ raw: '{}', headers: { 'X-TPV-Client-IP': `192.0.2.${i + 1}` } })).status, 400);
    assert.equal((await call({ headers: { 'X-TPV-Client-IP': '198.51.100.1' } })).status, 429); assert.equal(seen.length, 0);
    assert.equal((await call({ path: '/healthz', method: 'GET', raw: '' })).status, 200);
  });
  await httpFixture(async (call, seen) => {
    const response = await call(); assert.equal(response.status, 503); assert.deepEqual(await response.json(), { error: 'UNAVAILABLE' });
    assert.equal(seen.length, 0); assert.equal((await call({ path: '/healthz', method: 'GET', raw: '' })).status, 200);
  }, true, true);
});
