#!/usr/bin/env python3
"""Disposable local reporter: no queue room, metadata, durable identity or log secrets."""
import importlib.util
import json
import secrets
import time
import urllib.error
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('bridge', ROOT / 'service/activity_bridge.py')
bridge = importlib.util.module_from_spec(spec); spec.loader.exec_module(bridge)
internal = Path('/etc/tpv-admin-activity/relay-admin-token').read_text().strip()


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
    with response: return response.status, json.load(response)


def snapshot(version=2):
    request=urllib.request.Request(f'http://127.0.0.1:8774/v{version}/admin/booth/sessions',
        headers={'Authorization':'Bearer '+internal})
    with http.open(request,timeout=3) as response:
        return (bridge.project_sessions_v2 if version==2 else bridge.project_sessions)(json.load(response),time.time())


def main():
    proof=secrets.token_urlsafe(32)
    before=snapshot(); baseline={row['id'] for row in before['sessions'] if row['mode']=='local'}
    status,receipt=public('enroll',{'deviceProof':proof})
    assert status==200 and set(receipt)=={'token','expiresAt'}
    writer=receipt['token']; qa_id=None
    checks={'nativeHttpsEnrollment':True}
    try:
        assert {r['id'] for r in snapshot()['sessions'] if r['mode']=='local'}==baseline
        checks['enrollmentAloneInvisible']=True
        assert public('heartbeat',{'mode':'local'},writer)[0]==400
        assert public('heartbeat',{},writer,'https://queue.thepropervolume.com')[0]==403
        assert public('heartbeat',{},internal)[0]==401
        checks.update(metadataRejected=True,browserOriginRejected=True,readCredentialCannotWrite=True)
        status,reply=public('heartbeat',{},writer)
        assert status==200 and set(reply)=={'ok','expiresAt'} and reply['ok'] is True
        current=snapshot(); added=[r for r in current['sessions'] if r['mode']=='local' and r['id'] not in baseline]
        assert len(added)==1
        qa_id=added[0]['id']
        assert proof not in json.dumps(current) and writer not in json.dumps(current) and internal not in json.dumps(current)
        assert all(row['id']!=qa_id for row in snapshot(1)['sessions'])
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
    assert qa_id is not None and all(row['id']!=qa_id for row in snapshot()['sessions'])
    assert public('heartbeat',{},writer)[0]==401
    checks.update(closeRemovesReporter=True,closedWriterCannotRevive=True,reporterRemoved=True)
    receipt={'verifiedUtc':datetime.now(timezone.utc).isoformat().replace('+00:00','Z'),
        'status':'passed','checks':checks,'productionQueueRoomCreated':False,'productionMediaOrShowMetadataSent':False,
        'deviceProofOrWriterOrSessionIdsPersistedInReceipt':False}
    (ROOT/'live-presence-qa.json').write_text(json.dumps(receipt,indent=2)+'\n')
    print(json.dumps(receipt),flush=True)


if __name__=='__main__': main()
