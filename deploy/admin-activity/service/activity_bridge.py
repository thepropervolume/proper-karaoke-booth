#!/usr/bin/env python3
"""Private, read-only website adapter for relay presence and package starts."""
from __future__ import annotations

import argparse
import hashlib
import hmac
import http.client
import json
import os
import re
import socket
import stat
import threading
import time
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

MAX_BODY = 32768
MAX_INTEGER = 9007199254740991
ROUTES = {"/v1/admin/downloads", "/v1/admin/booth/sessions", "/v2/admin/booth/sessions"}


class SourceUnavailable(Exception):
    pass


def json_object(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError("duplicate JSON key")
        result[key] = value
    return result


def decode_json(data):
    return json.loads(data, object_pairs_hook=json_object,
                      parse_constant=lambda _: (_ for _ in ()).throw(ValueError("nonfinite JSON")))


def read_regular(path, limit=MAX_BODY):
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    try:
        info = os.fstat(fd)
        if not stat.S_ISREG(info.st_mode) or info.st_size > limit:
            raise ValueError("invalid file")
        with os.fdopen(fd, "rb", closefd=False) as stream:
            data = stream.read(limit + 1)
        if len(data) > limit:
            raise ValueError("oversized file")
        return data
    finally:
        os.close(fd)


def timestamp(value):
    if not isinstance(value, str) or len(value) > 40 or not re.fullmatch(
            r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})", value):
        raise ValueError("invalid timestamp")
    return datetime.fromisoformat(value.replace("Z", "+00:00")).timestamp()


def integer(value):
    return type(value) is int and 0 <= value <= MAX_INTEGER


def recent(value, now, max_age):
    observed = timestamp(value)
    if not -5 <= now - observed <= max_age:
        raise ValueError("stale observation")
    return observed


def project_downloads(wrapper, now):
    if type(wrapper) is not dict or type(wrapper.get("downloadStarts")) is not dict:
        raise ValueError("invalid download source")
    source = wrapper["downloadStarts"]
    recent(wrapper.get("observedAt"), now, 30)
    observed = recent(source.get("observedAt"), now, 30)
    started = timestamp(source.get("trackingStartedAt"))
    if started > observed or source.get("status") != "available" or \
            source.get("historicalComplete") is not False or \
            source.get("coverageCompleteSinceStart") is not True or \
            source.get("unit") != "eligible-desktop-package-start-responses-v1" or \
            source.get("rangePolicy") != "full200-and-initial206":
        raise ValueError("incomplete download source")
    booth, studio, total = (source.get(name) for name in ["booth", "studio", "total"])
    if not all(integer(value) for value in [booth, studio, total]) or booth + studio != total:
        raise ValueError("invalid counters")
    return {"version": 1, "since": source["trackingStartedAt"],
            "observed_at": source["observedAt"], "counts": {"booth": booth, "studio": studio},
            "unit": source["unit"], "range_policy": source["rangePolicy"],
            "historical_complete": False, "coverage_complete_since_start": True}


def project_sessions(source, now):
    if type(source) is not dict or set(source) != {
            "ok", "observedAt", "onlineWindowSeconds", "onlineCount", "sessions", "truncated"}:
        raise ValueError("invalid session source")
    observed = recent(source["observedAt"], now, 15)
    rows, count, truncated = source["sessions"], source["onlineCount"], source["truncated"]
    if source["ok"] is not True or type(source["onlineWindowSeconds"]) is not int or \
            source["onlineWindowSeconds"] != 45 or not integer(count) or \
            type(rows) is not list or len(rows) > 100 or type(truncated) is not bool or \
            (count != len(rows) if not truncated else count <= len(rows)):
        raise ValueError("invalid session bounds")
    result, ids = [], set()
    for row in rows:
        if type(row) is not dict or set(row) != {"id", "lastHostPollAt", "expiresAt"}:
            raise ValueError("unexpected session fields")
        tag = row["id"]
        if not isinstance(tag, str) or not re.fullmatch(r"[A-Za-z0-9_-]{12,64}", tag) or tag in ids:
            raise ValueError("invalid session tag")
        ids.add(tag)
        last_poll, expiry = timestamp(row["lastHostPollAt"]), timestamp(row["expiresAt"])
        if not 0 <= observed - last_poll <= 45 or expiry <= observed:
            raise ValueError("offline session")
        result.append({"id": tag, "lastHostPollAt": row["lastHostPollAt"], "expiresAt": row["expiresAt"]})
    return {"ok": True, "observedAt": source["observedAt"], "onlineWindowSeconds": 45,
            "onlineCount": count, "sessions": result, "truncated": truncated}


def project_sessions_v2(source, now):
    keys = {"ok", "version", "observedAt", "scope", "internetWindowSeconds", "localWindowSeconds",
            "onlineCount", "counts", "sessions", "truncated", "localReportingEnabled"}
    if type(source) is not dict or set(source) != keys:
        raise ValueError("invalid session source")
    observed = recent(source["observedAt"], now, 15)
    counts, rows, truncated = source["counts"], source["sessions"], source["truncated"]
    if source["ok"] is not True or type(source["version"]) is not int or source["version"] != 2 or \
            source["scope"] != "reporting-shows" or type(source["internetWindowSeconds"]) is not int or \
            source["internetWindowSeconds"] != 45 or type(source["localWindowSeconds"]) is not int or \
            source["localWindowSeconds"] != 75 or type(source["localReportingEnabled"]) is not bool or \
            type(counts) is not dict or set(counts) != {"internet", "local"} or \
            not all(integer(value) for value in counts.values()) or not integer(source["onlineCount"]) or \
            source["onlineCount"] != counts["internet"] + counts["local"] or \
            type(rows) is not list or len(rows) > 100 or type(truncated) is not bool or \
            (source["onlineCount"] != len(rows) if not truncated else source["onlineCount"] <= len(rows)) or \
            (not source["localReportingEnabled"] and counts["local"] != 0):
        raise ValueError("invalid session bounds")
    result, ids, seen = [], set(), {"internet": 0, "local": 0}
    for row in rows:
        if type(row) is not dict or set(row) != {"id", "mode", "lastContactAt", "expiresAt"} or \
                row["mode"] not in ("internet", "local"):
            raise ValueError("unexpected session fields")
        tag, mode = row["id"], row["mode"]
        if not isinstance(tag, str) or not re.fullmatch(r"[A-Za-z0-9_-]{12,64}", tag) or tag in ids:
            raise ValueError("invalid session tag")
        ids.add(tag)
        contact, expiry = timestamp(row["lastContactAt"]), timestamp(row["expiresAt"])
        if not 0 <= observed - contact <= (45 if mode == "internet" else 75) or expiry <= observed or \
                mode == "local" and expiry > observed + 75:
            raise ValueError("offline session")
        seen[mode] += 1
        result.append({"id": tag, "mode": mode, "lastContactAt": row["lastContactAt"], "expiresAt": row["expiresAt"]})
    if any(seen[mode] > counts[mode] or (not truncated and seen[mode] != counts[mode]) for mode in seen):
        raise ValueError("inconsistent session totals")
    return {"ok": True, "version": 2, "observedAt": source["observedAt"], "scope": "reporting-shows",
            "internetWindowSeconds": 45, "localWindowSeconds": 75, "onlineCount": source["onlineCount"],
            "counts": {"internet": counts["internet"], "local": counts["local"]}, "sessions": result,
            "truncated": truncated, "localReportingEnabled": source["localReportingEnabled"]}


class ActivitySources:
    def __init__(self, download_path, relay_token_path, relay_port=8774, clock=None):
        self.download_path = download_path
        self.relay_port = relay_port
        self.clock = clock or (lambda: datetime.now(timezone.utc).timestamp())
        self.relay_token = read_regular(relay_token_path, 128).decode("ascii").strip()
        if not re.fullmatch(r"[A-Za-z0-9_-]{43}", self.relay_token):
            raise ValueError("invalid internal credential")

    def downloads(self):
        try:
            return project_downloads(decode_json(read_regular(self.download_path)), self.clock())
        except (OSError, ValueError, KeyError, TypeError, OverflowError):
            raise SourceUnavailable() from None

    def sessions(self):
        return self._sessions("/v1/admin/booth/sessions", project_sessions)

    def sessions_v2(self):
        return self._sessions("/v2/admin/booth/sessions", project_sessions_v2)

    def _sessions(self, path, projector):
        connection = http.client.HTTPConnection("127.0.0.1", self.relay_port, timeout=1.5)
        deadline = time.monotonic() + 2
        timer = None
        try:
            connection.connect()
            upstream_socket = connection.sock
            def abort():
                try:
                    upstream_socket.shutdown(socket.SHUT_RDWR)
                except OSError:
                    pass
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                raise ValueError("upstream deadline")
            timer = threading.Timer(remaining, abort)
            timer.daemon = True
            timer.start()
            connection.request("GET", path, headers={
                "Authorization": "Bearer " + self.relay_token, "Accept": "application/json"})
            response = connection.getresponse()
            data = response.read(MAX_BODY + 1)
            if response.status != 200 or len(data) > MAX_BODY or \
                    response.getheader("Content-Type", "").split(";", 1)[0] != "application/json" or \
                    response.getheader("Content-Encoding", "identity") != "identity":
                raise ValueError("invalid upstream response")
            return projector(decode_json(data), self.clock())
        except (OSError, ValueError, KeyError, TypeError, OverflowError, http.client.HTTPException):
            raise SourceUnavailable() from None
        finally:
            if timer is not None:
                timer.cancel()
            connection.close()


class ActivityServer(ThreadingHTTPServer):
    daemon_threads = True
    request_queue_size = 16
    allow_reuse_address = True

    def __init__(self, address, sources, website_token_sha256):
        if address[0] != "127.0.0.1" or not re.fullmatch(r"[0-9a-f]{64}", website_token_sha256):
            raise ValueError("invalid private server configuration")
        self.sources, self.token_digest = sources, bytes.fromhex(website_token_sha256)
        self.slots = threading.BoundedSemaphore(16)
        super().__init__(address, ActivityHandler)

    def get_request(self):
        connection, address = super().get_request()
        connection.settimeout(3)
        return connection, address

    def process_request(self, request, client_address):
        if not self.slots.acquire(blocking=False):
            self.shutdown_request(request)
            return
        try:
            super().process_request(request, client_address)
        except BaseException:
            self.slots.release()
            raise

    def process_request_thread(self, request, client_address):
        try:
            super().process_request_thread(request, client_address)
        finally:
            self.slots.release()

    def handle_error(self, request, client_address):
        # Never log headers, tokens, request paths or session data.
        pass


class ActivityHandler(BaseHTTPRequestHandler):
    server_version = "TPV-Activity/1"
    sys_version = ""

    def log_message(self, format, *args):
        pass

    def send_error(self, code, message=None, explain=None):
        self.reply(code, {"ok": False, "error": "invalid_request"})

    def reply(self, status, payload):
        body = json.dumps(payload, separators=(",", ":"), allow_nan=False).encode()
        if len(body) > MAX_BODY:
            status, body = 503, b'{"ok":false,"error":"source_unavailable"}'
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        if status == 401:
            self.send_header("WWW-Authenticate", 'Bearer realm="tpv-admin-activity"')
        if status == 405:
            self.send_header("Allow", "GET")
        self.send_header("Connection", "close")
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)
        self.close_connection = True

    def do_GET(self):
        if self.path not in ROUTES:
            self.reply(404, {"ok": False, "error": "not_found"})
            return
        if sum(len(k) + len(v) + 4 for k, v in self.headers.items()) > 8192:
            self.reply(431, {"ok": False, "error": "headers_too_large"})
            return
        auth = self.headers.get_all("Authorization", [])
        token = auth[0][7:] if len(auth) == 1 and auth[0].startswith("Bearer ") else ""
        valid_shape = re.fullmatch(r"[A-Za-z0-9_-]{43,128}", token) is not None
        digest = hashlib.sha256(token.encode()).digest()
        if not hmac.compare_digest(digest, self.server.token_digest) or not valid_shape:
            self.reply(401, {"ok": False, "error": "unauthorized"})
            return
        if self.headers.get_all("Origin", []) or self.headers.get_all("Transfer-Encoding", []) or \
                self.headers.get_all("Content-Length", []) not in ([], ["0"]):
            self.reply(403, {"ok": False, "error": "forbidden"})
            return
        try:
            if self.path == "/v1/admin/downloads":
                data = self.server.sources.downloads()
            elif self.path == "/v2/admin/booth/sessions":
                data = self.server.sources.sessions_v2()
            else:
                data = self.server.sources.sessions()
            self.reply(200, data)
        except SourceUnavailable:
            self.reply(503, {"ok": False, "error": "source_unavailable"})

    def other_method(self):
        self.reply(405, {"ok": False, "error": "method_not_allowed"})

    do_POST = do_PUT = do_DELETE = do_PATCH = do_OPTIONS = do_HEAD = other_method


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--config", required=True)
    args = parser.parse_args()
    config = decode_json(read_regular(args.config, 4096))
    if type(config) is not dict or set(config) != {"website_token_sha256", "relay_token_file", "downloads_snapshot_file"}:
        raise SystemExit("Invalid activity configuration")
    if not all(isinstance(v, str) and Path(v).is_absolute() for v in [config["relay_token_file"], config["downloads_snapshot_file"]]):
        raise SystemExit("Invalid activity paths")
    sources = ActivitySources(config["downloads_snapshot_file"], config["relay_token_file"])
    ActivityServer(("127.0.0.1", 8773), sources, config["website_token_sha256"]).serve_forever(poll_interval=0.5)


if __name__ == "__main__":
    main()
