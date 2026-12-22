import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseSingerInboxEvents, singerInboxTitle } from '../../src/domain/singer-inbox';
import type { GuestSnapshot, GuestView } from '../../src/remote/client';
import { emptyInbox, inboxDigest, legacyIncomingNotices, mergeInbox, OwnRequestNoticeTracker, parseInboxPush,
  parseInboxState, readInbox, receiveInbox, type InboxEntry } from '../../src/mobile/singer-inbox-state';

const id = 'a'.repeat(64), other = 'b'.repeat(64), owner = 'c'.repeat(64);
const now = 1_800_000_000_000;
const sample = { id, kind: 'offer-received' as const, body: 'Sam requested a song.', createdAt: now };
const notice: InboxEntry = { ...sample, title: singerInboxTitle(sample.kind), source: 'host' };
const snapshot = (revision: number, status: GuestSnapshot['requests'][number]['status'] = 'pending'): GuestSnapshot => ({
  revision, showId: 'test-show', hostEpoch: 'test-epoch', singerId: 'test-singer', singerName: 'A fictional singer',
  catalog: [], catalogNextOffset: null, requests: [{ id: 'request-1', versionId: 'version-1', status, title: 'Blue Moon' }],
});

test('private host inbox parser rejects unknown fields, wrong kinds, controls, duplicate IDs and overflow', () => {
  assert.deepEqual(parseSingerInboxEvents([sample]), [sample]);
  assert.deepEqual(parseSingerInboxEvents([]), []);
  for (const value of [
    [{ ...sample, accountId: 'leaked' }],
    [{ ...sample, body: 'control\n' }],
    [{ ...sample, kind: 'my-turn' }],
    [{ ...sample, id: 'plain-id' }],
    [{ ...sample, createdAt: Number.NaN }],
    [sample, sample], Array.from({ length: 61 }, () => sample),
  ]) assert.equal(parseSingerInboxEvents(value), null);
});

test('same event delivered via push and snapshot enriches one entry without restoring its unread count', () => {
  const pushed = parseInboxPush({ kind: 'offer-received', eventKey: id, ownerKey: owner }, owner, now);
  assert.ok(pushed);
  const first = receiveInbox(emptyInbox(), [pushed]);
  assert.equal(first.added.length, 1);
  const read = readInbox(first.state, id, now + 50);
  const host = receiveInbox(read, [notice]);
  assert.equal(host.state.notices.length, 1);
  assert.equal(host.state.notices[0].body, notice.body);
  assert.equal(host.state.notices[0].readAt, now + 50);
  assert.equal(host.added.length, 0);
  assert.equal(receiveInbox(host.state, [pushed]).state, host.state);
  assert.deepEqual(parseInboxState(JSON.stringify(host.state)), host.state);
});

test('verified optional actor updates preserve read state and disappear if a current projection removes access', () => {
  const actor = { name: 'Sam', profileSlug: 's'.repeat(43), message: 'requested a song.' };
  const linked = { ...sample, actor };
  assert.deepEqual(parseSingerInboxEvents([linked]), [linked]);
  assert.equal(parseSingerInboxEvents([linked], false), null, 'Host wire cannot supply a public slug.');
  assert.equal(parseSingerInboxEvents([{ ...linked, kind: 'dj-alert' }]), null);
  const first = readInbox(receiveInbox(emptyInbox(), [notice]).state, id, now);
  const enriched = receiveInbox(first, [{ ...notice, actor }]);
  assert.deepEqual(enriched.state.notices[0].actor, actor);
  assert.equal(enriched.added.length, 0);
  assert.equal(enriched.state.notices[0].readAt, now);
  const refreshed = receiveInbox(enriched.state, [notice]);
  assert.equal(refreshed.state.notices[0].actor, undefined);
  assert.equal(refreshed.state.notices[0].readAt, now);
});

test('delivered push belongs to a current verified owner and uses safe generic app text', () => {
  const payload = { kind: 'dj-alert', eventKey: id, ownerKey: owner, body: 'Untrusted text from push' };
  assert.equal(parseInboxPush(payload, 'd'.repeat(64)), null);
  assert.equal(parseInboxPush({ kind: 'dj-alert', eventKey: id }, owner), null);
  assert.equal(parseInboxPush({ ...payload, eventKey: 'unscoped' }, owner), null);
  assert.ok(parseInboxPush(payload, owner)?.body.includes('Open KaraBooth'));
  assert.equal(parseInboxPush({ ...payload, kind: 'not-a-user-event' }, owner), null);
});

test('verified session fallback merge preserves read state and deduplicates', () => {
  const account = readInbox(receiveInbox(emptyInbox(), [notice]).state, undefined, now + 1);
  const session = receiveInbox(emptyInbox(), [{ ...notice, id: other }, notice]).state;
  const merged = mergeInbox(account, session);
  assert.equal(merged.notices.length, 2);
  assert.equal(merged.notices.find(item => item.id === id)?.readAt, now + 1);
  assert.equal(readInbox(merged).notices.every(item => item.readAt !== null), true);
});

test('legacy guest receives only its current pending incoming requests, never inferred responses', async () => {
  const board: GuestView['songOffers'] = { revision: 3, pointsEnabled: false, singers: [],
    offers: [{ id: 'offer-live', title: 'Blue Moon', artist: 'Artist', requester: 'Sam', status: 'offered', direction: 'incoming' },
      { id: 'offer-closed', title: 'Other Song', artist: 'Artist', requester: 'Sam', status: 'closed', direction: 'sent' },
      { id: 'offer-sent', title: 'Another Song', artist: 'Artist', requester: 'Me', status: 'fulfilled', direction: 'sent' }] };
  const accepted = await legacyIncomingNotices(snapshot(3), board, 'r:g', now);
  assert.equal(accepted.length, 1); assert.equal(accepted[0].kind, 'offer-received');
  assert.deepEqual(await legacyIncomingNotices(snapshot(4), board, 'r:g', now), []);
  assert.deepEqual(await legacyIncomingNotices({ ...snapshot(3), singerInbox: [] }, board, 'r:g', now), []);
  const seed = JSON.stringify(['legacy-offer', 'r:g', 'test-show', 'test-epoch', 'test-singer', 'offer-live']);
  assert.equal(accepted[0].id, await inboxDigest(seed));
});

test('request status tracker observes explicit host acceptance/rejection, not absences or stale revisions', () => {
  const tracker = new OwnRequestNoticeTracker();
  assert.deepEqual(tracker.observe(snapshot(1, 'pending'), 'r:g'), []);
  assert.deepEqual(tracker.observe(snapshot(0, 'rejected'), 'r:g'), []);
  assert.deepEqual(tracker.observe({ ...snapshot(2), requests: [] }, 'r:g'), []);
  const active = tracker.observe(snapshot(3, 'accepted'), 'r:g');
  assert.equal(active.length, 1); assert.match(active[0].body, /added to the queue/);
  assert.deepEqual(tracker.observe(snapshot(4, 'accepted'), 'r:g'), []);
  assert.deepEqual(tracker.observe(snapshot(1, 'rejected'), 'other:scope'), []);
  assert.deepEqual(tracker.observe(snapshot(2, 'pending'), 'other:scope'), []);
  assert.match(tracker.observe(snapshot(3, 'rejected'), 'other:scope')[0].body, /not accepted/);
});

test('bounded receipt storage and event retention prevent unbounded growth', () => {
  const entries = Array.from({ length: 201 }, (_, index) => ({ ...notice,
    id: index.toString(16).padStart(64, '0'), createdAt: now + index }));
  const first = receiveInbox(emptyInbox(), entries).state;
  assert.equal(first.notices.length, 200);
  assert.equal(receiveInbox(first, [entries[0]]).state, first);
  assert.equal(parseInboxState(JSON.stringify(first)).notices.length, 200);
});
