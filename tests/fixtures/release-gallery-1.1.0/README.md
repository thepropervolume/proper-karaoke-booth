# Immutable KaraBooth 1.1.0 gallery fixture

This fixture covers the stable 1.1.0 display correction in
`tests/releasing/downloads-presentation.test.mjs`. Keep it independent of the
current release gallery in `docs/screenshots`, which changes with new releases.

`screenshots.json` is the original twelve-image published gallery manifest for
release source `80683f3f457b30a0787781a46ac6a48a68fd3e22`. Its SHA-256 is
`53bbbefe7a77c5d6f96eefd6bdc7f92008c664a858f37f6e4cb9a546d5e0642d`.
The original capture tree and all image metadata are retained. Every PNG is
copied byte-for-byte from that commit's `docs/screenshots` directory and matches
the manifest's byte length and SHA-256. The images show fictional demo data.

The CLI regression validates all twelve originals, including the historical
annual-summary image omitted from the display gallery, before applying the
version-specific presentation rule. Do not replace this fixture when updating
the current release screenshots.
