import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const [output] = process.argv.slice(2);
const applePrefix = process.env.KARABOOTH_APPLE_APP_ID_PREFIX;
const androidFingerprints = (process.env.KARABOOTH_ANDROID_APP_SIGNING_SHA256 ?? '').trim().split(/[,\s]+/);
const isSha256Fingerprint = value => /^(?:[A-Fa-f0-9]{2}:){31}[A-Fa-f0-9]{2}$/.test(value);
if (!output || !/^[A-Z0-9]{10}$/.test(applePrefix ?? '') ||
    !androidFingerprints.every(isSha256Fingerprint)) {
  throw new Error('Pass an output directory and set KARABOOTH_APPLE_APP_ID_PREFIX and KARABOOTH_ANDROID_APP_SIGNING_SHA256 to the confirmed public signing identifiers.');
}

const appId = 'com.thepropervolume.karaoke';
const appleAppId = `${applePrefix}.${appId}`;
const androidTarget = {
  namespace: 'android_app',
  package_name: appId,
  sha256_cert_fingerprints: [...new Set(androidFingerprints.map(fingerprint => fingerprint.toUpperCase()))],
};

const hosts = {
  'queue.thepropervolume.com': {
    'apple-app-site-association': { applinks: { details: [{ appIDs: [appleAppId], components: [{ '/': '/join/*' }, { '/': '/native/spotify/callback' }] }] } },
    'assetlinks.json': [{ relation: ['delegate_permission/common.handle_all_urls'], target: androidTarget }],
  },
  'thepropervolume.com': {
    'apple-app-site-association': { webcredentials: { apps: [appleAppId] } },
    'assetlinks.json': [{ relation: ['delegate_permission/common.get_login_creds'], target: androidTarget }],
  },
};

for (const [host, files] of Object.entries(hosts)) {
  const directory = resolve(output, host, '.well-known');
  await mkdir(directory, { recursive: true });
  for (const [name, content] of Object.entries(files)) {
    await writeFile(resolve(directory, name), JSON.stringify(content, null, 2) + '\n');
  }
}
