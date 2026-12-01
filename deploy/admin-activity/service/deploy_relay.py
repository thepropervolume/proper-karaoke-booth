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
BACKUPS = Path('/var/backups/tpv-admin-activity')
BASE_SHA = 'df732589be67c04e4f07694b77c513e7796b55d69b75e103c92addda6e9c2ebd'
NEXT_SHA = '31b6257208d026ac512403791e8aa603ca66dd0857a4ba38f436b4d4162d8b4e'
CONFIG = b'''[Service]
Environment=TPV_QUEUE_LOCAL_PRESENCE=yes
LoadCredential=relay-admin-token:/etc/tpv-admin-activity/relay-admin-token
SetCredential=relay-admin-token:unavailable
ExecStart=
'''
NODE = Path('/opt/tpv-queue-relay/node')

# The pinned .25 runtime rejects incomplete reader configuration. Give it both
# variables only after the optional private credential has been safely copied.
RELAY_LAUNCHER = r"""
import os, re, sys, tempfile
from pathlib import Path

destination, node, bundle = map(Path, sys.argv[1:])
env = os.environ.copy()
env.pop('TPV_QUEUE_ADMIN_ACTIVITY_PORT', None)
env.pop('TPV_QUEUE_ADMIN_ACTIVITY_TOKEN_FILE', None)

try:
    credentials = env.get('CREDENTIALS_DIRECTORY')
    if not credentials:
        raise ValueError()
    with (Path(credentials) / 'relay-admin-token').open('rb') as stream:
        data = stream.read(46)
    if not re.fullmatch(rb'[A-Za-z0-9_-]{43}(?:\r?\n)?', data):
        raise ValueError()
    fd, name = tempfile.mkstemp(prefix='.relay-reader-', dir=destination.parent)
    try:
        with os.fdopen(fd, 'wb') as stream:
            os.fchmod(stream.fileno(), 0o400)
            stream.write(data)
        os.replace(name, destination)
    finally:
        Path(name).unlink(missing_ok=True)
    env['TPV_QUEUE_ADMIN_ACTIVITY_PORT'] = '8774'
    env['TPV_QUEUE_ADMIN_ACTIVITY_TOKEN_FILE'] = str(destination)
except (OSError, ValueError):
    print('Optional admin activity listener disabled: reader credential unavailable.', file=sys.stderr)

os.execve(node, [str(node), str(bundle)], env)
"""
CONFIG += (f'ExecStart=/usr/bin/python3 -c {json.dumps(RELAY_LAUNCHER)} '
           f'/run/tpv-queue-relay/relay-admin-token {NODE} {BUNDLE}\n').encode()


def cmd(*args):
    return subprocess.run(args, check=True, capture_output=True, text=True).stdout.strip()


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def require(condition, message):
    if not condition:
        raise RuntimeError(message)


def leases():
    return int(cmd('mysql', '--batch', '--skip-column-names', '-e',
        'SELECT COUNT(*) FROM tpv_queue_relay.relay_leases WHERE active=1 AND expires_at>CAST(UNIX_TIMESTAMP(CURRENT_TIMESTAMP(3))*1000 AS UNSIGNED);'))


def stage(path, data, uid, gid, mode):
    fd, temporary = tempfile.mkstemp(prefix='.tpv-activity-', dir=path.parent)
    temporary = Path(temporary)
    try:
        with os.fdopen(fd, 'wb') as stream:
            os.fchown(stream.fileno(), uid, gid)
            os.fchmod(stream.fileno(), mode)
            stream.write(data)
            stream.flush()
            os.fsync(stream.fileno())
    except BaseException:
        temporary.unlink(missing_ok=True)
        raise
    return temporary


def main():
    require(os.geteuid() == 0, 'Root is required')
    require(sha(BUNDLE) == BASE_SHA and sha(CANDIDATE) == NEXT_SHA, 'Bundle changed concurrently')
    require(not os.path.lexists(DROPIN), 'An activity drop-in already exists')
    require(leases() == 0, 'Active leases exist: quiet rollout required, no changes made')
    cmd(str(NODE), '--check', str(CANDIDATE))
    backup = BACKUPS / ('relay-' + datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%SZ'))
    backup.mkdir(mode=0o700)
    shutil.copyfile(BUNDLE, backup / BUNDLE.name); os.chmod(backup / BUNDLE.name, 0o600)
    before_pid = cmd('systemctl', 'show', 'tpv-queue-relay.service', '--property=MainPID', '--value')
    schema_count = cmd('mysql', '--batch', '--skip-column-names', '-e',
        "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema='tpv_queue_relay';")
    require(schema_count == '4', 'Unexpected relay database schema')
    info, original = BUNDLE.stat(), BUNDLE.read_bytes()
    candidate = CANDIDATE.read_bytes()
    require(hashlib.sha256(original).hexdigest() == BASE_SHA and hashlib.sha256(candidate).hexdigest() == NEXT_SHA,
            'Bundle changed concurrently')
    owner = (info.st_uid, info.st_gid, stat.S_IMODE(info.st_mode))
    staged = []
    bundle_installed = dropin_installed = restart_attempted = False
    try:
        # Prepare and sync every file, including the rollback copy, before
        # exposing either live path. A hard link refuses an existing drop-in.
        staged.append(stage(BUNDLE, original, *owner))
        staged.append(stage(BUNDLE, candidate, *owner))
        staged.append(stage(DROPIN, CONFIG, 0, 0, 0o644))
        require(sha(BUNDLE) == BASE_SHA, 'Bundle changed concurrently')
        os.replace(staged[1], BUNDLE)
        bundle_installed = True
        os.link(staged[2], DROPIN)
        dropin_installed = True
        cmd('systemctl', 'daemon-reload')
        cmd('systemd-analyze', 'verify', '/etc/systemd/system/tpv-queue-relay.service')
        require(leases() == 0, 'A host opened during preparation: abort before restart')
        restart_attempted = True
        cmd('systemctl', 'restart', 'tpv-queue-relay.service')
        print(json.dumps({'phase':'quiescent-restart','activeUnexpiredLeases':0}), flush=True)
        token = Path('/etc/tpv-admin-activity/relay-admin-token').read_text().strip()
        deadline = time.monotonic() + 20
        while True:
            try:
                request = urllib.request.Request('http://127.0.0.1:8766/healthz', headers={
                    'Host':'queue.thepropervolume.com', 'X-TPV-Client-IP':'127.0.0.1'})
                with urllib.request.urlopen(request, timeout=3) as response:
                    require(response.status == 200, 'Relay health check failed')
                    health = json.load(response)
                    require(health['version'] == '0.10.25', 'Unexpected relay runtime version')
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
                if version == 'v2':
                    require(data['localReportingEnabled'] is True, 'Local presence did not enable')
                checks.append({'version':version,'authenticatedPrivateProjectionValidated':True})
        require(cmd('mysql','--batch','--skip-column-names','-e',"SELECT COUNT(*) FROM information_schema.tables WHERE table_schema='tpv_queue_relay';") == schema_count,
                'Relay database schema changed')
    except BaseException:
        try:
            if bundle_installed:
                os.replace(staged[0], BUNDLE)
        finally:
            if dropin_installed:
                DROPIN.unlink()
                cmd('systemctl', 'daemon-reload')
        # Startup deactivates leases. Never restart rollback over new hosts.
        if restart_attempted and leases() == 0:
            cmd('systemctl','restart','tpv-queue-relay.service')
        raise
    finally:
        for path in staged:
            path.unlink(missing_ok=True)
    receipt = {'verifiedUtc':datetime.now(timezone.utc).isoformat().replace('+00:00','Z'),
        'status':'deployed','backup':str(backup),'previousBundleSha256':BASE_SHA,'bundleSha256':NEXT_SHA,
        'sourceBase':'100a3abcb978d7f74857cb3cd763eb71d0cf9511','productionPatchCommit':'d395a1ea0ff84fc2992b9147b6e989434b8684d2',
        'reportedRuntimeVersion':'0.10.25','activeUnexpiredLeasesBeforeRestart':0,'relayDatabaseObjectCountUnchanged':4,
        'pidBefore':before_pid,'pidAfter':cmd('systemctl','show','tpv-queue-relay.service','--property=MainPID','--value'),
        'privateProjectionChecks':checks,'localPresenceEnabled':True,'personalSessionDataWrittenToReceipt':False}
    (ROOT / 'relay-deployment.json').write_text(json.dumps(receipt,indent=2)+'\n')
    print(json.dumps(receipt),flush=True)


if __name__ == '__main__': main()
