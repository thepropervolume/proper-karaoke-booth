"""Real logrotate in private /tmp fixtures; never controls installed services."""
import ast
import hashlib
import json
import os
from pathlib import Path
import re
import shlex
import sqlite3
import subprocess
import tempfile
import time
import unittest

import download_metrics as metrics


@unittest.skipUnless(os.geteuid()==0 and Path('/usr/sbin/logrotate').is_file(),"isolated logrotate fixture requires root")
class RealLogrotateTest(unittest.TestCase):
    def setUp(self):
        self.temporary=tempfile.TemporaryDirectory(prefix="tpv-admin-download-qa-rotation-")
        self.addCleanup(self.temporary.cleanup)
        self.root=Path(self.temporary.name)
        self.log=self.root/'downloads.log'
        self.registry=self.root/'generation.json'
        self.db=self.root/'counts.sqlite3'
        self.export=self.root/'downloads.json'
        self.old=metrics.epoch_ms()-86_400_000
        metrics.initialize_log(self.log,self.registry,self.old)
        metrics.start_tracking(self.registry,self.old+100)
        metrics.initialize_database(self.db,self.registry)
        with self.log.open('ab') as handle:
            handle.write(f'v1\t{self.old+200}\tbooth-desktop\t200\t1\tfull200\n'.encode())
        self.assertEqual(self.collect()['downloadStarts']['total'],1)
        self.initial_metadata,self.initial_schema,self.initial_sources=self.database_state()
        self.initial_modes={path:path.stat().st_mode & 0o777 for path in (self.root,self.db,self.registry,self.log)}
        source=Path(__file__).resolve().parent
        postrotate=self.root/'postrotate.py'
        postrotate.write_text(f'''import sys,json
from pathlib import Path
sys.path.insert(0,{str(source)!r})
import download_metrics as m
root=Path({str(self.root)!r});log=root/'downloads.log';registry=root/'generation.json';db=root/'counts.sqlite3';export=root/'downloads.json'
before_registry=m.read_json(registry)
assert log.read_bytes()==b''
pending=m.collect_once(db,registry,log,export)
assert pending['downloadStarts']['total'] is None,pending
assert pending['diagnostics']['gapCodes']==[],pending
assert m.read_json(registry)==before_registry
(root/('pending-'+str(before_registry['lastSequence'])+'.json')).write_text(json.dumps(pending))
m.initialize_log(log,registry)
started=m.epoch_ms()
with log.open('ab') as handle:handle.write(f'v1\\t{{started}}\\tstudio-desktop\\t200\\t1\\tfull200\\n'.encode())
ready=m.collect_once(db,registry,log,export)
assert ready['downloadStarts']['status']=='available',ready
assert ready['diagnostics']['gapCodes']==[],ready
''')
        original=(source/'logrotate-download-events.conf').read_text()
        command='/usr/bin/python3 /opt/tpv-admin-metrics/download_metrics.py log-init --log /var/log/tpv-admin-downloads/downloads.log --registry /var/lib/tpv-admin-download-source/generation.json && /usr/bin/systemctl reload apache2'
        self.assertEqual(original.count(command),1)
        config = original.replace(command, f'/usr/bin/python3 {shlex.quote(str(postrotate))}')
        config = config.replace('/var/log/tpv-admin-downloads/downloads.log', shlex.quote(str(self.log)))
        config = config.replace('/opt/tpv-admin-metrics/download_metrics.py', shlex.quote(str(source / 'download_metrics.py')))
        config = config.replace('create 0640 root tpv-admin-metrics', 'create 0640 root root').replace('rotate 14', 'rotate 3')
        self.assertNotIn('systemctl', config)
        self.assertNotIn('/var/log/tpv-admin-downloads', config)
        self.assertNotIn('/opt/tpv-admin-metrics', config)
        self.config=self.root/'logrotate.conf';self.config.write_text(config)

    def collect(self):
        return metrics.collect_once(self.db,self.registry,self.log,self.export)

    def database_state(self):
        db=sqlite3.connect(self.db)
        try:
            metadata=dict(db.execute('SELECT key,value FROM metadata'))
            schema=db.execute("SELECT name,type,sql FROM sqlite_master ORDER BY name").fetchall()
            sources=db.execute('SELECT id,sequence,cursor,prefix_hash,sealed FROM sources ORDER BY sequence').fetchall()
            return metadata,schema,sources
        finally:db.close()

    def rotate(self):
        return subprocess.run(['/usr/sbin/logrotate','--verbose','--force','--state',str(self.root/'logrotate.state'),str(self.config)],capture_output=True,text=True,timeout=10)

    def test_actual_rename_create_postrotate_compress_and_retention(self):
        for iteration in range(1,6):
            result=self.rotate()
            self.assertEqual(result.returncode,0,result.stderr+result.stdout)
            snapshot=self.collect()
            self.assertEqual(snapshot['downloadStarts']['total'],iteration+1,snapshot)
            self.assertEqual(snapshot['diagnostics']['gapCodes'],[])
            self.assertEqual(self.collect()['downloadStarts']['total'],iteration+1)
            registry=metrics.read_json(self.registry)
            self.assertEqual(registry['lastSequence'],iteration+1)
            self.assertEqual(registry['trackingStartedAtEpochMs'],self.old+100)
        metadata,schema,sources=self.database_state()
        self.assertEqual(metadata['databaseIdentity'],self.initial_metadata['databaseIdentity'])
        self.assertEqual(metadata['trackingStartedAtEpochMs'],self.initial_metadata['trackingStartedAtEpochMs'])
        self.assertEqual(schema,self.initial_schema)
        self.assertEqual(len(sources),6)
        self.assertEqual(sources[0][:4],self.initial_sources[0][:4])
        self.assertEqual(sources[0][4],1)  # Compressed and pruned, with durable source cursor retained.
        for path,mode in self.initial_modes.items():self.assertEqual(path.stat().st_mode & 0o777,mode)
        self.assertEqual(len(list(self.root.glob('pending-*.json'))),5)
        self.assertLessEqual(len(list(self.root.glob('downloads.log.[0-9]*'))),3)

    def test_firstaction_guard_blocks_open_old_worker_file_before_compression(self):
        config=self.config.read_text()
        self.assertEqual(config.count('    firstaction\n'),1)
        self.assertNotIn('    prerotate\n',config)
        self.assertEqual(self.rotate().returncode,0)
        registry_before=metrics.read_json(self.registry)
        current_inode=self.log.stat().st_ino
        with (self.root/'downloads.log.1').open('ab'):
            with self.assertRaisesRegex(metrics.MetricsError,'rotated-log-still-open'):
                metrics.rotation_guard(self.log)
            refused=self.rotate()
        self.assertNotEqual(refused.returncode,0,refused.stdout+refused.stderr)
        self.assertEqual(metrics.read_json(self.registry),registry_before)
        self.assertEqual(self.log.stat().st_ino,current_inode)
        self.assertEqual(self.collect()['downloadStarts']['total'],2)
        self.assertEqual(self.rotate().returncode,0)
        self.assertEqual(self.collect()['downloadStarts']['total'],3)

    def test_existing_prerotate_guard_is_too_late_for_archive_compression(self):
        version=subprocess.check_output(['/usr/sbin/logrotate','--version'],text=True).splitlines()[0]
        if not re.search(r'\b3\.21\.',version):
            self.skipTest('Negative control targets deployed logrotate3.21; firstaction is asserted on every version')
        config=self.config.read_text()
        self.assertEqual(config.count('    firstaction\n'),1)
        self.config.write_text(config.replace('    firstaction\n','    prerotate\n'))
        self.assertEqual(self.rotate().returncode,0)
        with (self.root/'downloads.log.1').open('ab') as old_worker:
            with self.assertRaisesRegex(metrics.MetricsError,'rotated-log-still-open'):
                metrics.rotation_guard(self.log)
            result=self.rotate()
            self.assertEqual(result.returncode,0,result.stderr)
            self.assertLess(result.stderr.index('compressing log'),result.stderr.index('running prerotate script'))
            self.assertEqual(os.fstat(old_worker.fileno()).st_nlink,0)

    def test_installed_stanza_uses_firstaction_and_matches_canonical_source_pin(self):
        source=Path(__file__).resolve().parent
        stanza=(source/'logrotate-download-events.conf').read_text()
        self.assertEqual(stanza.count('    firstaction\n'),1)
        self.assertNotIn('    prerotate\n',stanza)
        tree=ast.parse((source.parent/'service/deploy_downloads.py').read_text())
        assignment=next(node for node in tree.body if isinstance(node,ast.Assign) and any(isinstance(target,ast.Name) and target.id=='SOURCE_PINS' for target in node.targets))
        pins=ast.literal_eval(assignment.value)
        digest=hashlib.sha256(stanza.replace('\r\n','\n').encode()).hexdigest()
        self.assertEqual(pins['downloads/logrotate-download-events.conf'],digest)


if __name__=='__main__':unittest.main()
