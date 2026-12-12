"""Scratch subprocess checks for the real Booth adapter and shared gallery helper.

The renderer is Desktop's independently fetched pinned PR #74 candidate. No
installed publisher, release artifact, app service or user profile is modified.
"""

import hashlib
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

HERE = Path(__file__).resolve().parent
COMMON = HERE.parent / 'release-gallery'
PILLOW = COMMON / '.tooling' / 'pillow'
DESKTOP_COMMIT = '891b84492085f68696191b9a80e16c057d53b36d'
DESKTOP = HERE.parents[1]
sys.path.insert(0, str(PILLOW))
from PIL import Image

NODE = shutil.which('node')
VERSION, COMMIT, LATEST = '0.10.38', 'a' * 40, '0.10.39'


def bundle(version=VERSION, commit=COMMIT):
    image = io.BytesIO()
    Image.new('RGB', (640, 480), '#17263e').save(image, format='JPEG')
    body = image.getvalue()
    manifest = {
        'schemaVersion': 1, 'product': 'booth', 'version': version, 'sourceCommit': commit,
        'screenshots': [{'file': 'screenshot-booth-linux-dark.jpg', 'alt': 'Synthetic "gallery" <fixture>',
                         'caption': '<Synthetic> & screen',
                         'platform': 'linux', 'theme': 'dark', 'width': 640, 'height': 480,
                         'bytes': len(body), 'sha256': hashlib.sha256(body).hexdigest()}],
    }
    stream = io.BytesIO()
    with tarfile.open(fileobj=stream, mode='w', format=tarfile.USTAR_FORMAT) as archive:
        for name, data in {'screenshots.json': json.dumps(manifest).encode(),
                           manifest['screenshots'][0]['file']: body}.items():
            member = tarfile.TarInfo(name)
            member.size = len(data)
            archive.addfile(member, io.BytesIO(data))
    return stream.getvalue()


@unittest.skipUnless(sys.platform.startswith('linux') and NODE and (DESKTOP / 'scripts' / 'release-screenshots.mjs').is_file(), 'Linux, Node and the gallery renderer required')
class RealHelperIntegrationTests(unittest.TestCase):
    def setUp(self):
        scratch = tempfile.TemporaryDirectory(prefix='tpv-booth-gallery-integration-')
        self.addCleanup(scratch.cleanup)
        self.root = Path(scratch.name)
        self.root.chmod(0o755)
        self.state, self.code = self.root / 'state', self.root / 'code'
        for path in (self.state, self.state / 'incoming', self.state / 'public', self.code / 'scripts'):
            path.mkdir(mode=0o700, parents=True, exist_ok=True)
        self.state.chmod(0o755)
        (self.state / 'public').chmod(0o755)
        for name in ('release-command.py', 'publish-release.mjs'):
            shutil.copyfile(HERE / name, self.code / name)
        shutil.copyfile(COMMON / 'gallery.py', self.code / 'gallery.py')
        dependency = self.code / 'gallery-deps' / 'pillow'
        dependency.parent.mkdir()
        shutil.copytree(PILLOW, dependency)
        for name in ('render-downloads.mjs', 'release-screenshots.mjs'):
            shutil.copyfile(DESKTOP / 'scripts' / name, self.code / 'scripts' / name)
        shutil.copyfile(DESKTOP / 'scripts' / 'release-artifacts.mjs',
                        self.code / 'scripts' / 'release-artifacts.mjs')
        public = self.state / 'public'
        for version, commit in ((VERSION, COMMIT), (LATEST, 'b' * 40)):
            release = public / f'v{version}'
            release.mkdir()
            (release / 'release-manifest.json').write_text(json.dumps({
                'version': version, 'tag': f'v{version}', 'sourceCommit': commit, 'artifacts': [],
            }))
            (release / 'index.html').write_text(f'original {version}')
            (release / 'immutable.exe').write_bytes(f'package-{version}'.encode())
            (release / 'SHA256SUMS.txt').write_bytes(f'checksums-{version}'.encode())
        (public / 'index.html').write_text(f'original landing {LATEST}')
        (public / '.latest.map').write_text(f'immutable.exe /v{LATEST}/immutable.exe\n')
        (public / 'signed-update.json').write_bytes(b'original signed update feed')

    def command(self, operation, version=VERSION, commit=COMMIT, data=b'', success=True):
        environment = dict(os.environ, SSH_ORIGINAL_COMMAND=f'gallery-{operation} {version} {commit} 456 2')
        environment.pop('PYTHONPATH', None)
        result = subprocess.run([sys.executable, str(self.code / 'release-command.py'), '--state',
                                 str(self.state), '--node', NODE], env=environment, input=data,
                                capture_output=True, timeout=30)
        self.assertEqual(result.returncode == 0, success, result.stderr.decode())
        return result

    def snapshot(self):
        return {str(path.relative_to(self.state)): path.read_bytes()
                for path in self.state.rglob('*') if path.is_file()}

    def test_real_upload_promote_retry_and_fixed_html_refresh(self):
        before = self.snapshot()
        self.command('upload', data=bundle())
        self.assertFalse((self.state / 'public' / 'screenshots').exists())
        self.command('publish')
        after = self.snapshot()
        changed = {name for name, body in before.items() if body != after[name]}
        self.assertEqual(changed, {'public/index.html', f'public/v{VERSION}/index.html'})
        self.assertIn(f'<title>Karaoke Booth {LATEST} downloads'.encode(), after['public/index.html'])
        self.assertNotIn(b'id="screenshots-title"', after['public/index.html'])
        version_html = after[f'public/v{VERSION}/index.html']
        self.assertIn(b'id="screenshots-title"', version_html)
        self.assertIn(f'/booth/screenshots/{VERSION}/screenshot-booth-linux-dark.jpg'.encode(), version_html)
        self.assertTrue((self.state / 'public' / 'screenshots' / VERSION / 'screenshots.json').is_file())
        gallery = self.state / 'public' / 'screenshots' / VERSION
        self.assertEqual((gallery.parent.stat().st_mode & 0o777, gallery.stat().st_mode & 0o777), (0o755, 0o755))
        self.assertTrue(all(path.stat().st_mode & 0o777 == 0o644 for path in gallery.iterdir()))
        private = self.state / 'gallery-incoming'
        self.assertEqual(private.stat().st_mode & 0o777, 0o700)
        self.assertTrue(all(path.stat().st_mode & 0o777 == 0o700 for path in private.iterdir() if path.is_dir()))
        if os.geteuid() == 0 and shutil.which('runuser'):
            visible = subprocess.run(['runuser', '-u', 'www-data', '--', sys.executable, '-c',
                                      'from pathlib import Path; import sys; '
                                      'assert Path(sys.argv[1]).read_bytes(); assert Path(sys.argv[2]).read_bytes()',
                                      str(gallery / 'screenshots.json'), str(gallery / 'screenshot-booth-linux-dark.jpg')],
                                     capture_output=True, timeout=10)
            self.assertEqual(visible.returncode, 0, visible.stderr.decode())
        result = self.command('publish')
        self.assertIn(b'Gallery unchanged', result.stdout)
        self.assertEqual(self.snapshot(), after)

    def test_real_future_upload_stays_private_until_matching_release_exists(self):
        version, commit = '0.10.40', 'c' * 40
        before = self.snapshot()
        self.command('upload', version, commit, bundle(version, commit))
        self.command('publish', version, commit, success=False)
        after = self.snapshot()
        self.assertTrue(all(after[name] == body for name, body in before.items()))
        self.assertFalse((self.state / 'public' / 'screenshots').exists())

    def test_real_latest_gallery_renders_in_both_pages_with_public_download_links(self):
        before = self.snapshot()
        self.command('upload', LATEST, 'b' * 40, bundle(LATEST, 'b' * 40))
        self.command('publish', LATEST, 'b' * 40)
        after = self.snapshot()
        self.assertEqual({name for name, body in before.items() if after[name] != body}, {
            'public/index.html', f'public/v{LATEST}/index.html',
        })
        for name in ('public/index.html', f'public/v{LATEST}/index.html'):
            self.assertIn(b'id="screenshots-title"', after[name])
            self.assertIn(f'href="/booth/screenshots/{LATEST}/screenshot-booth-linux-dark.jpg"'.encode(), after[name])
            self.assertIn(b'alt="Synthetic &quot;gallery&quot; &lt;fixture&gt;"', after[name])
            self.assertIn(b'&lt;Synthetic&gt; &amp; screen', after[name])


if __name__ == '__main__':
    unittest.main()
