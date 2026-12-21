import assert from 'node:assert/strict';
import { test } from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { SingaBridge } from '../../src/domain/singa-browser';
import { SingaPanel, SingaTurnControls } from '../../src/renderer/SingaPanel';

const bridge: SingaBridge = {
  openCatalog: async () => {}, addSong: async () => ({ ok: true, versionId: 'singa-fixture' }),
  start: async () => ({ ok: true }), openActive: async () => ({ ok: true }), finish: async () => ({ ok: true }),
};

test('Singa source card requests a shared link and host metadata without claiming connection or asking for credentials', () => {
  const html = renderToStaticMarkup(React.createElement(SingaPanel, { bridge, onAdded() {} }));
  assert.match(html, /Open Singa in Browser/);
  assert.match(html, /Song share link/);
  assert.match(html, /Song title/);
  assert.match(html, /Artist/);
  assert.match(html, /Save &amp; Choose Singer/);
  assert.match(html, /Singa Premium is for private use/);
  assert.doesNotMatch(html, /Signed In|type="password"|data-connected/);
});

const turn = { title: 'Signal Check', singer: 'Sample Singer', disabled: false, canStart: true,
  onStart() {}, onOpen() {}, onFinish() {} };

test('staged Singa track offers manual start instead of the regular media transport', () => {
  const html = renderToStaticMarkup(React.createElement(SingaTurnControls, { ...turn, active: false, canStart: false, status: 'Next song in 3s' }));
  assert.match(html, /disabled=""[^>]*>Start Singa Turn/);
  assert.match(html, /Next song in 3s/);
  assert.doesNotMatch(html, /Complete Turn|Skip Turn|Return to Queue|Play\/Pause/);
});

test('active Singa turn exposes browser and explicit completion actions only', () => {
  const html = renderToStaticMarkup(React.createElement(SingaTurnControls, { ...turn, active: true }));
  assert.match(html, /Browser-managed turn/);
  for (const name of ['Open Song in Singa', 'Complete Turn', 'Skip Turn', 'Return to Queue']) assert.match(html, new RegExp(name));
  assert.match(html, /Stop its player/);
  assert.doesNotMatch(html, /Start Singa Turn|Play\/Pause|aria-label="Global Volume"/);
});
