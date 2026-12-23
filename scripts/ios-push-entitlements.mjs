/** Verify only the expected nonsecret properties of a decoded Apple profile or
 * signed entitlement plist. Never print a profile, certificate or entitlement value. */
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const appId = 'com.thepropervolume.karaoke';
const domains = ['applinks:queue.thepropervolume.com', 'webcredentials:thepropervolume.com'];
const record = value => value && typeof value === 'object' && !Array.isArray(value);
function requireValue(condition, message) { if (!condition) throw new Error(message); }

export function validateProductionPushProfile(profile, teamId) {
  requireValue(/^[A-Z0-9]{10}$/.test(teamId), 'Invalid configured Apple team.');
  const entitlements = profile?.Entitlements;
  requireValue(record(entitlements) && entitlements['aps-environment'] === 'production', 'The App distribution profile lacks production APNs.');
  requireValue(entitlements['application-identifier'] === teamId + '.' + appId &&
    entitlements['get-task-allow'] === false, 'The App profile is not the expected distribution identity.');
}

export function validateProductionPushEntitlements(signed, profile, teamId) {
  validateProductionPushProfile(profile, teamId);
  requireValue(record(signed) && signed['aps-environment'] === 'production' &&
    signed['application-identifier'] === teamId + '.' + appId && signed['get-task-allow'] !== true,
    'The archive is missing the expected production App push entitlement.');
  const linkedDomains = signed['com.apple.developer.associated-domains'];
  requireValue(Array.isArray(linkedDomains) && linkedDomains.length === domains.length &&
    domains.every(value => linkedDomains.includes(value)), 'The signed App associated domains changed.');
}

export function validateWidgetEntitlements(signed) {
  requireValue(record(signed) && !Object.hasOwn(signed, 'aps-environment'),
    'The WidgetKit extension must not acquire the App push entitlement.');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const [mode, teamId, first, second] = process.argv.slice(2);
    const json = path => JSON.parse(readFileSync(path, 'utf8'));
    if (mode === 'profile') validateProductionPushProfile({ Entitlements: json(first) }, teamId);
    else if (mode === 'archive') validateProductionPushEntitlements(json(first), { Entitlements: json(second) }, teamId);
    else if (mode === 'widget') validateWidgetEntitlements(json(first));
    else throw new Error('Unexpected verification mode.');
  } catch {
    console.error('Production iOS push signing verification failed.');
    process.exitCode = 1;
  }
}
