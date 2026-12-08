import assert from 'node:assert/strict';
import { test } from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { SearchSourceCheckboxes, SourceToggles } from '../../src/renderer/SourceToggles';
import type { SourceVisibility } from '../../src/domain/settings';

const value: SourceVisibility = { local: false, karaokenerds: true, youtube: false,
  karafun: true, partytyme: false, sunfly: true, stingray: false };

test('Sources shows the five regular search controls without claiming an account connection', () => {
  const html = renderToStaticMarkup(React.createElement(SourceToggles, { value, onSave: async () => {} }));
  for (const label of ['Filesystem', 'Karaoke Nerds', 'YouTube', 'KaraFun', 'Party Tyme'])
    assert.ok(html.includes(`aria-label="Show ${label} in search"`), label);
  assert.equal((html.match(/type="checkbox"/g) ?? []).length, 5);
  assert.equal((html.match(/checked=""/g) ?? []).length, 2);
  assert.match(html, /Show in Search/);
  for (const group of ['Local', 'Community', 'Commercial', 'Unmanaged'])
    assert.ok(html.includes(`<legend>${group}</legend>`));
  assert.doesNotMatch(html, /account connected|Sunfly|Stingray/i);
});

test('Preferences can expose the search-only catalogs through the existing opt-in', () => {
  const html = renderToStaticMarkup(React.createElement(SearchSourceCheckboxes, { value, showCatalogOnly: true, onChange: () => {} }));
  assert.match(html, /aria-label="Show Sunfly in search" checked/);
  assert.match(html, /aria-label="Show Stingray in search"/);
});
