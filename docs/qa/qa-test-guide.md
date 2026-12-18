# KaraBooth release test guide

Use this guide to rehearse a desktop show and test its singer companions before a release. Record results for the exact candidate in the [release acceptance checklist](../release-acceptance.md). A browser rehearsal, a signed native installation and a physical venue test each need their own result.

## Set up a disposable show

Use an empty profile or an isolated copy of a show, fictional singer names and recordings you can use for testing. Back up the show and its media and settings separately before an upgrade rehearsal. Use at least two different local MP4 files, a supported CD+G or LRC fixture, one recording with a cloud source, and a second browser profile for guest actions. Keep audio muted for automated runs. Use the actual mixer, microphones and displays for the hardware check.

Record the version, commit, platform, installer type, phone model or browser, network, and whether audio was muted. Mark each case **Pass**, **Fail**, **Blocked** or **Not run**. When a case needs a real device, account or network, identify that dependency in the result.

## Desktop host

| Case | What to do | Expected result |
| --- | --- | --- |
| Startup and restart | Open a fresh profile. Create a host and choose preferences. Import a song, start it and pause partway through. Quit and reopen. | The library, preferences and queue survive. The interrupted song opens paused near its saved position. A fresh show never starts an unrequested performance. |
| Installer upgrade and removal | Install the previous supported version and seed a disposable show. Install the candidate and start it through the OS launcher. Verify the version and data, then uninstall. Repeat a fresh install. | Upgrade preserves show, media links, shortcuts and settings. Uninstall preserves the documented profile data and removes installer-managed paths or launcher entries. Check package signatures and the platform’s normal first-launch behavior. |
| Backup and restore | Save a populated show, change its rotation, cancel a restore and then restore the saved show. Try an unreadable backup. | Cancel and failed validation leave the current show usable. A valid restore preserves the saved requests and creates a recovery snapshot of the replaced show. Any previous room must be opened again. |
| Imports and media links | Import MP4, CD+G/audio and LRC/audio fixtures. Inspect parsed metadata. Move an imported source file and relink it to the original. Then point a separate test request at a file that cannot decode. | Metadata and timed lyrics match the fixtures. Relinking restores the recording. An unreadable or unsupported queued recording gives a clear host notice and does not consume another singer’s turn. |
| Search and source policy | Search a title that exists locally and online, apply a source filter, and test two versions from the same DJ. Toggle discovery for a source while a search is running. Check an account source while signed out and while signed in with an eligible test account. | Same-source superseded recordings are suppressed according to library rules. Stale search results cannot be queued after a source is disabled. A signed-out provider does not expose playable catalog results. No account material appears in logs. |
| Queue and playback | Submit singer requests, reject one, reorder and stage two, and try Play, Pause, seek, restart, Stop and Skip. Check automatic advancement after a completed performance. Switch between manual and automatic rotation. | Operations affect the intended song once. Pause and Stop cancel delayed starts. A skipped or completed song is recorded once. A later request waits for its turn or the configured show gap. |
| Queued recording failure | Stage three requests. Remove access to one recording and finish or skip the preceding one. Repeat with an unsupported codec and with only the failing request left. | A failed recording that cannot start is moved back with its approval and singer assignment intact. The next ready track plays. A sole failure waits for deliberate recovery. Help → View Logs identifies the source and operation. |
| Cloud preparation | Queue connected Dropbox, Drive or FTP/SFTP recordings with autoplay disabled. Check successful playback and repeat with a missing file, failed transfer or revoked source access. On Drive, include a valid shared-folder shortcut. | Preparation begins while the song is queued. Play can reuse the prepared file. A definitive preparation failure surfaces before Play when the app has time to discover it. The source and recording remain distinguishable. |
| Output routing | Play karaoke and change the system output in a planned test. Try a pinned output, system default, a disconnected device and an independently muted bumper track. Open and close the singer window during playback. | A healthy route remains usable through unrelated device changes. A genuine loss pauses when recovery requires it and presents a host notice. Display layout and bumper level do not change the master karaoke level. |
| Preferences and access | Find a specific control using Preferences search, change the theme and zoom, set a shortcut, and exercise the scoped CLI/API permissions with a disposable profile. | The setting applies and persists as documented. Registration, queue control and playback each observe their applicable opt-in. Help is readable offline. |

## Rooms and singers

| Case | What to do | Expected result |
| --- | --- | --- |
| Admission and catalog browsing | Open a disposable LAN or internet room. Join from a separate browser, accept the room rules, browse the host library and search across pages. Queue and withdraw a result. Try an already occupied singer name. | Search starts empty. A result carries the correct recording and source. The host sees one request and one withdrawal. Name conflicts are explained. |
| Session loss and recovery | Interrupt a disposable room connection while a request is pending, reconnect, then end the room and retry its link. Start a fresh room when ready. | A disconnected browser shows its last state and requires recovery before new mutations. Reconnect does not duplicate a request. An ended room refuses admission. |
| Co-host and account access | Join with a fictional signed-in test account. Verify room-only access, a permanent email grant with a compatible relay, and revocation. Try each control as a singer and then as the granted co-host. | A singer or unrelated account cannot operate host controls. A granted account can use only the advertised controls. Revocation removes access on the next update or request. |
| Presentation and audience features | Share lyrics, open the private viewer and stop the share. Send applause. Submit a photo with review on, approve or discard it, and repeat with the optional live mode on a compatible client. Submit and review a synthetic room report. | Stopped links cannot see new frames. Applause and points apply to the intended performance only once. Reviewed photos remain private until approval. The live option follows its negotiated capability. Reports remain visible only to the host. |
| Singer’s deferred song | Join as two guests. Fail the first guest’s queued recording without starting it. Watch both clients, then retry it from the host. | The affected singer sees a private notification and can pick a different song. The other guest sees the updated rotation. Local device alerts require enabled notifications and a running app. |

## Native devices and accessibility

- Check Windows, macOS Apple silicon, macOS Intel and Linux on supported systems. Record the OS and architecture of each actual installer rehearsal.
- Install the iOS and Android candidate builds on phones. Check invite and QR links, nearby discovery, admission, requests, Now Playing, screen rotation, backgrounding, app return and permission prompts. Desktop emulation supplements this pass.
- At a narrow viewport and enlarged host zoom, verify that the queue, transport, preferences and room controls fit and can be used by keyboard. Check the focus indicator, dialog dismissal, useful text alternatives, Day and Night colors, and that notices do not cover the next action.
- Replace the muted desktop fixture with the intended sound system and singer display to check actual audio levels, both channels, applause and bumper levels, USB or HDMI recovery, fullscreen output and a complete track.
- Use the venue network and an approved internet rehearsal to check long-running behavior, reconnect, separate guest networks and recovery from a catalog or relay outage. Never change a live show to induce failure.

## Report a defect

Record the case, exact build, platform, steps, expected and actual result, and whether it repeats. In **Help → View Logs**, copy the relevant event and source using fictional or redacted names. Include a screenshot of the current behavior when it explains the issue. Keep real account credentials, private paths, song data and room access links out of reports.

Use the [host workspace guide](../host-workspace.md), [singer guide](../singer-guide.md), [mobile app guide](../mobile-app.md), [CLI reference](../local-api.md) and [source status](../source-status.md) for operating procedures. The [release acceptance checklist](../release-acceptance.md) defines the official release checks.
