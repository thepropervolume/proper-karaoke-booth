#!/usr/bin/env python3
"""Narrow .25 relay rollout, requiring zero active unexpired leases."""
import hashlib
import importlib.util
import json
import os
import shutil
import stat
import subprocess
import tempfile
import time
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
BUNDLE = Path('/opt/tpv-queue-relay/queue-relay.cjs')
CANDIDATE = ROOT / 'relay-production-01025/release/queue-relay-admin-activity.cjs'
DROPIN = Path('/etc/systemd/system/tpv-queue-relay.service.d/60-admin-activity.conf')
BASE_SHA = 'df732589be67c04e4f07694b77c513e7796b55d69b75e103c92addda6e9c2ebd'
NEXT_SHA = '31b6257208d026ac512403791e8aa603ca66dd0857a4ba38f436b4d4162d8b4e'
CONFIG = b'''[Service]
Environment=TPV_QUEUE_ADMIN_ACTIVITY_PORT=8774
Environment=TPV_QUEUE_ADMIN_ACTIVITY_TOKEN_FILE=/run/tpv-queue-relay/relay-admin-token
Environment=TPV_QUEUE_LOCAL_PRESENCE=yes
LoadCredential=relay-admin-token:/etc/tpv-admin-activity/relay-admin-token
ExecStartPre=/usr/bin/install -m0400 %d/relay-admin-token /run/tpv-queue-relay/relay-admin-token
'''


def cmd(*args):
    return subprocess.run(args, check=True, capture_output=True, text=True).stdout.strip()


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def leases():
    return int(cmd('mysql', '--batch', '--skip-column-names', '-e',
        'SELECT COUNT(*) FROM tpv_queue_relay.relay_leases WHERE active=1 AND expires_at>CAST(UNIX_TIMESTAMP(CURRENT_TIMESTAMP(3))*1000 AS UNSIGNED);'))


def replace(path, data, info):
    fd, temporary = tempfile.mkstemp(prefix='.tpv-activity-', dir=path.parent)
    try:
        with os.fdopen(fd, 'wb') as stream:
            os.fchown(stream.fileno(), info.st_uid, info.st_gid)
            os.fchmod(stream.fileno(), stat.S_IMODE(info.st_mode))
            stream.write(data); stream.flush(); os.fsync(stream.fileno())
        os.replace(temporary, path)
    finally:
        if os.path.exists(temporary): os.unlink(temporary)


def main():
    assert os.geteuid() == 0
    assert sha(BUNDLE) == BASE_SHA and sha(CANDIDATE) == NEXT_SHA, 'Bundle changed concurrently'
    assert not DROPIN.exists(), 'An activity drop-in already exists'
    assert leases() == 0, 'Active leases exist: quiet rollout required, no changes made'
    cmd('/opt/tpv-queue-relay/node', '--check', str(CANDIDATE))
    backup = Path('/var/backups/tpv-admin-activity') / ('relay-' + datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%SZ'))
    backup.mkdir(mode=0o700)
    shutil.copyfile(BUNDLE, backup / BUNDLE.name); os.chmod(backup / BUNDLE.name, 0o600)
    before_pid = cmd('systemctl', 'show', 'tpv-queue-relay.service', '--property=MainPID', '--value')
    schema_count = cmd('mysql', '--batch', '--skip-column-names', '-e',
        "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema='tpv_queue_relay';")
    assert schema_count == '4'
    info, original = BUNDLE.stat(), BUNDLE.read_bytes()
    replace(BUNDLE, CANDIDATE.read_bytes(), info)
    DROPIN.write_bytes(CONFIG); os.chmod(DROPIN, 0o644)
    try:
        cmd('systemctl', 'daemon-reload')
        cmd('systemd-analyze', 'verify', '/etc/systemd/system/tpv-queue-relay.service')
        assert leases() == 0, 'A host opened during preparation: abort before restart'
    except BaseException:
        replace(BUNDLE, original, info); DROPIN.unlink(); cmd('systemctl', 'daemon-reload')
        raise
    print(json.dumps({'phase':'quiescent-restart','activeUnexpiredLeases':0}), flush=True)
    try:
        cmd('systemctl', 'restart', 'tpv-queue-relay.service')
        token = Path('/etc/tpv-admin-activity/relay-admin-token').read_text().strip()
        deadline = time.monotonic() + 20
        while True:
            try:
                request = urllib.request.Request('http://127.0.0.1:8766/healthz', headers={
                    'Host':'queue.thepropervolume.com', 'X-TPV-Client-IP':'127.0.0.1'})
                with urllib.request.urlopen(request, timeout=3) as response:
                    assert response.status == 200
                    health = json.load(response)
                    assert health['version'] == '0.10.25'
                break
            except Exception:
                if time.monotonic() > deadline: raise
                time.sleep(0.5)
        spec = importlib.util.spec_from_file_location('activity_bridge', ROOT / 'service/activity_bridge.py')
        bridge = importlib.util.module_from_spec(spec); spec.loader.exec_module(bridge)
        checks = []
        for version, projector in [('v1',bridge.project_sessions),('v2',bridge.project_sessions_v2)]:
            request = urllib.request.Request(f'http://127.0.0.1:8774/{version}/admin/booth/sessions', headers={'Authorization':'Bearer '+token})
            with urllib.request.urlopen(request, timeout=3) as response:
                data = projector(json.load(response), time.time())
                if version == 'v2': assert data['localReportingEnabled'] is True
                checks.append({'version':version,'authenticatedPrivateProjectionValidated':True})
        assert cmd('mysql','--batch','--skip-column-names','-e',"SELECT COUNT(*) FROM information_schema.tables WHERE table_schema='tpv_queue_relay';") == schema_count
    except BaseException:
        replace(BUNDLE, original, info); DROPIN.unlink(); cmd('systemctl','daemon-reload')
        # Startup deactivates leases. Never restart rollback over new hosts.
        if leases() == 0: cmd('systemctl','restart','tpv-queue-relay.service')
        raise
    receipt = {'verifiedUtc':datetime.now(timezone.utc).isoformat().replace('+00:00','Z'),
        'status':'deployed','backup':str(backup),'previousBundleSha256':BASE_SHA,'bundleSha256':NEXT_SHA,
        'sourceBase':'100a3abcb978d7f74857cb3cd763eb71d0cf9511','productionPatchCommit':'d395a1ea0ff84fc2992b9147b6e989434b8684d2',
        'reportedRuntimeVersion':'0.10.25','activeUnexpiredLeasesBeforeRestart':0,'relayDatabaseObjectCountUnchanged':4,
        'pidBefore':before_pid,'pidAfter':cmd('systemctl','show','tpv-queue-relay.service','--property=MainPID','--value'),
        'privateProjectionChecks':checks,'localPresenceEnabled':True,'personalSessionDataWrittenToReceipt':False}
    (ROOT / 'relay-deployment.json').write_text(json.dumps(receipt,indent=2)+'\n')
    print(json.dumps(receipt),flush=True)


if __name__ == '__main__': main()
