import assert from 'node:assert/strict';
import test from 'node:test';
import { preferenceSearchTerms, preferenceTopicMatches } from '../../src/renderer/preference-search';

test('preference search matches phrases across terms in the same group of controls', () => {
  assert.deepEqual(preferenceSearchTerms('  PAUSE — interval (seconds) '), ['pause', 'interval', 'seconds']);
  assert.deepEqual(preferenceSearchTerms('Play music on lÁunch'), ['play', 'music', 'launch']);
  assert.equal(preferenceTopicMatches(['pause', 'interval'], 'Audio & Display', 'Audio Controls', 'pause interval'), true);
  assert.equal(preferenceTopicMatches(['pause', 'interval'], 'Audio & Display', 'Bumper Music', 'launch'), false);
  assert.equal(preferenceTopicMatches(['audio', 'display'], 'Audio & Display', 'Bumper Music', 'launch'), true);
});


test('Queue Display searches land on the window controls and settings', () => {
  for (const query of ['queue screen', 'the queue display', 'QUEUE SCREEN']) {
    const terms = preferenceSearchTerms(query);
    assert.equal(preferenceTopicMatches(terms, 'Displays', 'Queue Display', 'queue screen'), true);
    assert.equal(preferenceTopicMatches(terms, 'Displays', 'Singer Display', 'screen and full queue between songs'), false);
    assert.equal(preferenceTopicMatches(terms, 'Appearance', 'Workspace & Panels', 'song queue host full screen'), false);
  }
});
