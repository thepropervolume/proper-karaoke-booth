import importlib.util
import contextlib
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


if __name__ == "__main__":
    unittest.main()
