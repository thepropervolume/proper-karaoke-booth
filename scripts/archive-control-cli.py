"""Write sorted CLI archives with fixed metadata from a disposable build tree."""
import gzip
import stat
import sys
import tarfile
import zipfile
from pathlib import Path

output, source = map(Path, sys.argv[1:])
entries = sorted((item for item in source.rglob("*") if item.is_file()), key=lambda item: item.relative_to(source).as_posix())


def mode(item):
    name = item.relative_to(source).as_posix()
    return 0o755 if name in ("karabooth-cli", "karabooth-cli.exe", "runtime/node") else 0o644


if output.suffix == ".zip":
    with zipfile.ZipFile(output, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=9) as archive:
        for item in entries:
            member = zipfile.ZipInfo(item.relative_to(source).as_posix())
            member.create_system = 3
            member.external_attr = (stat.S_IFREG | mode(item)) << 16
            archive.writestr(member, item.read_bytes(), compress_type=zipfile.ZIP_DEFLATED, compresslevel=9)
else:
    with output.open("wb") as target, gzip.GzipFile(filename="", mode="wb", mtime=0, fileobj=target) as compressed:
        with tarfile.open(fileobj=compressed, mode="w", format=tarfile.USTAR_FORMAT) as archive:
            for item in entries:
                member = tarfile.TarInfo(item.relative_to(source).as_posix())
                member.size = item.stat().st_size
                member.mode = mode(item)
                with item.open("rb") as payload:
                    archive.addfile(member, payload)
