#!/usr/bin/env python3
"""One-time guarded Linode installation; never resets existing metric state."""
import hashlib
import importlib.util
import json
import os
import pwd
import shutil
import stat
import subprocess
import tempfile
import time
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
STATE = ROOT / "download-deployment.json"
APPS = Path('/etc/apache2/sites-available/000-tpv-karaoke-catalog.conf')
RELEASE = Path('/etc/apache2/sites-available/020-tpv-booth-release.conf')
REGISTRY = Path('/var/lib/tpv-admin-download-source/generation.json')
LOG = Path('/var/log/tpv-admin-downloads/downloads.log')
DB = Path('/var/lib/tpv-admin-metrics/downloads.sqlite3')
SOURCE_PINS = {
    'downloads/download_metrics.py': 'd91857817915dc802bd7599a4b381dbe0d273413e092746484da4d64ddb0bf16',
    'downloads/apache-download-events.conf': 'b44817791ae81a75f492b17e9cc2e57984754bbaf16908f6738b2eb5fe27dd82',
    'downloads/logrotate-download-events.conf': '5e5fb8c9dedc4d0983fb6120c42f655284ea12275f4f674c4b3a47097bed5989',
    'downloads/tpv-admin-download-collector.service': 'b7f29a26f730d85c2421dd95182810f131989c8a4a805b58840127fefe15a35c',
    'service/tpv-admin-activity-proxy.conf': '9e95f3383dc21e5150b7f47a7c99a681db3b93a64901178f98eb778a544dc496',
}


def command(*args):
    return subprocess.run(args, check=True, text=True, capture_output=True).stdout.strip()


def require(condition, message):
    if not condition:
        raise RuntimeError(message)


def phase(name):
    print(json.dumps({'phase': name}), flush=True)


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def atomic_replace(path, data):
    info = path.stat()
    fd, temp = tempfile.mkstemp(prefix='.tpv-metrics-', dir=path.parent)
    try:
        with os.fdopen(fd, 'wb') as stream:
            os.fchown(stream.fileno(), info.st_uid, info.st_gid)
            os.fchmod(stream.fileno(), stat.S_IMODE(info.st_mode))
            stream.write(data)
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(temp, path)
    finally:
        if os.path.exists(temp):
            os.unlink(temp)


def process_identity(pid):
    try:
        return Path(f'/proc/{pid}/stat').read_text().rsplit(')', 1)[1].split()[19]
    except FileNotFoundError:
        return None


def main():
    require(os.geteuid() == 0, 'Run the guarded installation as root.')
    require(not os.path.lexists(STATE), 'Installation receipt exists. Inspect it before retrying.')
    require(not any(os.path.lexists(path) for path in (REGISTRY, LOG, DB)), 'Existing tracking state must never be reinitialized.')
    for name, expected in SOURCE_PINS.items():
        require(sha(ROOT / name) == expected, f'Source changed: {name}')
    account = pwd.getpwnam('tpv-admin-metrics')
    files = [
        (ROOT / 'downloads/download_metrics.py', Path('/opt/tpv-admin-metrics/download_metrics.py')),
        (ROOT / 'downloads/apache-download-events.conf', Path('/etc/apache2/tpv-admin-download-events.conf')),
        (ROOT / 'downloads/logrotate-download-events.conf', Path('/etc/logrotate.d/tpv-admin-downloads')),
        (ROOT / 'downloads/tpv-admin-download-collector.service', Path('/etc/systemd/system/tpv-admin-download-collector.service')),
        (ROOT / 'service/tpv-admin-activity-proxy.conf', Path('/etc/apache2/tpv-admin-activity-proxy.conf')),
    ]
    require(not any(os.path.lexists(target) for _, target in files), 'An installation target already exists.')
    command('apache2ctl', '-t')
    for directory in ['/var/lib/tpv-admin-download-source', '/var/log/tpv-admin-downloads']:
        os.chown(directory, 0, account.pw_gid)
        os.chmod(directory, 0o2750)
    originals = {path: path.read_bytes() for path in [APPS, RELEASE]}
    stamp = datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%SZ')
    backup = Path('/var/backups/tpv-admin-activity') / stamp
    backup.mkdir(parents=True, mode=0o700)
    os.chmod(backup.parent, 0o700)
    for path, data in originals.items():
        target = backup / path.name
        target.write_bytes(data)
        os.chmod(target, 0o600)
    for source, target in files:
        shutil.copyfile(source, target)
        os.chmod(target, 0o644)
    spec = importlib.util.spec_from_file_location('download_metrics', ROOT / 'downloads/download_metrics.py')
    metrics = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(metrics)
    metrics.initialize_log(LOG, REGISTRY)
    os.chown(LOG, 0, account.pw_gid)
    command('systemd-analyze', 'verify', '/etc/systemd/system/tpv-admin-download-collector.service', '/etc/systemd/system/tpv-admin-activity.service')
    candidates = {}
    for path, original in originals.items():
        require(path.read_bytes() == original, 'Apache config changed concurrently.')
        newline = b'\r\n' if b'\r\n' in original else b'\n'
        if path == RELEASE:
            anchor = b'    Include /etc/apache2/tpv-desktop-updates.conf'
            require(original.count(anchor) == 1, 'Expected one desktop updater include.')
            candidate = original.replace(anchor, anchor + newline + b'    Include /etc/apache2/tpv-admin-download-events.conf', 1)
        else:
            anchor = b'    ErrorLog /dev/null'
            start, end = original.rsplit(anchor, 1)
            candidate = start + b'    Include /etc/apache2/tpv-admin-activity-proxy.conf' + newline + anchor + end
        candidates[path] = candidate
    patched = []
    try:
        for path, candidate in candidates.items():
            require(path.read_bytes() == originals[path], 'Apache config changed concurrently.')
            atomic_replace(path, candidate)
            patched.append(path)
        command('apache2ctl', '-t')
    except BaseException:
        for path in reversed(patched):
            if path.read_bytes() == candidates[path]:
                atomic_replace(path, originals[path])
            else:
                phase('apache-changed-after-staging')
        raise
    parent = int(command('systemctl', 'show', 'apache2.service', '--property=MainPID', '--value'))
    old = {int(pid): process_identity(int(pid)) for pid in Path(f'/proc/{parent}/task/{parent}/children').read_text().split()}
    old = {pid: identity for pid, identity in old.items() if identity is not None}
    relay_pid = command('systemctl', 'show', 'tpv-queue-relay.service', '--property=MainPID', '--value')
    receipt = {'phase': 'apache-staged', 'backup': str(backup), 'apacheParentPid': parent, 'relayPidBefore': relay_pid,
               'apacheFiles': {str(path): {'beforeSha256': hashlib.sha256(data).hexdigest(), 'afterSha256': sha(path)} for path, data in originals.items()}}
    STATE.write_text(json.dumps(receipt, indent=2) + '\n')
    command('systemctl', 'daemon-reload')
    phase('apache-graceful-reload')
    command('systemctl', 'reload', 'apache2.service')
    deadline = time.monotonic() + 40
    while any(process_identity(pid) == identity for pid, identity in old.items()):
        if time.monotonic() >= deadline:
            raise RuntimeError('Old Apache workers remain: tracking NOT started; inspect receipt before resuming')
        time.sleep(0.25)
    with urllib.request.urlopen('https://release.thepropervolume.com/booth/', timeout=5) as response:
        require(response.status == 200, 'Public downloads did not pass the health check.')
    phase('tracking-cutover')
    receipt.update(metrics.start_tracking(REGISTRY))
    receipt['phase'] = 'tracking-started'
    STATE.write_text(json.dumps(receipt, indent=2) + '\n')
    metrics.initialize_database(DB, REGISTRY)
    for path in DB.parent.glob(DB.name + '*'):
        os.chown(path, account.pw_uid, account.pw_gid)
        os.chmod(path, 0o600)
    receipt['phase'] = 'counter-initialized'
    STATE.write_text(json.dumps(receipt, indent=2) + '\n')
    command('systemctl', 'enable', '--now', 'tpv-admin-download-collector.service', 'tpv-admin-activity.service')
    receipt.update(phase='deployed', installedHashes={str(target): sha(target) for _, target in files},
                   servicesStarted=['tpv-admin-download-collector.service', 'tpv-admin-activity.service'])
    require(command('systemctl', 'show', 'tpv-queue-relay.service', '--property=MainPID', '--value') == relay_pid, 'Relay restarted during deployment.')
    require(command('systemctl', 'show', 'apache2.service', '--property=MainPID', '--value') == str(parent), 'Apache parent restarted during deployment.')
    STATE.write_text(json.dumps(receipt, indent=2) + '\n')
    print(json.dumps({'phase': 'deployed', 'trackingStartedAt': receipt['trackingStartedAt'], 'relayUnchanged': True, 'apacheParentUnchanged': True}), flush=True)


if __name__ == '__main__':
    main()
