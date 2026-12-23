import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkMacDownloads, checkPublicBetaAssets } from '../../scripts/check-mac-downloads.mjs';
import { installerNames, releaseAssetNames } from '../../scripts/release-artifacts.mjs';

const version = '0.10.39';
const commit = '1'.repeat(40);
const sha256 = '2'.repeat(64);
const expected = installerNames(version, 'mac').filter(name => /\.(?:dmg|pkg|zip)$/.test(name));
function fixture({ skip, aliasOverride, wrongSize, latestVersion = version, betaTag = null } = {}) {
  const requests = [];
  const manifest = { version, tag: betaTag ?? 'v' + version, sourceCommit: commit,
    ...(betaTag ? { channel: 'beta' } : {}),
    artifacts: expected.filter(file => file !== skip).map(file => ({ file, sha256, bytes: 500 })) };
  return { requests, async fetcher(input, init) {
    const url = new URL(input);
    requests.push({ url, init });
    assert.equal(url.origin, 'https://release.thepropervolume.com');
    const leaf = url.pathname.split('/').at(-1);
    if (leaf === 'release-manifest.json') {
      if (url.pathname.includes('/latest/'))
        return new Response(null, { status: 302, headers: { Location: '/booth/v' + latestVersion + '/release-manifest.json' } });
      return Response.json(manifest);
    }
    if (leaf === 'SHA256SUMS.txt')
      return new Response(manifest.artifacts.map(item => item.sha256 + '  ' + item.file).join('\n'));
    assert.equal(init.method, 'HEAD');
    if (url.pathname.includes('/latest/')) {
      assert.equal(init.redirect, 'manual');
      const file = expected.find(file => file.replace('-' + version + '-', '-') === leaf);
      return new Response(null, { status: 302, headers: { Location: aliasOverride ?? '/booth/v' + version + '/' + file } });
    }
    assert.equal(init.redirect, 'error');
    return new Response(null, { headers: { 'Content-Length': leaf === wrongSize ? '501' : '500' } });
  } };
}

test('all six Mac editions have versioned files and the expected latest download aliases', async () => {
  const { fetcher, requests } = fixture();
  const result = await checkMacDownloads(version, commit, fetcher);
  assert.equal(result.latestAliasesChecked, true);
  assert.equal(requests.filter(entry => entry.init.method === 'HEAD').length, 13);
  assert.deepEqual(result.verifiedInstallers, expected);
});

test('a missing Intel package, mismatched file length, and unsafe alias fail publication verification', async () => {
  const missing = expected.find(name => name.endsWith('mac-x64.pkg'));
  await assert.rejects(checkMacDownloads(version, commit, fixture({ skip: missing }).fetcher), /Expected one release entry/);
  await assert.rejects(checkMacDownloads(version, commit, fixture({ wrongSize: expected[0] }).fetcher), /Incorrect download size/);
  await assert.rejects(checkMacDownloads(version, commit, fixture({ aliasOverride: 'https://example.com/elsewhere' }).fetcher),
    /Incorrect latest redirect/);
});

test('a newer publication can move latest aliases without changing the pinned release check', async () => {
  const { fetcher, requests } = fixture({ latestVersion: '0.10.40' });
  const result = await checkMacDownloads(version, commit, fetcher);
  assert.equal(result.latestAliasesChecked, false);
  assert.equal(requests.filter(entry => entry.init.method === 'HEAD').length, 7);
  await assert.rejects(checkMacDownloads(version, commit, fixture({ latestVersion: '0.10.38' }).fetcher), /never reuse or downgrade/);
});

test('an origin-hosted beta checks only its pinned installers and never checks stable aliases', async () => {
  const betaTag = 'v1.0.0-beta.1';
  const { fetcher, requests } = fixture({ betaTag });
  const result = await checkMacDownloads(version, commit, fetcher, betaTag);
  assert.equal(result.latestAliasesChecked, false);
  assert.deepEqual(result.verifiedInstallers, expected);
  assert.ok(requests.every(entry => entry.url.pathname.startsWith('/booth/beta/v' + version + '/')));
  await assert.rejects(checkMacDownloads(version, commit, fixture({ betaTag }).fetcher, 'v1.0.0-beta.2'));
});

test('GitHub-backed beta verifies all anonymous installer and metadata downloads and rejects unsafe redirects', async () => {
  const betaTag = 'v1.0.0-beta.1';
  const records = releaseAssetNames(version).map(file => ({ file, bytes: 500 }));
  const urls = [];
  const fixture = (host = 'release-assets.githubusercontent.com', size = '500') => async (url, init) => {
    urls.push(url.href);
    assert.equal(init.method, 'HEAD');
    assert.equal(init.redirect, 'manual');
    assert.ok(!init.headers?.Authorization);
    if (url.hostname === 'github.com') return new Response(null, { status: 302, headers: { Location: 'https://' + host + '/asset' } });
    return new Response(null, { status: 200, headers: { 'Content-Length': size } });
  };
  await checkPublicBetaAssets(version, betaTag, records, fixture());
  assert.equal(urls.length, records.length * 2);
  await assert.rejects(checkPublicBetaAssets(version, betaTag, records, fixture('example.com')), /Unexpected beta asset download host/);
  await assert.rejects(checkPublicBetaAssets(version, betaTag, records, fixture(undefined, '501')), /Public beta download size differs/);
});
