"""Bounded screenshot-only import. Callers MUST hold their existing publisher lock.

This module never fetches URLs, changes package receipts, follows supplied links,
or renders captions as HTML. Pillow 13.0.0 is required only for gallery operations.
"""

from datetime import datetime
import hashlib
import io
import json
import os
from pathlib import Path
import re
import shutil
import stat
import sys
import tarfile
import tempfile
import time
import warnings

MAX_JSON = 64 * 1024
MAX_IMAGE = 8 * 1024 * 1024
MAX_TOTAL = 64 * 1024 * 1024
MAX_IMAGES = 24
STAGING_QUOTA = 256 * 1024 * 1024
DISK_RESERVE = 5 * 1024 * 1024 * 1024
STAGING_TTL = 7 * 24 * 3600
MAX_ARCHIVE = MAX_TOTAL + MAX_JSON + 26 * 1024 + 10240
VERSION = r"(?:0|[1-9][0-9]{0,5})\.(?:0|[1-9][0-9]{0,5})\.(?:0|[1-9][0-9]{0,5})"
COMMIT = r"[a-f0-9]{40}"
SESSION = re.compile(rf"(?P<run>[1-9][0-9]{{0,19}})\.(?P<attempt>[1-9][0-9]{{0,5}})\.v(?P<version>{VERSION})\.(?P<commit>{COMMIT})")
IMAGE_NAME = re.compile(r"screenshot-(booth|studio)-[a-z0-9]+(?:-[a-z0-9]+)*\.(png|jpg)")
MANIFEST_NAME = "screenshots.json"
PILLOW_DIRECTORY = Path(__file__).absolute().parent / "gallery-deps" / "pillow"


class GalleryError(ValueError):
    """Invalid or unsafe gallery input; safe to report without input values."""


def _identity(product, version, source_commit=None, session=None):
    if product not in ("booth", "studio") or not isinstance(version, str) or not re.fullmatch(VERSION, version):
        raise GalleryError("Invalid gallery product or version.")
    if source_commit is not None and (not isinstance(source_commit, str) or not re.fullmatch(COMMIT, source_commit)):
        raise GalleryError("Invalid gallery source commit.")
    if session is not None:
        match = SESSION.fullmatch(session) if isinstance(session, str) else None
        if not match or match["version"] != version or match["commit"] != source_commit:
            raise GalleryError("Invalid gallery staging session.")


def _directory(path, *, create=False, mode=0o755):
    path = Path(path).absolute()
    created = False
    if create:
        try:
            path.mkdir(mode=mode)
            created = True
        except FileExistsError:
            pass
    try:
        info = path.lstat()
    except FileNotFoundError as error:
        raise GalleryError("Required gallery directory is absent.") from error
    if not stat.S_ISDIR(info.st_mode) or path.resolve(strict=True) != path or info.st_mode & 0o022:
        raise GalleryError("Gallery directories must be real and not writable by other accounts.")
    if info.st_uid not in (0, os.geteuid()):
        raise GalleryError("Gallery directory has an unexpected owner.")
    if created:
        descriptor = os.open(path, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
        try:
            os.fchmod(descriptor, mode)
        finally:
            os.close(descriptor)
    return path


def _private_directory(path, *, create=False):
    directory = _directory(path, create=create, mode=0o700)
    if directory.stat().st_mode & 0o077:
        raise GalleryError("Gallery staging must be private to its owner.")
    return directory


def _public_directory(path, *, create=False):
    directory = _directory(path, create=create, mode=0o755)
    if directory.stat().st_mode & 0o777 != 0o755:
        raise GalleryError("Public gallery directories require mode 0755.")
    return directory


def _read_regular(path, maximum, *, links=False):
    try:
        before = path.lstat()
        if not stat.S_ISREG(before.st_mode) or before.st_mode & 0o022 or before.st_uid not in (0, os.geteuid()) or not 0 < before.st_size <= maximum or (not links and before.st_nlink != 1):
            raise GalleryError("Expected a bounded regular gallery file without links.")
        descriptor = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
        try:
            opened = os.fstat(descriptor)
            if (opened.st_dev, opened.st_ino, opened.st_size) != (before.st_dev, before.st_ino, before.st_size) or not stat.S_ISREG(opened.st_mode):
                raise GalleryError("Gallery file changed during validation.")
            with os.fdopen(descriptor, "rb", closefd=False) as handle:
                body = handle.read(maximum + 1)
            after = os.fstat(descriptor)
            if len(body) != before.st_size or (after.st_size, after.st_mtime_ns, after.st_ctime_ns) != (opened.st_size, opened.st_mtime_ns, opened.st_ctime_ns):
                raise GalleryError("Gallery file changed during validation.")
            return body
        finally:
            os.close(descriptor)
    except (OSError, OverflowError) as error:
        raise GalleryError("Cannot safely read gallery file.") from error


def _no_duplicates(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise GalleryError("Duplicate JSON member.")
        result[key] = value
    return result


def _parse_json(body):
    try:
        return json.loads(body.decode("utf-8"), object_pairs_hook=_no_duplicates,
                          parse_constant=lambda _: (_ for _ in ()).throw(GalleryError("Non-finite JSON number.")))
    except (UnicodeError, ValueError, RecursionError) as error:
        raise GalleryError("Invalid gallery JSON.") from error


def _text(value, limit, *, empty=False):
    # Text remains plain data. Renderers must HTML-escape it at their output boundary.
    if not isinstance(value, str) or value != value.strip().strip("\ufeff") or (not empty and not value):
        raise GalleryError("Invalid gallery text.")
    if any(ord(character) < 32 or 0x7f <= ord(character) <= 0x9f or 0xd800 <= ord(character) <= 0xdfff for character in value):
        raise GalleryError("Gallery text contains control characters.")
    if len(value.encode("utf-16-le")) // 2 > limit:
        raise GalleryError("Gallery text exceeds its renderer size limit.")


def _integer(value, minimum, maximum):
    return type(value) is int and minimum <= value <= maximum


def _name(name, product):
    return isinstance(name, str) and len(name) <= 100 and IMAGE_NAME.fullmatch(name) and name.startswith(f"screenshot-{product}-")


def validate_manifest(body, product, version, source_commit=None):
    """Return a strict, bounded manifest; no filesystem or network operations."""
    _identity(product, version, source_commit)
    if not isinstance(body, bytes) or not 0 < len(body) <= MAX_JSON:
        raise GalleryError("Gallery manifest exceeds its size limit.")
    manifest = _parse_json(body)
    required = {"schemaVersion", "product", "version", "sourceCommit", "screenshots"}
    if not isinstance(manifest, dict) or set(manifest) != required or type(manifest["schemaVersion"]) is not int or manifest["schemaVersion"] != 1:
        raise GalleryError("Unsupported gallery schema.")
    _identity(manifest["product"], manifest["version"], manifest["sourceCommit"])
    if not isinstance(manifest["sourceCommit"], str) or not re.fullmatch(COMMIT, manifest["sourceCommit"]):
        raise GalleryError("Invalid gallery source commit.")
    if manifest["product"] != product or manifest["version"] != version or (source_commit is not None and manifest["sourceCommit"] != source_commit):
        raise GalleryError("Gallery identity does not match the requested release.")
    entries = manifest["screenshots"]
    if not isinstance(entries, list) or not 1 <= len(entries) <= MAX_IMAGES:
        raise GalleryError("Gallery must contain between one and 24 images.")
    names, total = set(), 0
    image_fields = {"file", "alt", "platform", "theme", "width", "height", "bytes", "sha256"}
    for entry in entries:
        if not isinstance(entry, dict) or not image_fields <= set(entry) or set(entry) - image_fields - {"caption"}:
            raise GalleryError("Invalid screenshot fields.")
        name = entry["file"]
        if not _name(name, product) or name in names:
            raise GalleryError("Invalid or duplicate screenshot filename.")
        names.add(name)
        _text(entry["alt"], 240)
        if "caption" in entry:
            _text(entry["caption"], 120)
        if not isinstance(entry["platform"], str) or not re.fullmatch(r"[a-z][a-z0-9-]{0,39}", entry["platform"]) or not isinstance(entry["theme"], str) or not re.fullmatch(r"[a-z][a-z0-9-]{0,23}", entry["theme"]):
            raise GalleryError("Invalid screenshot platform or theme.")
        if not _integer(entry["width"], 320, 4096) or not _integer(entry["height"], 320, 4096) or not _integer(entry["bytes"], 1, MAX_IMAGE):
            raise GalleryError("Screenshot size or dimensions exceed gallery limits.")
        if not isinstance(entry["sha256"], str) or not re.fullmatch(r"[a-f0-9]{64}", entry["sha256"]):
            raise GalleryError("Invalid screenshot checksum.")
        total += entry["bytes"]
    if total > MAX_TOTAL:
        raise GalleryError("Gallery exceeds its total image size limit.")
    if len(_canonical(manifest)) > MAX_JSON:
        raise GalleryError("Normalized gallery manifest exceeds its size limit.")
    return manifest


def _decoder():
    # This fixed sibling path is provisioned by the operator from the pinned wheel.
    # Never discover a decoder through client PYTHONPATH, user-site or global pip.
    dependency = _directory(PILLOW_DIRECTORY)
    parent = _directory(dependency.parent)
    for current, directories, files in os.walk(dependency, followlinks=False):
        for name in [".", *directories, *files]:
            path = Path(current) if name == "." else Path(current) / name
            info = path.lstat()
            if info.st_uid != 0 or info.st_mode & 0o022 or not (stat.S_ISDIR(info.st_mode) or stat.S_ISREG(info.st_mode)):
                raise GalleryError("The pinned gallery decoder must be root-owned, real and not writable by other accounts.")
    if parent.stat().st_uid != 0:
        raise GalleryError("The gallery decoder parent must be root-owned.")
    def expected_module(module):
        file = getattr(module, "__file__", None)
        return file is not None and Path(file).resolve().is_relative_to(dependency)
    for name, module in tuple(sys.modules.items()):
        if (name == "PIL" or name.startswith("PIL.")) and module is not None and not expected_module(module):
            raise GalleryError("A gallery decoder was already imported from an untrusted location.")
    sys.path.insert(0, str(dependency))
    try:
        import PIL
        from PIL import Image, ImageFile
    except ImportError as error:
        raise GalleryError("The pinned Pillow 13.0.0 gallery decoder is required.") from error
    finally:
        sys.path.remove(str(dependency))
    if not all(expected_module(module) for module in (PIL, Image, ImageFile)):
        raise GalleryError("The gallery decoder did not load from its fixed trusted directory.")
    if PIL.__version__ != "13.0.0":
        raise GalleryError("Gallery decoder does not match the pinned Pillow version.")
    if ImageFile.LOAD_TRUNCATED_IMAGES:
        raise GalleryError("Gallery decoder must reject truncated images.")
    return Image


def _verify_image(body, entry):
    if len(body) != entry["bytes"] or hashlib.sha256(body).hexdigest() != entry["sha256"]:
        raise GalleryError("Screenshot size or checksum does not match its receipt.")
    image_module = _decoder()
    expected = "PNG" if entry["file"].endswith(".png") else "JPEG"
    if expected == "PNG" and (not body.startswith(b"\x89PNG\r\n\x1a\n") or not body.endswith(b"\0\0\0\0IEND\xaeB`\x82")):
        raise GalleryError("Screenshot is not a complete PNG file.")
    if expected == "JPEG" and (not body.startswith(b"\xff\xd8") or not body.endswith(b"\xff\xd9")):
        raise GalleryError("Screenshot is not a complete JPEG file.")
    try:
        with warnings.catch_warnings():
            warnings.simplefilter("error")
            with image_module.open(io.BytesIO(body), formats=[expected]) as image:
                if image.format != expected or image.size != (entry["width"], entry["height"]):
                    raise GalleryError("Screenshot format or dimensions do not match its receipt.")
                image.verify()
            with image_module.open(io.BytesIO(body), formats=[expected]) as image:
                image.load()  # verify() alone does not decode JPEG scan data.
                if getattr(image, "n_frames", 1) != 1:
                    raise GalleryError("Animated screenshots are not supported.")
                text = getattr(image, "text", {})
                if not _permitted_capture_dates(text) or image.getexif() or any(image.info.get(key) for key in ("exif", "xmp", "XML:com.adobe.xmp", "comment")):
                    raise GalleryError("Remove embedded text, EXIF and XMP metadata before staging screenshots.")
    except GalleryError:
        raise
    except Exception as error:
        raise GalleryError("Screenshot failed complete image decoding.") from error


def _permitted_capture_dates(text):
    if not isinstance(text, dict) or set(text) - {"date:create", "date:modify", "date:timestamp"}:
        return False
    for value in text.values():
        if not isinstance(value, str) or not re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(?:\.[0-9]{1,6})?(?:Z|\+00:00)", value):
            return False
        try:
            datetime.fromisoformat(value.replace("Z", "+00:00"))
        except ValueError:
            return False
    return True


def _canonical(manifest):
    return (json.dumps(manifest, ensure_ascii=False, sort_keys=True, indent=2) + "\n").encode("utf-8")


def validate_gallery(directory, product, version, source_commit=None, *, allow_retained=False):
    """Validate the complete local gallery, including full PNG/JPEG decoding."""
    directory = _directory(directory)
    manifest = validate_manifest(_read_regular(directory / MANIFEST_NAME, MAX_JSON), product, version, source_commit)
    expected = {MANIFEST_NAME, *(entry["file"] for entry in manifest["screenshots"])}
    for file in directory.iterdir():
        if file.name not in expected and not (allow_retained and _name(file.name, product)):
            raise GalleryError("Gallery directory contains an unexpected entry.")
        info = file.lstat()
        if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1 or info.st_mode & 0o022 or info.st_uid not in (0, os.geteuid()):
            raise GalleryError("Gallery entries must be regular files without links.")
    for entry in manifest["screenshots"]:
        _verify_image(_read_regular(directory / entry["file"], MAX_IMAGE), entry)
    return manifest


def _receipt(manifest, directory, status):
    return {"status": status, "product": manifest["product"], "version": manifest["version"],
            "sourceCommit": manifest["sourceCommit"], "count": len(manifest["screenshots"]),
            "sha256": hashlib.sha256(_canonical(manifest)).hexdigest(),
            "directory": str(directory), "manifest": manifest}


def _sync_directory(directory):
    descriptor = os.open(directory, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        os.fsync(descriptor)
    finally:
        os.close(descriptor)


def _write_atomic(path, body, mode=0o644):
    descriptor, temporary = tempfile.mkstemp(prefix=".gallery-", dir=path.parent)
    try:
        with os.fdopen(descriptor, "wb") as output:
            output.write(body)
            output.flush()
            os.fchmod(output.fileno(), mode)
            os.fsync(output.fileno())
        os.replace(temporary, path)
        _sync_directory(path.parent)
    finally:
        Path(temporary).unlink(missing_ok=True)


def _staging(root, now, beta_tag=None):
    incoming = _private_directory(root / ("beta-gallery-incoming" if beta_tag else "gallery-incoming"), create=True)
    for item in incoming.iterdir():
        info = item.lstat()
        if not stat.S_ISDIR(info.st_mode) or item.is_symlink() or not (SESSION.fullmatch(item.name) or item.name.startswith(".upload-")):
            raise GalleryError("Unexpected entry in private gallery staging.")
        if now - info.st_mtime > STAGING_TTL:
            shutil.rmtree(item)
    used = 0
    for current, directories, files in os.walk(incoming, followlinks=False):
        for name in directories + files:
            file = Path(current) / name
            info = file.lstat()
            if stat.S_ISLNK(info.st_mode) or (not stat.S_ISDIR(info.st_mode) and not stat.S_ISREG(info.st_mode)) or (stat.S_ISREG(info.st_mode) and info.st_nlink != 1):
                raise GalleryError("Unsafe entry in gallery staging.")
            if stat.S_ISREG(info.st_mode):
                used += info.st_size
    budget = min(STAGING_QUOTA - used, shutil.disk_usage(incoming).free - DISK_RESERVE)
    return incoming, budget


def _exact(stream, length):
    chunks, remaining = [], length
    while remaining:
        part = stream.read(remaining)
        if not isinstance(part, bytes) or not part:
            raise GalleryError("Gallery archive ended prematurely.")
        chunks.append(part)
        remaining -= len(part)
    return b"".join(chunks)


def _extract(stream, destination, product, budget):
    seen, consumed, total = set(), 0, 0
    while True:
        header = _exact(stream, 512)
        consumed += 512
        if header == bytes(512):
            if _exact(stream, 512) != bytes(512):
                raise GalleryError("Gallery archive has invalid end markers.")
            # Conventional USTAR blocking may pad the final record with zeroes.
            trailer = stream.read(10240 + 1)
            if not isinstance(trailer, bytes) or len(trailer) > 10240 or any(trailer):
                raise GalleryError("Gallery archive has trailing data.")
            break
        if header[257:263] != b"ustar\0" or header[263:265] != b"00" or header[156:157] not in (b"0", b"\0"):
            raise GalleryError("Expected an uncompressed flat USTAR gallery archive.")
        try:
            member = tarfile.TarInfo.frombuf(header, "ascii", "strict")
        except (tarfile.HeaderError, UnicodeError, ValueError) as error:
            raise GalleryError("Invalid USTAR gallery header.") from error
        if member.name in seen or (member.name != MANIFEST_NAME and not _name(member.name, product)):
            raise GalleryError("Gallery archive has an unexpected or duplicate filename.")
        maximum = MAX_JSON if member.name == MANIFEST_NAME else MAX_IMAGE
        if not 0 < member.size <= maximum or len(seen) >= MAX_IMAGES + 1:
            raise GalleryError("Gallery archive entry exceeds its size limit.")
        consumed += member.size + (-member.size % 512)
        total += member.size
        if consumed > MAX_ARCHIVE or total > min(budget, MAX_TOTAL + MAX_JSON):
            raise GalleryError("Gallery archive exceeds staging or disk limits.")
        seen.add(member.name)
        with (destination / member.name).open("xb") as output:
            remaining = member.size
            while remaining:
                body = _exact(stream, min(remaining, 1024 * 1024))
                output.write(body)
                remaining -= len(body)
            output.flush()
            os.fsync(output.fileno())
        if any(_exact(stream, -member.size % 512)):
            raise GalleryError("Gallery archive has nonzero entry padding.")
    if MANIFEST_NAME not in seen:
        raise GalleryError("Gallery archive is missing its manifest.")


def stage_gallery(root, product, version, source_commit, session, stream, *, now=None, beta_tag=None):
    """Import a screenshot-only USTAR stream. Requires caller's publisher lock."""
    _identity(product, version, source_commit, session)
    root = _directory(root)
    incoming, budget = _staging(root, time.time() if now is None else now, beta_tag)
    if budget <= 0:
        raise GalleryError("No gallery staging space is available.")
    target = incoming / session
    with tempfile.TemporaryDirectory(prefix=".upload-", dir=incoming) as scratch:
        candidate = Path(scratch)
        _extract(stream, candidate, product, budget)
        manifest = validate_gallery(candidate, product, version, source_commit)
        _write_atomic(candidate / MANIFEST_NAME, _canonical(manifest), 0o600)
        if target.exists() or target.is_symlink():
            existing = validate_gallery(_private_directory(target), product, version, source_commit)
            if existing != manifest:
                raise GalleryError("This gallery session is already staged with different content.")
            return _receipt(manifest, target, "unchanged")
        candidate.rename(target)
        _sync_directory(incoming)
    return _receipt(manifest, target, "staged")


def _published(root, product, version, source_commit, beta_tag=None):
    public = _directory(root / "public")
    if beta_tag:
        public = _directory(public / "beta")
    release = _directory(public / f"v{version}")
    manifest = _parse_json(_read_regular(release / "release-manifest.json", 4 * 1024 * 1024, links=True))
    if not isinstance(manifest, dict) or manifest.get("version") != version or manifest.get("sourceCommit") != source_commit:
        raise GalleryError("Gallery version/source must match an existing published release.")
    if beta_tag and (manifest.get("tag") != beta_tag or manifest.get("channel") != "beta"):
        raise GalleryError("Gallery tag must match the published beta.")
    return public


def _require_space(directory, additional):
    if shutil.disk_usage(directory).free < DISK_RESERVE + additional:
        raise GalleryError("Insufficient disk reserve to publish the gallery.")


def _clean_publish_temporary(directory, *, directories=False):
    # Only these helper-created names are recoverable. Caller holds publisher lock.
    for path in directory.iterdir():
        if not re.fullmatch(r"\.gallery-[a-z0-9_]{8}", path.name):
            continue
        info = path.lstat()
        if info.st_uid not in (0, os.geteuid()) or info.st_mode & 0o022:
            raise GalleryError("Unsafe leftover gallery publication file.")
        if directories and stat.S_ISDIR(info.st_mode):
            shutil.rmtree(path)
        elif not directories and stat.S_ISREG(info.st_mode):
            # A crash between link(temp, final) and unlink(temp) leaves nlink=2.
            path.unlink()
        else:
            raise GalleryError("Unsafe leftover gallery publication entry.")


def _install_image(path, body):
    if path.exists() or path.is_symlink():
        if _read_regular(path, MAX_IMAGE) != body:
            raise GalleryError("An immutable screenshot filename already has different bytes.")
        return
    descriptor, temporary = tempfile.mkstemp(prefix=".gallery-", dir=path.parent)
    try:
        with os.fdopen(descriptor, "wb") as output:
            output.write(body)
            output.flush()
            os.fchmod(output.fileno(), 0o644)
            os.fsync(output.fileno())
        # A link is an atomic no-overwrite install; unlinking temp leaves nlink=1.
        os.link(temporary, path, follow_symlinks=False)
    except FileExistsError as error:
        raise GalleryError("Gallery destination changed while publishing.") from error
    finally:
        Path(temporary).unlink(missing_ok=True)
    _sync_directory(path.parent)


def promote_gallery(root, product, version, source_commit, session, *, now=None, beta_tag=None):
    """Publish an already-staged gallery after its package release exists.

    Images are immutable. On refresh install new images before atomically replacing
    the manifest; retain old images for already-rendered pages. The caller renders
    HTML only after this operation succeeds and must keep the same publisher lock.
    """
    _identity(product, version, source_commit, session)
    root = _directory(root)
    incoming, _ = _staging(root, time.time() if now is None else now, beta_tag)
    source = _private_directory(incoming / session)
    manifest = validate_gallery(source, product, version, source_commit)
    public = _published(root, product, version, source_commit, beta_tag)
    galleries = _public_directory(public / "screenshots", create=True)
    _clean_publish_temporary(galleries, directories=True)
    destination = galleries / version
    if destination.exists() or destination.is_symlink():
        destination = _public_directory(destination)
        _clean_publish_temporary(destination)
        previous = validate_gallery(destination, product, version, source_commit, allow_retained=True)
        # Preflight every collision before writing any new image.
        additional = len(_canonical(manifest))
        for entry in manifest["screenshots"]:
            current = destination / entry["file"]
            if current.exists() or current.is_symlink():
                if _read_regular(current, MAX_IMAGE) != _read_regular(source / entry["file"], MAX_IMAGE):
                    raise GalleryError("An immutable screenshot filename already has different bytes.")
            else:
                additional += entry["bytes"]
        if previous == manifest:
            return _receipt(manifest, destination, "unchanged")
        _require_space(galleries, additional)
        for entry in manifest["screenshots"]:
            _install_image(destination / entry["file"], _read_regular(source / entry["file"], MAX_IMAGE))
        _write_atomic(destination / MANIFEST_NAME, _canonical(manifest))
    else:
        _require_space(galleries, sum(entry["bytes"] for entry in manifest["screenshots"]) + len(_canonical(manifest)))
        with tempfile.TemporaryDirectory(prefix=".gallery-", dir=galleries) as scratch:
            candidate = Path(scratch) / "gallery"
            candidate.mkdir(mode=0o755)
            candidate.chmod(0o755)
            for entry in manifest["screenshots"]:
                _install_image(candidate / entry["file"], _read_regular(source / entry["file"], MAX_IMAGE))
            _write_atomic(candidate / MANIFEST_NAME, _canonical(manifest))
            candidate.rename(destination)
            _sync_directory(galleries)
    return _receipt(manifest, destination, "published")


def read_gallery(root, product, version, expected_source_commit=None):
    """Read a validated public gallery, or return None when no gallery exists."""
    _identity(product, version, expected_source_commit)
    root = _directory(root)
    public = _directory(root / "public")
    galleries = public / "screenshots"
    if not galleries.exists() and not galleries.is_symlink():
        return None
    galleries = _public_directory(galleries)
    directory = galleries / version
    if not directory.exists() and not directory.is_symlink():
        return None
    _public_directory(directory)
    return validate_gallery(directory, product, version, expected_source_commit, allow_retained=True)
