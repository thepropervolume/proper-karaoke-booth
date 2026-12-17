import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { isInitialVideoFailure, mediaFailure, playFailure } from '../../src/display/media-error';

test('media failures use bounded codes without propagating decoder messages', () => {
  assert.equal(mediaFailure(1), 'MEDIA_ERR_ABORTED');
  assert.equal(mediaFailure(2), 'MEDIA_ERR_NETWORK');
  assert.equal(mediaFailure(3), 'MEDIA_ERR_DECODE');
  assert.equal(mediaFailure(4), 'MEDIA_ERR_SRC_NOT_SUPPORTED');
  assert.equal(mediaFailure(undefined), 'PLAY_FAILED');
  assert.equal(playFailure({ name: 'NotAllowedError', message: 'private path' }), 'PLAY_BLOCKED');
  assert.equal(playFailure({ name: 'AbortError', message: 'private path' }), 'MEDIA_ERR_ABORTED');
  assert.equal(playFailure({ name: 'NotSupportedError' }), 'MEDIA_ERR_SRC_NOT_SUPPORTED');
  assert.equal(playFailure(new Error('private path')), 'PLAY_FAILED');
});

test('queue recovery requires an untouched decoder or unsupported-media failure at zero', () => {
  for (const code of ['MEDIA_ERR_DECODE', 'MEDIA_ERR_SRC_NOT_SUPPORTED'])
    assert.equal(isInitialVideoFailure({ code, initialLoad: true, position: 0 }), true);
  for (const code of ['MEDIA_ERR_ABORTED', 'MEDIA_ERR_NETWORK', 'PLAY_FAILED', 'PLAY_BLOCKED', 'decode', 'output-error'])
    assert.equal(isInitialVideoFailure({ code, initialLoad: true, position: 0 }), false);
  assert.equal(isInitialVideoFailure({ code: 'MEDIA_ERR_DECODE', position: 0 }), false);
  assert.equal(isInitialVideoFailure({ code: 'MEDIA_ERR_DECODE', initialLoad: true, position: 0.01 }), false);
});
