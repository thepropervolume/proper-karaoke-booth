import { strict as assert } from 'node:assert';
import { createHash, randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { request as httpRequest } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { runInNewContext } from 'node:vm';
import { MobileAccounts, SITE_ONLY_PASSWORD } from '../../src/relay/mobile-accounts';
import { COHOST_EMAIL_GRANTS_HEADER, coHostEmailProof } from '../../src/relay/cohost-email-proof';
import { RelayStore } from '../../src/relay/store';
import { RelayBroker } from '../../src/relay/broker';
import { RelayRateLimits, startQueueRelayService } from '../../src/relay/http';
import { version as appVersion } from '../../package.json';
import { SINGER_INBOX_HEADER, SINGER_INBOX_HOST_HEADER } from '../../src/domain/singer-inbox';
import { ROOM_PROFILE_LINKS_HEADER, ROOM_PROFILE_LINKS_HOST_HEADER } from '../../src/domain/room-profile-links';
import { parseGuestSnapshot } from '../../src/remote/guest-response';
import { parseSongOfferBoard } from '../../src/domain/song-offers';
import { parseRoomModerationReply } from '../../src/domain/room-moderation';
import { REMOTE_SINGER_DEVICE_HEADER, REMOTE_SINGER_IDENTITY_HEADER } from '../../src/domain/remote-singer-identity';
import { ROOM_MODERATION_HOST_HEADER } from '../../src/domain/room-moderation';
import { ROOM_RULES_ACCEPTED_HEADER, ROOM_RULES_CLIENT_HEADER, ROOM_RULES_HOST_HEADER, ROOM_RULES_VERSION } from '../../src/domain/room-rules';
import { PHOTO_LIVE_HEADER, PHOTO_LIVE_HOST_HEADER, PHOTO_REVIEW_HEADER } from '../../src/domain/photo';
import { createInitialState, type ShowState } from '../../src/domain';
import { GUEST_REQUEST_ADJUSTMENTS_ALL_SOURCES_HEADER, GUEST_REQUEST_ADJUSTMENTS_HEADER } from '../../src/shared/track-adjustments';
import { DEFAULT_SETTINGS } from '../../src/domain/settings';
import { dispatchInternetGuestCall, dispatchInternetGuestCallAsync, type InternetGuestCall } from '../../src/main/internet-queue-client';
import { PermanentCoHosts } from '../../src/main/cohost-access';
import { RemoteRelayScope } from '../../src/main/remote-relay-scope';
import { Store } from '../../src/main/store';

const origin = 'https://queue.example.test';
const token = 'a'.repeat(43), second = 'b'.repeat(43);
const ownerId = randomUUID(), otherId = randomUUID();
const owners = [{ id: ownerId, tokenSha256: createHash('sha256').update(token).digest('hex') },
  { id: otherId, tokenSha256: createHash('sha256').update(second).digest('hex') }];

test('mobile endpoints remain disabled unless explicitly enabled', async () => fixture(async call => {
  assert.equal((await call('/v1/mobile/hosts', {}, { origin })).status, 404);
  assert.equal((await call('/v1/mobile/nearby')).status, 404);
  assert.equal((await call('/')).status, 200);
  assert.equal((await call('/join/legacy-room')).headers.get('location'), '/legacy-room');
}));

test('internet snapshots exchange all-source adjustments only between compatible peers', async () => fixture(async call => {
  const { roomId, generation } = await (await call('/v1/relay/host/open', { slug: 'adjustment-room', openId: randomUUID() }, { token })).json();
  const identity = { roomId, generation };
  const guest = `/v1/relay/rooms/${roomId}/${generation}/guest/snapshot`;
  const legacyHeaders = { 'x-tpv-guest-catalog': 'sources', 'x-tpv-guest-rotation': '1', 'x-tpv-song-offers': '1',
    'x-tpv-guest-song-metadata': '1', 'x-tpv-guest-catalog-order': '1', 'x-tpv-guest-subscribed-catalog': '1',
    [GUEST_REQUEST_ADJUSTMENTS_HEADER]: '1' };
  const modernHeaders = { ...legacyHeaders, [GUEST_REQUEST_ADJUSTMENTS_ALL_SOURCES_HEADER]: '1' };
  const poll = () => call('/v1/relay/host/poll', identity, { token });
  assert.equal((await poll()).status, 200);
  const snapshot = async (headers: Record<string, string>, flags: object) => {
    const pending = call(guest, {}, { origin, token: second, headers });
    const { requests } = await (await poll()).json();
    assert.equal(requests.length, 1);
    const body = { showId: 'show-00001', hostEpoch: 'epoch-0001', singerId: 'singer-0001', singerName: 'Guest',
      revision: 0, catalog: [], catalogNextOffset: null, requests: [], ...flags };
    assert.equal((await call('/v1/relay/host/reply', { ...identity, responses: [
      { requestId: requests[0].requestId, status: 200, body },
    ] }, { token })).status, 200);
    const response = await pending;
    assert.equal(response.status, 200);
    return parseGuestSnapshot(await response.json());
  };
  const legacy = { requestAdjustments: true };
  const modern = { ...legacy, requestAdjustmentsAllSources: true };
  assert.equal((await snapshot(modernHeaders, modern)).requestAdjustmentsAllSources, true);
  assert.equal((await snapshot(modernHeaders, legacy)).requestAdjustmentsAllSources, undefined);
  const legacyClient = await snapshot(legacyHeaders, modern);
  assert.equal(legacyClient.requestAdjustments, true);
  assert.equal(legacyClient.requestAdjustmentsAllSources, undefined);
  assert.equal((await snapshot({ [GUEST_REQUEST_ADJUSTMENTS_ALL_SOURCES_HEADER]: '1' }, modern)).requestAdjustments, undefined);
  assert.equal((await snapshot({ ...modernHeaders, [GUEST_REQUEST_ADJUSTMENTS_ALL_SOURCES_HEADER]: '1, 1' }, modern)).requestAdjustmentsAllSources, undefined);
  assert.equal((await snapshot(modernHeaders, { requestAdjustmentsAllSources: true })).requestAdjustmentsAllSources, undefined);
}));

test('room rules acknowledgements and screening capability are projected only to supported peers', async () => fixture(async call => {
  const { roomId, generation } = await (await call('/v1/relay/host/open', { slug: 'room-rules', openId: randomUUID() }, { token })).json();
  const identity = { roomId, generation };
  const guest = `/v1/relay/rooms/${roomId}/${generation}/guest/snapshot`;
  const poll = (headers?: Record<string, string>, owner = token) => call('/v1/relay/host/poll', identity, { token: owner, headers });
  const hostHeaders = { [ROOM_RULES_HOST_HEADER]: '1' };
  const guestHeaders = { [ROOM_RULES_CLIENT_HEADER]: '1', [ROOM_RULES_ACCEPTED_HEADER]: ROOM_RULES_VERSION, 'x-tpv-photo-review': '1' };
  const receipt = { version: ROOM_RULES_VERSION, acceptedAt: 1234 };
  const sendSnapshot = async (sent: Record<string, string>, expected: object, advertised?: Record<string, string>) => {
    const pending = call(guest, {}, { origin, token: second, headers: sent });
    const { requests } = await (await poll(advertised)).json();
    assert.equal(requests.length, 1);
    assert.deepEqual(requests[0].payload, expected);
    const body = { showId: 'show-00001', hostEpoch: 'epoch-0001', singerId: 'singer-0001', singerName: 'Guest',
      revision: 0, catalog: [], catalogNextOffset: null, requests: [], photoEnabled: true,
      ...(advertised ? { roomRules: receipt, photoReviewRequired: true } : {}) };
    assert.equal((await call('/v1/relay/host/reply', { ...identity, responses: [
      { requestId: requests[0].requestId, status: 200, body },
    ] }, { token })).status, 200);
    const response = await pending;
    assert.equal(response.status, 200);
    return await response.json();
  };
  assert.equal((await poll()).status, 200);
  assert.equal((await poll({ [ROOM_RULES_HOST_HEADER]: '0' })).status, 400);
  assert.equal((await poll(hostHeaders, second)).status, 403);
  assert.equal((await call(guest, { roomRules: true, roomRulesVersion: ROOM_RULES_VERSION }, { origin, token: second })).status, 400);
  assert.equal((await call(guest, {}, { origin, token: second, headers: { ...guestHeaders, [ROOM_RULES_ACCEPTED_HEADER]: 'invalid' } })).status, 400);
  assert.equal((await sendSnapshot(guestHeaders, {})).roomRules, undefined);
  assert.equal((await poll(hostHeaders)).status, 200);
  const modern = await sendSnapshot(guestHeaders, { roomRules: true, roomRulesVersion: ROOM_RULES_VERSION }, hostHeaders);
  assert.deepEqual(modern.roomRules, receipt);
  assert.equal(modern.photoReviewRequired, true);
  const oldClient = await sendSnapshot({}, {}, hostHeaders);
  assert.equal(oldClient.roomRules, undefined);
  assert.equal(oldClient.photoReviewRequired, undefined);
  assert.equal((await sendSnapshot(guestHeaders, {})).roomRules, undefined);
}));

test('negotiated real host room profile references follow verified accounts, consent and pair blocks, without breaking old peers', async () => {
  const hash = (value: string) => createHash('sha256').update(value).digest('hex');
  const proof1 = 'm'.repeat(43), proof2 = 'n'.repeat(43), proof3 = 'o'.repeat(43);
  const sessions = new Map([proof1, proof2, proof3].map((proof, i) => [hash(proof),
    { id: i + 1, name: 'Fixture ' + (i + 1), email: 'fixture' + i + '@example.test', passwordHash: SITE_ONLY_PASSWORD }]));
  const slug = 's'.repeat(43), alternate = 't'.repeat(43);
  let blocked = false;
  const empty = async () => null, noop = async () => {};
  const accounts = new MobileAccounts({
    account: empty, registerPassword: empty, link: empty, redeem: empty, saveName: empty, issueFromSession: empty,
    session: async digest => sessions.get(digest) ?? null, addSession: async () => false, deleteAccount: async () => false,
    addLink: noop, removeLink: noop, removeSession: noop, songbookEnabled: true,
    getSongbook: async () => { throw new Error('Unused'); }, saveSongbook: async () => { throw new Error('Unused'); },
  }, noop, Date.now, undefined, {
    reference: async (owner, viewer) => owner === 1 && !(viewer === 2 && blocked) ? slug : owner === 3 ? alternate : undefined,
    readPublic: empty, status: async () => ({ publication: 'private', consent: false, blocked: [] }),
    mutate: async () => { blocked = true; return {}; },
  });
  await fixture(async call => {
    const store = new Store<ShowState>(':memory:');
    try {
      const initial = createInitialState('show-00001', 'epoch-0001');
      initial.versions.push({ id: 'version-example', title: 'Example song', artist: 'Example artist', rating: 'clean' });
      initial.versions.push({ id: 'version-inbox', title: 'Second song', artist: 'Example artist', rating: 'clean' });
      store.save(initial);
      const authority = store.openRemoteQueue(() => ({ ...DEFAULT_SETTINGS, boothName: 'Fixture DJ and Karaoke', autoApprove: true }), () => {},
        undefined, undefined, undefined, undefined, undefined,
        () => ({ timeline: { generation: null, position: 0, duration: 0, seekable: false, seeking: false }, preparingVersionIds: new Set() }));
      const identity = await (await call('/v1/relay/host/open', { slug: 'profile-room', openId: randomUUID() }, { token })).json()
        .then(({ roomId, generation }) => ({ roomId, generation }));
      const room = new RemoteRelayScope(authority, {}, undefined, () => identity), invitation = room.createInvitation(60_000);
      const modern = { [ROOM_PROFILE_LINKS_HOST_HEADER]: '1', [SINGER_INBOX_HOST_HEADER]: '1', [ROOM_MODERATION_HOST_HEADER]: '1', [ROOM_RULES_HOST_HEADER]: '1' };
      const guestModern = { [ROOM_PROFILE_LINKS_HEADER]: '1', [SINGER_INBOX_HEADER]: '1', 'x-tpv-guest-rotation': '1', 'x-tpv-song-offers': '1' };
      const poll = (hostHeaders: Record<string, string | string[]> = modern, owner = token) =>
        call('/v1/relay/host/poll', identity, { token: owner, headers: hostHeaders });
      const endpoint = '/v1/relay/rooms/' + identity.roomId + '/' + identity.generation + '/guest/';
      const forward = async (op: string, body: unknown, session?: string, guestHeaders: Record<string, string> = guestModern,
        hostHeaders: Record<string, string> = modern, expectProfiles = false, spoof = false) => {
        const pending = call(endpoint + op, body, { origin, token: session, headers: guestHeaders });
        const { requests } = await (await poll(hostHeaders)).json() as { requests: InternetGuestCall[] };
        assert.equal(requests.length, 1);
        assert.equal(requests[0].operation, op);
        assert.equal(requests[0].profileLinks, expectProfiles ? true : undefined);
        const reply = await dispatchInternetGuestCallAsync(room.authority, requests[0], () => invitation);
        assert.equal(reply.status, 200);
        if (spoof) {
          const raw = reply.body as { stage: { queue: { singer: string; profileSlug?: string }[] }; singerProfileSlug?: string; roomBrand?: string };
          raw.singerProfileSlug = alternate;
          raw.roomBrand = 'Spoofed brand';
          raw.stage.queue[0].profileSlug = alternate;
        }
        const replyResult = await call('/v1/relay/host/reply', { ...identity, responses: [reply] }, { token });
        assert.equal(replyResult.status, 200, 'Relay reply rejected ' + op + ': ' + await replyResult.text() + ' ' + JSON.stringify(reply.body));
        const response = await pending;
        assert.equal(response.status, 200);
        const json = await response.text();
        assert.doesNotMatch(json, /profileLinks|participant|accountKey|example\.test/);
        return JSON.parse(json);
      };
      assert.equal((await poll()).status, 200);
      assert.equal((await poll(modern, second)).status, 403);
      assert.equal((await poll({ [ROOM_PROFILE_LINKS_HOST_HEADER]: ['1','1'] })).status, 400);
      await forward('admission', {}, undefined, { [REMOTE_SINGER_IDENTITY_HEADER]: '1' });
      const firstJoin = { joinId: randomUUID(), resumeSecret: hash(randomUUID()).slice(0, 43), name: 'Fixture Artist', expectedRevision: store.load()!.revision };
      const join = (body: typeof firstJoin, accountProof?: string) => forward('join', body, undefined, {
        [REMOTE_SINGER_IDENTITY_HEADER]: '1', [ROOM_RULES_ACCEPTED_HEADER]: ROOM_RULES_VERSION,
        ...(accountProof && { 'x-tpv-cohost-account': accountProof }),
      });
      const artist = await join(firstJoin, proof1);
      const viewer = await join({ ...firstJoin, name: 'Fixture Fan', joinId: randomUUID(), resumeSecret: hash(randomUUID()).slice(0,43), expectedRevision: store.load()!.revision }, proof2);
      // Replaying a prior join with a different valid account cannot associate
      // that new account with the original performer's public profile.
      const replay = await join(firstJoin, proof3);
      assert.equal(replay.singerId, artist.singerId);
      const snapshot = parseGuestSnapshot(await forward('snapshot', {}, replay.session, guestModern, modern, true));
      assert.equal(snapshot.singerProfileSlug, slug);
      assert.equal(snapshot.roomBrand, 'Fixture DJ and Karaoke');
      assert.ok(Array.isArray(snapshot.singerInbox));
      const command = { commandId: randomUUID(), showId: initial.showId, hostEpoch: initial.hostEpoch,
        expectedRevision: store.load()!.revision, versionId: 'version-example' };
      await forward('request', { command }, replay.session);
      const stage = parseGuestSnapshot(await forward('snapshot', {}, viewer.session, guestModern, modern, true, true));
      assert.equal(stage.singerProfileSlug, undefined, 'Private viewer has no profile link.');
      assert.equal(stage.roomBrand, 'Fixture DJ and Karaoke', 'Only exact host setting in private sidecar supplies brand.');
      assert.deepEqual(stage.stage?.queue[0].performers, [{ name: 'Fixture Artist', profileSlug: slug }]);
      const roster = parseRoomModerationReply(await forward('moderation', {}, viewer.session, guestModern, modern, true));
      assert.deepEqual(roster?.view.members, [{ id: artist.singerId, name: 'Fixture Artist', profileSlug: slug }]);
      const board = parseSongOfferBoard(await forward('song-offers', {}, viewer.session, guestModern, modern, true));
      assert.deepEqual(board?.singers, [{ id: artist.singerId, name: 'Fixture Artist', profileSlug: slug }]);
      const offer = { commandId: randomUUID(), showId: initial.showId, hostEpoch: initial.hostEpoch,
        expectedRevision: store.load()!.revision, action: 'offer', targetId: viewer.singerId, versionId: 'version-inbox' };
      assert.equal((await forward('song-offers', { command: offer }, replay.session, guestModern, modern, true)).ok, true);
      const linkedNotice = parseGuestSnapshot(await forward('snapshot', {}, viewer.session, guestModern, modern, true)).singerInbox?.[0];
      assert.equal(linkedNotice?.kind, 'offer-received');
      assert.deepEqual(linkedNotice?.actor, { name: 'Fixture Artist', message: 'requested Second song for you.', profileSlug: slug });
      const changeBlock = (action: 'block' | 'unblock') => forward('moderation', { command: {
        commandId: randomUUID(), showId: initial.showId, hostEpoch: initial.hostEpoch, action, singerId: artist.singerId,
      } }, viewer.session, guestModern, modern, true);
      await changeBlock('block');
      const roomBlocked = parseGuestSnapshot(await forward('snapshot', {}, viewer.session, guestModern, modern, true));
      assert.equal(roomBlocked.singerInbox?.[0]?.actor, undefined);
      await changeBlock('unblock');
      assert.equal(parseGuestSnapshot(await forward('snapshot', {}, viewer.session, guestModern, modern, true))
        .singerInbox?.[0]?.actor?.profileSlug, slug);
      const legacy = parseGuestSnapshot(await forward('snapshot', {}, viewer.session, { 'x-tpv-guest-rotation': '1' }, modern));
      assert.equal(legacy.stage?.queue[0].performers, undefined);
      assert.equal(legacy.roomBrand, undefined);
      assert.equal(legacy.singerInbox, undefined);
      const oldHost = parseGuestSnapshot(await forward('snapshot', {}, viewer.session, guestModern, {}));
      assert.equal(oldHost.roomBrand, undefined);
      assert.equal(oldHost.singerInbox, undefined);
      const inboxOnly = parseGuestSnapshot(await forward('snapshot', {}, viewer.session, guestModern, { [SINGER_INBOX_HOST_HEADER]: '1' }));
      assert.ok(Array.isArray(inboxOnly.singerInbox));
      assert.equal(inboxOnly.singerInbox?.[0]?.actor, undefined);
      assert.equal(inboxOnly.singerInbox?.[0]?.body, linkedNotice?.body);
      assert.equal(inboxOnly.roomBrand, undefined);
      const profileOnly = parseGuestSnapshot(await forward('snapshot', {}, viewer.session, guestModern, { [ROOM_PROFILE_LINKS_HOST_HEADER]: '1' }, true));
      assert.equal(profileOnly.singerInbox, undefined);
      assert.equal(profileOnly.roomBrand, 'Fixture DJ and Karaoke');
      assert.equal(oldHost.stage?.queue[0].performers, undefined);
      assert.equal((await call(endpoint + 'snapshot', { profileLinks: true }, { origin, token: viewer.session })).status, 400);
      assert.equal((await poll()).status, 200);
      assert.equal((await call('/v1/mobile/account/public-safety', { action: 'block', slug }, { origin, token: proof2 })).status, 200);
      const hidden = parseGuestSnapshot(await forward('snapshot', {}, viewer.session, guestModern, modern, true));
      assert.equal(hidden.stage?.queue[0].performers, undefined);
      assert.equal(hidden.singerInbox?.[0]?.id, linkedNotice?.id);
      assert.equal(hidden.singerInbox?.[0]?.actor, undefined);
      assert.equal(hidden.roomBrand, 'Fixture DJ and Karaoke');
    } finally { store.close(); }
  }, false, true, undefined, accounts);
});

test('live photos preserve review for older guests and never send a live command to an older host', async () => fixture(async (call, broker) => {
  const { roomId, generation } = await (await call('/v1/relay/host/open', { slug: 'live-photo-room', openId: randomUUID() }, { token })).json();
  const identity = { roomId, generation };
  const guest = `/v1/relay/rooms/${roomId}/${generation}/guest/`;
  const hostLive = { [PHOTO_LIVE_HOST_HEADER]: '1' };
  const guestReview = { [PHOTO_REVIEW_HEADER]: '1' };
  const guestLive = { ...guestReview, [PHOTO_LIVE_HEADER]: '1' };
  const poll = (headers?: Record<string, string | string[]>, owner = token) =>
    call('/v1/relay/host/poll', identity, { token: owner, headers });
  const command = { commandId: randomUUID(), showId: 'show-00001', hostEpoch: 'epoch-0001', expectedRevision: 0,
    dataUrl: 'data:image/jpeg;base64,QUJD' };
  const snapshot = { showId: command.showId, hostEpoch: command.hostEpoch, singerId: 'singer-0001', singerName: 'Guest',
    revision: 0, catalog: [], catalogNextOffset: null, requests: [], photoEnabled: true, photoLive: true };
  const forward = async (operation: string, payload: object, responseBody: object, headers?: Record<string, string>,
    hostHeaders?: Record<string, string>) => {
    const pending = call(guest + operation, payload, { origin, token: second, headers });
    const { requests } = await (await poll(hostHeaders)).json();
    assert.equal(requests.length, 1);
    assert.equal(requests[0].operation, operation);
    assert.deepEqual(requests[0].payload, payload);
    assert.equal((await call('/v1/relay/host/reply', { ...identity,
      responses: [{ requestId: requests[0].requestId, status: 200, body: responseBody }] }, { token })).status, 200);
    const response = await pending;
    assert.equal(response.status, 200);
    return response.json();
  };
  const consent = { command: { ...command, live: true } };
  assert.equal((await poll()).status, 200);
  assert.equal((await poll({ [PHOTO_LIVE_HOST_HEADER]: ['1', '1'] })).status, 400);
  assert.equal((await poll(hostLive, second)).status, 403);
  const unsupported = await call(guest + 'photo', consent, { origin, token: second });
  assert.equal(unsupported.status, 404);
  assert.deepEqual(await unsupported.json(), { error: 'photo-live-unavailable' });
  const { photoLive: _photoLive, ...legacySnapshot } = snapshot;
  assert.deepEqual(await forward('snapshot', {}, snapshot, {}, hostLive), legacySnapshot);
  assert.deepEqual(await forward('snapshot', {}, snapshot, guestReview, hostLive), { ...legacySnapshot, photoReviewRequired: true });
  assert.deepEqual(await forward('snapshot', {}, snapshot, guestLive, hostLive), snapshot);
  assert.equal((await call(guest + 'photo', { command: { ...command, live: false } }, { origin, token: second })).status, 400);
  const accepted = { ok: true, revision: 1 };
  assert.deepEqual(await forward('photo', consent, accepted, guestLive, hostLive), accepted);
  // A queued cast must not leak to a legacy host that replaces a capable poll.
  const queued = broker.invoke(identity, { operation: 'photo', payload: consent, session: second });
  const denied = assert.rejects(queued, { status: 404, code: 'photo-live-unavailable' });
  await setImmediate();
  assert.deepEqual(await Promise.all([forward('snapshot', {}, legacySnapshot), denied]), [legacySnapshot, undefined]);
  assert.deepEqual(await forward('photo', { command }, accepted), accepted);
}));

test('internet rooms deliver singer reports to capable hosts and preserve older host polls', async () => fixture(async (call, broker) => {
  const store = new Store<ShowState>(':memory:');
  try {
    const initial = createInitialState('show-00001', 'epoch-0001');
    initial.versions.push({ id: 'version-example', title: 'Example song', artist: 'Example artist', rating: 'clean' });
    store.save(initial);
    const authority = store.openRemoteQueue(() => DEFAULT_SETTINGS, () => {}, undefined, undefined, undefined,
      async () => ({ ok: true, revision: store.load()!.revision }));
    const room = new RemoteRelayScope(authority);
    const invitation = room.createInvitation(60_000);
    const join = (name: string) => room.authority.join(invitation, randomUUID(),
      createHash('sha256').update(randomUUID()).digest('base64url'), name, store.load()!.revision, undefined, { roomRulesVersion: ROOM_RULES_VERSION });
    const sender = join('Example sender'), subject = join('Example partner');
    const opened = await (await call('/v1/relay/host/open', { slug: 'moderation-room', openId: randomUUID() }, { token })).json();
    const identity = { roomId: opened.roomId, generation: opened.generation };
    const poll = (headers?: Record<string, string | string[]>, ownerToken = token) =>
      call('/v1/relay/host/poll', identity, { token: ownerToken, headers });
    const capability = { [ROOM_MODERATION_HOST_HEADER]: '1', 'x-tpv-cohost-mode': 'open' };
    const guest = `/v1/relay/rooms/${identity.roomId}/${identity.generation}/guest/`;
    const signedIn = { origin, token: sender.session };
    const command = { commandId: randomUUID(), showId: initial.showId, hostEpoch: initial.hostEpoch,
      action: 'report', target: { kind: 'singer', id: subject.singerId }, reason: 'harassment' } as const;
    const forward = async (operation: string, payload: unknown, headers?: Record<string, string>, guestHeaders?: Record<string, string>) => {
      const pending = call(guest + operation, payload, { ...signedIn, headers: guestHeaders });
      const delivery = await poll(headers);
      assert.equal(delivery.status, 200);
      const batch = await delivery.json() as { roomId: string; generation: string; requests: InternetGuestCall[] };
      assert.deepEqual({ roomId: batch.roomId, generation: batch.generation }, identity);
      assert.equal(batch.requests.length, 1);
      assert.equal(batch.requests[0].operation, operation);
      const reply = dispatchInternetGuestCall(room.authority, batch.requests[0], () => invitation);
      assert.equal(reply.status, 200);
      assert.equal((await call('/v1/relay/host/reply', { ...identity, responses: [reply] }, { token })).status, 200);
      return pending;
    };

    assert.equal((await poll()).status, 200);
    assert.equal((await poll({ [ROOM_MODERATION_HOST_HEADER]: '0' })).status, 400);
    assert.equal((await poll({ [ROOM_MODERATION_HOST_HEADER]: ['1', '1'] })).status, 400);
    assert.equal((await poll(capability, second)).status, 403);
    const unavailable = await call(guest + 'moderation', { command }, { ...signedIn, headers: capability });
    assert.equal(unavailable.status, 404);
    assert.deepEqual(await unavailable.json(), { error: 'moderation-unavailable' });
    assert.deepEqual(authority.listModerationReports(), []);

    const snapshot = await forward('snapshot', {});
    assert.equal(snapshot.status, 200);
    const previous = await snapshot.json();
    assert.equal(previous.singerId, sender.singerId);
    assert.equal(previous.photoEnabled, true);
    assert.equal(previous.photoReviewRequired, undefined);
    const screened = await forward('snapshot', {}, undefined, { [PHOTO_REVIEW_HEADER]: '1' });
    assert.equal((await screened.json()).photoReviewRequired, true);
    const queueCommand = { commandId: randomUUID(), showId: previous.showId, hostEpoch: previous.hostEpoch,
      expectedRevision: previous.revision, versionId: 'version-example' };
    assert.equal((await forward('request', { command: queueCommand })).status, 200);
    assert.equal(store.load()!.requests.length, 1);

    assert.equal((await poll(capability)).status, 200);
    assert.equal((await call(guest + 'moderation', { command }, { origin })).status, 400);
    assert.equal((await call(guest + 'moderation', { command: { ...command, reporterName: 'Spoofed name' } }, signedIn)).status, 400);
    const delivered = await forward('moderation', { command }, capability);
    assert.equal(delivered.status, 200);
    const body = await delivered.json();
    assert.equal(body.receipt.id, authority.listModerationReports()[0].id);
    assert.deepEqual(Object.keys(body).sort(), ['receipt', 'view']);
    assert.doesNotMatch(JSON.stringify(body), /Example sender|reporterName|harassment/);

    // Queue a real moderation command after a capable poll ends but before a legacy poll starts.
    const queued = broker.invoke(identity, { operation: 'moderation', session: sender.session,
      payload: { command: { ...command, commandId: randomUUID() } } });
    let settled = false;
    const markSettled = () => { settled = true; };
    void queued.then(markSettled, markSettled);
    await setImmediate();
    assert.equal(settled, false, 'a capable room accepted the command into its queue');
    const [legacySnapshot] = await Promise.all([forward('snapshot', {}), assert.rejects(queued, { status: 404, code: 'moderation-unavailable' })]);
    assert.equal(legacySnapshot.status, 200);
    assert.equal(authority.listModerationReports().length, 1, 'the legacy poll never received the queued report');

    assert.equal((await poll(capability)).status, 200);
    const replacement = await (await call('/v1/relay/host/open', { slug: 'moderation-room', openId: randomUUID() }, { token })).json();
    assert.notEqual(replacement.generation, identity.generation);
    assert.equal((await poll(capability)).status, 410);
    const replacementIdentity = { roomId: replacement.roomId, generation: replacement.generation };
    assert.equal((await call('/v1/relay/host/poll', replacementIdentity, { token })).status, 200);
    const replacementGuest = `/v1/relay/rooms/${replacement.roomId}/${replacement.generation}/guest/`;
    assert.equal((await call(replacementGuest + 'moderation', {}, signedIn)).status, 404);
  } finally { store.close(); }
}));
test('co-host routing follows the authenticated desktop room mode and preserves the legacy join page', async () => fixture(async call => {
  const slug = 'cohost-room';
  const opened = await (await call('/v1/relay/host/open', { slug, openId: randomUUID() }, { token })).json();
  const identity = { roomId: opened.roomId, generation: opened.generation };
  const poll = (mode?: string) => call('/v1/relay/host/poll', identity, { token, headers: mode ? { 'x-tpv-cohost-mode': mode } : {} });
  const guest = '/v1/relay/rooms/' + identity.roomId + '/' + identity.generation + '/guest/';
  await poll();
  assert.equal((await call('/' + slug)).status, 200);
  const qrLink = await call('/join/' + slug);
  assert.equal(qrLink.status, 302);
  assert.equal(qrLink.headers.get('location'), '/app/?room=' + slug);
  assert.equal((await call('/join/' + slug + '?token=unexpected')).status, 400);
  assert.equal((await call('/join/admin')).status, 404);
  assert.equal((await call(guest + 'cohost', {}, { token: second, origin })).status, 404);
  assert.equal((await poll('bogus')).status, 400);
  await poll('open');
  assert.equal((await call('/' + slug)).headers.get('location'), '/app/?room=' + slug);
  assert.equal((await call(guest + 'cohost', { accountKey: 'f'.repeat(64) }, { token: second, origin })).status, 400);
  await poll('closed');
  assert.equal((await call('/v1/relay/lookup/' + slug)).status, 404);
  assert.equal((await call(guest + 'join', { joinId: 'join-00001', resumeSecret: second, name: 'Guest', expectedRevision: 0 }, { origin })).status, 403);
  const stillJoined = call(guest + 'cohost', {}, { token: second, origin, headers: { 'x-tpv-cohost-account': second } });
  const batch = await (await poll('closed')).json();
  assert.equal(batch.requests.length, 1);
  assert.deepEqual(batch.requests[0].payload, {});
  assert.equal(batch.requests[0].session, second);
  const [request] = batch.requests;
  const response = { requestId: request.requestId, status: 200, body: { role: 'guest' } };
  assert.equal((await call('/v1/relay/host/reply', { ...identity, responses: [response] }, { token })).status, 200);
  assert.deepEqual(await (await stillJoined).json(), { role: 'guest' });
  await poll('open');
  assert.equal((await call('/v1/relay/lookup/' + slug)).status, 200);
}, false, true));
test('queue management capability reaches only a desktop poll that negotiated support', async () => fixture(async call => {
  const open = await call('/v1/relay/host/open', { slug: 'queue-management', openId: randomUUID() }, { token });
  const { roomId, generation } = await open.json();
  const identity = { roomId, generation };
  const path = `/v1/relay/rooms/${roomId}/${generation}/guest/cohost`;
  const poll = (supported: boolean) => call('/v1/relay/host/poll', identity, { token, headers: {
    'x-tpv-cohost-mode': 'open', ...(supported && { 'x-tpv-guest-queue-management-host': '1' }),
  } });
  await poll(false);
  const headers = { 'x-tpv-guest-queue-management': '1' };
  assert.equal((await call(path, { guestQueueManagement: true }, { token: second, origin, headers })).status, 400);
  for (const supports of [false, true, false]) {
    const reply = call(path, {}, { token: second, origin, headers });
    const { requests: [request] } = await (await poll(supports)).json();
    assert.deepEqual(request.payload, supports ? { guestQueueManagement: true } : {});
    const body = supports ? { role: 'queue', show: { showId: 'show-fixture', hostEpoch: 'host-fixture', revision: 0,
      liveQueue: true, volume: 0, playback: null, singers: [], upcoming: [], pending: [] } } : { role: 'guest' };
    await call('/v1/relay/host/reply', { ...identity, responses: [{ requestId: request.requestId, status: 200, body }] }, { token });
    assert.deepEqual(await (await reply).json(), body);
  }
}, false, true));
test('room contact forwards only the authorized account email and projects a boolean receipt', async () => {
  const email = 'singer@example.test';
  const proof = 'c'.repeat(43), proofHash = createHash('sha256').update(proof).digest('hex');
  const account = { id: 2, name: 'Singer', passwordHash: 'test', email };
  const empty = async () => null, noop = async () => {};
  const accounts = new MobileAccounts({
    account: empty, registerPassword: empty, link: empty, redeem: empty,
    saveName: empty, issueFromSession: empty,
    session: async hash => hash === proofHash ? account : null,
    addSession: async () => false, deleteAccount: async () => false,
    addLink: noop, removeLink: noop, removeSession: noop,
  }, noop);
  await fixture(async call => {
    const opened = await (await call('/v1/relay/host/open', { slug: 'contact-room', openId: randomUUID() }, { token })).json();
    const identity = { roomId: opened.roomId, generation: opened.generation };
    const poll = () => call('/v1/relay/host/poll', identity, { token, headers: { 'x-tpv-cohost-mode': 'open' } });
    await poll();
    const path = `/v1/relay/rooms/${identity.roomId}/${identity.generation}/guest/account-contact`;
    const authorized = { token: second, origin, headers: { 'x-tpv-cohost-account': proof } };
    assert.equal((await call(path, { action: 'share' }, { token: second, origin })).status, 401);
    assert.equal((await call(path, { action: 'share', email }, authorized)).status, 400);
    const result = call(path, { action: 'share' }, authorized);
    const { requests: [request] } = await (await poll()).json();
    assert.deepEqual(request.payload, { action: 'share', accountKey: createHash('sha256').update('tpv-cohost-account-v1:2').digest('hex'), email });
    const responses = [{ requestId: request.requestId, status: 200, body: { shared: true, email } }];
    assert.equal((await call('/v1/relay/host/reply', { ...identity, responses }, { token })).status, 200);
    assert.deepEqual(await (await result).json(), { shared: true });
  }, false, true, undefined, accounts);
});

test('only a negotiated and verified email can grant co-host controls through the relay', async () => {
  const websiteEmail = 'website-cohost@example.test', boothEmail = 'booth-cohost@example.test';
  const hash = (value: string) => createHash('sha256').update(value).digest('hex');
  const websiteProof = 'c'.repeat(43), unverifiedProof = 'd'.repeat(43), boothProof = 'e'.repeat(43), otherProof = 'f'.repeat(43);
  const verifier = 'a'.repeat(32) + ':' + 'b'.repeat(128);
  const sessions = new Map([
    [hash(websiteProof), { id: 1, name: 'Website Co-host', email: websiteEmail, passwordHash: SITE_ONLY_PASSWORD }],
    [hash(unverifiedProof), { id: 2, name: 'Unverified Guest', email: websiteEmail, passwordHash: 'v2:' + verifier }],
    [hash(boothProof), { id: 3, name: 'Booth Co-host', email: boothEmail, passwordHash: 'v1:' + verifier }],
    [hash(otherProof), { id: 4, name: 'Other Guest', email: 'other@example.test', passwordHash: SITE_ONLY_PASSWORD }],
  ]);
  const empty = async () => null, noop = async () => {};
  const accounts = new MobileAccounts({
    account: empty, registerPassword: empty, link: empty, redeem: empty, saveName: empty, issueFromSession: empty,
    session: async digest => sessions.get(digest) ?? null, addSession: async () => false, deleteAccount: async () => false,
    addLink: noop, removeLink: noop, removeSession: noop,
  }, noop);
  await fixture(async call => {
    const directory = mkdtempSync(join(tmpdir(), 'cohost-email-relay-'));
    const file = join(directory, 'cohosts.json'), permanent = new PermanentCoHosts(file), store = new Store<ShowState>(':memory:');
    try {
      const initial = createInitialState('show-00001', 'epoch-0001');
      store.save(initial);
      permanent.addEmail(websiteEmail); permanent.addEmail(boothEmail);
      const identity = await (await call('/v1/relay/host/open', { slug: 'email-cohosts', openId: randomUUID() }, { token })).json()
        .then(({ roomId, generation }) => ({ roomId, generation }));
      let volume = 0.5, writes = 0;
      const authority = store.openRemoteQueue(() => DEFAULT_SETTINGS, () => {});
      const room = new RemoteRelayScope(authority, {}, { permanent, operate: (role, authorized, command) => {
        if (!authorized()) return { role: 'guest' };
        if (command?.action === 'volume') { volume = command.volume; writes++; }
        return { role, show: { showId: initial.showId, hostEpoch: initial.hostEpoch, revision: 0, liveQueue: true,
          volume, singers: [], upcoming: [], pending: [], playback: null }, ...(command ? { outcome: 'applied' } : {}) };
      } }, () => identity);
      const invitation = room.createInvitation(60_000);
      const admission = (name: string) => room.authority.join(invitation, randomUUID(), hash(randomUUID()).slice(0, 43),
        name, store.load()!.revision, undefined, { roomRulesVersion: ROOM_RULES_VERSION });
      const website = admission('Website Singer'), unverified = admission('Unverified Singer');
      const booth = admission('Booth Singer'), other = admission('Other Singer');
      const modern = { [COHOST_EMAIL_GRANTS_HEADER]: permanent.emailProofs(identity).join(',') };
      const legacy = {};
      const poll = (headers: Record<string, string | string[]> = legacy, owner = token) =>
        call('/v1/relay/host/poll', identity, { token: owner, headers: { 'x-tpv-cohost-mode': 'open', ...headers } });
      const path = '/v1/relay/rooms/' + identity.roomId + '/' + identity.generation + '/guest/';
      const options = (session: string, proof?: string) => ({ origin, token: session, headers: proof ? { 'x-tpv-cohost-account': proof } : undefined });
      const forward = async (session: string, proof: string | undefined, advertised: boolean, expectedProof?: string, command?: unknown) => {
        const pending = call(path + 'cohost', command ? { command } : {}, options(session, proof));
        const { requests } = await (await poll(advertised ? modern : legacy)).json();
        assert.equal(requests.length, 1);
        assert.equal(requests[0].payload.emailProof, expectedProof);
        assert.equal(requests[0].payload.email, undefined);
        const reply = await dispatchInternetGuestCallAsync(room.authority, requests[0], () => invitation);
        assert.equal(reply.status, 200);
        assert.equal((await call('/v1/relay/host/reply', { ...identity, responses: [reply] }, { token })).status, 200);
        const response = await pending;
        assert.equal(response.status, 200);
        const body = await response.text();
        assert.doesNotMatch(body, /email|accountKey|Proof|example\.test/);
        return JSON.parse(body);
      };

      assert.equal((await poll()).status, 200);
      assert.equal((await poll(modern, second)).status, 403);
      assert.equal((await poll({ [COHOST_EMAIL_GRANTS_HEADER]: ['invalid', 'invalid'] })).status, 400);
      const websiteDigest = coHostEmailProof(identity, websiteEmail), boothDigest = coHostEmailProof(identity, boothEmail);
      assert.equal((await call(path + 'cohost', { emailProof: websiteDigest }, options(website.session, websiteProof))).status, 400);
      assert.deepEqual(await forward(website.session, websiteProof, false), { role: 'guest' });
      assert.deepEqual(await forward(unverified.session, unverifiedProof, true), { role: 'guest' });
      assert.deepEqual(await forward(other.session, otherProof, true), { role: 'guest' });
      assert.deepEqual(await forward(website.session, undefined, true), { role: 'guest' });
      assert.equal((await forward(website.session, websiteProof, true, websiteDigest)).role, 'permanent');
      assert.equal((await forward(booth.session, boothProof, true, boothDigest)).role, 'permanent');
      assert.deepEqual(new PermanentCoHosts(file).listEmails(), [{ email: websiteEmail, linked: true }, { email: boothEmail, linked: true }]);
      const command = { id: randomUUID(), showId: initial.showId, hostEpoch: initial.hostEpoch, revision: 0, action: 'volume', volume: 0.25 };
      assert.equal((await forward(website.session, websiteProof, true, websiteDigest, command)).outcome, 'applied');
      assert.equal(writes, 1);
      assert.deepEqual(await forward(website.session, undefined, true, undefined, { ...command, id: randomUUID() }), { role: 'guest' });
      permanent.removeEmail(websiteEmail);
      // Even a relay using the prior poll's advertised set cannot revive the locally revoked grant.
      assert.deepEqual(await forward(website.session, websiteProof, true, websiteDigest, { ...command, id: randomUUID() }), { role: 'guest' });
      assert.equal(writes, 1);
      assert.equal((await forward(booth.session, boothProof, true, boothDigest)).role, 'permanent');
    } finally { store.close(); rmSync(directory, { recursive: true, force: true }); }
  }, false, true, undefined, accounts);
});

test('singer identity negotiates per room and sends only relay-verified account keys to a capable host', async () => {
  const proof = 'c'.repeat(43), proofHash = createHash('sha256').update(proof).digest('hex');
  const deviceProof = 'd'.repeat(43), email = 'singer@example.test';
  const accountKey = createHash('sha256').update('tpv-cohost-account-v1:2').digest('hex');
  const empty = async () => null, noop = async () => {};
  const accounts = new MobileAccounts({
    account: empty, registerPassword: empty, link: empty, redeem: empty,
    saveName: empty, issueFromSession: empty,
    session: async hash => hash === proofHash ? { id: 2, name: 'Singer', passwordHash: 'test', email } : null,
    addSession: async () => false, deleteAccount: async () => false,
    addLink: noop, removeLink: noop, removeSession: noop,
  }, noop);
  await fixture(async call => {
    const opened = await (await call('/v1/relay/host/open', { slug: 'identity-room', openId: randomUUID() }, { token })).json();
    const identity = { roomId: opened.roomId, generation: opened.generation };
    const poll = () => call('/v1/relay/host/poll', identity, { token });
    await poll();
    const path = `/v1/relay/rooms/${identity.roomId}/${identity.generation}/guest/`;
    const identityHeaders = { [REMOTE_SINGER_IDENTITY_HEADER]: '1' };
    const joinHeaders = { ...identityHeaders, [REMOTE_SINGER_DEVICE_HEADER]: deviceProof, 'x-tpv-cohost-account': proof };
    const admission = { showId: randomUUID(), hostEpoch: randomUUID(), revision: 1 };
    const join = { joinId: randomUUID(), resumeSecret: second, name: 'Singer', expectedRevision: 1 };
    assert.equal((await call(path + 'join', { ...join, accountKey }, { origin, headers: joinHeaders })).status, 400);
    assert.equal((await call(path + 'join', { ...join, deviceProof }, { origin, headers: joinHeaders })).status, 400);
    assert.equal((await call(path + 'join', join, { origin, headers: { ...joinHeaders, 'x-tpv-cohost-account': token } })).status, 401);
    for (const supportsIdentity of [false, true]) {
      const pendingAdmission = call(path + 'admission', {}, { origin, headers: identityHeaders });
      const { requests: [admissionCall] } = await (await poll()).json();
      const responses = [{ requestId: admissionCall.requestId, status: 200,
        body: { ...admission, ...(supportsIdentity ? { singerIdentity: true } : {}) } }];
      assert.equal((await call('/v1/relay/host/reply', { ...identity, responses }, { token })).status, 200);
      assert.deepEqual(await (await pendingAdmission).json(), responses[0].body);
      const pendingJoin = call(path + 'join', join, { origin, headers: joinHeaders });
      const { requests: [joinCall] } = await (await poll()).json();
      const expected = supportsIdentity ? { ...join, singerIdentity: true, deviceProof, accountKey } : join;
      assert.deepEqual(joinCall.payload, expected);
      assert.equal(JSON.stringify(joinCall).includes(proof), false);
      assert.equal(JSON.stringify(joinCall).includes(email), false);
      const error = supportsIdentity ? 'NAME_TAKEN' : 'REVISION_CONFLICT';
      const joinReplies = [{ requestId: joinCall.requestId, status: 409, body: { error, private: 'hidden' } }];
      assert.equal((await call('/v1/relay/host/reply', { ...identity, responses: joinReplies }, { token })).status, 200);
      const rejected = await pendingJoin;
      assert.equal(rejected.status, 409);
      assert.deepEqual(await rejected.json(), { error });
    }
    const legacy = call(path + 'admission', {}, { origin });
    const { requests: [legacyCall] } = await (await poll()).json();
    const responses = [{ requestId: legacyCall.requestId, status: 200, body: { ...admission, singerIdentity: true } }];
    assert.equal((await call('/v1/relay/host/reply', { ...identity, responses }, { token })).status, 200);
    assert.deepEqual(await (await legacy).json(), admission);
  }, false, true, undefined, accounts);
});

test('queue home opens Rooms, and nearby discovery matches a trusted IPv6 subnet only', async () => fixture(async call => {
  const host = '2001:db8:abcd:12::1', singer = '2001:DB8:ABCD:0012::9876', other = '2001:db8:abcd:13::1';
  const proxy = (client: string) => ({ 'x-tpv-client-ip': client });
  const landing = await call('/', undefined, { headers: proxy(singer) });
  assert.equal(landing.status, 302);
  assert.equal(landing.headers.get('location'), '/app/?rooms=1');
  assert.equal(landing.headers.get('cache-control'), 'no-store');
  const opened = await (await call('/v1/relay/host/open', { slug: 'venue-room', openId: randomUUID() }, {
    token, headers: { ...proxy(host), 'x-tpv-room-discovery': 'yes' },
  })).json();
  const identity = { roomId: opened.roomId, generation: opened.generation };
  assert.equal((await call('/v1/relay/host/poll', identity, { token, headers: { ...proxy(host), 'x-tpv-room-discovery': 'yes' } })).status, 200);
  const lookup = (client: string) => call('/v1/mobile/nearby', undefined, { headers: proxy(client) });
  const nearby = await (await lookup(singer)).json();
  assert.deepEqual(nearby.rooms.map((room: {slug: string}) => room.slug), ['venue-room']);
  assert.doesNotMatch(JSON.stringify(nearby), /2001:db8/i);
  assert.deepEqual((await (await lookup(other)).json()).rooms, []);
  assert.equal((await call('/v1/relay/host/poll', identity, { token, headers: { ...proxy(host), 'x-tpv-room-discovery': 'no' } })).status, 200);
  assert.deepEqual((await (await lookup(singer)).json()).rooms, []);
  const manual = await call('/v1/relay/lookup/venue-room', undefined, { headers: proxy(other) });
  assert.equal(manual.status, 200);
  assert.equal((await manual.json()).roomId, identity.roomId);
  assert.equal((await call('/v1/relay/host/close', identity, { token, headers: proxy(host) })).status, 200);
  const closed = await call('/v1/relay/lookup/venue-room', undefined, { headers: proxy(other) });
  assert.equal(await closed.json().then(value => value.online), false);
}, true, true));
test('mobile hosts require exact origins, get isolated temporary capabilities and share the singer protocol', async () => fixture(async call => {
  const deviceProof = 'n'.repeat(43);
  assert.equal((await call('/v1/mobile/hosts', { deviceProof })).status, 403);
  assert.equal((await call('/v1/mobile/hosts', { deviceProof, owner: ownerId }, { origin })).status, 400);
  const desktop = await (await call('/v1/mobile/hosts', { deviceProof }, { origin })).json();
  assert.match(desktop.token, /^[A-Za-z0-9_-]{43}$/);
  assert.doesNotMatch(JSON.stringify(desktop), new RegExp(deviceProof));
  assert.equal((await call('/v1/mobile/hosts', {})).status, 403);
  assert.equal((await call('/v1/mobile/hosts', {}, { origin: 'https://attacker.test' })).status, 403);
  const access = await (await call('/v1/mobile/hosts', {}, { origin })).json();
  assert.match(access.token, /^[A-Za-z0-9_-]{43}$/);
  const opened = await (await call('/v1/relay/host/open', { slug: 'phone-karaoke', openId: randomUUID() }, { token: access.token, headers: { 'x-tpv-room-discovery': 'yes' } })).json();
  assert.equal(opened.publicUrl, origin + '/phone-karaoke');
  const identity = { roomId: opened.roomId, generation: opened.generation };
  assert.equal((await call('/v1/relay/host/poll', identity, { token })).status, 403);
  await call('/v1/relay/host/poll', identity, { token: access.token, headers: { 'x-tpv-room-discovery': 'yes' } });
  const nearby = await (await call('/v1/mobile/nearby')).json();
  assert.equal(nearby.rooms.length, 1); assert.equal(nearby.rooms[0].slug, 'phone-karaoke');
  assert.ok(!JSON.stringify(nearby).includes(access.token)); assert.ok(!JSON.stringify(nearby).includes('127.0.0.1'));
  await call('/v1/relay/host/close', identity, { token: access.token });
  assert.equal((await (await call('/v1/mobile/nearby')).json()).rooms.length, 0);
}, false, true));

test('viewer origin is disabled by default and permits only its own read-only routes when configured', async () => {
  await fixture(async call => {
    assert.equal((await call('/room-one/screen', undefined, { host: 'booth.example.test' })).status, 400);
  });
  await fixture(async call => {
    const view = { host: 'booth.example.test', origin: 'https://booth.example.test' };
    assert.equal((await call('/room-one/screen', undefined, view)).status, 200);
    assert.equal((await call('/v1/screen-viewer.js', undefined, view)).status, 200);
    assert.equal((await call('/room-one/screen/frame', undefined, view)).status, 401);
    assert.equal((await call('/room-one/screen', undefined, { ...view, origin })).status, 403);
    assert.equal((await call('/room-one/screen', undefined, { origin: 'https://booth.example.test' })).status, 403);
    for (const path of ['/healthz', '/v1/relay/lookup/room-one', '/v1/relay/host/open', '/app/', '/room-one'])
      assert.equal((await call(path, undefined, view)).status, 404);
    assert.equal((await call('/room-one/screen', {}, view)).status, 404);
    assert.equal((await call('/room-one/screen', undefined, { ...view, method: 'HEAD' })).status, 404);
    assert.equal((await call('/room-one/screen?token=secret', undefined, view)).status, 400);
    assert.equal((await call('/room-one/screen', undefined, { host: 'evil.example.test' })).status, 400);
  }, false, false, 'https://booth.example.test');
});
test('mobile catalog is bounded read-only search and never an arbitrary URL proxy', async () => fixture(async call => {
  assert.equal((await call('/v1/mobile/catalog', { query: 'Oasis' })).status, 403);
  assert.equal((await call('/v1/mobile/catalog', { query: 'Oasis', url: 'http://private.test' }, { origin })).status, 400);
  assert.equal((await call('/v1/mobile/catalog', { query: 'O' }, { origin })).status, 400);
  assert.equal((await call('/v1/mobile/catalog', { query: '' }, { origin })).status, 400);
  assert.equal((await call('/v1/mobile/catalog', { query: '', order: 'recent' }, { origin })).status, 200);
  assert.equal((await call('/v1/mobile/catalog', { query: '', order: 'recent', source: 'karafun' }, { origin })).status, 400);
  const response = await call('/v1/mobile/catalog', { query: 'Oasis' }, { origin });
  assert.equal(response.status, 200); assert.equal((await response.json()).items[0].title, 'Oasis');
  assert.equal(response.headers.get('cache-control'), 'no-store');
  for (const source of ['karafun', 'partytyme']) {
    const legacy = await call('/v1/mobile/catalog', { query: 'Oasis', source }, { origin });
    assert.equal(legacy.status, 200);
    assert.deepEqual(await legacy.json(), { items: [], nextCursor: null });
  }
}, false, true));

async function fixture(run: (call: (path: string, value?: unknown, options?: { token?: string; origin?: string; host?: string; headers?: Record<string, string | string[]>; method?: string }) => Promise<Response>, broker: RelayBroker) => Promise<void>, trustProxy = false, mobileEnabled = false, screenOrigin?: string, mobileAccounts?: MobileAccounts) {
  const db = new DatabaseSync(':memory:');
  const broker = new RelayBroker(new RelayStore(db, { publicOrigin: origin }), { pollTimeoutMs: 500, rpcTimeoutMs: 1000, offlineAfterMs: 2000 });
  const service = await startQueueRelayService({ publicOrigin: origin, screenOrigin, owners, broker, trustProxy, port: 0, mobileEnabled, mobileAccounts, mobileCatalog: async query => ({ items: [{ id: 'youtube_Video123456', title: query, artist: 'Artist', provider: 'karaokenerds', videoId: 'Video123456' }] }),
    staticHandler: async (request, response) => {
      if (request.url !== '/singer/' && request.url !== '/assets/singer-test.js') return false;
      response.writeHead(200, { 'Content-Type': request.url.endsWith('.js') ? 'text/javascript' : 'text/html' });
      response.end(request.url === '/singer/' ? '<h1>Karaoke</h1>' : '// singer'); return true;
    }, closeDependencies: () => db.close() });
  try {
    await run(async (path, value, options = {}) => {
      const headers: Record<string, string | string[]> = { Host: options.host ?? 'queue.example.test', ...(value === undefined ? {} : { 'Content-Type': 'application/json' }),
        ...(options.token ? { Authorization: 'Bearer ' + options.token } : {}), ...(options.origin ? { Origin: options.origin } : {}), ...options.headers };
      return new Promise<Response>((resolve, reject) => {
        const request = httpRequest({ hostname: '127.0.0.1', port: service.port, path,
          method: options.method ?? (value === undefined ? 'GET' : 'POST'), headers }, response => {
          const chunks: Buffer[] = [];
          response.on('data', chunk => chunks.push(chunk)); response.once('error', reject);
          response.once('end', () => resolve(new Response(Buffer.concat(chunks), { status: response.statusCode,
            headers: Object.fromEntries(Object.entries(response.headers).filter((entry): entry is [string,string] => typeof entry[1] === 'string')) })));
        });
        request.once('error', reject); request.end(value === undefined ? undefined : JSON.stringify(value));
      });
    }, broker);
  } finally { await service.stop(); }
}

test('authenticated host long-poll routes only bounded guest operations and strips private result fields', async () => fixture(async call => {
  const opened = await call('/v1/relay/host/open', { slug: 'proper-volume', openId: randomUUID() }, { token });
  assert.equal(opened.status, 200); const room = await opened.json();
  assert.equal(room.publicUrl, origin + '/proper-volume');
  const identity = { roomId: room.roomId, generation: room.generation };
  const poll = call('/v1/relay/host/poll', identity, { token });
  for (let attempt = 0; attempt < 20; attempt++) {
    const lookup = await (await call('/v1/relay/lookup/proper-volume')).json();
    if (lookup.online) break;
    if (attempt === 19) assert.fail('host poll did not become online');
  }
  const guestPath = `/v1/relay/rooms/${room.roomId}/${room.generation}/guest/admission`;
  const guest = call(guestPath, {}, { origin });
  const batchResponse = await poll; assert.equal(batchResponse.status, 200);
  const batch = await batchResponse.json(); assert.equal(batch.roomId, room.roomId); assert.equal(batch.requests.length, 1);
  assert.equal(batch.requests[0].operation, 'admission'); assert.deepEqual(batch.requests[0].payload, {});
  assert.equal(JSON.stringify(batch).includes(token), false);
  const reply = { ...identity, responses: [{ requestId: batch.requests[0].requestId, status: 200,
    body: { showId: randomUUID(), hostEpoch: randomUUID(), revision: 1, filePath: '/private/media', notes: 'private', providerKey: 'secret' } }] };
  assert.deepEqual(await (await call('/v1/relay/host/reply', reply, { token })).json(), { ok: true });
  const result = await guest; assert.equal(result.status, 200);
  const body = await result.json(); assert.deepEqual(Object.keys(body).sort(), ['hostEpoch','revision','showId']);
  assert.deepEqual(await (await call('/v1/relay/host/reply', reply, { token })).json(), { ok: true });
  for (const capability of ['legacy', 'sources', 'metadata']) {
    const headers: Record<string, string> = {};
    if (capability !== 'legacy') headers['x-tpv-guest-catalog'] = 'sources';
    if (capability === 'metadata') headers['x-tpv-guest-song-metadata'] = '1';
    const nextPoll = call('/v1/relay/host/poll', identity, { token });
    const guestCatalog = call(guestPath.replace(/admission$/, 'catalog'), { offset: 0, limit: 50, query: '  Nada Surf  ' },
      { origin, token: 's'.repeat(43), headers });
    const catalogBatch = await (await nextPoll).json();
    assert.deepEqual(catalogBatch.requests[0].payload, { offset: 0, limit: 50, query: 'Nada Surf' });
    const baseSong = { id: 'version-0001', title: 'Popular', artist: 'Nada Surf' };
    const enrichedSong = { ...baseSong, source: 'karaokenerds', recordingId: 'youtube:Video123456' };
    const metadata = { djCode: 'PVOL', bpm: 115 };
    const catalogReply = { ...identity, responses: [{ requestId: catalogBatch.requests[0].requestId, status: 200,
      body: { revision: 1, items: [{ ...enrichedSong, metadata: { ...metadata, privatePath: '/private/track' }, ownerToken: 'private' }], nextOffset: null } }] };
    assert.deepEqual(await (await call('/v1/relay/host/reply', catalogReply, { token })).json(), { ok: true });
    const expected = capability === 'metadata' ? { ...enrichedSong, metadata } : capability === 'sources' ? enrichedSong : baseSong;
    assert.deepEqual(await (await guestCatalog).json(), { revision: 1, items: [expected], nextOffset: null });
  }
  const sourceQuery = { offset: 0, limit: 50, query: 'Nada Surf', source: 'local' };
  assert.equal((await call(guestPath.replace(/admission$/, 'catalog'), sourceQuery, { origin, token: 's'.repeat(43) })).status, 404);
  for (const scoped of [false, true]) {
    const nextPoll = call('/v1/relay/host/poll', identity, { token, headers: { 'x-tpv-guest-catalog-source-filter-host': '1' } });
    const snapshotRequest = call(guestPath.replace(/admission$/, 'snapshot'), {}, { origin, token: 's'.repeat(43),
      headers: scoped ? { 'x-tpv-guest-catalog-source-filter': '1' } : {} });
    const snapshotBatch = await (await nextPoll).json();
    const snapshotReply = { ...identity, responses: [{ requestId: snapshotBatch.requests[0].requestId, status: 200,
      body: { showId: randomUUID(), hostEpoch: randomUUID(), revision: 1, singerId: randomUUID(), singerName: 'Singer',
        catalog: [], catalogNextOffset: null, requests: [], catalogSourceFilter: true } }] };
    assert.equal((await call('/v1/relay/host/reply', snapshotReply, { token })).status, 200);
    assert.equal((await (await snapshotRequest).json()).catalogSourceFilter, scoped ? true : undefined);
  }
  const scopedPoll = call('/v1/relay/host/poll', identity, { token, headers: { 'x-tpv-guest-catalog-source-filter-host': '1' } });
  const scopedCatalog = call(guestPath.replace(/admission$/, 'catalog'), sourceQuery, { origin, token: 's'.repeat(43) });
  const sourceBatch = await (await scopedPoll).json();
  assert.deepEqual(sourceBatch.requests[0].payload, sourceQuery);
  assert.equal((await call('/v1/relay/host/reply', { ...identity, responses: [{ requestId: sourceBatch.requests[0].requestId,
    status: 200, body: { revision: 1, items: [], nextOffset: null } }] }, { token })).status, 200);
  assert.equal((await scopedCatalog).status, 200);
  assert.equal((await call('/v1/relay/host/close', identity, { token })).status, 200);
  assert.equal((await call(guestPath, {}, { origin })).status, 410);
}));

test('internet singer screen accepts only the owner and ends on stop or room close', async () => fixture(async call => {
  const opened = await call('/v1/relay/host/open', { slug: 'screen-test', openId: randomUUID() }, { token });
  const room = await opened.json(), identity = { roomId: room.roomId, generation: room.generation }, streamId = randomUUID();
  const viewerId = randomUUID();
  const secret = 'z'.repeat(43), viewerDigest = createHash('sha256').update(secret).digest('hex');
  const command = { ...identity, streamId, action: 'start', viewerDigest };
  assert.equal((await call('/v1/relay/host/screen', command)).status, 401);
  assert.equal((await call('/v1/relay/host/screen', { ...command, generation: randomUUID() }, { token })).status, 410);
  const started = await call('/v1/relay/host/screen', command, { token });
  assert.equal(started.status, 200); assert.deepEqual(await started.json(), { ok: true, viewerOrigin: 'https://booth.example.test' });
  const frame = { ...identity, streamId, action: 'frame', sequence: 1, frame: Buffer.from([255, 216, 255, 217]).toString('base64') };
  assert.equal((await call('/v1/relay/host/screen', { ...frame, frame: 'not-base64' }, { token })).status, 400);
  assert.equal((await call('/v1/relay/host/screen', frame, { token })).status, 200);
  const poll = call('/v1/relay/host/poll', identity, { token });
  for (let attempt = 0; attempt < 20; attempt++) {
    if ((await (await call('/v1/relay/lookup/screen-test')).json()).online) break;
    if (attempt === 19) assert.fail('host did not become online');
  }
  const page = await call('/screen-test/screen');
  assert.equal(page.status, 200); assert.match(page.headers.get('content-security-policy')!, /frame-ancestors 'none'/);
  const script = await (await call('/v1/screen-viewer.js')).text();
  let outgoing: { path: string; options: RequestInit } | undefined, erased = false;
  const img = { hidden: true, src: '' }, notice = { hidden: false, textContent: '' };
  runInNewContext(script, { document: { querySelector: (selector: string) => selector === 'img' ? img : notice },
    location: { pathname: '/screen-test/screen', hash: '#' + secret }, history: { replaceState: () => { erased = true; } },
    sessionStorage: { setItem() {}, getItem() { return null; } }, crypto: { randomUUID },
    fetch: async (path: string, options: RequestInit) => { outgoing = { path, options }; return new Response(new Blob(['x'], { type: 'image/jpeg' })); },
    URL: { createObjectURL: () => 'blob:test', revokeObjectURL() {} }, AbortSignal, setTimeout() {} });
  for (let i = 0; i < 10 && !outgoing; i++) await Promise.resolve();
  assert.equal(erased, true); assert.equal(outgoing?.path, '/screen-test/screen/frame');
  assert.equal((outgoing?.options.headers as Record<string, string>).Authorization, `Bearer ${secret}`);
  assert.ok(!outgoing?.path.includes(secret), 'The viewing capability must not enter the request URL or access log.');
  assert.equal((await call('/screen-test/screen/frame')).status, 401);
  assert.equal((await call('/screen-test/screen/frame', undefined, { token: 'y'.repeat(43), headers: { 'X-TPV-Screen-Viewer': viewerId } })).status, 404);
  const image = await call('/screen-test/screen/frame', undefined, { token: secret, headers: { 'X-TPV-Screen-Viewer': viewerId } });
  assert.equal(image.status, 200);
  const boothImage = await call('/screen-test/screen/frame', undefined, { host: 'booth.example.test', origin: 'https://booth.example.test', token: secret, headers: { 'X-TPV-Screen-Viewer': viewerId } });
  assert.equal(boothImage.status, 200); assert.equal(boothImage.headers.get('content-type'), 'image/jpeg');
  assert.equal((await call('/screen-test/screen/frame', undefined, { host: 'booth.example.test', token: 'x'.repeat(43), headers: { 'X-TPV-Screen-Viewer': viewerId } })).status, 404);
  for (let i = 0; i < 4; i++) assert.equal((await call('/screen-test/screen/frame', undefined, { token: secret, headers: { 'X-TPV-Screen-Viewer': randomUUID() } })).status, 200); assert.equal(image.headers.get('content-type'), 'image/jpeg');
  assert.equal(image.headers.get('cache-control'), 'no-store');
  assert.equal((await call('/v1/relay/host/screen', { ...identity, streamId, action: 'stop' }, { token })).status, 200);
  assert.equal((await call('/screen-test/screen/frame', undefined, { token: secret, headers: { 'X-TPV-Screen-Viewer': viewerId } })).status, 404);
  assert.equal((await call('/v1/relay/host/screen', command, { token })).status, 410);
  const nextId = randomUUID();
  assert.equal((await call('/v1/relay/host/screen', { ...command, streamId: nextId }, { token })).status, 200);
  assert.equal((await call('/v1/relay/host/screen', { ...frame, streamId: nextId }, { token })).status, 200);
  assert.equal((await call('/v1/relay/host/close', identity, { token })).status, 200);
  assert.equal((await call('/screen-test/screen/frame', undefined, { token: secret, headers: { 'X-TPV-Screen-Viewer': viewerId } })).status, 404);
  await poll;
}, false, false, 'https://booth.example.test'));

test('host credentials, origins, identities and operation allowlists are enforced before dispatch', async () => fixture(async call => {
  const open = { slug: 'karaoke-night', openId: randomUUID() };
  assert.equal((await call('/v1/relay/host/open', open)).status, 401);
  assert.equal((await call('/v1/relay/host/open', open, { token: 'wrong' })).status, 401);
  assert.equal((await call('/v1/relay/host/open', open, { token, origin: 'https://attacker.test' })).status, 403);
  assert.equal((await call('/v1/relay/host/open', open, { token, host: 'attacker.test' })).status, 400);
  const room = await (await call('/v1/relay/host/open', open, { token })).json();
  const identity = { roomId: room.roomId, generation: room.generation };
  assert.equal((await call('/v1/relay/host/poll', identity, { token: second })).status, 403);
  assert.equal((await call('/v1/relay/host/open', { ...open, openId: randomUUID() }, { token: second })).status, 409);
  const base = `/v1/relay/rooms/${room.roomId}/${room.generation}/guest/`;
  assert.equal((await call(base + 'admission', {})).status, 403);
  assert.equal((await call(base + 'admission', {}, { origin: 'https://attacker.test' })).status, 403);
  assert.equal((await call(base + 'admin', {}, { origin })).status, 400);
  assert.equal((await call(base + 'snapshot', {}, { origin })).status, 400);
  assert.equal((await call(base + 'request', { command: { type: 'play', filePath: '/secret' } }, { origin, token: second })).status, 400);
  assert.equal((await call('/v1/relay/host/open', { ...open, extra: '/private' }, { token })).status, 400);
  assert.equal((await call('/v1/relay/host/open', { slug: 'admin', openId: randomUUID() }, { token })).status, 400);
}));

test('only the singer asset allowlist and clean custom slug paths are served', async () => fixture(async call => {
  assert.equal((await call('/')).status, 200);
  const health = await call('/healthz');
  assert.equal(health.status, 200);
  assert.equal((await health.json()).version, appVersion);
  assert.match(await (await call('/my-karaoke')).text(), /Karaoke/);
  assert.match(await (await call('/my-karaoke/')).text(), /Karaoke/);
  assert.equal((await call('/assets/singer-test.js')).status, 200);
  assert.equal((await call('/assets/unknown.js')).status, 404);
  for (const path of ['/admin','/api/v1/snapshot','/my-karaoke/extra','/assets/main.js?secret=x','/my-karaoke?token=x']) assert.ok((await call(path)).status >= 400, path);
  assert.equal((await call('/v1/relay/host/open', 'x'.repeat(8193), { token })).status, 413);
  assert.equal((await call('/healthz', undefined, { method: 'OPTIONS' })).status, 405);
}));

test('trusted client IP is required and cannot be a forwarded chain', async () => fixture(async call => {
  assert.equal((await call('/healthz')).status, 400);
  assert.equal((await call('/healthz', undefined, { headers: { 'X-TPV-Client-IP': '198.51.100.8, 127.0.0.1' } })).status, 400);
  assert.equal((await call('/healthz', undefined, { headers: { 'X-TPV-Client-IP': '198.51.100.8' } })).status, 200);
}, true));

test('rate limits reject excess traffic and reset only after their monotonic window', () => {
  let now = 10; const limiter = new RelayRateLimits(() => now);
  assert.equal(limiter.take('client', 2, 100), true); assert.equal(limiter.take('client', 2, 100), true); assert.equal(limiter.take('client', 2, 100), false);
  now = 109; assert.equal(limiter.take('client', 2, 100), false);
  now = 110; assert.equal(limiter.take('client', 2, 100), true);
  now = -1; assert.equal(limiter.take('client', 2, 100), false);
});

test('failed revocation still closes the listener and dependencies exactly once', async () => {
  let closed = 0;
  const broker = { stop() { throw new Error('private-database-failure'); } } as unknown as RelayBroker;
  const service = await startQueueRelayService({ publicOrigin: origin, owners, broker, port: 0,
    staticHandler: async () => false, closeDependencies: () => { closed++; } });
  await assert.rejects(service.stop(), /Relay shutdown failed/);
  await assert.rejects(service.stop(), /Relay shutdown failed/);
  assert.equal(closed, 1);
  await assert.rejects(fetch(`http://127.0.0.1:${service.port}`));
});
