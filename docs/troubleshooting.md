# Troubleshooting

Start with **Help → View Logs**. Filter by severity or search for the song, source or error. A playback row can include a source, the failed step and what KaraBooth did next. The log is also available under **Preferences → Advanced Settings → External Configuration**. Record the app version from **Help → About**, the source, and the failing step before asking for support.

## A song does not play

1. Check the host notice and **View Logs**. A queued recording that fails to start normally moves later in the queue so another available song can play. If it is the only track, fix it and press **Play** to retry.
2. For a moved local file, use **Relink File** from the song or its notice. If an export or sync is still writing the file, wait for it to finish. A newer complete MP4 at the same saved path can update the original entry. In an age-restricted show, review the revised file's rating before playing it.
3. For Dropbox, Drive or a remote server, check the account or mount in **Sources**. Queueing starts background preparation where space is available. A pending recording can yield to one that is ready. Read the source's failure detail before retrying.
4. If the file is readable but the codec fails, use a verified MP4 with a supported codec, such as H.264 video and AAC audio, and link or queue the replacement.
5. If a performance has already begun and then fails, check the connection or audio output before resuming. **Stop** cancels pending advancement and bumper audio, and **Pause** retains the active turn.

See [Playback Controls](playback-controls.md) and [Sources and Accounts](source-status.md).

## Audio, preview or display problems

- If remote desktop or a cable change switches outputs, check **Preferences → Audio**. **System Default** follows the operating system. An unavailable saved device may fall back temporarily. A successful switch can continue playback. An output failure may require **Play** after recovery.
- If the singer or queue window is on the wrong screen, use the **Window** menu and move it to a connected display. Escape exits fullscreen. The host preview mirrors the singer display. The separate silent Queue Display shows the rotation.
- If the browser singer screen is blank, confirm **LAN Singer Screens** sharing is running and use **View All URLs** to try an address reachable on the venue network. A loopback address works on the booth computer only. Show audio stays on the host. See [LAN Singer Screens](singer-screen-sharing.md).

## A search, recording or account is unavailable

- Type a song or artist and press **Enter** when the library prompts you to search connected catalogs. Wait for **Searching** to finish. On a phone, start with a search or choose **Browse Host Library**. Source filters and the host's show policy determine what singers can see or queue.
- When a connected source asks you to sign in again, choose **Re-authenticate** from the red source notice or open the source card. KaraFun checks account access separately from each recording's playback authorization. If KaraFun reports **Playback Sign-In Required**, use **Re-authenticate** in Sources to renew the session without first signing out. Retry the affected song after sign-in. A temporary connection or recording failure should give its own error and can be retried without deleting saved credentials.
- If Karaoke Nerds or YouTube finds the song but the video fails to download, open the failed item, read the reason, and use **Retry Download** after checking the connection and media tools. Keep any YouTube cookies file private. See [Video Downloads](youtube-downloads.md).
- Check free space if a cache cannot write the file. Use the app's cache review to free space from recordings KaraBooth owns. Keep original library media and review the list before removing anything.

## A singer cannot join or control the show

- Confirm Live Queue is online and share the current link or room code. If the mobile app was left on an ended room, return to **Rooms** and join the current one. An unavailable show hides the name field. If the name is already used, sign in to the original account or choose another name.
- If **End Session** reports incomplete cleanup, restore the host's relay connection and use **End Session** again to finish closing the earlier room. Check the host's Live Queue status before opening a replacement. Local playback can continue during a relay outage.
- For permanent co-host access, confirm the singer joined the room from the same signed-in account and that their grant is active on this desktop profile. Email grants require the corresponding relay support and a verified account email. See [Co-host playback](internet-sessions.md#co-host-playback).
- When a singer's photo is waiting for review, open **Live Queue → Photos**. The desktop host can approve or discard it. If the host enabled live photos, a compatible guest can choose **Show on Screen** and the host can clear the active photo.

## Installation, updates and the CLI

- Choose the package for the computer's operating system and architecture and verify it against the release checksum. The [Installation Guide](installation.md) explains app launch, Mac package signing and update options. If the operating system blocks an installer, verify its provenance and signing status before trying a different package.
- If the terminal does not recognize `karabooth-cli`, use **Preferences → Advanced Settings → CLI → Install CLI to PATH**, then open a new shell. For errors connecting to the app, check **Enable Local API and CLI**, confirm the app is open with the expected profile, and run **Check Local API**. Help and supported installer upgrades can run independently of the desktop. See [Local API and CLI](local-control-api.md).
- If metadata **Preview** or **Apply** is unavailable, save the edited filename patterns first. Make a fresh preview and select the changed songs. This keeps Preferences open. See [Filename Metadata Templates](metadata-templates.md).

## Preserve or recover a show

KaraBooth saves show changes as they are made. Use **Save Session As** or the show backup procedure before a major upgrade or restore. Keep the exported file and the original media available. Settings export and database backup cover different data. See [Show Backups](show-database-safety.md) for scope and recovery steps.

When reporting an issue, share the app version and a short description with relevant log rows. Keep passwords, cookies, account credentials, private room links and other people's details out of screenshots or shared logs.
