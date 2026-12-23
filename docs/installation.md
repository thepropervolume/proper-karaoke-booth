# Installing The Proper Volume Karaoke Booth

Get packages from the [KaraBooth downloads page](https://release.thepropervolume.com/booth/). The [latest release manifest](https://release.thepropervolume.com/booth/latest/release-manifest.json) identifies the downloadable version, source commit and package hashes. Version-specific installers are kept for the five most recent releases. The download archive preserves release records and available notes for older versions. [Release process](releasing.md)

## Choose a package

| Platform | Package | Install or open |
| --- | --- | --- |
| Windows x64 | Setup EXE or portable ZIP | Run Setup to install and create a Start menu shortcut. Choose **All users** for a system install or **Only for me** for a per-user install. The last page offers **Launch KaraBooth**. For portable use, extract the whole ZIP to a folder and open the app from there. |
| Linux x64 | Debian DEB or AppImage | On Debian or Ubuntu, install the downloaded file with your package manager, for example `sudo apt install ./downloaded-karabooth.deb` using its actual filename. For the AppImage, make it executable and launch it. Integrate the AppImage with your desktop if you want it in the app launcher. |
| macOS 13 Ventura or later | Apple silicon or Intel PKG, DMG or ZIP | Choose the build for your Mac. The PKG installs the app in Applications. From the DMG or extracted ZIP, move the app to Applications before launching it. |
| macOS 12 Monterey on Intel | Monterey Intel DMG, when available | Look for the file ending in `-mac-monterey-x64.dmg` on the matching tagged [KaraBooth GitHub Release](https://github.com/thepropervolume/proper-karaoke-booth/releases). |

Windows development builds have no publisher signature. Earlier public macOS builds through 1.1.0 used ad hoc signatures and can be rejected by Gatekeeper. The updated macOS release process requires a Developer ID signature and Apple notarization. The Android debug APK and unsigned App Bundle are development artifacts. The unsigned iOS Simulator ZIP runs in the simulator. See the [mobile singer guide](mobile-app.md) and [store release process](releasing.md#coordinate-ios-and-android-store-releases) for the corresponding workflows.

## Find Booth after installation

Search for **KaraBooth** in Windows Start. Older Windows installers used **The Proper Volume Karaoke Booth** as the Start menu name. The macOS bundle declares **KaraBooth** as its display name and retains the existing application path (`proper-karaoke-booth.app` in Applications). Older Mac releases use the full product name. In Linux app launchers, search for **The Proper Volume Karaoke Booth** or **KaraBooth**. Launcher keyword support and ranking vary by desktop. AppImage launcher entries depend on desktop integration.

In Windows Installed apps, the version is shown separately from the app name. Setup preserves the Start shortcut's application identity when upgrading the same installation folder, including an upgrade that renames the shortcut to KaraBooth. A pin made from another install location or a portable copy may need to be recreated. Windows controls what appears under **Recently added**. For unattended installation, use `/S` from an elevated process for a system install, or `/currentuser /S` for a per-user install.

## Media tools

Open **Preferences → Library & Sources → Caching & Filesystem**. KaraBooth fetches and verifies a pinned yt-dlp release when search or downloads first need it. Choose **Stable** or **Nightly** and select **Prepare yt-dlp** to fetch it in advance. Set **Custom yt-dlp executable** if you need to use your own copy.

The Debian package installs FFmpeg as a dependency. For an AppImage, install it through your distribution's package manager. On Windows and macOS, Preferences detects FFmpeg and FFprobe and offers setup through WinGet or Homebrew when available. FFmpeg is needed for CD+G and LRC conversion and for downloads with separate audio and video. LRC conversion and embedded MP4 metadata inspection also use FFprobe. [Import formats](cdg-import.md) · [Download tools and cache](youtube-downloads.md)

## Install the CLI

Open a new terminal after installing KaraBooth and run `karabooth-cli --help`.

Run `man karabooth-cli` after installing a desktop DEB or macOS PKG, or a standalone CLI package that installs the manual page. The portable archive includes `karabooth-cli.1`. The [CLI guide](local-control-api.md#cli-usage) also lists commands, options, and troubleshooting steps.

Desktop installers bundle completion files in `control/completions` under their application resources. Use `karabooth-cli completion bash`, `zsh`, `fish` or `powershell` to print a copy for your shell. See the [setup examples](local-control-api.md#profiles-configuration-and-completion).

| Package | CLI installation |
| --- | --- |
| Windows Setup EXE | Under **Command Line Utility** on the Setup Options page, **Add karabooth-cli to PATH** is selected by default on fresh installs. The command is in the install folder. Setup updates user PATH for a per-user install or system PATH for a system install. |
| Windows portable ZIP or macOS DMG/ZIP | Put the app where you plan to keep it, then use **Preferences → Advanced Settings → CLI → Install CLI to PATH**. This applies to your user account. |
| Debian DEB | The package owns `/usr/bin/karabooth-cli`. Use the DEB if you need automatic CLI installation on Linux. |
| macOS PKG | The package installs `/usr/local/bin/karabooth-cli` and its `tpv-karaoke-booth` compatibility launcher. If you remove the app, remove those package-installed launchers too. |

Under **Local API** on the Setup Options page, Windows Setup selects **Enable the local API for new profiles** by default. Existing profile settings are preserved. Change the setting in **Preferences → Advanced Settings → API**. The API accepts authenticated requests from the same computer. [Local API and CLI guide](local-control-api.md)

Under **Privacy**, **Share local show activity** is off by default. An interactive Setup can change this choice for the installing Windows account’s default profile when its existing preference can be read. Silent upgrades preserve the saved choice. The private TPV dashboard receives only an activity signal, without song or singer names. This is the same opt-in as **Preferences → Updates & Support → Analytics**. [Analytics and data processing](internet-sessions.md#analytics)

### Standalone CLI distribution

The separate CLI communicates with KaraBooth’s authenticated local API. Install and run the desktop app on the same computer for commands that read or change a show. CLI help, version information, and completion generation also work with the app closed.

The standalone distribution workflow prepares archives for Windows x64, Linux x64 and arm64, and both Mac architectures. It also generates Linux RPMs and package definitions for Homebrew, WinGet, Scoop, and the Arch User Repository. The existing Debian app package provides the CLI. A generated package definition becomes installable through its channel after that channel publishes or accepts it.

For direct installation on macOS or Linux, use the published CLI release’s exact version and the archive SHA-256 for your platform. Download the installer as a file, check it against the published checksum list and run it locally. For example, replacing the version and hash with those from the published CLI manifest, use:

```sh
curl -fsSLo install-karabooth-cli.sh "https://release.thepropervolume.com/booth/cli/vVERSION/install-karabooth-cli.sh"
sh ./install-karabooth-cli.sh VERSION ARCHIVE_SHA256
```

The installer downloads the versioned archive and verifies the pinned SHA-256 before checking or installing its executable. It installs to `~/.local/bin` and reports the completion directory. Use the absolute `KARABOOTH_CLI_PREFIX` when you want a separate install directory. For Windows, verify the versioned ZIP with `Get-FileHash -Algorithm SHA256` before extracting it and running `karabooth-cli.exe --version`.

### macOS compatibility

Use the Apple silicon package on an M-series Mac and the Intel package on an Intel Mac. **About This Mac** shows the processor and macOS version. The release workflow records the versions it boots and verifies the signatures, notarization tickets and package layouts. Physical display, audio and Finder installation checks are tracked separately. [Release verification](release-acceptance.md)

The Intel Monterey preview uses Electron 43.9.2 and manual downloads. New builds of this edition stop January 5, 2027, when upstream security support for Electron 43 is scheduled to end. The regular Intel and Apple silicon editions require Ventura or later. [Electron platform requirements](https://www.electronjs.org/blog/electron-44-0#removed-macos-12-support) · [Electron support schedule](https://releases.electronjs.org/schedule)

## Check for updates

Select **Help → Check for Updates** for a manual check. Under **Preferences → Updates & Support**, choose **Notify me on startup**, **Download Only**, **Download and Install** or **Do Nothing**. **Download and Install** applies a prepared update after a normal quit.

For an installable release, **Upgrade Now** downloads and verifies the update, then starts the upgrade. Finish the show, imports and rooms before upgrading. Windows Setup can restart KaraBooth. A writable AppImage updates in place and relaunches. The DEB and macOS PKG open in the system installer and may require approval. For the Windows portable ZIP, use **Show Download** and extract the update manually.

Run `karabooth-cli upgrade` or `karabooth-cli update install` with the CLI bundled with KaraBooth. Windows Setup, macOS PKG and Debian installations support verified upgrades with the desktop closed. When KaraBooth is already open with the Local API enabled, the CLI can request its normal upgrade handoff. Finish the show, imports and rooms first. Complete any system prompts and check `karabooth-cli --version` afterward. For Windows portable ZIPs, download and extract the verified package. For AppImage, apply the update from **Updates & Support**. Update an independently installed CLI through its package manager or archive. [CLI update commands](local-control-api.md#cli-usage)

## Upgrade and back up a show

Use **File → Save Session As…** before replacing your installed version. Back up media, preferences and shortcuts separately. If the database schema changes, KaraBooth saves a checked pre-upgrade snapshot under `show-upgrade-backups` in the app profile. Keep that snapshot if you need to return to an older app version. [Backup and restore](show-database-safety.md)

### Before first 0.5.0 launch or downgrade

For a legacy 0.5.0 upgrade or rollback, use a backup made before the schema 3 migration with the compatible version of Booth. Preserve the associated settings, keybindings, private connection files and media separately.

## Build and verify packages

Use the repository root and the Node.js version pinned by [the release build workflow](../.github/workflows/release-build.yml). Run `npm ci`, then `npm run package:win`, `npm run package:linux` or `npm run package:mac` on the corresponding build platform. `electron-builder.config.mjs` defines the platform targets. The ignored `release/` directory holds local packages and build receipts. Build receipts identify the source commit and record package hashes. [Packaging and publication](releasing.md)

For version-specific changes and test scope, see [0.10.22 installer and media-tool changes](release-notes/v0.10.22.md), [0.10.24 remote setup and Linux fixes](release-notes/v0.10.24.md), [0.10.26 notes](release-notes/v0.10.26.md) and the [release acceptance records](release-acceptance.md).

## Historical verification

- **0.8.0** verified Windows and Linux x64 packaged launch and Apple silicon launch. The Intel Mac package passed payload and signature checks. [Release record](https://release.thepropervolume.com/booth/archive/v0.8.0/)
- **0.9.0** compiled Android and iOS Simulator builds and exercised the earlier mobile host and guest flows. The initial GitHub Actions publication attempt was blocked by artifact storage limits. [Mobile QA](qa/mobile-090-summary.md) · [Build record](https://github.com/thepropervolume/proper-karaoke-booth/actions/runs/44068671920)
- **0.9.1** introduced desktop Party Tyme consumer playback and a show schema migration. The direct-to-host publication workflow verified the complete installer set. [Party Tyme QA](qa/partytyme-091-summary.md) · [Build record](https://github.com/thepropervolume/proper-karaoke-booth/actions/runs/44382316384)

These results apply to the named versions. Use the release acceptance checklist to record newly verified platforms and hardware. [Earlier installer verification](https://github.com/thepropervolume/proper-karaoke-booth/blob/da4f1a8d9d4223fe9d6fdf46ba9f837798fd0ba7/docs/installation.md)
