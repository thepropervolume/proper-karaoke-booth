import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { distributionFiles } from '../../scripts/package-control-cli.mjs';

const platforms = ['windows-x64', 'linux-x64', 'linux-arm64', 'macos-x64', 'macos-arm64'];
const provenance = { version: '0.10.30', commit: 'a'.repeat(40), builtAt: '2026-12-01T00:00:00.000Z', node: '24.15.0' };
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const synthetic = platform => {
  const file = 'karabooth-cli-' + provenance.version + '-' + platform + (platform === 'windows-x64' ? '.zip' : '.tar.gz');
  return { platform, archive: { file, sha256: hash(file) }, ...(platform.startsWith('linux-') ? {
    rpm: { file: 'karabooth-cli-0.10.30-1.' + (platform === 'linux-x64' ? 'x86_64' : 'aarch64') + '.rpm', sha256: hash(platform) },
  } : {}) };
};

test('the package-manager recipes refer to one immutable official version and platform hash', () => {
  const manifest = { ...provenance, assets: Object.fromEntries(platforms.map(platform => [platform, synthetic(platform)])) };
  const files = distributionFiles(manifest);
  const homebrew = files['karabooth-cli.rb'];
  for (const platform of platforms.slice(1)) {
    assert.ok(homebrew.includes('/booth/cli/v0.10.30/' + manifest.assets[platform].archive.file));
    assert.ok(homebrew.includes(manifest.assets[platform].archive.sha256));
  }
  assert.match(homebrew, /bash_completion[\s\S]*zsh_completion[\s\S]*fish_completion/);
  assert.match(homebrew, /man1\.install libexec\/"karabooth-cli\.1"/);
  assert.match(files.PKGBUILD, /usr\/share\/man\/man1\/karabooth-cli\.1/);
  const win = manifest.assets['windows-x64'].archive;
  assert.ok(files['TheProperVolume.KaraBoothCLI.yaml'].includes(win.sha256.toUpperCase()));
  assert.match(files['TheProperVolume.KaraBoothCLI.yaml'], /RelativeFilePath: karabooth-cli\.exe/);
  assert.deepEqual(JSON.parse(files['karabooth-cli.json']).architecture['64bit'], {
    url: 'https://release.thepropervolume.com/booth/cli/v0.10.30/' + win.file, hash: win.sha256,
  });
  for (const platform of ['linux-x64', 'linux-arm64']) assert.ok(files.PKGBUILD.includes(manifest.assets[platform].archive.sha256));
});

test('assembly verifies platform archives and RPMs, and fences mismatched source provenance', async () => {
  const work = await mkdtemp(join(tmpdir(), 'karabooth-cli-distribution-test-'));
  try {
    const input = join(work, 'input'), output = join(work, 'output');
    for (const platform of platforms) {
      const asset = synthetic(platform), folder = join(input, platform);
      await mkdir(folder, { recursive: true });
      await writeFile(join(folder, asset.archive.file), asset.archive.file);
      if (asset.rpm) await writeFile(join(folder, asset.rpm.file), platform);
      await writeFile(join(folder, platform + '.json'), JSON.stringify({ ...provenance, ...asset }));
    }
    const collect = target => execFileSync(process.execPath, ['scripts/package-control-cli.mjs', 'assemble', input, target],
      { encoding: 'utf8', stdio: 'pipe', timeout: 20_000 });
    collect(output);
    const files = await readdir(output);
    assert.equal(files.length, 14);
    const manifest = JSON.parse(await readFile(join(output, 'cli-release-manifest.json'), 'utf8'));
    assert.deepEqual(Object.keys(manifest.assets), platforms);
    const sums = await readFile(join(output, 'SHA256SUMS'), 'utf8');
    for (const file of files.filter(name => name !== 'SHA256SUMS')) {
      assert.ok(sums.includes(hash(await readFile(join(output, file))) + '  ' + file + '\n'));
    }
    await writeFile(join(input, 'windows-x64', synthetic('windows-x64').archive.file), 'corrupt');
    assert.throws(() => collect(join(work, 'corrupt')), /AssertionError/);
    await writeFile(join(input, 'windows-x64', synthetic('windows-x64').archive.file), synthetic('windows-x64').archive.file);
    await writeFile(join(input, 'macos-x64', 'macos-x64.json'), JSON.stringify({ ...provenance, commit: 'b'.repeat(40), ...synthetic('macos-x64') }));
    assert.throws(() => collect(join(work, 'wrong-source')), /All artifacts must share one source revision/);
  } finally { await rm(work, { recursive: true, force: true }); }
});


test('direct install verifies the pinned archive before activation and preserves an existing launcher',
  { skip: !['linux', 'darwin'].includes(process.platform) }, async () => {
    const work = await mkdtemp(join(tmpdir(), 'karabooth-cli-installer-test-'));
    try {
      const mockBin = join(work, 'fixture-bin'), payload = join(work, 'payload'), prefix = join(work, 'install with spaces');
      await mkdir(mockBin); await mkdir(payload);
      await writeFile(join(payload, 'karabooth-cli'), '#!/bin/sh\nprintf "karabooth-cli 0.10.30\\nCommit: fixture\\nBuild date: fixture\\n"\n', { mode: 0o755 });
      const archive = join(work, 'fixture.tar.gz');
      execFileSync('tar', ['-czf', archive, '-C', payload, 'karabooth-cli']);
      await writeFile(join(mockBin, 'curl'), ['#!/bin/sh', 'while [ "$#" -gt 1 ]; do',
        '  if [ "$1" = --output ]; then cp "$KARABOOTH_TEST_ARCHIVE" "$2"; exit; fi', '  shift', 'done', 'exit 1', '',
      ].join('\n'), { mode: 0o755 });
      const env = { ...process.env, PATH: mockBin + ':' + process.env.PATH,
        KARABOOTH_CLI_PREFIX: prefix, KARABOOTH_TEST_ARCHIVE: archive };
      const expected = hash(await readFile(archive));
      const install = checksum => spawnSync('sh', ['assets/cli/install-karabooth-cli.sh', provenance.version, checksum],
        { env, encoding: 'utf8', timeout: 10_000 });
      const rejected = install('0'.repeat(64));
      assert.equal(rejected.status, 1, rejected.stderr);
      assert.match(rejected.stderr, /checksum did not match/);
      assert.deepEqual(await readdir(join(prefix, 'bin')), []);
      const first = install(expected);
      assert.equal(first.status, 0, first.stderr);
      const launcher = join(prefix, 'bin', 'karabooth-cli');
      assert.match(execFileSync(launcher, ['--version'], { encoding: 'utf8' }), /karabooth-cli 0\.10\.30/);
      const replay = install(expected);
      assert.equal(replay.status, 0, replay.stderr);
      await writeFile(launcher, 'fixture-owned-by-another-installer');
      const ownerConflict = install(expected);
      assert.equal(ownerConflict.status, 1, ownerConflict.stderr);
      assert.match(ownerConflict.stderr, /An existing CLI launcher occupies this prefix/);
      assert.equal(await readFile(launcher, 'utf8'), 'fixture-owned-by-another-installer');
    } finally { await rm(work, { recursive: true, force: true }); }
  });
