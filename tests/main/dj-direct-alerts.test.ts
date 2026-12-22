import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DjAlertDispatcher, type DjAlertRoom } from '../../src/main/dj-direct-alerts';
import type { DjDirectAlert } from '../../src/domain/singer-inbox';

const guest = (singerId: string, name: string) => ({ singerId, name });

function room(key: string, label: string, guests: { singerId: string; name: string }[]) {
  const calls: DjDirectAlert[] = [], receipts = new Map<string, number>();
  let fail = false;
  const value: DjAlertRoom = { key, label, available: true, guests, send(alert) {
    calls.push(alert);
    const receipt = receipts.get(alert.commandId);
    if (receipt !== undefined) return receipt;
    if (fail) throw new Error('Too many alerts were sent. Try again shortly.');
    const count = value.guests.filter(singer => alert.target === null || alert.target === singer.singerId).length;
    if (!count) throw new Error('No matching singers have joined this room.');
    receipts.set(alert.commandId, count);
    return count;
  } };
  return { value, calls, receipts, fail: (enabled: boolean) => { fail = enabled; } };
}

test('partial DJ alert returns each durable receipt, retries only failed scope with original ID, and preserves dual-room context', () => {
  const lan = room('lan-a', 'LAN', [guest('singer-both', 'Taylor')]);
  const net = room('internet-a', 'Internet', [guest('singer-both', 'Taylor'), guest('singer-net', 'Taylor')]);
  const dispatcher = new DjAlertDispatcher(() => [lan.value, net.value]);
  const context = dispatcher.context();
  assert.deepEqual(context.recipients, [
    { singerId: 'singer-both', name: 'Taylor', roomLabel: 'LAN and Internet' },
    { singerId: 'singer-net', name: 'Taylor', roomLabel: 'Internet' },
  ]);
  const draft = { contextId: context.contextId, commandId: 'command-001', target: null, body: 'Get your songs ready!' };
  net.fail(true);
  const first = dispatcher.send(draft);
  assert.deepEqual(first.rooms, [
    { roomLabel: 'LAN', status: 'persisted', recipients: 1 },
    { roomLabel: 'Internet', status: 'failed', retryable: true, message: 'Too many alerts were sent. Try again shortly.' },
  ]);
  lan.value.guests = [];
  // The failed original generation can include newly joined singers at its first successful broadcast.
  net.value.guests = [...net.value.guests, guest('singer-new', 'Jamie')];
  net.fail(false);
  assert.deepEqual(dispatcher.send(draft).rooms, [
    { roomLabel: 'LAN', status: 'persisted', recipients: 1 },
    { roomLabel: 'Internet', status: 'persisted', recipients: 3 },
  ]);
  assert.equal(lan.calls.length, 1);
  assert.equal(net.calls.length, 2);
  assert.equal(net.calls[0].commandId, net.calls[1].commandId);
  assert.throws(() => dispatcher.send({ ...draft, body: 'Changed draft' }), /already used/);
  dispatcher.send(draft);
  assert.equal(net.calls.length, 2);
});

test('a draft cannot be delivered to a replacement room even with the same slug and singer label', () => {
  const old = room('internet-a', 'Internet', [guest('singer-net', 'Taylor')]);
  const newRoom = room('internet-b', 'Internet', [guest('singer-net', 'Taylor')]);
  let current = [old.value];
  const dispatcher = new DjAlertDispatcher(() => current);
  const context = dispatcher.context();
  current = [newRoom.value];
  const draft = { contextId: context.contextId, commandId: 'command-002', target: null, body: 'Original room only' };
  const result = dispatcher.send(draft);
  assert.equal(result.rooms[0].status, 'failed');
  assert.equal(result.rooms[0].status === 'failed' && result.rooms[0].retryable, false);
  assert.equal(newRoom.calls.length, 0);
  dispatcher.send(draft);
  assert.equal(newRoom.calls.length, 0);
  const replacementContext = dispatcher.context();
  assert.equal(dispatcher.send({ ...draft, contextId: replacementContext.contextId, commandId: 'command-003' }).rooms[0].status, 'persisted');
  assert.equal(newRoom.calls.length, 1);
});

test('a targeted retry consults the original durable receipt after the recipient leaves the still-open scope', () => {
  const lan = room('lan-a', 'LAN', [guest('singer-lan', 'Taylor')]);
  const dispatcher = new DjAlertDispatcher(() => [lan.value]);
  const context = dispatcher.context();
  const draft = { contextId: context.contextId, commandId: 'command-004', target: 'singer-lan', body: 'Private alert' };
  // Simulate a durable commit whose first acknowledgement was lost. The queue
  // receipt exists even though the recipient is no longer in the live list.
  lan.receipts.set(draft.commandId, 1);
  lan.value.guests = [];
  assert.deepEqual(dispatcher.send(draft).rooms, [{ roomLabel: 'LAN', status: 'persisted', recipients: 1 }]);
  assert.equal(lan.calls.length, 1);
  assert.equal(lan.calls[0].commandId, draft.commandId);
});

test('temporary room status and connectivity failures are retryable without losing a saved sibling scope', () => {
  const lan = room('lan-a', 'LAN', [guest('singer-lan', 'Taylor')]);
  const net = room('internet-a', 'Internet', [guest('singer-net', 'Jamie')]);
  let statusFails = false;
  const dispatcher = new DjAlertDispatcher(() => {
    if (statusFails) throw new Error('Temporary status failure');
    return [lan.value, net.value];
  });
  const context = dispatcher.context();
  const draft = { contextId: context.contextId, commandId: 'command-005', target: null, body: 'Please return' };
  net.value.available = false;
  assert.deepEqual(dispatcher.send(draft).rooms.map(room => room.status), ['persisted','failed']);
  statusFails = true;
  assert.deepEqual(dispatcher.send(draft).rooms.map(room => room.status), ['persisted','failed']);
  statusFails = false;
  net.value.available = true;
  assert.deepEqual(dispatcher.send(draft).rooms.map(room => room.status), ['persisted','persisted']);
  assert.equal(lan.calls.length, 1);
  assert.equal(net.calls.length, 1);
});
