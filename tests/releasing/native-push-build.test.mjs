import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { androidPushClient, validateAndroidPushResources } from '../../scripts/android-push-client.mjs';
import { validateProductionPushProfile, validateProductionPushEntitlements, validateWidgetEntitlements } from '../../scripts/ios-push-entitlements.mjs';

const senderId = '100000000001', appId = '1:' + senderId + ':android:0123456789abcdef';
const client = {
  project_info: { project_number: senderId, project_id: 'karabooth-mobile-karaoke' },
  client: [{
    client_info: { mobilesdk_app_id: appId, android_client_info: { package_name: 'com.thepropervolume.karaoke' } },
    api_key: [{ current_key: 'SyntheticClientKeyOnly00000001' }],
  }],
};

test('Firebase signed-build client validation fences the registered project and package and requires a consistent sender', () => {
  assert.deepEqual(androidPushClient(JSON.stringify(client)), { appId, senderId });
  const wrongProject = structuredClone(client); wrongProject.project_info.project_id = 'other';
  const wrongPackage = structuredClone(client); wrongPackage.client[0].client_info.android_client_info.package_name = 'incorrect';
  const wrongSender = structuredClone(client); wrongSender.client[0].client_info.mobilesdk_app_id = '1:9999999:android:0123456789abcdef';
  const duplicated = structuredClone(client); duplicated.client.push(duplicated.client[0]);
  const noKey = structuredClone(client); noKey.client[0].api_key = [];
  for (const value of [wrongProject, wrongPackage, wrongSender, duplicated, noKey, { type: 'service_account' }])
    assert.throws(() => androidPushClient(JSON.stringify(value)), /registered KaraBooth project/);
});

test('Configured Release resources must match both verified client identifiers exactly', () => {
  const values = '<resources><string name="google_app_id" translatable="false">' + appId +
    '</string><string name="gcm_defaultSenderId" translatable="false">' + senderId + '</string></resources>';
  assert.doesNotThrow(() => validateAndroidPushResources(values, { appId, senderId }));
  assert.throws(() => validateAndroidPushResources(values.replace(senderId, '000000'), { appId, senderId }));
  assert.throws(() => validateAndroidPushResources('<resources/>', { appId, senderId }));
  assert.throws(() => validateAndroidPushResources(values + values, { appId, senderId }));
});

const team = 'ABCDEFGHIJ', identifier = team + '.com.thepropervolume.karaoke';
const profile = { Entitlements: { 'aps-environment': 'production', 'application-identifier': identifier, 'get-task-allow': false } };
const signed = { ...profile.Entitlements, 'com.apple.developer.associated-domains': [
  'applinks:queue.thepropervolume.com', 'webcredentials:thepropervolume.com',
] };

test('Apple production profile and signed App independently require production APS and preserve exact domains', () => {
  assert.doesNotThrow(() => validateProductionPushProfile(profile, team));
  assert.doesNotThrow(() => validateProductionPushEntitlements(signed, profile, team));
  for (const aps of ['development', undefined]) {
    assert.throws(() => validateProductionPushProfile({ Entitlements: { ...profile.Entitlements, 'aps-environment': aps } }, team));
    assert.throws(() => validateProductionPushEntitlements({ ...signed, 'aps-environment': aps }, profile, team));
  }
  assert.throws(() => validateProductionPushProfile({ Entitlements: { ...profile.Entitlements, 'get-task-allow': true } }, team));
  assert.throws(() => validateProductionPushEntitlements({ ...signed, 'com.apple.developer.associated-domains': [] }, profile, team));
  assert.doesNotThrow(() => validateWidgetEntitlements({}));
  assert.throws(() => validateWidgetEntitlements({ 'aps-environment': 'production' }));
});

test('Only the iOS App Release target gains the production push entitlement', async () => {
  const project = await readFile('mobile/ios/App/App.xcodeproj/project.pbxproj', 'utf8');
  const values = [...project.matchAll(/CODE_SIGN_ENTITLEMENTS\s*=\s*([^;]+);/g)].map(match => match[1]);
  assert.deepEqual(values, ['App/App.entitlements', 'App/App.PushProduction.entitlements']);
  const production = await readFile('mobile/ios/App/App/App.PushProduction.entitlements', 'utf8');
  assert.match(production, /<key>aps-environment<\/key>\s*<string>production<\/string>/);
  assert.match(production, /applinks:queue\.thepropervolume\.com/);
  assert.match(production, /webcredentials:thepropervolume\.com/);
});
