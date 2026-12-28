import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SINGER_ON_HOLD } from '../../src/domain/singer-availability';
import { parseGuestCatalog, parseGuestSnapshot } from '../../src/remote/guest-response';
import {
  RELAY_OPERATIONS, RESERVED_SLUGS, isRelaySecret, isRelaySlug, isRelayUuid,
  parseGuestRequest, parseHostOpen, parseHostReplyEnvelope, parseRoomIdentity, projectGuestResponse,
} from '../../src/relay/protocol';

const roomId = 'e3b0c442-98fc-4c14-9afb-f4c8996fb924';
const generation = '27ae41e4-649b-434c-b934-ca495991b785';
const requestId = '142bc9d6-36ee-45c1-a932-8eb11fd7619d';
const secret = 's'.repeat(43);
const identity = { roomId, generation };
const command = { commandId: 'command-0001', showId: 'show-00001', hostEpoch: 'epoch-0001', expectedRevision: 3 };
const song = { id: 'version-001', title: 'Amateur', artist: 'Nada Surf' };
const snapshot = { showId: command.showId, hostEpoch: command.hostEpoch, revision: 3, singerId: 'singer-0001', singerName: 'Singer',
  catalog: [song], catalogNextOffset: null, requests: [{ id: 'request-001', versionId: song.id, status: 'accepted' }],
  unavailableUntilMs: 0, serverNowMs: 1_794_437_000_000, requestsTruncated: false };

test('slug, UUID and bearer validation bound canonical public and private identities', () => {
  for (const value of ['abc', 'tpv-karaoke', 'a--b', 'a'.repeat(48)]) assert.equal(isRelaySlug(value), true);
  for (const value of [...RESERVED_SLUGS, '', 'ab', 'a'.repeat(49), '-room', 'room-', 'Aroom', 'a/b', 'a%2fb', 'a\nb']) assert.equal(isRelaySlug(value), false);
  assert.equal(isRelayUuid(roomId), true);
  for (const value of ['room-0001', '00000000-0000-0000-0000-000000000000', roomId + '/']) assert.equal(isRelayUuid(value), false);
  assert.equal(isRelaySecret(secret), true);
  for (const value of [secret.slice(1), secret + 'x', secret.slice(1) + '+', secret.slice(1) + '=', secret + '\n', null]) assert.equal(isRelaySecret(value), false);
});

test('host open and room identity parsers reject extra authority fields', () => {
  assert.deepEqual(parseHostOpen({ slug: 'proper-volume', openId: requestId }), { slug: 'proper-volume', openId: requestId });
  assert.deepEqual(parseRoomIdentity(identity), identity);
  for (const input of [{ slug: 'proper-volume', openId: requestId, owner: 'other' }, { slug: 'admin', openId: requestId }, { slug: 'proper-volume', openId: 'no-uuid' }, null]) assert.equal(parseHostOpen(input), null);
  assert.equal(parseRoomIdentity({ ...identity, token: secret }), null);
  assert.equal(parseRoomIdentity({ ...identity, generation: 'old' }), null);
});

test('guest DTOs expose only the existing scoped guest operations and exact payloads', () => {
  const cases = [
    ['admission', {}, undefined],
    ['join', { joinId: 'join-00001', resumeSecret: secret, name: 'Guest', expectedRevision: 0 }, undefined],
    ['resume', { resumeSecret: secret }, undefined],
    ['snapshot', {}, secret],
    ['song-offers', {}, secret],
    ['song-invitations', {}, secret],
    ['cohost', {}, secret],
    ['account-contact', { action: 'read', accountKey: 'a'.repeat(64) }, secret],
    ['moderation', {}, secret],
    ['catalog', { offset: 0, limit: 100 }, secret],
    ['outcome', { commandId: command.commandId }, secret],
    ['request', { command: { ...command, versionId: song.id } }, secret],
    ['withdraw', { command: { ...command, requestId: 'request-001' } }, secret],
    ['availability', { command: { ...command, minutes: 60 } }, secret],
    ['applause', { command }, secret],
    ['photo', { command: { ...command, dataUrl: 'data:image/jpeg;base64,/9j/2Q==' } }, secret],
    ['missing-request', { command: { commandId: command.commandId, title: 'Song', artist: '' } }, secret],
  ] as const;
  assert.equal(cases.length, RELAY_OPERATIONS.length);
  for (const [operation, payload, session] of cases) {
    assert.deepEqual(parseGuestRequest(operation, payload, session), { operation, payload, ...(session ? { session } : {}) });
    assert.equal(parseGuestRequest(operation, { ...payload, actor: { role: 'host' } }, session), null);
    assert.equal(parseGuestRequest(operation, payload, session ? 'bad-token' : secret), null);
  }
  for (const operation of ['host', 'play', 'stop', 'readFile', '/api/v1/request', '__proto__']) assert.equal(parseGuestRequest(operation, {}, secret), null);
  assert.equal(parseGuestRequest('join', { joinId: 'join-00001', resumeSecret: secret, name: 'Guest', expectedRevision: 0, invitation: secret }), null);
});

test('duet and challenge invite commands are available only through the separate negotiated operation', () => {
  const offer = { ...command, action: 'offer', targetId: 'singer-0002', versionId: song.id, mode: 'duet' };
  assert.equal(parseGuestRequest('song-offers', { command: offer }, secret), null);
  assert.deepEqual(parseGuestRequest('song-invitations', { command: offer }, secret)?.payload, { command: offer });
  assert.equal(parseGuestRequest('song-invitations', { command: { ...offer, mode: 'unknown' } }, secret), null);
  assert.equal(parseGuestRequest('song-invitations', { command: { ...offer, requesterId: 'singer-0001' } }, secret), null);
  assert.equal(parseGuestRequest('song-invitations', { command: { ...command, action: 'claim', offerId: requestId } }, secret), null);
  const board = { revision: 3, pointsEnabled: true, singers: [], offers: [{
    id: 'invite-0001', title: 'Amateur', artist: 'Nada Surf', requester: 'Other Singer', status: 'offered', direction: 'incoming', mode: 'duet',
  }] };
  assert.equal(projectGuestResponse('song-offers', 200, board), null, 'A legacy offer board cannot accept mode-specific fields.');
  assert.deepEqual(projectGuestResponse('song-invitations', 200, board)?.body, board);
  const eligibleBoard = { ...board, singers: [{ id: 'singer-0002', name: 'Other Singer', invitationEligible: true }] };
  assert.deepEqual(projectGuestResponse('song-invitations', 200, eligibleBoard)?.body, eligibleBoard);
  assert.equal(projectGuestResponse('song-offers', 200, { ...eligibleBoard, offers: [] }), null);
  assert.equal(projectGuestResponse('song-invitations', 200, { ...eligibleBoard, singers: [
    { ...eligibleBoard.singers[0], invitationEligible: false }] }), null);
  assert.equal(projectGuestResponse('song-invitations', 200, { ...board, offers: [{ ...board.offers[0], status: 'open', direction: 'open' }] }), null);
  const hostSnapshot = { ...snapshot, songOffersEnabled: true, songInvitationsEnabled: true };
  assert.equal(projectGuestResponse('snapshot', 200, hostSnapshot)?.body?.songInvitationsEnabled, true);
  const legacy = projectGuestResponse('snapshot', 200, hostSnapshot, true, true, true, true, true, true, true, true, true, true, true, true, false);
  assert.equal(legacy?.body?.songInvitationsEnabled, undefined);
  assert.equal(legacy?.body?.songOffersEnabled, true);
});

test('room moderation requests cannot supply actor identities or host actions', () => {
  const { commandId, showId, hostEpoch } = command;
  const report = { commandId, showId, hostEpoch, action: 'report',
    target: { kind: 'photo', id: 'photo-event-0001' }, reason: 'inappropriate' };
  assert.deepEqual(parseGuestRequest('moderation', { command: report }, secret),
    { operation: 'moderation', payload: { command: report }, session: secret });
  for (const change of [
    { reporterId: 'singer-0002' }, { action: 'resolve' }, { reason: 'raw details' },
    { target: { ...report.target, dataUrl: 'image-content' } },
  ]) {
    assert.equal(parseGuestRequest('moderation', { command: { ...report, ...change } }, secret), null);
  }
  for (const action of ['block', 'unblock']) {
    const block = { commandId, showId, hostEpoch, action, singerId: 'singer-0002' };
    assert.deepEqual(parseGuestRequest('moderation', { command: block }, secret)?.payload, { command: block });
  }
});

test('room moderation responses expose only room references and a private submit receipt', () => {
  const publicView = { members: [{ id: 'singer-0002', name: 'Example singer' }], blocked: [],
    photos: [{ id: 'photo-event-0001', name: 'Example singer', displayedAt: 1_794_437_000_000 }] };
  const reply = { view: publicView, receipt: { id: 'report-0001' } };
  assert.deepEqual(projectGuestResponse('moderation', 200, reply), { status: 200, body: reply });
  assert.equal(projectGuestResponse('moderation', 200, { ...reply, reports: [] }), null);
  assert.equal(projectGuestResponse('moderation', 200, { view: { ...publicView,
    photos: [{ ...publicView.photos[0], dataUrl: 'image-content' }] } }), null);
  assert.equal(projectGuestResponse('moderation', 200, { view: { ...publicView,
    blocked: [{ id: 'singer-0002', name: 'Example singer', accountKey: 'private' }] } }), null);
  assert.deepEqual(projectGuestResponse('moderation', 400, { error: 'private error details' }),
    { status: 400, body: { error: 'Request could not be completed.' } });
});

test('guest commands reject hidden host fields, invalid counters and unsafe bounds', () => {
  const request = { command: { ...command, versionId: song.id } };
  for (const mutation of [{ actor: { role: 'host' } }, { type: 'skip' }, { confirmed: true }, { expectedRevision: -1 }, { expectedRevision: 0.5 }, { commandId: 'short' }, { hostEpoch: 'a'.repeat(129) }]) {
    assert.equal(parseGuestRequest('request', { command: { ...request.command, ...mutation } }, secret), null);
  }
  for (const values of [{ offset: -1, limit: 50 }, { offset: Number.MAX_SAFE_INTEGER + 1, limit: 50 }, { offset: 0, limit: 101 }, { offset: 0, limit: 0 }]) assert.equal(parseGuestRequest('catalog', values, secret), null);
  assert.ok(parseGuestRequest('withdraw', { command: { ...command, requestId: 'r'.repeat(500) } }, secret));
  assert.equal(parseGuestRequest('withdraw', { command: { ...command, requestId: 'r'.repeat(501) } }, secret), null);
  assert.equal(parseGuestRequest('availability', { command: { ...command, minutes: 61 } }, secret), null);
  assert.equal(parseGuestRequest('missing-request', { command: { commandId: command.commandId, title: 'x'.repeat(201), artist: '' } }, secret), null);
  assert.equal(parseGuestRequest('join', { joinId: 'join-00001', resumeSecret: secret, name: 'bad\nname', expectedRevision: 0 }), null);
  const deep: Record<string, unknown> = {}; let cursor = deep;
  for (let i = 0; i < 20; i++) { cursor.next = {}; cursor = cursor.next as Record<string, unknown>; }
  assert.equal(parseGuestRequest('snapshot', deep, secret), null);
});

test('guest pitch and tempo are validated on request and negotiated only for newer snapshot consumers', () => {
  const adjusted = { command: { ...command, versionId: song.id, adjustments: { key: -6, tempo: 125 } } };
  assert.deepEqual(parseGuestRequest('request', adjusted, secret), { operation: 'request', payload: adjusted, session: secret });
  for (const adjustments of [null, [], {}, { key: -7 }, { tempo: 74 }, { tempo: 101.25 }, { key: '2' }, { key: 2, path: '/private' }])
    assert.equal(parseGuestRequest('request', { command: { ...adjusted.command, adjustments } }, secret), null);
  const capable = { ...snapshot, requestAdjustments: true };
  assert.equal(parseGuestSnapshot(projectGuestResponse('snapshot', 200, capable)?.body).requestAdjustments, true);
  assert.equal(parseGuestSnapshot(projectGuestResponse('snapshot', 200, capable, true, true, true, true, false)?.body).requestAdjustments, undefined);
  assert.throws(() => parseGuestSnapshot({ ...snapshot, requestAdjustments: 'true' }));
  assert.throws(() => parseGuestSnapshot({ ...snapshot, requestAdjustmentsAllSources: true }));
  assert.throws(() => parseGuestSnapshot({ ...capable, requestAdjustmentsAllSources: false }));
});

test('paid catalog availability is a bounded optional subset negotiated by guests', () => {
  const capable = { ...snapshot, sources: ['local', 'partytyme'], subscribedSources: ['partytyme'] };
  assert.deepEqual(parseGuestSnapshot(projectGuestResponse('snapshot', 200, capable)?.body).subscribedSources, ['partytyme']);
  const legacy = projectGuestResponse('snapshot', 200, capable, true, true, true, true, true, false);
  assert.equal(parseGuestSnapshot(legacy?.body).subscribedSources, undefined);
  assert.deepEqual(parseGuestSnapshot(legacy?.body).sources, ['local', 'partytyme']);
  for (const subscribedSources of [['local'], ['karafun'], ['partytyme', 'partytyme'], 'partytyme']) {
    assert.equal(projectGuestResponse('snapshot', 200, { ...capable, subscribedSources }), null);
    assert.throws(() => parseGuestSnapshot({ ...capable, subscribedSources }));
  }
});

test('catalog source scoping validates the source and is negotiated without changing legacy snapshots', () => {
  const query = { offset: 0, limit: 50, query: '  Nada Surf  ', source: 'local' };
  assert.deepEqual(parseGuestRequest('catalog', query, secret)?.payload, { ...query, query: 'Nada Surf' });
  for (const source of [null, '', [], 'all', 'host', '/private', 'LOCAL']) {
    assert.equal(parseGuestRequest('catalog', { ...query, source }, secret), null);
  }
  assert.deepEqual(parseGuestRequest('catalog', { offset: 0, limit: 10, source: 'dropbox' }, secret)?.payload,
    { offset: 0, limit: 10, source: 'dropbox' });
  const capable = { ...snapshot, catalogSourceFilter: true };
  assert.equal(parseGuestSnapshot(projectGuestResponse('snapshot', 200, capable)?.body).catalogSourceFilter, true);
  const legacy = projectGuestResponse('snapshot', 200, capable, true, true, true, true, true, true, true, true, true, true, true, false);
  assert.deepEqual(legacy?.body, snapshot);
  assert.equal(projectGuestResponse('snapshot', 200, { ...snapshot, catalogSourceFilter: false }), null);
  assert.throws(() => parseGuestSnapshot({ ...snapshot, catalogSourceFilter: false }));
});

test('co-host replacement search preserves verified source tags and supports legacy replies', () => {
  const show = { showId: snapshot.showId, hostEpoch: snapshot.hostEpoch, revision: 3, liveQueue: true, volume: 1,
    singers: [], upcoming: [], pending: [], playback: null };
  const legacy = { role: 'session', show, songs: [song] };
  assert.deepEqual(projectGuestResponse('cohost', 200, legacy)?.body, legacy);
  const capable = { ...legacy, show: { ...show, subscribedSources: ['partytyme'] },
    songs: [{ ...song, source: 'partytyme', privateFile: 'not guest data' }] };
  assert.deepEqual(projectGuestResponse('cohost', 200, capable)?.body,
    { ...capable, songs: [{ ...song, source: 'partytyme' }] });
  assert.equal(projectGuestResponse('cohost', 200, { ...capable, show: { ...show, subscribedSources: ['local'] } }), null);
});

test('response projection strips private fields at every approved nesting level', () => {
  const privateFields = { token: 'private-owner-key', path: '/private/music.mp4', notes: 'private host notes' };
  assert.deepEqual(projectGuestResponse('admission', 200, { showId: command.showId, hostEpoch: command.hostEpoch, revision: 3, ...privateFields }),
    { status: 200, body: { showId: command.showId, hostEpoch: command.hostEpoch, revision: 3 } });
  assert.deepEqual(projectGuestResponse('join', 200, { session: secret, singerId: 'singer-0001', ...privateFields }), { status: 200, body: { session: secret, singerId: 'singer-0001' } });
  const result = projectGuestResponse('snapshot', 200, { ...snapshot, ...privateFields,
    catalog: [{ ...song, ...privateFields }], requests: [{ ...snapshot.requests[0], ...privateFields }] });
  assert.deepEqual(result, { status: 200, body: snapshot });
  assert.doesNotMatch(JSON.stringify(result), /private-owner|private\/|private host/);
  assert.deepEqual(projectGuestResponse('catalog', 200, { revision: 3, items: [{ ...song, ...privateFields }], nextOffset: null, ...privateFields }),
    { status: 200, body: { revision: 3, items: [song], nextOffset: null } });
  assert.deepEqual(projectGuestResponse('request', 200, { ok: true, revision: 4, ...privateFields }), { status: 200, body: { ok: true, revision: 4 } });
});

test('error projections never forward raw exceptions and preserve only explicit join conflicts', () => {
  assert.deepEqual(projectGuestResponse('request', 400, { error: '/private/password', stack: 'sensitive stack' }),
    { status: 400, body: { error: 'Request could not be completed.' } });
  assert.equal(projectGuestResponse('request', 200, new Error('/private/password')), null);
  assert.deepEqual(projectGuestResponse('join', 409, { error: 'REVISION_CONFLICT', private: 'secret' }), { status: 409, body: { error: 'REVISION_CONFLICT' } });
  for (const code of ['NAME_TAKEN', 'SINGER_PERFORMING']) {
    assert.deepEqual(projectGuestResponse('join', 409, { error: code, private: 'secret' }), { status: 409, body: { error: code } });
    assert.deepEqual(projectGuestResponse('join', 409, { error: code }, true, true, true, true, true, true, false),
      { status: 409, body: { error: 'REVISION_CONFLICT' } });
  }
  assert.equal(projectGuestResponse('request', 409, { error: 'REVISION_CONFLICT' }), null);
  assert.equal(projectGuestResponse('join', 409, { error: '/private/password' }), null);
  assert.equal(projectGuestResponse('join', 500, { error: '/private/password' }), null);
  assert.deepEqual(projectGuestResponse('outcome', 200, null), { status: 200, body: null });
  assert.deepEqual(projectGuestResponse('outcome', 200, { ok: false, code: 'REVISION_CONFLICT', message: 'Show state has changed', revision: 4, notes: 'private' }),
    { status: 200, body: { ok: false, code: 'REVISION_CONFLICT', message: 'Show state has changed', revision: 4 } });
});

test('response schemas enforce song, request, status, timestamp and JSON depth limits', () => {
  assert.ok(projectGuestResponse('catalog', 200, { revision: 0, items: Array.from({ length: 100 }, (_, i) => ({ ...song, id: `version-${String(i).padStart(4, '0')}` })), nextOffset: 100 }));
  for (const replacement of [{ catalog: Array(101).fill(song) }, { catalog: [{ ...song, title: 't'.repeat(501) }] },
    { requests: Array(51).fill(snapshot.requests[0]) }, { requests: [{ ...snapshot.requests[0], status: 'host' }] },
    { requests: [snapshot.requests[0], snapshot.requests[0]] }, { serverNowMs: Number.NaN }, { unavailableUntilMs: -1 }, { revision: -1 }, { requestsTruncated: 'yes' }]) {
    assert.equal(projectGuestResponse('snapshot', 200, { ...snapshot, ...replacement }), null);
  }
  const cycle: Record<string, unknown> = {}; cycle.self = cycle;
  assert.equal(projectGuestResponse('snapshot', 200, cycle), null);
  assert.equal(projectGuestResponse('request', 200, { ok: false, code: 'INVALID', message: 'm'.repeat(501), revision: 0 }), null);
});

test('the existing relay snapshot accepts and preserves the reserved host hold deadline', () => {
  const response = projectGuestResponse('snapshot', 200, { ...snapshot, unavailableUntilMs: SINGER_ON_HOLD });
  assert.ok(response);
  assert.equal(parseGuestSnapshot(response.body).unavailableUntilMs, SINGER_ON_HOLD);
  assert.equal(parseGuestRequest('availability', { command: { ...command, minutes: SINGER_ON_HOLD } }, secret), null);
});

test('guest recording details survive the relay and stay absent for clients without metadata support', () => {
  const metadata = { djCode: 'PVOL', bpm: 94, musicalKey: 'A minor', dateAdded: '2026-11-30', isDuet: false };
  const catalog = { revision: 3, items: [{ ...song, metadata: { ...metadata,
    brand: 'C:\\private\\file', catalogNumber: 'https://private.test/path', filePath: '/private/song', durationSeconds: 200000 } }], nextOffset: null };
  const response = projectGuestResponse('catalog', 200, catalog);
  assert.deepEqual(response?.body, { ...catalog, items: [{ ...song, metadata }] });
  assert.deepEqual(parseGuestCatalog(response?.body, 0, 50).items, [{ ...song, metadata }]);
  assert.deepEqual(projectGuestResponse('catalog', 200, catalog, true, true, true, false)?.body, { ...catalog, items: [song] });
});

test('source metadata is projected for capable clients and stripped from legacy replies', () => {
  const recording = { ...song, source: 'karaokenerds', recordingId: 'youtube:abcdefghijk' };
  const namedRequest = { ...snapshot.requests[0], title: song.title, artist: song.artist };
  const enriched = { ...snapshot, catalog: [recording], sources: ['karaokenerds', 'partytyme'], requests: [namedRequest] };
  const raw = { ...enriched, providerAccount: 'private', catalog: [{ ...recording, filePath: '/private/song' }],
    requests: [{ ...namedRequest, filePath: '/private/song' }] };
  assert.deepEqual(projectGuestResponse('snapshot', 200, raw), { status: 200, body: enriched });
  assert.deepEqual(projectGuestResponse('snapshot', 200, raw, false), { status: 200, body: snapshot });
  assert.deepEqual(parseGuestSnapshot(enriched).sources, enriched.sources);
  assert.deepEqual(parseGuestSnapshot(enriched).requests, [namedRequest]);
  assert.deepEqual(parseGuestSnapshot(snapshot).catalog, [song]);
  assert.throws(() => parseGuestSnapshot({ ...enriched, requests: [{ ...namedRequest, artist: undefined }] }));
  assert.equal(projectGuestResponse('snapshot', 200, { ...enriched, requests: [{ ...namedRequest, artist: undefined }] }), null);
  const catalog = { revision: 3, items: [recording], nextOffset: null };
  assert.deepEqual(parseGuestCatalog(catalog, 0, 50), catalog);
  assert.deepEqual(projectGuestResponse('catalog', 200, catalog, false)?.body, { ...catalog, items: [song] });
  for (const invalid of [null, ['karaokenerds', 'karaokenerds'], ['http://private'], Array(1)]) {
    assert.equal(projectGuestResponse('snapshot', 200, { ...enriched, sources: invalid }), null);
    assert.throws(() => parseGuestSnapshot({ ...enriched, sources: invalid }));
  }
  for (const invalid of [{ ...recording, source: 'unknown' }, { ...recording, source: 'karafun' },
    { ...recording, recordingId: 'sha256:' + 'a'.repeat(64) }, { ...recording, recordingId: 'http://private' }]) {
    const value = { ...catalog, items: [invalid] };
    assert.equal(projectGuestResponse('catalog', 200, value), null);
    assert.throws(() => parseGuestCatalog(value, 0, 50));
  }
});

test('host reply envelope is bounded, strict and separately projects by the pending operation', () => {
  const reply = { ...identity, responses: [{ requestId, status: 200 as const, body: { ok: true, revision: 4, secret: 'never-forward' } }] };
  assert.deepEqual(parseHostReplyEnvelope(reply), reply);
  const parsed = parseHostReplyEnvelope(reply)!;
  assert.deepEqual(projectGuestResponse('request', parsed.responses[0].status, parsed.responses[0].body), { status: 200, body: { ok: true, revision: 4 } });
  for (const value of [{ ...reply, owner: secret }, { ...reply, responses: [] }, { ...reply, responses: Array(9).fill(reply.responses[0]) },
    { ...reply, responses: [reply.responses[0], reply.responses[0]] }, { ...reply, responses: [{ ...reply.responses[0], status: 500 }] },
    { ...reply, responses: [{ ...reply.responses[0], requestId: 'not-a-uuid' }] }, { ...reply, responses: [{ ...reply.responses[0], operation: 'skip' }] }]) assert.equal(parseHostReplyEnvelope(value), null);
  const deep = { ...reply, responses: [{ ...reply.responses[0], body: { next: { next: { next: { next: { next: { next: { next: {} } } } } } } } }] };
  assert.equal(parseHostReplyEnvelope(deep), null);
});


test('catalog search remains authenticated, bounded, and strictly scoped', () => {
  for (const [query, normalized] of [
    ['Nada Surf', 'Nada Surf'], ['  Nada Surf  ', 'Nada Surf'], ['\u00a0Nada  Surf\u2003', 'Nada  Surf'],
    ['', ''], ['   ', ''], ['x'.repeat(200), 'x'.repeat(200)],
  ]) assert.deepEqual(parseGuestRequest('catalog',{offset:0,limit:50,query},secret),
    {operation:'catalog',payload:{offset:0,limit:50,query:normalized},session:secret});
  assert.deepEqual(parseGuestRequest('catalog',{offset:0,limit:50},secret),
    {operation:'catalog',payload:{offset:0,limit:50},session:secret});
  for (const query of ['x'.repeat(201), ' '.repeat(201), ' ' + 'x'.repeat(199) + ' ',
    'bad\nquery', '\tsong', 'song\r', '\u0000song', 'song\u007f', 'song\ufffd', 12, null])
    assert.equal(parseGuestRequest('catalog',{offset:0,limit:50,query},secret),null);
  assert.equal(parseGuestRequest('catalog',{offset:0,limit:50,query:'song'}),null);
  assert.equal(parseGuestRequest('catalog',{offset:0,limit:50,query:'song',path:'/private'},secret),null);
});

test('guest stage projection strips private metadata and tolerates legacy negotiation', () => {
  const ownRequestId = snapshot.requests[0].id;
  const stage = {
    nowPlaying: { title: 'Song on stage', artist: 'Artist', singer: 'Public Singer', versionId: song.id, status: 'playing',
      timing: { position: 90, duration: 240 } },
    queue: [{ title: 'Next song', artist: 'Artist', singer: 'Singer', position: 1, status: 'preparing', ownRequestId }],
    queueTruncated: false,
    playbackDeferrals: [{ requestId: ownRequestId, revision: snapshot.revision }],
  };
  const result = projectGuestResponse('snapshot', 200, { ...snapshot, stage: {
    ...stage, image: 'private-image', nowPlaying: { ...stage.nowPlaying, email: 'private@example.com', timing: { ...stage.nowPlaying.timing, generation: 'private-generation' } },
    queue: [{ ...stage.queue[0], session: secret, singerId: 'private-id' }],
    playbackDeferrals: [{ ...stage.playbackDeferrals[0], reason: '/private/media.mp4' }],
  } });
  assert.deepEqual(result, { status: 200, body: { ...snapshot, stage } });
  assert.deepEqual(parseGuestSnapshot(result?.body).stage, stage);
  assert.deepEqual(projectGuestResponse('snapshot', 200, { ...snapshot, stage }, true, false), { status: 200, body: snapshot });
  assert.equal(projectGuestResponse('snapshot', 200, { ...snapshot, stage: { ...stage, queue: [{ ...stage.queue[0], position: 2 }] } }), null);
  assert.equal(projectGuestResponse('snapshot', 200, { ...snapshot,
    stage: { ...stage, nowPlaying: { ...stage.nowPlaying, timing: { position: 999, duration: 240 } } } }), null);
  assert.equal(projectGuestResponse('snapshot', 200, { ...snapshot, stage: { ...stage, queue: Array(31).fill(stage.queue[0]) } }), null);
  assert.equal(projectGuestResponse('snapshot', 200, { ...snapshot, stage: {
    ...stage, playbackDeferrals: [stage.playbackDeferrals[0], stage.playbackDeferrals[0]],
  } }), null);
});
