import ast
import hashlib
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


class DeploymentPayloadTest(unittest.TestCase):
    def test_fingerprints_match_every_installed_payload_in_the_source_archive(self):
        script = (ROOT / 'service/deploy_downloads.py').read_text(encoding='utf-8')
        declarations = ast.parse(script).body
        assignment = next(node for node in declarations if isinstance(node, ast.Assign)
                          and any(isinstance(target, ast.Name) and target.id == 'SOURCE_PINS' for target in node.targets))
        pins = ast.literal_eval(assignment.value)
        self.assertEqual(set(pins), {
            'downloads/download_metrics.py',
            'downloads/apache-download-events.conf',
            'downloads/logrotate-download-events.conf',
            'downloads/tpv-admin-download-collector.service',
            'service/tpv-admin-activity-proxy.conf',
        })
        for path, expected in pins.items():
            with self.subTest(path=path):
                # Git supplies LF payloads to Linux, even in a CRLF Windows checkout.
                contents = (ROOT / path).read_bytes().replace(b'\r\n', b'\n')
                self.assertEqual(hashlib.sha256(contents).hexdigest(), expected)
