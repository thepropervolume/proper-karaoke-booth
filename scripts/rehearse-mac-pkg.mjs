import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import config from '../electron-builder.config.mjs';
import { sha256 } from './release-artifacts.mjs';

// This installs into /Applications and /usr/local/bin. Use the disposable
// GitHub-hosted runner only.
assert.equal(process.env.RUNNER_ENVIRONMENT, 'github-hosted');
assert.equal(process.platform, 'darwin');
assert.ok(['arm64', 'x64'].includes(process.arch));

const run = (file, args) => execFileSync(file, args, { timeout: 180_000, encoding: 'utf8' }).trim();
const { version } = JSON.parse(await readFile('package.json', 'utf8'));
const prefix = `Proper-Karaoke-Booth-${version}-mac`;
const receipt = JSON.parse(await readFile(join('release', prefix + '-build.json'), 'utf8'));
assert.equal(receipt.version, version);
assert.equal(receipt.sourceCommit, run('git', ['rev-parse', 'HEAD']));
assert.equal(receipt.codeSigning, 'developer-id');
assert.equal(receipt.notarized, true);
const name = `${prefix}-${process.arch}.pkg`;
const pkg = join('release', name);
assert.equal(await sha256(pkg), receipt.artifacts.find(item => item.file === name)?.sha256);
run('/usr/sbin/spctl', ['--assess', '--type', 'install', pkg]);
console.log(run('/usr/bin/sudo', ['-n', '/usr/sbin/installer', '-pkg', pkg, '-target', '/']));
assert.ok(run('/usr/sbin/pkgutil', ['--pkg-info', config.appId]).split('\n').includes('version: ' + version));
run('/usr/bin/codesign', ['--verify', '--deep', '--strict', `/Applications/${config.executableName}.app`]);
const installed = JSON.parse(run('/usr/local/bin/karabooth-cli', ['--version', '--json']));
assert.equal(installed.version, version);
assert.equal(installed.commit, receipt.sourceCommit);
console.log(`PASS: ${process.arch} PKG installed the exact release app and bundled CLI.`);
