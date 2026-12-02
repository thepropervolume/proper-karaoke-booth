import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmod, copyFile, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { build } from 'esbuild';
import { productionDependencyNotices } from './production-notices.mjs';

const ROOT = resolve(import.meta.dirname, '..');
const NODE = '24.15.0';
const RELEASE_ROOT = 'https://release.thepropervolume.com/booth/cli';
const SUPPORTED = ['windows-x64', 'linux-x64', 'linux-arm64', 'macos-x64', 'macos-arm64'];
const COMPLETIONS = { bash: 'karabooth-cli.bash', zsh: '_karabooth-cli', fish: 'karabooth-cli.fish', powershell: 'karabooth-cli.ps1' };
const run = (command, args, options = {}) => execFileSync(command, args, { cwd: ROOT, timeout: 120_000, encoding: 'utf8', ...options });
const json = async file => JSON.parse(await readFile(file, 'utf8'));
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const writeJson = (file, value) => writeFile(file, JSON.stringify(value, null, 2) + '\n');
const assetName = (version, platform) => 'karabooth-cli-' + version + '-' + platform + (platform.startsWith('windows-') ? '.zip' : '.tar.gz');

const macLauncher = '#!/bin/sh\nset -eu\ncli_dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)\nexec "$cli_dir/runtime/node" "$cli_dir/runtime/cli.cjs" "$@"\n';

async function executable(stage, temp, platform, provenance) {
  const windows = platform.startsWith('windows-');
  const name = windows ? 'karabooth-cli.exe' : 'karabooth-cli';
  const program = join(stage, name), script = join(temp, 'cli.cjs');
  await build({ entryPoints: [join(ROOT, 'src/control/entry.ts')], outfile: script, absWorkingDir: ROOT, bundle: true,
    platform: 'node', format: 'cjs', target: 'node24', define: {
      __CONTROL_BUILD_COMMIT__: JSON.stringify(provenance.commit), __CONTROL_BUILD_DATE__: JSON.stringify(provenance.builtAt),
    } });
  if (platform.startsWith('macos-')) {
    const runtime = join(stage, 'runtime');
    await mkdir(runtime);
    await copyFile(process.execPath, join(runtime, 'node'));
    await chmod(join(runtime, 'node'), 0o755);
    await copyFile(script, join(runtime, 'cli.cjs'));
    await writeFile(program, macLauncher, { mode: 0o755 });
  } else {
    if (windows) {
      // SEA changes the official runtime bytes, so remove their upstream signature first.
      const { NtExecutable } = await import('resedit');
      const runtime = NtExecutable.from(await readFile(process.execPath), { ignoreCert: true });
      await writeFile(program, Buffer.from(runtime.generate()));
    } else {
      await copyFile(process.execPath, program);
      await chmod(program, 0o755);
    }
    await writeJson(join(temp, 'sea.json'), { main: 'cli.cjs', output: 'cli.blob', useSnapshot: false, useCodeCache: false,
      disableExperimentalSEAWarning: true, execArgvExtension: 'none' });
    run(process.execPath, ['--experimental-sea-config', 'sea.json'], { cwd: temp });
    run(process.execPath, [join(ROOT, 'node_modules/postject/dist/cli.js'), name, 'NODE_SEA_BLOB', '../cli.blob',
      '--sentinel-fuse', 'NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2'], { cwd: stage });
  }
  const checked = run(program, ['--version']);
  const [versionLine, commitLine, builtLine] = checked.trimEnd().split(/\r?\n/);
  assert.equal(versionLine, 'karabooth-cli ' + provenance.version, 'Packaged CLI version does not match its build.');
  assert.equal(commitLine, 'Commit: ' + provenance.commit, 'Packaged CLI commit does not match its build.');
  assert.equal(builtLine, 'Build date: ' + provenance.builtAt, 'Packaged CLI build date does not match its source provenance.');
  assert.match(run(program, ['--help']), /Usage: karabooth-cli/);
  const completions = join(stage, 'completions');
  await mkdir(completions);
  for (const [shell, file] of Object.entries(COMPLETIONS)) {
    const content = run(program, ['completion', shell]).replaceAll('\r\n', '\n');
    assert.match(content, /karabooth-cli/, 'Packaged CLI did not generate its ' + shell + ' completion.');
    await writeFile(join(completions, file), content);
  }
  await copyFile(join(ROOT, 'LICENSE'), join(stage, 'LICENSE'));
  await copyFile(join(ROOT, 'LICENSING.md'), join(stage, 'LICENSING.md'));
  const nodeRoot = dirname(process.execPath);
  let nodeLicense;
  for (const file of [join(nodeRoot, 'LICENSE'), join(nodeRoot, '..', 'LICENSE')]) {
    try { nodeLicense = await readFile(file); break; } catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  assert.ok(nodeLicense?.length > 10_000, 'Official Node runtime license is missing.');
  await writeFile(join(stage, 'Node-LICENSE.txt'), nodeLicense);
  const lock = await json(join(ROOT, 'package-lock.json'));
  await writeFile(join(stage, 'THIRD-PARTY-LICENSES.txt'), await productionDependencyNotices(ROOT, lock));
}

async function makeRpm(output, temporary, archive, platform, provenance) {
  const arch = platform === 'linux-x64' ? 'x86_64' : 'aarch64';
  const top = join(temporary, 'rpm');
  for (const sub of ['SOURCES', 'SPECS', 'BUILD', 'BUILDROOT', 'RPMS', 'SRPMS']) await mkdir(join(top, sub), { recursive: true });
  await copyFile(archive, join(top, 'SOURCES', basename(archive)));
  const spec = [
    'Name: karabooth-cli', 'Version: ' + provenance.version, 'Release: 1',
    'Summary: Local-control command line for The Proper Volume Karaoke Booth', 'License: MPL-2.0 AND MIT',
    'URL: https://thepropervolume.com', 'Source0: ' + basename(archive),
    'AutoReqProv: no', '%global debug_package %{nil}', '%global __strip /bin/true',
    '%global __os_install_post %{nil}', '%global use_source_date_epoch_as_buildtime 1',
    '%global clamp_mtime_to_source_date_epoch 1', '%global _buildhost karabooth',
    'Requires: glibc >= 2.28', '', '%description', 'Control an installed, running KaraBooth local API.', '',
    '%prep', '%setup -q -c', '', '%build', '', '%install',
    'install -Dm755 karabooth-cli %{buildroot}%{_bindir}/karabooth-cli',
    'install -Dm644 completions/karabooth-cli.bash %{buildroot}%{_datadir}/bash-completion/completions/karabooth-cli',
    'install -Dm644 completions/_karabooth-cli %{buildroot}%{_datadir}/zsh/site-functions/_karabooth-cli',
    'install -Dm644 completions/karabooth-cli.fish %{buildroot}%{_datadir}/fish/vendor_completions.d/karabooth-cli.fish',
    '', '%files', '%license LICENSE LICENSING.md Node-LICENSE.txt THIRD-PARTY-LICENSES.txt',
    '%{_bindir}/karabooth-cli', '%{_datadir}/bash-completion/completions/karabooth-cli',
    '%{_datadir}/zsh/site-functions/_karabooth-cli', '%{_datadir}/fish/vendor_completions.d/karabooth-cli.fish', '',
  ].join('\n');
  const specFile = join(top, 'SPECS/karabooth-cli.spec');
  await writeFile(specFile, spec);
  run('rpmbuild', ['-bb', '--target', arch, '--define', '_topdir ' + top, specFile], {
    env: { ...process.env, SOURCE_DATE_EPOCH: String(Date.parse(provenance.builtAt) / 1000) },
  });
  const name = 'karabooth-cli-' + provenance.version + '-1.' + arch + '.rpm';
  const source = join(top, 'RPMS', arch, name);
  await copyFile(source, join(output, name));
  return { file: name, sha256: hash(await readFile(source)) };
}

async function packageCli(output, platform) {
  assert.equal(process.versions.node, NODE, 'Build with the pinned official Node runtime.');
  const native = { win32: 'windows', linux: 'linux', darwin: 'macos' }[process.platform] + '-' + process.arch;
  assert.ok(SUPPORTED.includes(platform) && native === platform, 'Build on the exact supported native platform.');
  const version = (await json(join(ROOT, 'package.json'))).version;
  assert.match(version, /^\d+\.\d+\.\d+$/);
  const commit = run('git', ['rev-parse', 'HEAD']).trim();
  assert.match(commit, /^[a-f0-9]{40}$/);
  if (process.env.GITHUB_ACTIONS === 'true') {
    assert.equal(commit, process.env.GITHUB_SHA, 'The runner must check out the exact workflow source.');
    assert.equal(run('git', ['status', '--porcelain']).trim(), '', 'Official builds require an unchanged checkout.');
  }
  const builtAt = new Date(run('git', ['show', '-s', '--format=%cI', commit]).trim()).toISOString();
  const provenance = { version, commit, builtAt, node: NODE };
  await mkdir(output, { recursive: true });
  const temp = await mkdtemp(join(tmpdir(), 'karabooth-cli-build-'));
  try {
    const stage = join(temp, 'payload');
    await mkdir(stage);
    await executable(stage, temp, platform, provenance);
    const file = assetName(version, platform), archive = join(output, file);
    run(process.platform === 'win32' ? 'python' : 'python3', [join(ROOT, 'scripts/archive-control-cli.py'), archive, stage]);
    const assets = { platform, archive: { file, sha256: hash(await readFile(archive)) } };
    if (platform.startsWith('linux-')) assets.rpm = await makeRpm(output, temp, archive, platform, provenance);
    await writeJson(join(output, platform + '.json'), { ...provenance, ...assets });
  } finally { await rm(temp, { recursive: true, force: true }); }
}

function packageSource(base, item) {
  return base + '/' + item.file;
}

export function distributionFiles(manifest) {
  const { version, assets } = manifest;
  const base = RELEASE_ROOT + '/v' + version;
  const urls = key => packageSource(base, assets[key].archive);
  const hashes = key => assets[key].archive.sha256;
  const sources = (key, indent) => indent + 'url "' + urls(key) + '"\n' + indent + 'sha256 "' + hashes(key) + '"\n';
  const brew = [
    'class KaraboothCli < Formula', '  desc "Local-control CLI for KaraBooth"', '  homepage "https://thepropervolume.com"',
    '  version "' + version + '"', '  license "MPL-2.0"',
    '  on_macos do\n    on_intel do\n' + sources('macos-x64', '      ') + '    end\n    on_arm do\n' + sources('macos-arm64', '      ') + '    end\n  end',
    '  on_linux do\n    on_intel do\n' + sources('linux-x64', '      ') + '    end\n    on_arm do\n' + sources('linux-arm64', '      ') + '    end\n  end',
    '  def install', '    libexec.install Dir["*"]', '    bin.write_exec_script libexec/"karabooth-cli"',
    '    bash_completion.install libexec/"completions/karabooth-cli.bash" => "karabooth-cli"',
    '    zsh_completion.install libexec/"completions/_karabooth-cli"', '    fish_completion.install libexec/"completions/karabooth-cli.fish"',
    '  end', '  test do', '    assert_match "karabooth-cli", shell_output("#{bin}/karabooth-cli --version")', '  end', 'end', '',
  ].join('\n');
  const winget = [
    'PackageIdentifier: TheProperVolume.KaraBoothCLI', 'PackageVersion: ' + version, 'PackageLocale: en-US', 'Publisher: The Proper Volume',
    'PackageName: KaraBooth CLI', 'PackageUrl: https://thepropervolume.com', 'License: MPL-2.0',
    'ShortDescription: Local-control CLI for KaraBooth.', 'Installers:', '  - Architecture: x64', '    InstallerType: zip',
    '    NestedInstallerType: portable', '    NestedInstallerFiles:', '      - RelativeFilePath: karabooth-cli.exe',
    '        PortableCommandAlias: karabooth-cli', '    InstallerUrl: ' + urls('windows-x64'), '    InstallerSha256: ' + hashes('windows-x64').toUpperCase(),
    'ManifestType: singleton', 'ManifestVersion: 1.6.0', '',
  ].join('\n');
  const scoop = { version, description: 'Local-control CLI for KaraBooth', homepage: 'https://thepropervolume.com',
    license: 'MPL-2.0', architecture: { '64bit': { url: urls('windows-x64'), hash: hashes('windows-x64') } }, bin: 'karabooth-cli.exe' };
  const arch = [
    '# Maintainer: The Proper Volume', 'pkgname=karabooth-cli-bin', 'pkgver=' + version, 'pkgrel=1',
    "pkgdesc='Local-control CLI for KaraBooth'", "url='https://thepropervolume.com'", "arch=('x86_64' 'aarch64')",
    "license=('MPL-2.0' 'MIT')", "depends=('glibc')", "provides=('karabooth-cli')", "conflicts=('karabooth-cli')", "options=('!strip')",
    "source_x86_64=('" + urls('linux-x64') + "')", "sha256sums_x86_64=('" + hashes('linux-x64') + "')",
    "source_aarch64=('" + urls('linux-arm64') + "')", "sha256sums_aarch64=('" + hashes('linux-arm64') + "')",
    'package() {',
    '  install -Dm755 karabooth-cli "$pkgdir/usr/bin/karabooth-cli"',
    '  install -Dm644 completions/karabooth-cli.bash "$pkgdir/usr/share/bash-completion/completions/karabooth-cli"',
    '  install -Dm644 completions/_karabooth-cli "$pkgdir/usr/share/zsh/site-functions/_karabooth-cli"',
    '  install -Dm644 completions/karabooth-cli.fish "$pkgdir/usr/share/fish/vendor_completions.d/karabooth-cli.fish"',
    '  for file in LICENSE LICENSING.md Node-LICENSE.txt THIRD-PARTY-LICENSES.txt; do',
    '    install -Dm644 "$file" "$pkgdir/usr/share/licenses/$pkgname/$file"',
    '  done', '}', '',
  ].join('\n');
  return { 'karabooth-cli.rb': brew, 'TheProperVolume.KaraBoothCLI.yaml': winget,
    'karabooth-cli.json': JSON.stringify(scoop, null, 2) + '\n', PKGBUILD: arch };
}

async function assemble(input, output) {
  await mkdir(output, { recursive: true });
  assert.equal((await readdir(output)).length, 0, 'Use an empty CLI distribution output directory.');
  const assets = {};
  let provenance;
  for (const platform of SUPPORTED) {
    const dir = join(input, platform);
    const { version, commit, builtAt, node, archive, rpm, platform: reported } = await json(join(dir, platform + '.json'));
    assert.ok(/^\d+\.\d+\.\d+$/.test(version) && /^[a-f0-9]{40}$/.test(commit) && new Date(builtAt).toISOString() === builtAt);
    assert.equal(node, NODE);
    assert.equal(reported, platform);
    const pin = { version, commit, builtAt, node };
    if (provenance) assert.deepEqual(pin, provenance, 'All artifacts must share one source revision.');
    else provenance = pin;
    assert.equal(archive.file, assetName(version, platform));
    if (platform.startsWith('linux-')) assert.equal(rpm?.file, 'karabooth-cli-' + version + '-1.' + (platform.endsWith('x64') ? 'x86_64' : 'aarch64') + '.rpm');
    else assert.equal(rpm, undefined);
    for (const item of [archive, rpm].filter(Boolean)) {
      const bytes = await readFile(join(dir, item.file));
      assert.equal(hash(bytes), item.sha256);
      await writeFile(join(output, item.file), bytes);
    }
    assets[platform] = { archive, ...(rpm ? { rpm } : {}) };
  }
  const official = { format: 1, ...provenance, assets };
  await writeJson(join(output, 'cli-release-manifest.json'), official);
  for (const [filename, text] of Object.entries(distributionFiles(official))) await writeFile(join(output, filename), text);
  await copyFile(join(ROOT, 'assets/cli/install-karabooth-cli.sh'), join(output, 'install-karabooth-cli.sh'));
  const files = (await readdir(output)).sort();
  const checksums = await Promise.all(files.filter(name => name !== 'SHA256SUMS').map(async name => hash(await readFile(join(output, name))) + '  ' + name));
  await writeFile(join(output, 'SHA256SUMS'), checksums.join('\n') + '\n');
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  const [mode, first, second, ...rest] = process.argv.slice(2);
  if (rest.length || !second || !['build', 'assemble'].includes(mode)) throw new Error('Use build PLATFORM OUTPUT or assemble PLATFORM_FOLDERS OUTPUT.');
  if (mode === 'build') await packageCli(resolve(second), first);
  else await assemble(resolve(first), resolve(second));
}
