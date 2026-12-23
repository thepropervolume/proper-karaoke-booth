import assert from 'node:assert/strict';
import { test } from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { SingaTurnControls } from '../../src/renderer/SingaPanel';

test('legacy Singa turn exposes explicit recovery actions only', () => {
  const html = renderToStaticMarkup(React.createElement(SingaTurnControls, {
    title: 'Signal Check', singer: 'Sample Singer', disabled: false, onFinish() {},
  }));
  assert.match(html, /Interrupted turn/);
  for (const name of ['Complete Turn', 'Skip Turn', 'Return to Queue']) assert.match(html, new RegExp(name));
  assert.match(html, /Stop playback in the browser/);
  assert.doesNotMatch(html, /Start Singa Turn|Open Song in Singa|Play\/Pause|Song share link/);
});
