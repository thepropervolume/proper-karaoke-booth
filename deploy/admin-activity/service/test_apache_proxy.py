"""Exercise the operator proxy include using isolated loopback Apache and fixtures."""
import grp
import hashlib
import json
import os
from pathlib import Path
import pwd
import signal
import socket
import subprocess
import tempfile
import threading
import time
import unittest
import urllib.error
import urllib.request

from activity_bridge import (ActivityServer, project_downloads, project_sessions,
                             project_sessions_v2)


APACHE = Path("/usr/sbin/apache2")
MODULES = Path("/usr/lib/apache2/modules")
REQUIRED_MODULES = ("mpm_prefork", "authz_core", "proxy", "proxy_http", "headers")
TOKEN = "a" * 64  # Synthetic fixture only; never a production credential.
DIGEST = hashlib.sha256(TOKEN.encode()).hexdigest()
NOW = 1796155200  # 2026-12-01T20:00:00Z; fixtures do not use the host clock.


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


class FixtureSources:
    def __init__(self):
        self.calls = []

    def downloads(self):
        self.calls.append("downloads")
        return project_downloads({"observedAt": "2026-12-01T20:00:00Z", "downloadStarts": {
            "status": "available", "observedAt": "2026-12-01T20:00:00Z",
            "trackingStartedAt": "2026-12-01T19:00:00Z", "historicalComplete": False,
            "coverageCompleteSinceStart": True,
            "unit": "eligible-desktop-package-start-responses-v1",
            "rangePolicy": "full200-and-initial206", "total": 8, "booth": 3, "studio": 5}}, NOW)

    def sessions(self):
        self.calls.append("sessions-v1")
        return project_sessions({"ok": True, "observedAt": "2026-12-01T20:00:00Z",
            "onlineWindowSeconds": 45, "onlineCount": 1, "truncated": False,
            "sessions": [{"id": "synthetic-v1-session", "lastHostPollAt": "2026-12-01T19:59:50Z",
                          "expiresAt": "2026-12-01T21:00:00Z"}]}, NOW)

    def sessions_v2(self):
        self.calls.append("sessions-v2")
        return project_sessions_v2({"ok": True, "version": 2,
            "observedAt": "2026-12-01T20:00:00Z", "scope": "reporting-shows",
            "internetWindowSeconds": 45, "localWindowSeconds": 75,
            "onlineCount": 2, "counts": {"internet": 1, "local": 1},
            "truncated": False, "localReportingEnabled": True,
            "sessions": [
                {"id": "synthetic-internet-session", "mode": "internet",
                 "lastContactAt": "2026-12-01T19:59:50Z", "expiresAt": "2026-12-01T21:00:00Z"},
                {"id": "synthetic-local-session", "mode": "local",
                 "lastContactAt": "2026-12-01T19:59:55Z", "expiresAt": "2026-12-01T20:01:10Z"}]}, NOW)


@unittest.skipUnless(APACHE.is_file() and all((MODULES / ("mod_" + name + ".so")).is_file()
                                           for name in REQUIRED_MODULES),
                     "requires the native Apache binary and fixture modules")
class ApacheProxyTest(unittest.TestCase):
    def test_actual_include_maps_exact_authenticated_routes_and_preserves_denials(self):
        sources = FixtureSources()
        bridge = ActivityServer(("127.0.0.1", 0), sources, DIGEST)
        thread = threading.Thread(target=bridge.serve_forever, daemon=True)
        thread.start()

        def close_bridge():
            bridge.shutdown()
            bridge.server_close()
            thread.join(timeout=3)

        self.addCleanup(close_bridge)
        with tempfile.TemporaryDirectory(prefix="tpv-admin-proxy-qa-") as temporary:
            root = Path(temporary)
            os.chmod(root, 0o755)
            public = root / "empty-public"
            public.mkdir(mode=0o755)
            with socket.socket() as reserved:
                reserved.bind(("127.0.0.1", 0))
                port = reserved.getsockname()[1]

            # Read only the source include. No live Apache configuration is used.
            include = (Path(__file__).parent / "tpv-admin-activity-proxy.conf").read_text()
            self.assertIn("http://127.0.0.1:8773", include)
            self.assertNotRegex(include, r"(?im)^\s*(?:Include(?:Optional)?|Listen|ServerRoot|PidFile|LoadModule)\s")
            include = include.replace("http://127.0.0.1:8773", f"http://127.0.0.1:{bridge.server_port}")
            (root / "proxy.conf").write_text(include)
            user = pwd.getpwnam("www-data") if os.geteuid() == 0 else pwd.getpwuid(os.geteuid())
            group = grp.getgrgid(user.pw_gid).gr_name
            modules = "\n".join(f'LoadModule {name}_module "{MODULES}/mod_{name}.so"'
                                for name in REQUIRED_MODULES)
            config = f'''ServerRoot "{root}"
DefaultRuntimeDir "{root}"
PidFile "{root}/apache.pid"
Listen 127.0.0.1:{port}
ServerName fixture.invalid
{modules}
User {user.pw_name}
Group {group}
ErrorLog "{root}/error.log"
LogLevel warn
StartServers 1
MinSpareServers 1
MaxSpareServers 2
MaxRequestWorkers 4
ServerLimit 4
KeepAlive Off
DocumentRoot "{public}"
<VirtualHost 127.0.0.1:{port}>
    ServerName apps.thepropervolume.com
    ProxyRequests Off
    ProxyAddHeaders Off
    <Location />
        Require all denied
    </Location>
    Include "{root}/proxy.conf"
</VirtualHost>
'''
            config_path = root / "apache.conf"
            config_path.write_text(config)
            syntax = subprocess.run([str(APACHE), "-t", "-f", str(config_path)],
                                    capture_output=True, text=True, timeout=5)
            self.assertEqual(syntax.returncode, 0, syntax.stderr)
            process = subprocess.Popen([str(APACHE), "-f", str(config_path), "-DFOREGROUND"],
                                       stdout=subprocess.DEVNULL, stderr=subprocess.PIPE,
                                       text=True, start_new_session=True)
            try:
                opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect)
                base = f"http://127.0.0.1:{port}"

                def request(path, method="GET", authenticated=True):
                    headers = {"Host": "apps.thepropervolume.com"}
                    if authenticated:
                        headers["Authorization"] = "Bearer " + TOKEN
                    data = b"{}" if method == "POST" else None
                    outgoing = urllib.request.Request(base + path, method=method, headers=headers, data=data)
                    try:
                        response = opener.open(outgoing, timeout=4)
                    except urllib.error.HTTPError as error:
                        response = error
                    with response:
                        return response.status, {key.lower(): value for key, value in response.headers.items()}, response.read()

                for _ in range(60):
                    try:
                        self.assertEqual(request("/fixture-ready")[0], 403)
                        break
                    except urllib.error.URLError:
                        if process.poll() is not None:
                            self.fail("isolated Apache exited: " + process.stderr.read())
                        time.sleep(0.05)
                else:
                    self.fail("isolated Apache readiness timeout")

                routes = [
                    ("/internal/admin/v1/downloads", "downloads"),
                    ("/internal/admin/v1/booth/sessions", "sessions-v1"),
                    ("/internal/admin/v2/booth/sessions", "sessions-v2"),
                ]
                for path, expected_call in routes:
                    with self.subTest(path=path):
                        before = len(sources.calls)
                        status, headers, body = request(path)
                        self.assertEqual(status, 200, (path, body))
                        self.assertEqual(sources.calls[before:], [expected_call])
                        self.assertIn("no-store", headers.get("cache-control", ""))
                        self.assertEqual(headers.get("content-type", "").split(";", 1)[0], "application/json")
                        self.assertEqual(headers.get("x-content-type-options"), "nosniff")
                        self.assertNotIn("access-control-allow-origin", headers)
                        payload = json.loads(body)
                        if expected_call == "downloads":
                            self.assertEqual(payload["version"], 1)
                            self.assertEqual(payload["counts"], {"booth": 3, "studio": 5})
                        elif expected_call == "sessions-v1":
                            self.assertEqual(payload["onlineCount"], 1)
                            self.assertEqual(payload["onlineWindowSeconds"], 45)
                            self.assertEqual(payload["sessions"][0]["id"], "synthetic-v1-session")
                            self.assertNotIn("mode", payload["sessions"][0])
                        else:
                            self.assertEqual(payload["version"], 2)
                            self.assertEqual(payload["scope"], "reporting-shows")
                            self.assertEqual(payload["onlineCount"], 2)
                            self.assertEqual(payload["counts"], {"internet": 1, "local": 1})
                            self.assertEqual([row["mode"] for row in payload["sessions"]], ["internet", "local"])
                            self.assertEqual([set(row) for row in payload["sessions"]],
                                             [{"id", "mode", "lastContactAt", "expiresAt"}] * 2)
                        self.assertNotIn(TOKEN.encode(), body)

                        before = len(sources.calls)
                        status, headers, body = request(path, authenticated=False)
                        self.assertEqual(status, 401)
                        self.assertEqual(json.loads(body), {"ok": False, "error": "unauthorized"})
                        self.assertIn("no-store", headers.get("cache-control", ""))
                        self.assertEqual(headers.get("content-type", "").split(";", 1)[0], "application/json")
                        self.assertEqual(len(sources.calls), before)

                before = len(sources.calls)
                for path in ["/", "/internal/admin/v1/unknown", "/internal/admin/v3/booth/sessions",
                             *[path + "/" for path, _ in routes]]:
                    with self.subTest(denied_path=path):
                        self.assertEqual(request(path)[0], 403)
                for path, _ in routes:
                    with self.subTest(non_exact_path=path):
                        status, headers, body = request(path + "?fixture=synthetic")
                        self.assertEqual(status, 404)
                        self.assertEqual(json.loads(body), {"ok": False, "error": "not_found"})
                        self.assertIn("no-store", headers.get("cache-control", ""))
                        self.assertIn(request(path, method="POST")[0], (403, 405))
                        status, _, body = request(path, method="HEAD")
                        self.assertIn(status, (403, 405))
                        self.assertEqual(body, b"", "HEAD must not return session or download data")
                self.assertEqual(len(sources.calls), before, "denied requests must never read a source")
            finally:
                try:
                    os.killpg(process.pid, signal.SIGTERM)
                except ProcessLookupError:
                    pass
                try:
                    process.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    os.killpg(process.pid, signal.SIGKILL)
                    process.wait(timeout=5)
                process.stderr.close()


if __name__ == "__main__":
    unittest.main()
