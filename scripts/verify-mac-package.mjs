import { CLI_COMPLETION_FILES } from './control-cli-build.mjs';
// Verify actual DMG/ZIP payloads and launch only the native build in disposable,
// muted profiles. Requires macOS tools; never installs into /Applications.
import assert from 'node:assert/strict';
import { createReadStream } from 'node:fs';
import { createHash } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { lstat, mkdir, mkdtemp, readFile, readdir, realpath, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import config from '../electron-builder.config.mjs';
import { montereyElectron, montereyMinimum } from './mac-compatibility.mjs';

if (process.platform !== 'darwin') throw new Error('macOS package verification requires a Mac.');
const intelZipOnly = process.argv[2] === '--native-intel-zip';
const monterey = process.argv[2] === '--monterey';
if (process.argv.length !== (intelZipOnly || monterey ? 3 : 2))
  throw new Error('Usage: node scripts/verify-mac-package.mjs [--native-intel-zip | --monterey]');
if (intelZipOnly || monterey) assert.equal(process.arch, 'x64', 'Intel application verification requires a native Intel runner.');
const repo = await realpath(resolve(dirname(fileURLToPath(import.meta.url)), '..'));
const release = await realpath(join(repo, 'release', ...(monterey ? ['monterey'] : [])));
const metadata = JSON.parse(await readFile(join(repo, 'package.json'), 'utf8'));
const prefix = `Proper-Karaoke-Booth-${metadata.version}-mac`;
const intelZip = `${prefix}-x64.zip`;
const receiptPath = join(release, `${prefix}${monterey ? '-monterey' : ''}-build.json`);
const buildReceipt = JSON.parse(await readFile(receiptPath, 'utf8'));
const command = (file, args, options = {}) => execFileSync(file, args, {
  encoding: 'utf8', cwd: repo, timeout: 120_000, maxBuffer: 8 * 1024 * 1024, ...options,
}).trim();
const hash = async path => {
  const digest = createHash('sha256');
  for await (const chunk of createReadStream(path)) digest.update(chunk);
  return digest.digest('hex');
};
const plist = path => JSON.parse(command('/usr/bin/plutil', ['-convert', 'json', '-o', '-', path]));
assert.equal(buildReceipt.version, metadata.version);
assert.equal(buildReceipt.platform, 'mac');
assert.deepEqual([...buildReceipt.architectures].sort(), monterey ? ['x64'] : ['arm64', 'x64']);
if (monterey) assert.equal(buildReceipt.electron, montereyElectron);
assert.equal(buildReceipt.sourceHasUncommittedChanges, false, 'Verify packages built from a clean checkout.');
assert.equal(buildReceipt.sourceRevisionChangedDuringBuild, false);
assert.equal(buildReceipt.sourceCommit, command('git', ['rev-parse', 'HEAD']));
const publisherSigned = buildReceipt.codeSigning === 'developer-id';
assert.equal(buildReceipt.codeSigning, publisherSigned ? 'developer-id' : 'ad-hoc');
assert.equal(buildReceipt.signed, publisherSigned);
assert.equal(buildReceipt.notarized, publisherSigned);
if (monterey || process.env.TPV_REQUIRE_MAC_DEVELOPER_ID === '1') {
  assert.ok(publisherSigned, 'Public Mac packages require Developer ID signing and notarization.');
}
const artifacts = new Map();
for (const artifact of buildReceipt.artifacts) {
  assert.equal(basename(artifact.file), artifact.file, 'Receipt artifact must be a plain filename.');
  assert.match(artifact.sha256, /^[a-f0-9]{64}$/);
  if (intelZipOnly && artifact.file !== intelZip) continue;
  assert.ok(!artifacts.has(artifact.file), 'Duplicate artifact in build receipt.');
  const path = await realpath(join(release, artifact.file));
  assert.equal(dirname(path), release);
  assert.equal(await hash(path), artifact.sha256, `Artifact checksum: ${artifact.file}`);
  artifacts.set(artifact.file, artifact.sha256);
}
const temporaryRoot = await realpath(tmpdir());
const temporary = await mkdtemp(join(temporaryRoot, 'tpv-mac-verification-'));
let mounted = null;
const packages = [];
const validateTicket = file => command('/usr/bin/xcrun', ['stapler', 'validate', file]);
const assess = (type, file, context = []) =>
  command('/usr/sbin/spctl', ['--assess', '--type', type, '--verbose=2', ...context, file]);
const signature = app => {
  command('/usr/bin/codesign', ['--verify', '--deep', '--strict', '--verbose=2', app]);
  // codesign intentionally writes display output to stderr even on success.
  const result = spawnSync('/usr/bin/codesign', ['--display', '--verbose=4', app], { encoding: 'utf8', timeout: 30_000 });
  assert.equal(result.status, 0, result.stderr);
  const detail = result.stdout + result.stderr;
  if (publisherSigned) {
    assert.match(detail, /^Authority=Developer ID Application:/m);
    assert.match(detail, /^TeamIdentifier=[A-Z0-9]{10}$/m);
    validateTicket(app);
    assess('execute', app);
    return 'Developer ID Application; Gatekeeper accepted; ticket validated';
  }
  assert.match(detail, /^Signature=adhoc$/m);
  assert.doesNotMatch(detail, /^Authority=/m);
  return 'ad-hoc; deep strict verification passed; no publisher authority';
};
const onlyApp = async directory => {
  const apps = (await readdir(directory, { withFileTypes: true })).filter(entry => entry.isDirectory() && entry.name.endsWith('.app'));
  assert.equal(apps.length, 1, 'Expected exactly one application bundle.');
  const app = await realpath(join(directory, apps[0].name));
  assert.equal(dirname(app), directory);
  return app;
};
const inspect = async (app, architecture) => {
  const contents = join(app, 'Contents');
  const information = plist(join(contents, 'Info.plist'));
  assert.equal(basename(app), config.executableName + '.app');
  assert.equal(information.CFBundleIdentifier, config.appId);
  assert.equal(information.CFBundleName, config.productName);
  assert.equal(information.CFBundleDisplayName, config.mac.extendInfo.CFBundleDisplayName);
  assert.equal(information.CFBundleShortVersionString, metadata.version);
  assert.equal(information.CFBundleExecutable, config.executableName);
  assert.equal(information.LSMinimumSystemVersion, monterey ? montereyMinimum : config.mac.minimumSystemVersion);
  assert.ok(information.CFBundleIconFile && basename(information.CFBundleIconFile) === information.CFBundleIconFile);
  const iconName = information.CFBundleIconFile.endsWith('.icns') ? information.CFBundleIconFile : information.CFBundleIconFile + '.icns';
  const executable = join(contents, 'MacOS', information.CFBundleExecutable);
  const resources = join(contents, 'Resources');
  const expectedMachArch = architecture === 'x64' ? 'x86_64' : 'arm64';
  const framework = join(contents, 'Frameworks', 'Electron Framework.framework', 'Electron Framework');
  for (const binary of [executable, framework]) {
    assert.equal(command('/usr/bin/lipo', ['-archs', binary]), expectedMachArch, `Architecture: ${binary}`);
    assert.ok((await stat(binary)).mode & 0o111, 'Mach-O executable permission missing.');
    if (monterey) {
      const minimum = command('/usr/bin/xcrun', ['vtool', '-show-build', binary]).match(/^\s*minos\s+(\d+)\./m)?.[1];
      assert.ok(minimum && Number(minimum) <= 12, `The actual binary must support macOS 12: ${binary}`);
    }
  }
  const payload = {};
  const matchSource = async (target, source, label) => {
    payload[label] = await hash(target);
    assert.equal(payload[label], await hash(source), `Bundled source mismatch: ${label}`);
  };
  await matchSource(join(resources, iconName), join(repo, config.mac.icon), 'icon.icns');
  payload['app.asar'] = await hash(join(resources, 'app.asar'));
  payload.executable = await hash(executable);
  payload['control/cli.cjs'] = await hash(join(resources, 'control', 'cli.cjs'));
  for (const name of Object.values(CLI_COMPLETION_FILES)) {
    const path = join(resources, 'control', 'completions', name);
    assert.ok((await stat(path)).size > 0);
    payload['control/completions/' + name] = await hash(path);
  }
  assert.ok((await stat(join(resources, 'control', 'cli.cjs'))).size > 0);
  for (const resource of config.extraResources.filter(value => ['branding', 'backdrops', 'bumpers'].includes(value.to))) {
    for (const filename of resource.filter) {
      await matchSource(join(resources, resource.to, filename), join(repo, resource.from, filename), `${resource.to}/${filename}`);
    }
  }
  const wrapper = join(resources, 'control', 'karabooth-cli');
  const wrapperText = await readFile(wrapper, 'utf8');
  assert.equal(wrapperText, (await readFile(join(repo, 'assets/cli/tpv-karaoke'), 'utf8')).replace(/\r\n/g, '\n'));
  assert.ok(!wrapperText.includes('\r'));
  assert.ok((await stat(wrapper)).mode & 0o111, 'CLI wrapper must be executable.');
  payload.wrapper = await hash(wrapper);
  assert.equal(await hash(join(resources, 'control', 'tpv-karaoke')), payload.wrapper, 'Legacy in-bundle launcher no longer matches.');
  assert.equal(await hash(join(resources, 'control', 'tpv-karaoke-booth')), payload.wrapper, 'Compatibility launcher no longer matches.');
  return { executable, wrapper, payload, signature: signature(app) };
};

async function verifyInstalledReadability(path) {
  const entry = await lstat(path);
  // Framework symlinks resolve to entries already checked in the payload.
  if (entry.isSymbolicLink()) return;
  if (entry.isDirectory()) {
    assert.equal(entry.mode & 0o005, 0o005, 'Installed directory must be readable and traversable: ' + path);
    for (const name of await readdir(path)) await verifyInstalledReadability(join(path, name));
  } else {
    assert.ok(entry.isFile() && (entry.mode & 0o004), 'Installed file must be readable: ' + path);
  }
}

async function inspectZip(architecture, zipName) {
  assert.ok(artifacts.has(zipName), 'Missing ZIP: ' + zipName);
  const zip = join(release, zipName);
  const zipEntries = command('/usr/bin/zipinfo', ['-1', zip]).split('\n');
  assert.ok(zipEntries.every(entry => !entry.startsWith('/') && !entry.split('/').includes('..')), 'Unsafe ZIP entry.');
  const extracted = join(temporary, architecture); await mkdir(extracted);
  command('/usr/bin/ditto', ['-x', '-k', '--rsrc', zip, extracted]);
  return inspect(await onlyApp(extracted), architecture);
}

async function verifyNativeApp({ executable, wrapper }) {
  const toolDirectory = await mkdtemp(join(temporary, 'cli-tools-'));
  await symlink('/usr/bin/dirname', join(toolDirectory, 'dirname'));
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('TPV_') && key !== 'ELECTRON_RUN_AS_NODE'));
  env.PATH = toolDirectory; // No Node executable; wrapper uses Electron's runtime.
  const help = command(wrapper, ['--help'], { cwd: temporary, env });
  assert.match(help, /Usage: karabooth-cli\b/);
  assert.match(help, /--help/);
  for (const script of ['packaged-app-smoke.mjs', 'packaged-branding-smoke.mjs']) {
    const output = command(process.execPath, [join(repo, 'scripts', script), executable], { timeout: 240_000 });
    console.log(output);
  }
}

try {
  if (intelZipOnly) {
    await verifyNativeApp(await inspectZip('x64', intelZip));
    console.log(JSON.stringify({ version: metadata.version, sourceCommit: buildReceipt.sourceCommit,
      artifact: intelZip, sha256: artifacts.get(intelZip), nativeLaunch: true, cliWithoutNode: true,
      operatingSystem: command('/usr/bin/sw_vers', []), runnerArchitecture: process.arch }));
  }
  if (monterey) {
    const name = `${prefix}-monterey-x64.dmg`;
    assert.ok(artifacts.has(name), `Missing Monterey DMG: ${name}`);
    const dmg = join(release, name);
    validateTicket(dmg);
    assess('open', dmg, ['--context', 'context:primary-signature']);
    mounted = join(temporary, 'mounted-monterey'); await mkdir(mounted);
    command('/usr/bin/hdiutil', ['verify', dmg], { timeout: 180_000 });
    command('/usr/bin/hdiutil', ['attach', '-readonly', '-nobrowse', '-mountpoint', mounted, dmg], { timeout: 180_000 });
    const local = join(temporary, 'application'); await mkdir(local);
    const mountedApp = await onlyApp(mounted);
    command('/usr/bin/ditto', ['--rsrc', mountedApp, join(local, basename(mountedApp))]);
    command('/usr/bin/hdiutil', ['detach', mounted], { timeout: 60_000 }); mounted = null;
    await verifyNativeApp(await inspect(await onlyApp(local), 'x64'));
    console.log(JSON.stringify({ version: metadata.version, sourceCommit: buildReceipt.sourceCommit, electron: buildReceipt.electron,
      artifact: name, sha256: artifacts.get(name), nativeLaunch: true, gatekeeperAccepted: true,
      operatingSystem: command('/usr/bin/sw_vers', []), runnerArchitecture: process.arch }));
  }
  for (const architecture of intelZipOnly || monterey ? [] : ['x64', 'arm64']) {
    const zipName = `${prefix}-${architecture}.zip`;
    const dmgName = `${prefix}-${architecture}.dmg`;
    const pkgName = `${prefix}-${architecture}.pkg`;
    assert.ok(artifacts.has(dmgName), `Missing DMG: ${dmgName}`);
    const dmg = join(release, dmgName);
    if (publisherSigned) {
      validateTicket(dmg);
      assess('open', dmg, ['--context', 'context:primary-signature']);
    }
    const zipInspection = await inspectZip(architecture, zipName);
    command('/usr/bin/hdiutil', ['verify', dmg], { timeout: 180_000 });
    const mountpoint = join(temporary, `mounted-${architecture}`); await mkdir(mountpoint);
    // Record the mountpoint before attaching so even a partial attach is detached.
    mounted = mountpoint;
    command('/usr/bin/hdiutil', ['attach', '-readonly', '-nobrowse', '-mountpoint', mountpoint, dmg], { timeout: 180_000 });
    const diskApp = await onlyApp(mountpoint);
    const diskInspection = await inspect(diskApp, architecture);
    assert.deepEqual(diskInspection.payload, zipInspection.payload, 'DMG and ZIP app payloads must match.');
    command('/usr/bin/hdiutil', ['detach', mountpoint], { timeout: 60_000 }); mounted = null;
    const result = { architecture, zip: zipName, dmg: dmgName, signature: zipInspection.signature,
      payloadSha256: zipInspection.payload, diskImageVerified: true, matchingDmgAndZip: true,
      nativeLaunch: false, cliWithoutNode: false };
    if (artifacts.has(pkgName)) {
      const expanded = join(temporary, `pkg-${architecture}`);
      const pkg = join(release, pkgName);
      if (publisherSigned) {
        assert.match(command('/usr/sbin/pkgutil', ['--check-signature', pkg]), /Developer ID Installer:/);
        validateTicket(pkg);
        assess('install', pkg);
      }
      command('/usr/sbin/pkgutil', ['--expand-full', pkg, expanded], { timeout: 180_000 });
      const payload = join(expanded, 'Payload');
      const applications = join(payload, 'Applications');
      await verifyInstalledReadability(applications);
      await verifyInstalledReadability(join(payload, 'usr'));
      const installedApp = await onlyApp(applications);
      const pkgInspection = await inspect(installedApp, architecture);
      assert.deepEqual(pkgInspection.payload, zipInspection.payload, 'PKG and ZIP app payloads must match.');
      const systemLauncher = (await readFile(join(repo, 'assets/cli/mac-system-cli'), 'utf8')).replace(/\r\n/g, '\n');
      for (const name of ['karabooth-cli', 'tpv-karaoke-booth']) {
        const launcher = join(payload, 'usr/local/bin', name);
        const entry = await lstat(launcher);
        assert.ok(entry.isFile() && (entry.mode & 0o001), 'Installed CLI must be executable: ' + name);
        assert.equal(await readFile(launcher, 'utf8'), systemLauncher);
      }
      const preinstall = join(expanded, 'Scripts/preinstall');
      const isoVolume = join(temporary, `installation volume ${architecture}`);
      const isoLauncher = join(isoVolume, 'usr/local/bin/karabooth-cli');
      await mkdir(dirname(isoLauncher), { recursive: true });
      const checkInstall = () => spawnSync('/bin/sh', [preinstall, '', '/', isoVolume], { encoding: 'utf8', timeout: 5000 });
      assert.equal(checkInstall().status, 0, 'A new installation must pass the package preflight.');
      await writeFile(isoLauncher, 'A different CLI\n');
      assert.equal(checkInstall().status, 1, 'The package must preserve an unrelated CLI.');
      await writeFile(isoLauncher, systemLauncher);
      assert.equal(checkInstall().status, 0, 'A previous Booth PKG launcher must remain upgradeable.');
      result.pkgPayloadVerified = true;
      // The dedicated runner never installs over its real machine. Launch the
      // checked PKG app itself from its expanded payload in a disposable profile.
      if (process.env.TPV_VERIFY_MAC_PKG_PAYLOAD === '1' && architecture === process.arch) {
        await verifyNativeApp(pkgInspection);
        result.nativePkgPayloadLaunch = true;
      }
    }
    if (architecture === process.arch) {
      await verifyNativeApp(zipInspection);
      result.cliWithoutNode = true;
      result.nativeLaunch = true;
    }
    packages.push(result);
    console.log(`Verified ${architecture} DMG/ZIP${result.pkgPayloadVerified ? '/PKG' : ''}${result.nativeLaunch ? ', native UI/restart/branding and CLI' : ' (static validation only; architecture differs from runner)'}.`);
  }
  if (!intelZipOnly && !monterey) {
    if (process.env.TPV_VERIFY_MAC_PKG_PAYLOAD === '1') {
      assert.ok(packages.some(result => result.nativePkgPayloadLaunch), 'Native PKG payload must launch on the dedicated runner.');
    }
    assert.ok(packages.some(result => result.nativeLaunch && result.cliWithoutNode), 'A native architecture must pass actual launch and CLI checks.');
    const verification = { version: metadata.version, platform: 'mac', createdAt: new Date().toISOString(),
      sourceCommit: buildReceipt.sourceCommit, buildReceiptSha256: await hash(receiptPath),
      operatingSystem: command('/usr/bin/sw_vers', []), kernel: command('/usr/bin/uname', ['-r']),
      runnerArchitecture: process.arch, codeSigning: buildReceipt.codeSigning, signedByPublisher: publisherSigned, notarized: publisherSigned,
      packages, limitations: [
        ...(publisherSigned ? [] : ['No Apple Developer ID signing, notarization or Gatekeeper assessment.']),
        'This receipt records native launch for its runner architecture.',
        'No physical display, audio device, media codec or Finder installation test.',
        'External yt-dlp and FFmpeg are not bundled.'] };
    await writeFile(join(release, `${prefix}-verification.json`), JSON.stringify(verification, null, 2) + '\n');
    console.log(`PASS: macOS ${metadata.version} verification receipt written.`);
  }
} finally {
  // Never recursively remove a mountpoint or a path outside our own temp root.
  if (mounted) {
    const result = spawnSync('/usr/bin/hdiutil', ['detach', mounted], { encoding: 'utf8', timeout: 60_000 });
    // A failed attach may never have mounted anything. Preserve its original
    // error when the disk inventory confirms the mountpoint is unused.
    if (result.status !== 0 && command('/usr/bin/hdiutil', ['info']).includes(mounted))
      throw new Error(`Could not detach verification disk; retained temporary folder: ${temporary}`);
    mounted = null;
  }
  const actual = await realpath(temporary);
  if (dirname(actual) !== temporaryRoot || !actual.startsWith(temporaryRoot + sep) || !basename(actual).startsWith('tpv-mac-verification-'))
    throw new Error('Unsafe macOS verification cleanup path.');
  await rm(actual, { recursive: true, force: true });
}
