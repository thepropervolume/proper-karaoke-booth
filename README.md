# The Proper Volume Karaoke Booth

KaraBooth is a desktop app for hosting karaoke. Find songs, manage singer rotation, accept requests and play karaoke on a separate singer display.

- Search local files, Karaoke Nerds, YouTube and service catalogs from one library.
- Manage singer rotation and optional singer assignments, save playlists, and star host picks.
- A host preview, customizable singer screen and bumper music between songs.
- Phone requests through remote sessions and optional local-network singer screens.

Desktop playback with a connected KaraFun or Party Tyme consumer Premium account is experimental. A configured Dropbox connection can index an account’s cloud folder and play its MP4s on demand. See the [source status](docs/source-status.md) for availability and limitations.

## Install or Run

Download the available Windows, Linux and macOS packages from the [KaraBooth downloads page](https://release.thepropervolume.com/booth/). See the [installation guide](docs/installation.md) for prerequisites.

To run from source, use the Node.js version pinned in the [build workflow](.github/workflows/release-build.yml).

```sh
npm ci
npm run build
npm start
```

Run checks with `npm run test:ci`. KaraBooth can prepare its own verified yt-dlp build. See the [media tool guide](docs/youtube-downloads.md#media-tool-setup) for FFmpeg and FFprobe setup.

## Screenshots

The Midnight Sessions demo uses fictional songs, singers, and catalog results.

### Host workspace · dark mode

Search Filesystem, Karaoke Nerds, Party Tyme, and KaraFun together while managing the singer rotation.

![Dark host workspace with one result list showing Filesystem, Karaoke Nerds, Party Tyme, and KaraFun, alongside a singer preview and live rotation](docs/screenshots/host-workspace.png)

### Singer display

An imported demo track with all-caps lyrics, the scrolling show banner, and a QR code that opens the public website. [The Proper Volume](https://thepropervolume.com/)

![Singer display showing all-caps demo lyrics, the current and upcoming singers, a QR code in the lower left, and a banner along the bottom](docs/screenshots/singer-display.png)

### Preferences · light mode

Search Preferences to find the remote queueing controls and choose where the QR code goes.

![Light-mode Preferences showing the Remote Queueing section and the custom QR destination set to thepropervolume.com](docs/screenshots/workspace-preferences.png)

### Mobile singer companion

| Song search | Live queue |
| --- | --- |
| <img src="docs/screenshots/mobile-search.png" width="320" alt="Mobile song search with catalog filters, results, and a Now Playing bar"> | <img src="docs/screenshots/mobile-queue.png" width="320" alt="Mobile queue with the current performance, upcoming singers, and the guest’s request"> |

## Documentation

- [Documentation index](docs/help.md). The desktop app opens the same guides from **Help → Documentation**.
- [Host guide](docs/host-workspace.md) · [Singer guide](docs/singer-guide.md)
- [Plain-language QA test guide](docs/qa/qa-test-guide.md)
- [Mobile singer companion](docs/mobile-app.md)
- [Sources](docs/source-status.md) · [Remote singer screens](docs/singer-screen-sharing.md)
- [Architecture](docs/architecture.md) · [Project work items](docs/project-work-items.md)
- [Automatic releases](docs/releasing.md)
- [Product specification](docs/product-specification.md) — the maintained source for generated planning documents.

## Contributing

Report bugs and request features in [GitHub Issues](https://github.com/thepropervolume/proper-karaoke-booth/issues). Read the [contribution guide](CONTRIBUTING.md) and [repository instructions](AGENTS.md) before submitting changes.

## License

The Proper Volume’s original Booth software is licensed under [MPL 2.0](LICENSE). See [licensing scope](LICENSING.md) and the separate [branding terms](TRADEMARKS.md).
