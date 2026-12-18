import assert from 'node:assert/strict';
import test from 'node:test';
import { canShowRoomCatalogSource, hasRoomCatalogSourceGrant } from '../../src/mobile/room-catalog-visibility';
import type { GuestView } from '../../src/remote/client';

const room: GuestView = {
  joined: true, connection: 'live', lastUpdatedAt: 1,
  songs: [], nextOffset: null, busy: false, message: '', uncertain: false,
  retryAvailable: false, joinUncertain: false,
  snapshot: {
    showId: 'fixture-show', hostEpoch: 'fixture-epoch', revision: 2, singerId: 'fixture-singer',
    singerName: 'Example Singer', sources: ['karaokenerds', 'karafun', 'partytyme'],
    subscribedSources: ['karafun'], requests: [], catalog: [], catalogNextOffset: null,
  },
};

test('paid search requires both a live room and explicit per-provider subscription access', () => {
  assert.equal(canShowRoomCatalogSource('karafun', room, true), true);
  assert.equal(canShowRoomCatalogSource('partytyme', room, true), false);
  assert.equal(canShowRoomCatalogSource('karafun', { ...room, joined: false }, true), false);
  assert.equal(canShowRoomCatalogSource('karafun', { ...room, connection: 'stale' }, true), false);
  assert.equal(canShowRoomCatalogSource('karafun', room, false), false);
  assert.equal(canShowRoomCatalogSource('karafun', null, true), false);
});

test('a legacy or disabled source never gets access from a cached source or subscription flag alone', () => {
  const snapshot = room.snapshot!;
  assert.equal(canShowRoomCatalogSource('karafun', { ...room, snapshot: { ...snapshot, subscribedSources: undefined } }, true), false);
  assert.equal(canShowRoomCatalogSource('karafun', { ...room, snapshot: { ...snapshot, sources: ['karaokenerds'] } }, true), false);
  assert.equal(canShowRoomCatalogSource('karaokenerds', { ...room, connection: 'stale' }, true), true);
  assert.equal(canShowRoomCatalogSource('local', room, true), false);
  assert.equal(canShowRoomCatalogSource(undefined, { ...room, snapshot: { ...snapshot, sources: undefined } }, true), true);
});

test('the last grant preserves context during reconnect without exposing paid content and is removed on revocation', () => {
  const reconnecting = { ...room, connection: 'stale' as const };
  assert.equal(hasRoomCatalogSourceGrant('karafun', reconnecting), true);
  assert.equal(canShowRoomCatalogSource('karafun', reconnecting, true), false);
  assert.equal(hasRoomCatalogSourceGrant('partytyme', reconnecting), false);
  const revoked = { ...room, snapshot: { ...room.snapshot!, subscribedSources: [] } };
  assert.equal(hasRoomCatalogSourceGrant('karafun', revoked), false);
  assert.equal(canShowRoomCatalogSource('karafun', revoked, true), false);
  assert.equal(hasRoomCatalogSourceGrant('karafun', { ...room, joined: false }), false);
});
