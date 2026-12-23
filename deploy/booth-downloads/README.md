# Booth release server

The release workflow sends verified packages to a restricted SSH command on the release server. Apache serves completed versions and the latest downloads page from `public`. Use the [release runbook](../../docs/releasing.md) for the CI workflow and download URLs.

## Server layout

Install Python 3 and a Node.js runtime compatible with the release scripts. Create a dedicated account with a valid shell for SSH forced commands and a private home directory. The account needs write access to `incoming` and `public`. Keep the state root and installed code owned by the server administrator. Use one filesystem for both state directories so that publication can rename a completed version into place.

| Location | Owner and access |
| --- | --- |
| `/opt/tpv-booth-releases/` | Administrator, readable by the publisher |
| `/srv/tpv-booth-releases/` | Administrator, mode `0755` |
| `/srv/tpv-booth-releases/incoming/` | Publisher, mode `0700` |
| `/srv/tpv-booth-releases/public/` | Publisher, mode `0755` |

Copy the two publisher scripts and the page generator with their required layout:

```text
/opt/tpv-booth-releases/
  release-command.py
  publish-release.mjs
  beta-web.mjs
  scripts/
    release-artifacts.mjs
    render-downloads.mjs
```

Add a dedicated CI deploy key to the publishing account's `authorized_keys` with a forced command and SSH restrictions. The default Node path on Linode III is `/opt/tpv-song-ratings/node`. To use another runtime, append `--node /absolute/path/to/node` to the forced command.

```text
restrict,command="/usr/bin/python3 /opt/tpv-booth-releases/release-command.py" ssh-ed25519 <CI public key>
```

The Cloudflare DNS-only CNAME `release.thepropervolume.com` resolves to `apps.thepropervolume.com`. Install [the Apache virtual host](apache.conf) on Linode III with the existing `tpv-booth-releases` certificate. Install [the download hub](release-index.html) as `/srv/tpv-downloads/public/index.html`. Copy [the site assets](assets/) to /srv/tpv-downloads/public/assets/ alongside it. The vhost mounts the existing Booth release directory at `/booth/` and the Studio release directory at `/studio/`.

The download pages and stable aliases are publicly readable. Each publisher maintains its own hidden `.latest.map`. Booth versionless `/booth/latest/` aliases redirect to `/booth/vVERSION/`. Legacy `/latest/`, `/vVERSION/`, and `/archive/` links keep working. The alternate `/boothl/` path redirects to the canonical Booth path. Test Apache configuration before reload, then verify anonymous GET and HEAD for both products and the legacy routes.

## Verification and recovery

Each transfer is a flat USTAR archive for one platform or the planning documents. The server reads the same filename allowlist as the package verifier. It keys batches by workflow run, attempt, version and source commit. The final job requires every desktop, mobile and planning batch and runs the package, planning and checksum verifier against the staged files. It creates the checksum manifest, writes the downloads pages, then moves the complete version and latest page into place. Repeating `publish` for the same version and commit can repair a missed latest-page update. Published version contents keep their original hashes.

A failed upload leaves no completed batch for that platform. Attempts expire after 24 hours and are cleared by the next release command. Staging is limited to 8 GiB and preserves 5 GiB of free filesystem space. Publication keeps the five newest verified download sets. Before older installers are pruned, their release history and available notes and metadata are retained for browsing at `/archive/vVERSION/`, without links to removed installers. Pruning and index/redirect updates must run under the same publication lock; do not follow symlinks or delete outside the release root.

The private publisher umask also applies to newly created archive directories. The publish step explicitly sets the public archive root and validated version directories to mode `0755`. During a release check, verify anonymous GET for an older archive and confirm that its retired installer returns HTTP 404.

On Linux, run `python3 deploy/booth-downloads/test-release-command.py -v` with Node on `PATH` to exercise a complete scratch publication. The tests also cover mixed attempts, conflicting commits and rejected commands and archive paths.

## Beta previews

Preview packages retain a unique numeric installer build version. A beta tag such as `v1.0.0-beta.1` is recorded in the release manifest with `channel: "beta"`. The dedicated public path is `/booth/beta/vVERSION/`, with a landing page at `/booth/beta/`. The regular landing page links to this preview channel when it exists. Regular latest aliases, updater feeds, retention and archived releases continue to use the existing numeric version root.

Provision `/srv/tpv-booth-releases/beta-incoming` and `/srv/tpv-booth-releases/beta-gallery-incoming` for the existing release publisher account, both mode `0700`. Use the existing restricted SSH key and lock. An installer build version cannot be published in both channels.

For a preview whose packages are hosted on GitHub, the manifest also records `hosting: "github"`. CI verifies and publishes a public GitHub pre-release against the exact source commit before using:

```text
beta-web-upload VERSION SOURCE_COMMIT RUN_ID ATTEMPT TAG
beta-web-publish VERSION SOURCE_COMMIT RUN_ID ATTEMPT TAG
```

The upload contains only the verified `release-manifest.json`, `SHA256SUMS.txt` and `RELEASE_NOTES.md` in a flat USTAR archive. The publish command checks all local metadata and the unauthenticated GitHub API for the exact release tag, source commit, prerelease status and the expected asset names, SHA-256 digests and byte counts. It publishes the small metadata files and pages while the installer links use the verified GitHub release. Failed validation leaves the current download pages and artifacts intact. Run `node --test tests/releasing/beta-origin.test.mjs` for verifier and renderer regression coverage.

For a preview whose full package set is hosted on the release server, use `beta-upload VERSION SOURCE_COMMIT RUN_ID ATTEMPT SCOPE TAG` and `beta-publish VERSION SOURCE_COMMIT RUN_ID ATTEMPT SOURCE_SHA256 TAG`. The release verifier and disk reserve are shared with regular packages, and beta packages have private staging and a separate public root.

Preview screenshot uploads use `beta-gallery-upload VERSION SOURCE_COMMIT RUN_ID ATTEMPT TAG` and `beta-gallery-publish VERSION SOURCE_COMMIT RUN_ID ATTEMPT TAG` and publish under `/booth/beta/screenshots/VERSION/`. The gallery must match the published beta tag, version and source commit. Only the beta version and applicable beta landing page are refreshed.

## Release-page presentation

The hub and Booth download page link to the KaraBooth and KaraStudio repositories and the same social destinations as the TPV website. `assets/social-icons.svg` uses Simple Icons 11.15.0 brand paths (CC0 1.0); the Karaoke Nerds mark follows the TPV site icon. Brand trademarks belong to their respective owners. Copy the SVG sprite along with the other public assets when updating the server.

The Booth renderer reads changelog headings and bullet points from each release's verified `RELEASE_NOTES.md`. Maintain the Markdown in `docs/release-notes/`. The latest page displays up to five current and retained releases and links to their full notes when available. The publisher supplies its public root for retained notes. Historical releases without a matching note can use reviewed highlights already in the renderer. Keep the publisher, renderer, hub, stylesheet, and public sprite in sync when updating the site.

## Screenshot-only publication

Install the reviewed [shared gallery importer](../release-gallery/README.md) as `gallery.py` beside the publisher, with its pinned root-owned `gallery-deps/pillow` dependency. Install `scripts/release-screenshots.mjs` alongside the compatible download renderer. Existing package commands import no gallery dependency. Provision `/srv/tpv-booth-releases/gallery-incoming` for the release account with mode `0700`.

The existing restricted CI key also accepts exactly:

```text
gallery-upload VERSION SOURCE_COMMIT RUN_ID ATTEMPT
gallery-publish VERSION SOURCE_COMMIT RUN_ID ATTEMPT
```

Upload reads a bounded flat uncompressed USTAR archive on stdin, containing `screenshots.json` and only its declared PNG/JPG files. The separate staging root does not enter the immutable package allowlist. Promotion requires a published release with matching version/source, keeps image filenames immutable, and exposes the gallery at `/booth/screenshots/VERSION/`. Both verbs use the existing `incoming/.lock`; no SSH, Apache, updater or service configuration change is required.

The publish verb regenerates only that retained version's `index.html` and the actual latest landing page after gallery validation succeeds. Both pages are rendered before replacement. No package manifest, checksum, feed, alias map or binary is rewritten, and selecting an older gallery cannot make it the latest release. The gallery remains retryable if rendering fails. CSS additions belong to the reviewed renderer companion change.

Run the shared importer's security tests and `python3 deploy/booth-downloads/test-gallery-integration.py -v` with its pinned workspace decoder prepared. The integration suite requires the companion gallery renderer, uses scratch state and synthetic images, and checks Apache-user readability, retries, selected/latest behavior and preservation of all other release content. It skips explicitly when that renderer is not present.

Pillow is an operator-only validation tool, never an app dependency. Its pinned official wheel retains the included Pillow and bundled-library licenses in the private decoder directory. No third-party decoder code is committed or added to app packages.

