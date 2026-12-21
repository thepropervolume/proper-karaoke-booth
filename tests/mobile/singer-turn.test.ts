import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { GuestNowPlaying, GuestRotationEntry, GuestStage } from '../../src/domain/guest-stage';
import { projectGuestStage } from '../../src/domain/guest-stage';
import { upcomingTurn, estimatedTurnMinutes } from '../../src/mobile/singer-turn';
import { playingArtworkUrl } from '../../src/mobile/singer-stage-artwork';

const row = (position: number, fields: Partial<GuestRotationEntry> = {}): GuestRotationEntry =>
  ({ position, title: 'Song', artist: 'Singer', singer: 'Someone', status: 'queued', ...fields });
const playing: GuestNowPlaying = { title: 'Now', artist: 'Artist', singer: 'Singer', versionId: 'song-id-1', status: 'playing',
  timing: { position: 60, duration: 240 } };
test('turn estimates use remaining live time, known song durations and explicit default assumptions', () => {
  const stage: GuestStage = { nowPlaying: playing, queue: [row(1, { durationSeconds: 120 }), row(2), row(3, { ownRequestId: 'mine' })], queueTruncated: false };
  const own = upcomingTurn(stage);
  assert.equal(own?.position, 3);
  assert.equal(estimatedTurnMinutes(stage, own, true), 9);
  assert.equal(estimatedTurnMinutes(stage, own, false), undefined);
  assert.equal(estimatedTurnMinutes({ ...stage, nowPlaying: { ...playing, status: 'paused' } }, own, true), undefined);
  assert.equal(estimatedTurnMinutes(stage, own && { ...own, status: 'preparing' }, true), undefined);
  assert.equal(estimatedTurnMinutes({ ...stage, queue: [] }, own, true), undefined);
  const next = row(1, { participating: true });
  const idle = { nowPlaying: null, queue: [next], queueTruncated: false };
  assert.equal(upcomingTurn(idle), next);
  assert.equal(estimatedTurnMinutes(idle, next, true), 0);
});
test('guest rotation duration is bounded and optional for older hosts', () => {
  const stage = { nowPlaying: null, queue: [row(1, { durationSeconds: 231 }), row(2, { durationSeconds: Infinity }), row(3)], queueTruncated: false };
  assert.equal(projectGuestStage(stage)?.queue[0].durationSeconds, 231);
  assert.equal(projectGuestStage(stage)?.queue[1].durationSeconds, undefined);
  assert.equal(projectGuestStage(stage)?.queue[2].durationSeconds, undefined);
});
test('only canonical public YouTube video IDs provide external artwork', () => {
  assert.equal(playingArtworkUrl({ ...playing, source: 'local' }), undefined);
  assert.equal(playingArtworkUrl({ ...playing, source: 'karafun', recordingId: 'karafun:catalog:123' }), undefined);
  assert.equal(playingArtworkUrl({ ...playing, source: 'youtube', recordingId: 'youtube:RoomTest001' }),
    'https://i.ytimg.com/vi/RoomTest001/hqdefault.jpg');
  assert.equal(playingArtworkUrl({ ...playing, source: 'youtube', recordingId: 'youtube:x/../../abc' }), undefined);
});
