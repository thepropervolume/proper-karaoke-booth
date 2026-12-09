import copy
import hashlib
import io
import json
import os
from pathlib import Path
import tarfile
import tempfile
import time
import unittest
from unittest.mock import patch

from PIL import Image, PngImagePlugin
import gallery


VERSION = "0.10.39"
COMMIT = "a" * 40
SESSION = f"123.1.v{VERSION}.{COMMIT}"


def image_bytes(format="PNG", color="navy", size=(320, 320), **options):
    output = io.BytesIO()
    Image.new("RGB", size, color).save(output, format=format, **options)
    return output.getvalue()


def bundle(images=None, *, product="booth", version=VERSION, commit=COMMIT):
    if images is None:
        images = [("library", "png", image_bytes())]
    records, files = [], {}
    for name, extension, body in images:
        filename = f"screenshot-{product}-{name}-{hashlib.sha256(body).hexdigest()[:12]}.{extension}"
        records.append({"file": filename, "alt": "Song library", "caption": "A fictional demonstration.",
                        "platform": "windows", "theme": "dark", "width": 320, "height": 320,
                        "bytes": len(body), "sha256": hashlib.sha256(body).hexdigest()})
        files[filename] = body
    manifest = {"schemaVersion": 1, "product": product, "version": version,
                "sourceCommit": commit, "screenshots": records}
    files[gallery.MANIFEST_NAME] = json.dumps(manifest).encode()
    return manifest, files


def archive(files, *, format=tarfile.USTAR_FORMAT, mode="w", additions=()):
    output = io.BytesIO()
    with tarfile.open(fileobj=output, mode=mode, format=format) as tar:
        entries = list(files.items()) + list(additions)
        for name, body in entries:
            member = tarfile.TarInfo(name)
            if isinstance(body, bytes):
                member.size = len(body)
                tar.addfile(member, io.BytesIO(body))
            else:
                member.type = body
                member.linkname = "screenshots.json"
                tar.addfile(member)
    return output.getvalue()


class GalleryTests(unittest.TestCase):
    def setUp(self):
        self.decoder_path = patch.object(gallery, "PILLOW_DIRECTORY", Path(__file__).resolve().parent / ".tooling" / "pillow")
        self.decoder_path.start()
        self.addCleanup(self.decoder_path.stop)
        self.temporary = tempfile.TemporaryDirectory()
        self.root = Path(self.temporary.name)
        self.public = self.root / "public"
        self.public.mkdir()
        self.manifest, self.files = bundle()

    def tearDown(self):
        self.temporary.cleanup()

    def release(self, *, version=VERSION, commit=COMMIT):
        directory = self.public / f"v{version}"
        directory.mkdir(exist_ok=True)
        body = json.dumps({"version": version, "sourceCommit": commit, "assets": []}).encode()
        (directory / "release-manifest.json").write_bytes(body)
        (directory / "SHA256SUMS.txt").write_bytes(b"immutable checksum receipt\n")
        (directory / "installer.exe").write_bytes(b"immutable package\n")
        (self.public / ".latest.map").write_bytes(b"immutable alias map\n")
        return directory

    def stage(self, files=None, *, session=SESSION, **kwargs):
        return gallery.stage_gallery(self.root, "booth", VERSION, COMMIT, session,
                                     io.BytesIO(archive(self.files if files is None else files)), **kwargs)

    def promote(self, session=SESSION):
        return gallery.promote_gallery(self.root, "booth", VERSION, COMMIT, session)

    def test_future_stage_then_publish_and_idempotent_retries_preserve_packages(self):
        first = self.stage()
        self.assertEqual(first["status"], "staged")
        self.assertEqual(self.stage()["status"], "unchanged")
        self.assertIsNone(gallery.read_gallery(self.root, "booth", VERSION))
        with self.assertRaises(gallery.GalleryError):
            self.promote()
        release = self.release()
        before = {path: path.read_bytes() for path in release.iterdir()}
        before[self.public / ".latest.map"] = (self.public / ".latest.map").read_bytes()
        published = self.promote()
        self.assertEqual(published["status"], "published")
        self.assertEqual(published["sha256"], first["sha256"])
        self.assertEqual(self.promote()["status"], "unchanged")
        self.assertEqual(gallery.read_gallery(self.root, "booth", VERSION, COMMIT), self.manifest)
        self.assertEqual({path: path.read_bytes() for path in before}, before)
        self.assertEqual((self.root / "gallery-incoming").stat().st_mode & 0o777, 0o700)
        directory = Path(published["directory"])
        self.assertEqual(directory.stat().st_mode & 0o777, 0o755)
        for path in directory.iterdir():
            self.assertEqual(path.stat().st_mode & 0o777, 0o644)
            self.assertEqual(path.stat().st_nlink, 1)

    def test_png_and_jpeg_and_studio(self):
        manifest, files = bundle([("library", "jpg", image_bytes("JPEG")), ("queue", "png", image_bytes())], product="studio")
        result = gallery.stage_gallery(self.root, "studio", VERSION, COMMIT, SESSION, io.BytesIO(archive(files)))
        self.assertEqual(result["count"], 2)
        self.release()
        gallery.promote_gallery(self.root, "studio", VERSION, COMMIT, SESSION)
        self.assertEqual(gallery.read_gallery(self.root, "studio", VERSION), manifest)

    def test_private_publisher_umask_keeps_gallery_public_and_staging_private(self):
        self.release()
        previous_umask = os.umask(0o077)
        try:
            self.stage()
            result = self.promote()
        finally:
            os.umask(previous_umask)
        directory = Path(result["directory"])
        self.assertEqual(directory.parent.stat().st_mode & 0o777, 0o755)
        self.assertEqual(directory.stat().st_mode & 0o777, 0o755)
        self.assertEqual((self.root / "gallery-incoming").stat().st_mode & 0o777, 0o700)
        self.assertEqual((self.root / "gallery-incoming" / SESSION).stat().st_mode & 0o777, 0o700)
        self.assertTrue(all(file.stat().st_mode & 0o777 == 0o644 for file in directory.iterdir()))

    def test_unexpected_existing_public_permissions_fail_without_chmod(self):
        self.release()
        self.stage()
        directory = self.public / "screenshots"
        directory.mkdir(mode=0o700)
        with self.assertRaises(gallery.GalleryError):
            self.promote()
        self.assertEqual(directory.stat().st_mode & 0o777, 0o700)
        self.assertFalse((directory / VERSION).exists())

    def test_schema_rejects_unsupported_or_unbounded_inputs(self):
        mutations = [lambda m: m.update(extra="x"), lambda m: m.update(schemaVersion=True),
                     lambda m: m.update(sourceCommit=None), lambda m: m.update(version="01.2.3"),
                     lambda m: m.update(product="studio"), lambda m: m.update(screenshots=[]),
                     lambda m: m.update(screenshots=m["screenshots"] * 25),
                     lambda m: m["screenshots"][0].update(url="https://example.com/image.png"),
                     lambda m: m["screenshots"][0].update(file="../screenshot-booth-x.png"),
                     lambda m: m["screenshots"][0].update(file="screenshot-studio-x.png"),
                     lambda m: m["screenshots"][0].update(file="screenshot-booth-x.svg"),
                     lambda m: m["screenshots"][0].update(width=True),
                     lambda m: m["screenshots"][0].update(width=4097),
                     lambda m: m["screenshots"][0].update(height=319),
                     lambda m: m["screenshots"][0].update(bytes=gallery.MAX_IMAGE + 1),
                     lambda m: m["screenshots"][0].update(sha256="A" * 64),
                     lambda m: m["screenshots"][0].update(alt="private\npath"),
                     lambda m: m["screenshots"][0].update(alt="x" * 241),
                     lambda m: m["screenshots"][0].update(caption="x" * 121),
                     lambda m: m["screenshots"][0].update(caption=" caption"),
                     lambda m: m["screenshots"][0].update(alt="alt "),
                     lambda m: m["screenshots"][0].update(theme="../night"),
                     lambda m: m["screenshots"][0].update(theme="x" * 25),
                     lambda m: m["screenshots"][0].update(platform="Windows"),
                     lambda m: m["screenshots"][0].update(platform="windows/x64"),
                     lambda m: m["screenshots"][0].update(platform="x" * 41)]
        for mutate in mutations:
            with self.subTest(mutate=mutate):
                manifest = copy.deepcopy(self.manifest)
                mutate(manifest)
                with self.assertRaises(gallery.GalleryError):
                    gallery.validate_manifest(json.dumps(manifest).encode(), "booth", VERSION, COMMIT)
        with self.assertRaises(gallery.GalleryError):
            gallery.validate_manifest(b" " * (gallery.MAX_JSON + 1), "booth", VERSION, COMMIT)
        with self.assertRaises(gallery.GalleryError):
            gallery.validate_manifest(b'{"schemaVersion":1,"schemaVersion":1}', "booth", VERSION)
        manifest = copy.deepcopy(self.manifest)
        manifest["screenshots"] = []
        for index in range(9):
            entry = dict(self.manifest["screenshots"][0], file=f"screenshot-booth-x{index}.png", bytes=gallery.MAX_IMAGE)
            manifest["screenshots"].append(entry)
        with self.assertRaises(gallery.GalleryError):
            gallery.validate_manifest(json.dumps(manifest).encode(), "booth", VERSION)

    def test_archive_rejects_non_ustar_compression_and_unsafe_members(self):
        bad = [archive(self.files, mode="w:gz"), archive(self.files, format=tarfile.GNU_FORMAT),
               archive(self.files, additions=[("../outside", b"bad")]),
               archive(self.files, additions=[("unexpected.txt", b"bad")]),
               archive(self.files, additions=[("screenshots.json", b"duplicate")]),
               archive(self.files, additions=[("screenshot-booth-link.png", tarfile.SYMTYPE)]),
               archive(self.files, additions=[("screenshot-booth-hard.png", tarfile.LNKTYPE)]),
               archive(self.files, additions=[("screenshot-booth-dir.png", tarfile.DIRTYPE)]),
               archive(self.files, additions=[("screenshot-booth-device.png", tarfile.CHRTYPE)]),
               archive(self.files, format=tarfile.PAX_FORMAT, additions=[("a" * 110, b"pax")]),
               archive(self.files) + b"trailer", archive(self.files) + archive(self.files), archive(self.files)[:513]]
        for index, body in enumerate(bad):
            with self.subTest(case=index):
                with self.assertRaises(gallery.GalleryError):
                    gallery.stage_gallery(self.root, "booth", VERSION, COMMIT, SESSION, io.BytesIO(body))
                self.assertFalse((self.root / "gallery-incoming" / SESSION).exists())
                self.assertFalse(list((self.root / "gallery-incoming").glob(".upload-*")))

    def test_missing_extra_corrupt_and_mismatched_images(self):
        filename = self.manifest["screenshots"][0]["file"]
        variants = []
        missing = dict(self.files)
        del missing[filename]
        variants.append(missing)
        variants.append(dict(self.files, **{"screenshot-booth-extra.png": image_bytes()}))
        variants.append(dict(self.files, **{filename: self.files[filename][:-10]}))
        manifest = copy.deepcopy(self.manifest)
        manifest["screenshots"][0]["width"] = 321
        variants.append(dict(self.files, **{"screenshots.json": json.dumps(manifest).encode()}))
        for files in variants:
            with self.assertRaises(gallery.GalleryError):
                self.stage(files)
        body = b"\xff\xd8" + b"not a JPEG" * 100 + b"\xff\xd9"
        _, files = bundle([("corrupt", "jpg", body)])
        with self.assertRaises(gallery.GalleryError):
            self.stage(files)
        _, files = bundle([("wrong-format", "jpg", image_bytes())])
        with self.assertRaises(gallery.GalleryError):
            self.stage(files)

    def test_private_metadata_and_animation_rejected(self):
        exif = Image.Exif()
        exif[0x010E] = "private metadata"
        pnginfo = PngImagePlugin.PngInfo()
        pnginfo.add_text("private", "value")
        for extension, body in [("jpg", image_bytes("JPEG", exif=exif)), ("png", image_bytes(pnginfo=pnginfo))]:
            _, files = bundle([("metadata", extension, body)])
            with self.assertRaises(gallery.GalleryError):
                self.stage(files)
        animated = io.BytesIO()
        Image.new("RGB", (320, 320), "red").save(animated, format="PNG", save_all=True,
                                              append_images=[Image.new("RGB", (320, 320), "blue")], duration=100)
        _, files = bundle([("animation", "png", animated.getvalue())])
        with self.assertRaises(gallery.GalleryError):
            self.stage(files)

    def test_only_public_capture_date_png_text_is_permitted(self):
        accepted = PngImagePlugin.PngInfo()
        for key, value in [("date:create", "2026-12-09T05:06:07+00:00"),
                           ("date:modify", "2026-12-09T05:06:07.123456Z"),
                           ("date:timestamp", "2026-12-09T05:06:07Z")]:
            accepted.add_text(key, value)
        _, files = bundle([("capture-date", "png", image_bytes(pnginfo=accepted))])
        self.assertEqual(self.stage(files)["status"], "staged")
        denied = [("path", "/home/operator/private"), ("date:create", "/private/path"),
                  ("date:modify", "2026-13-09T05:06:07Z"),
                  ("date:modify", "2026-02-30T05:06:07Z"),
                  ("date:timestamp", "2026-12-09T05:06:07+01:00"),
                  ("date:create", "2026-12-09T05:06:07"),
                  ("date:create", "2026-12-09T05:06:07Z private"),
                  ("date:create", "2026-12-09T05:06:07Z\n")]
        for key, value in denied:
            with self.subTest(key=key, value=value):
                metadata = PngImagePlugin.PngInfo()
                metadata.add_text(key, value)
                _, files = bundle([("bad-metadata", "png", image_bytes(pnginfo=metadata))])
                with self.assertRaises(gallery.GalleryError):
                    self.stage(files, session=SESSION.replace("123.1.", "129.1."))

    def test_text_limits_match_javascript_renderer_units_and_trim(self):
        for field, value in [("alt", "\U0001f3a4" * 121), ("caption", "\U0001f3a4" * 61),
                             ("alt", "\ufeffLibrary"), ("caption", "Library\ufeff")]:
            manifest = copy.deepcopy(self.manifest)
            manifest["screenshots"][0][field] = value
            with self.assertRaises(gallery.GalleryError):
                gallery.validate_manifest(json.dumps(manifest).encode(), "booth", VERSION)

    def test_same_session_different_content_fails_and_new_session_refresh_retains_old_images(self):
        self.release()
        self.stage()
        self.promote()
        manifest, files = bundle([("queue", "png", image_bytes(color="red"))])
        with self.assertRaises(gallery.GalleryError):
            self.stage(files)
        session = SESSION.replace("123.1.", "124.1.")
        self.stage(files, session=session)
        result = self.promote(session)
        directory = Path(result["directory"])
        self.assertTrue((directory / self.manifest["screenshots"][0]["file"]).exists())
        self.assertEqual(gallery.read_gallery(self.root, "booth", VERSION), manifest)

    def test_refresh_manifest_last_failure_preserves_existing_gallery_and_retry(self):
        self.release()
        self.stage()
        original = Path(self.promote()["directory"])
        old_manifest = (original / "screenshots.json").read_bytes()
        manifest, files = bundle([("new", "png", image_bytes(color="red"))])
        session = SESSION.replace("123.1.", "125.1.")
        self.stage(files, session=session)
        real_write = gallery._write_atomic
        def fail_public_manifest(path, *args, **kwargs):
            if path == original / "screenshots.json":
                self.assertTrue((original / manifest["screenshots"][0]["file"]).exists())
                raise OSError("simulated manifest replace failure")
            return real_write(path, *args, **kwargs)
        with patch.object(gallery, "_write_atomic", side_effect=fail_public_manifest):
            with self.assertRaises(OSError):
                self.promote(session)
        self.assertEqual((original / "screenshots.json").read_bytes(), old_manifest)
        self.assertEqual(gallery.read_gallery(self.root, "booth", VERSION), self.manifest)
        self.assertEqual(self.promote(session)["status"], "published")
        self.assertEqual(gallery.read_gallery(self.root, "booth", VERSION), manifest)

    def test_first_publish_failure_leaves_no_partial_version(self):
        self.release()
        self.stage()
        with patch.object(gallery, "_install_image", side_effect=OSError("simulated copy failure")):
            with self.assertRaises(OSError):
                self.promote()
        self.assertFalse((self.public / "screenshots" / VERSION).exists())
        self.assertFalse(list((self.public / "screenshots").glob(".gallery-*")))

    def test_immutable_name_collision_preflight_changes_nothing(self):
        self.release()
        self.stage()
        directory = Path(self.promote()["directory"])
        name = self.manifest["screenshots"][0]["file"]
        new_manifest, files = bundle([("new", "png", image_bytes(color="green")), ("collision", "png", image_bytes(color="red"))])
        collision = new_manifest["screenshots"][1]
        body = files.pop(collision["file"])
        collision["file"] = name
        files[name] = body
        files["screenshots.json"] = json.dumps(new_manifest).encode()
        session = SESSION.replace("123.1.", "126.1.")
        self.stage(files, session=session)
        before = {file.name: file.read_bytes() for file in directory.iterdir()}
        with self.assertRaises(gallery.GalleryError):
            self.promote(session)
        self.assertEqual({file.name: file.read_bytes() for file in directory.iterdir()}, before)

    def test_published_source_must_match(self):
        self.stage()
        self.release(commit="b" * 40)
        with self.assertRaises(gallery.GalleryError):
            self.promote()
        self.assertFalse((self.public / "screenshots").exists())

    def test_path_symlink_hardlink_permissions_and_session_attacks(self):
        for session in ("../outside", "1.1.v0.10.38." + COMMIT, "1.1.v" + VERSION + "." + "b" * 40, "01.1.v" + VERSION + "." + COMMIT):
            with self.assertRaises(gallery.GalleryError):
                self.stage(session=session)
        self.stage()
        staged = self.root / "gallery-incoming" / SESSION
        filename = self.manifest["screenshots"][0]["file"]
        file = staged / filename
        backup = self.root / "backup.png"
        file.rename(backup)
        file.symlink_to(backup)
        with self.assertRaises(gallery.GalleryError):
            gallery.validate_gallery(staged, "booth", VERSION)
        file.unlink()
        os.link(backup, file)
        with self.assertRaises(gallery.GalleryError):
            gallery.validate_gallery(staged, "booth", VERSION)
        file.unlink()
        backup.rename(file)
        file.chmod(0o666)
        with self.assertRaises(gallery.GalleryError):
            gallery.validate_gallery(staged, "booth", VERSION)
        file.chmod(0o600)
        self.release()
        (self.public / "screenshots").symlink_to(self.root / "elsewhere")
        with self.assertRaises(gallery.GalleryError):
            self.promote()

    def test_staging_ttl_quota_and_disk_reserve(self):
        now = time.time()
        self.stage(now=now)
        staged = self.root / "gallery-incoming" / SESSION
        os.utime(staged, (now - gallery.STAGING_TTL - 1, now - gallery.STAGING_TTL - 1))
        session = SESSION.replace("123.1.", "127.1.")
        self.stage(session=session, now=now)
        self.assertFalse(staged.exists())
        with patch.object(gallery, "STAGING_QUOTA", 1):
            with self.assertRaises(gallery.GalleryError):
                self.stage()
        with patch.object(gallery.shutil, "disk_usage", return_value=type("Disk", (), {"free": 1})()):
            with self.assertRaises(gallery.GalleryError):
                self.stage()

    def test_missing_decoder_fails_closed(self):
        with patch.object(gallery, "_decoder", side_effect=gallery.GalleryError("decoder unavailable")):
            with self.assertRaises(gallery.GalleryError):
                self.stage()
        self.assertFalse((self.root / "gallery-incoming" / SESSION).exists())

    def test_real_producer_platform_and_theme_slugs(self):
        for platform, theme in [("desktop", "night"), ("android", "day"), ("windows-x64", "night"),
                                ("linux-x64", "day"), ("macos-arm64", "night")]:
            manifest = copy.deepcopy(self.manifest)
            manifest["screenshots"][0].update(platform=platform, theme=theme)
            self.assertEqual(gallery.validate_manifest(json.dumps(manifest).encode(), "booth", VERSION), manifest)

    def test_fixed_decoder_directory_fails_closed_for_untrusted_locations(self):
        with patch.object(gallery, "PILLOW_DIRECTORY", self.root / "missing"):
            with self.assertRaises(gallery.GalleryError):
                gallery._decoder()
        link = self.root / "linked"
        link.symlink_to(Path(__file__).resolve().parent / ".tooling" / "pillow")
        with patch.object(gallery, "PILLOW_DIRECTORY", link):
            with self.assertRaises(gallery.GalleryError):
                gallery._decoder()
        fake = self.root / "fake"
        fake.mkdir(mode=0o777)
        fake.chmod(0o777)
        with patch.object(gallery, "PILLOW_DIRECTORY", fake):
            with self.assertRaises(gallery.GalleryError):
                gallery._decoder()
        import PIL
        with patch.object(PIL, "__file__", str(self.root / "untrusted.py")):
            with self.assertRaises(gallery.GalleryError):
                gallery._decoder()

    def test_promotion_rechecks_disk_reserve(self):
        self.release()
        self.stage()
        with patch.object(gallery.shutil, "disk_usage", return_value=type("Disk", (), {"free": gallery.DISK_RESERVE})()):
            with self.assertRaises(gallery.GalleryError):
                self.promote()
        self.assertFalse((self.public / "screenshots" / VERSION).exists())

    def test_retry_recovers_only_known_interrupted_publication_temporaries(self):
        self.release()
        self.stage()
        directory = Path(self.promote()["directory"])
        galleries = directory.parent
        orphan = galleries / ".gallery-abcdefgh"
        orphan.mkdir(mode=0o700)
        (orphan / "partial").write_bytes(b"uncommitted first publish")
        filename = self.manifest["screenshots"][0]["file"]
        temporary = directory / ".gallery-abcdefg1"
        os.link(directory / filename, temporary)
        (directory / ".gallery-abcdefg2").write_bytes(b"uncommitted manifest")
        self.assertEqual((directory / filename).stat().st_nlink, 2)
        self.assertEqual(self.promote()["status"], "unchanged")
        self.assertEqual((directory / filename).stat().st_nlink, 1)
        self.assertFalse(orphan.exists())
        self.assertFalse(list(directory.glob(".gallery-*")))
        self.assertEqual(gallery.read_gallery(self.root, "booth", VERSION), self.manifest)


if __name__ == "__main__":
    unittest.main()
