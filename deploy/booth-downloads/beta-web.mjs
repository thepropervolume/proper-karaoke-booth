import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { fileRecord, releaseAssetNames, releaseBetaTag, releaseVersion } from './scripts/release-artifacts.mjs';

const repository = 'thepropervolume/proper-karaoke-booth';
const apiRoot = `https://api.github.com/repos/${repository}`;
export const BETA_WEB_FILES = ['release-manifest.json', 'SHA256SUMS.txt', 'RELEASE_NOTES.md'];

function exactNames(actual, expected) {
  assert.deepEqual([...actual].sort(), [...expected].sort(), 'Beta metadata or GitHub assets are incomplete or unexpected.');
}

async function githubJSON(path) {
  const response = await fetch(apiRoot + path, {
    headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'TPV-KaraBooth-Beta-Publisher' },
    redirect: 'error', signal: AbortSignal.timeout(20000),
  });
  assert.equal(response.status, 200, 'GitHub could not verify the public beta release.');
  const data = await response.text();
  assert.ok(data.length <= 2 * 1024 * 1024, 'GitHub release metadata exceeded its limit.');
  return JSON.parse(data);
}

/** Validate a metadata-only release before any public files are installed. */
export async function verifyBetaWeb(directory, version, commit, tag, getJSON = githubJSON) {
  releaseVersion(version);
  releaseBetaTag(tag);
  assert.match(commit, /^[a-f0-9]{40}$/);
  exactNames(await readdir(directory), BETA_WEB_FILES);
  const metadata = await Promise.all(BETA_WEB_FILES.map(name => fileRecord(directory, name)));
  const byName = new Map(metadata.map(record => [record.file, record]));
  assert.ok(metadata.every(record => record.bytes <= 4 * 1024 * 1024), 'Beta metadata exceeds its limit.');
  const manifest = JSON.parse(await readFile(join(directory, 'release-manifest.json'), 'utf8'));
  assert.equal(manifest.version, version);
  assert.equal(manifest.sourceCommit, commit);
  assert.equal(manifest.tag, tag);
  assert.equal(manifest.channel, 'beta');
  assert.equal(manifest.hosting, 'github');
  assert.ok(Array.isArray(manifest.artifacts));
  exactNames(manifest.artifacts.map(record => record.file), releaseAssetNames(version)
    .filter(name => !['release-manifest.json', 'SHA256SUMS.txt'].includes(name)));
  for (const record of manifest.artifacts) {
    assert.match(record.sha256, /^[a-f0-9]{64}$/);
    assert.ok(Number.isSafeInteger(record.bytes) && record.bytes > 0);
  }
  assert.deepEqual(manifest.artifacts.find(record => record.file === 'RELEASE_NOTES.md'), byName.get('RELEASE_NOTES.md'));
  const checksums = [...manifest.artifacts, byName.get('release-manifest.json')]
    .map(record => `${record.sha256}  ${record.file}\n`).join('');
  assert.equal(await readFile(join(directory, 'SHA256SUMS.txt'), 'utf8'), checksums, 'The beta checksum file does not match its manifest.');
  const records = [...manifest.artifacts, byName.get('release-manifest.json'), byName.get('SHA256SUMS.txt')];

  // The tag and assets must already be visible to an unauthenticated browser.
  // The fixed GitHub origin and validated tag prevent arbitrary external URLs.
  const release = await getJSON('/releases/tags/' + tag);
  assert.equal(release.tag_name, tag);
  assert.equal(release.draft, false);
  assert.equal(release.prerelease, true);
  const revision = await getJSON('/commits/' + tag);
  assert.equal(revision.sha, commit, 'The public beta tag points to another source commit.');
  assert.ok(Array.isArray(release.assets));
  exactNames(release.assets.map(asset => asset.name), records.map(record => record.file));
  const assets = new Map(release.assets.map(asset => [asset.name, asset]));
  for (const record of records) {
    const asset = assets.get(record.file);
    assert.equal(asset.state, 'uploaded');
    assert.equal(asset.size, record.bytes, `GitHub asset size differs: ${record.file}`);
    assert.equal(asset.digest, 'sha256:' + record.sha256, `GitHub asset checksum differs: ${record.file}`);
    assert.equal(asset.browser_download_url, `https://github.com/${repository}/releases/download/${tag}/${encodeURIComponent(record.file)}`);
  }
}
