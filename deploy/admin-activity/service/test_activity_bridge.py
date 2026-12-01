import copy
import hashlib
import http.client
import json
import os
import tempfile
import threading
import unittest
from datetime import datetime
from pathlib import Path

from activity_bridge import (ActivityServer, ActivitySources, SourceUnavailable,
                             decode_json, project_downloads, project_sessions, project_sessions_v2, read_regular)

NOW = datetime.fromisoformat("2026-12-01T20:00:00+00:00").timestamp()
TOKEN = "a" * 64  # Synthetic fixture only.
DIGEST = hashlib.sha256(TOKEN.encode()).hexdigest()


def downloads():
    return {"observedAt": "2026-12-01T20:00:00Z", "downloadStarts": {
        "status": "available", "observedAt": "2026-12-01T20:00:00Z",
        "trackingStartedAt": "2026-12-01T19:00:00Z", "historicalComplete": False,
        "coverageCompleteSinceStart": True, "unit": "eligible-desktop-package-start-responses-v1",
        "rangePolicy": "full200-and-initial206", "total": 8, "booth": 3, "studio": 5}}


def sessions():
    return {"ok": True, "observedAt": "2026-12-01T20:00:00Z", "onlineWindowSeconds": 45,
            "onlineCount": 1, "truncated": False, "sessions": [{"id": "fictional-tag_123456789",
            "lastHostPollAt": "2026-12-01T19:59:15Z", "expiresAt": "2026-12-01T21:00:00Z"}]}


def sessions_v2():
    return {"ok": True, "version": 2, "observedAt": "2026-12-01T20:00:00Z", "scope": "reporting-shows",
            "internetWindowSeconds": 45, "localWindowSeconds": 75, "onlineCount": 2,
            "counts": {"internet": 1, "local": 1}, "truncated": False, "localReportingEnabled": True,
            "sessions": [{"id": "fictional-internet-tag", "mode": "internet",
                "lastContactAt": "2026-12-01T19:59:15Z", "expiresAt": "2026-12-01T21:00:00Z"},
                {"id": "fictional-local-tag", "mode": "local", "lastContactAt": "2026-12-01T19:59:55Z",
                 "expiresAt": "2026-12-01T20:01:10Z"}]}


class ProjectionTests(unittest.TestCase):
    def test_downloads_contract_and_true_zero(self):
        self.assertEqual(project_downloads(downloads(), NOW)["counts"], {"booth": 3, "studio": 5})
        fixture = downloads()
        fixture["downloadStarts"].update(total=0, booth=0, studio=0)
        self.assertEqual(project_downloads(fixture, NOW)["counts"], {"booth": 0, "studio": 0})

    def test_unavailable_stale_and_gaps_are_never_zero(self):
        for changes in [{"status": "unavailable"}, {"status": "stale"},
                        {"coverageCompleteSinceStart": False}, {"historicalComplete": True},
                        {"observedAt": "2026-12-01T19:59:29Z"}]:
            fixture = downloads()
            fixture["downloadStarts"].update(changes)
            with self.subTest(changes=changes), self.assertRaises(ValueError):
                project_downloads(fixture, NOW)
        fixture = downloads()
        fixture["observedAt"] = "2026-12-01T19:59:29Z"
        with self.assertRaises(ValueError):
            project_downloads(fixture, NOW)

    def test_invalid_totals_types_clock_and_range_policy(self):
        for changes in [{"total": 9}, {"booth": True}, {"studio": -1},
                        {"total": 9007199254740992}, {"trackingStartedAt": "2026-12-02T00:00:00Z"},
                        {"observedAt": "2026-12-01T20:00:06Z"}, {"rangePolicy": "all-resumes"},
                        {"observedAt": "2026-12-01T20:00:00"}]:
            fixture = downloads()
            fixture["downloadStarts"].update(changes)
            with self.subTest(changes=changes), self.assertRaises(ValueError):
                project_downloads(fixture, NOW)

    def test_download_source_extras_not_forwarded(self):
        fixture = downloads()
        fixture["downloadStarts"]["unsafe"] = "not forwarded"
        fixture["diagnostics"] = {"unsafe": "not forwarded"}
        self.assertNotIn("unsafe", json.dumps(project_downloads(fixture, NOW)))

    def test_session_boundary_and_pure_projection(self):
        fixture = sessions()
        before = copy.deepcopy(fixture)
        self.assertEqual(project_sessions(fixture, NOW), fixture)
        self.assertEqual(fixture, before)
        fixture["sessions"][0]["lastHostPollAt"] = "2026-12-01T19:59:14.999Z"
        with self.assertRaises(ValueError):
            project_sessions(fixture, NOW)

    def test_session_private_fields_or_expired_rows_fail_closed(self):
        for row_changes in [{"slug": "synthetic-secret"}, {"hostKind": "desktop"},
                            {"ownerId": "synthetic-owner"}, {"expiresAt": "2026-12-01T20:00:00Z"},
                            {"lastHostPollAt": "2026-12-01T20:00:00.001Z"}, {"id": "short"}]:
            fixture = sessions()
            fixture["sessions"][0].update(row_changes)
            with self.subTest(changes=row_changes), self.assertRaises(ValueError):
                project_sessions(fixture, NOW)

    def test_count_truncation_and_output_bounds(self):
        fixture = sessions()
        fixture.update(onlineCount=2, truncated=True)
        self.assertTrue(project_sessions(fixture, NOW)["truncated"])
        for changes in [{"truncated": False}, {"onlineCount": True}, {"sessions": fixture["sessions"] * 101}]:
            candidate = copy.deepcopy(fixture)
            candidate.update(changes)
            with self.subTest(changes=changes), self.assertRaises(ValueError):
                project_sessions(candidate, NOW)
        fixture = sessions()
        fixture.update(onlineCount=2, sessions=fixture["sessions"] * 2)
        with self.assertRaises(ValueError):
            project_sessions(fixture, NOW)

    def test_invalid_json_and_regular_file_guards(self):
        for raw in ['{"a":1,"a":2}', '{"a":NaN}', '{"a":Infinity}']:
            with self.assertRaises(ValueError):
                decode_json(raw)
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "file"
            path.write_text("x" * 100)
            with self.assertRaises(ValueError):
                read_regular(path, 10)
            link = Path(directory) / "link"
            link.symlink_to(path)
            with self.assertRaises(OSError):
                read_regular(link)
            fifo = Path(directory) / "fifo"
            os.mkfifo(fifo)
            with self.assertRaises(ValueError):
                read_regular(fifo)

    def test_v2_explicit_modes_and_counts(self):
        self.assertEqual(project_sessions_v2(sessions_v2(), NOW), sessions_v2())
        fixture = sessions_v2()
        fixture.update(onlineCount=4, counts={"internet": 3, "local": 1}, truncated=True)
        self.assertTrue(project_sessions_v2(fixture, NOW)["truncated"])

    def test_v2_private_fields_types_mismatched_modes_and_missing_local_fail_closed(self):
        cases = [{"onlineCount": 3}, {"localReportingEnabled": False}, {"internetWindowSeconds": True},
                 {"counts": {"internet": 0, "local": 2}}, {"counts": {"internet": True, "local": 1}},
                 {"scope": "all-offline-machines"}, {"ownerId": "synthetic-private"}]
        for changes in cases:
            fixture = sessions_v2()
            fixture.update(changes)
            with self.subTest(changes=changes), self.assertRaises(ValueError):
                project_sessions_v2(fixture, NOW)
        for changes in [{"mode": "desktop"}, {"slug": "synthetic-secret"},
                        {"lastContactAt": "2026-12-01T19:58:44Z"},
                        {"expiresAt": "2026-12-01T20:01:15.001Z"}]:
            fixture = sessions_v2()
            fixture["sessions"][1].update(changes)
            with self.subTest(changes=changes), self.assertRaises(ValueError):
                project_sessions_v2(fixture, NOW)

    def test_v2_true_zero_with_reporting_disabled(self):
        fixture = sessions_v2()
        fixture.update(onlineCount=0, counts={"internet": 0, "local": 0}, sessions=[], localReportingEnabled=False)
        self.assertEqual(project_sessions_v2(fixture, NOW), fixture)


class FakeSources:
    unavailable = False

    def downloads(self):
        if self.unavailable:
            raise SourceUnavailable()
        return project_downloads(downloads(), NOW)

    def sessions(self):
        if self.unavailable:
            raise SourceUnavailable()
        return project_sessions(sessions(), NOW)

    def sessions_v2(self):
        if self.unavailable:
            raise SourceUnavailable()
        return project_sessions_v2(sessions_v2(), NOW)


class HttpTests(unittest.TestCase):
    def setUp(self):
        self.sources = FakeSources()
        self.server = ActivityServer(("127.0.0.1", 0), self.sources, DIGEST)
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        self.addCleanup(self.close)

    def close(self):
        self.server.shutdown()
        self.server.server_close()
        self.thread.join()

    def request(self, method="GET", path="/v1/admin/downloads", token=TOKEN, headers=None):
        connection = http.client.HTTPConnection("127.0.0.1", self.server.server_port, timeout=2)
        request_headers = {} if token is None else {"Authorization": "Bearer " + token}
        request_headers.update(headers or {})
        connection.request(method, path, headers=request_headers)
        response = connection.getresponse()
        result = response.status, dict(response.getheaders()), response.read()
        connection.close()
        return result

    def test_both_contracts_authenticated_no_store_no_cors(self):
        for route in ["/v1/admin/downloads", "/v1/admin/booth/sessions", "/v2/admin/booth/sessions"]:
            status, headers, body = self.request(path=route)
            self.assertEqual(status, 200)
            self.assertEqual(headers["Cache-Control"], "no-store")
            self.assertEqual(headers["X-Content-Type-Options"], "nosniff")
            self.assertNotIn("Access-Control-Allow-Origin", headers)
            self.assertNotIn(TOKEN.encode(), body)

    def test_missing_wrong_digest_instead_of_token_all_rejected(self):
        for token in [None, "b" * 64, DIGEST, "short"]:
            with self.subTest(token_kind="synthetic"):
                status, _, body = self.request(token=token)
                self.assertEqual(status, 401)
                self.assertEqual(json.loads(body), {"ok": False, "error": "unauthorized"})

    def test_browser_methods_and_unexpected_paths_rejected(self):
        self.assertEqual(self.request(headers={"Origin": "https://example.test"})[0], 403)
        for method in ["OPTIONS", "HEAD", "POST", "PUT", "PATCH", "DELETE"]:
            self.assertEqual(self.request(method=method)[0], 405)
        status, headers, body = self.request(method="TRACE")
        self.assertEqual(status, 501)
        self.assertEqual(headers["Cache-Control"], "no-store")
        self.assertEqual(json.loads(body), {"ok": False, "error": "invalid_request"})
        for route in ["/v1/admin/downloads?token=synthetic", "/v1/admin/downloads/", "/health", "/"]:
            self.assertEqual(self.request(path=route)[0], 404)

    def test_source_failure_503_has_no_counter(self):
        self.sources.unavailable = True
        for route in ["/v1/admin/downloads", "/v1/admin/booth/sessions", "/v2/admin/booth/sessions"]:
            status, _, body = self.request(path=route)
            self.assertEqual(status, 503)
            self.assertEqual(json.loads(body), {"ok": False, "error": "source_unavailable"})

    def test_duplicate_auth_rejected(self):
        connection = http.client.HTTPConnection("127.0.0.1", self.server.server_port, timeout=2)
        connection.putrequest("GET", "/v1/admin/downloads")
        connection.putheader("Authorization", "Bearer " + TOKEN)
        connection.putheader("Authorization", "Bearer " + TOKEN)
        connection.endheaders()
        self.assertEqual(connection.getresponse().status, 401)
        connection.close()


class FileSourcesTests(unittest.TestCase):
    def test_missing_corrupt_stale_download_file_fails_closed(self):
        with tempfile.TemporaryDirectory() as directory:
            token = Path(directory) / "token"
            token.write_text("b" * 43 + "\n")
            snapshot = Path(directory) / "downloads.json"
            sources = ActivitySources(snapshot, token, clock=lambda: NOW)
            for data in [None, "not json", json.dumps(downloads()).replace("20:00:00Z", "19:00:00Z")]:
                if data is not None:
                    snapshot.write_text(data)
                with self.assertRaises(SourceUnavailable):
                    sources.downloads()
            snapshot.write_text(json.dumps(downloads()))
            self.assertEqual(sources.downloads()["counts"]["booth"], 3)

    def test_nonloopback_binding_and_invalid_digest_refused(self):
        with self.assertRaises(ValueError):
            ActivityServer(("0.0.0.0", 0), FakeSources(), DIGEST)
        with self.assertRaises(ValueError):
            ActivityServer(("127.0.0.1", 0), FakeSources(), "invalid")


if __name__ == "__main__":
    unittest.main()
