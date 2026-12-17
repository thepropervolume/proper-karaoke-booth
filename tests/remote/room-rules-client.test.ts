import { strict as assert } from 'node:assert';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { PHOTO_LIVE_HEADER, PHOTO_REVIEW_HEADER } from '../../src/domain/photo';
import { ROOM_RULES_ACCEPTED_HEADER, ROOM_RULES_CLIENT_HEADER, ROOM_RULES_VERSION } from '../../src/domain/room-rules';
import { SingerClient, type GuestSnapshot } from '../../src/remote/client';
import { parseGuestSnapshot } from '../../src/remote/guest-response';
import { internetGuestTransport } from '../../src/remote/internet-transport';
import { httpsGuestTransport } from '../../src/remote/transport';

const show = {
  showId: 'show-123', hostEpoch: 'epoch-123', revision: 4, singerId: 'singer-123', singerName: 'Sam',
  catalog: [], catalogNextOffset: null, requests: [],
} satisfies GuestSnapshot;
const session = 'A'.repeat(43);
const listen = () => {};

test('both transports send explicit room rules acceptance separately from normal snapshot requests', async () => {
  const calls: { path: string; headers: Headers }[] = [];
  const fetcher: typeof fetch = async (url, init) => {
    const path = new URL(String(url)).pathname.split('/').at(-1) ?? '';
    calls.push({ path, headers: new Headers(init?.headers) });
    return Response.json(path === 'join' ? { session, singerId: show.singerId } : show);
  };
  const remoteRoom = { roomId: randomUUID(), generation: randomUUID(), slug: 'synthetic-review',
    expiresAt: Date.now() + 60000, online: true };
  for (const transport of [
    httpsGuestTransport('https://example.test', fetcher),
    internetGuestTransport(remoteRoom, { fetch: fetcher }),
  ]) {
    calls.length = 0;
    await transport.join('invite', 'join-id', 'resume-secret', 'Sam', 4, undefined, ROOM_RULES_VERSION);
    await transport.snapshot(session);
    await transport.snapshot(session, ROOM_RULES_VERSION);
    assert.deepEqual(calls.map(({ path, headers }) => [path, headers.get(ROOM_RULES_ACCEPTED_HEADER)]), [
      ['join', ROOM_RULES_VERSION], ['snapshot', null], ['snapshot', ROOM_RULES_VERSION],
    ]);
    assert.ok(calls.slice(1).every(({ headers }) => headers.get(ROOM_RULES_CLIENT_HEADER) === '1' &&
      headers.get(PHOTO_REVIEW_HEADER) === '1' && headers.get(PHOTO_LIVE_HEADER) === '1'));
  }
});

test('room rules remain pending until the host confirms a same-version receipt', async () => {
  let acceptedAt: number | null = null;
  let confirmAcceptance = false;
  const acceptedVersions: (string | null)[] = [];
  const transport = httpsGuestTransport('https://example.test', async (url, init) => {
    const path = new URL(String(url)).pathname.split('/').at(-1);
    if (path === 'admission') return Response.json({ showId: show.showId, hostEpoch: show.hostEpoch, revision: show.revision });
    if (path === 'join') return Response.json({ session, singerId: show.singerId });
    const acceptedVersion = new Headers(init?.headers).get(ROOM_RULES_ACCEPTED_HEADER);
    acceptedVersions.push(acceptedVersion);
    if (acceptedVersion === ROOM_RULES_VERSION && confirmAcceptance) acceptedAt ??= 1234;
    return Response.json({ ...show, roomRules: { version: ROOM_RULES_VERSION, acceptedAt } });
  });
  const client = new SingerClient(transport, 'invite');
  await client.join('Sam', listen);
  assert.deepEqual(acceptedVersions, [null]);
  assert.equal(await client.acceptRoomRules(listen), false);
  assert.match(client.state().message, /Could not confirm acceptance/);
  assert.equal(client.state().snapshot?.roomRules?.acceptedAt, null);
  confirmAcceptance = true;
  assert.equal(await client.acceptRoomRules(listen), true);
  assert.equal(await client.acceptRoomRules(listen), true);
  assert.equal(client.state().snapshot?.roomRules?.acceptedAt, 1234);
  assert.deepEqual(acceptedVersions, [null, ROOM_RULES_VERSION, ROOM_RULES_VERSION]);
});

test('the singer uses live casting only with explicit consent and a matching host capability', async () => {
  let mode: 'review' | 'live' | 'legacy' = 'legacy';
  const submissions: (true | undefined)[] = [];
  const transport = httpsGuestTransport('https://example.test', async (url, init) => {
    const path = new URL(String(url)).pathname.split('/').at(-1);
    if (path === 'admission') return Response.json({ showId: show.showId, hostEpoch: show.hostEpoch, revision: show.revision });
    if (path === 'join') return Response.json({ session, singerId: show.singerId });
    if (path === 'photo') {
      submissions.push(JSON.parse(String(init?.body)).command.live);
      if (mode === 'live') mode = 'review';
      return Response.json({ ok: true, revision: show.revision });
    }
    return Response.json({ ...show, photoEnabled: true,
      ...(mode === 'review' ? { photoReviewRequired: true } : mode === 'live' ? { photoLive: true } : {}) });
  });
  const client = new SingerClient(transport, 'invite');
  await client.join('Sam', listen);
  await client.sendPhoto('synthetic', listen);
  assert.deepEqual(submissions, []);
  mode = 'review';
  await client.refresh(listen);
  await client.sendPhoto('synthetic', listen, true);
  assert.deepEqual(submissions, []);
  await client.sendPhoto('synthetic', listen);
  assert.deepEqual(submissions, [undefined]);
  assert.equal(client.state().message, 'Photo sent to the host for review.');
  mode = 'live';
  await client.refresh(listen);
  await client.sendPhoto('synthetic', listen);
  assert.deepEqual(submissions, [undefined, undefined]);
  assert.equal(client.state().message, 'Photo sent to the host for review.');
  mode = 'live';
  await client.refresh(listen);
  await client.sendPhoto('synthetic', listen, true);
  assert.deepEqual(submissions, [undefined, undefined, true]);
  assert.equal(client.state().snapshot?.photoReviewRequired, true, 'A mode change may arrive after a successful display acknowledgement.');
  assert.equal(client.state().message, 'Photo shown on the singer screen.');
  assert.throws(() => parseGuestSnapshot({ ...show, photoReviewRequired: true }));
  assert.throws(() => parseGuestSnapshot({ ...show, photoLive: true }));
  assert.throws(() => parseGuestSnapshot({ ...show, photoEnabled: true, photoLive: false }));
  assert.throws(() => parseGuestSnapshot({ ...show, photoEnabled: true, photoLive: true, photoReviewRequired: true }));
  assert.throws(() => parseGuestSnapshot({ ...show, roomRules: { version: ROOM_RULES_VERSION, acceptedAt: 'unknown' } }));
});
