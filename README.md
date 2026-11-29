# The Proper Volume Karaoke Booth

KaraBooth is a desktop app for hosting karaoke. Find songs, manage singer rotation, accept requests and play karaoke on a separate singer display.

- One search for local files, Karaoke Nerds, YouTube and connected service catalogs — including seamless integration with KaraFun and Party Tyme Karaoke subscriptions.
- Queue management, optional singer assignments, playlists and song ratings.
- A host preview, customizable singer screen and bumper music between songs.
- Phone requests through remote sessions and optional local-network singer screens.

Desktop KaraFun and Party Tyme consumer Premium playback are experimental. Other paid services currently provide search results only. The official release target is **1.0.0**. See [source status](docs/source-status.md) for availability and limitations.

## Install or Run

Download Windows, Linux and macOS installers from the [KaraBooth downloads page](https://release.thepropervolume.com/booth/). See the [installation guide](docs/installation.md) for prerequisites.

For development, with Node.js and npm installed:

```sh
npm ci
npm run build
npm start
```

Run checks with `npm test`. Install yt-dlp for YouTube downloads, FFmpeg for CD+G and LRC conversion, and FFprobe for LRC conversion and embedded MP4 metadata preview.

## Screenshots

Screenshots use a demo show with fictional songs and singers.

### Host workspace

![KaraBooth host workspace with the song library, singer rotation, singer preview, and playback controls](docs/screenshots/host-workspace.png)

### Singer display

![Separate singer display showing song lyrics, the current singer, and who is coming up](docs/screenshots/singer-display.png)

### Mobile singer companion

| Song search | Live queue |
| --- | --- |
| <img src="docs/screenshots/mobile-search.png" width="320" alt="Mobile song search with catalog filters, results, and a Now Playing bar"> | <img src="docs/screenshots/mobile-queue.png" width="320" alt="Mobile queue with the current performance, upcoming singers, and the guest’s request"> |

## Documentation

- [Documentation index](docs/help.md). The desktop app opens the same guides from **Help → Documentation**.
- [Host guide](docs/host-workspace.md) · [Singer guide](docs/singer-guide.md)
- [Plain-language QA test guide](docs/qa/qa-test-guide.md)
- [Mobile Host and Piggyback modes](docs/mobile-app.md)
- [Sources](docs/source-status.md) · [Remote singer screens](docs/singer-screen-sharing.md)
- [Architecture](docs/architecture.md) · [Remaining work](docs/remaining-work.md)
- [Automatic releases](docs/releasing.md)
- [Product specification](docs/product-specification.md) — the maintained source for generated planning documents.

## License

The Proper Volume’s original Booth software is licensed under [MPL 2.0](LICENSE). See [licensing scope](LICENSING.md) and the separate [branding terms](TRADEMARKS.md).
