#!/usr/bin/env python3
"""Future-only, privacy-minimal package-start accounting. Python standard library only."""
from __future__ import annotations

import argparse
from contextlib import contextmanager
from datetime import datetime, timezone
import fcntl
import gzip
import hashlib
import json
import os
from pathlib import Path
import re
import sqlite3
import stat
import sys
import tempfile
import time
import uuid

MAX_SAFE = 9007199254740991
MAX_SOURCE_BYTES = 64 * 1024 * 1024
MAX_CATALOG_BYTES = 8 * 1024 * 1024
MAX_EVENT_BYTES = 256
ROTATION_GRACE_MS = 60_000
UNIT = "eligible-desktop-package-start-responses-v1"
VERSION = r"(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)"
ARTIFACT_ID = re.compile(r"[0-9a-f]{64}\Z")
HEADER = re.compile(rb"TPV-DOWNLOAD-LOG\t1\t([1-9][0-9]{0,11})\t([0-9a-f]{32})\t([0-9]{13})\n")
EVENT = re.compile(rb"v1\t([0-9]{13})\t([a-z][a-z-]{0,31})\t(200|206)\t([0-9]{1,16})\t(full200|initial206)\n")
FIXED_ROLES = {
    "booth-desktop":{"app":"booth","bucket":"desktop"},
    "studio-desktop":{"app":"studio","bucket":"desktop"},
    "booth-mobile-development":{"app":"booth","bucket":"mobile-development"},
}


class MetricsError(Exception):
    """Only a fixed, nonsecret code is ever logged."""


def epoch_ms():
    return time.time_ns() // 1_000_000


def iso(value):
    return datetime.fromtimestamp(value / 1000, timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def bounded_read(path, limit, compressed=False):
    path = Path(path)
    descriptor = os.open(path, os.O_RDONLY | os.O_NOFOLLOW)
    with os.fdopen(descriptor,"rb") as handle:
        if not stat.S_ISREG(os.fstat(handle.fileno()).st_mode):
            raise MetricsError("nonregular-source")
        if compressed:
            with gzip.GzipFile(fileobj=handle,mode="rb") as inflated:
                data = inflated.read(limit + 1)
        else:
            data = handle.read(limit + 1)
    if len(data) > limit:
        raise MetricsError("oversized-source")
    return data


def atomic_write(path, data, mode=0o640):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, temporary = tempfile.mkstemp(prefix=".metrics-", dir=path.parent)
    try:
        with os.fdopen(fd, "wb") as handle:
            os.fchmod(handle.fileno(), mode)
            handle.write(data)
            handle.flush()
            os.fsync(handle.fileno())
        os.replace(temporary, path)
        descriptor = os.open(path.parent, os.O_DIRECTORY)
        try:
            os.fsync(descriptor)
        finally:
            os.close(descriptor)
    finally:
        if os.path.exists(temporary):
            os.unlink(temporary)


def read_json(path, limit=MAX_CATALOG_BYTES):
    return json.loads(bounded_read(path, limit))


def write_json(path, value, mode=0o640):
    atomic_write(path, (json.dumps(value, sort_keys=True, separators=(",", ":")) + "\n").encode(), mode)


def artifact_role(app, version, name):
    """Exact maintained package roles, not arbitrary matching extensions."""
    if not re.fullmatch(VERSION, version) or not isinstance(name, str):
        return None
    v = re.escape(version)
    if app == "booth":
        prefix = rf"Proper-Karaoke-Booth-{v}-"
        roles = [
            (r"windows-(x64|arm64)-setup\.exe", "desktop"),
            (r"win-(x64|arm64)\.zip", "desktop"),
            (r"linux-(x86_64|aarch64)\.AppImage", "desktop"),
            (r"linux-(amd64|arm64)\.deb", "desktop"),
            (r"mac-(arm64|x64)\.(dmg|pkg|zip)", "desktop"),
            (r"android-debug\.apk", "mobile-development"),
            (r"android-unsigned\.aab", "mobile-development"),
            (r"ios-simulator\.zip", "mobile-development"),
        ]
    elif app == "studio":
        prefix = rf"tpv-karaoke-studio-{v}-"
        roles = [
            (r"windows-(x64|arm64)-setup\.exe", "desktop"),
            (r"windows-(x64|arm64)\.zip", "desktop"),
            (r"linux-(x64|arm64)\.(AppImage|deb)", "desktop"),
            (r"macos-(arm64|x64)\.(dmg|zip|pkg)", "desktop"),
        ]
    else:
        return None
    return next((role for suffix, role in roles if re.fullmatch(prefix + suffix, name)), None)


def build_catalog(roots, catalog_path, map_path):
    """Run by root/timer. Old IDs survive pruning so delayed logs remain classifiable."""
    previous = read_json(catalog_path) if Path(catalog_path).exists() else {"schemaVersion": 1, "artifacts": {}, "paths": {}}
    if previous.get("schemaVersion") != 1:
        raise MetricsError("invalid-catalog")
    artifacts = dict(previous["artifacts"])
    paths = dict(previous["paths"])
    for app, root_value in roots.items():
        root = Path(root_value).resolve(strict=True)
        for manifest in sorted(root.glob("v*/release-manifest.json")):
            if manifest.is_symlink() or manifest.parent.is_symlink():
                raise MetricsError("symlink-manifest")
            data = read_json(manifest)
            version = data.get("version")
            if not isinstance(version, str) or not re.fullmatch(VERSION, version) or manifest.parent.name != "v" + version:
                raise MetricsError("invalid-manifest-version")
            entries = data.get("artifacts") if app == "booth" else data.get("assets")
            if not isinstance(entries, list):
                raise MetricsError("invalid-manifest-assets")
            for entry in entries:
                if not isinstance(entry, dict):
                    raise MetricsError("invalid-manifest-asset")
                name = entry.get("file") if app == "booth" else entry.get("name")
                role = artifact_role(app, version, name)
                if role is None:
                    continue
                digest, size = entry.get("sha256"), entry.get("bytes")
                if not isinstance(digest, str) or not ARTIFACT_ID.fullmatch(digest) or type(size) is not int or size <= 0:
                    raise MetricsError("invalid-manifest-asset")
                artifact_path = manifest.parent / name
                if artifact_path.is_symlink():
                    raise MetricsError("symlink-artifact")
                if not artifact_path.is_file():
                    continue  # Archived metadata is retained after binaries are pruned.
                if artifact_path.stat().st_size != size:
                    raise MetricsError("artifact-size-mismatch")
                url = f"/{app}/v{version}/{name}"
                identity = hashlib.sha256(f"{app}|{version}|{name}|{digest}".encode()).hexdigest()
                artifacts[identity] = {"app": app, "bucket": role, "version": version, "sha256": digest}
                paths[url] = identity
    result = {"schemaVersion": 1, "artifacts": artifacts, "paths": paths}
    # Publish catalog BEFORE map: every logged ID must already be readable by the collector.
    write_json(catalog_path, result)
    atomic_write(map_path, "".join(f"{path} {identity}\n" for path, identity in sorted(paths.items())).encode(), 0o644)
    return {"knownArtifacts": len(artifacts), "canonicalPaths": len(paths)}


@contextmanager
def registry_lock(path):
    lock = Path(str(path) + ".lock")
    descriptor = os.open(lock, os.O_CREAT | os.O_RDWR | os.O_NOFOLLOW, 0o600)
    try:
        fcntl.flock(descriptor, fcntl.LOCK_EX)
        yield
    finally:
        os.close(descriptor)


def validate_registry(registry):
    if registry.get("schemaVersion") != 1 or type(registry.get("lastSequence")) is not int or registry["lastSequence"] < 1:
        raise MetricsError("invalid-log-registry")
    if type(registry.get("lastGenerationStartedAtEpochMs")) is not int:
        raise MetricsError("invalid-log-registry")
    started = registry.get("trackingStartedAtEpochMs")
    if started is not None and (type(started) is not int or started < 1):
        raise MetricsError("invalid-log-registry")
    if registry.get("counterDatabaseInitialized") is True and not re.fullmatch(r"[0-9a-f]{32}",str(registry.get("counterDatabaseIdentity",""))):
        raise MetricsError("invalid-log-registry")
    return registry


def initialize_log(log_path, registry_path, now=None):
    """Root logrotate postrotate helper: header first, then Apache graceful/reopen."""
    now = epoch_ms() if now is None else now
    log_path, registry_path = Path(log_path), Path(registry_path)
    registry_path.parent.mkdir(parents=True, exist_ok=True)
    with registry_lock(registry_path):
        flags = os.O_RDWR | os.O_CREAT | os.O_NOFOLLOW
        fd = os.open(log_path, flags, 0o640)
        try:
            if not stat.S_ISREG(os.fstat(fd).st_mode):
                raise MetricsError("nonregular-log")
            if os.fstat(fd).st_size:
                raise MetricsError("log-not-empty")
            if registry_path.exists():
                registry = validate_registry(read_json(registry_path, 4096))
                sequence = registry["lastSequence"] + 1
            else:
                registry = {"schemaVersion": 1, "trackingStartedAtEpochMs": None}
                sequence = 1
            registry.update(lastSequence=sequence, lastGenerationStartedAtEpochMs=now)
            # Crash between registry and header is detectable as a sequence gap; never hide it.
            write_json(registry_path, registry)
            header = f"TPV-DOWNLOAD-LOG\t1\t{sequence}\t{uuid.uuid4().hex}\t{now}\n".encode()
            os.write(fd, header)
            os.fsync(fd)
        finally:
            os.close(fd)
    return {"sequence": sequence}


def start_tracking(registry_path, now=None):
    """Explicit one-time cutover AFTER the Apache log configuration is active."""
    now = epoch_ms() if now is None else now
    with registry_lock(registry_path):
        registry = validate_registry(read_json(registry_path, 4096))
        if registry["trackingStartedAtEpochMs"] is None:
            registry["trackingStartedAtEpochMs"] = now
            write_json(registry_path, registry)
        return {"trackingStartedAt": iso(registry["trackingStartedAtEpochMs"])}


def initialize_database(db_path, registry_path):
    with registry_lock(registry_path):
        registry = validate_registry(read_json(registry_path, 4096))
        if registry["trackingStartedAtEpochMs"] is None:
            raise MetricsError("tracking-not-started")
        if registry.get("counterDatabaseInitialized"):
            raise MetricsError("counter-database-already-initialized")
        db_path = Path(db_path)
        db_path.parent.mkdir(parents=True, exist_ok=True)
        if db_path.exists() or db_path.is_symlink():
            raise MetricsError("counter-database-already-exists")
        identity = uuid.uuid4().hex
        # Root-owned marker is committed first. A crash fails closed rather than resetting totals.
        registry.update(counterDatabaseInitialized=True,counterDatabaseIdentity=identity)
        write_json(registry_path,registry)
        fd = os.open(db_path, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
        os.close(fd)
        db = sqlite3.connect(db_path)
        try:
            db.execute("PRAGMA journal_mode=WAL")
            db.execute("PRAGMA synchronous=FULL")
            db.executescript("""
              CREATE TABLE metadata (key TEXT PRIMARY KEY, value TEXT NOT NULL);
              CREATE TABLE sources (id TEXT PRIMARY KEY, sequence INTEGER UNIQUE NOT NULL,
                cursor INTEGER NOT NULL, prefix_hash TEXT NOT NULL, sealed INTEGER NOT NULL DEFAULT 0);
              CREATE TABLE counters (app TEXT NOT NULL, bucket TEXT NOT NULL, total INTEGER NOT NULL,
                PRIMARY KEY(app,bucket));
              CREATE TABLE gaps (code TEXT PRIMARY KEY);
            """)
            db.executemany("INSERT INTO metadata VALUES (?,?)", [
                ("schemaVersion", "1"), ("trackingStartedAtEpochMs", str(registry["trackingStartedAtEpochMs"])),
                ("lastEventAtEpochMs", "0"), ("databaseIdentity",identity),
            ])
            db.executemany("INSERT INTO counters VALUES (?,?,0)", [(a,b) for a in ("booth","studio") for b in ("desktop","mobile-development")])
            db.commit()
        finally:
            db.close()


def open_database(path):
    path = Path(path)
    descriptor = os.open(path, os.O_RDONLY | os.O_NOFOLLOW)
    try:
        if not stat.S_ISREG(os.fstat(descriptor).st_mode) or os.read(descriptor,16) != b"SQLite format 3\x00":
            raise MetricsError("database-integrity")
    finally:
        os.close(descriptor)
    path = path.resolve(strict=True)
    db = sqlite3.connect(f"file:{path}?mode=rw", uri=True, timeout=10)
    db.execute("PRAGMA synchronous=FULL")
    if db.execute("PRAGMA quick_check").fetchone()[0] != "ok":
        db.close()
        raise MetricsError("database-integrity")
    return db


def remember_gap(db, code):
    db.execute("INSERT OR IGNORE INTO gaps VALUES (?)", (code,))


def consume_source(db, data, registry, now, compressed=False):
    header = HEADER.match(data)
    if header is None:
        remember_gap(db, "missing-generation-header")
        return None
    sequence, identity, generated = int(header[1]), header[2].decode(), int(header[3])
    if sequence > registry["lastSequence"] or generated > now + 60_000:
        remember_gap(db, "invalid-generation")
        return None
    existing = db.execute("SELECT sequence,cursor,prefix_hash FROM sources WHERE id=?", (identity,)).fetchone()
    collision = db.execute("SELECT id FROM sources WHERE sequence=?", (sequence,)).fetchone()
    if collision and collision[0] != identity:
        remember_gap(db, "generation-sequence-reused")
        return sequence
    if existing:
        old_sequence, cursor, prefix = existing
        if old_sequence != sequence or len(data) < cursor or hashlib.sha256(data[:cursor]).hexdigest() != prefix:
            remember_gap(db, "source-truncated-or-rewritten")
            return sequence
    else:
        cursor = header.end()
    end = data.rfind(b"\n") + 1
    if end < cursor:
        remember_gap(db, "source-truncated-or-rewritten")
        return sequence
    if compressed and end != len(data):
        remember_gap(db, "sealed-partial-event")
    for raw in data[cursor:end].splitlines(keepends=True):
        match = EVENT.fullmatch(raw) if len(raw) <= MAX_EVENT_BYTES else None
        if match is None:
            remember_gap(db, "malformed-event")
            continue
        started, artifact, status, body, range_class = int(match[1]), match[2].decode(), int(match[3]), int(match[4]), match[5]
        if started > now + 60_000 or started < generated - 60_000:
            remember_gap(db, "invalid-event-time")
            continue
        entry = FIXED_ROLES.get(artifact)
        if not isinstance(entry, dict) or entry.get("app") not in ("booth", "studio") or entry.get("bucket") not in ("desktop", "mobile-development"):
            remember_gap(db, "unclassified-package-role")
            continue
        if (status, range_class) not in ((200,b"full200"),(206,b"initial206")):
            remember_gap(db, "invalid-range-class")
            continue
        if started < registry["trackingStartedAtEpochMs"] or body <= 0:
            continue
        app, bucket = entry["app"], entry["bucket"]
        total = db.execute("SELECT total FROM counters WHERE app=? AND bucket=?", (app,bucket)).fetchone()[0]
        if total >= MAX_SAFE:
            remember_gap(db, "counter-overflow")
            continue
        db.execute("UPDATE counters SET total=total+1 WHERE app=? AND bucket=?", (app,bucket))
        db.execute("UPDATE metadata SET value=CAST(MAX(CAST(value AS INTEGER),?) AS TEXT) WHERE key='lastEventAtEpochMs'", (started,))
    db.execute("INSERT INTO sources VALUES (?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET cursor=excluded.cursor,prefix_hash=excluded.prefix_hash,sealed=MAX(sources.sealed,excluded.sealed)", (identity,sequence,end,hashlib.sha256(data[:end]).hexdigest(),int(compressed and end == len(data))))
    return sequence


def unavailable(now, tracking=None):
    return {"schemaVersion":1,"observedAt":iso(now),"downloadStarts":{
        "status":"unavailable","observedAt":iso(now),"trackingStartedAt":iso(tracking) if tracking else None,
        "historicalComplete":False,"coverageCompleteSinceStart":False,"unit":UNIT,
        "total":None,"booth":None,"studio":None,"rangePolicy":"full200-and-initial206"},
        "mobileDevelopment":{"unit":"development-package-start-responses-v1","booth":None,"studio":None,"total":None},
        "diagnostics":{"gapCodes":[],"lastEventAt":None}}


def log_segments(base):
    pattern = re.compile(re.escape(base.name) + r"(?:\.[1-9][0-9]*(?:\.gz)?)?\Z")
    paths = sorted(path for path in base.parent.iterdir() if pattern.fullmatch(path.name))
    if len(paths) > 1000:
        raise MetricsError("too-many-log-files")
    try:
        return {path: path.lstat() for path in paths}
    except FileNotFoundError:
        raise MetricsError("log-rotation-in-progress") from None


def segment_identity(segments):
    # Appending leaves this stable, while rotation moves or replaces the inode.
    return {path: (info.st_dev, info.st_ino) for path, info in segments.items()}


def collect_once(db_path, registry_path, log_path, export_path, now=None):
    """One transaction includes every source cursor, all increments and durable gap markers."""
    now = epoch_ms() if now is None else now
    snapshot = unavailable(now)
    db = None
    try:
        registry = validate_registry(read_json(registry_path, 4096))
        tracking = registry["trackingStartedAtEpochMs"]
        if tracking is None:
            raise MetricsError("tracking-not-started")
        snapshot = unavailable(now, tracking)
        db = open_database(db_path)
        metadata = dict(db.execute("SELECT key,value FROM metadata"))
        if metadata.get("schemaVersion") != "1" or metadata.get("trackingStartedAtEpochMs") != str(tracking) or not registry.get("counterDatabaseInitialized") or metadata.get("databaseIdentity") != registry.get("counterDatabaseIdentity"):
            raise MetricsError("database-registry-mismatch")
        base = Path(log_path)
        candidates = log_segments(base)
        pending_current = False
        with db:
            db.execute("BEGIN IMMEDIATE")
            present_sequences = set()
            for candidate, info in candidates.items():
                compressed = candidate.suffix == ".gz"
                # logrotate keeps the original until gzip finishes. During that
                # overlap the raw file is authoritative and gzip may be incomplete.
                if compressed and candidate.with_suffix("") in candidates:
                    continue
                try:
                    data = bounded_read(candidate, MAX_SOURCE_BYTES, compressed)
                    prefix = b"TPV-DOWNLOAD-LOG\t1\t"
                    partial_header = len(data) < 128 and b"\n" not in data and (prefix.startswith(data) or data.startswith(prefix))
                    if candidate == base and partial_header:
                        # logrotate creates the empty file before postrotate
                        # registers its generation. Keep this grace bounded even
                        # if a stalled postrotate never updates the registry.
                        created = max(registry["lastGenerationStartedAtEpochMs"], info.st_mtime_ns // 1_000_000)
                        if abs(now - created) < ROTATION_GRACE_MS:
                            pending_current = True
                            continue
                    sequence = consume_source(db, data, registry, now, compressed)
                    if sequence is not None:
                        present_sequences.add(sequence)
                except FileNotFoundError:
                    # Rename/compress can race the directory listing. Retry a fresh snapshot.
                    raise MetricsError("log-rotation-in-progress")
                except (OSError, EOFError, MetricsError):
                    remember_gap(db, "unreadable-log-source")
            if (segment_identity(log_segments(base)) != segment_identity(candidates) or
                    validate_registry(read_json(registry_path,4096)) != registry):
                raise MetricsError("log-rotation-in-progress")
            seen = {row[0] for row in db.execute("SELECT sequence FROM sources")}
            missing = registry["lastSequence"] - len(seen)
            if missing:
                if missing == 1 and registry["lastSequence"] not in seen and now - registry["lastGenerationStartedAtEpochMs"] < ROTATION_GRACE_MS:
                    pending_current = True
                else:
                    remember_gap(db, "missing-log-generation")
            unsealed = {row[0] for row in db.execute("SELECT sequence FROM sources WHERE sealed=0")}
            if unsealed - present_sequences:
                remember_gap(db, "unsealed-log-generation-lost")
            gaps = [row[0] for row in db.execute("SELECT code FROM gaps ORDER BY code")]
            totals = {(a,b):v for a,b,v in db.execute("SELECT app,bucket,total FROM counters")}
            last_event = int(db.execute("SELECT value FROM metadata WHERE key='lastEventAtEpochMs'").fetchone()[0])
            total = totals["booth","desktop"] + totals["studio","desktop"]
            mobile = totals["booth","mobile-development"] + totals["studio","mobile-development"]
            if max(total,mobile) > MAX_SAFE:
                remember_gap(db,"counter-overflow")
                gaps = sorted(set(gaps + ["counter-overflow"]))
        snapshot["diagnostics"] = {"gapCodes":gaps,"lastEventAt":iso(last_event) if last_event else None,"lastLogGeneration":registry["lastSequence"]}
        if not gaps and not pending_current:
            snapshot["downloadStarts"].update(status="available",coverageCompleteSinceStart=True,total=total,booth=totals["booth","desktop"],studio=totals["studio","desktop"])
            snapshot["mobileDevelopment"].update(total=mobile,booth=totals["booth","mobile-development"],studio=totals["studio","mobile-development"])
    except (OSError, ValueError, KeyError, TypeError, sqlite3.Error, MetricsError) as error:
        # Do not log exception text: a malformed input could otherwise disclose raw data.
        code = str(error) if isinstance(error, MetricsError) else "collector-input-unavailable"
        snapshot["diagnostics"]["gapCodes"] = [code]
        if db is not None and code != "log-rotation-in-progress":
            try:
                with db:
                    remember_gap(db,"collector-input-unavailable")
            except sqlite3.Error:
                pass
    finally:
        if db is not None:
            db.close()
    write_json(export_path,snapshot)
    return snapshot


def rotation_guard(log_path):
    """Root prerotate: old Apache workers may still append to renamed generations."""
    base = Path(log_path)
    pattern = re.compile(re.escape(base.name)+r"\.[1-9][0-9]*\Z")
    targets = {(p.stat().st_dev,p.stat().st_ino) for p in base.parent.iterdir() if pattern.fullmatch(p.name)}
    if not targets:
        return {"rotationSafe":True}
    for process in Path("/proc").iterdir():
        if not process.name.isdigit():
            continue
        try:
            descriptors = list((process/"fd").iterdir())
        except FileNotFoundError:
            continue
        for descriptor in descriptors:
            try:
                value = descriptor.stat()
                if (value.st_dev,value.st_ino) in targets:
                    raise MetricsError("rotated-log-still-open")
            except FileNotFoundError:
                continue
    return {"rotationSafe":True}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="command", required=True)
    catalog = sub.add_parser("catalog")
    for option in ("booth-root","studio-root","catalog","map"):
        catalog.add_argument("--"+option,required=True)
    for name in ("log-init","start-tracking","init-db","rotation-guard"):
        command = sub.add_parser(name)
        if name != "rotation-guard":command.add_argument("--registry",required=True)
        if name in ("log-init","rotation-guard"): command.add_argument("--log",required=True)
        if name == "init-db": command.add_argument("--db",required=True)
    for name in ("once","run"):
        command = sub.add_parser(name)
        for option in ("registry","db","log","export"):
            command.add_argument("--"+option,required=True)
        if name == "run": command.add_argument("--interval",type=float,default=5.0)
    args = parser.parse_args()
    try:
        if args.command == "catalog":
            result = build_catalog({"booth":args.booth_root,"studio":args.studio_root},args.catalog,args.map)
        elif args.command == "log-init": result = initialize_log(args.log,args.registry)
        elif args.command == "start-tracking": result = start_tracking(args.registry)
        elif args.command == "rotation-guard":result = rotation_guard(args.log)
        elif args.command == "init-db":
            initialize_database(args.db,args.registry); result = {"initialized":True}
        else:
            if args.command == "run" and not 1 <= args.interval <= 60:
                raise MetricsError("invalid-interval")
            while True:
                result = collect_once(args.db,args.registry,args.log,args.export)
                if args.command == "once": break
                time.sleep(args.interval)
        print(json.dumps(result))
    except (OSError, ValueError, KeyError, TypeError, sqlite3.Error, MetricsError) as error:
        print(json.dumps({"error":str(error) if isinstance(error,MetricsError) else "metrics-operation-failed"}),file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
