import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DesktopPhotoReview } from '../../src/main/desktop-photo-review';

test('guest photo previews are bounded, idempotent and expire without presenting', () => {
  let now = 1000;
  const review = new DesktopPhotoReview(() => {}, () => assert.fail('No photo was approved'), () => now);
  try {
    const submit = (id: string, authorized = () => true, fingerprint = id) => review.submit({
      commandId: id, singerId: id, singer: id, dataUrl: 'original bytes', fingerprint, authorized,
      present: async () => assert.fail('No photo was approved'),
    }, () => 'normalized bytes');
    submit('Alice');
    submit('Alice');
    assert.throws(() => submit('Alice', () => true, 'different'), /changed/);
    let connected = true;
    submit('Bob', () => connected);
    submit('Casey');
    assert.throws(() => submit('Dana'), /reviewing photos/);
    assert.deepEqual(review.snapshot().pending.map(item => [item.singer, item.dataUrl]),
      [['Alice', 'normalized bytes'], ['Bob', 'normalized bytes'], ['Casey', 'normalized bytes']]);
    connected = false;
    assert.equal(review.snapshot().pending.length, 2);
    review.discard(review.snapshot().pending[0].id);
    assert.equal(review.snapshot().pending.length, 1);
    now += 60_000;
    assert.deepEqual(review.snapshot(), { reviewRequired: true, pending: [], presenting: false, showing: false });
  } finally { review.reset(); }
});

test('only Show presents the approved image and Clear fences its pending acknowledgement', async () => {
  let cleared = 0;
  const review = new DesktopPhotoReview(() => {}, () => { cleared++; });
  let presented!: () => void;
  const ready = new Promise<void>(resolve => { presented = resolve; });
  let finish!: () => void;
  const finished = new Promise<void>(resolve => { finish = resolve; });
  try {
    review.submit({
      commandId: 'example', singerId: 'alice', singer: 'Alice', dataUrl: 'original bytes',
      fingerprint: 'example', authorized: () => true,
      present: async (image, current) => {
        assert.equal(image, 'normalized bytes');
        assert.equal(current(), true);
        presented();
        await finished;
        assert.equal(current(), false);
      },
    }, () => 'normalized bytes');
    assert.equal(review.snapshot().presenting, false);
    const show = review.show(review.snapshot().pending[0].id);
    await ready;
    assert.equal(review.snapshot().presenting, true);
    review.clearDisplay();
    finish();
    await assert.rejects(show, /no longer available/);
    assert.equal(cleared, 1);
    assert.deepEqual(review.snapshot(), { reviewRequired: true, pending: [], presenting: false, showing: false });
  } finally { review.reset(); }
});

test('live photos require a host opt-in and keep the manual queue intact', async () => {
  let displayed = 0, cleared = 0;
  const review = new DesktopPhotoReview(() => {}, () => { cleared++; });
  let finish!: () => void;
  const finished = new Promise<void>(resolve => { finish = resolve; });
  const submission = {
    commandId: 'live-test', singerId: 'sample-singer', singer: 'Sample Singer', dataUrl: 'example',
    fingerprint: 'live-test', authorized: () => true,
    present: async (image: string, current: () => boolean) => {
      assert.equal(image, 'normalized');
      assert.ok(current());
      displayed++;
      await finished;
      assert.equal(current(), false);
    },
  };
  try {
    const normalize = () => 'normalized';
    review.submit({ ...submission, commandId: 'review-test' }, normalize);
    await assert.rejects(review.showLive(submission, normalize), /review/i);
    review.setRequired(false);
    assert.equal(review.snapshot().pending.length, 1);
    assert.equal(displayed, 0);
    const live = review.showLive(submission, normalize);
    assert.equal(displayed, 1);
    assert.equal(review.snapshot().presenting, true);
    await assert.rejects(review.showLive(submission, normalize), /already/);
    review.setRequired(true);
    finish();
    await assert.rejects(live, /no longer available/);
    assert.equal(cleared, 1);
    assert.equal(review.snapshot().pending.length, 1);
    review.setRequired(false);
    review.reset();
    assert.deepEqual(review.snapshot(), { reviewRequired: false, pending: [], presenting: false, showing: false });
    review.reset(true);
    assert.deepEqual(review.snapshot(), { reviewRequired: true, pending: [], presenting: false, showing: false });
  } finally { review.reset(); }
});
