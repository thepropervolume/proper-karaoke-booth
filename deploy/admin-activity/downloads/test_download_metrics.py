import gzip
import hashlib
import json
import os
from pathlib import Path
import sqlite3
import tempfile
import unittest
from unittest.mock import patch

import download_metrics as metrics


class DownloadMetricsTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.log = self.root / "downloads.log"
        self.registry = self.root / "generation.json"
        self.catalog = self.root / "artifacts.json"
        self.db = self.root / "counts.sqlite3"
        self.export = self.root / "downloads.json"
        self.now = 1800000000000
        self.ids = {"booth": "booth-desktop", "studio":"studio-desktop", "booth-mobile":"booth-mobile-development"}
        metrics.initialize_log(self.log,self.registry,self.now)
        metrics.start_tracking(self.registry,self.now+100)
        metrics.initialize_database(self.db,self.registry)
        metrics.write_json(self.catalog,{"schemaVersion":1,"artifacts":{
            self.ids["booth"]:{"app":"booth","bucket":"desktop"},
            self.ids["studio"]:{"app":"studio","bucket":"desktop"},
            self.ids["booth-mobile"]:{"app":"booth","bucket":"mobile-development"},
        },"paths":{}})

    def event(self,app="booth",status=200,body=1,kind="full200",started=None):
        return f"v1\t{self.now+200 if started is None else started}\t{self.ids.get(app,app)}\t{status}\t{body}\t{kind}\n".encode()

    def append(self,data,path=None):
        with (path or self.log).open("ab") as handle:
            handle.write(data)

    def run_collector(self,now=None):
        return metrics.collect_once(self.db,self.registry,self.log,self.export,self.now+5000 if now is None else now)

    def test_zero_traffic_is_available_zero_and_heartbeat_advances(self):
        first=self.run_collector()
        self.assertEqual(first["downloadStarts"]["total"],0)
        self.assertEqual(first["downloadStarts"]["status"],"available")
        second=self.run_collector(self.now+10000)
        self.assertNotEqual(first["observedAt"],second["observedAt"])
        self.assertEqual(first["downloadStarts"]["trackingStartedAt"],second["downloadStarts"]["trackingStartedAt"])

    def test_counts_final_responses_initial_range_and_mobile_separately(self):
        self.append(self.event()+self.event("studio",206,5,"initial206")+self.event("booth-mobile"))
        result=self.run_collector()
        self.assertEqual(result["downloadStarts"]["status"],"available")
        self.assertEqual(result["downloadStarts"]["total"],2)
        self.assertEqual(result["downloadStarts"]["booth"],1)
        self.assertEqual(result["downloadStarts"]["studio"],1)
        self.assertEqual(result["mobileDevelopment"]["total"],1)
        self.assertFalse(result["downloadStarts"]["historicalComplete"])

    def test_replay_and_new_process_do_not_increment(self):
        self.append(self.event())
        self.assertEqual(self.run_collector()["downloadStarts"]["total"],1)
        self.assertEqual(self.run_collector()["downloadStarts"]["total"],1)
        self.append(self.event())  # An actual second response/retry intentionally adds a start.
        self.assertEqual(self.run_collector()["downloadStarts"]["total"],2)

    def test_pretracking_responses_and_zero_body_excluded(self):
        self.append(self.event(started=self.now)+self.event(body=0))
        self.assertEqual(self.run_collector()["downloadStarts"]["total"],0)

    def test_partial_line_waits_then_counts_once(self):
        line=self.event()
        self.append(line[:-1])
        self.assertEqual(self.run_collector()["downloadStarts"]["total"],0)
        self.append(b"\n")
        self.assertEqual(self.run_collector()["downloadStarts"]["total"],1)

    def test_rename_late_old_worker_append_gzip_and_prune(self):
        self.append(self.event())
        self.assertEqual(self.run_collector()["downloadStarts"]["total"],1)
        old=self.root/"downloads.log.1"
        self.log.rename(old)
        metrics.initialize_log(self.log,self.registry,self.now+6000)
        self.append(self.event(started=self.now+200),old)  # Old Apache worker finishes after graceful.
        self.append(self.event("studio",started=self.now+6200))
        self.assertEqual(self.run_collector(self.now+10000)["downloadStarts"]["total"],3)
        compressed=self.root/"downloads.log.2.gz"
        with gzip.open(compressed,"wb") as handle:handle.write(old.read_bytes())
        old.unlink()
        self.assertEqual(self.run_collector(self.now+12000)["downloadStarts"]["total"],3)
        compressed.unlink()  # Fully consumed sealed generations can leave retention without losing totals.
        self.assertEqual(self.run_collector(self.now+13000)["downloadStarts"]["total"],3)

    def test_pre_postrotate_empty_log_does_not_poison_previous_day_coverage(self):
        self.append(self.event())
        self.assertEqual(self.run_collector()["downloadStarts"]["total"], 1)
        rotated_at = self.now + 86_400_000
        previous = self.root / "downloads.log.1"
        self.log.rename(previous)
        self.log.touch()
        os.utime(self.log, ns=(rotated_at * 1_000_000,) * 2)
        self.append(self.event(started=rotated_at - 200), previous)

        pending = self.run_collector(rotated_at + 100)
        self.assertIsNone(pending["downloadStarts"]["total"])
        self.assertEqual(pending["diagnostics"]["gapCodes"], [])

        metrics.initialize_log(self.log, self.registry, rotated_at + 200)
        self.append(self.event("studio", started=rotated_at + 300))
        self.assertEqual(self.run_collector(rotated_at + 5000)["downloadStarts"]["total"], 3)
        self.assertEqual(self.run_collector(rotated_at + 6000)["downloadStarts"]["total"], 3)

    def test_in_progress_gzip_does_not_poison_authoritative_raw_segment(self):
        self.append(self.event())
        self.assertEqual(self.run_collector()["downloadStarts"]["total"], 1)
        raw = self.root / "downloads.log.2"
        self.log.rename(raw)
        metrics.initialize_log(self.log, self.registry, self.now + 6000)
        self.append(self.event("studio", started=self.now + 6000), raw)
        shadow = self.root / "downloads.log.2.gz"
        complete = gzip.compress(raw.read_bytes())
        shadow.write_bytes(complete[:-3])

        during = self.run_collector(self.now + 7000)
        self.assertEqual(during["downloadStarts"]["total"], 2)
        self.assertEqual(during["diagnostics"]["gapCodes"], [])
        shadow.write_bytes(complete)
        raw.unlink()
        self.assertEqual(self.run_collector(self.now + 8000)["downloadStarts"]["total"], 2)
        shadow.unlink()
        self.assertEqual(self.run_collector(self.now + 9000)["downloadStarts"]["total"], 2)

    def test_rotation_during_one_scan_rolls_back_provisional_gap_and_cursor(self):
        self.append(self.event())
        self.assertEqual(self.run_collector()["downloadStarts"]["total"], 1)
        raw = self.root / "downloads.log.1"
        self.log.rename(raw)
        metrics.initialize_log(self.log, self.registry, self.now + 6000)
        self.append(self.event("studio", started=self.now + 6001))
        moved = self.root / "downloads.log.2"
        read = metrics.bounded_read

        def read_while_rotating(path, limit, compressed=False):
            if path == raw:
                raw.rename(moved)
                raw.write_bytes(b"")
            return read(path, limit, compressed)

        with patch.object(metrics, "bounded_read", side_effect=read_while_rotating):
            transient = self.run_collector(self.now + 7000)
        self.assertEqual(transient["diagnostics"]["gapCodes"], ["log-rotation-in-progress"])
        self.assertIsNone(transient["downloadStarts"]["total"])

        raw.unlink()
        recovered = self.run_collector(self.now + 8000)
        self.assertEqual(recovered["downloadStarts"]["total"], 2)
        self.assertEqual(recovered["diagnostics"]["gapCodes"], [])

    def test_compressed_unseen_generation_is_ingested(self):
        self.append(self.event())
        old=self.log.read_bytes(); self.log.unlink()
        with gzip.open(self.root/"downloads.log.1.gz","wb") as handle:handle.write(old)
        metrics.initialize_log(self.log,self.registry,self.now+6000)
        self.assertEqual(self.run_collector(self.now+10000)["downloadStarts"]["total"],1)

    def test_missing_entire_generation_is_gap_and_totals_null(self):
        self.log.unlink()
        metrics.initialize_log(self.log,self.registry,self.now+6000)
        result=self.run_collector(self.now+10000)
        self.assertEqual(result["downloadStarts"]["status"],"unavailable")
        self.assertIsNone(result["downloadStarts"]["total"])
        self.assertIn("missing-log-generation",result["diagnostics"]["gapCodes"])

    def test_unsealed_generation_lost_after_first_eof_is_gap(self):
        self.append(self.event())
        self.run_collector()
        self.log.unlink()
        metrics.initialize_log(self.log,self.registry,self.now+6000)
        result=self.run_collector(self.now+10000)
        self.assertIn("unsealed-log-generation-lost",result["diagnostics"]["gapCodes"])
        self.assertIsNone(result["downloadStarts"]["total"])

    def test_truncation_and_rewrite_cannot_reset_or_replay(self):
        self.append(self.event())
        self.run_collector()
        header=self.log.read_bytes().splitlines(keepends=True)[0]
        self.log.write_bytes(header)
        result=self.run_collector()
        self.assertIn("source-truncated-or-rewritten",result["diagnostics"]["gapCodes"])
        self.assertIsNone(result["downloadStarts"]["total"])
        self.append(self.event())
        self.assertIsNone(self.run_collector()["downloadStarts"]["total"])

    def test_sealed_partial_line_is_gap(self):
        self.append(self.event()[:-1])
        old=self.log.read_bytes();self.log.unlink()
        with gzip.open(self.root/"downloads.log.1.gz","wb") as handle:handle.write(old)
        metrics.initialize_log(self.log,self.registry,self.now+6000)
        result=self.run_collector(self.now+10000)
        self.assertIn("sealed-partial-event",result["diagnostics"]["gapCodes"])

    def test_unknown_artifact_fails_closed_without_recording_data(self):
        self.append(self.event("unknown-package"))
        result=self.run_collector()
        self.assertEqual(result["diagnostics"]["gapCodes"],["unclassified-package-role"])
        self.assertIsNone(result["downloadStarts"]["total"])

    def test_malformed_event_is_not_exposed_and_gap_is_persistent(self):
        marker=b"https://example.invalid/?token=SECRET&email=someone@example.com\n"
        self.append(marker)
        result=self.run_collector()
        self.assertIn("malformed-event",result["diagnostics"]["gapCodes"])
        self.assertNotIn("SECRET",json.dumps(result))
        self.assertIsNone(self.run_collector()["downloadStarts"]["total"])

    def test_inconsistent_status_range_class_fails_closed(self):
        self.append(self.event(status=206,kind="full200"))
        self.assertIn("invalid-range-class",self.run_collector()["diagnostics"]["gapCodes"])

    def test_missing_or_corrupt_database_never_reinitialized(self):
        self.db.unlink()
        self.assertIsNone(self.run_collector()["downloadStarts"]["total"])
        self.assertFalse(self.db.exists())
        self.db.write_bytes(b"not a database")
        self.assertIsNone(self.run_collector()["downloadStarts"]["total"])
        self.assertEqual(self.db.read_bytes(),b"not a database")

    def test_counter_cursor_transaction_rolls_back_together(self):
        self.append(self.event())
        with sqlite3.connect(self.db) as db:
            db.execute("CREATE TRIGGER fail_cursor BEFORE INSERT ON sources BEGIN SELECT RAISE(ABORT,'synthetic'); END")
        self.assertIsNone(self.run_collector()["downloadStarts"]["total"])
        with sqlite3.connect(self.db) as db:
            self.assertEqual(db.execute("SELECT total FROM counters WHERE app='booth' AND bucket='desktop'").fetchone()[0],0)
            self.assertEqual(db.execute("SELECT COUNT(*) FROM sources").fetchone()[0],0)
            db.execute("DROP TRIGGER fail_cursor")
        self.run_collector()
        self.run_collector()
        with sqlite3.connect(self.db) as db:
            self.assertEqual(db.execute("SELECT total FROM counters WHERE app='booth' AND bucket='desktop'").fetchone()[0],1)

    def test_tracking_start_is_immutable_and_database_init_is_explicit(self):
        first=metrics.start_tracking(self.registry,self.now+10000)
        self.assertEqual(first["trackingStartedAt"],metrics.iso(self.now+100))
        with self.assertRaisesRegex(metrics.MetricsError,"already-initialized"):metrics.initialize_database(self.db,self.registry)
        with self.assertRaises(metrics.MetricsError):metrics.initialize_log(self.log,self.registry)

    def test_even_explicit_initialization_after_counter_loss_is_rejected(self):
        self.db.unlink()
        with self.assertRaisesRegex(metrics.MetricsError,"already-initialized"):
            metrics.initialize_database(self.db,self.registry)
        self.assertFalse(self.db.exists())

    def test_duplicate_sequence_header_fails_closed(self):
        duplicate=self.root/"downloads.log.1"
        header=self.log.read_bytes().replace(self.log.read_bytes().split(b"\t")[3],b"f"*32)
        duplicate.write_bytes(header)
        self.assertIn("generation-sequence-reused",self.run_collector()["diagnostics"]["gapCodes"])

    def test_new_generation_registry_header_race_is_temporarily_unavailable(self):
        self.run_collector()
        registry=metrics.read_json(self.registry)
        registry.update(lastSequence=2,lastGenerationStartedAtEpochMs=self.now+6000)
        metrics.write_json(self.registry,registry)
        temporary=self.run_collector(self.now+7000)
        self.assertIsNone(temporary["downloadStarts"]["total"])
        self.assertEqual(temporary["diagnostics"]["gapCodes"],[])
        later=self.run_collector(self.now+70000)
        self.assertIn("missing-log-generation",later["diagnostics"]["gapCodes"])

    def test_empty_or_partial_new_header_does_not_permanently_poison_coverage(self):
        self.run_collector()
        self.log.rename(self.root/"downloads.log.1")
        registry=metrics.read_json(self.registry)
        registry.update(lastSequence=2,lastGenerationStartedAtEpochMs=self.now+6000)
        metrics.write_json(self.registry,registry)
        for partial in (b"",b"TPV-DOWNLOAD-LOG\t1\t2\t"):
            self.log.write_bytes(partial)
            result=self.run_collector(self.now+7000)
            self.assertIsNone(result["downloadStarts"]["total"])
            self.assertEqual(result["diagnostics"]["gapCodes"],[])
        self.log.write_bytes(f"TPV-DOWNLOAD-LOG\t1\t2\t{'e'*32}\t{self.now+6000}\n".encode())
        self.assertEqual(self.run_collector(self.now+8000)["downloadStarts"]["status"],"available")

    def test_empty_header_after_grace_is_permanent_gap(self):
        self.run_collector()
        self.log.rename(self.root/"downloads.log.1")
        registry=metrics.read_json(self.registry)
        registry.update(lastSequence=2,lastGenerationStartedAtEpochMs=self.now+6000)
        metrics.write_json(self.registry,registry)
        self.log.touch()
        created = (self.now + 6000) * 1_000_000
        os.utime(self.log, ns=(created, created))
        self.assertIn("missing-generation-header",self.run_collector(self.now+70000)["diagnostics"]["gapCodes"])

    def test_rotation_guard_waits_until_old_worker_descriptor_is_closed(self):
        old=self.root/"downloads.log.1"
        self.log.rename(old)
        with old.open("ab"):
            with self.assertRaisesRegex(metrics.MetricsError,"rotated-log-still-open"):
                metrics.rotation_guard(self.log)
        self.assertEqual(metrics.rotation_guard(self.log),{"rotationSafe":True})

    def test_export_and_database_modes_are_private(self):
        self.run_collector()
        self.assertEqual(self.db.stat().st_mode & 0o777,0o600)
        self.assertEqual(self.export.stat().st_mode & 0o777,0o640)


class ManifestCatalogTest(unittest.TestCase):
    def test_exact_roles_and_exclusions(self):
        roles={
            "Proper-Karaoke-Booth-0.10.27-windows-x64-setup.exe":"desktop",
            "Proper-Karaoke-Booth-0.10.27-win-x64.zip":"desktop",
            "Proper-Karaoke-Booth-0.10.27-linux-x86_64.AppImage":"desktop",
            "Proper-Karaoke-Booth-0.10.27-linux-amd64.deb":"desktop",
            "Proper-Karaoke-Booth-0.10.27-mac-arm64.pkg":"desktop",
            "Proper-Karaoke-Booth-0.10.27-ios-simulator.zip":"mobile-development",
            "Proper-Karaoke-Booth-0.10.27-android-debug.apk":"mobile-development",
            "Proper-Karaoke-Booth-0.10.27-android-unsigned.aab":"mobile-development",
            "Proper-Karaoke-Booth-0.10.27-windows-x64-setup.exe.blockmap":None,
            "source.zip":None,"RELEASE_NOTES.md":None,"SHA256SUMS.txt":None,
            "TPV_Karaoke_Product_Specification_Current.docx":None,
            "../Proper-Karaoke-Booth-0.10.27-win-x64.zip":None,
        }
        for name,role in roles.items():self.assertEqual(metrics.artifact_role("booth","0.10.27",name),role,name)
        self.assertEqual(metrics.artifact_role("studio","0.14.2","tpv-karaoke-studio-0.14.2-macos-arm64.zip"),"desktop")

    def test_both_manifest_shapes_and_catalog_retained_after_prune(self):
        with tempfile.TemporaryDirectory() as value:
            root=Path(value); paths={app:root/app for app in ("booth","studio")}
            for path in paths.values():path.mkdir()
            for app,version,name in [("booth","0.10.27","Proper-Karaoke-Booth-0.10.27-linux-amd64.deb"),("studio","0.8.0","tpv-karaoke-studio-0.8.0-macos-arm64.zip")]:
                directory=paths[app]/("v"+version);directory.mkdir();(directory/name).write_bytes(b"package")
                entry={"file" if app=="booth" else "name":name,"bytes":7,"sha256":hashlib.sha256(b"package").hexdigest()}
                metrics.write_json(directory/"release-manifest.json",{"version":version,"artifacts" if app=="booth" else "assets":[entry]})
            catalog,route_map=root/"catalog.json",root/"artifacts.map"
            self.assertEqual(metrics.build_catalog(paths,catalog,route_map)["knownArtifacts"],2)
            before=metrics.read_json(catalog)
            for path in paths["booth"].glob("v*/*.deb"):path.unlink()
            self.assertEqual(metrics.build_catalog(paths,catalog,route_map)["knownArtifacts"],2)
            self.assertEqual(metrics.read_json(catalog),before)
            self.assertNotIn("latest",route_map.read_text())


if __name__ == "__main__":unittest.main()
