import json
import os
from pathlib import Path
import subprocess
import tempfile
import unittest

WATCHDOG = Path(__file__).with_name("watch-catalog.sh")
CATALOG = "tpv-karaoke-catalog.service"

FIXTURE = r'''#!/usr/bin/env python3
import json, os, pathlib, sys

root = pathlib.Path(os.environ["WATCHDOG_FIXTURE"])
name = pathlib.Path(sys.argv[0]).name
args = sys.argv[1:]
config = json.loads((root / "config").read_text())
if name == "curl":
    calls = root / "probes"
    index = int(calls.read_text()) if calls.exists() else 0
    calls.write_text(str(index + 1))
    response = config["probes"][min(index, len(config["probes"]) - 1)]
    if response is None:
        sys.exit(22)
    print(json.dumps(response))
    sys.exit(0)
if name == "sleep":
    sys.exit(0)
with (root / "systemctl").open("a") as log:
    log.write(json.dumps(args) + chr(10))
if args[0] == "is-enabled":
    sys.exit(0 if config.get("enabled", True) else 1)
if args[0] == "is-active":
    sys.exit(0 if config.get("mysql", True) else 1)
if args[0] == "show":
    print(config.get("active_state", "inactive"))
    sys.exit(0)
if args[0] == "restart":
    sys.exit(config.get("restart_result", 0))
sys.exit(2)
'''
HEALTHY = {"searchableCount": 12}


@unittest.skipUnless(os.name == "posix", "Linux systemd fixture")
class CatalogWatchdogTest(unittest.TestCase):
    def setUp(self):
        self.scratch = tempfile.TemporaryDirectory()
        self.addCleanup(self.scratch.cleanup)
        self.root = Path(self.scratch.name)
        self.bin = self.root / "bin"
        self.bin.mkdir()
        self.state = self.root / "state"
        self.state.mkdir()
        self.script = self.root / "watch.sh"
        self.script.write_text(WATCHDOG.read_text().replace(
            "state=/run/tpv-karaoke-catalog-watchdog", f"state={self.state}"
        ))
        fixture = self.root / "fixture"
        fixture.write_text(FIXTURE)
        fixture.chmod(0o755)
        for name in ("curl", "systemctl", "sleep"):
            (self.bin / name).symlink_to(fixture)

    def invoke(self, probes, **overrides):
        for name in ("probes", "systemctl"):
            (self.root / name).unlink(missing_ok=True)
        (self.root / "config").write_text(json.dumps({"probes": probes, **overrides}))
        env = dict(os.environ, WATCHDOG_FIXTURE=str(self.root), PATH=f"{self.bin}:/usr/bin:/bin")
        result = subprocess.run(["/bin/bash", self.script], env=env, capture_output=True, timeout=6)
        log = self.root / "systemctl"
        calls = [json.loads(line) for line in log.read_text().splitlines()] if log.exists() else []
        restarts = [call for call in calls if call[0] == "restart"]
        return result, restarts

    def test_healthy_and_transient_failures_do_not_restart(self):
        for probes in ([HEALTHY], [None, HEALTHY]):
            result, restarts = self.invoke(probes)
            self.assertEqual(result.returncode, 0)
            self.assertEqual(restarts, [])

    def test_restores_inactive_or_unhealthy_service_once(self):
        for state in ("inactive", "active"):
            (self.state / "last-recovery").unlink(missing_ok=True)
            result, restarts = self.invoke([{"unexpected": True}, None, HEALTHY], active_state=state)
            self.assertEqual(result.returncode, 0)
            self.assertEqual(restarts, [["restart", CATALOG]])
            self.assertIn(b"Catalog health restored.", result.stdout)
            _, restarts = self.invoke([None])
            self.assertEqual(restarts, [])

    def test_database_down_disabled_service_and_in_progress_activation_are_untouched(self):
        for overrides in ({"enabled": False}, {"mysql": False}, {"active_state": "activating"}):
            result, restarts = self.invoke([None], **overrides)
            self.assertEqual(result.returncode, 0)
            self.assertEqual(restarts, [])

    def test_reports_failed_recovery_and_keeps_cooldown(self):
        result, restarts = self.invoke([None])
        self.assertNotEqual(result.returncode, 0)
        self.assertIn(b"still unhealthy", result.stderr)
        self.assertEqual(restarts, [["restart", CATALOG]])
        _, restarts = self.invoke([None])
        self.assertEqual(restarts, [])


if __name__ == "__main__":
    unittest.main()
