import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CONTROL_LIMITS, ControlError, type ControlDiscovery } from '../../src/control/protocol';
import { controlSettingsDefinitions, controlSettingsPatch, controlSettingsResult } from '../../src/control/settings';
import { DEFAULT_SETTINGS, parseSettings } from '../../src/domain/settings';
import { DEFAULT_SHORTCUTS } from '../../src/domain/shortcuts';
import { applySettingsPatch } from '../../src/main/settings-patch';
import { SettingsUpdateQueue } from '../../src/main/settings-update-queue';
import { httpControl, serverFixture } from './fixtures';

const post = (d: ControlDiscovery, body: unknown, options: { anonymous?: boolean; path?: string } = {}) =>
  httpControl(d, options.path ?? '/v1/settings', { method: 'POST', anonymous: options.anonymous,
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

test('settings definitions cover every persistent preference and expose defaults without current private file locations', async () => {
  const { definitions } = controlSettingsDefinitions(new URLSearchParams(), true);
  assert.deepEqual(definitions.filter(entry => !entry.key.includes('.')).map(entry => entry.key).sort(), Object.keys(DEFAULT_SETTINGS).sort());
  const photoReview = definitions.find(entry => entry.key === 'photoReviewRequired');
  assert.equal(photoReview?.defaultValue, true);
  assert.equal(photoReview?.togglable, true);
  assert.equal(parseSettings(applySettingsPatch(DEFAULT_SETTINGS, controlSettingsPatch(DEFAULT_SETTINGS, {
    action: 'set', key: 'photoReviewRequired', value: false,
  }, 1440))).photoReviewRequired, false);
  assert.deepEqual(definitions.find(entry => entry.key === 'sourceVisibility.karafun'), {
    key: 'sourceVisibility.karafun', type: 'boolean', description: 'Include the karafun source in song searches and lists.',
    writable: true, togglable: true, defaultValue: true,
  });
  await serverFixture(async (_server, d) => {
    const result = await httpControl(d, '/v1/settings/definitions?key=sharedCatalogConfigFile');
    assert.equal(result.status, 200);
    assert.doesNotMatch(JSON.stringify(result.body), /catalog\.json/);
    assert.match(JSON.stringify(result.body), /"defaultValue":""/);
    assert.match(JSON.stringify(result.body), /"writable":false/);
    assert.equal((await httpControl(d, '/v1/settings/definitions?key=hostZoom&key=appearance')).status, 400);
    assert.equal((await httpControl(d, '/v1/settings/definitions?key=__proto__')).status, 400);
    const unavailable = await post(d, { action: 'set', key: 'hostZoom', value: 120 });
    assert.equal(unavailable.status, 501);
  });
});

test('settings writes validate authority and patch only the requested setting under parallel toggles', async () => {
  let current = parseSettings({}), attempted = 0;
  const queue = new SettingsUpdateQueue();
  await serverFixture(async (_server, d) => {
    assert.equal((await post(d, { action: 'toggle', key: 'sourceVisibility.karafun' }, { anonymous: true })).status, 401);
    assert.equal((await post(d, { action: 'set', key: 'hostZoom', value: 120, password: 'synthetic-secret' })).status, 400);
    assert.equal((await post(d, { action: 'set', key: 'hostZoom', value: 120 }, { path: '/v1/settings?includePrivatePaths=true' })).status, 400);
    assert.equal((await post(d, { action: 'set', key: 'providerCatalogProfiles.karafun', value: '/private/example.json' })).status, 501);
    assert.equal((await post(d, { action: 'set', key: 'ytDlpExecutable', value: '/private/example' })).status, 501);
    assert.equal((await post(d, { action: 'set', key: 'ytDlpCookiesFile', value: '/private/account-export.txt' })).status, 501);
    assert.equal((await post(d, { action: 'toggle', key: 'ytDlpCookiesEnabled' })).status, 501);
    assert.equal((await post(d, { action: 'toggle', key: 'localQueueControlEnabled' })).status, 501);
    assert.equal((await post(d, { action: 'toggle', key: 'boothName' })).status, 400);
    assert.equal(attempted, 0);
    assert.equal((await post(d, { action: 'set', key: 'hostZoom', value: 120 })).status, 200);
    assert.equal((await post(d, { action: 'set', key: 'hostZoom', value: 108 })).status, 400);
    assert.equal(current.hostZoom, 120);
    const toggles = await Promise.all([post(d, { action: 'toggle', key: 'sourceVisibility.karafun' }),
      post(d, { action: 'toggle', key: 'sourceVisibility.karafun' })]);
    assert(toggles.every(reply => reply.status === 200));
    assert.deepEqual(current.sourceVisibility, DEFAULT_SETTINGS.sourceVisibility);
    assert.equal((await post(d, { action: 'set', key: 'hostPanelSizes.sidebar', value: 250 })).status, 200);
    assert.deepEqual(current.hostPanelSizes, { ...DEFAULT_SETTINGS.hostPanelSizes, sidebar: 250 });
    const artists = Array.from({ length: 100 }, (_, index) => `Synthetic artist for local settings test ${index}`);
    assert(Buffer.byteLength(JSON.stringify(artists)) > CONTROL_LIMITS.requestBytes);
    assert.equal((await post(d, { action: 'set', key: 'artistBlacklist', value: artists })).status, 200);
    assert.deepEqual(current.artistBlacklist, artists);
    assert.equal(attempted, 6);
  }, { adapter: {
    getState: () => ({}), getSettings: () => current, getShortcuts: () => DEFAULT_SHORTCUTS,
    applySettingsChange: (action, signal) => queue.run(() => {
      signal.throwIfAborted();
      const before = current;
      attempted++;
      try { current = applySettingsPatch(before, controlSettingsPatch(before, action, 1440)); }
      catch { throw new ControlError('invalid-request', 'Invalid preference value.'); }
      return controlSettingsResult(action.key, before, current);
    }),
  } });
});

test('layout and saved workspace settings use the same linked values as the desktop', () => {
  const before = parseSettings({ hostWorkspaceViews: [{ name: 'Stage layout', layout: 'library', hostPreviewPosition: 'below',
    hostPanelSizes: { ...DEFAULT_SETTINGS.hostPanelSizes, sidebar: 250 },
    hostVisiblePanels: { ...DEFAULT_SETTINGS.hostVisiblePanels, preview: false } }] });
  const selected = applySettingsPatch(before, controlSettingsPatch(before, { action: 'set', key: 'hostWorkspaceViewName', value: 'stage layout' }, 1200));
  assert.equal(selected.hostWorkspaceViewName, 'Stage layout');
  assert.equal(selected.layout, 'library');
  assert.equal(selected.hostPreviewPosition, 'below');
  assert.equal(selected.hostPanelSizes.sidebar, 250);
  assert.equal(selected.hostVisiblePanels.preview, false);
  const next = applySettingsPatch(selected, controlSettingsPatch(selected, { action: 'set', key: 'layout', value: 'rotation' }, 1200));
  assert.equal(next.hostWorkspaceViewName, '');
  assert.equal(next.layout, 'rotation');
  assert.equal(next.hostPanelSizes.queue, 480);
  assert.equal(next.hostVisiblePanels.preview, true);
});
