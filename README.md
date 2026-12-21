# The Proper Volume Karaoke Booth

KaraBooth is a desktop app for hosting karaoke. Find songs, manage singer rotation, accept requests and play karaoke on a separate singer display.

## Downloads

- [KaraBooth Desktop for Windows, Linux and macOS](https://release.thepropervolume.com/booth/)
- [KaraBooth 1.1.0 release notes and packages](https://release.thepropervolume.com/booth/v1.1.0/)
- [KaraBooth Mobile Karaoke for iPhone and iPad](https://apps.apple.com/app/id6838505810)
- [KaraBooth Mobile Karaoke for Android](https://play.google.com/store/apps/details?id=com.thepropervolume.karaoke)

## Hosting features

- Search local files, Karaoke Nerds, YouTube and service catalogs from one library.
- Manage singer rotation and optional singer assignments, save playlists, and star host picks.
- A host preview, customizable singer screen and bumper music between songs.
- Phone requests through remote sessions and optional local-network singer screens.

Desktop playback with a connected KaraFun or Party Tyme consumer Premium account is experimental. Singa browser-assisted turns use the host’s own Singa account and shared song-page links. Dropbox, Google Drive and FTP/SFTP libraries prepare upcoming queued MP4s in the background. See the [source status](docs/source-status.md) for availability and limitations.

## Run from source

See the [installation guide](docs/installation.md) for prerequisites. Use the Node.js version pinned in the [build workflow](.github/workflows/release-build.yml).

```sh
npm ci
npm run build
npm start
```

Run checks with `npm run test:ci`. KaraBooth can prepare its own verified yt-dlp build. See the [media tool guide](docs/youtube-downloads.md#media-tool-setup) for FFmpeg and FFprobe setup.

## Screenshots

KaraBooth 1.1.0 on Windows and mobile web uses sample data. The native mobile screenshots below are from 0.10.39.

### Host workspace · dark mode

![KaraBooth host workspace with a sample song library, singer preview and rotation.](docs/screenshots/screenshot-booth-desktop-host-836b7dd09aea.png)

### Singer Display

![KaraBooth Singer Display with sample lyrics, the current singer and the upcoming rotation.](docs/screenshots/screenshot-booth-desktop-singer-bd69787b9880.png)

### Live Queue preferences · light mode

![KaraBooth Day-mode Preferences with Live Queue and room settings.](docs/screenshots/screenshot-booth-desktop-preferences-c219305df404.png)

### Singa browser-assisted turns

![KaraBooth Sources with the Singa browser-assisted form filled with fictional song details.](docs/screenshots/screenshot-booth-desktop-singa-source-df5603df71ee.png)

![KaraBooth host workspace showing a staged fictional Singa song ready for a manual browser-assisted start.](docs/screenshots/screenshot-booth-desktop-singa-staged-faa70326cb8a.png)

![KaraBooth host workspace with a fictional active Singa turn and explicit completion, skip and return controls.](docs/screenshots/screenshot-booth-desktop-singa-active-fa15c52f0889.png)

### Singer companion on mobile web

| KaraFun Search | Host Library |
| --- | --- |
| <img src="docs/screenshots/screenshot-booth-mobile-web-karafun-search-a9ff7d937e08.png" width="240" alt="KaraBooth mobile Search with the enabled KaraFun source selected and fictional results."> | <img src="docs/screenshots/screenshot-booth-mobile-web-host-library-3fdc7f24a642.png" width="240" alt="KaraBooth mobile Search with the host library selected and fictional song results."> |

| Song details | Live Queue |
| --- | --- |
| <img src="docs/screenshots/screenshot-booth-mobile-web-song-details-4d50e07ddb7f.png" width="240" alt="KaraBooth mobile song details showing a fictional KaraFun recording with its metadata and request controls."> | <img src="docs/screenshots/screenshot-booth-mobile-web-queue-cb89490598f7.png" width="240" alt="KaraBooth mobile Live Queue showing a fictional performance, upcoming singers and the guest’s own turn."> |

| Songs for You and Karaoke Wrapped | Reviewed public profile (sample account) |
| --- | --- |
| <img src="docs/screenshots/screenshot-booth-mobile-web-karaoke-wrapped-f76a93b416b4.png" width="240" alt="KaraBooth mobile Songbook recommendations and annual performance summary with sample data."> | <img src="docs/screenshots/screenshot-booth-mobile-web-public-profile-4d5e3abfe759.png" width="240" alt="KaraBooth mobile public profile approved in an isolated review fixture, with sample favorites, playlist and performance history."> |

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
