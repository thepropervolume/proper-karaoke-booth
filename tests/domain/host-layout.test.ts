import { test } from 'node:test';
import assert from 'node:assert/strict';
import { builtInHostView, DEFAULT_HOST_PANEL_SIZES, DEFAULT_HOST_VISIBLE_PANELS, fittedHostPanels, saveHostWorkspaceView, selectHostWorkspaceView } from '../../src/domain/host-layout';
import { parseSettings } from '../../src/domain/settings';

test('old settings get a silent host preview and disabled LAN listener without sharing mutable panel defaults', () => {
  const first = parseSettings({}), second = parseSettings({});
  assert.equal(first.hostPreviewPosition, 'above');
  assert.equal(first.singerScreenEnabled, false); assert.equal(first.singerScreenPort, 4051);
  first.hostPanelSizes.queue = 600;
  assert.equal(second.hostPanelSizes.queue, 350); assert.equal(DEFAULT_HOST_PANEL_SIZES.queue, 350);
});
test('invalid panel or LAN options fail explicitly rather than resetting to defaults', () => {
  for (const patch of [{ hostPreviewPosition: null }, { hostPreviewPosition: 'left' }, { hostPanelSizes: null }, { hostPanelSizes: { queue: 10000 } }, { hostPanelSizes: { unused: 12 } }, { hostPanelSizes: { preview: 10.5 } }, { singerScreenPort: 80 }, { singerScreenPort: '4051' }, { singerScreenPort: null }, { singerScreenEnabled: 'true' }]) assert.throws(() => parseSettings(patch));
});
test('viewport fitting preserves stored dimensions while retaining usable queue and preview bounds', () => {
  const saved = { sidebar: 300, queue: 900, preview: 580, libraryQueue: 700 };
  const fit = fittedHostPanels(saved, 1040, 700);
  assert.ok(fit.sidebar <= 250 && fit.queue <= 480 && fit.preview <= 280 && fit.libraryQueue <= 315);
  assert.deepEqual(saved, { sidebar: 300, queue: 900, preview: 580, libraryQueue: 700 });
  assert.deepEqual(parseSettings({ hostPanelSizes: saved }).hostPanelSizes, saved);
});

test('saved views validate imported layouts, preserve hidden panels and support explicit replacement', () => {
  const migrated = parseSettings({ hostPreviewPosition: 'hidden' });
  assert.equal(migrated.hostPreviewPosition, 'above');
  assert.deepEqual(migrated.hostVisiblePanels, { ...DEFAULT_HOST_VISIBLE_PANELS, preview: false });

  const layout = { layout: 'library' as const, hostPreviewPosition: 'below' as const,
    hostPanelSizes: { ...DEFAULT_HOST_PANEL_SIZES, libraryQueue: 380 },
    hostVisiblePanels: { navigation: false, library: true, queue: false, preview: false, playback: true } };
  const saved = parseSettings(saveHostWorkspaceView([], ' Desk view ', layout));
  assert.equal(saved.hostWorkspaceViewName, 'Desk view');
  assert.deepEqual(selectHostWorkspaceView(saved.hostWorkspaceViews[0]), { ...layout, hostWorkspaceViewName: 'Desk view' });
  assert.equal(saveHostWorkspaceView(saved.hostWorkspaceViews, 'DESK VIEW', layout).hostWorkspaceViews.length, 1);
  assert.throws(() => parseSettings({ ...saved, hostWorkspaceViewName: 'Missing' }), /existing workspace view/);
  assert.throws(() => parseSettings({ ...saved, hostWorkspaceViews: [...saved.hostWorkspaceViews, ...saved.hostWorkspaceViews] }), /different name/);
  assert.throws(() => parseSettings({ hostVisiblePanels: { ...DEFAULT_HOST_VISIBLE_PANELS, queue: 'no' } }), /five workspace panels/);
  assert.deepEqual(builtInHostView('standard', layout.hostPanelSizes, 1100).hostVisiblePanels, DEFAULT_HOST_VISIBLE_PANELS);
});
