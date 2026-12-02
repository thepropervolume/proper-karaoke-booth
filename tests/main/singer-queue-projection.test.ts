import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createInitialState, type SongRequest, type ShowState } from '../../src/domain';
import { newPointsLedger } from '../../src/domain/points';
import { SINGER_ON_HOLD } from '../../src/domain/singer-availability';
import { DEFAULT_SETTINGS } from '../../src/domain/settings';
import { projectSingerQueue, showFullQueueBetweenSongs } from '../../src/main/singer-queue-projection';

const turn = (id: string, versionId: string, status: SongRequest['status'], singerId: string | null,
  order = 1, coSingerId?: string): SongRequest => ({ id, versionId, status, singerId, coSingerId, round: 1, order });
const off = { content: 'rotation', showPoints: false, showSongsSung: false } as const;

function fixture(): ShowState {
  const show = createInitialState('private-show-id', 'private-host-epoch');
  show.singers = [{ id: 'private-a', name: 'Avery' }, { id: 'private-b', name: 'Blake' },
    { id: 'private-c', name: 'Casey' }, { id: 'private-held', name: 'Drew', unavailableUntilMs: SINGER_ON_HOLD },
    { id: 'private-archive', name: 'Archived Singer', archived: true }];
  show.versions = [
    { id: 'private-current', title: 'Current track', artist: 'Demo Artist', rating: 'clean' },
    { id: 'private-next', title: 'Staged duet', artist: 'Demo Artist', rating: 'clean' },
    { id: 'private-regular', title: 'Later track', artist: 'Demo Artist', rating: 'clean' },
    { id: 'private-pending', title: 'Moderation request', artist: 'Demo Artist', rating: 'clean' },
    { id: 'private-blocked', title: 'Policy blocked', artist: 'Demo Artist', rating: 'explicit' },
  ];
  show.requests = [
    turn('private-completed', 'private-next', 'completed', 'private-b', 1, 'private-a'),
    turn('private-skipped', 'private-current', 'skipped', 'private-a'),
    turn('private-playing', 'private-current', 'playing', 'private-a'),
    turn('private-staged', 'private-next', 'staged', 'private-b', 2, 'private-a'),
    turn('private-later', 'private-regular', 'accepted', null, 3),
    turn('private-held-turn', 'private-current', 'accepted', 'private-held', 4),
    turn('private-pending-turn', 'private-pending', 'pending', 'private-c'),
    turn('private-blocked-turn', 'private-blocked', 'accepted', 'private-a', 5),
  ];
  show.playback = { requestId: 'private-playing', generationId: 'private-generation', status: 'paused' };
  show.stagedRequestId = 'private-staged';
  show.policy.ageRestricted = true;
  show.points = { ...newPointsLedger(show.showId),
    accounts: [{ singerId: 'private-b', points: 42, credits: 20 }, { singerId: 'private-a', points: 17, credits: 8 }] };
  return show;
}

test('public rotation pins the confirmed staged request and omits moderation, restricted content and internal data', () => {
  const show = fixture();
  const result = projectSingerQueue(show, DEFAULT_SETTINGS, 1000, off, id => id !== 'private-next');
  assert.equal(result.now?.status, 'paused');
  assert.deepEqual(result.next, { singers: [{ name: 'Blake' }, { name: 'Avery' }], title: 'Staged duet', artist: 'Demo Artist', status: 'preparing' });
  assert.deepEqual(result.upcoming.map(row => [row.position, row.title, row.status]),
    [[2, 'Later track', 'queued'], [3, 'Current track', 'waiting']]);
  assert.equal(result.upcomingCount, 3);
  assert.deepEqual(result.upcoming[0].singers, []);
  assert.deepEqual(result.roster, []);
  assert.doesNotMatch(JSON.stringify(result), /private-|credits|points|songsSung|Policy blocked|Moderation request/);
  assert.equal(projectSingerQueue(show, DEFAULT_SETTINGS, 1000, off, () => true).next?.status, 'ready');
  show.stagedRequestId = null;
  assert.equal(projectSingerQueue(show, DEFAULT_SETTINGS, 1000, off, () => true).next, null);
});

test('All Singers adds active nonqueued singers and counts completed duets per singer while omitting skips', () => {
  const show = fixture();
  const result = projectSingerQueue(show, DEFAULT_SETTINGS, 1000, { content: 'all-singers', showPoints: true, showSongsSung: true }, () => true);
  assert.deepEqual(result.roster, [
    { name: 'Avery', points: 17, songsSung: 1 }, { name: 'Blake', points: 42, songsSung: 1 },
    { name: 'Casey', points: 0, songsSung: 0 }, { name: 'Drew', points: 0, songsSung: 0 },
  ]);
  assert.deepEqual(result.next?.singers, [result.roster[1], result.roster[0]]);
  assert.doesNotMatch(JSON.stringify(result), /private-|credits|Archived Singer/);
});

test('intermission needs a confirmed prior turn and keeps playing, paused or transitioning screens in performance mode', () => {
  const show = fixture();
  const waiting = { playback: null, nextStartAtMs: 1000 };
  assert.equal(showFullQueueBetweenSongs(true, { playback: null }, false), false);
  assert.equal(showFullQueueBetweenSongs(false, waiting, false), false);
  assert.equal(showFullQueueBetweenSongs(true, waiting, true), false);
  assert.equal(showFullQueueBetweenSongs(true, { ...waiting, playback: show.playback }, false), false);
  assert.equal(showFullQueueBetweenSongs(true, { ...waiting, playback: { ...show.playback!, status: 'playing' } }, false), false);
  assert.equal(showFullQueueBetweenSongs(true, waiting, false), true);
});
