# Automatic releases

The **Release on version change** GitHub Actions workflow builds the desktop and mobile development packages and publishes verified artifacts to [Karaoke Booth downloads](https://release.thepropervolume.com/booth/). Anyone with the link can download the files; no preview sign-in is required. A successful run publishes a complete desktop, mobile and planning set from one source commit directly to Linode. Cloudflare points the release hostname to `apps.thepropervolume.com`.

Starting in 0.10.14, the packaged desktop app reads the signed update feed for its architecture from the release site. The shared [Karaoke Core feed publisher](https://github.com/thepropervolume/proper-karaoke-core/tree/main/deploy) periodically checks published releases and signs their verified artifact metadata on Linode. Wait for the signed feed to advertise the expected version when testing upgrade behavior. The apps retain native operating-system authorization and installer prompts.

## Publish an update

1. Increase the root and mobile package versions and platform version metadata together. Use numeric semantic `major.minor.patch` versions. KaraBooth 1.0.0 starts the official stable series.
2. Commit and push or merge to the default branch. The workflow compares the package version with the preceding push; unchanged versions skip packaging and downgrades fail.
3. Windows, Linux, macOS, Android, iOS Simulator and planning jobs use the same commit. The Apple silicon job builds and verifies both Mac editions and stages both on Linode. The Intel job verifies the build manifest and launches the exact x64 release ZIP on a native Intel runner. Publication waits for all required packages and both Mac launch checks.
4. After the host publishes, the workflow checks the Mac DMG, ZIP and PKG downloads for both architectures against the versioned manifest and checksum list. It checks the latest aliases while this version is current. The workflow then creates the matching `vVERSION` tag and GitHub release with links to the versioned files.
5. Inspect the hosted release and [GitHub Releases](https://github.com/thepropervolume/proper-karaoke-booth/releases) before announcing availability. If packaging or hosting fails, use **Re-run all jobs** to keep staged batches together. If the public Mac download check fails, rerun that verification and the dependent GitHub listing job after checking the hosted manifest. If only the GitHub listing fails, run **Sync hosted downloads to GitHub Releases** from the default branch. This sync does not rebuild packages or move existing tags.

Before release, add reviewed notes at `docs/release-notes/vVERSION.md`. The workflow includes that text as `RELEASE_NOTES.md` in the verified release; if the file is absent it uses an explicit no-notes message.

### Publish a beta for testing

Use a new numeric desktop and mobile build version, such as `0.10.48`, and add this release metadata to the root package:

```json
"releaseBeta": {
  "version": "0.10.48",
  "tag": "v1.0.0-beta.1",
  "hosting": "github"
}
```

The host identifies itself by the beta tag. The internal numeric version keeps native installer metadata and signed desktop update compatibility intact, so a later regular release can upgrade the beta normally. Increment both the build version and the beta tag for subsequent candidates.

Beta publication verifies the same complete package set, records the release as a GitHub prerelease, and places its download page and gallery under `/booth/beta/`. With GitHub hosting, the workflow collects the same-attempt platform artifacts and the page links to the checksum-verified release assets. The regular `/booth/latest/` aliases and signed desktop feeds continue to serve the existing release. Download and install the beta manually from its versioned page and publish the regular version after maintainer approval. Beta publication does not submit a mobile build to an app store.

Remove the `releaseBeta` property when cutting the regular release. The release check rejects metadata that still identifies a different build version.

If a failure occurs after GitHub publishes the beta, preserve the existing tag and files. The `beta-site-metadata` workflow artifact provides the verified metadata and screenshot gallery for resuming origin publication from the same source, and the screenshot workflow can refresh the existing GitHub entry once the beta gallery is live.

### Release screenshots

1. Capture the version being released. Build the desktop app, have FFmpeg on PATH and run `node --import tsx scripts/capture-release-screenshots.mts` from the repository root. The capture opens a disposable, muted show and writes PNGs to `release/screenshots/`. Review the host, singer display and Day-mode Preferences at full size. Use the native iOS and Android candidate builds for store screenshots. Keep the original device-sized files for their respective stores.
2. Curate the public images in `docs/screenshots/` and update the README gallery. Use `screenshot-booth-<screen>-<first 12 SHA-256 characters>.png` or `.jpg` and update `screenshots.json` with the version, captured source commit, platforms, themes, dimensions, byte counts, checksums and plain-text descriptions. Keep private song libraries, singer identities, device paths and room invitation codes out of the images. Attach relevant screenshots to the PR.
3. Record the capture inputs as `captureTree`. Compute it from the same commit used to build the screenshots with `node --input-type=module -e "import { screenshotSourceTree } from './scripts/release-screenshots.mjs'; console.log(screenshotSourceTree('.'))"`. The release checks that app inputs match this digest and that the gallery and README match the release version. This permits a later screenshot-only commit without changing what was captured.
4. The regular release publishes the gallery to `/booth/screenshots/VERSION/` after the installers exist. Beta releases use `/booth/beta/screenshots/VERSION/`. The hosted version page and channel page display the screenshots. GitHub release sync embeds the verified images. The Debian package includes the desktop images and AppStream metadata pointing software centers to the versioned HTTPS originals.
5. Share the verified gallery with the [official site](https://thepropervolume.com/) showcase and update the editable Apple and Google store listings for the matching mobile build. Store submission and rollout follow the respective store process.

To update gallery content for the current hosted version, use **Refresh screenshots for an existing Booth release** with the published source SHA from its `release-manifest.json`. It updates the gallery and existing GitHub release body. The restricted Linode gallery commands must be installed before using either publication workflow.

The stable 1.1.0 downloads presentation uses **Year in Review** in its rendered notes summary and omits the outdated annual-summary screenshot from the displayed gallery. The download-page renderer and GitHub release synchronizer still validate all 12 original images before applying that version-scoped display correction. Both regular and screenshots-only GitHub synchronization preserve the corrected display; recreated archived 1.1.0 notes also use the corrected wording without loading a gallery. Keep the original notes, gallery manifest, image files and source identity unchanged when refreshing these pages; other releases and beta retain their original presentation. The immutable regression gallery lives in `tests/fixtures/release-gallery-1.1.0`; do not replace it when updating current release screenshots.

CI uses `BOOTH_RELEASE_SSH_KEY` and the pinned `BOOTH_RELEASE_KNOWN_HOST`. The key authorizes restricted uploads and publication. The regular channel uploads mobile artifacts directly to Linode. See the [server runbook](../deploy/booth-downloads/README.md) for operation and recovery.

## What the downloads contain

The hosted set contains Windows x64 setup and portable ZIP, Linux x64 AppImage and Debian packages, macOS Apple silicon and Intel PKG/DMG/ZIP files, mobile development packages, generated planning documents, checksums and verification receipts. The unsigned Android App Bundle requires further processing. The iOS ZIP runs in the simulator. Windows and Linux desktop builds are unsigned.

The verifier expands each PKG and checks the app bundle, CLI launcher and installer preflight before staging it. The publisher requires both PKGs for 0.10.9 and later and accepts the earlier file list for older releases.

### macOS signing and compatibility

The GitHub-hosted Mac workflow uses the following repository Actions secrets from The Proper Volume’s Apple Developer team. The dedicated Mac route uses the locally provisioned Developer ID keychain and notary profile described below.

| Secret | Value |
| --- | --- |
| `TPV_MAC_CERTIFICATES` | Base64 of a password-protected PKCS#12 export containing exactly one Developer ID Application and one Developer ID Installer certificate, both with their private keys. |
| `TPV_MAC_CERTIFICATES_PASSWORD` | Password for that PKCS#12 export. |
| `TPV_MAC_NOTARY_KEY` | Base64 of an App Store Connect **team** API private key authorized for notarization. |
| `TPV_MAC_NOTARY_KEY_ID` | App Store Connect API Key ID. |
| `TPV_MAC_NOTARY_ISSUER` | App Store Connect API Issuer ID. |

Use an approved secure channel for signing materials. Apple’s Account Holder issues the Developer ID certificates on the [Apple Developer Certificates page](https://developer.apple.com/account/resources/certificates/list). See [Apple notarization setup](https://developer.apple.com/documentation/security/customizing-the-notarization-workflow) for the API key.

The Apple silicon release runner signs each app and disk image with Developer ID Application and each PKG with Developer ID Installer. It submits the apps, disk images and installer packages to Apple, staples the tickets and rebuilds the DMG block maps before calculating hashes. The verification stage checks Gatekeeper and the stapled tickets. Each disposable GitHub-hosted native Mac runner installs its own PKG and checks the installer receipt and CLI. On the authorized dedicated Apple silicon build runner, verification expands the exact signed PKG and launches its app and bundled CLI using a disposable profile. It preserves the machine’s real installation. The workflow stops if credentials or verification are missing. Local `npm run package:mac` still builds ad hoc development packages.

For the dedicated Mac release option, use a repository-only ephemeral runner registered for the specific desktop job. The existing signing keychain, password file, and notary profile reside under the runner account’s protected real home (.config/karabooth-mac-release). Only the signing process uses the real home for Apple keychain lookup. The runner retains its isolated build cache and verification profiles. The signer uses the shared local signing lock, restores the prior keychain search list, and keeps credentials on the Mac.

For a local signed rehearsal, use `node scripts/package-app.mjs mac --developer-id`. Set `TPV_MAC_APPLICATION_IDENTITY` to the Application identity fingerprint, `TPV_MAC_INSTALLER_IDENTITY` to the Installer identity name and `TPV_MAC_KEYCHAIN` to the unlocked signing keychain. Supply `APPLE_KEYCHAIN_PROFILE` for an existing `notarytool` credential and `APPLE_KEYCHAIN` if that profile lives in a specific keychain. The app and both installer formats use the same notary profile.

Until January 5, 2027 UTC, the regular release workflow builds a separate Intel Monterey DMG with Electron 43.9.2. It checks the Mach-O deployment target and runs the exact verified image’s application and CLI on the native Intel runner. When the public GitHub release exists, it adds the Monterey DMG and its SHA-256 file to that tag. The Monterey build uses manual updates so the regular Ventura-or-newer feed cannot offer it an incompatible installer. Record physical Monterey installation and launch separately from hosted Intel verification. [Electron support schedule](https://releases.electronjs.org/schedule)

Each retained release has a permanent page under `/vVERSION/`. Its packages, checksums, and manifest are immutable. The `/latest/` aliases redirect to the latest verified files and are suitable for sharing stable download links. Only the five newest release download sets are retained on Linode. When a release ages out, its installers are removed, but the release history and available notes and metadata remain accessible. A version-specific installer URL for a pruned release no longer downloads a file.

Stable links remove the version component from a verified artifact name. They issue a temporary HTTP redirect to its current `/vVERSION/` file. Examples:

- [Windows setup](https://release.thepropervolume.com/booth/latest/Proper-Karaoke-Booth-windows-x64-setup.exe)
- [Linux AppImage](https://release.thepropervolume.com/booth/latest/Proper-Karaoke-Booth-linux-x86_64.AppImage)
- [macOS Apple silicon DMG](https://release.thepropervolume.com/booth/latest/Proper-Karaoke-Booth-mac-arm64.dmg)
- [macOS Intel DMG](https://release.thepropervolume.com/booth/latest/Proper-Karaoke-Booth-mac-x64.dmg)
- [Android debug APK](https://release.thepropervolume.com/booth/latest/Proper-Karaoke-Booth-android-debug.apk)
- [iOS Simulator ZIP](https://release.thepropervolume.com/booth/latest/Proper-Karaoke-Booth-ios-simulator.zip)
- [Checksums](https://release.thepropervolume.com/booth/latest/SHA256SUMS.txt) and [release manifest](https://release.thepropervolume.com/booth/latest/release-manifest.json)

Archived versions are listed on the download page and their records are kept under `/archive/vVERSION/`. The archive page explains when installers have been pruned. Existing written release notes, including the v0.8.0 GitHub release text, are preserved; versions that never had written notes retain their available metadata without invented summaries.

The server verifies filenames, platform receipts, commit identity, required architectures and SHA-256 hashes before publication. Automated packaged launch and archive checks do not replace install/upgrade testing, physical audio and display checks, provider acceptance or signed-store review. Run `npm run test:release` for package rules and `python3 deploy/booth-downloads/test-release-command.py -v` on Linux for the server publisher tests.

Run **Rehearse Windows installation and upgrade** after publication to install two exact, checksummed releases on a disposable GitHub-hosted Windows machine. Select a retained baseline and the candidate. It checks show and preference preservation, no autoplay, a checked pre-upgrade snapshot if the SQLite schema changed, and uninstall that leaves the disposable show data intact. Record the separate physical and signing checks in the [release acceptance checklist](release-acceptance.md).

## Coordinate iOS and Android store releases

Booth ships one Capacitor mobile app from the shared `src/mobile` interface.
Cut each iOS and Android store candidate from the same Git commit with the same
public version. Record the native build numbers separately. App Store Connect
uses the iOS build number and Play uses Android's `versionCode`. Each follows
its own store history.

1. Run the [paired mobile store checks](../.github/workflows/mobile-store-check.yml)
   on the candidate. They verify both native builds from one commit using an
   unsigned iPhoneOS app and a disposable Android signing key. Save the run
   with the release evidence.
2. Use [internal TestFlight](store-ios.md) under SIMPLE DIGITAL, LLC. Prepare
   the same candidate for [Google Play testing](store-android.md) when Play
   Console is ready. Use closed Play testing before the first
   coordinated production launch so Managed Publishing can be available, per
   [Google's launch guidance](https://support.google.com/googleplay/android-developer/answer/9859654).
3. Test the TestFlight and Play builds on real devices, reconcile the privacy
   and review materials, and submit both platform builds for review. Select
   [manual release on Apple](https://developer.apple.com/help/app-store-connect/manage-your-apps-availability/select-an-app-store-version-release-option)
   and [Managed Publishing on Google Play](https://support.google.com/googleplay/android-developer/answer/9859654)
   where available. Hold the public launch until both builds clear review.
4. Release both approved builds in the same planned window and check both
   storefronts before announcing availability. Allow time for propagation.
   Apple says a manually released version can take up to 24 hours to appear.
   [Apple release timing](https://developer.apple.com/help/app-store-connect/manage-your-apps-availability/select-an-app-store-version-release-option).

## Historical GitHub release

The [v0.8.0 GitHub release](https://github.com/thepropervolume/proper-karaoke-booth/releases/tag/v0.8.0) retains its original attachments. Newer GitHub entries point to the hosted files. When a mirrored Booth package set is retired, the sync replaces its download links with links to the release archive and available notes. Development releases remain marked as prereleases.


## Stage standalone CLI packages

The desktop release workflow runs [Prepare CLI distribution artifacts](../.github/workflows/cli-distribution.yml) for the same pinned commit. You can also run it manually for a source candidate after the CLI tests pass. Each host builds its native archive with the locked dependencies and pinned Node version. The Linux hosts also build RPMs. The assembly job verifies the platform receipts, archive hashes and source identity, then uploads a short-lived workflow artifact with the package definitions, installer, versioned binaries and `SHA256SUMS`.

Recheck the staged hashes and version after downloading the complete workflow artifact. The generated distribution recipes use the immutable project release path `/booth/cli/vVERSION/`. A publishing operator must stage that directory in full and verify the public hashes before submitting any package-manager definition. Use package managers’ normal validation and review for their publication steps. Debian continues to carry the command in the desktop app package.
