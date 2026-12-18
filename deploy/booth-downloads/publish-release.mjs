import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { collectRelease, platformNames, mobilePlatformNames, PLANNING_NAMES, releaseVersion } from './scripts/release-artifacts.mjs';

// This helper runs only the installed verifier and page renderer. Build uploads are data.
const [operation, version, ...args] = process.argv.slice(2);
releaseVersion(version);
if (operation === 'names' && args.length === 1) {
  const [scope] = args;
  console.log(JSON.stringify(scope === 'planning' ? PLANNING_NAMES : ['android', 'ios'].includes(scope) ? mobilePlatformNames(version, scope) : platformNames(version, scope)));
} else if (operation === 'verify' && (args.length === 3 || args.length === 4)) {
  const [directory, commit, sourceSha256, betaTag = null] = args;
  assert.match(sourceSha256, /^[0-9a-f]{64}$/);
  await collectRelease(directory, version, commit, sourceSha256, betaTag);
} else if (operation === 'verify-beta-web' && args.length === 3) {
  const [directory, commit, betaTag] = args;
  const { verifyBetaWeb } = await import('./beta-web.mjs');
  await verifyBetaWeb(directory, version, commit, betaTag);
} else if (operation === 'identity' && args.length === 1) {
  const manifest = JSON.parse(await readFile(join(args[0], 'release-manifest.json'), 'utf8'));
  assert.equal(manifest.version, version);
  assert.match(manifest.sourceCommit, /^[0-9a-f]{40}$/);
  console.log(manifest.sourceCommit);
} else {
  throw new Error('Invalid release helper operation.');
}
