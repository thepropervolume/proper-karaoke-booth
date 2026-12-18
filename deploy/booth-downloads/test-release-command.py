"""Exercise real release ingestion and promotion in a scratch Linux filesystem."""

import hashlib
import importlib.util
import io
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tarfile
import tempfile
import unittest
from contextlib import redirect_stdout
from types import SimpleNamespace
from unittest.mock import Mock, patch


DEPLOY = Path(__file__).resolve().parent
REPO = DEPLOY.parents[1]
NODE = os.environ.get('TPV_TEST_NODE') or shutil.which('node')
VERSION, COMMIT, SPEC = '0.9.1', 'a' * 40, 'b' * 64


def digest(value):
    return hashlib.sha256(value).hexdigest()


def encoded(value):
    return json.dumps(value).encode()


def archive(files):
    result = io.BytesIO()
    with tarfile.open(fileobj=result, mode='w', format=tarfile.USTAR_FORMAT) as bundle:
        for name, data in files.items():
            member = tarfile.TarInfo(name)
            member.size = len(data)
            bundle.addfile(member, io.BytesIO(data))
    return result.getvalue()


@unittest.skipUnless(sys.platform.startswith('linux') and NODE, 'Linux and Node.js required')
class ReleaseCommandTests(unittest.TestCase):
    def setUp(self):
        scratch = tempfile.TemporaryDirectory(prefix='tpv-release-command-test-')
        self.addCleanup(scratch.cleanup)
        self.root = Path(scratch.name)
        self.incoming = self.root / 'incoming'
        self.public = self.root / 'public'
        self.code = self.root / 'code'
        for directory in ('incoming', 'public', 'code/scripts'):
            (self.root / directory).mkdir(parents=True)
        for file in ('release-command.py', 'publish-release.mjs'):
            shutil.copyfile(DEPLOY / file, self.code / file)
        for file in ('scripts/release-artifacts.mjs', 'scripts/release-screenshots.mjs', 'scripts/render-downloads.mjs'):
            shutil.copyfile(REPO / file, self.code / file)

    def command(self, args, data=b'', success=True):
        result = subprocess.run(
            [sys.executable, self.code / 'release-command.py', '--state', self.root, '--node', NODE],
            env=dict(os.environ, SSH_ORIGINAL_COMMAND=args), input=data, capture_output=True, timeout=30,
        )
        self.assertEqual(result.returncode == 0, success, result.stderr.decode())
        return result

    def fixture(self, scope, version=VERSION, commit=COMMIT):
        names = json.loads(subprocess.check_output(
            [NODE, self.code / 'publish-release.mjs', 'names', version, scope], text=True,
        ))
        files = {file: f'Synthetic {file}'.encode() for file in names if not file.endswith(('.json', '.txt'))}
        artifacts = [{'file': file, 'sha256': digest(data)} for file, data in files.items()]
        if scope == 'planning':
            files['planning-build.json'] = encoded(dict(version=version, sourceCommit=commit, sourceSha256=SPEC, artifacts=artifacts))
            return files
        prefix = f'Proper-Karaoke-Booth-{version}-{scope}'
        if scope in ('android', 'ios'):
            for item in artifacts:
                item['bytes'] = len(files[item['file']])
            kind = 'debug-apk-and-unsigned-aab' if scope == 'android' else 'unsigned-ios-simulator'
            files[f'{prefix}-build.json'] = encoded(dict(version=version, platform=scope, sourceCommit=commit, kind=kind,
                sourceHasUncommittedChanges=False, sourceRevisionChangedDuringBuild=False, artifacts=artifacts))
            return files
        architectures = ['arm64', 'x64'] if scope == 'mac' else ['x64']
        build = encoded(dict(version=version, platform=scope, sourceCommit=commit, architectures=architectures,
                             sourceHasUncommittedChanges=False, sourceRevisionChangedDuringBuild=False, artifacts=artifacts))
        identity = dict(version=version, sourceCommit=commit, buildReceiptSha256=digest(build))
        files[f'{prefix}-build.json'] = build
        files[f'{prefix}-SHA256SUMS.txt'] = ''.join(f"{item['sha256']}  {item['file']}\n" for item in artifacts).encode()
        files[f'{prefix}-ci-verification.json'] = encoded(dict(identity, passed=True, platform=scope))
        if scope == 'mac':
            packages = [dict(architecture=arch, diskImageVerified=True, matchingDmgAndZip=True,
                             nativeLaunch=arch == 'arm64', cliWithoutNode=arch == 'arm64') for arch in architectures]
            files[f'{prefix}-verification.json'] = encoded(dict(identity, packages=packages))
        return files

    def test_rejects_command_injection_traversal_and_incomplete_upload(self):
        upload = f'upload {VERSION} {COMMIT} 101 1 planning'
        self.command(upload + ' ; id', success=False)
        self.command(upload, archive({'../../public/private': b'do not publish'}), success=False)
        self.command(upload, archive({'planning-build.json': b'{}'}), success=False)
        self.assertFalse(any(self.incoming.glob('*/planning')))
        self.assertEqual(list(self.public.iterdir()), [])

    def test_requires_one_complete_attempt_and_preserves_published_bytes(self):
        fixtures = {scope: self.fixture(scope) for scope in ('win', 'linux', 'mac', 'android', 'ios', 'planning')}
        publish = f'publish {VERSION} {COMMIT} 102 2 {SPEC}'
        for scope, files in fixtures.items():
            attempt = 1 if scope == 'linux' else 2
            self.command(f'upload {VERSION} {COMMIT} 102 {attempt} {scope}', archive(files))
        self.command(publish, success=False)
        self.assertEqual(list(self.public.iterdir()), [])
        self.command(f'upload {VERSION} {COMMIT} 102 2 linux', archive(fixtures['linux']))
        self.command(publish)
        version_path = self.public / f'v{VERSION}'
        public_index = self.public / 'index.html'
        records = json.loads((version_path / 'release-manifest.json').read_bytes())['artifacts']
        self.assertEqual(len(records), 32)
        self.assertIn(f'./v{VERSION}/'.encode(), public_index.read_bytes())
        for page in (public_index, version_path / 'index.html'):
            document = page.read_text(encoding='utf-8')
            self.assertIn('href="/assets/releases.css"', document)
            self.assertIn('src="/assets/karaoke-booth.png"', document)
            self.assertIn('href="/">All downloads</a>', document)
        self.assertTrue(version_path.stat().st_mode & 0o001)
        for item in records:
            self.assertEqual(digest((version_path / item['file']).read_bytes()), item['sha256'])
        previous_index = public_index.read_bytes()
        self.command(publish)
        self.command(publish.replace(COMMIT, 'c' * 40), success=False)
        self.assertEqual(public_index.read_bytes(), previous_index)

    def test_new_version_links_to_earlier_release_without_modifying_its_files(self):
        def promote(version, commit, run):
            for scope in ('win', 'linux', 'mac', 'android', 'ios', 'planning'):
                self.command(f'upload {version} {commit} {run} 1 {scope}', archive(self.fixture(scope, version, commit)))
            self.command(f'publish {version} {commit} {run} 1 {SPEC}')

        promote(VERSION, COMMIT, 103)
        archived = self.public / f'v{VERSION}'
        archived_files = {file.name: digest(file.read_bytes()) for file in archived.iterdir()}
        next_version = '0.10.0'
        promote(next_version, 'd' * 40, 104)

        latest_page = (self.public / 'index.html').read_text(encoding='utf8')
        self.assertIn(f'href="./v{VERSION}/">Version {VERSION}</a>', latest_page)
        self.assertIn('href="./latest/Proper-Karaoke-Booth-windows-x64-setup.exe"', latest_page)
        self.assertEqual({file.name: digest(file.read_bytes()) for file in archived.iterdir()}, archived_files)

    def test_pruning_archives_public_metadata_and_notes_and_keeps_latest_aliases(self):
        for number in range(7):
            version, commit, run = f'0.9.{number}', f'{number + 1:040x}', 200 + number
            for scope in ('win', 'linux', 'mac', 'android', 'ios', 'planning'):
                self.command(f'upload {version} {commit} {run} 1 {scope}', archive(self.fixture(scope, version, commit)))
            self.command(f'publish {version} {commit} {run} 1 {SPEC}')
            if number == 0:
                (self.public / 'v0.9.0' / 'release-notes.md').write_text('Notes <safe> & preserved', encoding='utf8')
                # Historic published notes may be recovered from GitHub before
                # the first retention run, without altering the original release.
                spec = importlib.util.spec_from_file_location('publisher', self.code / 'release-command.py')
                publisher = importlib.util.module_from_spec(spec)
                spec.loader.exec_module(publisher)
                with tempfile.TemporaryDirectory(dir=self.incoming) as temp:
                    publisher.archive_release(self.public, version, Path(temp))
                saved = self.public / 'archive/v0.9.0'
                (saved / 'GITHUB_RELEASE_NOTES.md').write_text('Exact GitHub notes', encoding='utf8')
                publisher.write_archive_page(saved, version, publisher.manifest_for(saved, version))
                # Simulate a retained archive previously created with the private umask.
                saved.chmod(0o700)
                saved.parent.chmod(0o700)
        self.assertFalse((self.public / 'v0.9.0').exists())
        self.assertEqual(sorted(path.name for path in self.public.glob('v*') if path.is_dir()), [f'v0.9.{n}' for n in range(2, 7)])
        saved = self.public / 'archive/v0.9.0'
        self.assertEqual(saved.stat().st_mode & 0o777, 0o755)
        self.assertEqual(saved.parent.stat().st_mode & 0o777, 0o755)
        self.assertEqual((saved.parent / 'v0.9.1').stat().st_mode & 0o777, 0o755)
        self.assertEqual((saved / 'release-notes.md').read_text(encoding='utf8'), 'Notes <safe> & preserved')
        self.assertEqual((saved / 'GITHUB_RELEASE_NOTES.md').read_text(encoding='utf8'), 'Exact GitHub notes')
        archived_page = (saved / 'index.html').read_text(encoding='utf8')
        self.assertIn('href="/assets/releases.css"', archived_page)
        self.assertIn('src="/assets/karaoke-booth.png"', archived_page)
        self.assertIn('Notes &lt;safe&gt; &amp; preserved', archived_page)
        self.assertIn('Exact GitHub notes', archived_page)
        self.assertNotIn('.exe"', archived_page)
        self.assertTrue((saved / 'original-download-page.html.txt').exists())
        page = (self.public / 'index.html').read_text(encoding='utf8')
        self.assertIn('./archive/v0.9.0/', page)
        self.assertNotIn('href="./v0.9.0/"', page)
        alias = (self.public / '.latest.map').read_text(encoding='ascii')
        self.assertIn('Proper-Karaoke-Booth-windows-x64-setup.exe /v0.9.6/Proper-Karaoke-Booth-0.9.6-windows-x64-setup.exe', alias)
        self.assertIn('Proper-Karaoke-Booth-android-debug.apk /v0.9.6/Proper-Karaoke-Booth-0.9.6-android-debug.apk', alias)
        self.assertIn('release-manifest.json /v0.9.6/release-manifest.json', alias)

    def test_invalid_existing_release_metadata_prevents_pruning(self):
        for number in range(5):
            version, commit, run = f'0.8.{number}', chr(97 + number) * 40, 300 + number
            for scope in ('win', 'linux', 'mac', 'android', 'ios', 'planning'):
                self.command(f'upload {version} {commit} {run} 1 {scope}', archive(self.fixture(scope, version, commit)))
            self.command(f'publish {version} {commit} {run} 1 {SPEC}')
        # Simulate a pre-existing damaged version. Publication must preserve it.
        bad = self.public / 'v0.8.0' / 'release-manifest.json'
        bad.chmod(0o644)
        bad.write_text('{}')
        for scope in ('win', 'linux', 'mac', 'android', 'ios', 'planning'):
            self.command(f'upload 0.8.5 {"f" * 40} 305 1 {scope}', archive(self.fixture(scope, '0.8.5', 'f' * 40)))
        self.command(f'publish 0.8.5 {"f" * 40} 305 1 {SPEC}', success=False)
        self.assertTrue((self.public / 'v0.8.0').exists())
        self.assertFalse((self.public / 'v0.8.5').exists())


@unittest.skipUnless(sys.platform.startswith('linux'), 'Linux publication lock required')
class GalleryCommandTests(unittest.TestCase):
    def setUp(self):
        scratch = tempfile.TemporaryDirectory(prefix='tpv-booth-gallery-test-')
        self.addCleanup(scratch.cleanup)
        self.root = Path(scratch.name)
        self.incoming = self.root / 'incoming'
        self.public = self.root / 'public'
        self.incoming.mkdir(mode=0o700)
        self.public.mkdir()
        spec = importlib.util.spec_from_file_location('gallery_publisher_test', DEPLOY / 'release-command.py')
        self.publisher = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(self.publisher)
        self.selected, self.latest = '0.10.38', '0.10.39'
        self.commit, self.latest_commit = 'a' * 40, 'b' * 40
        for version, commit in ((self.selected, self.commit), (self.latest, self.latest_commit)):
            directory = self.public / f'v{version}'
            directory.mkdir()
            (directory / 'release-manifest.json').write_text(json.dumps({
                'version': version, 'sourceCommit': commit, 'artifacts': [],
            }))
            (directory / 'index.html').write_text(f'original version {version}')
            (directory / 'package.exe').write_bytes(f'immutable package {version}'.encode())
            (directory / 'SHA256SUMS.txt').write_text(f'checksums {version}')
        (self.public / 'index.html').write_text(f'original landing {self.latest}')
        (self.public / '.latest.map').write_text(f'package.exe /v{self.latest}/package.exe\n')
        updates = self.public / 'updates'
        updates.mkdir()
        (updates / 'latest.yml').write_text('immutable updater feed')
        package_session = self.incoming / f'7.1.v{self.selected}.{self.commit}'
        package_session.mkdir()
        (package_session / 'package-upload').write_bytes(b'preserve package staging')
        self.renders = []
        self.helper = SimpleNamespace(stage_gallery=Mock(return_value=self.receipt('staged')),
                                      promote_gallery=Mock(side_effect=self.promote))

    def receipt(self, status):
        return {'status': status, 'count': 2}

    def promote(self, root, product, version, commit, session):
        directory = root / 'public' / 'screenshots' / version
        directory.mkdir(parents=True, exist_ok=True)
        (directory / 'screenshots.json').write_text('{}')
        return self.receipt('published')

    def node(self, binary, script, *args, capture=False):
        self.assertEqual(script, 'scripts/render-downloads.mjs')
        manifest, output, *flags = args
        version = json.loads(Path(manifest).read_text())['version']
        self.renders.append((version, flags))
        Path(output).write_text(f'rendered {version} {flags}')

    def snapshot(self):
        return {str(path.relative_to(self.root)): path.read_bytes()
                for path in self.root.rglob('*') if path.is_file()}

    def command(self, command, data=b'gallery archive'):
        with patch.dict(sys.modules, {'gallery': self.helper}), \
                patch.dict(os.environ, SSH_ORIGINAL_COMMAND=command), \
                patch.object(sys, 'argv', ['release-command.py', '--state', str(self.root)]), \
                patch.object(sys, 'stdin', SimpleNamespace(buffer=io.BytesIO(data))), \
                patch.object(self.publisher.signal, 'signal'), \
                patch.object(self.publisher.signal, 'alarm'), \
                patch.object(self.publisher.os, 'umask'), \
                patch.object(self.publisher, 'node', side_effect=self.node), \
                patch.object(self.publisher, 'maintain_staging', side_effect=AssertionError('package cleanup called')), \
                redirect_stdout(io.StringIO()):
            self.publisher.main()

    def test_upload_can_precede_release_and_uses_separate_fixed_product_api(self):
        version, commit = '0.10.40', 'c' * 40
        before = self.snapshot()
        self.command(f'gallery-upload {version} {commit} 456 2')
        args = self.helper.stage_gallery.call_args.args
        self.assertEqual(args[:5], (self.root, 'booth', version, commit, f'456.2.v{version}.{commit}'))
        self.assertEqual(args[5].getvalue(), b'gallery archive')
        self.helper.promote_gallery.assert_not_called()
        self.assertEqual(self.renders, [])
        self.assertEqual(self.snapshot(), before | {'incoming/.lock': b''})

    def test_publish_refreshes_selected_version_and_actual_latest_only(self):
        before = self.snapshot()
        self.command(f'gallery-publish {self.selected} {self.commit} 456 2')
        self.helper.promote_gallery.assert_called_once_with(
            self.root, 'booth', self.selected, self.commit, f'456.2.v{self.selected}.{self.commit}')
        self.assertEqual([version for version, _ in self.renders], [self.selected, self.latest])
        for _, flags in self.renders:
            self.assertIn('--screenshots-root', flags)
            self.assertEqual(flags[flags.index('--screenshots-root') + 1], self.public / 'screenshots')
        self.assertIn('--version-page', self.renders[0][1])
        self.assertNotIn('--version-page', self.renders[1][1])
        self.assertIn(f'rendered {self.latest}', (self.public / 'index.html').read_text())
        after = self.snapshot()
        permitted = {f'public/v{self.selected}/index.html', 'public/index.html'}
        self.assertEqual({name for name in before if before[name] != after[name]}, permitted)
        self.assertEqual(after[f'public/v{self.latest}/index.html'], before[f'public/v{self.latest}/index.html'])
        self.assertEqual({name for name in after if name not in before}, {
            'incoming/.lock', f'public/screenshots/{self.selected}/screenshots.json',
        })

    def test_render_failure_preserves_both_existing_pages_and_immutable_files(self):
        before = self.snapshot()
        first = self.node
        def fail_second(binary, script, *args, **kwargs):
            if self.renders:
                raise subprocess.SubprocessError('synthetic renderer failure')
            return first(binary, script, *args, **kwargs)
        self.node = fail_second
        with self.assertRaises(subprocess.SubprocessError):
            self.command(f'gallery-publish {self.selected} {self.commit} 456 2')
        after = self.snapshot()
        self.assertTrue(all(after[name] == content for name, content in before.items()))
        self.assertFalse(any(path.name.startswith('gallery-refresh-') for path in self.incoming.iterdir()))

    def test_refresh_rejects_wrong_identity_and_linked_version_without_html_changes(self):
        before = self.snapshot()
        with self.assertRaisesRegex(ValueError, 'existing published Booth release'):
            self.command(f'gallery-publish {self.selected} {"d" * 40} 456 2')
        self.assertTrue(all(self.snapshot()[name] == content for name, content in before.items()))
        self.assertEqual(self.renders, [])
        linked_version = '0.10.37'
        (self.public / f'v{linked_version}').symlink_to(self.public / f'v{self.selected}', target_is_directory=True)
        with self.assertRaisesRegex(ValueError, 'existing published Booth release'):
            self.command(f'gallery-publish {linked_version} {self.commit} 456 2')
        self.assertEqual(self.renders, [])

    def test_gallery_grammar_rejects_arbitrary_paths_cross_product_and_shell_text(self):
        valid = f'gallery-upload {self.selected} {self.commit} 456 2'
        invalid = [valid + ' ; id', valid + ' studio', valid.replace(self.selected, '../studio'),
                   valid.replace('456 2', '0 2'), valid.replace('456 2', '456 0'),
                   valid.replace(self.selected, '00.10.38'), valid.replace(self.commit, 'a' * 39)]
        for command in invalid:
            with self.subTest(command=command), self.assertRaisesRegex(ValueError, 'Unrecognized release command'):
                self.command(command)
        self.helper.stage_gallery.assert_not_called()
        self.helper.promote_gallery.assert_not_called()

    def test_beta_web_publication_keeps_stable_packages_aliases_and_feed_unchanged(self):
        beta_version, beta_tag = '0.10.48', 'v1.0.0-beta.1'
        beta_commit = 'c' * 40
        session = self.root / 'beta-session'
        staged = session / 'web'
        staged.mkdir(parents=True)
        (staged / 'release-manifest.json').write_text(json.dumps({
            'version': beta_version, 'sourceCommit': beta_commit, 'tag': beta_tag,
            'channel': 'beta', 'hosting': 'github', 'artifacts': [],
        }))
        for name in ('SHA256SUMS.txt', 'RELEASE_NOTES.md'):
            (staged / name).write_text(name)
        before = self.snapshot()
        verified = []

        def simulate_node(binary, script, *args, **kwargs):
            if script == 'publish-release.mjs':
                self.assertEqual(args[0], 'verify-beta-web')
                self.assertEqual(args[1], beta_version)
                self.assertEqual(set(path.name for path in args[2].iterdir()), self.publisher.BETA_WEB_FILES)
                self.assertEqual(args[3:], (beta_commit, beta_tag))
                verified.append(True)
            else:
                self.node(binary, script, *args, **kwargs)

        with patch.object(self.publisher, 'node', side_effect=simulate_node):
            self.publisher.publish_beta(session, self.public, beta_version, beta_commit, 'web', NODE, beta_tag, web=True)
        self.assertEqual(verified, [True])
        after = self.snapshot()
        unchanged = {name: body for name, body in before.items()
                     if name.startswith('public/') and name != 'public/index.html'}
        self.assertTrue(all(after[name] == body for name, body in unchanged.items()))
        self.assertEqual(set(self.publisher.published_versions(self.public)), {self.selected, self.latest})
        self.assertEqual(set(path.name for path in (self.public / 'beta' / f'v{beta_version}').iterdir()),
                         self.publisher.BETA_WEB_FILES | {'index.html'})
        self.assertIn((beta_version, ['--version-page']), self.renders)
        with self.assertRaisesRegex(ValueError, 'other release channel'):
            self.publisher.check_channel_version(self.public, beta_version)
        with self.assertRaisesRegex(ValueError, 'other release channel'):
            self.publisher.check_channel_version(self.public, self.latest, beta_tag)

    def test_beta_gallery_refresh_remains_in_beta_root(self):
        beta_version, beta_tag = '0.10.48', 'v1.0.0-beta.1'
        beta = self.public / 'beta'
        target = beta / f'v{beta_version}'
        target.mkdir(parents=True)
        (target / 'release-manifest.json').write_text(json.dumps({
            'version': beta_version, 'sourceCommit': self.commit, 'tag': beta_tag,
            'channel': 'beta', 'artifacts': [],
        }))
        (target / 'index.html').write_text('original beta version')
        (beta / 'index.html').write_text('original beta landing')
        (beta / 'screenshots').mkdir()
        before = self.snapshot()
        with patch.object(self.publisher, 'node', side_effect=self.node):
            self.publisher.refresh_beta_gallery_pages(self.public, self.incoming, beta_version, self.commit, NODE, beta_tag)
        after = self.snapshot()
        self.assertEqual({name for name in before if before[name] != after[name]},
                         {'public/beta/index.html', f'public/beta/v{beta_version}/index.html'})


if __name__ == '__main__':
    unittest.main()


