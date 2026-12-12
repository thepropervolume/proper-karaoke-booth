#!/usr/bin/env python3
"""Install the pinned decoder into this workspace only; never run package scripts."""

import hashlib
from pathlib import Path
import platform
import shutil
import sys
import tempfile
import urllib.request
import zipfile

VERSION = "13.0.0"
WHEEL = "pillow-13.0.0-cp312-cp312-manylinux_2_27_x86_64.manylinux_2_28_x86_64.whl"
URL = "https://files.pythonhosted.org/packages/e6/99/fdf65cc539e266ab93546c261bdf98411fe165c6e4e13f9dbf597097192b/" + WHEEL
SHA256 = "42d63be3af4f9b951b199b0a9d23365d37ab14687e6d77b74940432c8515c4ca"


def main():
    if sys.version_info[:2] != (3, 12) or platform.machine() != "x86_64" or sys.platform != "linux":
        raise SystemExit("This pinned wheel supports Linux x86_64 CPython 3.12 only.")
    target = Path(__file__).resolve().parent / ".tooling"
    target.mkdir(mode=0o700, exist_ok=True)
    wheel = target / WHEEL
    if not wheel.exists():
        with urllib.request.urlopen(URL, timeout=30) as response:
            body = response.read(16 * 1024 * 1024 + 1)
        if len(body) > 16 * 1024 * 1024 or hashlib.sha256(body).hexdigest() != SHA256:
            raise SystemExit("Pinned Pillow wheel integrity check failed.")
        wheel.write_bytes(body)
    if hashlib.sha256(wheel.read_bytes()).hexdigest() != SHA256:
        raise SystemExit("Pinned Pillow wheel integrity check failed.")
    destination = target / "pillow"
    if destination.exists():
        print(destination)
        return
    with tempfile.TemporaryDirectory(prefix=".pillow-", dir=target) as scratch:
        pending = Path(scratch) / "pillow"
        pending.mkdir(mode=0o700)
        with zipfile.ZipFile(wheel) as archive:
            for entry in archive.infolist():
                path = pending / entry.filename
                if entry.filename.startswith("/") or ".." in Path(entry.filename).parts or (entry.external_attr >> 16) & 0o170000 == 0o120000:
                    raise SystemExit("Unexpected wheel member.")
                if entry.is_dir():
                    path.mkdir(parents=True, exist_ok=True)
                else:
                    path.parent.mkdir(parents=True, exist_ok=True)
                    with archive.open(entry) as source, path.open("xb") as output:
                        shutil.copyfileobj(source, output)
        pending.rename(destination)
    print(destination)


if __name__ == "__main__":
    main()
