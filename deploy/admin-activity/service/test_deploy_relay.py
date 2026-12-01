import os
import stat
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import deploy_relay as rollout


@unittest.skipUnless(hasattr(os, 'fchown') and hasattr(os, 'geteuid'), 'requires Unix file modes')
class RelayDeploymentTest(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        self.bundle = self.root / 'queue-relay.cjs'
        self.candidate = self.root / 'candidate.cjs'
        self.dropin = self.root / 'admin.conf'
        self.backups = self.root / 'backups'
        self.backups.mkdir()
        self.bundle.write_bytes(b'old relay')
        self.candidate.write_bytes(b'new relay')
        self.addCleanup(patch.stopall)
        patch.multiple(rollout, BUNDLE=self.bundle, CANDIDATE=self.candidate, DROPIN=self.dropin, BACKUPS=self.backups,
                       BASE_SHA=rollout.sha(self.bundle), NEXT_SHA=rollout.sha(self.candidate)).start()
        patch.object(os, 'geteuid', return_value=0).start()
        patch.object(os, 'fchown').start()
        self.command = patch.object(rollout, 'cmd', side_effect=lambda *args: '4' if args[0] == 'mysql' else '').start()
        self.leases = patch.object(rollout, 'leases', return_value=0).start()

    def check_unstaged(self, expected_dropin=None):
        self.assertEqual(self.bundle.read_bytes(), b'old relay')
        if expected_dropin is None:
            self.assertFalse(self.dropin.exists())
        else:
            self.assertEqual(self.dropin.read_bytes(), expected_dropin)
        self.assertFalse(list(self.root.glob('.tpv-activity-*')))
        self.assertFalse(any(call.args[:2] == ('systemctl', 'restart') for call in self.command.call_args_list))

    def test_dropin_mode_failure_leaves_live_paths_intact(self):
        fchmod = os.fchmod

        def fail_third_stage(fd, mode):
            fail_third_stage.calls += 1
            if fail_third_stage.calls == 3:
                raise OSError('fixture chmod failure')
            fchmod(fd, mode)
        fail_third_stage.calls = 0
        with patch.object(os, 'fchmod', side_effect=fail_third_stage):
            with self.assertRaisesRegex(OSError, 'fixture chmod failure'):
                rollout.main()
        self.check_unstaged()

    def test_publish_failure_preserves_concurrent_dropin_and_restores_bundle(self):
        def competing_write(*unused):
            self.dropin.write_bytes(b'outside change')
            raise FileExistsError()

        with patch.object(os, 'link', side_effect=competing_write):
            with self.assertRaises(FileExistsError):
                rollout.main()
        self.check_unstaged(b'outside change')

    def test_room_opens_after_staging_restores_without_restart(self):
        self.leases.side_effect = [0, 1]
        with self.assertRaisesRegex(RuntimeError, 'A host opened'):
            rollout.main()
        self.check_unstaged()
        self.assertEqual([call.args for call in self.command.call_args_list].count(('systemctl', 'daemon-reload')), 2)


@unittest.skipUnless(hasattr(os, 'fchmod'), 'requires Unix file modes')
class OptionalReaderTest(unittest.TestCase):
    def test_launcher_preserves_base_service_when_reader_is_absent_invalid_or_uncopyable(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            source, destination, bundle = [root / name for name in ('relay-admin-token', 'runtime/reader', 'fixture.py')]
            bundle.write_text("import os\nprint(os.getenv('TPV_QUEUE_ADMIN_ACTIVITY_PORT', 'off'))\n", encoding='ascii')
            env = {**os.environ, 'CREDENTIALS_DIRECTORY': str(root), 'TPV_QUEUE_ADMIN_ACTIVITY_PORT': 'wrong',
                   'TPV_QUEUE_ADMIN_ACTIVITY_TOKEN_FILE': '/ignored'}
            command = [sys.executable, '-c', rollout.RELAY_LAUNCHER, str(destination), sys.executable, str(bundle)]

            def launch(expected_port):
                result = subprocess.run(command, env=env, check=True, capture_output=True, text=True)
                self.assertEqual(result.stdout.strip(), expected_port)

            launch('off')
            source.write_bytes(b'unavailable')
            launch('off')
            source.write_bytes(b'x' * 43 + b'\r\n')
            launch('off')
            destination.parent.mkdir()
            launch('8774')
            self.assertEqual(stat.S_IMODE(destination.stat().st_mode), 0o400)
            self.assertEqual(destination.read_bytes(), source.read_bytes())
            self.assertEqual(list(destination.parent.iterdir()), [destination])


if __name__ == '__main__':
    unittest.main()
