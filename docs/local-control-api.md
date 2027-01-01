# KaraBooth local control API and CLI

The CLI controls a running KaraBooth desktop profile through an authenticated loopback API. Start the desktop, enable **Preferences → Advanced Settings → API → Enable Local API and CLI**, and save. The same section has separate opt-ins for **Allow Local API to change the queue** and **Allow Local API to control playback**. Both default off. Playback permission also covers bumper music, key and tempo changes. The installer can offer the API for new Windows profiles. [Install the CLI](installation.md#install-the-cli)

The desktop bundles a launcher. A separately installed CLI can also talk to a compatible running desktop on the same computer. Both clients use the same profile discovery, permissions, and command contract. [Standalone distribution](installation.md#standalone-cli-distribution)

## Home Assistant

1. Open **Preferences → Integrations → Home Assistant** in KaraBooth and turn on **Publish to Home Assistant**. Enter the hostname or IP address of the MQTT broker Home Assistant uses and the username and password for KaraBooth's MQTT account.
2. Leave **Use TLS** selected if the broker supports it. The default port is **8883**. For a broker using unencrypted MQTT on your trusted private network, clear **Use TLS** and use port **1883**, or the port configured on the broker. Unencrypted MQTT sends broker credentials in clear text. A broker with a public address requires TLS.
3. Select **Save Home Assistant Settings**.

When KaraBooth shows **Connected**, open **Settings → Devices & services → Discovered** in Home Assistant and confirm the named device. If discovery is unavailable, choose **Add integration → KaraBooth → MQTT** and enter the Device ID shown in desktop Preferences. Each desktop profile keeps its own ID. The initial name uses the computer's hostname, and you can edit the name before pairing.

The built-in MQTT connection uses the broker details above. The **Bridge URL** and **Bridge token** belong to the separate HTTPS companion setup.

To start and stop Live Queue from Home Assistant, enable **Allow Home Assistant to start and stop Live Queue**. To start and stop the selected bumper track, enable **Allow Home Assistant to control Bumper Music**. Each permission is independent. Save and select **Copy Control Key**. Paste the key into that KaraBooth integration entry's options in Home Assistant. The key is specific to the installation and separate from the MQTT account. [Install the Home Assistant extension](https://github.com/thepropervolume/ha-karabooth#install-and-pair-in-home-assistant)

The built-in MQTT connection publishes while KaraBooth is open. Use the separate companion for direct HTTPS pairing or Singer Screen snapshots. The CLI's **home-assistant status** command reports the companion's registered endpoint and device ID.

### Choose Home Assistant controls

Use **Preferences → Integrations → Home Assistant → Advanced Options** or **Edit → Home Assistant Options**. The first use creates `home-assistant.yaml` in this profile. It lists the control and sensor IDs for this build, each enabled by default. Change the name or set `enabled` to `false`. Leave IDs in place. Names are visible to the MQTT broker. Keep names short and free of personal data.

```yaml
entities:
  controls:
    live_queue:
      - name: "Live Queue"
        enabled: true
    playback_play:
      - name: "Start song"
        enabled: true
    playback_skip:
      - name: "Skip song"
        enabled: false
  sensors:
    device_name:
      - name: "Booth name"
        enabled: true
```

Choose **Edit → Reload Home Assistant Options**, save the connection settings or restart the host. Missing IDs use their defaults. Unknown keys, duplicate keys, aliases and invalid types are rejected. A failed manual reload keeps the previous valid choices. If the configuration is invalid at startup, MQTT stays offline until corrected. You can also use `karabooth-cli home-assistant edit`, `home-assistant reload` and `home-assistant entities`.

Install the matching [Home Assistant integration](https://github.com/thepropervolume/ha-karabooth). Device playback, configuration entities and diagnostic sensors share the installation's existing device ID. Make sure the device account can subscribe to `host/command` and publish `host/reply` under the same device topic prefix. The Home Assistant account needs the opposite permissions. Keep the broker and ACLs private.

Visibility alone grants no access. Save **Allow Home Assistant to use additional host controls** and pair the existing private key before using playback, key, tempo, display, queue selection or settings controls. Room and bumper controls keep their own permissions. Live Queue recovery and the three room link buttons require room control too. **Open Live Queue URL on host**, **Copy Live Queue URL on host** and **Copy Live Queue QR image on host** use the current share link on the desktop. They cannot supply a different URL or read the clipboard. The controller buttons can copy or open the URL of an already running controller on the desktop. Neither the URL nor the controller password is returned to Home Assistant. **Seek to second** moves the active song to an absolute position. Rewind and Forward work in steps of 10 or 60 seconds. A disabled action is rejected at the desktop. Disabling a specific start or stop direction also blocks that direction on the combined room switch. Current-song controls act on the track playing at command time. Use a separate automation for each direction.

**Refresh Discover Metadata** (`entities.controls.refresh_discover_metadata`) checks for new genres, styles and moods and rematches saved songs in the background. Enable additional host controls and pair the device key. Room and bumper permissions are unnecessary. The **Refresh Local Library** button (`entities.controls.refresh_local_library`) sends `library.refresh-local` and reapplies filename templates without a preview. The separate **Refresh** diagnostic button updates device status. To rescan local files and apply filename templates, use **Refresh local library** beside **Song Library** on the desktop. Existing YAML files inherit the Discover button by default. To hide it, set `enabled: false` on its entry and reload Home Assistant options in KaraBooth.

Ordinary scalar preferences are switches, numbers or selects. Volume uses 0–100 percent. The settings shortcuts open the matching desktop panel, including the controller, audio, cache, updates and Home Assistant settings. Complete complex edits, credentials, consent and file pickers on the host. Operating-system editing, quitting the app, installing updates and reloading automation permissions stay local. End Show opens the desktop confirmation. Broker messages never contain an arbitrary CLI command, path, private incident, password or singer roster.

## File management and downloads

These authenticated CLI commands use the running desktop. Choose files on the host and confirm removals there. The CLI never takes an arbitrary file path for these actions. An `opened` response acknowledges the request to open a desktop control. Check import progress and final removal results in KaraBooth.

```sh
karabooth-cli library sources
karabooth-cli library files
karabooth-cli library add-files
karabooth-cli library add-folder
karabooth-cli library remove-file
karabooth-cli library remove-folder
karabooth-cli library discover
karabooth-cli collections refresh
karabooth-cli library refresh
karabooth-cli library refresh-local
karabooth-cli resources mobile
karabooth-cli resources studio
```

`library discover` opens Discover. Both `collections refresh` and `library refresh` send `library.refresh` without switching tabs or bringing the window forward. A `started` response acknowledges a background scan. `in-progress` means a scan is already running. KaraBooth reports the result on the desktop, including when it used saved data. Repeated checks within 15 seconds can reuse the latest catalog. Turning off Karaoke Nerds in Sources prevents online catalog checks.

For a search term identical to a command, use `karabooth-cli library search "files"`.

## CLI usage

```text
Usage:
  karabooth-cli [COMMAND [ARGS...]] [OPTIONS]
  karabooth-cli [COMMAND [SUBCOMMAND]] --help
  karabooth-cli --version [--json]
  karabooth-cli completion [bash | zsh | fish | powershell]
  karabooth-cli completion install [bash | zsh | fish | powershell]
```

Square brackets indicate optional arguments, parentheses group alternatives, and `|` separates choices. Run the CLI without a command for `status`. Use `COMMAND --help` for subcommands, or `COMMAND SUBCOMMAND --help` for the exact operands. Help, version information, and completion generation work without a running host or a discovery file.

On supported Linux and macOS package installs, use `man karabooth-cli` for the manual page. Portable CLI downloads include the manual file.

| Command | Function |
| --- | --- |
| `status`, `capabilities`, `state` | Verify the running desktop profile, inspect advertised operations, or read its current show snapshot. |
| `library refresh-local` | Scan added local folders and apply filename templates immediately. The response gives folder and metadata update counts. Follow import progress on the desktop. |
| `collections refresh` or `library refresh` | Check Discover tags and rematch saved songs. To rescan local files, use **Refresh local library** beside **Song Library** on the desktop. |
| `library [search] [QUERY] [--cursor CURSOR] [--limit N]` | Find version IDs and recording formats in saved recordings. Page size is 1–100 and defaults to 50. Repeat the same query with its `nextCursor` to continue. |
| `singers [list] [--page N]` | Find current show singer IDs, 100 per page. The first page is zero. |
| `queue [list]`, `queue add VERSION_ID [--singer SINGER_ID] [--with SINGER_ID,SINGER_ID] [--key SEMITONES] [--tempo PERCENT]` | Show pending and upcoming requests, or request a saved recording. Omit the singer for an unassigned request. |
| `queue edit REQUEST_ID VERSION_ID [--singer SINGER_ID] [--with SINGER_ID,SINGER_ID]` | Set a request’s recording and singer assignments. Omitting the singer clears the assignment. |
| `queue (accept \| reject \| remove \| promote) REQUEST_ID`, `queue move REQUEST_ID [--before REQUEST_ID]`, `queue reset-order` | Change an existing request or return the queue to automatic order. Omit `--before` to move a request to the end. |
| `queue command (JSON \| -)` | Send an exact revisioned queue envelope and retain the original command ID for receipt recovery. `-` reads UTF-8 JSON from standard input. |
| `controller [status]`, `controller settings`, `controller open`, `controller copy-url` | Check availability, open controller preferences, view the live controller in the desktop browser or copy its URL on the desktop. Set and reveal passwords only in Preferences. |
| `room [status]`, `room start [CODE]`, `room (resume \| stop \| toggle)` | Manage Live Queue. `resume` uses an eligible private Smart Recovery checkpoint. `live-queue` is an alias. Poll `room status` for `online` or `stopped` after a transition is accepted. |
| `home-assistant [status] [--include-token]` | Read the registered bridge URL and device ID. Explicit token export uses JSON on stdout. |
| `settings [list]`, `settings get KEY`, `settings explain [KEY]` | Read saved settings and see types, defaults, choices, and restrictions. List and get accept `--include-private-paths` as an explicit owner request. |
| `settings set KEY VALUE`, `settings toggle KEY` | Save a validated preference or invert a writable Boolean. Use literal text for strings and JSON for numbers, booleans, arrays, and objects. |
| `shortcuts [list]`, `shortcuts get ACTION`, `shortcuts explain [ACTION]` | Inspect effective bindings and defaults. Shortcut explanations are available offline. |
| `shortcuts set ACTION (BINDINGS \| none)`, `shortcuts reset ACTION` | Replace a shortcut with comma-separated bindings, disable it with `none`, or restore its defaults. |
| `playback [status]`, `playback play [VERSION_ID]`, `playback (pause \| stop \| skip \| restart)`, `playback seek SECONDS` | Read playback or use the existing host transport. Play without an ID starts or resumes. Seek uses a nonnegative position on the current track. |
| `playback (rewind \| forward) [10\|60]`, `playback (mute \| volume-up \| volume-down)` | Seek relative to the current confirmed position or adjust KaraBooth volume. Relative seek defaults to ten seconds. |
| `show end --confirm`, `show status` | End the current show or check its most recent shutdown status. Ending clears unfinished requests, stops playback and closes live connections. It requires both queue and playback control. |
| `bumper [status]`, `bumper (on \| off \| toggle)` | Read the current bumper status, play the configured bumper track, or stop bumper music. Uses the independent bumper music volume. |
| `quit` | Request a clean desktop shutdown. Finish active songs, rooms, or imports first. |
| `key [status]`, `key set SEMITONES [--generation ID]`, `key (reset \| check) [--generation ID]`, `key save [--scope track\|singer] [--generation ID]` | Inspect, change or save the pitch for a performance. |
| `tempo [status]`, `tempo set PERCENT [--generation ID]`, `tempo (reset \| check) [--generation ID]`, `tempo save [--scope track\|singer] [--generation ID]` | Inspect playback adjustments, change or check the current performance’s tempo, or save the confirmed tempo as a default for the track or its singer. |
| `cache [status]`, `providers [status]` | Read cache counts and bytes or the desktop's provider status. KaraFun and Party Tyme report sign-in and subscription separately. The response also covers retired Singa's saved tracks, Dropbox, Google Drive and FTP/SFTP. These results omit filesystem paths and credentials. |
| `reports [list] [--period all\|30\|90] [--page N]`, `reports tracks SHOW_ID [--page N]` | Read reports and tracks stored on the desktop. Pages start at zero. |
| `update [status]`, `update (check \| download)`, `update install`, `upgrade` | Inspect, check, download, or install a signed desktop update. `upgrade` is an alias for `update install` and updates the CLI bundled with the desktop. |
| `open (settings \| keybindings)` | Open the requested desktop view. The legacy `--settings` and `--keybindings` shortcuts remain available. |

For a group, pass the primary singer with `--singer` and up to five more with `--with`. The older `--co-singer` flag remains available for one partner. The queue API accepts `additionalSingerIds` on request and edit commands. Use an empty array to remove all additional singers, or omit both partner fields to preserve them in an API edit. Group rows include an ordered `singerIds` array.

### Upgrade the installed desktop

End playback, imports and Live Queue first. Close KaraBooth or let the bundled CLI request a normal exit through the local API. A busy show can block shutdown. Run `karabooth-cli upgrade` or `karabooth-cli update install` with the bundled CLI. It checks the signed feed first. If an update is available on Windows, type **y** or **n** at each question, or press **Enter** to keep the displayed value. The folder prompt also accepts a new absolute path. Changing scope suggests the corresponding default folder. With no interactive terminal or in JSON mode, omitted choices keep their current values.

Choose at most one preset to skip questions. Individual switches override the preset.

- `--no-changes` keeps scope, folder and settings.
- `--use-defaults` uses the all-users Program Files location and initial Setup choices.
- `--yes-to-all` checks every box, including launch after setup. This also permits unreviewed photos and activity sharing.
- `--no-to-all` clears every box. Both all-checkbox presets keep the current scope and folder.

Use `--global` for all users or `--local` for this user. Use `--location` (alias `--destination`) for an empty folder or the existing installation. Setup choices include `--path` / `--no-path` for PATH, `--api` / `--no-api` for new profiles, `--live-photos` / `--no-live-photos` for photos without review, `--share-activity` / `--no-share-activity` for local activity sharing with The Proper Volume (also enables incident summaries on a new profile), and `--launch` / `--no-launch` to control startup.

```powershell
karabooth-cli upgrade --no-changes
karabooth-cli upgrade --use-defaults --local --location "D:\Apps\KaraBooth" --no-launch
```

Approve Windows elevation when requested. The CLI reports the Setup process ID once Windows starts it. Setup completes after the CLI exits. A successful install removes its verified installer from `%TEMP%\karabooth-upgrade-*`. A failed install may retain the file for diagnosis. Check `karabooth-cli --version` after Setup finishes. If an older CLI reports a handoff and nothing opens, run the current Windows installer manually once.

On macOS, complete the PKG installer. For the portable Windows ZIP use `update download` and extract the verified package. AppImage users can use Updates & Support in Preferences. Debian can prompt for package manager approval.

Update independently installed CLI packages through their package manager or archive. If your bundled CLI predates closed-app updates, use **Preferences → Updates & Support** or install the current package once.

```sh
karabooth-cli library search "Oasis Wonderwall" --limit 20 --json
karabooth-cli songbook status
karabooth-cli songbook open
karabooth-cli singers list --page 0
karabooth-cli queue add VERSION_ID --singer SINGER_ID --key -2 --tempo 110
karabooth-cli settings get hostZoom
karabooth-cli settings set allowEveryoneQueueManagement true
karabooth-cli settings explain sourceVisibility.karaokenerds
karabooth-cli settings toggle sourceVisibility.karaokenerds
karabooth-cli settings set hostZoom 120
karabooth-cli settings explain photoReviewRequired
karabooth-cli settings set librarySourceFilters '["local","karaokenerds"]'
karabooth-cli providers status --json
karabooth-cli room start my-room
karabooth-cli room status
karabooth-cli show end --confirm
karabooth-cli show status
karabooth-cli key status
karabooth-cli key set -2 --generation GENERATION_ID
karabooth-cli tempo status
karabooth-cli tempo set 95 --generation GENERATION_ID
karabooth-cli reports list --period 30 --page 0 --json
```

**End Show** requires explicit confirmation and both local queue and playback control. The desktop commits the cleared queue and stopped playback before reporting `ending`. Check `show status` for `ended` or `incomplete` with the remaining cleanup. Library, singers, and completed history are retained. The authenticated `show.end` operation takes `confirmed: true`, `showId`, and `hostEpoch` from the current queue. `show.status` is read-only and reports the last attempt in this launch. Retry after checking the current state if a connection did not confirm shutdown.

Set `photoReviewRequired` to `true` to require review (default), or `false` to allow compatible guests to choose live photo display. The setting persists across shows and restarts.

Use IDs from `library search`, `singers list`, `queue list`, and `reports list` for the corresponding commands. An explicit room code must be 3–48 lowercase letters, digits, or internal hyphens. Reserved codes are rejected. Live Queue returns its public singer URL, which can differ from the desktop’s custom QR destination.

`settings get|set|toggle|explain` exposes the global `autoEnableLiveQueue` and `smartLiveQueueRecovery` preferences, both off by default, plus `boothName` and `hostHandle`. Duplicate booth names are allowed. Changing the handle selects the next room code without renaming an active room. `room status` includes `recoveryAvailable` and `recoveryExpiresAt`; it excludes private recovery proofs and participant details. `room stop` cancels a saved startup/recovery intent even when the host is currently disconnected. See [recovery behavior and limits](internet-sessions.md#advanced-queue-options).

Tempo uses 75–125 percent in one-percentage-point increments. The original is 100. The current recording must support tempo adjustment. A generation from `tempo status` guards changes against the next song. `tempo save` defaults to `--scope track`. Use `--scope singer` when the current performance has an eligible singer. `tempo status` also reports key capability. Key uses whole semitones from −6 to +6. Use `key set -2` to lower the pitch two semitones or `key reset` to return to the original key. The same generation and save options apply. Omitted queue fields inherit the saved defaults. Explicit values of 0 and 100 override them.

Use `settings explain` for the running desktop's full list of preference keys and write restrictions. Refresh folders, change provider sign-in, approve photos, and manage permanent co-hosts in the desktop.

`providers status` reads the running desktop's latest status without requesting a fresh provider check. For KaraFun and Party Tyme, `state` reports sign-in and `subscription` reports `active`, `inactive`, or `unknown`. An inactive result requires an explicit account response. Missing evidence and unavailable checks report `unknown`. The legacy Party Tyme `premium` flag remains available for existing callers. Use `subscription` to distinguish confirmed inactive from unknown. Dropbox reports connection and folder selection. Google Drive and FTP/SFTP report connection and indexed track counts. Singa reports retired mode and its legacy saved song count. Recovery of an interrupted active Singa turn remains available in the desktop host controls.

The desktop prepares queued cloud tracks from its workspace, the CLI, and Live Queue. `queue list --json` includes `playbackDeferred: true` on requests held after a playback failure. The desktop's Event Logs show the reason. After fixing the issue, run `queue promote REQUEST_ID` to return the request to the front. Use `queue edit REQUEST_ID VERSION_ID` with the appropriate singer flags to replace the recording.

### Global options and output

| Option | Effect |
| --- | --- |
| `-h`, `--help` | Show help for the selected command. |
| `-v`, `--version` | Show the CLI build’s version, commit, and build date. Source runs may report unknown build provenance. |
| `-F FMT`, `--format FMT`, `--output FMT` | Select `table` (default), `text`, `json`, or `tsv`. `--json` is an alias for `--format=json`. |
| `-q`, `--quiet` | Suppress optional diagnostics. Command output and errors remain available. |
| `--verbose`, `--debug` | Trace route names, result status, and timing to standard error. Trace output omits bearer credentials and request arguments. |
| `--no-color` | Disable terminal color. The CLI also respects `NO_COLOR`. |
| `--profile-dir DIR` | Select a desktop user-data directory. |
| `--discovery FILE` | Select an existing `control-api.json` in the corresponding profile. Use one profile selector. |
| `--endpoint URL` | Require the discovered endpoint to match an explicit `http://127.0.0.1:PORT` value. |
| `--` | End option parsing so an operand beginning with `-` can be passed literally. |

Successful output goes to standard output. Errors and optional tracing go to standard error. Table and text favor readability. Tables can abbreviate long values. TSV renders top-level arrays in columns and objects as key/value rows, serializing nested values. Use JSON for scripts that need the API result envelope or structured errors. Update scripts written for the earlier JSON default to pass `--json` explicitly. The bare `library QUERY`, `queue`, `settings`, and `shortcuts` forms continue to work.

| Code | Meaning |
| --- | --- |
| 0 | Success, help, version, or completion output. |
| 1 | The host could not complete the operation or rejected a change under its current rules. |
| 2 | Invalid usage, input or request size. |
| 65 | Invalid, incompatible or oversized host response (sysexits data error). |
| 69 | Host unavailable, disabled, absent or missing a requested capability (sysexits unavailable). |
| 75 | Temporary failure such as a busy host, timeout, stale cursor or stale queue revision (sysexits temporary failure). Read current state before retrying. |
| 77 | Authorization, owner-only file validation, or discovery binding failed (sysexits permission failure). |

Automation written for the earlier CLI should migrate exit checks from the old 3–7 range to the current values above. Use the structured `error.code` or `result.code` for specific recovery decisions.

### Profiles, configuration and completion

Highest to lowest precedence:

1. CLI flags.
2. Environment variables `KARABOOTH_PROFILE_DIR`, `KARABOOTH_DISCOVERY`, `KARABOOTH_ENDPOINT`, and `KARABOOTH_FORMAT`.
3. `.karaboothrc` in the current working directory.
4. User `karabooth/config.json` in Windows `APPDATA` (default `~/AppData/Roaming`), macOS `~/Library/Application Support`, or an absolute Linux `XDG_CONFIG_HOME` (default `~/.config`).
5. The default desktop profile named `proper-karaoke-booth` in that platform’s configuration directory and table output.

Both config files accept the optional nonempty string keys `profileDir`, `discovery`, `endpoint`, and `format`. Use `profileDir` or `discovery` at each configuration level. The first level in precedence that selects a profile determines the profile. Endpoint and format are resolved independently. Relative paths in a config file are resolved from that file’s directory. Relative flag or environment paths are resolved from the current working directory. Invalid config is reported before connecting. Keep credentials out of both files. Run from a trusted working directory when using a project config.

```json
{
  "profileDir": "./booth-test-profile",
  "format": "json"
}
```

An endpoint override still requires the owner-only discovery file, matching profile, and active PID. The port is assigned anew when the API starts, so remove a pinned endpoint after it changes.

Tab completion works with the desktop closed. Use `completion [SHELL]` to print the script. `completion generate [SHELL]` is also accepted. If the shell is omitted, KaraBooth detects the calling shell or uses a supported login shell when the parent is unknown. Pass a shell name explicitly if detection is ambiguous.

Use `karabooth-cli completion install SHELL` to install the script in a user folder. Fish loads it automatically. Bash can load it through the `bash-completion` package. For Zsh, PowerShell, or Bash without that package, the command prints the activation line on stderr. Add that line to your own profile to load it in future sessions. Installation leaves startup files alone, refuses a different existing script, and can be repeated safely. `--json` includes the path and activation command. Help and generation work without accessing the desktop.

When `--help` recognizes an older loaded or installed completion script, it prints a refresh hint on stderr. Regenerate and source scripts you exported yourself. For a file installed by `completion install`, follow the hint to move the old file aside and install the new one. Reload your shell afterward. `--quiet` suppresses the hint. An older unmarked export in a custom location must be refreshed manually.

To load without installing, source the generated script for the current Bash or Zsh session with the appropriate command. Add the matching line to your shell startup file to keep it. In Zsh, load it after `compinit`.

```sh
# Bash
source <(karabooth-cli completion bash)
# Zsh
source <(karabooth-cli completion zsh)
```

Fish loads the generated file automatically in new sessions.

```fish
mkdir -p "$__fish_config_dir/completions"
karabooth-cli completion fish > "$__fish_config_dir/completions/karabooth-cli.fish"
```

Save the generated PowerShell script beside your profile and load it. To keep completion across sessions, add the last line with the full path to your PowerShell profile. Keep the script out of the directory that contains the CLI executable.

```powershell
$completion = Join-Path (Split-Path -Parent $PROFILE) 'karabooth-cli.completion.ps1'
New-Item -ItemType Directory -Force (Split-Path -Parent $completion) | Out-Null
karabooth-cli completion powershell | Set-Content -Encoding utf8 -LiteralPath $completion
. $completion
```

### Troubleshooting

| Symptom | What to check |
| --- | --- |
| Cannot find `karabooth-cli` | Open a new terminal and confirm which copy resolves using `Get-Command karabooth-cli` in PowerShell or `command -v karabooth-cli` in Bash or Zsh. Check [CLI installation](installation.md#install-the-cli). |
| Local host unavailable | Start KaraBooth for show commands and enable its Local API. Run `status` with the profile you intend to manage. For a closed-app upgrade, use the CLI bundled with the installed desktop. |
| CLI uses a different profile or endpoint | Check `--profile-dir`, `--discovery` and `KARABOOTH_*` overrides, and the current directory's `.karaboothrc`. Remove a stale `--endpoint` pin after the host port changes. |
| Permission or capability denied | Verify which operations are advertised with `capabilities`. Enable queue or playback permission in the desktop as needed. Configure private provider and authorization settings in the desktop. |
| Busy or stale queue response | Read `state` or `queue list`, then retry on the current revision. Finish active playback, rooms and imports before quitting or installing an update. |
| No verified update for this copy | Check the installed version and package. Run `update check` with the bundled CLI. A standalone CLI gets updated through its package manager. |

## HTTP contract

The [OpenAPI 3.1 document](local-control-openapi.yaml) describes the routes, request bodies, authorization, and result shapes. Read `GET /v1/capabilities` before using optional actions. The host advertises available reads, navigation actions, setting writes, room actions, queue mutations, and desktop operations. `completeApplicationControl` is false.

| Method and route | Response or change |
| --- | --- |
| `GET /v1/capabilities` | API/application versions, capabilities, and limits. |
| `GET /v1/state` | Authorized show snapshot. Its internal shape can change. |
| `GET /v1/settings` | Validated settings and `redactedFields`. `?includePrivatePaths=true` returns configured paths to the owner. |
| `GET /v1/settings/definitions[?key=KEY]` | `definitions` containing key, type, description, default, write/toggle availability, and choices or bounds where applicable. Definitions omit current private values. |
| `POST /v1/settings` | Exact `{"action":"set","key":"hostZoom","value":120}` or `{"action":"toggle","key":"showRoomQr"}`. Returns `{key,value,changed}` after normal desktop preference validation and application. |
| `GET /v1/shortcuts` | Effective desktop bindings. |
| `GET /v1/library` | Saved recording search with `q`, `cursor`, and `limit` from 1–100. Rows include the original recording format ID, for example `cdg`, `lrc-flac`, `kit`, or `tpvkit`, and omit media paths. Older imports can report `lrc` or `lyric-pair` when their original type is uncertain. |
| `GET /v1/queue` | Show ID, epoch, revision, and up to 100 pending/upcoming requests. `truncated` indicates more. |
| `POST /v1/queue/commands` | Revisioned `request`, `editRequest`, `accept`, `rejectRequest`, `removeRequest`, `moveRequest`, `promoteRequest`, or `resetQueueOrder`. Requires the queue opt-in. Request and edit commands accept optional `coSingerId`. |
| `GET /v1/home-assistant[?includeToken=true]` | Read the registered bridge origin and device ID. Explicit owner-only token export is available for pairing. |
| `GET /v1/room`, `POST /v1/room` | Read room status or send `{"action":"start"}` (optional `slug`), `{"action":"stop"}`, or `{"action":"toggle"}`. |
| `POST /v1/actions` | Exact `{"action":"settings"}` or `{"action":"keybindings"}`, when advertised. |
| `POST /v1/operations` | Named desktop operations and their exact JSON arguments listed below. |

| Operation | Arguments and effect |
| --- | --- |
| `playback.status` | No arguments. Returns status, current generation and timeline, and staged request ID when present. |
| `playback.play` | Optional `versionId`. Without an ID, starts the staged request or resumes the active one. |
| `playback.pause`, `playback.stop`, `playback.skip`, `playback.restart` | No arguments. Use the normal desktop playback controls. |
| `playback.seek` | `position` in seconds, a finite nonnegative number. The active player must be ready. |
| `bumper.status` | No arguments. Returns `state`, `available`, `canStart`, `trackId`, and `trackName`. |
| `bumper.on`, `bumper.off`, `bumper.toggle` | No arguments. Control bumper music and return its status. A bumper can start between songs. |
| `app.quit` | No arguments. Returns `quit-requested` before clean desktop shutdown. Active playback, rooms, or imports can block the request. |
| `key.set`, `key.reset`, `key.check`, `key.save` | Use the same generation and scope fields as the corresponding tempo operations. Set requires a whole-number `value` between −6 and +6. Reset selects 0. |
| `key.status`, `tempo.status` | No arguments. Returns current generation, track/singer context, and confirmed key/tempo capability and values. |
| `tempo.set`, `tempo.reset`, `tempo.check` | `tempo.set` requires a `value` from 75–125 in steps of 1. Each accepts an optional `generation`. Reset requests 100 and check asks the singer player to confirm its state. |
| `tempo.save` | Requires `scope` of `track` or `singer`. Accepts an optional `generation`. Saves the last confirmed supported tempo as a default for the recording or its singer. |
| `singers.list` | Zero-based `page`. Returns the current show’s unarchived singers as `{singers,total,nextPage}`, 100 per page. |
| `shortcuts.set`, `shortcuts.reset` | `action` naming a registered shortcut. Set also accepts a `bindings` array of up to 16 canonical accelerators. An empty array disables it. |
| `cache.status` | No arguments. Returns `bytes`, `videos`, `lyricKits`, and a `partial` Boolean that indicates incomplete measurement. |
| `providers.status` | No arguments. Returns the sign-in and subscription status reported for KaraFun and Party Tyme, storage source status, retired Singa's saved track count, and enabled library sources. |
| `reports.list` | `period` of `all`, `30` or `90`, and zero-based `page`. Returns totals and up to 25 summaries per page with duration, track count, singers, photos, applause, and active state. |
| `reports.tracks` | `reportId` and zero-based `page`. Returns up to 50 tracks per page. Both report operations accept page numbers through 1,000,000. |
| `update.status`, `update.check`, `update.download` | No arguments. Check/download schedule the operation and immediately return current status with `phase` and optional `version`, `message`, and `installable`. Poll `update.status` to confirm the outcome. |
| `update.install` | Requires the exact `version` from an installable `downloaded` status. Returns `install-requested` before the desktop closes for installer handoff. Confirm the installed version separately. |

For example, `{"operation":"playback.seek","position":30}` is a valid body for `POST /v1/operations`. These routes accept only their listed fields. Playback, bumper, key and tempo changes require the playback opt-in. Settings fields can include dotted keys such as `hostVisiblePanels.queue`. Read the setting definition before writing. The desktop manages private config paths, arbitrary downloader executables, and API authorization preferences. The app maintains its first-run and migration flags.

The success envelope is `{"ok":true,"instance":{"pid":123,"instanceId":"…","profileId":"…"},"result":…}`. HTTP transport errors use `{"ok":false,"error":{"code":"…","message":"…"}}`. A syntactically valid show request can return HTTP 200 with `result.ok:false` when domain rules refuse it. The CLI sends that failure to standard error and exits with the appropriate nonzero code.

For a raw queue mutation, copy `showId`, `hostEpoch`, and `revision` from `queue list --json`. Use that revision for `expectedRevision`, generate a lowercase v4 `commandId`, and include a command such as `{"type":"removeRequest","requestId":"example-request"}`. For reliable recovery after an uncertain reply, keep the original file and retry the identical envelope in the same epoch. The host rejects a reused command ID with different content. The CLI does not automatically replay mutations. After a timeout on other operations, including toggle and playback actions, read current state before issuing another change.

```sh
karabooth-cli --json queue command - < queue-command.json
```

```powershell
Get-Content -Raw queue-command.json | karabooth-cli --json queue command -
```

## Home Assistant bridge

Run `karabooth-cli home-assistant status` after starting the companion with `serve --register-with-booth` against the same desktop profile. Use `--json` to script a normal status check, or `--include-token` for an explicit JSON export to a trusted local consumer. Keep the token out of shared logs. If no companion is registered, the result is `configured: false`. The address is the one the companion registered and its reachability depends on where Home Assistant runs. [Companion setup](https://github.com/thepropervolume/ha-karabooth)

## Owner trust and limits

The server binds to literal `127.0.0.1` on an ephemeral port. Every start creates an independent random bearer token and instance ID. `control-api.json` contains the port, token, PID, instance ID, and canonical profile identity. On Linux and macOS the file must be regular, owned by the current user, and inaccessible to group or world. On Windows its protected ACL permits the owner and SYSTEM. The CLI reads and validates it directly. Do not expose it in logs, commands, config, or shared folders.

The HTTP `Host` must match `127.0.0.1:<discovered port>` and the bearer goes in the `Authorization` header. The server rejects browser Origin or Sec-Fetch-Site headers, duplicate Host or Authorization headers, and non-loopback peers. Each authenticated response binds its headers and JSON instance to the same PID and profile. There is no browser CORS, cookie or query-string authorization, anonymous fallback, or LAN and internet listener for this API.

Discovery publication and cleanup are fenced to the owned file and directory. Stopping removes only the active API instance’s discovery. A dead-PID file can be replaced safely. A live-PID mismatch needs the correct profile or a restart of the actual host. Check the host has stopped before reviewing any stale file manually.

The defaults are 8 KiB of request headers, 2 KiB of action JSON, 2 MiB of response, five seconds per request/adapter, and four concurrent requests. Settings writes allow up to 8 MiB of JSON, and settings responses allow up to 8 MiB. Send no body with GET. The server bounds escaped UTF-8 response size and signals cancellation on timeout. A timed-out adapter retains its lease until it settles, including across stop and restart.

Provider sign-in, credential selection, media import and relink, cache cleanup, and configuration and session file pickers remain desktop workflows. This contract does not expose provider catalog search, provider credentials, databases, general file or process access, event subscriptions, or remote-owner accounts. Host-level reports and settings can contain private show data even when credentials are excluded.

## Historical verification

The original loopback contract passed 29 focused Windows tests with one POSIX symlink skip. A Windows desktop rehearsal exercised authenticated discovery, reads, navigation, token rotation, and cleanup with a private profile. The Windows and Linux 0.4.0 packaged launchers passed the same original flow, and the macOS 0.4.4 Apple silicon launcher passed offline help. These runs apply to the versions and checks named. Current distribution and platform checks are recorded in the installation and CLI distribution guides.

## Private diagnostics and invalid recordings

Authenticated desktop operations `incidents.list` and `invalid.list` take a zero-based integer `page` and return up to ten entries. `incidents.add` takes a `name` and `details`. Use `incidents.feedback` with `id` and `feedback`, or `incidents.issue` with `id` and `issueId`. The latter links a number and never publishes. `invalid.add` and `invalid.restore` require local queue control and a saved `versionId`. Adding removes that recording's waiting requests. It cannot interrupt an active performance. Incident details can contain local file paths. Keep output private.

```sh
karabooth-cli incidents list --page 0
karabooth-cli incidents add "Display stopped" "At the second chorus"
karabooth-cli incidents feedback 1 "Reopening the window worked"
karabooth-cli incidents issue 1 123
karabooth-cli invalid list
karabooth-cli invalid add VERSION_ID
karabooth-cli invalid restore VERSION_ID
karabooth-cli settings set shareIncidents false
```
