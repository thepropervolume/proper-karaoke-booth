from contextlib import redirect_stderr
from datetime import datetime,timedelta,timezone
import hashlib
import io
import os
from pathlib import Path
import sqlite3
import tempfile
import unittest
from unittest.mock import patch

import backup_downloads as backup
import download_metrics as metrics


class AggregateBackupTest(unittest.TestCase):
    def setUp(self):
        self.temporary=tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.root=Path(self.temporary.name)
        self.source=self.root/"downloads.sqlite3"
        self.destination=self.root/"backups"
        self.now=datetime(2030,1,2,9,25,12,123456,tzinfo=timezone.utc)
        registry=self.root/"generation.json"
        metrics.initialize_log(self.root/"downloads.log",registry,1800000000000)
        metrics.start_tracking(registry,1800000000100)
        metrics.initialize_database(self.source,registry)

    def mutate(self,total):
        connection=sqlite3.connect(self.source)
        try:
            with connection:
                connection.execute("UPDATE counters SET total=? WHERE app='booth' AND bucket='desktop'",(total,))
                connection.execute("INSERT INTO sources VALUES (?,1,?,?,0) ON CONFLICT(id) DO UPDATE SET cursor=excluded.cursor",("a"*32,total,"b"*64))
        finally:connection.close()

    def read_backup(self,name):
        connection=sqlite3.connect(self.destination/name)
        try:
            count=connection.execute("SELECT total FROM counters WHERE app='booth' AND bucket='desktop'").fetchone()[0]
            cursor=connection.execute("SELECT cursor FROM sources WHERE sequence=1").fetchone()[0]
            metadata=dict(connection.execute("SELECT key,value FROM metadata"))
            self.assertEqual(connection.execute("PRAGMA quick_check").fetchone()[0],"ok")
            return count,cursor,metadata
        finally:connection.close()

    def test_consistent_wal_snapshot_remains_unchanged_after_source_changes(self):
        writer=sqlite3.connect(self.source)
        try:
            self.assertEqual(writer.execute("PRAGMA journal_mode=WAL").fetchone()[0],"wal")
            self.mutate(7)
            identity=dict(writer.execute("SELECT key,value FROM metadata"))
            result=backup.create_backup(self.source,self.destination,now=self.now)
            self.mutate(99)
            count,cursor,metadata=self.read_backup(result["backup"])
            self.assertEqual((count,cursor),(7,7))
            self.assertEqual(metadata["trackingStartedAtEpochMs"],identity["trackingStartedAtEpochMs"])
            self.assertEqual(metadata["databaseIdentity"],identity["databaseIdentity"])
            self.assertEqual(writer.execute("SELECT total FROM counters WHERE app='booth' AND bucket='desktop'").fetchone()[0],99)
        finally:writer.close()

    def test_private_standalone_file_and_no_temporary_sidecars(self):
        self.mutate(1)
        result=backup.create_backup(self.source,self.destination,now=self.now)
        target=self.destination/result["backup"]
        self.assertEqual(self.destination.stat().st_mode & 0o777,0o700)
        self.assertEqual(target.stat().st_mode & 0o777,0o600)
        self.assertFalse(list(self.destination.glob("*.tmp*")))
        connection=sqlite3.connect(target)
        try:self.assertEqual(connection.execute("PRAGMA journal_mode").fetchone()[0],"delete")
        finally:connection.close()

    def test_retains_latest_snapshot_on_thirty_days_and_leaves_unrelated_files(self):
        self.destination.mkdir(mode=0o700)
        for days in range(1,41):
            stamp=self.now-timedelta(days=days)
            path=self.destination/(backup.PREFIX+stamp.strftime("%Y%m%dT%H%M%S.%fZ")+".sqlite3")
            path.write_bytes(b"own-old-snapshot")
            path.chmod(0o600)
        same_day=self.destination/(backup.PREFIX+self.now.replace(hour=0).strftime("%Y%m%dT%H%M%S.%fZ")+".sqlite3")
        same_day.write_bytes(b"own-earlier-snapshot")
        same_day.chmod(0o600)
        protected=[self.destination/"notes.txt",self.destination/"other-20200101.sqlite3",self.destination/"tpv-download-counts-invalid.sqlite3",self.destination/"tpv-download-counts-20209999T000000.000000Z.sqlite3"]
        for path in protected:path.write_bytes(b"keep-unrelated")
        link=self.destination/"tpv-download-counts-20200101T000000.000000Z.sqlite3"
        link.symlink_to(protected[0])
        directory=self.destination/"tpv-download-counts-20190101T000000.000000Z.sqlite3"
        directory.mkdir()
        result=backup.create_backup(self.source,self.destination,now=self.now)
        self.assertEqual(result["retainedDailySnapshots"],30)
        self.assertEqual(result["removedOwnSnapshots"],12)
        self.assertFalse(same_day.exists())
        for path in protected:self.assertEqual(path.read_bytes(),b"keep-unrelated")
        self.assertTrue(link.is_symlink())
        self.assertTrue(directory.is_dir())
        dates=[stamp.date() for stamp,_ in backup.own_backups(self.destination)]
        self.assertEqual(len(dates),len(set(dates)))

    def test_existing_timestamp_is_never_overwritten(self):
        self.mutate(1)
        result=backup.create_backup(self.source,self.destination,now=self.now)
        target=self.destination/result["backup"]
        digest=hashlib.sha256(target.read_bytes()).hexdigest()
        self.mutate(2)
        with self.assertRaisesRegex(backup.BackupError,"already-exists"):
            backup.create_backup(self.source,self.destination,now=self.now)
        self.assertEqual(hashlib.sha256(target.read_bytes()).hexdigest(),digest)
        self.assertEqual(self.read_backup(result["backup"])[:2],(1,1))

    def test_missing_or_corrupt_source_never_overwrites_or_prunes_backups(self):
        self.mutate(1)
        result=backup.create_backup(self.source,self.destination,now=self.now)
        old=(self.destination/result["backup"]).read_bytes()
        self.source.unlink()
        with self.assertRaises(FileNotFoundError):
            backup.create_backup(self.source,self.destination,now=self.now+timedelta(days=1))
        self.source.write_bytes(b"SQLite format 3\x00"+b"\x00"*100)
        self.source.chmod(0o600)
        with self.assertRaises((sqlite3.Error,backup.BackupError)):
            backup.create_backup(self.source,self.destination,now=self.now+timedelta(days=2))
        self.assertEqual((self.destination/result["backup"]).read_bytes(),old)
        self.assertEqual(len(backup.own_backups(self.destination)),1)

    def test_source_with_non_metrics_tables_is_rejected(self):
        connection=sqlite3.connect(self.source)
        try:
            connection.execute("CREATE TABLE session_tokens (token TEXT)")
            connection.commit()
        finally:connection.close()
        with self.assertRaisesRegex(backup.BackupError,"not-the-metrics"):
            backup.create_backup(self.source,self.destination,now=self.now)
        self.assertFalse(self.destination.exists())

    def test_public_directory_or_source_and_symlink_sources_are_rejected(self):
        self.destination.mkdir(mode=0o755)
        with self.assertRaisesRegex(backup.BackupError,"directory-not-private"):
            backup.create_backup(self.source,self.destination,now=self.now)
        self.source.chmod(0o644)
        with self.assertRaisesRegex(backup.BackupError,"source-not-private"):
            backup.create_backup(self.source,self.destination,now=self.now)
        self.source.chmod(0o600)
        link=self.root/"source-link.sqlite3";link.symlink_to(self.source)
        with self.assertRaises(OSError):backup.create_backup(link,self.destination,now=self.now)

    def test_fifo_source_is_rejected_without_waiting_for_a_writer(self):
        fifo=self.root/"fifo"
        os.mkfifo(fifo,0o600)
        with self.assertRaisesRegex(backup.BackupError,"source-not-owned-regular"):
            backup.create_backup(fifo,self.destination,now=self.now)

    def test_cli_refuses_root_without_touching_database(self):
        with patch.object(backup.os,"geteuid",return_value=0),patch.object(backup,"create_backup") as create,redirect_stderr(io.StringIO()) as stderr:
            self.assertEqual(backup.main(),1)
        create.assert_not_called()
        self.assertIn("not-root",stderr.getvalue())


if __name__=="__main__":unittest.main()
