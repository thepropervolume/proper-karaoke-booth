import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { installerNames, releaseBetaTag, releaseVersion, versionChanged } from './release-artifacts.mjs';

const origin = 'https://release.thepropervolume.com/booth';
const digest = /^[a-f0-9]{64}$/;
const commitSha = /^[a-f0-9]{40}$/;

export async function checkMacDownloads(version, commit, fetcher = fetch, betaTag = null) {
  releaseVersion(version);
  assert.match(commit, commitSha);
  if (betaTag !== null) releaseBetaTag(betaTag);
  const pinned = origin + (betaTag ? '/beta' : '') + '/v' + version;
  const options = { cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(45_000) };
  async function get(path) {
    const response = await fetcher(path, options);
    assert.equal(response.status, 200, path);
    return response;
  }
  const redirects = [301, 302, 303, 307, 308];
  const latestManifest = origin + '/latest/release-manifest.json';
  const [manifest, latest, sums] = await Promise.all([
    get(pinned + '/release-manifest.json').then(response => response.json()),
    betaTag ? null : fetcher(latestManifest, { ...options, method: 'HEAD', redirect: 'manual' }),
    get(pinned + '/SHA256SUMS.txt').then(response => response.text()),
  ]);
  let latestVersion = null;
  if (!betaTag) {
    assert.ok(redirects.includes(latest.status), 'Missing latest manifest redirect.');
    const location = latest.headers.get('location');
    assert.ok(location, 'Missing latest manifest redirect location.');
    const target = new URL(location, latestManifest);
    latestVersion = releaseVersion(/^\/booth\/v([0-9.]+)\/release-manifest\.json$/.exec(target.pathname)?.[1]);
    assert.equal(target.href, origin + '/v' + latestVersion + '/release-manifest.json', 'Incorrect latest manifest redirect.');
  }
  assert.equal(manifest.version, version);
  assert.equal(manifest.tag, betaTag ?? 'v' + version);
  if (betaTag) assert.equal(manifest.channel, 'beta');
  assert.equal(manifest.sourceCommit, commit);
  assert.ok(Array.isArray(manifest.artifacts));
  if (latestVersion !== null && latestVersion !== version) versionChanged(version, latestVersion);

  const expected = installerNames(version, 'mac').filter(name => /\.(?:dmg|pkg|zip)$/.test(name));
  const checksums = new Map();
  for (const line of sums.trim().split(/\r?\n/)) {
    const [hash, file] = line.trim().split(/\s+/);
    assert.ok(!checksums.has(file), 'Duplicate checksum: ' + file);
    checksums.set(file, hash);
  }
  await Promise.all(expected.map(async name => {
    const records = manifest.artifacts.filter(item => item?.file === name);
    assert.equal(records.length, 1, 'Expected one release entry for ' + name);
    const [{ sha256, bytes }] = records;
    assert.match(sha256, digest, 'Invalid checksum: ' + name);
    assert.equal(checksums.get(name), sha256, 'Checksum metadata differs: ' + name);
    assert.ok(Number.isSafeInteger(bytes) && bytes > 0, 'Invalid size: ' + name);
    const permanentUrl = pinned + '/' + name;
    const response = await fetcher(permanentUrl, { ...options, method: 'HEAD' });
    assert.equal(response.status, 200, permanentUrl);
    assert.equal(Number(response.headers.get('content-length')), bytes, 'Incorrect download size: ' + name);
    if (latestVersion === version) {
      const alias = name.replace('-' + version + '-', '-');
      const result = await fetcher(origin + '/latest/' + alias, { ...options, method: 'HEAD', redirect: 'manual' });
      assert.ok(redirects.includes(result.status), 'Missing latest redirect: ' + alias);
      const location = result.headers.get('location');
      assert.ok(location, 'Missing redirect location: ' + alias);
      assert.equal(new URL(location, origin + '/latest/').href, permanentUrl, 'Incorrect latest redirect: ' + alias);
    }
  }));
  return { version, commit, verifiedInstallers: expected, latestAliasesChecked: latestVersion === version };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (![4, 5].includes(process.argv.length)) throw new Error('Usage: node scripts/check-mac-downloads.mjs VERSION COMMIT [BETA_TAG]');
  const result = await checkMacDownloads(process.argv[2], process.argv[3], fetch, process.argv[4] || null);
  console.log(JSON.stringify(result, null, 2));
}
