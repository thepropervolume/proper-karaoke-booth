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

KaraBooth 0.10.41 on Windows and mobile web, with sample songs and singers. Native mobile screenshots below are from 0.10.39.

### Host workspace · dark mode

Search the library and manage the singer rotation with the singer preview alongside.

![KaraBooth Night host view with search results, singer preview, and a fictional singer rotation.](docs/screenshots/screenshot-booth-desktop-host-70a8d1f70612.png)

### Singer Display

Give singers a separate screen for lyrics, the upcoming rotation, and the show banner.

![KaraBooth Singer Display shows sample lyrics, the current singer, upcoming turns, and a show banner.](docs/screenshots/screenshot-booth-desktop-singer-c0dbaf0d0db0.png)

### Queue Display settings · light mode

Search Preferences for `queue screen` to find Queue Display actions and options.

![Day-mode Preferences showing Queue Display actions and presentation settings.](docs/screenshots/screenshot-booth-desktop-preferences-907b67fc2af0.png)

### Independent bumper volume

Hover over or focus Bumper Music to adjust its volume separately from karaoke playback.

![KaraBooth host toolbar with its Bumper Music volume control open while the bumper is playing.](docs/screenshots/screenshot-booth-desktop-bumper-76f5f09739ce.png)

### Singer companion on mobile web

<img src="docs/screenshots/screenshot-booth-mobile-web-search-497455883c65.png" width="240" alt="Night-mode singer web search with five fictional songs matching a Midnight query.">

### Mobile companion on Android

| Song search | Song details | Playlists |
| --- | --- | --- |
| <img src="docs/screenshots/screenshot-booth-android-search-eab88efeb245.png" width="240" alt="KaraBooth Android Search with fictional matches for Midnight"> | <img src="docs/screenshots/screenshot-booth-android-song-details-06f40401ce63.png" width="240" alt="KaraBooth Android song details with actions for a sample karaoke track"> | <img src="docs/screenshots/screenshot-booth-android-playlists-584324442a37.png" width="240" alt="KaraBooth Android Playlists with fictional saved songs"> |

### Mobile companion on iPhone and iPad

Welcome screens from KaraBooth 0.10.39 running on iPhone 17 Pro Max and iPad Pro 13-inch simulators.

| iPhone | iPad |
| --- | --- |
| <img src="docs/screenshots/screenshot-booth-ios-iphone-welcome-20e184e6d5ab.png" width="240" alt="KaraBooth Welcome on iPhone 17 Pro Max (Simulator), with guest and sign-in options."> | <img src="docs/screenshots/screenshot-booth-ios-ipad-welcome-1a6b9bb7de07.png" width="240" alt="KaraBooth Welcome on iPad Pro 13-inch (Simulator), with guest and sign-in options."> |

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
