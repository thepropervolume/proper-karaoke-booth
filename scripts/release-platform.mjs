import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmod, lstat, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { releaseIdentity, sha256, stagePlatform, verifyPlatform } from './release-artifacts.mjs';
import config from '../electron-builder.config.mjs';
import { boothAppStream, readScreenshotGallery } from './release-screenshots.mjs';
import { CLI_COMPLETION_FILES, controlCliBuildMetadata, controlCliDefines } from './control-cli-build.mjs';
import bumperTracks from '../assets/audio/bumpers/tracks.json' with { type: 'json' };

const run = (file, args, options = {}) => execFileSync(file, args, { stdio: 'inherit', windowsHide: true, timeout: 180_000, ...options });

async function packageRoots(directory, depth = 0) {
  assert.ok(depth <= 10, 'Unexpected package directory depth.');
  const result = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isFile() && entry.name === 'app.asar') result.push(dirname(dirname(path)));
    else if (entry.isDirectory()) result.push(...await packageRoots(path, depth + 1));
  }
  return result;
}

async function zipPayload(zip, entries, require) {
  const yauzl = require('yauzl');
  await new Promise((resolve, reject) => yauzl.open(zip, { lazyEntries: true }, (error, archive) => {
    if (error) return reject(error);
    const remaining = new Map(entries);
    archive.on('error', reject);
    archive.on('end', () => { try { assert.equal(remaining.size, 0, 'ZIP is missing packaged payloads.'); resolve(); } catch (reason) { reject(reason); } });
    archive.on('entry', entry => {
      const expected = remaining.get(entry.fileName);
      if (!expected) return archive.readEntry();
      archive.openReadStream(entry, async (streamError, stream) => {
        if (streamError) { archive.close(); return reject(streamError); }
        try {
          const { createHash } = await import('node:crypto'), hash = createHash('sha256');
          for await (const chunk of stream) hash.update(chunk);
          assert.equal(hash.digest('hex'), expected, `ZIP payload differs: ${entry.fileName}`);
          remaining.delete(entry.fileName); archive.readEntry();
        } catch (reason) { archive.close(); reject(reason); }
      });
    });
    archive.readEntry();
  }));
}

export async function verifyPackagedPlatform(repo, platform, version, commit) {
  assert.ok(['win', 'linux', 'mac'].includes(platform));
  assert.equal(process.platform, { win: 'win32', linux: 'linux', mac: 'darwin' }[platform], 'Use a native platform runner.');
  const release = join(repo, 'release'), prefix = `Proper-Karaoke-Booth-${version}-${platform}`;
  const require = createRequire(join(repo, 'package.json'));
  const { betaTag } = releaseIdentity(JSON.parse(await readFile(join(repo, 'package.json'), 'utf8')));
  if (platform === 'mac') run(process.execPath, ['scripts/verify-mac-package.mjs'], { cwd: repo });
  else {
    const { build } = require('esbuild'), asar = require('@electron/asar');
    const unpacked = join(release, `${platform}-unpacked`), archive = join(unpacked, 'resources/app.asar');
    const extract = name => asar.extractFile(archive, name.replaceAll('/', process.platform === 'win32' ? '\\' : '/'));
    assert.equal(JSON.parse(extract('package.json').toString()).version, version);
    const cliProvenance = controlCliBuildMetadata(repo, commit);
    for (const entry of ['main/index', 'preload/index', 'preload/queue-display', 'preload/event-logs', 'control']) {
      const source = entry === 'control' ? 'src/control/entry.ts' : `src/${entry}.ts`;
      const result = await build({ entryPoints: [join(repo, source)], bundle: true, platform: 'node', format: 'cjs', target: 'node24', write: false,
        ...(entry === 'control' ? {} : { external: ['electron', 'cpu-features', '*.node'] }),
        ...(entry === 'control' ? { define: controlCliDefines(cliProvenance) } : {}) });
      assert.deepEqual(extract(entry === 'control' ? 'dist/control/cli.cjs' : `dist/${entry}.cjs`), Buffer.from(result.outputFiles[0].contents));
    }
    for (const notice of ['LICENSE', 'LICENSING.md', 'TRADEMARKS.md', 'THIRD-PARTY-LICENSES.txt']) {
      assert.ok(extract(notice).length > 0, `Missing packaged notice: ${notice}.`);
    }
    const names = ['resources/app.asar', 'resources/control/cli.cjs', 'resources/backdrops/tpv-karaoke-v3.mp4',
      ...bumperTracks.map(track => `resources/bumpers/${track.file}`),
      ...Object.values(CLI_COMPLETION_FILES).map(name => `resources/control/completions/${name}`),
      ...(await readdir(join(unpacked, 'resources/branding'))).map(name => `resources/branding/${name}`),
      ...(platform === 'win' ? ['proper-karaoke-booth.exe', 'tpv-karaoke.cmd', 'karabooth-cli.exe', 'tpv-karaoke-booth.exe']
        : ['proper-karaoke-booth', 'tpv-karaoke', 'karabooth-cli', 'tpv-karaoke-booth'])];
    const bundledCli = join(unpacked, 'resources/control/cli.cjs');
    const cliOutput = (...args) => run(process.execPath, [bundledCli, ...args], { encoding: 'utf8', stdio: 'pipe' });
    assert.deepEqual(JSON.parse(cliOutput('--version', '--json')), { version, commit, buildDate: cliProvenance.builtAt });
    for (const [shell, file] of Object.entries(CLI_COMPLETION_FILES)) {
      assert.equal(await readFile(join(unpacked, 'resources/control/completions', file), 'utf8'), cliOutput('completion', shell));
    }
    const hashes = await Promise.all(names.map(async name => [name, await sha256(join(unpacked, name))]));
    const payloadHashes = new Map(hashes);
    for (const { file } of bumperTracks) {
      assert.equal(payloadHashes.get(`resources/bumpers/${file}`), await sha256(join(repo, 'assets/audio/bumpers', file)));
    }
    let executable = join(unpacked, platform === 'win' ? 'proper-karaoke-booth.exe' : 'proper-karaoke-booth');
    if (platform === 'win') {
      await zipPayload(join(release, `Proper-Karaoke-Booth-${version}-win-x64.zip`), hashes, require);
      const cliHelp = run(join(unpacked, 'karabooth-cli.exe'), ['--help'], { encoding: 'utf8', stdio: 'pipe' });
      assert.match(cliHelp, /Usage: karabooth-cli /);
      const malformed = spawnSync(join(unpacked, 'karabooth-cli.exe'), ['--json', 'queue', 'command', '-'],
        { input: '{malformed', encoding: 'utf8', timeout: 30_000, windowsHide: true });
      assert.equal(malformed.status, 2);
      assert.equal(malformed.stdout, '');
      assert.equal(JSON.parse(malformed.stderr).error.code, 'invalid-request');
      const powershell = join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe');
      run(powershell, ['-NoProfile', '-NonInteractive', '-File', join(repo, 'scripts/windows-cli-path-smoke.ps1'),
        join(unpacked, 'karabooth-cli.exe')]);
    }
    else {
      const check = join(release, 'ci-package-check'); await mkdir(check, { recursive: true });
      const deb = join(release, `Proper-Karaoke-Booth-${version}-linux-amd64.deb`);
      // Inspect the final control field because the smoke runner already has ALSA installed.
      const depends = execFileSync('dpkg-deb', ['--field', deb, 'Depends'], { encoding: 'utf8', timeout: 30_000 });
      assert.ok(depends.split(',').some(dependency => /^libasound2t64\s*\|\s*libasound2\s*\(>=\s*1\.0\.16\)$/.test(dependency.trim())),
        'The Debian package must require native ALSA and exclude unversioned substitutes.');
      run('dpkg-deb', ['--extract', deb, join(check, 'deb')]);
      const debRoot = join(check, 'deb');
      const gallery = await readScreenshotGallery(join(repo, 'docs', 'screenshots'), 'booth', version);
      const metainfo = join(debRoot, 'usr/share/metainfo', config.appId + '.metainfo.xml');
      assert.equal(await readFile(metainfo, 'utf8'), boothAppStream(gallery, config, betaTag !== null));
      assert.ok((await lstat(join(debRoot, 'usr/share/applications', config.executableName + '.desktop'))).isFile());
      run('appstreamcli', ['validate', '--no-net', metainfo]);
      for (const image of gallery.screenshots.filter(item => item.platform === 'desktop')) {
        assert.equal(await sha256(join(debRoot, 'usr/share', config.executableName, 'screenshots', image.file)), image.sha256);
      }
      assert.ok((await lstat(join(debRoot, 'opt/proper-karaoke-booth/chrome-sandbox'))).isFile(),
        'Chromium needs a space-free installed sandbox path.');
      const launcher = await readFile(join(debRoot, 'usr/share/applications/proper-karaoke-booth.desktop'), 'utf8');
      assert.match(launcher, /^Name=The Proper Volume Karaoke Booth$/m);
      assert.match(launcher, /^Exec="?\/opt\/proper-karaoke-booth\/proper-karaoke-booth(?:"|\s|$)/m);
      const pathCli = join(debRoot, 'usr/bin/karabooth-cli'), pathCliMode = await lstat(pathCli);
      assert.ok(pathCliMode.isFile() && (pathCliMode.mode & 0o111), 'The Debian package must own an executable CLI on system PATH.');
      assert.equal(await readFile(pathCli, 'utf8'), (await readFile(join(repo, 'assets/cli/linux-system-cli'), 'utf8')).replace(/\r\n/g, '\n'));
      assert.equal(await sha256(join(debRoot, 'usr/bin/tpv-karaoke-booth')), await sha256(pathCli), 'The Debian compatibility command must match the primary CLI.');
      run(join(release, `Proper-Karaoke-Booth-${version}-linux-x86_64.AppImage`), ['--appimage-extract'], { cwd: check, stdio: 'ignore' });
      for (const root of [debRoot, join(check, 'squashfs-root')]) {
        const found = await packageRoots(root); assert.equal(found.length, 1, 'Expected one packaged app per Linux format.');
        for (const [name, hash] of hashes) assert.equal(await sha256(join(found[0], name)), hash, `Linux payload differs: ${name}`);
        const cliHelp = run(join(found[0], 'karabooth-cli'), ['--help'], { encoding: 'utf8', stdio: 'pipe' });
        assert.match(cliHelp, /Usage: karabooth-cli /);
      }
      // CI's headless Linux environment cannot exercise a real desktop sandbox.
      // Only this disposable test launcher gets these flags; packages keep theirs.
      executable = join(check, 'electron-test-launcher');
      const quote = value => `'${value.replaceAll("'", "'\\''")}'`;
      await writeFile(executable, `#!/bin/sh\nexec ${quote(join(check, 'squashfs-root/AppRun'))} --no-sandbox --disable-gpu "$@"\n`);
      await chmod(executable, 0o700);
    }
    const launcher = platform === 'linux' ? 'xvfb-run' : process.execPath;
    for (const script of ['scripts/packaged-app-smoke.mjs', 'scripts/packaged-branding-smoke.mjs']) {
      const args = platform === 'linux' ? ['-a', process.execPath, script, executable] : [script, executable];
      run(launcher, args, { cwd: repo });
    }
    assert.ok((await lstat(executable)).isFile());
  }
  const receipt = { version, platform, sourceCommit: commit, passed: true,
    buildReceiptSha256: await sha256(join(release, `${prefix}-build.json`)),
    checks: platform === 'mac' ? ['native-arm64-launch-restart', 'bundled-cli', 'both-architectures-signatures-and-payloads'] : ['source-bundles', 'payload-formats-match', 'packaged-launch-restart', 'packaged-branding'],
    physicalHardwareVerified: false, installed: false, ...(platform === 'linux' ? { headlessTestOnlySandboxFlags: true } : {}) };
  await writeFile(join(release, `${prefix}-ci-verification.json`), JSON.stringify(receipt, null, 2) + '\n');
  await verifyPlatform(release, version, platform, commit);
  await stagePlatform(repo, platform, version);
}
