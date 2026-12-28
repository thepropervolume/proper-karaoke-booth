import { strict as assert } from 'node:assert';
import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { request as httpRequest } from 'node:http';
import { parseBackgroundInboxEvents, parseBackgroundInboxMembership, parseBackgroundTurn, parsePushDelivery, parsePushRegistration, encodeBackgroundTurn, type PushDelivery } from '../../src/domain/background-alerts';
import { BackgroundAlerts, type BackgroundPushStore, type PushEvent } from '../../src/relay/background-alerts';
import { accountPushHash, generationParticipant, pushConsentOwner, requestPushEvent, sha256 } from '../../src/relay/push-identifiers';
import { apnsPayload, createPushGateway, fcmMessage, fcmPushProvider } from '../../src/relay/background-push-provider';
import { RelayBroker } from '../../src/relay/broker';
import { RelayStore } from '../../src/relay/store';
import { startQueueRelayService } from '../../src/relay/http';
import { MobileAccounts, SITE_ONLY_PASSWORD, type AccountStore } from '../../src/relay/mobile-accounts';

const registration = { installationId: 'i'.repeat(43), ownerKey: pushConsentOwner(sha256('tpv-cohost-account-v1:42')), platform: 'ios' as const, deviceToken: 'b'.repeat(64), favoriteRooms: true, myTurn: true };
const room = { roomId: randomUUID(), generation: randomUUID(), slug: 'test-room', expiresAt: Date.now() + 60_000 };
const delivery: PushDelivery = { platform: 'android', deviceToken: 'token'.repeat(12), kind: 'favorite-room', eventKey: 'a'.repeat(64) };
const tick = () => new Promise<void>(resolve => setImmediate(resolve));

test('wire input accepts only opt-in installations and bounded non-identifying turn digests', () => {
  assert.deepEqual(parsePushRegistration(registration), registration);
  assert.equal(parsePushRegistration({ ...registration, favoriteRooms: false, myTurn: false }), null);
  assert.equal(parsePushRegistration({ ...registration, accountId: 1 }), null);
  assert.equal(parsePushRegistration({ ...registration, deviceToken: 'some token' }), null);
  const event = requestPushEvent('host', 'request', room.generation);
  const participant = generationParticipant(accountPushHash(42), room.generation);
  assert.deepEqual(parseBackgroundTurn(encodeBackgroundTurn({ event, participants: [participant] })), { event, participants: [participant] });
  assert.equal(parseBackgroundTurn(event + ',' + participant + ',' + participant), undefined);
  assert.equal(parseBackgroundTurn(event + ',display-name'), undefined);
  assert.equal(parseBackgroundTurn('none'), null);
  assert.notEqual(generationParticipant(accountPushHash(42), randomUUID()), participant);
});

function fakeStore() {
  const events: PushEvent[] = [], claimed = new Set<string>();
  const registrations: unknown[] = [];
  const store: BackgroundPushStore = {
    register: async (session, value) => { registrations.push([session, value]); return true; },
    unregister: async (session, id) => { registrations.push([session, id]); },
    recipients: async event => { events.push(event); return ['test']; },
    claim: async (installation, event) => {
      if (claimed.has(event.eventKey)) return null;
      claimed.add(event.eventKey);
      return { platform: 'android', deviceToken: delivery.deviceToken, eventKey: event.eventKey, kind: event.kind,
        installationHash: installation, tokenHash: 'fake' };
    }, stillEligible: async () => true, discard: async () => {},
  };
  return { store, events, registrations };
}

test('only a verified admission authorizes an account target; events dedupe and stale room work is fenced', async () => {
  const { store, events } = fakeStore(), sent: string[] = [];
  const alerts = new BackgroundAlerts(store, async value => { sent.push(value.kind); return 'sent'; }, async () => true);
  const event = requestPushEvent('host', 'request', room.generation);
  const participant = generationParticipant(accountPushHash(42), room.generation);
  const outsider = generationParticipant(accountPushHash(43), room.generation);
  alerts.observe(room, { event, participants: [participant, outsider] }); await tick();
  assert.deepEqual(sent, ['favorite-room']);
  alerts.admit(room, sha256('tpv-cohost-account-v1:42'));
  alerts.observe(room, { event, participants: [participant, outsider] }); await tick();
  assert.deepEqual(sent, ['favorite-room', 'my-turn']);
  assert.deepEqual(events.at(-1)?.participants, [participant]);
  alerts.pause(room);
  alerts.observe(room, { event, participants: [participant] }); await tick();
  assert.deepEqual(sent, ['favorite-room', 'my-turn']);
  alerts.observe(room, { event: requestPushEvent('host', 'next', room.generation), participants: [participant] });
  alerts.close(room); await tick();
  assert.deepEqual(sent, ['favorite-room', 'my-turn']);
  alerts.stop();
});

test('private inbox push uses only admitted generation digests and deduplicates exact event IDs', async () => {
  const { store, events } = fakeStore(), sent: string[] = [];
  const alerts = new BackgroundAlerts(store, async value => { sent.push(value.kind); return 'sent'; }, async () => true);
  const participant = generationParticipant(accountPushHash(42), room.generation);
  const outsider = generationParticipant(accountPushHash(43), room.generation);
  const message = { eventKey: 'e'.repeat(64), kind: 'dj-alert' as const, participants: [participant, outsider] };
  assert.deepEqual(parseBackgroundInboxEvents([message]), [message]);
  assert.equal(parseBackgroundInboxEvents([{ ...message, body: 'private' }]), null);
  assert.equal(parseBackgroundInboxEvents([message, message]), null);
  alerts.observe(room, null);
  // An old host's payload is accepted for compatibility but cannot authorize
  // private push delivery without current membership.
  alerts.observeInbox(room, [message]); await tick();
  assert.deepEqual(sent, ['favorite-room']);
  alerts.admit(room, sha256('tpv-cohost-account-v1:42'));
  alerts.observeInbox(room, [message]); await tick();
  assert.deepEqual(sent, ['favorite-room']);
  alerts.observeInbox(room, [message], { sequence: 1, participants: [participant, outsider] }); await tick();
  assert.deepEqual(sent, ['favorite-room', 'dj-alert']);
  assert.deepEqual(events.at(-1)?.participants, [participant]);
  alerts.observeInbox(room, [message], { sequence: 2, participants: [participant] }); await tick();
  assert.deepEqual(sent, ['favorite-room', 'dj-alert']);
  alerts.pause(room);
  alerts.observeInbox(room, [{ ...message, eventKey: 'f'.repeat(64) }]); await tick();
  assert.deepEqual(sent, ['favorite-room', 'dj-alert']);
  alerts.stop();
  const extended = { ...delivery, kind: 'dj-alert' as const, ownerKey: 'c'.repeat(64) };
  assert.deepEqual(parsePushDelivery(extended), extended);
  assert.deepEqual(fcmMessage(extended).message.data, { kind: 'dj-alert', eventKey: extended.eventKey, ownerKey: extended.ownerKey });
  assert.equal(apnsPayload(extended).ownerKey, extended.ownerKey);
  assert.equal(parsePushRegistration({ ...registration, favoriteRooms: false, myTurn: false, songRequests: true })?.songRequests, true);
});

test('a private push is fenced before claiming and sending when membership disappears during an async check', async () => {
  const participant = generationParticipant(accountPushHash(42), room.generation);
  const message = { eventKey: 'e'.repeat(64), kind: 'offer-received' as const, participants: [participant] };
  for (const phase of ['recipients', 'verify', 'claim', 'stillEligible'] as const) {
    const { store } = fakeStore();
    const sent: string[] = [], claims: string[] = [];
    let armed = false, revoked = false;
    const revoke = () => {
      if (revoked) return;
      revoked = true;
      alerts.observeInbox(room, [], { sequence: 2, participants: [] });
      // A timed-out older report must not undo the newer revocation.
      alerts.observeInbox(room, [message], { sequence: 1, participants: [participant] });
    };
    const originalRecipients = store.recipients, originalClaim = store.claim;
    store.recipients = async (...args) => { const result = await originalRecipients(...args); if (armed && phase === 'recipients') revoke(); return result; };
    store.claim = async (...args) => { claims.push(args[1].kind); const result = await originalClaim(...args); if (armed && phase === 'claim') revoke(); return result; };
    store.stillEligible = async () => { if (armed && phase === 'stillEligible') revoke(); return true; };
    const alerts = new BackgroundAlerts(store, async value => { sent.push(value.kind); return 'sent'; },
      async () => { if (armed && phase === 'verify') revoke(); return true; });
    alerts.observe(room, null); await tick();
    alerts.admit(room, sha256('tpv-cohost-account-v1:42'));
    armed = true;
    alerts.observeInbox(room, [message], { sequence: 1, participants: [participant] }); await tick();
    assert.equal(revoked, true, phase);
    assert.deepEqual(sent, ['favorite-room'], phase);
    if (phase === 'recipients' || phase === 'verify') assert.deepEqual(claims, ['favorite-room'], phase);
    alerts.stop();
  }
  assert.deepEqual(parseBackgroundInboxMembership({ sequence: 1, participants: [] }), { sequence: 1, participants: [] });
  assert.equal(parseBackgroundInboxMembership({ sequence: 0, participants: [participant] }), null);
  assert.equal(parseBackgroundInboxMembership({ sequence: 1, participants: [participant, participant] }), null);
});

test('host reattachment accepts a fresh membership sequence and fences old provider work without replaying inbox events', async () => {
  const { store } = fakeStore(), sent: string[] = [];
  let release!: () => void, waiting = false;
  const gate = new Promise<boolean>(resolve => { release = () => resolve(true); });
  store.stillEligible = async (_installation, _token, event) => {
    if (event.kind === 'dj-alert' && !waiting) { waiting = true; return gate; }
    return true;
  };
  const alerts = new BackgroundAlerts(store, async value => { sent.push(value.eventKey); return 'sent'; }, async () => true);
  const participant = generationParticipant(accountPushHash(42), room.generation);
  alerts.observe(room, null); await tick();
  alerts.admit(room, sha256('tpv-cohost-account-v1:42'));
  const historical = { eventKey: 'e'.repeat(64), kind: 'dj-alert' as const, participants: [participant] };
  alerts.observeInbox(room, [historical], { sequence: 41, participants: [participant] }); await tick();
  assert.equal(waiting, true);
  alerts.reattach(room); alerts.observe(room, null);
  // A restarted host begins at one. Old in-flight work must not acquire this new membership.
  alerts.observeInbox(room, [historical], { sequence: 1, participants: [participant] });
  release(); await tick(); assert.equal(sent.includes(historical.eventKey), false);
  const fresh = { ...historical, eventKey: 'f'.repeat(64) };
  alerts.observeInbox(room, [fresh], { sequence: 2, participants: [participant] }); await tick();
  assert.equal(sent.filter(key => key === fresh.eventKey).length, 1);
  alerts.stop();
});

test('late co-host account authorization requires matching current host membership', async () => {
  const { store } = fakeStore(), sent: string[] = [];
  const alerts = new BackgroundAlerts(store, async value => { sent.push(value.kind); return 'sent'; }, async () => true);
  const participant = generationParticipant(accountPushHash(42), room.generation);
  const outsider = generationParticipant(accountPushHash(43), room.generation);
  const message = { eventKey: 'e'.repeat(64), kind: 'dj-alert' as const, participants: [participant, outsider] };
  alerts.observe(room, null);
  alerts.admit(room, sha256('tpv-cohost-account-v1:42'), true);
  alerts.observeInbox(room, [message], { sequence: 1, participants: [outsider] }); await tick();
  assert.deepEqual(sent, ['favorite-room']);
  alerts.observeInbox(room, [message], { sequence: 2, participants: [participant, outsider] }); await tick();
  assert.deepEqual(sent, ['favorite-room', 'dj-alert']);
  alerts.stop();
});

test('a concurrent unsubscribe or closing room after the durable claim suppresses provider delivery', async () => {
  const { store } = fakeStore(); let deliveries = 0, revoked = false;
  const original = store.claim;
  store.claim = async (...args) => {
    const recipient = await original(...args);
    revoked = true;
    return recipient;
  };
  store.stillEligible = async () => !revoked;
  const alerts = new BackgroundAlerts(store, async () => { deliveries++; return 'sent'; }, async () => true);
  alerts.observe(room, null); await tick();
  assert.equal(deliveries, 0); alerts.stop();
  const second = fakeStore().store; let online = true;
  const oldClaim = second.claim;
  second.claim = async (...args) => { const result = await oldClaim(...args); online = false; return result; };
  const closing = new BackgroundAlerts(second, async () => { deliveries++; return 'sent'; }, async () => online);
  closing.observe(room, null); await tick();
  assert.equal(deliveries, 0); closing.stop();
});

test('provider alerts are generic, have expiry, and FCM requests fixed OAuth and v1 URLs', async () => {
  assert.equal(fcmMessage(delivery).message.android.ttl, '45s');
  assert.deepEqual(fcmMessage(delivery).message.data, { kind: 'favorite-room' });
  assert.equal(JSON.stringify(apnsPayload(delivery)).includes(delivery.deviceToken), false);
  assert.equal(JSON.stringify(apnsPayload(delivery)).includes(delivery.eventKey), false);
  const key = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ format: 'pem', type: 'pkcs8' }).toString();
  const calls: string[] = [];
  let gone = false;
  const provider = fcmPushProvider({ projectId: 'fake-project', clientEmail: 'fixture@fake-project.iam.gserviceaccount.com', privateKey: key }, async (input, init) => {
    const url = String(input); calls.push(url);
    if (url === 'https://oauth2.googleapis.com/token') {
      const claims = JSON.parse(Buffer.from(new URLSearchParams(String(init?.body)).get('assertion')!.split('.')[1], 'base64url').toString());
      assert.equal(claims.scope, 'https://www.googleapis.com/auth/firebase.messaging');
      return Response.json({ access_token: 'sample', expires_in: 3600 });
    }
    assert.equal(url, 'https://fcm.googleapis.com/v1/projects/fake-project/messages:send');
    assert.deepEqual(JSON.parse(String(init?.body)), fcmMessage(delivery));
    return gone ? Response.json({ error: { details: [{ '@type': 'type.googleapis.com/google.firebase.fcm.v1.FcmError', errorCode: 'UNREGISTERED' }] } }, { status: 404 }) : Response.json({ name: 'fake' });
  });
  assert.equal(await provider(delivery), 'sent');
  gone = true;
  assert.equal(await provider(delivery), 'gone');
  assert.equal(calls.filter(url => url.includes('oauth2')).length, 1);
});

test('loopback gateway declines browser/cross-purpose callers and invokes only validated delivery', async () => {
  const token = 'A'.repeat(43); let calls = 0;
  const gateway = createPushGateway(token, async value => { assert.deepEqual(value, delivery); calls++; return 'sent'; });
  await new Promise<void>(resolve => gateway.listen(0, '127.0.0.1', resolve));
  const address = gateway.address(); assert.ok(address && typeof address !== 'string');
  const base = 'http://127.0.0.1:' + address.port;
  try {
    const request = (path: string, headers: Record<string, string> = {}, value = delivery) => fetch(base + path, {
      method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(value) });
    assert.equal((await request('/send', { Origin: 'https://evil.example' })).status, 404);
    assert.equal((await request('/send', { Authorization: 'Bearer ' + 'B'.repeat(43) })).status, 401);
    assert.equal((await request('/elsewhere')).status, 404);
    assert.equal((await request('/send', {}, { ...delivery, deviceToken: 'bad' })).status, 400);
    assert.deepEqual(await (await request('/send')).json(), { status: 'sent' });
    assert.equal(calls, 1);
  } finally { await new Promise<void>(resolve => gateway.close(() => resolve())); }
});

test('native enrollment authenticates the account and advertises host capability only on authenticated polls', async () => {
  const origin = 'https://queue.example.test', token = 'A'.repeat(43), host = 'B'.repeat(43);
  const db = new DatabaseSync(':memory:'), broker = new RelayBroker(new RelayStore(db, { publicOrigin: origin }), { pollTimeoutMs: 40 });
  const accounts = new MobileAccounts({ session: async (hash: string) => hash === sha256(token) ? {
    id: 42, name: 'Fixture Singer', email: 'fixture@example.test', passwordHash: SITE_ONLY_PASSWORD,
  } : null } as unknown as AccountStore, async () => {});
  const { store, registrations, events: observedEvents } = fakeStore();
  const alerts = new BackgroundAlerts(store, async () => 'sent', async () => true);
  const relay = await startQueueRelayService({ publicOrigin: origin, mobileEnabled: true, mobileAccounts: accounts, backgroundAlerts: alerts,
    backgroundAlertPlatforms: ['ios'], broker, port: 0, owners: [{ id: randomUUID(), tokenSha256: sha256(host) }],
    staticHandler: async () => false, closeDependencies: () => { alerts.stop(); db.close(); } });
  const call = (path: string, body?: unknown, options: { token?: string; origin?: string; headers?: Record<string, string> } = {}) => new Promise<{ status: number; body: string; capability?: string; membership?: string }>((resolve, reject) => {
    const request = httpRequest({ host: '127.0.0.1', port: relay.port, path, method: body === undefined ? 'GET' : 'POST', headers: {
      Host: 'queue.example.test', ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...(options.token ? { Authorization: 'Bearer ' + options.token } : {}), ...(options.origin ? { Origin: options.origin } : {}), ...options.headers,
    } }, response => { let data = ''; response.setEncoding('utf8'); response.on('data', part => data += part);
      response.once('end', () => resolve({ status: response.statusCode!, body: data, capability: response.headers['x-tpv-background-alerts'] as string | undefined,
        membership: response.headers['x-tpv-background-inbox-membership'] as string | undefined })); });
    request.once('error', reject).end(body === undefined ? undefined : JSON.stringify(body));
  });
  const path = '/v1/mobile/account/push/';
  try {
    assert.deepEqual(JSON.parse((await call(path + 'status')).body), { enabled: true, platforms: ['ios'], inboxEvents: true });
    assert.equal((await call(path + 'status', undefined, { token })).status, 200);
    assert.equal(JSON.parse((await call(path + 'status', undefined, { token })).body).ownerKey, registration.ownerKey);
    assert.equal((await call(path + 'register', { ...registration, ownerKey: 'a'.repeat(64) }, { origin, token })).status, 400);
    assert.equal((await call(path + 'register', registration, { origin })).status, 401);
    assert.equal((await call(path + 'register', registration, { origin: 'https://evil.example', token })).status, 403);
    assert.equal((await call(path + 'register', registration, { origin: 'capacitor://localhost', token })).status, 200);
    assert.deepEqual(registrations, [[sha256(token), registration]]);
    assert.equal((await call(path + 'unregister', { installationId: registration.installationId }, { origin, token })).status, 200);
    const opened = JSON.parse((await call('/v1/relay/host/open', { slug: 'test-room', openId: randomUUID() }, { token: host })).body);
    const identity = { roomId: opened.roomId, generation: opened.generation };
    const polled = await call('/v1/relay/host/poll', identity, { token: host, headers: { 'x-tpv-cohost-mode': 'open' } });
    assert.equal(polled.status, 200); assert.equal(polled.capability, '1'); assert.equal(polled.membership, '1');
    const events = [{ eventKey: 'd'.repeat(64), kind: 'offer-received', participants: [generationParticipant(accountPushHash(42), identity.generation)] }];
    assert.equal((await call('/v1/relay/host/inbox', { ...identity, events }, { token })).status, 401);
    assert.equal((await call('/v1/relay/host/inbox', { ...identity, events: [{ ...events[0], body: 'private' }] }, { token: host })).status, 400);
    assert.equal((await call('/v1/relay/host/inbox', { ...identity, events }, { token: host })).status, 200);
    assert.equal((await call('/v1/relay/host/inbox', { ...identity, events, membership: { sequence: 0, participants: [] } }, { token: host })).status, 400);
    const cohostPath = '/v1/relay/rooms/' + identity.roomId + '/' + identity.generation + '/guest/cohost';
    const guestToken = 'C'.repeat(43);
    assert.equal((await call(cohostPath, { accountKey: 'a'.repeat(64) }, { token: guestToken, origin })).status, 400);
    const late = call(cohostPath, {}, { token: guestToken, origin, headers: { 'x-tpv-cohost-account': token } });
    let batch: { requests: { requestId: string; payload: Record<string, unknown> }[] } = { requests: [] };
    for (let attempt = 0; attempt < 5 && !batch.requests.length; attempt++)
      batch = JSON.parse((await call('/v1/relay/host/poll', identity, { token: host, headers: { 'x-tpv-cohost-mode': 'open' } })).body);
    assert.equal(batch.requests.length, 1);
    assert.equal(batch.requests[0].payload.accountKey, sha256('tpv-cohost-account-v1:42'));
    assert.equal((await call('/v1/relay/host/reply', { ...identity, responses: [{ requestId: batch.requests[0].requestId, status: 200, body: { role: 'guest' } }] }, { token: host })).status, 200);
    assert.equal((await late).status, 200);
    assert.equal((await call('/v1/relay/host/inbox', { ...identity, events, membership: { sequence: 1, participants: [] } }, { token: host })).status, 200);
    await tick();
    assert.equal(observedEvents.some(event => event.kind === 'offer-received'), false);
    assert.equal((await call('/v1/relay/host/inbox', { ...identity, events, membership: { sequence: 2, participants: events[0].participants } }, { token: host })).status, 200);
    await tick();
    assert.equal(observedEvents.some(event => event.kind === 'offer-received'), true);
    assert.equal((await call('/v1/relay/host/poll', identity, { token: host, headers: { 'x-tpv-background-turn': 'invalid' } })).status, 200);
  } finally { await relay.stop(); }
});
