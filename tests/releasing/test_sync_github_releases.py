import importlib.util
import contextlib
import copy
import hashlib
import io
import json
import unittest
from pathlib import Path
from unittest.mock import patch


spec = importlib.util.spec_from_file_location(
    "sync_releases", Path(__file__).resolve().parents[2] / "scripts" / "sync-github-releases.py"
)
mirror = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mirror)
SITE = mirror.SITE
COMMIT = "d" * 40


class ReleaseIndexTest(unittest.TestCase):
    def test_index_includes_current_studio_release_from_its_manifest_link(self):
        html = """
        <a href="v0.22.1/release-manifest.json">Release manifest</a>
        <a href="v0.22.0/">Version 0.22.0</a>
        <a href="https://example.com/studio/v9.0.0/">Unrelated</a>
        """
        self.assertEqual(mirror.index_versions("studio", html), {
            "0.22.0": SITE + "/studio/v0.22.0/",
            "0.22.1": SITE + "/studio/v0.22.1/",
        })

    def test_index_distinguishes_retained_and_archived_binaries(self):
        html = """
        <a href="./v0.10.33/RELEASE_NOTES.md">Notes</a>
        <a href="./archive/v0.10.28/">Older release</a>
        """
        self.assertEqual(mirror.index_versions("booth", html), {
            "0.10.33": SITE + "/booth/v0.10.33/",
            "0.10.28": SITE + "/booth/archive/v0.10.28/",
        })

    def test_regular_sync_does_not_discover_the_beta_channel(self):
        html = '<a href="/booth/beta/v0.10.48/">Beta 1</a><a href="v0.10.45/">Current</a>'
        self.assertEqual(mirror.index_versions("booth", html), {"0.10.45": SITE + "/booth/v0.10.45/"})

    def test_github_hosted_beta_sync_only_updates_the_pinned_gallery(self):
        with patch.object(mirror, "json_request", return_value={"hosting": "github"}) as request:
            with patch.object(mirror, "sync_gallery") as gallery:
                mirror.sync_beta("booth", True, "0.10.48", COMMIT, "fixture-token", "v1.0.0-beta.1")
                request.assert_called_once_with(SITE + "/booth/beta/v0.10.48/release-manifest.json")
                gallery.assert_called_once_with("booth", True, "0.10.48", COMMIT, "fixture-token", "v1.0.0-beta.1")

    def test_beta_manifest_must_match_the_requested_release_tag_and_channel(self):
        root = SITE + "/booth/beta/v0.10.48/"
        manifest = {"tag": "v1.0.0-beta.2", "channel": "beta", "version": "0.10.48", "sourceCommit": COMMIT}
        with patch.object(mirror, "request", return_value=(json.dumps(manifest).encode(), {})):
            with self.assertRaisesRegex(ValueError, "Unexpected Booth tag"):
                mirror.load_release("booth", "0.10.48", root, [], "v1.0.0-beta.1")
        manifest["tag"] = "v1.0.0-beta.1"
        manifest["channel"] = "stable"
        with patch.object(mirror, "request", return_value=(json.dumps(manifest).encode(), {})):
            with self.assertRaisesRegex(ValueError, "beta release identity"):
                mirror.load_release("booth", "0.10.48", root, [], "v1.0.0-beta.1")

    def test_links_keep_page_order_and_only_accept_pinned_manifest_artifacts(self):
        root = SITE + "/booth/v0.10.33/"
        page = """
        <section><h2>Windows</h2><a href="./setup.exe"><strong>Windows installer</strong><span>190 MB</span></a></section>
        <details><summary>Checksums and build receipts</summary><a href="SHA256SUMS.txt">SHA-256 checksums</a></details>
        <a href="./setup.exe">Duplicate link</a>
        <a href="../v0.10.32/portable.zip">Different version</a>
        <a href="https://example.com/portable.zip">Different host</a>
        <a href="portable.zip#other">Different target</a>
        """
        links = mirror.release_links(root, page, {"setup.exe": 30, "SHA256SUMS.txt": 5, "portable.zip": 9})
        self.assertEqual(list(links.values()), [
            ("Windows", "Windows installer", root + "setup.exe", 30),
            ("Checksums and build receipts", "SHA-256 checksums", root + "SHA256SUMS.txt", 5),
        ])

    def test_archived_release_keeps_notes_and_metadata_without_installers(self):
        root = SITE + "/booth/archive/v0.10.28/"
        raw = json.dumps({"tag": "v0.10.28", "version": "0.10.28", "sourceCommit": COMMIT,
                          "artifacts": [{"file": "setup.exe", "bytes": 30, "sha256": "a" * 64}]}).encode()
        files = {
            root: b'<a href="release-manifest.json">Release manifest</a>',
            root + "release-manifest.json": raw,
            root + "RELEASE_NOTES.md": b"Archived release notes",
        }
        with patch.object(mirror, "request", side_effect=lambda url, **_: (files[url], {})):
            got = mirror.load_release("booth", "0.10.28", root, [])
        self.assertEqual(got[:3], (COMMIT, True, "Archived release notes"))
        self.assertEqual([link[2] for link in got[3]], [root + "release-manifest.json", root + "RELEASE_NOTES.md"])

    def test_canonical_studio_archive_preserves_original_metadata_links(self):
        version = "0.26.4"
        root = SITE + f"/studio/v{version}/"
        installer = "tpv-karaoke-studio-0.26.4-macos-x64.dmg"
        raw = json.dumps({"version": version, "sourceCommit": COMMIT,
                          "assets": [{"name": installer, "bytes": 30, "sha256": "a" * 64}]}).encode()
        marker = {"version": version, "retiredAt": "2026-12-21T23:52:12.595696+00:00",
                  "retainedDownloadVersions": ["0.27.2", "0.27.1", "0.27.0", "0.26.8", "0.26.7"],
                  "originalManifestUnchanged": True}
        page = b"""
            <h2>Release history</h2>
            <a href="original-download-page.html.txt">Original download page (text)</a>
            <a href="SHA256SUMS.txt">Original checksums</a>
            <a href="release-manifest.json">Release manifest</a>
        """
        files = {
            root: page,
            root + "retired-downloads.json": json.dumps(marker).encode(),
            root + "release-manifest.json": raw,
        }
        requested = []

        def local_request(url, **options):
            requested.append(url)
            return files.get(url) if options.get("missing") else files[url], {}

        with patch.object(mirror, "request", side_effect=local_request):
            got = mirror.load_release("studio", version, root, [])
            self.assertEqual(got[:3], (COMMIT, True, ""))
            self.assertEqual([link[2] for link in got[3]], [root + "original-download-page.html.txt",
                root + "SHA256SUMS.txt", root + "release-manifest.json"])
            self.assertNotIn(root + installer, requested)
            block = mirror.download_block("studio", root, True, got[3])
            self.assertIn(mirror.ARCHIVED, block)
            self.assertNotIn(installer, block)
            files[root] += f'<a href="{installer}">Old installer</a>'.encode()
            with self.assertRaisesRegex(ValueError, "still offers installers"):
                mirror.load_release("studio", version, root, [])
            del files[root + "retired-downloads.json"]
            files[root] = page
            with self.assertRaisesRegex(ValueError, "Unexpected hosted links"):
                mirror.load_release("studio", version, root, [])

    def test_studio_retirement_marker_must_match_the_canonical_release(self):
        version = "0.8.0"
        root = SITE + f"/studio/v{version}/"
        valid = {"version": version, "retiredAt": "2026-12-21T23:52:12.595696+00:00",
                 "retainedDownloadVersions": ["0.9.0"], "originalManifestUnchanged": True}
        for change in (
            {"version": "0.7.0"}, {"originalManifestUnchanged": 1},
            {"retainedDownloadVersions": [version]}, {"retainedDownloadVersions": ["bad"]},
            {"retainedDownloadVersions": ["0.9.0", "0.9.0"]}, {"retainedDownloadVersions": []},
            {"retiredAt": "bad"}, {"retiredAt": "2026-12-21T23:52:12"},
        ):
            with self.subTest(change=change):
                with patch.object(mirror, "request", return_value=(json.dumps({**valid, **change}).encode(), {})):
                    with self.assertRaisesRegex(ValueError, "Invalid Studio|Invalid retained"):
                        mirror.release_is_archived("studio", version, root)
        with patch.object(mirror, "request", return_value=(b"null", {})):
            with self.assertRaisesRegex(ValueError, "Invalid Studio retirement marker"):
                mirror.release_is_archived("studio", version, root)
        with patch.object(mirror, "request", return_value=(None, {})):
            self.assertFalse(mirror.release_is_archived("studio", version, root))
            mirror.request.assert_called_once_with(root + "retired-downloads.json", missing=True, maximum=64 * 1024)
        with patch.object(mirror, "request", return_value=(json.dumps(valid).encode(), {})):
            self.assertTrue(mirror.release_is_archived("studio", version, root))
        with patch.object(mirror, "request") as request:
            self.assertFalse(mirror.release_is_archived("booth", version, SITE + f"/booth/v{version}/"))
            self.assertTrue(mirror.release_is_archived("booth", version, SITE + f"/booth/archive/v{version}/"))
            request.assert_not_called()

    def test_sync_repairs_managed_studio_archives_and_backfills_retired_versions(self):
        active = ["0.9.5", "0.9.4", "0.9.3", "0.9.2", "0.9.1"]
        retired = ["0.9.0", "0.8.0"]
        index = "".join(f'<a href="v{version}/">Version {version}</a>' for version in active + retired).encode()
        links = {version: [("Files", "Release manifest", f"{SITE}/studio/v{version}/release-manifest.json", None)]
                 for version in active + retired}
        managed = {f"v{version}": {"body": mirror.release_body("Handwritten notes", "",
                    mirror.download_block("studio", f"{SITE}/studio/v{version}/", False, links[version])),
                    "draft": False, "immutable": False} for version in active + retired[1:]}

        def load(product, version, page, fallback):
            self.assertEqual(page, f"{SITE}/{product}/v{version}/")
            return COMMIT, version in retired, "", links[version]

        with (patch.object(mirror, "request", return_value=(index, {})),
              patch.object(mirror, "archived_versions", return_value=set(retired)),
              patch.object(mirror, "load_release", side_effect=load) as load_release,
              patch.object(mirror, "load_gallery", return_value=None),
              patch.object(mirror, "GitHub") as github,
              patch.object(mirror, "verify_link") as verify,
              contextlib.redirect_stdout(io.StringIO()) as output):
            api = github.return_value
            api.releases.return_value = managed
            api.tag_commit.return_value = COMMIT
            mirror.sync("studio", False, None, None, None)
            self.assertIn("Create studio v0.9.0", output.getvalue())
            self.assertIn("Update studio v0.8.0", output.getvalue())
            self.assertEqual({call.args[1] for call in load_release.call_args_list}, set(active + retired))
            self.assertEqual({call.args[0][2] for call in verify.call_args_list},
                             {links[version][0][2] for version in retired})
            api.write.assert_not_called()

    def test_studio_fallback_names_its_own_version(self):
        name = "tpv-karaoke-studio-0.8.0-macos-arm64.dmg"
        earlier = SITE + "/studio/v0.8.0/"
        html = f'<h2>Latest builds for other platforms</h2><a href="v0.8.0/{name}"><strong>macOS Apple silicon DMG</strong></a>'
        manifest = {"version": "0.8.0", "assets": [{"name": name, "bytes": 30, "sha256": "a" * 64}]}
        with patch.object(mirror, "json_request", return_value=manifest):
            links = mirror.studio_fallbacks(html, "0.22.1", {"0.8.0": earlier})
            with self.assertRaisesRegex(ValueError, "retired downloads"):
                mirror.studio_fallbacks(html, "0.22.1", {"0.8.0": earlier}, {"0.8.0"})
        self.assertEqual(links, [("Latest builds for other platforms", "macOS Apple silicon DMG (v0.8.0)", earlier + name, 30)])

    def test_refresh_leaves_written_notes_and_other_content_in_place(self):
        initial = mirror.release_body("Handwritten notes", "Hosted notes", f"{mirror.START}\nOld links\n{mirror.END}")
        revised = f"{mirror.START}\nNew links\n{mirror.END}"
        updated = mirror.release_body(initial + "\n\nA note added after publication.", "", revised)
        self.assertEqual(updated, f"Handwritten notes\n\n{revised}\n\nA note added after publication.")
        self.assertEqual(mirror.release_body(updated, "Other hosted notes", revised), updated)
        with self.assertRaisesRegex(ValueError, "Malformed"):
            mirror.release_body("Broken body " + mirror.START, "", revised)

    def test_download_block_escapes_markdown_labels(self):
        block = mirror.download_block("booth", "https://example.com/v1.0.0/", False,
                                      [("Windows", "Special [build]", "https://example.com/build.exe", 47)])
        self.assertIn(r"[Special \[build\]](https://example.com/build.exe)", block)

    def test_mobile_download_link_appears_only_on_current_booth_downloads(self):
        page = "https://example.com/v1.0.0/"
        mobile = "[KaraBooth Mobile](https://thepropervolume.com/apps/karabooth/#/mobile)"
        self.assertIn(mobile, mirror.download_block("booth", page, False, []))
        self.assertNotIn(mobile, mirror.download_block("booth", page, True, []))
        self.assertNotIn(mobile, mirror.download_block("studio", page, False, []))

    def test_gallery_verifies_images_and_preserves_the_existing_release_prose(self):
        version, product = "0.26.3", "studio"
        root = f"{SITE}/{product}/screenshots/{version}/"
        image = b"fictional screenshot"
        name = "screenshot-studio-editing.png"
        manifest = json.dumps({"schemaVersion": 1, "product": product, "version": version, "sourceCommit": COMMIT,
            "screenshots": [{"file": name, "platform": "desktop", "bytes": len(image),
                "sha256": hashlib.sha256(image).hexdigest(), "alt": 'Preview of "Lyrics"', "caption": "Waveform & lyrics"}]}).encode()
        files = {root + "screenshots.json": (manifest, {}), root + name: (image, {"Content-Type": "image/png"})}
        with patch.object(mirror, "request", side_effect=lambda url, **_: files[url]):
            block = mirror.load_gallery(product, version, COMMIT)
            draft = mirror.with_gallery("Existing notes", block)
            self.assertTrue(draft.startswith("Existing notes\n\n"))
            self.assertIn("Preview of &quot;Lyrics&quot;", draft)
            self.assertIn("Waveform &amp; lyrics", draft)
            self.assertEqual(mirror.with_gallery(draft, block), draft)
            with self.assertRaisesRegex(ValueError, "identity"):
                mirror.load_gallery(product, version, "b" * 40)
            files[root + name] = (b"replacement bytes", {"Content-Type": "image/png"})
            with self.assertRaisesRegex(ValueError, "checksum"):
                mirror.load_gallery(product, version, COMMIT)


class ReleaseDisplayPolicyTest(unittest.TestCase):
    fixture = Path(__file__).resolve().parents[1] / "fixtures" / "release-gallery-1.1.0"
    original_commit = "80683f3f457b30a0787781a46ac6a48a68fd3e22"
    original_manifest_hash = "53bbbefe7a77c5d6f96eefd6bdc7f92008c664a858f37f6e4cb9a546d5e0642d"
    hidden_image = "screenshot-booth-mobile-web-karaoke-wrapped-f76a93b416b4.png"
    notes = "## Singer companion\n- Karaoke Wrapped summarizes recorded performance history by year."

    def setUp(self):
        self.raw_manifest = (self.fixture / "screenshots.json").read_bytes()
        self.assertEqual(hashlib.sha256(self.raw_manifest).hexdigest(), self.original_manifest_hash)
        self.gallery = json.loads(self.raw_manifest)
        self.assertEqual(self.gallery["sourceCommit"], self.original_commit)
        self.assertEqual(len(self.gallery["screenshots"]), 12)
        self.assertEqual(sum(row["file"] == self.hidden_image for row in self.gallery["screenshots"]), 1)
        self.images = {row["file"]: (self.fixture / row["file"]).read_bytes() for row in self.gallery["screenshots"]}
        self.requested = []

    def gallery_request(self, url, *, bad_hash=False, bad_mime=False, **options):
        self.requested.append(url)
        name = url.rsplit("/", 1)[-1]
        if name == "screenshots.json":
            version = url.rsplit("/", 2)[-2]
            return json.dumps({**self.gallery, "version": version}).encode(), {}
        image = self.images[name]
        if bad_hash and name == self.hidden_image:
            image = bytes([image[0] ^ 1]) + image[1:]
        mime = "text/plain" if bad_mime and name == self.hidden_image else "image/png"
        return image, {"Content-Type": mime}

    def existing_body(self):
        return ("Karaoke Wrapped intro from the original release.\n\n"
                f"{mirror.START}\nOriginal download links\n{mirror.END}\n\n"
                f"{mirror.GALLERY_START}\n<img src=\"{self.hidden_image}\">\n{mirror.GALLERY_END}\n\n"
                "Keep this editor note and the original source link.")

    def assert_corrected(self, body):
        self.assertIn("Year in Review", body)
        self.assertNotIn("Karaoke Wrapped", body)
        self.assertNotIn(self.hidden_image, body)
        self.assertEqual(body.count("<img "), 11)
        for name in self.images:
            if name != self.hidden_image:
                self.assertIn(name, body)

    def test_gallery_validates_all_originals_before_display_filtering(self):
        before = copy.deepcopy(self.gallery)
        with patch.object(mirror, "request", side_effect=self.gallery_request):
            block = mirror.load_gallery("booth", "1.1.0", self.original_commit)
        self.assertEqual(block.count("<img "), 11)
        self.assertNotIn(self.hidden_image, block)
        self.assertEqual({url.rsplit("/", 1)[-1] for url in self.requested}, {"screenshots.json", *self.images})
        self.assertEqual(self.gallery, before)
        self.assertEqual((self.fixture / "screenshots.json").read_bytes(), self.raw_manifest)

    def test_omitted_original_still_requires_checksum_and_mime(self):
        for kind, expected in [("bad_hash", "checksum"), ("bad_mime", "content type")]:
            with self.subTest(kind=kind), patch.object(mirror, "request", side_effect=lambda url, **options:
                    self.gallery_request(url, **options, **{kind: True})):
                with self.assertRaisesRegex(ValueError, expected):
                    mirror.load_gallery("booth", "1.1.0", self.original_commit)

    def test_other_versions_products_and_beta_preserve_original_display(self):
        for version, beta in [("1.0.0", False), ("1.1.1", False), ("1.1.0", True)]:
            with self.subTest(version=version, beta=beta), patch.object(mirror, "request", side_effect=self.gallery_request):
                block = mirror.load_gallery("booth", version, self.original_commit, beta)
                self.assertIn(self.hidden_image, block)
                self.assertEqual(block.count("<img "), 12)
                self.assertEqual(mirror.display_release_body("booth", version, self.notes, beta), self.notes)
        self.assertEqual(mirror.display_release_body("studio", "1.1.0", self.notes), self.notes)

    def test_screenshots_only_repairs_existing_intro_without_release_identity_changes(self):
        manifest = {"version": "1.1.0", "sourceCommit": self.original_commit}
        original = copy.deepcopy(manifest)
        existing = {"id": 23, "body": self.existing_body(), "draft": False, "immutable": False}
        with (patch.object(mirror, "json_request", return_value=manifest),
              patch.object(mirror, "request", side_effect=self.gallery_request),
              patch.object(mirror, "GitHub") as github,
              contextlib.redirect_stdout(io.StringIO())):
            api = github.return_value
            api.get.return_value = existing
            api.tag_commit.return_value = self.original_commit
            mirror.sync_gallery("booth", True, "1.1.0", self.original_commit, "fixture-token")
            api.write.assert_called_once()
            method, path, payload = api.write.call_args.args
            self.assertEqual((method, path, set(payload)), ("PATCH", "releases/23", {"body"}))
            self.assert_corrected(payload["body"])
            self.assertIn("Original download links", payload["body"])
            self.assertIn("Keep this editor note and the original source link.", payload["body"])
        self.assertEqual(manifest, original)
        self.assertIn("Karaoke Wrapped", existing["body"])

    def run_normal_sync(self, existing, *, retired=(), bad_hash=False, expected_version=None):
        versions = sorted({"1.1.1", *retired}, key=mirror.numeric, reverse=True) if retired else ["1.1.0"]
        releases = {f"v{version}": {"id": 23 + index, "body": self.existing_body(), "draft": False, "immutable": False}
                    for index, version in enumerate(versions)} if existing else {}
        original_releases = copy.deepcopy(releases)
        index = "".join(f'<a href="v{version}/">Version {version}</a>' for version in versions).encode()
        published = copy.deepcopy(releases)

        def hosted(url, **options):
            if url == SITE + "/booth/":
                return index, {}
            return self.gallery_request(url, **options, bad_hash=bad_hash)

        def loaded(product, version, page, fallback):
            return self.original_commit, version in retired, self.notes, [
                ("Files", "Release notes", page + "RELEASE_NOTES.md", len(self.notes.encode()))]

        def write(method, path, payload):
            if method == "PATCH":
                tag = next(key for key, row in published.items() if path == f"releases/{row['id']}")
                published[tag].update(payload)
            else:
                self.assertEqual((method, path), ("POST", "releases"))
                tag = payload["tag_name"]
                published[tag] = {"id": 99, **payload}

        with (patch.object(mirror, "request", side_effect=hosted),
              patch.object(mirror, "archived_versions", return_value=set(retired)),
              patch.object(mirror, "load_release", side_effect=loaded),
              patch.object(mirror, "GitHub") as github,
              patch.object(mirror, "verify_link"),
              contextlib.redirect_stdout(io.StringIO())):
            api = github.return_value
            api.releases.return_value = releases
            api.tag_commit.return_value = self.original_commit
            api.write.side_effect = write
            api.get.side_effect = lambda path, **_: published[path.rsplit("/", 1)[-1]]
            if bad_hash:
                with self.assertRaisesRegex(ValueError, "checksum"):
                    mirror.sync("booth", True, expected_version, self.original_commit if expected_version else None, "fixture-token")
                api.write.assert_not_called()
            else:
                mirror.sync("booth", True, expected_version, self.original_commit if expected_version else None, "fixture-token")
            writes = [call.args for call in api.write.call_args_list]
        self.assertEqual(releases, original_releases)
        return published, writes

    def test_normal_stable_sync_repairs_existing_prose_and_recreates_from_raw_notes(self):
        for existing in (True, False):
            with self.subTest(existing=existing):
                published, writes = self.run_normal_sync(existing)
                self.assertEqual(len(writes), 1)
                self.assert_corrected(published["v1.1.0"]["body"])
                if existing:
                    self.assertEqual(set(writes[0][2]), {"body"})
                    self.assertIn("Keep this editor note and the original source link.", published["v1.1.0"]["body"])
                else:
                    self.assertEqual(writes[0][2]["tag_name"], "v1.1.0")
                    self.assertEqual(writes[0][2]["target_commitish"], self.original_commit)
                    self.assertFalse(writes[0][2]["prerelease"])
        self.assertIn("Karaoke Wrapped", self.notes)
        self.assertNotIn("Year in Review", self.notes)

    def test_normal_sync_rejects_hidden_asset_tamper_before_any_write(self):
        self.run_normal_sync(True, bad_hash=True)

    def test_normal_sync_corrects_archived_1_1_0_wording_without_loading_its_gallery(self):
        published, writes = self.run_normal_sync(True, retired={"1.1.0"})
        self.assertNotIn("Karaoke Wrapped", published["v1.1.0"]["body"])
        self.assertIn("Year in Review", published["v1.1.0"]["body"])
        self.assertIn(mirror.ARCHIVED, published["v1.1.0"]["body"])
        self.assertEqual(published["v1.1.0"]["body"].count("<img "), 1, "Existing archive gallery stays untouched")
        self.assertFalse(any("/screenshots/1.1.0/" in url for url in self.requested))
        self.assertIn("Karaoke Wrapped", published["v1.1.1"]["body"])
        self.assertEqual(published["v1.1.1"]["body"].count("<img "), 12)

    def test_recreated_archive_corrects_only_1_1_0_wording_and_preserves_release_identity(self):
        for version in ("1.1.0", "1.0.0"):
            with self.subTest(version=version):
                self.requested.clear()
                published, writes = self.run_normal_sync(False, retired={version}, expected_version=version)
                body = published[f"v{version}"]["body"]
                self.assertIn(mirror.ARCHIVED, body)
                self.assertNotIn(mirror.GALLERY_START, body)
                self.assertNotIn("<img ", body)
                self.assertFalse(any(f"/screenshots/{version}/" in url for url in self.requested))
                self.assertIn("Year in Review" if version == "1.1.0" else "Karaoke Wrapped", body)
                self.assertNotIn("Karaoke Wrapped" if version == "1.1.0" else "Year in Review", body)
                payload = next(payload for method, path, payload in writes if payload.get("tag_name") == f"v{version}")
                self.assertEqual(set(payload), {"tag_name", "target_commitish", "name", "body", "draft", "prerelease", "make_latest"})
                self.assertEqual(payload["target_commitish"], self.original_commit)
                self.assertFalse(payload["draft"])
                self.assertNotIn("assets", payload)

    def test_load_release_preserves_raw_notes_and_manifest_identity(self):
        page = SITE + "/booth/v1.1.0/"
        raw_notes = self.notes.encode()
        manifest = {"tag": "v1.1.0", "version": "1.1.0", "sourceCommit": self.original_commit,
                    "artifacts": [{"file": "RELEASE_NOTES.md", "bytes": len(raw_notes),
                                   "sha256": hashlib.sha256(raw_notes).hexdigest()}]}
        raw_manifest = json.dumps(manifest).encode()
        files = {page: b'<a href="release-manifest.json">Manifest</a><a href="SHA256SUMS.txt">Checksums</a><a href="RELEASE_NOTES.md">Notes</a>',
                 page + "release-manifest.json": raw_manifest, page + "RELEASE_NOTES.md": raw_notes}
        with patch.object(mirror, "request", side_effect=lambda url, **_: (files[url], {})):
            commit, archived, notes, links = mirror.load_release("booth", "1.1.0", page, [])
        self.assertEqual((commit, archived, notes), (self.original_commit, False, self.notes))
        self.assertEqual(files[page + "release-manifest.json"], raw_manifest)
        self.assertEqual(files[page + "RELEASE_NOTES.md"], raw_notes)
        self.assertEqual(next(link[3] for link in links if link[2].endswith("RELEASE_NOTES.md")), len(raw_notes))


if __name__ == "__main__":
    unittest.main()
