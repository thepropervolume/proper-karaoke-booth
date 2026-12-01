import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { localPresenceIdentity } from '../../src/main/internet-queue-client';
import { test } from 'node:test';
import { PresenceWriterExpired } from '../../src/main/local-show-presence';
import { createLocalPresenceTransport } from '../../src/main/local-show-presence-http';

const origin = 'https://queue.thepropervolume.com';
const now = Date.UTC(2026, 11, 1);
const expiresAt = now + 75_000;
const deviceProof = Buffer.alloc(32, 1).toString('base64url');
const ownerToken = Buffer.alloc(32, 2).toString('base64url');
const writer = { token: Buffer.alloc(32, 3).toString('base64url'), expiresAt };
const signal = new AbortController().signal;
const clock = () => now;
const automaticIdentity = async () => ({ deviceProof });

function json(value: unknown): Response {
  return new Response(JSON.stringify(value), { headers: { 'content-type': 'application/json' } });
}

type RequestExpectation = {
  path: string;
  body: Record<string, string>;
  authorization?: string;
  response: object;
};

function checkRequests(expected: RequestExpectation[]) {
  let requestIndex = 0;
  const fetcher: typeof fetch = async (input, init) => {
    const next = expected[requestIndex++];
    assert.ok(next, 'No other host or route may be contacted');
    assert.equal(String(input), origin + '/v1/presence/' + next.path);
    assert.equal(init?.method, 'POST');
    assert.equal(init?.redirect, 'error');
    assert.equal(init?.credentials, 'omit');
    assert.equal(init?.cache, 'no-store');
    assert.equal(init?.referrerPolicy, 'no-referrer');
    assert.ok(init?.signal instanceof AbortSignal);
    const headers = new Headers(init?.headers);
    assert.match(headers.get('content-type') ?? '', /^application\/json(?:;|$)/i);
    assert.equal(headers.get('authorization'), next.authorization ?? null);
    assert.equal(headers.has('cookie'), false);
    assert.equal(headers.has('x-tpv-room-discovery'), false);
    assert.deepEqual(JSON.parse(String(init?.body)), next.body);
    return json(next.response);
  };
  return { fetcher, verify: () => assert.equal(requestIndex, expected.length) };
}

test('automatic enrollment sends only the device proof and uses the writer after enrollment', async () => {
  const renewedExpiry = expiresAt + 10_000;
  const { fetcher, verify } = checkRequests([
    { path: 'enroll', body: { deviceProof }, response: writer },
    { path: 'heartbeat', body: {}, authorization: 'Bearer ' + writer.token, response: { ok: true, expiresAt: renewedExpiry } },
    { path: 'close', body: {}, authorization: 'Bearer ' + writer.token, response: { ok: true } },
  ]);
  const transport = createLocalPresenceTransport(automaticIdentity, fetcher, clock);

  const enrolled = await transport.enroll(signal);
  assert.deepEqual(enrolled, writer);
  assert.equal(await transport.heartbeat(enrolled, signal), renewedExpiry);
  assert.equal(await transport.close(enrolled, signal), undefined);
  verify();
});

test('managed enrollment sends the owner bearer only on the dedicated enrollment route', async () => {
  const { fetcher, verify } = checkRequests([
    { path: 'enroll', body: {}, authorization: 'Bearer ' + ownerToken, response: writer },
    { path: 'heartbeat', body: {}, authorization: 'Bearer ' + writer.token, response: { ok: true, expiresAt } },
    { path: 'close', body: {}, authorization: 'Bearer ' + writer.token, response: { ok: true } },
  ]);
  const transport = createLocalPresenceTransport(async () => ({ ownerToken }), fetcher, clock);

  const enrolled = await transport.enroll(signal);
  assert.deepEqual(enrolled, writer);
  assert.equal(await transport.heartbeat(enrolled, signal), expiresAt);
  await transport.close(enrolled, signal);
  verify();
});

test('malformed or mixed credentials fail locally before a request is sent', async () => {
  let calls = 0;
  const fetcher: typeof fetch = async () => {
    calls++;
    return json(writer);
  };
  for (const [label, identity] of [
    ['short device proof', { deviceProof: 'short' }],
    ['newline in owner credential', { ownerToken: ownerToken + '\n' }],
    ['mixed credentials', { ownerToken, deviceProof }],
    ['unexpected origin', { deviceProof, alternateOrigin: 'https://example.invalid' }],
  ] as const) {
    const transport = createLocalPresenceTransport(async () => identity, fetcher, clock);
    await assert.rejects(transport.enroll(signal), label);
  }
  const transport = createLocalPresenceTransport(automaticIdentity, fetcher, clock);
  const missingWriter = { expiresAt } as typeof writer;
  for (const malformedWriter of [{ ...writer, token: 'short' }, missingWriter]) {
    await assert.rejects(transport.heartbeat(malformedWriter, signal));
    await assert.rejects(transport.close(malformedWriter, signal));
  }
  assert.equal(calls, 0);
});

test('enrollment requires exactly a valid writer and a future safe-integer expiry', async () => {
  for (const [label, invalid] of [
    ['missing expiry', { token: writer.token }],
    ['malformed token', { ...writer, token: 'invalid' }],
    ['expired writer', { ...writer, expiresAt: now - 1 }],
    ['current time', { ...writer, expiresAt: now }],
    ['fractional expiry', { ...writer, expiresAt: expiresAt + 0.5 }],
    ['unsafe expiry', { ...writer, expiresAt: Number.MAX_SAFE_INTEGER + 1 }],
    ['string expiry', { ...writer, expiresAt: String(expiresAt) }],
    ['additional field', { ...writer, ownerToken }],
    ['array', [writer]],
    ['null', null],
  ] as const) {
    const transport = createLocalPresenceTransport(automaticIdentity, async () => json(invalid), clock);
    await assert.rejects(transport.enroll(signal), label);
  }
});

test('heartbeat and close require their exact JSON acknowledgments', async () => {
  for (const reply of [{ ok: false, expiresAt }, { ok: true }, { ok: true, expiresAt: now }, { ok: true, expiresAt, token: writer.token }]) {
    const transport = createLocalPresenceTransport(automaticIdentity, async () => json(reply), clock);
    await assert.rejects(transport.heartbeat(writer, signal));
  }
  for (const reply of [{}, { ok: false }, { ok: true, expiresAt }]) {
    const transport = createLocalPresenceTransport(automaticIdentity, async () => json(reply), clock);
    await assert.rejects(transport.close(writer, signal));
  }
});

test('replies must be bounded JSON and redirects fail without a replacement request', async () => {
  const validBody = JSON.stringify(writer);
  const responses = [
    ['malformed JSON', () => new Response('{', { headers: { 'content-type': 'application/json' } })],
    ['non-JSON content type', () => new Response(validBody, { headers: { 'content-type': 'text/html' } })],
    ['redirect', () => Response.redirect('https://example.invalid/', 307)],
    ['oversized body without content length', () => {
      const encoder = new TextEncoder();
      const body = new ReadableStream({
        start(controller) {
          controller.enqueue(encoder.encode(validBody));
          controller.enqueue(encoder.encode(' '.repeat(64 * 1024)));
          controller.close();
        },
      });
      return new Response(body, { headers: { 'content-type': 'application/json' } });
    }],
  ] as const;
  for (const [label, reply] of responses) {
    let calls = 0;
    const transport = createLocalPresenceTransport(automaticIdentity, async () => {
      calls++;
      return reply();
    }, clock);
    await assert.rejects(transport.enroll(signal), label);
    assert.equal(calls, 1);
  }
});

test('only writer authorization failures make a heartbeat require fresh enrollment', async () => {
  for (const status of [401, 403, 410, 404, 429, 503]) {
    let calls = 0;
    const transport = createLocalPresenceTransport(automaticIdentity, async () => {
      calls++;
      return new Response(null, { status });
    }, clock);
    const expired = [401, 403, 410].includes(status);
    await assert.rejects(transport.heartbeat(writer, signal), error =>
      error instanceof Error && (error instanceof PresenceWriterExpired) === expired, 'HTTP ' + status);
    assert.equal(calls, 1);
  }
});

test('aborting a pending receipt cancels the body reader', async () => {
  let bodyRead!: () => void;
  const reading = new Promise<void>(resolve => { bodyRead = resolve; });
  let cancelled = false;
  const body = new ReadableStream({
    pull() { bodyRead(); },
    cancel() { cancelled = true; },
  }, { highWaterMark: 0 });
  const abort = new AbortController();
  const transport = createLocalPresenceTransport(automaticIdentity, async () =>
    new Response(body, { headers: { 'content-type': 'application/json' } }), clock);

  const enrollment = transport.enroll(abort.signal);
  await reading;
  abort.abort();
  await assert.rejects(enrollment);
  assert.equal(cancelled, true);
});

test('a managed connection is reused exclusively and invalid configuration cannot fall back to a device proof', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'tpv-presence-identity-'));
  try {
    const connectionFile = join(folder, 'remote-queue-connection.json');
    let proofReads = 0;
    const loadProof = async () => { proofReads++; return deviceProof; };
    assert.deepEqual(await localPresenceIdentity(connectionFile, loadProof), { deviceProof });
    writeFileSync(connectionFile, JSON.stringify({ baseUrl: 'https://queue.thepropervolume.com', ownerToken }), { mode: 0o600 });
    assert.deepEqual(await localPresenceIdentity(connectionFile, loadProof), { ownerToken });
    writeFileSync(connectionFile, JSON.stringify({ baseUrl: 'https://invalid.test', ownerToken }), { mode: 0o600 });
    await assert.rejects(localPresenceIdentity(connectionFile, loadProof), /connection file could not be read or is invalid/);
    assert.equal(proofReads, 1);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});
