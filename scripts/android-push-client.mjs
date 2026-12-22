import { lstat, readFile, realpath, unlink } from 'node:fs/promises';
import { join, relative } from 'node:path';

/** Firebase client configuration is distinct from a private service-account
 * credential. Only validate the client configuration intended for this app. */
export const firebaseProjectId = 'karabooth-mobile-karaoke';
export const firebasePackageName = 'com.thepropervolume.karaoke';
const record = value => value && typeof value === 'object' && !Array.isArray(value);

export function androidPushClient(bytes) {
  try {
    if (typeof bytes !== 'string' || bytes.length > 256 * 1024) throw new Error();
    const input = JSON.parse(bytes);
    const project = input?.project_info;
    if (!record(project) || project.project_id !== firebaseProjectId ||
        typeof project.project_number !== 'string' || !/^[1-9][0-9]{5,19}$/.test(project.project_number) ||
        !Array.isArray(input.client) || input.client.length > 50) throw new Error();
    const matches = input.client.filter(client => client?.client_info?.android_client_info?.package_name === firebasePackageName);
    if (matches.length !== 1) throw new Error();
    const client = matches[0], appId = client.client_info.mobilesdk_app_id;
    if (typeof appId !== 'string' || !/^1:[0-9]+:android:[a-f0-9]{8,128}$/i.test(appId) ||
        appId.split(':')[1] !== project.project_number ||
        !Array.isArray(client.api_key) || !client.api_key.some(key => typeof key?.current_key === 'string' &&
          /^[A-Za-z0-9_-]{20,180}$/.test(key.current_key))) throw new Error();
    return { appId, senderId: project.project_number };
  } catch { throw new Error('Use the Firebase Android client google-services.json for the registered KaraBooth project and package.'); }
}

export function validateAndroidPushResources(xml, expected) {
  // The Google Services Gradle task emits these escaped-free identifiers as
  // Android string resources. Verify exact source-derived values before signing.
  const value = name => {
    const matches = [...xml.matchAll(new RegExp('<string\\s+name="' + name + '"(?:\\s+[^>]*)?>([^<]+)</string>', 'g'))];
    return matches.length === 1 ? matches[0][1].trim() : undefined;
  };
  if (typeof xml !== 'string' || value('google_app_id') !== expected.appId || value('gcm_defaultSenderId') !== expected.senderId)
    throw new Error('The Release build did not generate the expected Firebase application and sender resources.');
}

// Google Services changed the task output directory in newer Gradle builds.
// Keep the two verified release locations explicit; never search a full tree.
const releaseResourceFiles = [
  'app/build/generated/res/processReleaseGoogleServices/values/values.xml',
  'app/build/generated/res/google-services/release/values/values.xml',
];

async function generatedReleaseResourceFiles(android) {
  const root = await realpath(android);
  const files = [];
  for (const location of releaseResourceFiles) {
    const target = join(root, location);
    const info = await lstat(target).catch(error => {
      if (error.code !== 'ENOENT') throw error;
    });
    if (!info) continue;
    const actual = await realpath(target);
    if (!info.isFile() || info.isSymbolicLink() || relative(root, actual).replaceAll('\\', '/') !== location)
      throw new Error('Unsafe generated Firebase Release resource path.');
    files.push({ target, size: info.size });
  }
  return files;
}

/** Clear only the known generated files immediately before the rerun, so an old
 * valid resource file cannot be mistaken for output from this build. */
export async function clearAndroidPushReleaseResources(android) {
  for (const { target } of await generatedReleaseResourceFiles(android)) await unlink(target);
}

export async function verifyAndroidPushReleaseResources(android, expected) {
  const files = await generatedReleaseResourceFiles(android);
  if (files.length !== 1 || files[0].size > 256 * 1024)
    throw new Error('Expected exactly one generated Firebase Release resource file from this build.');
  validateAndroidPushResources(await readFile(files[0].target, 'utf8'), expected);
}
