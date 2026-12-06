import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { TrackAdjustments, TrackAdjustmentDefaults } from '../../src/main/track-adjustments';

const song = { generation: 'first', trackId: 'exact recording', singerId: 'singer-1', trackTitle: 'Test Song',
  artist: 'Synthetic Artist', singer: 'Test Singer', tempoSupported: true };
const tempo = { generation: song.generation, kind: 'tempo' } as const;

function state(t: TestContext) {
  const parent = mkdtempSync(join(tmpdir(), 'tpv-adjustments-'));
  t.after(() => rmSync(parent, { recursive: true, force: true }));
  const path = join(parent, 'track-adjustment-defaults.json');
  const defaults = new TrackAdjustmentDefaults(path);
  const player = new TrackAdjustments(defaults, () => {});
  t.after(() => player.sync(null));
  return { player, defaults, path };
}

function confirm(player: TrackAdjustments): void {
  const command = player.displayAdjustment();
  assert.ok(command);
  player.acknowledge({ ...command, type: 'tempoApplied' });
  assert.equal(player.snapshot().tempo.state, 'ready');
}

test('uses renderer confirmation, rejects stale and invalid changes, and preserves tempo while a generation is active', t => {
  const { player } = state(t);
  player.outputReady();
  player.sync(song);
  assert.equal(player.snapshot().tempo.state, 'checking');
  assert.equal(player.snapshot().key.state, 'unavailable');
  confirm(player);
  assert.throws(() => player.apply({ ...tempo, value: 108.5 }), /whole percentage/);
  assert.throws(() => player.apply({ ...tempo, kind: 'key', value: 1 }), /unavailable/);
  player.apply({ ...tempo, value: 115 });
  const first = player.displayAdjustment()!;
  player.acknowledge({ ...first, type: 'tempoApplied', tempo: 105 });
  assert.deepEqual(player.snapshot().tempo, { state: 'applying', value: 100, target: 115, reason: '' });
  assert.throws(() => player.save({ ...tempo, scope: 'track' }), /confirm/);
  confirm(player);
  player.sync({ ...song, singer: 'Renamed Singer' });
  assert.equal(player.snapshot().singer, 'Renamed Singer');
  assert.equal(player.displayAdjustment(), first);
  player.sync({ ...song, generation: 'next' });
  player.acknowledge({ ...first, type: 'tempoApplied' });
  assert.equal(player.snapshot().tempo.state, 'checking');
  confirm(player);
  assert.equal(player.snapshot().tempo.value, 100);
  assert.throws(() => player.apply({ ...tempo, value: 105 }), /song changed/);
});

test('saves exact-track and singer defaults across reopen, with singer precedence and performance-only reset', t => {
  const { player, path } = state(t);
  player.outputReady();
  player.sync(song);
  confirm(player);
  player.apply({ ...tempo, value: 110 });
  confirm(player);
  player.save({ ...tempo, scope: 'track' });
  player.apply({ ...tempo, value: 90 });
  confirm(player);
  player.save({ ...tempo, scope: 'singer' });
  player.apply({ ...tempo, value: 100 });
  confirm(player);
  const reloaded = new TrackAdjustmentDefaults(path);
  assert.equal(reloaded.get('tempo', song.trackId, song.singerId), 90);
  assert.equal(reloaded.get('tempo', song.trackId, 'another singer'), 110);
  assert.equal(reloaded.get('tempo', 'same title, different recording', song.singerId), 100);
  const reopened = new TrackAdjustments(reloaded, () => {});
  reopened.sync({ ...song, generation: 'restored' });
  assert.equal(reopened.displayAdjustment()?.tempo, 90);
  reopened.sync({ ...song, generation: 'duet', singerId: null });
  assert.equal(reopened.displayAdjustment()?.tempo, 110);
  assert.equal(reopened.snapshot().canSaveForSinger, false);
  reopened.outputReady();
  confirm(reopened);
  assert.throws(() => reopened.save({ generation: 'duet', kind: 'tempo', scope: 'singer' }), /Assign one singer/);
});

test('a replacement decoder must re-confirm the same performance using a fresh revision', t => {
  const { player } = state(t);
  player.sync(song);
  player.outputReady();
  confirm(player);
  player.apply({ ...tempo, value: 75 });
  const old = player.displayAdjustment()!;
  player.outputLost();
  player.acknowledge({ ...old, type: 'tempoApplied' });
  player.outputReady();
  player.acknowledge({ ...old, type: 'tempoApplied' });
  assert.equal(player.snapshot().tempo.state, 'checking');
  assert.ok(player.displayAdjustment()!.revision > old.revision);
  confirm(player);
  assert.equal(player.snapshot().tempo.value, 75);
  player.sync({ ...song, generation: 'provider', tempoSupported: false });
  assert.equal(player.snapshot().tempo.state, 'unavailable');
  assert.equal(player.displayAdjustment(), undefined);
});

test('the requested settings override only the matching performance and never update defaults implicitly', t => {
  const { player, defaults } = state(t);
  defaults.save('key', song.trackId, song.singerId, 2);
  defaults.save('tempo', song.trackId, song.singerId, 106);
  player.sync({ ...song, keySupported: true, requested: { key: 0, tempo: 88 } });
  assert.equal(player.displayAdjustment()?.key?.value, 0);
  assert.equal(player.displayAdjustment()?.tempo, 88);
  player.sync({ ...song, generation: 'next', keySupported: true, requested: { key: -3 } });
  assert.equal(player.displayAdjustment()?.key?.value, -3);
  assert.equal(player.displayAdjustment()?.tempo, 106);
  player.sync({ ...song, generation: 'ordinary', keySupported: true });
  assert.equal(player.displayAdjustment()?.key?.value, 2);
  assert.equal(player.displayAdjustment()?.tempo, 106);
});

test('a rejected change sends the last confirmed tempo to a replacement decoder', t => {
  const { player } = state(t);
  player.outputReady();
  player.sync(song);
  confirm(player);
  player.apply({ ...tempo, value: 110 });
  confirm(player);
  player.apply({ ...tempo, value: 90 });
  const rejected = player.displayAdjustment()!;
  player.acknowledge({ ...rejected, type: 'tempoUnavailable' });
  assert.equal(player.snapshot().tempo.state, 'unavailable');
  assert.equal(player.displayAdjustment()?.tempo, 110);
  assert.throws(() => player.save({ ...tempo, scope: 'track' }), /confirm/);
});

test('timeout reports the last confirmed value and retries on a separate revision', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  // The fake scheduler uses an unref-capable handle in the supported Node runtime.
  const { player } = state(t);
  player.outputReady();
  player.sync(song);
  confirm(player);
  player.apply({ ...tempo, value: 85 });
  const first = player.displayAdjustment()!;
  t.mock.timers.tick(3005);
  assert.equal(player.snapshot().tempo.state, 'unconfirmed');
  assert.equal(player.snapshot().tempo.value, 100);
  player.check(tempo);
  assert.ok(player.displayAdjustment()!.revision > first.revision);
  confirm(player);
  assert.equal(player.snapshot().tempo.value, 85);
});

test('an unreadable defaults file does not block playback or get overwritten', t => {
  const { path } = state(t);
  writeFileSync(path, '{corrupt');
  const defaults = new TrackAdjustmentDefaults(path);
  assert.equal(defaults.get('tempo', song.trackId, null), 100);
  assert.throws(() => defaults.save('tempo', song.trackId, null, 85), /could not be read/);
});
