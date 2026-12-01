"""Isolated loopback Apache fixture. Never reads/writes production config or payloads."""
import json
import os
from pathlib import Path
import socket
import subprocess
import tempfile
import time
import unittest
import urllib.error
import urllib.request

import download_metrics as metrics


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self,*args,**kwargs):return None


class ApacheEventsTest(unittest.TestCase):
    def test_real_apache_classification_and_new_release_without_refresh(self):
        with tempfile.TemporaryDirectory(prefix="tpv-admin-download-qa-") as temporary:
            root=Path(temporary);os.chmod(root,0o755)
            public=root/"public";public.mkdir(mode=0o755)
            log=root/"downloads.log";registry=root/"generation.json"
            db=root/"counts.sqlite3";export=root/"downloads.json"
            metrics.initialize_log(log,registry)
            version="9.99.123"
            booth=f"/booth/v{version}/Proper-Karaoke-Booth-{version}-linux-amd64.deb"
            studio=f"/studio/v{version}/tpv-karaoke-studio-{version}-macos-arm64.zip"
            mobile=f"/booth/v{version}/Proper-Karaoke-Booth-{version}-ios-simulator.zip"
            mismatch=f"/booth/v9.99.124/Proper-Karaoke-Booth-{version}-linux-amd64.deb"
            empty=f"/booth/v{version}/Proper-Karaoke-Booth-{version}-windows-x64-setup.exe"
            def publish(path,body=b"x"*1024):
                target=public/path.lstrip("/");target.parent.mkdir(parents=True,exist_ok=True);target.write_bytes(body)
            for path in (booth,studio,mobile,mismatch):publish(path)
            publish(empty,b"")
            publish(f"/booth/v{version}/release-manifest.json",b"{}")
            publish(f"/booth/v{version}/source.zip")
            with socket.socket() as reserved:
                reserved.bind(("127.0.0.1",0));port=reserved.getsockname()[1]
            include=(Path(__file__).parent/"apache-download-events.conf").read_text().replace("/var/log/tpv-admin-downloads/downloads.log",str(log))
            (root/"events.conf").write_text(include)
            config=f'''ServerRoot "{root}"
PidFile "{root}/apache.pid"
Listen 127.0.0.1:{port}
ServerName localhost
LoadModule mpm_prefork_module /usr/lib/apache2/modules/mod_mpm_prefork.so
LoadModule authz_core_module /usr/lib/apache2/modules/mod_authz_core.so
LoadModule rewrite_module /usr/lib/apache2/modules/mod_rewrite.so
User www-data
Group www-data
ErrorLog "{root}/error.log"
LogLevel warn
DocumentRoot "{public}"
EnableSendfile Off
KeepAlive Off
<Directory "{public}">
Require method GET HEAD
AllowOverride None
Options None
</Directory>
RewriteEngine On
RewriteRule ^/booth/latest/package$ {booth} [R=302,L]
Include "{root}/events.conf"
'''
            (root/"apache.conf").write_text(config)
            syntax=subprocess.run(["/usr/sbin/apache2","-t","-f",str(root/"apache.conf")],capture_output=True,text=True)
            self.assertEqual(syntax.returncode,0,syntax.stderr)
            process=subprocess.Popen(["/usr/sbin/apache2","-f",str(root/"apache.conf"),"-DFOREGROUND"],stdout=subprocess.DEVNULL,stderr=subprocess.PIPE,text=True,start_new_session=True)
            try:
                opener=urllib.request.build_opener(NoRedirect)
                base=f"http://127.0.0.1:{port}"
                def request(path,method="GET",headers=None):
                    try:
                        response=opener.open(urllib.request.Request(base+path,method=method,headers=headers or {}),timeout=3)
                    except urllib.error.HTTPError as error:response=error
                    with response:return response.status,dict(response.headers),response.read()
                for attempt in range(50):
                    try:request("/ready");break
                    except urllib.error.URLError:
                        if process.poll() is not None:self.fail("isolated Apache failed to start")
                        time.sleep(0.05)
                else:self.fail("isolated Apache readiness timeout")
                metrics.start_tracking(registry)
                metrics.initialize_database(db,registry)
                self.assertEqual(request(booth)[0],200)  # booth desktop #1
                self.assertEqual(request(booth,"HEAD")[0],200)
                status,headers,_=request(booth,headers={"Range":"bytes=0-4"})
                self.assertEqual(status,206);self.assertEqual(headers["Content-Range"],"bytes 0-4/1024")  # booth #2
                self.assertEqual(request(booth,headers={"Range":"bytes=5-8"})[0],206)
                self.assertEqual(request(booth,headers={"Range":"bytes=-2"})[0],206)
                # A suffix covering the whole file resolves to byte0 and is an eligible start response.
                self.assertEqual(request(booth,headers={"Range":"bytes=-2048"})[0],206)  # booth #3
                self.assertEqual(request(booth,headers={"Range":"bytes=0-1,100-101"})[0],206)
                self.assertEqual(request(f"/booth/v{version}/release-manifest.json")[0],200)
                self.assertEqual(request(f"/booth/v{version}/source.zip")[0],200)
                self.assertEqual(request(mismatch)[0],200)
                self.assertEqual(request(mobile)[0],200)  # separate mobile #1
                self.assertEqual(request(studio)[0],200)  # studio desktop #1
                self.assertEqual(request("/booth/latest/package")[0],302)
                self.assertEqual(request(empty)[0],200)  # logged zero body, excluded by collector
                self.assertEqual(request(booth+"?secret=FIXTURE-SENTINEL")[0],200)  # booth #3, query never logged
                self.assertEqual(request(booth,"POST")[0],403)
                self.assertEqual(request(booth,headers={"If-None-Match":request(booth,"HEAD")[1]["ETag"]})[0],304)
                missing=f"/booth/v{version}/Proper-Karaoke-Booth-{version}-mac-arm64.dmg"
                self.assertEqual(request(missing)[0],404)
                # A brand-new package appears AFTER Apache starts and without any map/catalog refresh.
                new_version="9.99.124"
                new_package=f"/booth/v{new_version}/Proper-Karaoke-Booth-{new_version}-linux-amd64.deb"
                publish(new_package)
                self.assertEqual(request(new_package)[0],200)  # booth #4
                snapshot=metrics.collect_once(db,registry,log,export)
                self.assertEqual(snapshot["downloadStarts"]["status"],"available",snapshot)
                self.assertEqual(snapshot["downloadStarts"]["booth"],5)
                self.assertEqual(snapshot["downloadStarts"]["studio"],1)
                self.assertEqual(snapshot["mobileDevelopment"]["booth"],1)
                data=log.read_text()
                self.assertNotIn("FIXTURE-SENTINEL",data)
                self.assertNotIn("/booth/",data)
                self.assertNotIn("127.0.0.1",data)
                self.assertNotIn("bytes=",data)
                self.assertEqual(len(data.splitlines()),9)  # header + 8 eligible records incl empty package
            finally:
                process.terminate()
                try:process.wait(timeout=5)
                except subprocess.TimeoutExpired:process.kill();process.wait(timeout=5)
                process.stderr.close()


if __name__=="__main__":unittest.main()
