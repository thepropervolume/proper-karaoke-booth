#!/usr/bin/env python3
"""Disposable local reporter: no queue room, metadata, durable identity or log secrets."""
import argparse
import importlib.util
import json
import os
import re
import secrets
import stat
import time
import urllib.error
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('bridge', ROOT / 'service/activity_bridge.py')
bridge = importlib.util.module_from_spec(spec); spec.loader.exec_module(bridge)


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs): return None


http = urllib.request.build_opener(NoRedirect())


def public(action, payload, writer=None, origin=None):
    headers = {'User-Agent':'KaraBooth/0.10.28', 'Content-Type':'application/json'}
    if writer is not None: headers['Authorization']='Bearer '+writer
    if origin is not None: headers['Origin']=origin
    request=urllib.request.Request('https://queue.thepropervolume.com/v1/presence/'+action,
        data=json.dumps(payload,separators=(',',':')).encode(),headers=headers,method='POST')
    try: response=http.open(request,timeout=3)
    except urllib.error.HTTPError as error: response=error
    with response:
        kind = response.headers.get_content_type()
        data = response.read(1025)
        return response.status, json.loads(data) if kind == 'application/json' and len(data) <= 1024 else None


def snapshot(internal, version=2):
    request=urllib.request.Request(f'http://127.0.0.1:8774/v{version}/admin/booth/sessions',
        headers={'Authorization':'Bearer '+internal})
    with http.open(request,timeout=3) as response:
        return (bridge.project_sessions_v2 if version==2 else bridge.project_sessions)(json.load(response),time.time())


def read_owner_only_token(path):
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    try:
        info = os.fstat(fd)
        if not stat.S_ISREG(info.st_mode) or info.st_uid != os.geteuid() or info.st_mode & 0o077 or info.st_size > 128:
            raise ValueError('Use an owner-only token file.')
        token = os.read(fd, 129).decode('ascii').strip()
        if not re.fullmatch(r'[A-Za-z0-9_-]{43}', token):
            raise ValueError('Invalid token file.')
        return token
    finally:
        os.close(fd)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--owner-token-file', required=True, type=Path, help='Private raw bearer file for a disposable provisioned owner')
    args = parser.parse_args()
    owner = read_owner_only_token(args.owner_token_file)
    internal = read_owner_only_token(Path('/etc/tpv-admin-activity/relay-admin-token'))
    proof=secrets.token_urlsafe(32)
    before=snapshot(internal); baseline={row['id'] for row in before['sessions'] if row['mode']=='local'}
    assert public('enroll', {'deviceProof': proof})[0] in (401, 403)
    status,receipt=public('enroll', {}, owner)
    assert status==200 and set(receipt)=={'token','expiresAt'}
    writer=receipt['token']; qa_id=None
    checks={'unverifiedEnrollmentDenied':True,'managedHttpsEnrollment':True}
    try:
        assert {r['id'] for r in snapshot(internal)['sessions'] if r['mode']=='local'}==baseline
        checks['enrollmentAloneInvisible']=True
        assert public('heartbeat',{'mode':'local'},writer)[0]==400
        assert public('heartbeat',{},writer,'https://queue.thepropervolume.com')[0]==403
        assert public('heartbeat',{},internal)[0]==401
        checks.update(metadataRejected=True,browserOriginRejected=True,readCredentialCannotWrite=True)
        status,reply=public('heartbeat',{},writer)
        assert status==200 and set(reply)=={'ok','expiresAt'} and reply['ok'] is True
        current=snapshot(internal); added=[r for r in current['sessions'] if r['mode']=='local' and r['id'] not in baseline]
        assert len(added)==1
        qa_id=added[0]['id']
        assert proof not in json.dumps(current) and writer not in json.dumps(current) and internal not in json.dumps(current) and owner not in json.dumps(current)
        assert all(row['id']!=qa_id for row in snapshot(internal, 1)['sessions'])
        checks.update(localHeartbeatVisible=True,projectionRedacted=True,v1InternetOnly=True)
        print(json.dumps({'phase':'disposable-local-reporter-active','checksPassed':checks,'holdSeconds':55}),flush=True)
        end=time.monotonic()+55; next_beat=time.monotonic()+20
        while time.monotonic()<end:
            if time.monotonic()>=next_beat:
                assert public('heartbeat',{},writer)[0]==200
                next_beat+=20
            time.sleep(0.25)
    finally:
        status,reply=public('close',{},writer)
        assert status==200 and reply=={'ok':True}
    assert qa_id is not None and all(row['id']!=qa_id for row in snapshot(internal)['sessions'])
    assert public('heartbeat',{},writer)[0]==401
    checks.update(closeRemovesReporter=True,closedWriterCannotRevive=True,reporterRemoved=True)
    receipt={'verifiedUtc':datetime.now(timezone.utc).isoformat().replace('+00:00','Z'),
        'status':'passed','checks':checks,'productionQueueRoomCreated':False,'productionMediaOrShowMetadataSent':False,
        'bearerOrDeviceProofOrSessionIdsPersistedInReceipt':False}
    (ROOT/'live-presence-qa.json').write_text(json.dumps(receipt,indent=2)+'\n')
    print(json.dumps(receipt),flush=True)


if __name__=='__main__': main()
