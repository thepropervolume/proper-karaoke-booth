# The Proper Volume Karaoke Booth

KaraBooth is a desktop app for hosting karaoke. Find songs, manage singer rotation, accept requests and play karaoke on a separate singer display.

## Downloads

- [KaraBooth Desktop for Windows, Linux and macOS](https://release.thepropervolume.com/booth/)
- [KaraBooth 1.5.1 release notes and packages](https://release.thepropervolume.com/booth/v1.5.1/)
- [KaraBooth Mobile Karaoke for iPhone and iPad](https://apps.apple.com/app/id6838505810)
- [KaraBooth Mobile Karaoke for Android](https://play.google.com/store/apps/details?id=com.thepropervolume.karaoke)

## Hosting features

- Search local files, Karaoke Nerds, YouTube and service catalogs from one library.
- Manage singer rotation and optional singer assignments, save playlists, and star host picks.
- A host preview, customizable singer screen and bumper music between songs.
- Phone requests through remote sessions and optional local-network singer screens.

Desktop playback with a connected KaraFun or Party Tyme consumer Premium account is experimental. Dropbox, Google Drive and FTP/SFTP libraries prepare upcoming queued MP4s in the background. See the [source status](docs/source-status.md) for availability and limitations.

## Run from source

See the [installation guide](docs/installation.md) for prerequisites. Use the Node.js version pinned in the [build workflow](.github/workflows/release-build.yml).

```sh
npm ci
npm run build
npm start
```

Run checks with `npm run test:ci`. KaraBooth can prepare its own verified yt-dlp build. See the [media tool guide](docs/youtube-downloads.md#media-tool-setup) for FFmpeg and FFprobe setup.

## Screenshots

KaraBooth 1.5.1 on Windows and mobile web with fictional show data. The native mobile screenshots below are from 0.10.39.

### Host workspace

![KaraBooth 1.5.1 with a library search, singer preview, rotation and playback controls.](docs/screenshots/screenshot-booth-desktop-host-8f6f0b22a7f6.png)

### Imported playlists

![Imported playlists with Originals and Other on the left and their song counts aligned on the right.](docs/screenshots/screenshot-booth-desktop-imported-760a98206ea6.png)

### Account Songbook

![A saved playlist on Windows with Add to Queue for exact matches and Find in Library for a missing recording.](docs/screenshots/screenshot-booth-desktop-account-songbook-b3354cd03a56.png)

### Discover

![The Discover tab with genre, style and mood filters and recording choices for a sample catalog.](docs/screenshots/screenshot-booth-desktop-discover-7c2eb92e65fb.png)

### Filesystem sources

![The Sources page with file and folder import, library management and search visibility.](docs/screenshots/screenshot-booth-desktop-sources-7342111027c0.png)

### Recording formats

![The Format column shows CD+G, paired lyrics and a TPV Kit with a tooltip linking to KaraStudio.](docs/screenshots/screenshot-booth-desktop-format-8125769569ec.png)

### Add to Queue

![A host choosing a singer, a key change and tempo for a single request.](docs/screenshots/screenshot-booth-desktop-queue-336a8fce6ed0.png)

### Singer Display

![Singer Display with original demo lyrics, current performer and next singer.](docs/screenshots/screenshot-booth-desktop-singer-0e63507abeea.png)

### Live Queue preferences

![Live Queue preferences for room access, guest permissions and the on-screen QR code.](docs/screenshots/screenshot-booth-desktop-preferences-39e796f2fab8.png)

### My Music on mobile

![My Music with Starred Songs, a saved playlist and the Performance History section.](docs/screenshots/screenshot-booth-mobile-web-my-music-a234e1810148.png)

### Mobile playlist

![Two songs in a mobile playlist with reorder handles and individual song menus.](docs/screenshots/screenshot-booth-mobile-web-playlist-b10365dc84ea.png)

### Mobile song details

![A playlist song on mobile with key, tempo, queue, star and save actions.](docs/screenshots/screenshot-booth-mobile-web-song-details-6cb19caed17a.png)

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
