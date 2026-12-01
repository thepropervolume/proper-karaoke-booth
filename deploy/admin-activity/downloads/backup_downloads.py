#!/usr/bin/env python3
"""Private aggregate-only SQLite snapshots; run as tpv-admin-metrics, never root."""
from __future__ import annotations

from datetime import datetime, timezone
import fcntl
import json
import os
from pathlib import Path
import re
import sqlite3
import stat
import sys
import tempfile
import time
from urllib.parse import quote

SOURCE = Path("/var/lib/tpv-admin-metrics/downloads.sqlite3")
DESTINATION = Path("/var/lib/tpv-admin-metrics/backups")
PREFIX = "tpv-download-counts-"
NAME = re.compile(r"tpv-download-counts-([0-9]{8})T([0-9]{6})\.([0-9]{6})Z\.sqlite3\Z")
TABLES = {"metadata", "sources", "counters", "gaps"}


class BackupError(Exception):
    """Only fixed codes may appear in command output."""


def require_private_source(source):
    descriptor = os.open(source, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    try:
        info = os.fstat(descriptor)
        if not stat.S_ISREG(info.st_mode) or info.st_uid != os.geteuid():
            raise BackupError("source-not-owned-regular-file")
        if stat.S_IMODE(info.st_mode) != 0o600:
            raise BackupError("source-not-private")
        if os.read(descriptor,16) != b"SQLite format 3\x00":
            raise BackupError("source-not-sqlite")
    finally:
        os.close(descriptor)


def validate_metrics_database(connection):
    if connection.execute("PRAGMA quick_check").fetchone()[0] != "ok":
        raise BackupError("database-integrity")
    objects = connection.execute("SELECT name,type FROM sqlite_master WHERE name NOT LIKE 'sqlite_%'").fetchall()
    if {name for name,kind in objects if kind == "table"} != TABLES or any(kind != "table" for _,kind in objects):
        raise BackupError("not-the-metrics-database")
    metadata = dict(connection.execute("SELECT key,value FROM metadata"))
    if metadata.get("schemaVersion") != "1" or not re.fullmatch(r"[0-9a-f]{32}",metadata.get("databaseIdentity","")):
        raise BackupError("invalid-metrics-identity")
    tracking = metadata.get("trackingStartedAtEpochMs","")
    if not tracking.isdigit() or int(tracking) < 1:
        raise BackupError("invalid-tracking-start")
    # Counter identity/start markers are immutable; retain them without logging values.
    return metadata["databaseIdentity"],tracking


def ensure_private_directory(destination):
    try:
        destination.mkdir(mode=0o700)
    except FileExistsError:
        pass
    descriptor = os.open(destination,os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    info = os.fstat(descriptor)
    if info.st_uid != os.geteuid() or stat.S_IMODE(info.st_mode) != 0o700:
        os.close(descriptor)
        raise BackupError("backup-directory-not-private")
    return descriptor


def own_backups(destination):
    result=[]
    for path in destination.iterdir():
        match=NAME.fullmatch(path.name)
        if match is None:
            continue
        try:
            stamp=datetime.strptime("".join(match.groups()),"%Y%m%d%H%M%S%f")
            info=path.lstat()
        except (ValueError,FileNotFoundError):
            continue
        if stat.S_ISREG(info.st_mode) and info.st_uid == os.geteuid():
            result.append((stamp,path))
    return result


def retain_daily(destination,keep_days=30):
    if type(keep_days) is not int or not 1 <= keep_days <= 365:
        raise BackupError("invalid-retention")
    daily={}
    candidates=own_backups(destination)
    for stamp,path in candidates:
        date=stamp.date()
        if date not in daily or stamp > daily[date][0]:
            daily[date]=(stamp,path)
    keep={path for _,path in [daily[day] for day in sorted(daily,reverse=True)[:keep_days]]}
    removed=0
    for _,path in candidates:
        if path not in keep:
            path.unlink()
            removed+=1
    return removed


def create_backup(source=SOURCE,destination=DESTINATION,*,now=None,keep_days=30,timeout=60):
    """Publish only a complete consistent DB; failures preserve all earlier snapshots."""
    source,destination=Path(source),Path(destination)
    now=datetime.now(timezone.utc) if now is None else now
    if now.tzinfo is None or now.utcoffset() is None:
        raise BackupError("timestamp-needs-timezone")
    now=now.astimezone(timezone.utc)
    filename=PREFIX+now.strftime("%Y%m%dT%H%M%S.%fZ")+".sqlite3"
    if type(keep_days) is not int or not 1 <= keep_days <= 365 or not 1 <= timeout <= 120:
        raise BackupError("invalid-backup-limits")
    require_private_source(source)
    source_connection=sqlite3.connect("file:"+quote(str(source.resolve()),safe="/")+"?mode=ro",uri=True,timeout=10)
    destination_connection=None
    directory_fd=None
    lock_fd=None
    temporary=None
    try:
        source_connection.execute("PRAGMA query_only=ON")
        identity=validate_metrics_database(source_connection)
        directory_fd=ensure_private_directory(destination)
        lock_fd=os.open(destination/".tpv-download-counts-backup.lock",os.O_RDWR | os.O_CREAT | os.O_NOFOLLOW | os.O_NONBLOCK,0o600)
        if not stat.S_ISREG(os.fstat(lock_fd).st_mode):
            raise BackupError("nonregular-backup-lock")
        fcntl.flock(lock_fd,fcntl.LOCK_EX | fcntl.LOCK_NB)
        target=destination/filename
        if target.exists() or target.is_symlink():
            raise BackupError("backup-name-already-exists")
        fd,temporary_value=tempfile.mkstemp(prefix=".tpv-download-counts-",suffix=".tmp",dir=destination)
        temporary=Path(temporary_value)
        os.fchmod(fd,0o600)
        os.close(fd)
        destination_connection=sqlite3.connect(temporary)
        destination_connection.execute("PRAGMA synchronous=FULL")
        deadline=time.monotonic()+timeout
        def progress(status,remaining,total):
            if time.monotonic() > deadline:
                raise BackupError("backup-timeout")
        source_connection.backup(destination_connection,pages=256,progress=progress,sleep=0.05)
        destination_connection.commit()
        # A backup must be a standalone file, not dependent on a temporary WAL.
        if destination_connection.execute("PRAGMA journal_mode=DELETE").fetchone()[0].lower() != "delete":
            raise BackupError("backup-not-standalone")
        if validate_metrics_database(destination_connection) != identity:
            raise BackupError("backup-identity-mismatch")
        destination_connection.close()
        destination_connection=None
        descriptor=os.open(temporary,os.O_RDONLY | os.O_NOFOLLOW)
        try:
            os.fsync(descriptor)
        finally:
            os.close(descriptor)
        # All helper instances hold the same lock; never replace an existing snapshot.
        if target.exists() or target.is_symlink():
            raise BackupError("backup-name-already-exists")
        os.rename(temporary,target)
        temporary=None
        os.fsync(directory_fd)
        removed=retain_daily(destination,keep_days)
        os.fsync(directory_fd)
        return {"backup":target.name,"retainedDailySnapshots":len(own_backups(destination)),"removedOwnSnapshots":removed}
    finally:
        if destination_connection is not None:
            destination_connection.close()
        source_connection.close()
        if temporary is not None:
            for path in (temporary,Path(str(temporary)+"-wal"),Path(str(temporary)+"-shm"),Path(str(temporary)+"-journal")):
                try:path.unlink()
                except FileNotFoundError:pass
        if lock_fd is not None:os.close(lock_fd)
        if directory_fd is not None:os.close(directory_fd)


def main():
    if os.geteuid() == 0:
        print(json.dumps({"error":"run-as-tpv-admin-metrics-not-root"}),file=sys.stderr)
        return 1
    try:
        result=create_backup()
        print(json.dumps(result))
        return 0
    except (OSError,ValueError,sqlite3.Error,BackupError) as error:
        # Never emit a database row, identity value, arbitrary path or SQL exception.
        print(json.dumps({"error":str(error) if isinstance(error,BackupError) else "aggregate-backup-failed"}),file=sys.stderr)
        return 1


if __name__=="__main__":sys.exit(main())
