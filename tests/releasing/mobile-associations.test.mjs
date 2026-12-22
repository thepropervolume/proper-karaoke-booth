import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';

test('mobile associations retain room links, credentials, all signing certificates and the exact native Spotify callback', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'tpv-mobile-associations-'));
  const fingerprints = ['AA', 'BB', 'CC'].map(part => Array(32).fill(part).join(':'));
  try {
    execFileSync(process.execPath, [resolve('deploy/queue-relay/build-mobile-associations.mjs'), directory], {
      env: { ...process.env, KARABOOTH_APPLE_APP_ID_PREFIX: 'ABCDEFGHIJ',
        KARABOOTH_ANDROID_APP_SIGNING_SHA256: fingerprints.join(',') },
    });
    const read = async (host, file) => JSON.parse(await readFile(join(directory, host, '.well-known', file), 'utf8'));
    const queueApple = await read('queue.thepropervolume.com', 'apple-app-site-association');
    const apexApple = await read('thepropervolume.com', 'apple-app-site-association');
    assert.deepEqual(queueApple.applinks.details, [{
      appIDs: ['ABCDEFGHIJ.com.thepropervolume.karaoke'],
      components: [{ '/': '/join/*' }, { '/': '/native/spotify/callback' }],
    }]);
    assert.deepEqual(apexApple.webcredentials.apps, ['ABCDEFGHIJ.com.thepropervolume.karaoke']);
    for (const [host, relation] of [
      ['queue.thepropervolume.com', 'delegate_permission/common.handle_all_urls'],
      ['thepropervolume.com', 'delegate_permission/common.get_login_creds'],
    ]) {
      const android = await read(host, 'assetlinks.json');
      assert.deepEqual(android, [{ relation: [relation], target: {
        namespace: 'android_app', package_name: 'com.thepropervolume.karaoke', sha256_cert_fingerprints: fingerprints,
      } }]);
    }
  } finally { await rm(directory, { recursive: true, force: true }); }
});
