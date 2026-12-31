# Preferences reference

Open the gear in the host toolbar or choose **Edit → Preferences**. While Preferences is open, **Ctrl+F** on Windows/Linux or **Cmd+F** on macOS focuses **Search preferences**. Search for a setting or a related term, such as *queue display*, *metadata*, or *MQTT*. Hold **Alt** or **Option** as you open a heading to keep other sections expanded.

Select **Save preferences** to apply the draft. Actions such as opening a display or checking for updates run immediately. The metadata pattern save, logo selection, keyboard shortcuts and Home Assistant have their own save controls.

## Appearance

Choose the Day, Night or system theme, accent color, host font and interface zoom. Change the workspace layout, preview position and visible panels. **Window → Panels → Save Current View** saves the current arrangement as a named view. Use the reset actions to return the panel visibility or sizes to their defaults. A video keeps the lettering already drawn into it when you change the font.

## Library and Sources

- **Search Sources** controls what is included in search. Connect or refresh Dropbox, Google Drive, FTP/SFTP, KaraFun and Party Tyme in **Sources**. Add Singa song links there for browser-assisted turns. See [Sources and Accounts](source-status.md).
- **Search Results** sets the default sort and displayed columns. Enable **Latest Tracks** by choosing the number of days to consider. A zero-day window turns it off.
- **Imported Song Metadata** defines filename and folder patterns and the fallback format. Save the patterns before previewing existing songs. Select the changed rows you want to apply. See [Filename Metadata Templates](metadata-templates.md).
- **Caching & Filesystem** groups the managed Stable or Nightly yt-dlp tool, optional custom executable, private YouTube cookies file, saved media usage and cache folder. New downloads use the selected folder after you save. Use the cache review before removing saved videos. See [Video Downloads](youtube-downloads.md).
- **Karaoke Nerds caching** can prepare a batch by artist or brand when downloaded-track retention is enabled. Show requests take priority. Curated YouTube channels and song and artist blacklists limit results where they apply.
- **Shared Karaoke Nerds Catalog** controls the shared connection and any private catalog profile. **Song Ratings** configures the ratings connection. You can still apply per-recording ratings in the library and set the show's content restrictions.

## Queue and Rooms

Choose singer rotation or request order. Set approval, automatic starting of idle queues, automatic advance after a performance, and the future-request limit. A limit of zero is unlimited. A lower limit applies to new requests. Use **Enable singer points** to control participation awards.

Under **Photo Display**, choose **Review before display** (default) or **Allow live photos** for compatible guests. Your choice persists across shows and app restarts. The same setting is available in **Live Queue → Photos**. Pending photos still require review even after allowing live display.

The booth name is a display label and can be shared by several computers. The host handle suggests the room code for the next show. Changing it leaves the active room alone. A compatible relay can release an unused previous code after the room closes. See [room recovery and code changes](internet-sessions.md#advanced-queue-options).

**Advanced Queue Options** are available here, in the Live Queue workspace and under **Show → Live Queue → Advanced**. Both start off. **Auto-Enable Live Queue** starts the queue on launch only if it was active at shutdown. **Smart Live Queue Recovery** lets a compatible server hold the session for up to 15 minutes. Use Resume manually or turn on both options for automatic recovery. End Show cancels both kinds of restart for that session. Recovery leaves playback paused.

In **Remote Host Controller → Advanced private-network controller**, choose a password of at least four characters. Use the eye to check a new password or reveal one saved securely on this computer. Older passwords saved only as verifiers must be replaced before they can be revealed. After starting the controller, choose **Copy Controller URL** or **View Live Controller**.

Set the Live Queue QR display, optional custom QR link and nearby room discovery. Open, pause or end the current room from **Live Queue**. Under **Remote Host Controller**, review the room link and manage permanent co-host grants. See [Queue Management](queue-management.md) and [Internet Sessions](internet-sessions.md#co-host-playback).

**Let Guests Manage Queue** is off by default and stays saved across shows and app launches. Turn it on in the toolbar, on **Live Queue**, or under **Queue & Rooms → Live Queue**. Joined singers who accepted the Room Rules can manage waiting requests. Playback controls and room settings still require co-host access. Set the same preference from the CLI with `karabooth-cli settings set allowEveryoneQueueManagement true`.

**Show → Private-Network Controller** opens the same controller preferences. Once the controller is running, choose **Copy Controller URL** or **View Live Controller**. The [controller CLI commands](local-control-api.md) act on the desktop clipboard and browser.

## Audio

Use **System Default** to follow the operating system's selected output, or select a particular device. KaraBooth can temporarily use System Default when the saved output disappears. **Playback Volume** controls the show, and **Applause Volume** sets the applause level within that output.

Set the gap before the next automatic start. **Bumper Music** has its own level, track selection, fade-in (500–1,700 ms), fade-out (0–1,700 ms, default 1,000), mute, resume for interrupted tracks and automatic options for startup and gaps. The bumper button in the host toolbar can also control its level. See [Playback Controls](playback-controls.md).

## Displays

Under **Singer Display**, choose branding, lyric backdrop, [CD+G smoothing](cdg-import.md#smooth-cdg-lyrics), next-singer captions, fullscreen and the between-song queue. The lyric backdrop is applied when you import or reimport timed lyrics. **LAN Singer Screens** shares the visual display over the local network. See [LAN Singer Screens](singer-screen-sharing.md).

Under **Queue Display**, choose Upcoming queue or All Singers, points and completed-song counts, larger text and automatic paging. **Count down to the next singer** is checked by default. It shows the remaining interval on a ready, scheduled turn. An explicit off survives restart. Use the actions in Preferences or **Window → Queue Display** to open it, move it to a screen, toggle fullscreen or change pages. See [Queue Display](playback-controls.md#queue-display).

## Integrations

Under **Home Assistant**, connect KaraBooth to the same MQTT broker as Home Assistant. Enter the broker hostname, port and credentials, then give the discovered device a useful name. Enable TLS if the broker supports it. Choose **Save Home Assistant Settings** and check the connection status. In Home Assistant, look for the KaraBooth device under the MQTT integration.

Select **Advanced Options** to edit the names and visibility of individual controls and sensors in home-assistant.yaml. Select **Edit → Reload Home Assistant Options** after saving. Additional host controls require a separate opt-in. The desktop still confirms End Show. See [Home Assistant settings](local-control-api.md#choose-home-assistant-controls).

You can independently allow Home Assistant to open or close Live Queue and start or stop bumper music. Save with the desired controls enabled and copy the private control key to the KaraBooth integration options in Home Assistant. If discovery fails, check that both apps use the same broker and that their accounts can use the discovery and device topics. Changing the broker or username may require entering the password again.

## Keyboard Shortcuts

Open **Keyboard Shortcuts** to change, save or reset the mappings. The editor identifies conflicts before applying changes. The shortcuts file is separate from Preferences. See [Keyboard Shortcuts](keyboard-shortcuts.md).

## Updates and Support

Choose how KaraBooth checks for and applies desktop updates. Use **Check for Updates** for an immediate version check. **Analytics** has independent choices for sharing local show activity and incident summaries. Windows Setup initially checks **Share incident summaries with the developer** for a new profile when the host opts into sharing local show activity. Only the category, platform and app version accompany a new incident count. Check **Window → Show Incident Logs** for delivery status and to add feedback privately. A count marked unavailable has no confirmed delivery. See [Installation and updates](installation.md#check-for-updates).

## Advanced Settings

- **API** enables the authenticated local connection and independently allows queue or playback changes. Save and use **Check Local API** with the desktop open to confirm the local service is ready.
- **CLI** opens or installs the command-line launcher and links to its command reference. Use [Local API and CLI](local-control-api.md) to see which commands need the running app or extra permissions.
- **External Configuration** manages preference exports, settings and shortcut files, and Event Logs. Use a show backup for the library, queue and history. Quit KaraBooth before manually editing its configuration files. See [Show Backups](show-database-safety.md) and [Troubleshooting](troubleshooting.md).
