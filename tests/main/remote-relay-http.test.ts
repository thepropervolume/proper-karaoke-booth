import { strict as assert } from 'node:assert';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { request } from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createInitialState, type ShowState } from '../../src/domain';
import { DEFAULT_SETTINGS } from '../../src/domain/settings';
import { ROOM_RULES_ACCEPTED_HEADER, ROOM_RULES_CLIENT_HEADER, ROOM_RULES_VERSION } from '../../src/domain/room-rules';
import { startQuickTunnelLoopback } from '../../src/main/quick-tunnel-loopback';
import { RemoteRelayScope } from '../../src/main/remote-relay-scope';
import { createRelayGuestHandler } from '../../src/main/remote-relay-http';
import { createSingerStaticHandler } from '../../src/main/remote-static';
import { Store } from '../../src/main/store';
import { GUEST_REQUEST_ADJUSTMENTS_ALL_SOURCES_HEADER, GUEST_REQUEST_ADJUSTMENTS_HEADER } from '../../src/shared/track-adjustments';
import { ROOM_PROFILE_LINKS_HEADER } from '../../src/domain/room-profile-links';

const cert = readFileSync('tests/fixtures/tls/test-only.crt'), key = readFileSync('tests/fixtures/tls/test-only.key');
const origin = 'https://test-room.trycloudflare.com', host = new URL(origin).host;
const secret = () => randomBytes(32).toString('base64url');

test('real relay guest router enforces scope, origin, authorization and durable requests over loopback TLS', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'tpv-relay-http-'));
  mkdirSync(join(dir, '.vite')); mkdirSync(join(dir, 'src', 'remote'), { recursive: true }); mkdirSync(join(dir, 'assets'));
  writeFileSync(join(dir, '.vite', 'manifest.json'), JSON.stringify({ 'src/remote/index.html': { file: 'assets/singer.js' } }));
  writeFileSync(join(dir, 'src', 'remote', 'index.html'), '<!doctype html><script src="/assets/singer.js"></script>');
  writeFileSync(join(dir, 'assets', 'singer.js'), 'export {};');
  const store = new Store<ShowState>(':memory:');
  let state = createInitialState('show-00001', 'epoch-0001');
  state.versions.push({ id: 'version-clean', title: 'Song', artist: 'Artist', rating: 'clean' }); store.save(state);
  let allSourceAdjustments: true | undefined;
  const queue = store.openRemoteQueue(() => ({ ...DEFAULT_SETTINGS, boothName: '  Example DJ  ',
    requestAdjustmentsAllSources: allSourceAdjustments }), value => { state = value; });
  const lanInvite = queue.createInvitation(60000), lan = queue.join(lanInvite, 'lan-join-0001', secret(), 'Lan Singer', 0);
  let guestUpdates = 0, missingUpdates = 0;
  const relay = new RemoteRelayScope(queue, { guests: () => { guestUpdates++; }, missing: () => { missingUpdates++; } });
  const invite = relay.createInvitation(60000), resume = secret();
  const gate = await startQuickTunnelLoopback({ cert, key, ca: cert, handler: createRelayGuestHandler(relay, createSingerStaticHandler(dir)), onError: () => {} });
  gate.bindOrigin(origin);
  const call = (path: string, input?: unknown, headers: Record<string, string> = {}) => new Promise<{ status: number; text: string }>((resolve, reject) => {
    const data = input === undefined ? '' : JSON.stringify(input);
    const req = request({ host: '127.0.0.1', port: gate.port, servername: 'localhost', ca: cert, agent: false,
      method: input === undefined ? 'GET' : 'POST', path,
      headers: { host, ...(input === undefined ? {} : { origin, 'content-type': 'application/json', 'content-length': Buffer.byteLength(data) }), ...headers } }, res => {
      const chunks: Buffer[] = []; res.on('data', chunk => chunks.push(chunk));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, text: Buffer.concat(chunks).toString('utf8') }));
    });
    req.on('error', reject); req.end(data);
  });
  try {
    assert.equal((await call('/singer/')).status, 200);
    assert.equal((await call('/assets/singer.js')).status, 200);
    const before = state.revision;
    assert.equal((await call('/api/v1/admission', { invitation: invite }, { host: 'evil.example' })).status, 403);
    assert.equal((await call('/api/v1/admission', { invitation: invite }, { origin: 'https://evil.example' })).status, 403);
    assert.equal((await call('/api/v1/admission', { invitation: invite }, { 'content-type': 'text/plain' })).status, 400);
    assert.equal((await call('/api/v1/admission', { invitation: lanInvite })).status, 400);
    assert.equal((await call('/api/v1/snapshot', {})).status, 400);
    assert.equal((await call('/api/v1/snapshot', {}, { authorization: `Bearer ${lan.session}` })).status, 400);
    const conflict = await call('/api/v1/join', { invitation: invite, joinId: 'relay-join-0001', resumeSecret: resume, name: 'Relay Singer', expectedRevision: 0 });
    assert.equal(conflict.status, 409); assert.deepEqual(JSON.parse(conflict.text), { error: 'REVISION_CONFLICT' });
    const oversized = await new Promise<number>(resolve => {
      const req = request({ host: '127.0.0.1', port: gate.port, servername: 'localhost', ca: cert, agent: false, method: 'POST', path: '/api/v1/admission',
        headers: { host, origin, 'content-type': 'application/json', 'transfer-encoding': 'chunked' } }, res => { res.resume(); res.on('end', () => resolve(res.statusCode ?? 0)); });
      req.on('error', () => resolve(0)); req.write('x'.repeat(8193)); req.end();
    });
    assert.ok(oversized === 413 || oversized === 0, 'oversized chunked bodies must be rejected or disconnected');
    assert.equal(state.revision, before); assert.equal(guestUpdates, 0); assert.equal(store.missingSongRequests().length, 0);
    assert.equal((await call('/api/v1/admission', { invitation: invite })).status, 200);
    const joined = await call('/api/v1/join', { invitation: invite, joinId: 'relay-join-0001', resumeSecret: resume, name: 'Relay Singer', expectedRevision: state.revision });
    assert.equal(joined.status, 200); assert.equal(guestUpdates, 1);
    const session = (JSON.parse(joined.text) as { session: string }).session, auth = { authorization: `Bearer ${session}` };
    assert.throws(() => queue.snapshot(session));
    const legacy = JSON.parse((await call('/api/v1/snapshot', {}, auth)).text);
    assert.equal(legacy.requestAdjustments, undefined);
    assert.equal(legacy.roomBrand, undefined);
    const branded = JSON.parse((await call('/api/v1/snapshot', {}, { ...auth, [ROOM_PROFILE_LINKS_HEADER]: '1' })).text);
    assert.equal(branded.roomBrand, 'Example DJ');
    assert.equal(branded.profileLinks, undefined);
    const snap = JSON.parse((await call('/api/v1/snapshot', {}, { ...auth, [GUEST_REQUEST_ADJUSTMENTS_HEADER]: '1' })).text);
    assert.equal(snap.requestAdjustments, true);
    assert.equal(snap.requestAdjustmentsAllSources, undefined);
    const adjustmentHeaders = { ...auth, [GUEST_REQUEST_ADJUSTMENTS_HEADER]: '1', [GUEST_REQUEST_ADJUSTMENTS_ALL_SOURCES_HEADER]: '1' };
    const requestSnapshot = async (headers: Record<string, string>) => {
      const result = await call('/api/v1/snapshot', {}, headers);
      assert.equal(result.status, 200);
      return JSON.parse(result.text);
    };
    assert.equal((await requestSnapshot(adjustmentHeaders)).requestAdjustmentsAllSources, undefined);
    allSourceAdjustments = true;
    assert.equal((await requestSnapshot(adjustmentHeaders)).requestAdjustmentsAllSources, true);
    assert.equal((await requestSnapshot({ ...auth, [GUEST_REQUEST_ADJUSTMENTS_HEADER]: '1' })).requestAdjustmentsAllSources, undefined);
    assert.equal((await requestSnapshot({ ...auth, [GUEST_REQUEST_ADJUSTMENTS_ALL_SOURCES_HEADER]: '1' })).requestAdjustmentsAllSources, undefined);
    const song = { commandId: 'relay-command-1', showId: snap.showId, hostEpoch: snap.hostEpoch, expectedRevision: snap.revision,
      versionId: 'version-clean', adjustments: { key: 2, tempo: 95 } };
    assert.equal(JSON.parse((await call('/api/v1/request', { command: song }, auth)).text).code, 'ROOM_RULES_REQUIRED');
    const rulesHeaders = { ...auth, [ROOM_RULES_CLIENT_HEADER]: '1' };
    assert.deepEqual(JSON.parse((await call('/api/v1/snapshot', {}, rulesHeaders)).text).roomRules,
      { version: ROOM_RULES_VERSION, acceptedAt: null });
    const accepted = await call('/api/v1/snapshot', {}, { ...rulesHeaders, [ROOM_RULES_ACCEPTED_HEADER]: ROOM_RULES_VERSION });
    assert.equal(JSON.parse(accepted.text).roomRules.version, ROOM_RULES_VERSION);
    assert.equal(typeof JSON.parse(accepted.text).roomRules.acceptedAt, 'number');
    assert.equal((await call('/api/v1/request', { command: song }, auth)).status, 200);
    assert.equal(state.requests.length, 1);
    assert.deepEqual(state.requests[0].adjustments, { key: 2, tempo: 95 });
    const missing = { commandId: 'relay-missing-1', title: 'Another Song', artist: 'Artist' };
    assert.equal((await call('/api/v1/missing-request', { command: missing }, auth)).status, 200);
    assert.equal((await call('/api/v1/missing-request', { command: missing }, auth)).status, 200);
    assert.equal(store.missingSongRequests().length, 1); assert.equal(missingUpdates, 2);
    assert.equal((await call('/api/v1/missing-request', { command: { ...missing, singer: 'Lan Singer' } }, auth)).status, 400);
    const joinedPartner = await call('/api/v1/join', { invitation: invite, joinId: 'relay-join-0002', resumeSecret: secret(),
      name: 'Example partner', expectedRevision: state.revision });
    assert.equal(joinedPartner.status, 200);
    const { singerId } = JSON.parse(joinedPartner.text) as { singerId: string };
    const block = { commandId: 'relay-block-0001', showId: snap.showId, hostEpoch: snap.hostEpoch, action: 'block', singerId };
    assert.equal((await call('/api/v1/moderation', { command: block })).status, 400);
    assert.equal((await call('/api/v1/moderation', { command: block }, { authorization: `Bearer ${lan.session}` })).status, 400);
    const blocked = await call('/api/v1/moderation', { command: block }, auth);
    assert.equal(blocked.status, 200);
    assert.deepEqual(JSON.parse(blocked.text).view.blocked, [{ id: singerId, name: 'Example partner' }]);
    relay.close();
    assert.equal((await call('/api/v1/snapshot', {}, auth)).status, 400);
    assert.equal(queue.snapshot(lan.session).singerName, 'Lan Singer');
  } finally { relay.close(); await gate.close(); store.close(); rmSync(dir, { recursive: true, force: true }); }
});
