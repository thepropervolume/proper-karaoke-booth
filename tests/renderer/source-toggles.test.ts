import assert from 'node:assert/strict';
import { test } from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { SearchSourceCheckboxes, SourceToggles } from '../../src/renderer/SourceToggles';
import type { SourceVisibility } from '../../src/domain/settings';

const value: SourceVisibility = { local: false, dropbox: true, 'google-drive': true, ftp: true, karaokenerds: true, youtube: false,
  karafun: true, partytyme: false, singa: true, sunfly: true, stingray: false };

test('Sources shows regular and browser playback source controls without claiming an account connection', () => {
  const html = renderToStaticMarkup(React.createElement(SourceToggles, { value, onSave: async () => {} }));
  for (const label of ['Filesystem', 'Karaoke Nerds', 'YouTube', 'KaraFun', 'Party Tyme', 'Singa'])
    assert.ok(html.includes(`aria-label="Show ${label} in search"`), label);
  assert.equal((html.match(/type="checkbox"/g) ?? []).length, 6);
  assert.equal((html.match(/checked=""/g) ?? []).length, 3);
  assert.match(html, /Show in Search/);
  for (const group of ['My Sources', 'Community', 'Commercial', 'Browser Playback', 'Unmanaged'])
    assert.ok(html.includes(`<legend>${group}</legend>`));
  assert.doesNotMatch(html, /account connected|Sunfly|Stingray/i);
});

test('Preferences omits legacy metadata-only providers even when enabled in a saved profile', () => {
  const html = renderToStaticMarkup(React.createElement(SearchSourceCheckboxes, { value: { ...value, sunfly: true, stingray: true }, onChange: () => {} }));
  assert.doesNotMatch(html, /Sunfly|Stingray/);
});
