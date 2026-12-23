# The Proper Volume Karaoke Booth

KaraBooth is a desktop app for hosting karaoke. Find songs, manage singer rotation, accept requests and play karaoke on a separate singer display.

## Downloads

- [KaraBooth Desktop for Windows, Linux and macOS](https://release.thepropervolume.com/booth/)
- [KaraBooth 1.2.0 release notes and packages](https://release.thepropervolume.com/booth/v1.2.0/)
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

KaraBooth 1.2.0 on Windows and mobile web uses fictional demo data. Native mobile screenshots below are from 0.10.39.

### Host workspace · Dark mode

![KaraBooth 1.2.0 host workspace with a fictional song library, singer preview and rotation.](docs/screenshots/screenshot-booth-desktop-host-fe724c322f11.png)

### Singer Display

![KaraBooth Singer Display with authored demo lyrics, current singer and upcoming rotation.](docs/screenshots/screenshot-booth-desktop-singer-bd69787b9880.png)

### Live Queue preferences · Light mode

![KaraBooth Day-mode Preferences with Live Queue and room settings for a fictional host.](docs/screenshots/screenshot-booth-desktop-preferences-0766ef06c80b.png)

### Native KaraStudio kit playback and Vocal Mix

![KaraBooth playing a synthetic TPV Kit with five individually adjustable audio stems.](docs/screenshots/screenshot-booth-desktop-tpvkit-mixer-12d28bac5e79.png)

### Native timed lyrics

![KaraBooth Singer Display with synchronized cyan lyric words and the second singer's authored color in a synthetic TPV Kit.](docs/screenshots/screenshot-booth-desktop-tpvkit-lyrics-ca2f4af5b315.png)

### Photo approval preferences

![KaraBooth Photo Display preferences offering Review before display and Allow live photos.](docs/screenshots/screenshot-booth-desktop-photo-preferences-66b644ea03a4.png)

### Guest photo review alerts

![KaraBooth host workspace with two actionable alerts for fictional pending guest photo submissions.](docs/screenshots/screenshot-booth-desktop-photo-alerts-4fc0c06f16ce.png)

### Singer companion on mobile web

| Room catalog | Host Library |
| --- | --- |
| <img src="docs/screenshots/screenshot-booth-mobile-web-karafun-search-8ab75b5cf081.png" width="240" alt="KaraBooth mobile web Catalog with enabled KaraFun access and fictional Karaoke Nerds and KaraFun results."> | <img src="docs/screenshots/screenshot-booth-mobile-web-host-library-3e126ba545b1.png" width="240" alt="KaraBooth mobile web Host Library browse with fictional search results on a compact phone."> |

| Song details | Live Queue |
| --- | --- |
| <img src="docs/screenshots/screenshot-booth-mobile-web-song-details-65430f9bc7bf.png" width="240" alt="KaraBooth mobile web song details with sample catalog metadata, key and tempo controls, queue and playlist actions."> | <img src="docs/screenshots/screenshot-booth-mobile-web-queue-c9a89e3c4d02.png" width="240" alt="KaraBooth mobile web Live Queue showing a fictional request up next with an estimated wait and notification."> |

| Songs for You and Year in Review | Notifications |
| --- | --- |
| <img src="docs/screenshots/screenshot-booth-mobile-web-year-in-review-a2802f061e5f.png" width="240" alt="KaraBooth mobile web Songbook recommendations and annual performance summary with sample history."> | <img src="docs/screenshots/screenshot-booth-mobile-web-notifications-72ce0526ed1a.png" width="240" alt="KaraBooth mobile web notification center with a fictional received song request."> |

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
