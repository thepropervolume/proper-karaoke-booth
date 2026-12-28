import { strict as assert } from 'node:assert';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { chmodSync, chownSync, mkdtempSync, rmSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { createInitialState, type ShowState } from '../../src/domain';
import { parseRoomModerationReply, ROOM_MODERATION_HOST_HEADER } from '../../src/domain/room-moderation';
import { ROOM_RULES_HOST_HEADER, ROOM_RULES_VERSION, type GuestRoomRules } from '../../src/domain/room-rules';
import { DEFAULT_SETTINGS } from '../../src/domain/settings';
import { dispatchInternetGuestCall, dispatchInternetGuestCallAsync, InternetQueueClient, type InternetGuestCall, type InternetGuestReply } from '../../src/main/internet-queue-client';
import { RemoteAuthorityCoordinator } from '../../src/main/remote-authority-coordinator';
import type { RemoteApplause } from '../../src/main/remote-queue';
import { RemoteRelayScope } from '../../src/main/remote-relay-scope';
import { Store } from '../../src/main/store';
import { INTERNET_QUEUE_ORIGIN } from '../../src/remote/internet-session-control';
import { MobileHostAccess } from '../../src/relay/mobile-access';
import { RelayBroker } from '../../src/relay/broker';
import { RelayError, RelayStore } from '../../src/relay/store';

const token = () => randomBytes(32).toString('base64url');
const response = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });
const pause = () => new Promise<void>(resolve => setTimeout(resolve, 5));
async function until(check: () => boolean) { const deadline = Date.now() + 3000; while (!check()) { if (Date.now() >= deadline) throw new Error('Test deadline exceeded.'); await pause(); } }
function show(onApplause?: RemoteApplause) {
  const store = new Store<ShowState>(':memory:'); let state = createInitialState('show-00001', 'epoch-0001');
  state.versions.push({ id: 'version-clean', title: 'Popular', artist: 'Nada Surf', rating: 'clean' }); store.save(state);
  const coordinator = new RemoteAuthorityCoordinator(store, () => DEFAULT_SETTINGS, value => { state = value; }, onApplause);
  return { store, coordinator, state: () => state };
}

test('internet dispatch injects private admission, enforces room rules, and preserves receipts', async () => {
  const f = show();
  try {
    const scope = new RemoteRelayScope(f.coordinator.getAuthority()), invitation = scope.createInvitation(60000);
    const send = (operation: string, payload: unknown, session?: string) => dispatchInternetGuestCall(scope.authority, { requestId: randomUUID(), operation, payload, ...(session ? { session } : {}) }, () => invitation);
    const admission = send('admission', {});
    assert.equal(admission.status, 200);
    assert.deepEqual(admission.body, { showId: 'show-00001', hostEpoch: 'epoch-0001', revision: 0, singerIdentity: true });
    assert.equal(send('admission', { invitation: token() }).status, 400);
    const resumeSecret = token();
    const joined = send('join', { joinId: randomUUID(), resumeSecret, name: 'Sam', expectedRevision: 0 });
    assert.equal(joined.status, 200);
    const guest = joined.body as { session: string; singerId: string };
    assert.equal(send('join', { joinId: randomUUID(), resumeSecret: token(), name: 'Other', expectedRevision: 0 }).status, 409);
    assert.deepEqual((send('catalog', {offset: 0, limit: 50, query: 'nada popular'}, guest.session).body as {items: {id:string}[]}).items.map(song => song.id), ['version-clean']);
    assert.deepEqual((send('catalog', {offset: 0, limit: 50, query: 'not found'}, guest.session).body as {items: {id:string}[]}).items, []);
    assert.equal(send('catalog', {offset: 0, limit: 50, query: 'x'.repeat(201)}, guest.session).status, 400);
    const snapshot = send('snapshot', {}, guest.session).body as { showId: string; hostEpoch: string; revision: number };
    const command = { commandId: randomUUID(), showId: snapshot.showId, hostEpoch: snapshot.hostEpoch, expectedRevision: snapshot.revision, versionId: 'version-clean' };
    assert.equal(Object.hasOwn(snapshot, 'roomRules'), false);
    const refused = { ok: false, code: 'ROOM_RULES_REQUIRED', message: 'Accept the current room rules to share in this room.', revision: snapshot.revision };
    assert.deepEqual(send('request', { command }, guest.session).body, refused);
    assert.deepEqual(send('missing-request', { command: { commandId: randomUUID(), title: 'New song', artist: 'Artist' } }, guest.session).body, refused);
    assert.deepEqual(send('song-offers', { command: { ...command, action: 'offer', targetId: randomUUID() } }, guest.session).body, refused);
    assert.deepEqual((await dispatchInternetGuestCallAsync(scope.authority, { requestId: randomUUID(), operation: 'photo',
      session: guest.session, payload: { command: { ...command, dataUrl: 'data:image/jpeg;base64,/9j/3w==' } } }, () => invitation)).body, refused);
    assert.equal(f.state().requests.length, 0);
    assert.equal(send('snapshot', { roomRulesVersion: ROOM_RULES_VERSION }, guest.session).status, 400);
    assert.equal(send('snapshot', { roomRules: true, roomRulesVersion: ROOM_RULES_VERSION }, token()).status, 400);
    const versionState = { version: ROOM_RULES_VERSION, acceptedAt: null };
    assert.deepEqual((send('snapshot', { roomRules: true }, guest.session).body as { roomRules: GuestRoomRules }).roomRules, versionState);
    assert.deepEqual((send('snapshot', { roomRules: true, roomRulesVersion: '2025-01-01' }, guest.session).body as { roomRules: GuestRoomRules }).roomRules, versionState);
    const accepted = (send('snapshot', { roomRules: true, roomRulesVersion: ROOM_RULES_VERSION }, guest.session).body as { roomRules: GuestRoomRules }).roomRules;
    assert.equal(accepted.version, ROOM_RULES_VERSION);
    assert.equal(typeof accepted.acceptedAt, 'number');
    assert.deepEqual((send('snapshot', { roomRules: true, roomRulesVersion: ROOM_RULES_VERSION }, guest.session).body as { roomRules: GuestRoomRules }).roomRules, accepted);
    const resumed = send('resume', { resumeSecret }).body as typeof guest;
    assert.equal(resumed.singerId, guest.singerId);
    assert.deepEqual((send('snapshot', { roomRules: true }, resumed.session).body as { roomRules: GuestRoomRules }).roomRules, accepted);
    assert.equal(send('request', { command }, guest.session).status, 200);
    assert.deepEqual(send('request', { command }, guest.session).body, send('outcome', { commandId: command.commandId }, guest.session).body);
    assert.equal(f.state().requests.length, 1);
    for (const [operation, payload] of [['host-command', { command: { type: 'play' } }], ['snapshot', { path: '/etc/passwd' }], ['request', { command, singerId: 'other' }], ['catalog', { offset: 0, limit: 50, url: 'https://evil.test' }]])
      assert.equal(send(operation as string, payload, guest.session).status, 400);
    assert.equal(send('snapshot', {}).status, 400);
    assert.doesNotMatch(JSON.stringify(send('snapshot', {}, token())), /sqlite|path|token|stack/);
    scope.close();
    assert.equal(send('snapshot', {}, guest.session).status, 400);
  } finally { f.store.close(); }
});

test('upgraded relay guests receive singer-name conflicts and older relays get a reusable revision conflict', () => {
  const f = show();
  try {
    const scope = new RemoteRelayScope(f.coordinator.getAuthority()), invitation = scope.createInvitation(60_000);
    const send = (name: string, identity: Record<string, unknown> = {}) => dispatchInternetGuestCall(scope.authority, {
      requestId: randomUUID(), operation: 'join',
      payload: { joinId: randomUUID(), resumeSecret: token(), name, expectedRevision: f.state().revision, ...identity },
    }, () => invitation);
    assert.equal(send('Account Singer', { singerIdentity: true, accountKey: 'a'.repeat(64) }).status, 200);
    const modern = send('account singer', { singerIdentity: true, deviceProof: token() });
    assert.equal(modern.status, 409);
    assert.deepEqual(modern.body, { error: 'NAME_TAKEN' });
    const legacy = send('account singer');
    assert.equal(legacy.status, 409);
    assert.deepEqual(legacy.body, { error: 'REVISION_CONFLICT' });
  } finally { f.store.close(); }
});

test('internet dispatch authorizes moderation against the admitted room and commits reports before replying', () => {
  const fixture = show();
  try {
    const queue = fixture.coordinator.getAuthority();
    const room = new RemoteRelayScope(queue);
    const invitation = room.createInvitation(60_000);
    const call = (operation: string, payload: unknown, session?: string) => dispatchInternetGuestCall(room.authority,
      { requestId: randomUUID(), operation, payload, ...(session ? { session } : {}) }, () => invitation);
    const joinRoom = (name: string) => {
      const joined = call('join', { joinId: randomUUID(), resumeSecret: token(), name, expectedRevision: fixture.state().revision });
      assert.equal(joined.status, 200);
      return joined.body as { session: string; singerId: string };
    };
    const sender = joinRoom('Example singer'), target = joinRoom('Example duet partner');
    const { showId, hostEpoch } = fixture.state();
    const command = { commandId: randomUUID(), showId, hostEpoch, action: 'report',
      target: { kind: 'singer', id: target.singerId }, reason: 'harassment' };
    assert.equal(call('moderation', { command }).status, 400);
    const report = call('moderation', { command }, sender.session);
    assert.equal(report.status, 200);
    const receipt = parseRoomModerationReply(report.body)?.receipt;
    assert.ok(receipt);
    assert.equal(parseRoomModerationReply(call('moderation', { command }, sender.session).body)?.receipt?.id, receipt.id);
    const reports = queue.listModerationReports();
    assert.equal(reports.length, 1);
    assert.equal(reports[0].id, receipt.id);
    assert.equal(reports[0].reporterName, 'Example singer');
    assert.equal(parseRoomModerationReply(call('moderation', {}, target.session).body)?.receipt, undefined);

    const second = new RemoteRelayScope(queue);
    assert.equal(dispatchInternetGuestCall(second.authority, { requestId: randomUUID(), operation: 'moderation',
      payload: {}, session: sender.session }, () => second.createInvitation(60_000)).status, 400);
    second.close();
    room.close();
    assert.equal(call('moderation', {}, sender.session).status, 400);
  } finally { fixture.store.close(); }
});

class RelayFixture {
  readonly roomId = randomUUID();
  generation = randomUUID();
  opens: { slug: string; openId: string }[] = [];
  replies: { roomId: string; generation: string; responses: InternetGuestReply[] }[] = [];
  closes: unknown[] = [];
  screens: Record<string, any>[] = [];
  screenUnavailable = false;
  openStatus = 200;
  screenViewerOrigin: string | undefined;
  pending: { resolve: (value: Response) => void; reject: (reason: Error) => void; generation: string } | undefined;
  replyFailures = 0;
  lateReplyConflict = false;
  expiredReplyId?: string;
  rejectReplies = false;
  ignorePollAbort = false;
  loseCloseAcknowledgement = false;
  alreadyEnded = false;
  closeStatus?: (authorization: string) => number | undefined;
  readonly fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(String(input));
    assert.equal(url.origin, INTERNET_QUEUE_ORIGIN); assert.equal(init?.redirect, 'error'); assert.equal(init?.credentials, 'omit');
    assert.match((init?.headers as Record<string, string>).Authorization, /^Bearer /);
    assert.equal(new Headers(init?.headers).get(ROOM_MODERATION_HOST_HEADER), url.pathname === '/v1/relay/host/poll' ? '1' : null);
    assert.equal(new Headers(init?.headers).get(ROOM_RULES_HOST_HEADER), url.pathname === '/v1/relay/host/poll' ? '1' : null);
    const body = JSON.parse(init!.body as string) as Record<string, any>;
    switch (url.pathname) {
      case '/v1/relay/host/open': {
        if (this.openStatus !== 200) return response({ error: 'open rejected' }, this.openStatus);
        const previous = this.opens.find(item => item.openId === body.openId);
        if (!previous && this.opens.length) this.generation = randomUUID();
        if (!previous) this.opens.push(body as { slug: string; openId: string });
        return response({ roomId: this.roomId, generation: this.generation, slug: body.slug, publicUrl: `${INTERNET_QUEUE_ORIGIN}/${body.slug}`, expiresAt: Date.now() + 3600000, pollAfterMs: 0 });
      }
      case '/v1/relay/host/poll':
        if (this.ignorePollAbort) return await new Promise<Response>(() => {});
        return await new Promise<Response>((resolve, reject) => {
        assert.equal(this.pending, undefined, 'only one poll can be outstanding');
        const pending = { resolve: (value: Response) => { init!.signal?.removeEventListener('abort', abort); this.pending = undefined; resolve(value); }, reject, generation: body.generation as string };
        const abort = () => { if (this.pending === pending) this.pending = undefined; reject(new Error('aborted')); };
        this.pending = pending;
        init?.signal?.addEventListener('abort', abort, { once: true });
        if (init?.signal?.aborted) abort();
      });
      case '/v1/relay/host/reply':
        this.replies.push(body as { roomId: string; generation: string; responses: InternetGuestReply[] });
        if (this.rejectReplies) return response({ error: 'invalid-reply' }, 400);
        if (this.lateReplyConflict) { this.lateReplyConflict = false; return response({ error: 'unknown-reply' }, 409); }
        if (body.responses.some((reply: InternetGuestReply) => reply.requestId === this.expiredReplyId))
          return response({ error: 'reply-not-pending' }, 409);
        if (this.replyFailures-- > 0) throw new Error('lost acknowledgement');
        return response({ ok: true });
      case '/v1/relay/host/screen':
        this.screens.push(body); return this.screenUnavailable ? response({ error: 'NOT_FOUND' }, 404) : response({ ok: true, ...(body.action === 'start' && this.screenViewerOrigin ? { viewerOrigin: this.screenViewerOrigin } : {}) });
      case '/v1/relay/host/close':
        this.closes.push(body);
        const closeStatus = this.closeStatus?.(new Headers(init?.headers).get('Authorization') ?? '');
        if (closeStatus !== undefined) return response({ error: 'close rejected' }, closeStatus);
        if (this.alreadyEnded) return response({ error: 'room-ended' }, 410);
        if (this.loseCloseAcknowledgement) { this.loseCloseAcknowledgement = false; this.alreadyEnded = true; throw new Error('lost close acknowledgement'); }
        return response({ ok: true });
      default: throw new Error('Unexpected endpoint.');
    }
  };
  async deliver(requests: InternetGuestCall[]): Promise<InternetGuestReply[]> {
    await until(() => !!this.pending); const count = this.replies.length;
    this.pending!.resolve(response({ roomId: this.roomId, generation: this.pending!.generation, requests }));
    await until(() => this.replies.length > count);
    return this.replies.at(-1)!.responses;
  }
}
function clientFixture(screenFrame?: () => Buffer | null, device?: {
  proof: string; legacy?: boolean; requests: unknown[]; issue?: (deviceProof?: string) => Response
}) {
  const f = show(), relay = new RelayFixture(), directory = mkdtempSync(join(tmpdir(), 'tpv-internet-client-'));
  const configurationFile = join(directory, 'connection.json'), owner = token();
  writeFileSync(configurationFile, JSON.stringify({ baseUrl: INTERNET_QUEUE_ORIGIN, ownerToken: owner }), { mode: 0o600 });
  let copied = '';
  const fetcher: typeof fetch = async (input, init) => {
    if (new URL(String(input)).pathname !== '/v1/mobile/hosts') return relay.fetch(input, init);
    if (!device) throw new Error('Unexpected managed room access call');
    const headers = new Headers(init?.headers);
    assert.equal(headers.get('Origin'), INTERNET_QUEUE_ORIGIN);
    assert.equal(headers.has('Authorization'), false);
    const payload = JSON.parse(String(init?.body));
    device.requests.push(payload);
    if (device.legacy && payload.deviceProof) return response({ error: 'INVALID_REQUEST' }, 400);
    return device.issue?.(payload.deviceProof) ?? response({ token: owner, expiresAt: Date.now() + 3600_000 });
  };
  const client = new InternetQueueClient({ coordinator: f.coordinator, configurationFile, fetch: fetcher, reconnectDelayMs: 0, screenFrame,
    ...(device ? { deviceProof: async () => device.proof } : {}), writeClipboard: value => { copied = value; } });
  return { ...f, relay, client, configurationFile, owner, copied: () => copied, async dispose() {
    await client.stop(); f.store.close();
    assert.ok(resolve(directory).startsWith(resolve(tmpdir()) + sep)); rmSync(directory, { recursive: true, force: true });
  } };
}

test('missing operator profiles acquire scoped access, with an old-relay fallback', async () => {
  for (const legacy of [false, true]) {
    const device = { proof: token(), legacy, requests: [] as unknown[] };
    const f = clientFixture(undefined, device);
    try {
      assert.equal(await f.client.start({ slug: 'configured-room' }), 'configured-room');
      assert.deepEqual(device.requests, [], 'An explicit private profile retains precedence.');
      await f.client.stop();
      unlinkSync(f.configurationFile);
      await f.client.start({ slug: 'managed-room' });
      await until(() => f.relay.pending !== undefined);
      assert.equal(f.client.status().joinUrl, INTERNET_QUEUE_ORIGIN + '/managed-room');
      await f.client.stop();
      await f.client.start({ slug: 'managed-room' });
      assert.deepEqual(device.requests, [{ deviceProof: device.proof }, ...(legacy ? [{}] : [])]);
      assert.doesNotMatch(JSON.stringify(f.client.status()), new RegExp(device.proof));
    } finally { await f.dispose(); }
  }
});

test('End Session recovers an expired managed credential without reopening or substituting the room', async t => {
  let now = Date.now(), expiry = 0, renewalStatus = 404;
  t.mock.method(Date, 'now', () => now);
  const access = new MobileHostAccess(() => now);
  const originalProof = token();
  let originalOwner: string | undefined;
  const device = { proof: originalProof, requests: [] as unknown[], issue: (proof?: string) => {
    if (expiry && renewalStatus !== 200) return response({ error: 'NOT_FOUND' }, renewalStatus);
    const issued = access.issue(proof);
    originalOwner ??= access.authenticate(issued.token);
    expiry = issued.expiresAt;
    return response(issued);
  } };
  const f = clientFixture(undefined, device);
  const closeTokens: string[] = [];
  f.relay.closeStatus = authorization => {
    const accessToken = authorization.replace(/^Bearer /, '');
    closeTokens.push(accessToken);
    const owner = access.authenticate(accessToken);
    return owner && owner === originalOwner ? 410 : 401;
  };
  try {
    unlinkSync(f.configurationFile);
    assert.equal(await f.client.start({ slug: 'known-managed-room' }), 'known-managed-room');
    now = expiry + 1;
    // Replacing the profile file or changing the proof getter must not redirect
    // cleanup to a different owner than the one used to open the room.
    device.proof = token();
    writeFileSync(f.configurationFile, JSON.stringify({ baseUrl: INTERNET_QUEUE_ORIGIN, ownerToken: token() }), { mode: 0o600 });
    await assert.rejects(f.client.stop(), /cleanup is incomplete/);
    assert.deepEqual(device.requests, [{ deviceProof: originalProof }, { deviceProof: originalProof }]);
    assert.equal(f.client.needsShutdownWait(), true, 'A 404 from the registration route does not confirm closure.');
    renewalStatus = 200;
    await f.client.stop();
    assert.equal(f.client.needsShutdownWait(), false);
    assert.equal(f.client.status().state, 'stopped');
    assert.deepEqual(device.requests, Array(3).fill({ deviceProof: originalProof }));
    assert.equal(f.relay.opens.length, 1);
    assert.deepEqual(f.relay.closes, Array(3).fill({ roomId: f.relay.roomId, generation: f.relay.generation }));
    assert.equal(closeTokens[0], closeTokens[1]);
    assert.notEqual(closeTokens[0], closeTokens[2]);
  } finally { f.relay.closeStatus = undefined; await f.dispose(); }
});

test('End Session never replaces a provisioned, anonymous, or still-current credential on 401', async t => {
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  for (const kind of ['provisioned', 'anonymous', 'current'] as const) {
    const device = { proof: token(), legacy: kind === 'anonymous', requests: [] as unknown[] };
    const f = clientFixture(undefined, device);
    f.relay.closeStatus = () => 401;
    try {
      if (kind !== 'provisioned') unlinkSync(f.configurationFile);
      assert.equal(await f.client.start({ slug: 'test-' + kind }), 'test-' + kind);
      if (kind !== 'current') now += 12 * 3600_000;
      const registrationCount = device.requests.length;
      await assert.rejects(f.client.stop(), /cleanup is incomplete/);
      assert.equal(f.client.status().state, 'failed');
      assert.equal(f.client.needsShutdownWait(), true);
      assert.equal(device.requests.length, registrationCount);
      assert.equal(f.relay.opens.length, 1);
      assert.equal(f.relay.closes.length, 1);
    } finally { f.relay.closeStatus = undefined; await f.dispose(); }
  }
});

test('screen sharing is explicit, private to each stream and stopped with its room', async () => {
  let captures = 0;
  const f = clientFixture(() => { captures++; return Buffer.from([0xff, 0xd8, 0xff, 0xd9]); });
  try {
    await f.client.start({ slug: 'private-screen' });
    assert.equal(f.client.screenSharing, false); assert.equal(captures, 0); assert.equal(f.relay.screens.length, 0);
    await f.client.startScreen();
    await until(() => f.relay.screens.some(item => item.action === 'frame'));
    const link = f.client.status().screenUrl!, url = new URL(link), secret = url.hash.slice(1);
    assert.equal(url.pathname, '/private-screen/screen'); assert.match(secret, /^[A-Za-z0-9_-]{43}$/);
    const started = f.relay.screens.find(item => item.action === 'start')!;
    assert.equal(started.viewerDigest, createHash('sha256').update(secret).digest('hex'));
    assert.ok(!JSON.stringify(f.relay.screens).includes(secret));
    f.client.copyScreenLink(); assert.equal(f.copied(), link);
    await f.client.stopScreen();
    assert.equal(f.client.screenSharing, false); assert.equal(f.client.status().screenUrl, null);
    assert.ok(f.relay.screens.some(item => item.action === 'stop' && item.streamId === started.streamId));
    await f.client.startScreen(); assert.notEqual(f.client.status().screenUrl, link);
    await f.client.stop(); assert.equal(f.client.screenSharing, false);
    assert.equal(f.relay.screens.filter(item => item.action === 'stop').length, 2);
  } finally { await f.dispose(); }
});

test('an older relay reports screen sharing unavailable without exposing a link', async () => {
  const f = clientFixture(() => Buffer.from([0xff, 0xd8, 0xff, 0xd9]));
  try {
    await f.client.start({ slug: 'old-relay' }); f.relay.screenUnavailable = true;
    await assert.rejects(f.client.startScreen(), /relay may need an update/i);
    assert.equal(f.client.screenSharing, false); assert.equal(f.client.status().screenUrl, null);
    assert.equal(f.client.status().state, 'online');
  } finally { await f.dispose(); }
});

test('only the explicitly supported booth origin may replace the existing queue screen link', async () => {
  const f = clientFixture(() => Buffer.from([0xff, 0xd8, 0xff, 0xd9]));
  try {
    await f.client.start({ slug: 'viewer-origin' });
    f.relay.screenViewerOrigin = 'https://evil.example.test';
    await assert.rejects(f.client.startScreen()); assert.equal(f.client.status().screenUrl, null);
    f.relay.screenViewerOrigin = 'https://booth.thepropervolume.com';
    await f.client.startScreen(); assert.equal(new URL(f.client.status().screenUrl!).origin, 'https://booth.thepropervolume.com');
    await f.client.stopScreen();
  } finally { await f.dispose(); }
});

test('screen sharing fails closed and reports missing capture instead of silently waiting', async () => {
  const f = clientFixture(() => null);
  try {
    await f.client.start({ slug: 'capture-missing' }); await f.client.startScreen();
    const deadline = Date.now() + 5000;
    while (f.client.screenSharing && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 25));
    assert.equal(f.client.screenSharing, false); assert.equal(f.client.status().screenUrl, null);
    assert.match(f.client.status().message, /capture was lost/i);
  } finally { await f.dispose(); }
});

test('explicit internet session dispatches guests through one show authority and End leaves LAN intact', async () => {
  const f = clientFixture();
  try {
    const queue = f.coordinator.getAuthority(), lan = queue.join(queue.createInvitation(60000), randomUUID(), token(), 'LAN', 0);
    assert.equal(f.relay.opens.length, 0);
    await f.client.start({ slug: 'proper-volume' });
    assert.equal(f.client.status().state, 'online'); f.client.copyLink(); assert.equal(f.copied(), `${INTERNET_QUEUE_ORIGIN}/join/proper-volume`);
    assert.doesNotMatch(JSON.stringify(f.client.status()), new RegExp(f.owner));
    const [joined] = await f.relay.deliver([{ requestId: randomUUID(), operation: 'join', payload: { joinId: randomUUID(), resumeSecret: token(), name: 'Internet', expectedRevision: f.state().revision, roomRulesVersion: ROOM_RULES_VERSION } }]);
    const guest = joined.body as { session: string; singerId: string };
    assert.equal(joined.status, 200); assert.deepEqual(f.client.status().guests.map(item => item.name), ['Internet']);
    const [snapshot] = await f.relay.deliver([{ requestId: randomUUID(), operation: 'snapshot', payload: {}, session: guest.session }]);
    const snap = snapshot.body as { showId: string; hostEpoch: string; revision: number };
    await f.relay.deliver([{ requestId: randomUUID(), operation: 'request', session: guest.session, payload: { command: { commandId: randomUUID(), showId: snap.showId, hostEpoch: snap.hostEpoch, expectedRevision: snap.revision, versionId: 'version-clean' } } }]);
    assert.equal(f.state().requests.length, 1); assert.equal(f.state().playback, null);
    await f.client.stop(); assert.equal(f.client.status().state, 'stopped'); assert.equal(f.relay.closes.length, 1);
    assert.equal(queue.snapshot(lan.session).singerName, 'LAN'); assert.throws(() => queue.snapshot(guest.session));
  } finally { await f.dispose(); }
});

test('a blocked catalog lookup does not delay snapshots in its own or a subsequent host poll', async t => {
  const f = clientFixture(), queue = f.coordinator.getAuthority();
  const originalSearch = queue.searchCatalog.bind(queue);
  let releaseSearch!: () => void, searching = false;
  const blocked = new Promise<void>(resolve => { releaseSearch = resolve; });
  t.mock.method(queue, 'searchCatalog', async (...args: Parameters<typeof originalSearch>) => {
    searching = true; await blocked;
    return originalSearch(...args);
  });
  try {
    await f.client.start({ slug: 'proper-volume' });
    const [joined] = await f.relay.deliver([{ requestId: randomUUID(), operation: 'join',
      payload: { joinId: randomUUID(), resumeSecret: token(), name: 'Internet', expectedRevision: f.state().revision } }]);
    const session = (joined.body as { session: string }).session;
    const catalogId = randomUUID(), snapshotId = randomUUID(), generation = f.relay.generation;
    const reply = (requestId: string) => f.relay.replies.flatMap(batch => batch.responses).find(result => result.requestId === requestId);
    await until(() => !!f.relay.pending);
    f.relay.pending!.resolve(response({ roomId: f.relay.roomId, generation, requests: [
      { requestId: catalogId, operation: 'catalog', payload: { offset: 0, limit: 50, query: 'popular' }, session },
      { requestId: snapshotId, operation: 'snapshot', payload: {}, session },
    ] }));
    await until(() => searching && !!reply(snapshotId) && !!f.relay.pending);
    assert.equal(reply(snapshotId)?.status, 200);
    assert.equal(reply(catalogId), undefined);
    const [fresh] = await f.relay.deliver([{ requestId: randomUUID(), operation: 'snapshot', payload: {}, session }]);
    assert.equal(fresh.status, 200);
    assert.equal(f.client.status().state, 'online');
    assert.equal(f.relay.generation, generation);
    releaseSearch();
    await until(() => !!reply(catalogId));
    assert.equal(reply(catalogId)?.status, 200);
    assert.equal(f.relay.opens.length, 1);
  } finally { releaseSearch(); await f.dispose(); }
});

test('End Session completes while a catalog provider is blocked and never sends its late reply to a reopened room', async t => {
  const f = clientFixture(), queue = f.coordinator.getAuthority();
  const originalSearch = queue.searchCatalog.bind(queue);
  let releaseSearch!: () => void, searching = false, settled = false;
  const blocked = new Promise<void>(resolve => { releaseSearch = resolve; });
  t.mock.method(queue, 'searchCatalog', async (...args: Parameters<typeof originalSearch>) => {
    searching = true;
    try { await blocked; return await originalSearch(...args); }
    finally { settled = true; }
  });
  try {
    await f.client.start({ slug: 'proper-volume' });
    const [joined] = await f.relay.deliver([{ requestId: randomUUID(), operation: 'join',
      payload: { joinId: randomUUID(), resumeSecret: token(), name: 'Internet', expectedRevision: f.state().revision } }]);
    const { session } = joined.body as { session: string };
    const catalogId = randomUUID(), oldGeneration = f.relay.generation;
    await until(() => !!f.relay.pending);
    f.relay.pending!.resolve(response({ roomId: f.relay.roomId, generation: oldGeneration, requests: [
      { requestId: catalogId, operation: 'catalog', payload: { offset: 0, limit: 50, query: 'popular' }, session },
    ] }));
    await until(() => searching);
    const stop = f.client.stop();
    await until(() => f.client.status().state === 'stopped');
    await stop;
    await f.client.start({ slug: 'proper-volume' });
    assert.notEqual(f.relay.generation, oldGeneration);
    releaseSearch();
    await until(() => settled);
    const [next] = await f.relay.deliver([{ requestId: randomUUID(), operation: 'admission', payload: {} }]);
    assert.equal(next.status, 200);
    assert.ok(!f.relay.replies.flatMap(batch => batch.responses).some(result => result.requestId === catalogId));
  } finally { releaseSearch(); await f.dispose(); }
});

test('slow mutation preserves guest reads and later mutation order across host polls', async t => {
  const f = clientFixture(), queue = f.coordinator.getAuthority();
  const order: string[] = [];
  let release!: () => void;
  const blocked = new Promise<void>(resolve => { release = resolve; });
  t.mock.method(queue, 'applaud', async (_token: unknown, command: unknown) => {
    const id = (command as { commandId: string }).commandId;
    order.push(id);
    if (order.length === 1) await blocked;
    return { ok: true as const, revision: f.state().revision };
  });
  try {
    await f.client.start({ slug: 'proper-volume' });
    const [joined] = await f.relay.deliver([{ requestId: randomUUID(), operation: 'join',
      payload: { joinId: randomUUID(), resumeSecret: token(), name: 'Internet', expectedRevision: f.state().revision, roomRulesVersion: ROOM_RULES_VERSION } }]);
    const { session } = joined.body as { session: string };
    const { showId, hostEpoch, revision } = f.state();
    const first = randomUUID(), second = randomUUID(), requestId = randomUUID();
    const applause = (commandId: string): InternetGuestCall => ({
      requestId: randomUUID(), operation: 'applause', session, payload: { command: { commandId, showId, hostEpoch, expectedRevision: revision } },
    });
    const firstCall = applause(first), secondCall = applause(second);
    const send = async (requests: InternetGuestCall[]) => {
      await until(() => !!f.relay.pending);
      f.relay.pending!.resolve(response({ roomId: f.relay.roomId, generation: f.relay.generation, requests }));
    };
    const reply = (id: string) => f.relay.replies.flatMap(batch => batch.responses).find(result => result.requestId === id);
    await send([firstCall]);
    await until(() => order.length === 1 && !!f.relay.pending);
    const snapId = randomUUID();
    await send([secondCall, { requestId, operation: 'request', session,
      payload: { command: { commandId: randomUUID(), showId, hostEpoch, expectedRevision: revision, versionId: 'version-clean' } } },
      { requestId: snapId, operation: 'snapshot', payload: {}, session }]);
    await until(() => !!reply(snapId) && !!f.relay.pending);
    assert.deepEqual(order, [first]);
    assert.equal(f.state().requests.length, 0);
    assert.equal(reply(snapId)?.status, 200);
    assert.equal(reply(requestId), undefined);
    const [fresh] = await f.relay.deliver([{ requestId: randomUUID(), operation: 'snapshot', payload: {}, session }]);
    assert.equal(fresh.status, 200);
    release();
    await until(() => !!reply(firstCall.requestId) && !!reply(secondCall.requestId) && !!reply(requestId));
    assert.deepEqual(order, [first, second]);
    assert.equal(f.state().requests.length, 1);
    assert.equal(f.client.status().state, 'online');
  } finally { release(); await f.dispose(); }
});

test('End Session fences queued mutations and their old-generation replies', async t => {
  const f = clientFixture(), queue = f.coordinator.getAuthority();
  let release!: () => void, settled = false, started = 0;
  const blocked = new Promise<void>(resolve => { release = resolve; });
  t.mock.method(queue, 'applaud', async () => {
    started++;
    await blocked; settled = true;
    return { ok: true as const, revision: f.state().revision };
  });
  try {
    await f.client.start({ slug: 'proper-volume' });
    const [joined] = await f.relay.deliver([{ requestId: randomUUID(), operation: 'join',
      payload: { joinId: randomUUID(), resumeSecret: token(), name: 'Internet', expectedRevision: f.state().revision } }]);
    const { session } = joined.body as { session: string };
    const { showId, hostEpoch, revision } = f.state();
    const calls: InternetGuestCall[] = [1, 2].map(() => ({ requestId: randomUUID(), operation: 'applause', session,
      payload: { command: { commandId: randomUUID(), showId, hostEpoch, expectedRevision: revision } } }));
    const oldGeneration = f.relay.generation;
    await until(() => !!f.relay.pending);
    f.relay.pending!.resolve(response({ roomId: f.relay.roomId, generation: oldGeneration, requests: calls }));
    await until(() => started === 1 && !!f.relay.pending);
    await f.client.stop();
    await f.client.start({ slug: 'proper-volume' });
    assert.notEqual(f.relay.generation, oldGeneration);
    release();
    await until(() => settled);
    const [next] = await f.relay.deliver([{ requestId: randomUUID(), operation: 'admission', payload: {} }]);
    assert.equal(next.status, 200);
    assert.equal(started, 1);
    assert.ok(!f.relay.replies.flatMap(batch => batch.responses).some(result => calls.some(call => call.requestId === result.requestId)));
  } finally { release(); await f.dispose(); }
});

test('a blocked mutation has a bounded queue and expires work that has not started', async t => {
  const f = clientFixture(), queue = f.coordinator.getAuthority();
  let release!: () => void, started = 0, now = 0;
  const blocked = new Promise<void>(resolve => { release = resolve; });
  t.mock.method(performance, 'now', () => now);
  t.mock.method(queue, 'applaud', async () => {
    started++; await blocked;
    return { ok: true as const, revision: f.state().revision };
  });
  try {
    await f.client.start({ slug: 'proper-volume' });
    const [joined] = await f.relay.deliver([{ requestId: randomUUID(), operation: 'join',
      payload: { joinId: randomUUID(), resumeSecret: token(), name: 'Internet', expectedRevision: f.state().revision } }]);
    const { session } = joined.body as { session: string };
    const { showId, hostEpoch, revision } = f.state();
    const calls: InternetGuestCall[] = Array.from({ length: 17 }, () => ({ requestId: randomUUID(), operation: 'applause', session,
      payload: { command: { commandId: randomUUID(), showId, hostEpoch, expectedRevision: revision } } }));
    for (let offset = 0; offset < calls.length; offset += 8) {
      await until(() => !!f.relay.pending);
      f.relay.pending!.resolve(response({ roomId: f.relay.roomId, generation: f.relay.generation, requests: calls.slice(offset, offset + 8) }));
    }
    const replies = () => f.relay.replies.flatMap(batch => batch.responses).filter(reply => calls.some(call => call.requestId === reply.requestId));
    await until(() => replies().length === 1 && !!f.relay.pending);
    assert.equal(started, 1);
    assert.equal(replies()[0].requestId, calls[16].requestId);
    assert.equal(replies()[0].status, 400);
    now = 10_001;
    release();
    await until(() => replies().length === calls.length);
    assert.equal(started, 1, 'Only the already-started mutation may finish; expired queued work never runs.');
    assert.equal(replies().filter(reply => reply.status === 200).length, 1);
    assert.equal(f.client.status().state, 'online');
  } finally { release(); await f.dispose(); }
});

test('actual broker stays online during a mutation past its RPC deadline and saves the original receipt without replaying', async () => {
  let release!: () => void, actions = 0, polls = 0, acceptedReceipts = 0;
  const blocked = new Promise<void>(resolve => { release = resolve; });
  const f = show(async (_singer, _event, _show, _epoch, revision) => {
    actions++; await blocked;
    return { ok: true, revision };
  });
  const db = new DatabaseSync(':memory:'), ownerId = randomUUID(), ownerToken = token();
  const broker = new RelayBroker(new RelayStore(db, { publicOrigin: INTERNET_QUEUE_ORIGIN }),
    { pollTimeoutMs: 40, rpcTimeoutMs: 500, offlineAfterMs: 350 });
  const directory = mkdtempSync(join(tmpdir(), 'tpv-slow-mutation-'));
  const configurationFile = join(directory, 'connection.json');
  writeFileSync(configurationFile, JSON.stringify({ baseUrl: INTERNET_QUEUE_ORIGIN, ownerToken }), { mode: 0o600 });
  const fetcher: typeof fetch = async (input, init) => {
    const url = new URL(String(input)), body = JSON.parse(String(init?.body));
    try {
      switch (url.pathname) {
        case '/v1/relay/host/open': return response(await broker.open(ownerId, body));
        case '/v1/relay/host/poll':
          polls++;
          return response({ ...body, ...await broker.poll(ownerId, body, init?.signal ?? undefined) });
        case '/v1/relay/host/reply': {
          const result = await broker.reply(ownerId, body);
          if (body.responses.some((reply: InternetGuestReply) => reply.status === 200 && (reply.body as { ok?: boolean })?.ok === true))
            acceptedReceipts++;
          return response(result);
        }
        case '/v1/relay/host/close': return response(await broker.close(ownerId, body));
        default: throw new Error('Unexpected endpoint.');
      }
    } catch (error) {
      if (!(error instanceof RelayError)) throw error;
      return response({ error: error.code }, error.status);
    }
  };
  const client = new InternetQueueClient({ coordinator: f.coordinator, configurationFile, fetch: fetcher, reconnectDelayMs: 0 });
  try {
    await client.start({ slug: 'slow-mutation-case' });
    await pause();
    const room = await broker.lookup('slow-mutation-case');
    assert.ok(room?.online);
    const joined = await broker.invoke(room, { operation: 'join', payload: {
      joinId: randomUUID(), resumeSecret: token(), name: 'Singer', expectedRevision: f.state().revision,
    } });
    assert.equal(joined.status, 200);
    const { session } = joined.body as { session: string };
    const { showId, hostEpoch, revision } = f.state(), commandId = randomUUID();
    const call = { operation: 'applause' as const, session, payload: { command: { commandId, showId, hostEpoch, expectedRevision: revision } } };
    const timedOut = assert.rejects(broker.invoke(room, call), (error: unknown) =>
      error instanceof RelayError && error.code === 'request-uncertain');
    await until(() => actions === 1);
    const heartbeat = polls;
    await timedOut;
    assert.ok(polls > heartbeat, 'Host continued its authenticated polls while applause remained blocked.');
    assert.equal((await broker.lookup('slow-mutation-case'))?.online, true);
    assert.equal((await broker.invoke(room, { operation: 'snapshot', payload: {}, session })).status, 200);
    assert.equal(actions, 1);
    release();
    const retried = await broker.invoke(room, call);
    assert.equal(retried.status, 200);
    assert.equal(retried.body?.ok, true);
    await until(() => acceptedReceipts === 2);
    const outcome = await broker.invoke(room, { operation: 'outcome', session, payload: { commandId } });
    assert.deepEqual(outcome.body, retried.body);
    assert.equal(actions, 1, 'The authority receipt resolves the same command without executing applause again.');
    assert.equal(client.status().state, 'online');
  } finally {
    release();
    await client.stop();
    await broker.stop();
    db.close(); f.store.close();
    assert.ok(resolve(directory).startsWith(resolve(tmpdir()) + sep)); rmSync(directory, { recursive: true, force: true });
  }
});

test('lost reply acknowledgement retries the exact receipt while polling the same generation', async () => {
  const f = clientFixture();
  try {
    f.relay.replyFailures = 1; await f.client.start({ slug: 'proper-volume' });
    await f.relay.deliver([{ requestId: randomUUID(), operation: 'admission', payload: {} }]);
    await until(() => !!f.relay.pending);
    await until(() => f.relay.replies.length === 2);
    assert.deepEqual(f.relay.replies[0], f.relay.replies[1]); assert.equal(f.relay.opens.length, 1); assert.equal(f.client.status().state, 'online');
  } finally { await f.dispose(); }
});

test('poll failure preserves the internet scope and same generation while reconnecting without changing LAN', async () => {
  const f = clientFixture();
  try {
    const queue = f.coordinator.getAuthority(), lan = queue.join(queue.createInvitation(60000), randomUUID(), token(), 'LAN', 0);
    await f.client.start({ slug: 'proper-volume' });
    const [joined] = await f.relay.deliver([{ requestId: randomUUID(), operation: 'join', payload: { joinId: randomUUID(), resumeSecret: token(), name: 'Internet', expectedRevision: f.state().revision } }]);
    const old = (joined.body as { session: string }).session, generation = f.relay.generation;
    await until(() => !!f.relay.pending);
    const pending = f.relay.pending!; f.relay.pending = undefined; pending.reject(new Error('network lost'));
    await until(() => !!f.relay.pending && f.client.status().state === 'reconnecting');
    assert.equal(f.relay.generation, generation); assert.equal(f.relay.opens.length, 1);
    assert.equal(queue.snapshot(lan.session).singerName, 'LAN');
    const [restored] = await f.relay.deliver([{ requestId: randomUUID(), operation: 'snapshot', payload: {}, session: old }]); assert.equal(restored.status, 200);
    assert.deepEqual(f.client.status().guests.map(item => item.name), ['Internet']); assert.equal(f.client.status().state, 'online');
  } finally { await f.dispose(); }
});

test('a committed request remains recoverable by its original guest after every reply acknowledgement is lost', async () => {
  const f = clientFixture();
  try {
    const queue = f.coordinator.getAuthority(), lan = queue.join(queue.createInvitation(60000), randomUUID(), token(), 'LAN', 0);
    await f.client.start({ slug: 'proper-volume' });
    const generation = f.relay.generation;
    const [joined] = await f.relay.deliver([{ requestId: randomUUID(), operation: 'join', payload: { joinId: randomUUID(), resumeSecret: token(), name: 'Internet', expectedRevision: f.state().revision, roomRulesVersion: ROOM_RULES_VERSION } }]);
    const session = (joined.body as { session: string }).session, snap = f.state();
    const commandId = randomUUID(), before = f.relay.replies.length;
    f.relay.replyFailures = 3;
    await f.relay.deliver([{ requestId: randomUUID(), operation: 'request', session, payload: { command: { commandId, showId: snap.showId, hostEpoch: snap.hostEpoch, expectedRevision: snap.revision, versionId: 'version-clean' } } }]);
    await until(() => f.relay.replies.length === before + 3 && !!f.relay.pending && f.client.status().state === 'online');
    assert.equal(f.state().requests.length, 1); assert.equal(f.relay.opens.length, 1); assert.equal(f.relay.generation, generation);
    const [receipt] = await f.relay.deliver([{ requestId: randomUUID(), operation: 'outcome', session, payload: { commandId } }]);
    assert.equal(receipt.status, 200); assert.equal((receipt.body as { ok: boolean }).ok, true);
    assert.equal(f.state().requests.length, 1); assert.equal(queue.snapshot(lan.session).singerName, 'LAN');
  } finally { await f.dispose(); }
});

test('an expired late reply returns 409 without ending the room or revoking its guests', async () => {
  const f = clientFixture();
  try {
    await f.client.start({ slug: 'proper-volume' });
    f.relay.lateReplyConflict = true;
    await f.relay.deliver([{ requestId: randomUUID(), operation: 'admission', payload: {} }]);
    await until(() => !!f.relay.pending);
    assert.equal(f.client.status().state, 'online'); assert.equal(f.relay.opens.length, 1);
    const [next] = await f.relay.deliver([{ requestId: randomUUID(), operation: 'admission', payload: {} }]); assert.equal(next.status, 200);
  } finally { await f.dispose(); }
});

test('a rejected batch containing one expired RPC still delivers its other guest replies', async () => {
  const f = clientFixture();
  try {
    await f.client.start({ slug: 'proper-volume' });
    const expired = randomUUID(), valid = randomUUID();
    f.relay.expiredReplyId = expired;
    await until(() => !!f.relay.pending);
    f.relay.pending!.resolve(response({ roomId: f.relay.roomId, generation: f.relay.generation, requests: [
      { requestId: expired, operation: 'admission', payload: {} },
      { requestId: valid, operation: 'admission', payload: {} },
    ] }));
    await until(() => f.relay.replies.length === 3 && !!f.relay.pending);
    assert.deepEqual(f.relay.replies.map(batch => batch.responses.map(reply => reply.requestId)), [[expired, valid], [expired], [valid]]);
    assert.equal(f.relay.replies[2].responses[0].status, 200);
    assert.equal(f.client.status().state, 'online');
  } finally { await f.dispose(); }
});

test('a malformed guest snapshot rejected by the real broker does not revoke the room or other guests', async () => {
  const f = show(), db = new DatabaseSync(':memory:'), ownerId = randomUUID(), ownerToken = token();
  const broker = new RelayBroker(new RelayStore(db, { publicOrigin: INTERNET_QUEUE_ORIGIN }), { rpcTimeoutMs: 1000 });
  const directory = mkdtempSync(join(tmpdir(), 'tpv-invalid-reply-'));
  const configurationFile = join(directory, 'connection.json');
  writeFileSync(configurationFile, JSON.stringify({ baseUrl: INTERNET_QUEUE_ORIGIN, ownerToken }), { mode: 0o600 });
  let invalidReplies = 0, corruptSnapshotSinger: string | undefined;
  const fetcher: typeof fetch = async (input, init) => {
    const url = new URL(String(input)), body = JSON.parse(String(init?.body));
    assert.equal(url.origin, INTERNET_QUEUE_ORIGIN);
    assert.equal(new Headers(init?.headers).get('Authorization'), 'Bearer ' + ownerToken);
    try {
      switch (url.pathname) {
        case '/v1/relay/host/open': return response(await broker.open(ownerId, body));
        case '/v1/relay/host/poll': return response({ ...body, ...await broker.poll(ownerId, body, init?.signal ?? undefined) });
        case '/v1/relay/host/reply': {
          // Inject a bad success DTO at the broker boundary. The host's normal
          // projection sanitizes malformed imported names, but protocol
          // rejection must still protect the rest of the room.
          for (const reply of body.responses ?? []) {
            if (corruptSnapshotSinger && reply.status === 200 && reply.body?.singerId === corruptSnapshotSinger)
              reply.body.singerName = 'First \uFFFD Guest';
          }
          return response(await broker.reply(ownerId, body));
        }
        case '/v1/relay/host/close': return response(await broker.close(ownerId, body));
        default: throw new Error('Unexpected endpoint.');
      }
    } catch (error) {
      if (!(error instanceof RelayError)) throw error;
      if (error.code === 'invalid-reply') invalidReplies++;
      return response({ error: error.code }, error.status);
    }
  };
  const client = new InternetQueueClient({ coordinator: f.coordinator, configurationFile, fetch: fetcher, reconnectDelayMs: 0 });
  try {
    await client.start({ slug: 'invalid-reply-case' });
    await pause();
    const room = await broker.lookup('invalid-reply-case');
    assert.ok(room?.online);
    const joinGuest = async (name: string) => {
      const reply = await broker.invoke(room, { operation: 'join', payload: {
        joinId: randomUUID(), resumeSecret: token(), name, expectedRevision: f.state().revision,
      } });
      assert.equal(reply.status, 200);
      return reply.body as { session: string; singerId: string };
    };
    const singer = await joinGuest('First Guest'), other = await joinGuest('Other Guest');
    corruptSnapshotSinger = singer.singerId;
    const rejected = await broker.invoke(room, { operation: 'snapshot', payload: {}, session: singer.session }).catch(error => {
      assert.fail(`Expected a guest-only rejection after ${invalidReplies} invalid replies; room was ${client.status().state}: ${error}`);
    });
    assert.equal(rejected.status, 400);
    assert.equal(invalidReplies, 1, 'The broker must reject the original malformed success DTO.');
    const unaffected = await broker.invoke(room, { operation: 'snapshot', payload: {}, session: other.session });
    assert.equal(unaffected.status, 200);
    assert.equal(unaffected.body?.singerName, 'Other Guest');
    assert.equal(client.status().state, 'online');
    corruptSnapshotSinger = undefined;
    const restored = await broker.invoke(room, { operation: 'snapshot', payload: {}, session: singer.session });
    assert.equal(restored.status, 200);
    assert.equal(restored.body?.singerName, 'First Guest');
  } finally {
    await client.stop();
    await broker.stop();
    db.close(); f.store.close();
    assert.ok(resolve(directory).startsWith(resolve(tmpdir()) + sep)); rmSync(directory, { recursive: true, force: true });
  }
});

test('rejection of even the generic fallback reply keeps the host protocol fail-closed', async () => {
  const f = clientFixture();
  try {
    await f.client.start({ slug: 'proper-volume' });
    f.relay.rejectReplies = true;
    const requestId = randomUUID();
    await f.relay.deliver([{ requestId, operation: 'admission', payload: {} }]);
    await until(() => f.client.status().state === 'failed');
    assert.deepEqual(f.relay.replies.map(batch => batch.responses.map(reply => [reply.requestId, reply.status])),
      [[[requestId, 200]], [[requestId, 400]]]);
    assert.equal(f.client.status().joinUrl, null);
    assert.equal(f.relay.opens.length, 1);
  } finally { await f.dispose(); }
});

test('invalid private origin and reserved slugs cannot send a network request', async () => {
  const f = clientFixture();
  try {
    await assert.rejects(f.client.start({ slug: 'admin' }), /valid session/);
    writeFileSync(f.configurationFile, JSON.stringify({ baseUrl: 'https://evil.test', ownerToken: f.owner }));
    await assert.rejects(f.client.start({ slug: 'proper-volume' }));
    assert.equal(f.relay.opens.length, 0); assert.doesNotMatch(JSON.stringify(f.client.status()), /evil\.test/);
  } finally { await f.dispose(); }
});

test('missing and rejected device profiles leave Start Session available with specific recovery messages', async () => {
  const f = clientFixture();
  try {
    unlinkSync(f.configurationFile);
    await assert.rejects(f.client.start({ slug: 'proper-volume' }), /computer needs/);
    assert.equal(f.client.status().state, 'stopped');
    assert.equal(f.relay.opens.length, 0);
    writeFileSync(f.configurationFile, JSON.stringify({ baseUrl: INTERNET_QUEUE_ORIGIN, ownerToken: f.owner }), { mode: 0o600 });
    f.relay.openStatus = 403;
    await assert.rejects(f.client.start({ slug: 'proper-volume' }), /relay rejected this device/);
    assert.equal(f.client.status().state, 'stopped');
    f.relay.openStatus = 409;
    await assert.rejects(f.client.start({ slug: 'proper-volume' }), /choose another name/i);
    assert.equal(f.client.status().state, 'stopped');
  } finally { await f.dispose(); }
});

test('Linux and macOS can install a validated device profile privately and start a room', { skip: process.platform === 'win32' }, async () => {
  const f = clientFixture();
  const incoming = join(mkdtempSync(join(tmpdir(), 'booth-internet-profile-')), 'profile.json');
  try {
    unlinkSync(f.configurationFile);
    assert.equal(f.client.status().canImportConnection, true);
    writeFileSync(incoming, JSON.stringify({ baseUrl: 'https://example.test', ownerToken: f.owner }), { mode: 0o644 });
    await assert.rejects(f.client.importConnection(incoming), /invalid/);
    writeFileSync(incoming, JSON.stringify({ baseUrl: INTERNET_QUEUE_ORIGIN, ownerToken: f.owner }));
    await f.client.importConnection(incoming);
    assert.equal(statSync(f.configurationFile).mode & 0o777, 0o600);
    assert.equal(statSync(incoming).mode & 0o777, 0o644);
    assert.doesNotMatch(JSON.stringify(f.client.status()), new RegExp(f.owner));
    await f.client.start({ slug: 'proper-volume' });
    assert.equal(f.client.status().state, 'online');
    await assert.rejects(f.client.importConnection(incoming), /End the internet session/);
  } finally { await f.dispose(); rmSync(resolve(incoming, '..'), { recursive: true, force: true }); }
});

test('a malformed poll batch cannot select host actions and fails closed without changing LAN', async () => {
  const f = clientFixture();
  try {
    const queue = f.coordinator.getAuthority(), lan = queue.join(queue.createInvitation(60000), randomUUID(), token(), 'LAN', 0);
    await f.client.start({ slug: 'proper-volume' }); await until(() => !!f.relay.pending);
    f.relay.pending!.resolve(response({ roomId: f.relay.roomId, generation: f.relay.generation,
      requests: [{ requestId: randomUUID(), operation: 'play', payload: { type: 'play' } }] }));
    await until(() => f.client.status().state === 'failed');
    assert.equal(f.client.status().joinUrl, null); assert.equal(f.relay.replies.length, 0); assert.equal(f.state().playback, null);
    assert.equal(queue.snapshot(lan.session).singerName, 'LAN');
  } finally { await f.dispose(); }
});

test('End Session cancels a hung poll even when an injected fetcher ignores abort', async () => {
  const f = clientFixture();
  try {
    f.relay.ignorePollAbort = true; await f.client.start({ slug: 'proper-volume' });
    const before = Date.now(); assert.equal(await f.client.shutdown(1000), true);
    assert.ok(Date.now() - before < 500); assert.equal(f.client.status().state, 'stopped'); assert.equal(f.client.status().available, false);
    assert.equal(f.relay.closes.length, 1);
  } finally { await f.dispose(); }
});

test('retrying End after a lost close acknowledgement treats room-ended 410 as success', async () => {
  const f = clientFixture();
  try {
    await f.client.start({ slug: 'proper-volume' });
    f.relay.loseCloseAcknowledgement = true;
    await assert.rejects(f.client.stop(), /cleanup/);
    assert.equal(f.client.status().state, 'failed'); assert.equal(f.client.status().joinUrl, null);
    await f.client.stop();
    assert.equal(f.client.status().state, 'stopped'); assert.equal(f.relay.closes.length, 2); assert.equal(f.client.needsShutdownWait(), false);
    await f.client.start({ slug: 'proper-volume' }); assert.equal(f.client.status().state, 'online');
  } finally { await f.dispose(); }
});

test('POSIX private connection rejects group/world access and another owner', { skip: process.platform === 'win32' }, async () => {
  const f = clientFixture();
  try {
    chmodSync(f.configurationFile, 0o640); await assert.rejects(f.client.start({ slug: 'proper-volume' })); await f.client.stop();
    chmodSync(f.configurationFile, 0o604); await assert.rejects(f.client.start({ slug: 'proper-volume' })); await f.client.stop();
    chmodSync(f.configurationFile, 0o600);
    if (process.getuid?.() === 0) {
      chownSync(f.configurationFile, 1, process.getgid!());
      await assert.rejects(f.client.start({ slug: 'proper-volume' })); await f.client.stop();
      chownSync(f.configurationFile, 0, process.getgid!());
    }
    assert.equal(f.relay.opens.length, 0);
    await f.client.start({ slug: 'proper-volume' }); assert.equal(f.client.status().state, 'online');
  } finally { await f.dispose(); }
});
