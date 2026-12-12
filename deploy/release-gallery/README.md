# Shared release gallery importer

`gallery.py` is a local-only helper for the Booth and Studio publisher adapters.
It performs no network access, package publication, updater/map changes, HTML
generation or service operations. Producer and renderer code stay with their app
owners. A separate gallery index is unnecessary: the current static download
pages can contain linked full-size images and captions directly.

## API

```python
stage_gallery(root, product, version, source_commit, session, stream, *, now=None)
promote_gallery(root, product, version, source_commit, session, *, now=None)
read_gallery(root, product, version, expected_source_commit=None)
validate_manifest(body: bytes, product, version, source_commit=None)
validate_gallery(directory, product, version, source_commit=None, *, allow_retained=False)
```

`root` is `/srv/tpv-booth-releases` or `/srv/tpv-studio-releases`. **The caller
must hold that app's existing publisher lock across mutation and HTML rendering.**
The helper never acquires or replaces locks. `session` is exactly
`<positive-run>.<positive-attempt>.v<version>.<40-lowercase-hex-source-commit>`.
Both embedded identity values must match the requested version and commit.

Stage/promote return a dictionary with `status` (`staged`, `published`, or
`unchanged`), `product`, `version`, `sourceCommit`, `count`, `sha256` (of the
normalized manifest), `directory`, and the validated `manifest`. `read_gallery`
returns the manifest or `None` if the optional gallery is absent. Invalid input
raises `GalleryError`, a `ValueError`; filesystem failures can also raise
`OSError`. Receipt messages contain no image text or credential material.

Staging is separate from package incoming:

```
root/gallery-incoming/<session>/screenshots.json       # 0700 directories
root/gallery-incoming/<session>/screenshot-<app>-*.png
root/public/screenshots/<version>/screenshots.json     # 0755 directory, 0644 files
root/public/screenshots/<version>/screenshot-<app>-*.png
```

Upload is allowed before its app release exists. Promotion requires a real,
bounded `public/v<version>/release-manifest.json` whose version and source commit
match exactly. No release manifest, checksum file, binary, feed, alias map or
package staging directory is written. Private staged sources remain for retries
and expire after seven days. Staging quota is 256 MiB; both staging and promotion
preserve 5 GiB of free space.

First publication renames a complete candidate directory into place. Refresh
preflights all filename collisions, installs new image files without overwriting,
then atomically replaces `screenshots.json` last. Old images remain valid for
previous HTML. Retries are idempotent; changed bytes under an existing image
filename are rejected. Caller must atomically replace rendered HTML only after
promotion succeeds. Known helper temporary names are recovered under the caller
lock after an interrupted publish; arbitrary hidden files are not deleted.

## Manifest and archive contract

```json
{
  "schemaVersion": 1,
  "product": "booth",
  "version": "0.10.39",
  "sourceCommit": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  "screenshots": [{
    "file": "screenshot-booth-desktop-night-library-0123456789ab.png",
    "alt": "KaraBooth song library",
    "platform": "desktop",
    "theme": "night",
    "width": 1920,
    "height": 1080,
    "bytes": 456789,
    "sha256": "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
    "caption": "Song library with fictional demonstration data."
  }]
}
```

- Exact known fields; optional `caption`; duplicate JSON keys are rejected.
- 1–24 PNG/JPG files; 8 MiB per image and 64 MiB total; normalized JSON ≤64 KiB.
- Both dimensions are 320–4096 inclusive; booleans are not integers.
- Flat lowercase product-prefixed basenames, ≤100 ASCII characters, `.png`/`.jpg`
  only. A 12-hex content suffix is recommended; names must change when bytes do.
- `platform`: `[a-z][a-z0-9-]{0,39}`; `theme`: `[a-z][a-z0-9-]{0,23}`.
- `alt` ≤240 and caption ≤120 UTF-16 code units, trimmed as in the JavaScript
  renderer, nonempty and no control or surrogate characters. These are **plain text**. Renderers must escape HTML and
  derive URLs from validated product, version and basename, never from a URL field.
- Images must match exact byte length, SHA-256, format and dimensions, pass
  verification and complete decoding, and have one frame. Embedded EXIF, XMP,
  comments and arbitrary PNG text are rejected. Only PNG text keys `date:create`,
  `date:modify` and `date:timestamp` may remain, with valid UTC ISO8601 timestamps
  ending `Z` or `+00:00`. These public capture dates preserve the exact producer
  image bytes. Human review still checks visible personal data and capture
  provenance. The helper never edits/re-encodes an image.
- The separate screenshot archive is uncompressed **USTAR** with exactly the
  manifest and referenced images. No links, directories, PAX/GNU extensions,
  devices, duplicate/unknown files, traversal or concatenated archive/trailing data.
  Conventional bounded zero block padding is accepted.

## Pinned image decoder

No global pip/APT changes are required. The workspace bootstrap downloads the
official Linux x86_64 CPython 3.12 Pillow 13.0.0 wheel, verifies SHA-256, and extracts
it atomically beneath `.tooling/pillow`. It never runs installation scripts.

```
python3 bootstrap_pillow.py
PYTHONPATH=.tooling/pillow python3 -m unittest -v test_gallery.py
```

The tests use that path only to produce disposable fixtures and explicitly patch
the helper's fixed decoder location. **Production must install the verified tree
at `gallery-deps/pillow` beside `gallery.py`, owned by root and without symlinks or
group/world write permission.** Release users need read/traverse permission. The
helper lazily checks that tree and imported module origins, requires exactly
Pillow 13.0.0, and fails closed rather than using client `PYTHONPATH`, user site or
system Pillow. Existing package commands should never import/call this helper.

Pinned wheel:

```
pillow-13.0.0-cp312-cp312-manylinux_2_27_x86_64.manylinux_2_28_x86_64.whl
sha256:42d63be3af4f9b951b199b0a9d23365d37ab14687e6d77b74940432c8515c4ca
```

Primary sources checked 2026-12-09:
[official PyPI release](https://pypi.org/project/pillow/13.0.0/),
[PyPI JSON metadata](https://pypi.org/pypi/Pillow/13.0.0/json), and
[Pillow Image verification/load documentation](https://pillow.readthedocs.io/en/stable/reference/Image.html).

The current Apache aliases already serve the new subdirectories with GET/HEAD,
`no-store`, `nosniff` and same-origin image CSP. No Apache/service change is
needed. Browser JSON fetch/JavaScript is unnecessary and outside the current CSP.
The exact package-role download classifier cannot match gallery paths or images.
