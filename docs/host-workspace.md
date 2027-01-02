# Host Workspace

## First launch and sharing

The Signature Band startup splash uses your saved Day or Night appearance, or follows your system. Hover or focus the question mark to read about KaraBooth's license. Press **Escape** to dismiss the help or quit while the app is loading. The website link opens The Proper Volume in your browser. The splash fades out after five seconds. Press **Ctrl+F** or **Cmd+F** while Preferences is open to focus **Search preferences**.

On a new profile or the first upgrade without a handle, enter your DJ or brand name and a host handle. KaraBooth uses the handle to suggest a room code. Change the handle in **Preferences → Queue & Rooms → Live Queue**.

Select the satellite-dish icon in the toolbar to open your remote room with its saved code. The icon glows green while Live Queue is active. Select it again to close the room. To choose a different code, use **Live Queue → Start Session**. KaraBooth remembers the last code that opened successfully across launches. Share the public join link using **Copy Link** or **Show → Live Queue → Copy to Clipboard → Live Queue URL**. Singers can still queue from their phones over mobile data when they have the link.

While the room is online, a QR code is centered between the sidebar’s menu groups and shown at the bottom left of the singer display. Day uses TPV dark purple and Night uses the host window color, both on cream. Click the sidebar code to open its destination in your browser. Right-click it for sharing and visibility controls. Press **Escape** while the fullscreen singer window has focus to return it to windowed mode. Use **Show → Live Queue → Show QR Code** to change visibility while the queue stays open. Set a custom destination in Preferences. Leave it blank to use the active room’s join link.

When the event is over, choose **Show → Manage Show → End Show** and read the confirmation. Ending the show stops playback, clears the active queue, closes Live Queue and shuts down network singer-screen sharing. Your song library and completed performance history remain available.

**Show → Between Songs** lets you toggle the next-singer countdown and whether interrupted bumper tracks resume. These settings are saved alongside Preferences.

Menu commands show the first assigned shortcut when available. Windows and Linux use the native shortcut column for supported accelerators. macOS shows a secondary label on 14.4 or later and an inline shortcut hint on earlier versions.

**View → Zoom In**, **Zoom Out** and **Reset Zoom** adjust the host interface and save its zoom. The workspace reflows at larger zoom levels, keeping visible playback controls at the bottom while the workspace scrolls. The singer screen retains its own layout.

KaraBooth saves the current show as you work and reopens it on launch. Use **File → Save Session As…** and **Load Session…** for separate show snapshots. New snapshots use `.json.pbj`. Open one from your file manager to launch KaraBooth and review the restore prompt. **Load Session…** also reads earlier `.sqlite` show backups. To move settings, use **Export Current Configuration…** and **Import Configuration…**. The JSON includes preferences, shortcuts and local library locations and metadata. It contains paths, so keep it private. Copy media separately. Import replaces preferences and shortcuts, and merges tracks by fingerprint while keeping existing local locations and song IDs.

Find the rotating local `karabooth.log` in **Preferences → Advanced Settings → External Configuration**. It records timestamped event codes without account details, song names or media paths. KaraBooth keeps this log on the device.

Use **File** to import videos, KaraStudio kits, folders, and paired lyric files or to back up and restore your show. Search **Edit → Preferences** for a term such as `bumper music` or `screen port`. Hover or focus a question mark beside a control for details. Hold Alt or Option while opening a group to keep the others open. **Collapse All** keeps your unsaved edits. **View** changes appearance, accent color, font, and layout. **Playback** includes restart and 10-second seek actions. Use **Window → Panels → Choose Visible Panels…** to change several panels without reopening the editor. **Window** controls full screen separately for the host and singer display. **Help → Documentation** opens the [offline guides](help.md).

## KaraStudio TPV Kits

Use **File → Import Songs** and select `.tpvkit` files, or import their containing folder including subfolders. KaraBooth reads the kit's title, artist, timed lyrics and authored audio stems. Filename metadata still supplies the DJ code and track number. A kit is a Filesystem recording in the Song Library, and singers can request it from Live Queue.

When a kit enters the queue, KaraBooth prepares its individual audio channels in the background using FFmpeg and FFprobe. Start the turn through the usual playback controls. Use **Audio Levels** to adjust each named channel or reset to the kit's original levels. Play, pause, seek and restart use one synchronized audio clock. The singer display follows the kit's timed lyrics and words, or its CD+G graphics when included without editable lyrics. Supported image and video backgrounds are also shown.

Keep the original kit accessible. If a cloud folder has only an online copy, allow it to sync. If you replaced the kit, choose **Relink File** and explicitly confirm the revised recording. The original files stay in your library folder. Prepared audio is temporary profile-owned cache data. A kit supports up to 24 channels subject to the audio memory limits, and [Key & Tempo](playback-controls.md#key--tempo) applies to the whole mix while preserving the individual channel levels. KaraStudio custom fonts and title animations are not reproduced by the native player.

## App Updates

**Help → About** shows the running Booth version. **Help → What's New** opens the latest published release notes in your browser.

In **Edit → Preferences → Updates & Support**, set **Available Updates Mechanism** and click **Save**. **Notify me on startup** is the default. If a newer version is available, the notice offers **View Release** and, for installable releases, **Upgrade Now**. **Download Only** saves the verified package for later. Use **Show Download** to find it. **Download and Install** prepares the package and applies it after a normal quit, when the show and rooms are saved and closed. **Do Nothing** turns off automatic checks. **Check Now** is available for a manual check in any mode. For an installable update, choose **Upgrade Now** after finishing your show, imports and rooms.

KaraBooth can hand off a Windows **Upgrade Now** update to Setup and restart. A writable AppImage updates in place and relaunches. macOS PKG and Linux Debian updates open in the system installer and can require approval. The portable Windows ZIP can be downloaded from Preferences for manual extraction. [Installation and updates](installation.md#check-for-updates)

Use **Bumper music** in the toolbar to play or stop the selected track. Hover or focus the button to adjust the volume or mute bumper music independently of song volume. Both preferences carry over when you reopen KaraBooth or load a show. **Audio → Bumper Music** includes Bumper De Sofá, Bumper De Televisión and Bumper De Luna. Turn off **Include built-in tracks** to use only your custom tracks. **Displays → Singer Display** previews your selected logo, its size and its corner placement.

## Applause and Singer Points

**Audio → Audio Controls** has **Enable applause**, and **Queue & Rooms → Queue Management** has **Enable singer points**. Both start enabled. **Applause Volume** defaults to 75% in Audio Controls. Set it to 65% to match the previous level. Global Volume still scales applause. Use the applause button beside the transport controls whenever you want to play a clap sound over the current audio. The app cycles the six supplied clap recordings, playing each for its full duration, with at most three at once; the host has unlimited applause. Recordings range from approximately 4 to 11.2 seconds, so the longest takes more than eight seconds to finish. Check the chosen output and levels on your actual sound system before a show.

An accepted clap shows a brief **Applause** badge in the upper-left of the singer display and in its captured preview. Close-together claps refresh the same badge. Booth shows it without motion when the system’s Reduce Motion preference is on.

Singers start with three applause credits, gain one for a completed song and can hold at most five. The Singers workspace shows their points and credits. Assigned singers earn points from song requests, duet participation and applause; room singers can also earn points for missing-song suggestions and sending a photo to the singer screen. The full rules and eligibility are in the product specification. Mark duets in the song's metadata so the correct duet bonus can be awarded.

Room singers can send one JPEG or PNG photo at a time. With a desktop host, Booth can reveal the singer window and display the photo immediately for about ten seconds. Enabled singer-screen mirrors can capture it too. Booth keeps the image in memory and saves the points and a submission receipt in the show database.

## Remote media cache

**Preferences → Library & Sources → Caching & Filesystem** controls whether new downloads remain after the show. KaraBooth prepares tracks in a temporary folder when retention is off and cleans that folder during a normal quit. It leaves earlier downloads in place. The custom cache folder applies to all supported sources. Without a custom folder, YouTube and Karaoke Nerds use **Videos → The Proper Volume Karaoke** and KaraFun and Party Tyme use account-scoped folders under the app profile. Commercial media always needs fresh playback authorization. Existing videos remain where they were downloaded.

Branded Karaoke Nerds videos are stored under `karaokenerds/Brands/<brand-slug>/<artist>/` in the cache folder. Karaoke Nerds brand and artist lists are stored in the local **settings.json** as `karaokeNerdsBrands` and `karaokeNerdsArtists`. Queueing prepares tracks individually. To prepare a collection in advance, retain downloaded media, enable automatic Karaoke Nerds caching and enter one brand or artist per line. Brand names, known codes and verified slugs can select a brand. Use the full catalog artist name for an artist. The batch starts after saving or launching and prepares every matching brand video and the newest identifiable recording of each selected artist’s songs. Watch **Karaoke Nerds Cache** for progress. Select **Open Cache Directory** to inspect the files, **Run in Background** to hide the notice while the batch continues, or **Stop batch** to stop it. **Sources → Show Cache Progress** brings the notice back. The cache settings show the managed video count and space in use. Turn off automatic caching and save to choose **Trash Cached Items**, **View Cache Directory**, or **Acknowledge**. Trash moves verified cached Karaoke Nerds videos to the system Trash or Recycle Bin. The app keeps files used by the queue, playlists, playback, and imports. The original download notice can open the specific staging folder if temporary files were preserved.

## Choose Search Sources

Open **Sources → Show in Search** to toggle Filesystem, Karaoke Nerds, YouTube, KaraFun, Party Tyme, Sunfly or Stingray individually. The same switches appear under Local, Community, Commercial and Unmanaged in Preferences. All are enabled by default; existing account and catalog settings still apply. Disabling a source hides it from host and singer browsing and blocks new singer requests for that source, but leaves queued or playing songs, saved files and connected accounts in place. Singer pages refresh every 15 seconds and may briefly show an old row; a new request for a disabled source is rejected immediately. Turning off YouTube discovery does not stop Karaoke Nerds video downloads.

New unbranded Karaoke Nerds entries retain their catalog origin. Older saved YouTube recordings without a brand or stored origin cannot be reliably distinguished from Karaoke Nerds recordings and may be classified as YouTube; an existing YouTube identity is not silently reclassified if reused.

## Install the Command-Line Tool

The Windows setup, Debian package, and macOS PKG provide `karabooth-cli` on PATH by default. Open a new terminal and run `karabooth-cli --help`. For a portable Windows ZIP or Mac app from a DMG, use **Preferences → Advanced Settings → CLI → Install CLI to PATH** to add the command for your account. The former `tpv-karaoke-booth` command remains available in packaged installs. See the [installation guide](installation.md).

Enable the Local API separately when you want to use authenticated control commands. `--help` works without a running host. See [Local API and CLI](local-control-api.md) for available commands.

## Downloading Songs and Song Gaps

Queued YouTube, KaraFun and Party Tyme songs that are still being prepared are shaded and show a status. When a song's turn arrives before its media is ready, the next ready song plays and the waiting request is reconsidered after it finishes. This repeats until the waiting song is ready. If every eligible song is still preparing, an automatically advancing show waits for one to become ready. Right-click a failed request and choose **Retry song preparation**.

Set **Preferences → Queue & Rooms → Queue Management → Automatically play the next song** and **Preferences → Audio → Audio Controls → Pause Interval** to control the transition and gap. The interval ranges from 0 to 300 seconds. Starting a show still requires the host to press Play.

## Search the Library

Click or keyboard-activate a track title in Song Library, Singer Rotation, the transport, requests or Collections to open its recording details. The details use the exact recording and offer its available actions, such as **Add to Queue**, **Add to Playlist**, or **Edit Metadata**. History can still show the title and artist after a recording is removed. **Escape** or **Close** returns to the title. In Song Library, you can also focus a row and press **Enter**, or double-click its noninteractive area, to add the recording to the queue.

Click an **Artist** or **Brand**, or right-click a song and choose **From the Same Artist** or **From the Same Brand**. This clears the song search, tag and song filters. Browse starts across all enabled sources, and the source picker can narrow the current browse. Typing a new search restores your saved source selection. Source availability, account access, and show policy still apply.

Brand browse finds saved recordings and pages through matching Karaoke Nerds recordings when a creator identifier is available. For streaming catalogs that offer text search only, it also keeps matching results from your preceding search.

**DJ Code** shows the prefix only. For imported media, Booth checks the local `CATALOGNUMBER` tag with FFprobe, then the filename template and saved import details. **Brand** shows the recognized name beside it. For example, `PVOL-0123` shows `PVOL` and **The Proper Volume**, while `KV` shows **KaraFun**. Enable **Track Number** to see the recording number, or **Catalog Number** to see a full code such as `KV-12543`. Connected KaraFun catalog recordings can also be found by entering the full code in search. Karaoke Nerds results show the creator prefix, verified brand name and the date the track was added to Karaoke Nerds when available. Click **DJ Code** or **Brand** to browse those recordings. [Brand catalog](karaoke-brands.md)

The **Duration** column shows known track lengths for Karaoke Nerds. KaraBooth can read a saved video’s length with FFprobe and remembers verified lengths by video ID as it prepares and plays tracks. The length stays blank until it is known.

For a Filesystem song, right-click and choose **Edit Metadata** to add host tags and private notes. Separate tags with commas or new lines. Tags match in desktop library search. Choose a tag above the results to browse only Filesystem songs carrying that tag. Booth keeps annotations with the recording when you relink it. Host configuration exports and show backups can contain private notes, so keep those files private.

Use the X icon to reset the search and filters. BPM and Key are optional columns. The search-results area is the main workspace, with larger readable song rows and brief status text. A global search field above Workspace in the sidebar remains available from Library, Playlists, Sources and host-only areas. Ctrl/Cmd+F or the assigned search shortcut returns to Library and focuses it. The search box has one visible outer focus ring; the input does not draw a second inner glow. Details belong in immediate (?) tooltips rather than long repeated instructions. Host notices appear at the bottom left. Short informational notices clear after eight seconds, and errors remain available until dismissed. Download progress and recovery actions each have their own line.

See [installation](installation.md) for available packages and [release acceptance](release-acceptance.md) for platform and hardware checks.

## Optional Singer Assignment

In **Add to Queue**, leave **Singer (optional)** empty to add a song without assigning anyone. This works for local, Karaoke Nerds, YouTube and connected native KaraFun recordings. The queue shows **Unassigned**; no singer profile is created. Queued requests remain editable, removable and reorderable until playback starts, including a song that has already been prepared. Right-click to change the track or singer; use drag, arrow controls or promotion to adjust the order. The app can prepare a different next song without starting it. If the host changes a request while its Start checks are still running, the obsolete start is cancelled and the host is asked to review the queue and press Play again. An active performance remains protected.

When a host or guest queues an uncached Karaoke Nerds video, Booth can use an imported MP4 with the same artist, title and verified full **Catalog Number**, such as `PVOL-0303`. An existing remote download keeps priority. Booth checks the imported file and its embedded catalog tag before substituting. It prepares the selected remote video as usual if the catalog supplies only the DJ prefix, the local file or its code cannot be verified, or more than one import matches.

From the desktop Library, right-click a saved, ready recording and choose **Play Song Now** to start it immediately. The interrupted song returns to its previous place in the rotation. The override plays without a singer assignment and can reuse an existing unassigned queue entry for that recording. An online song needs to finish preparing before this action can start it.

Unassigned requests retain FIFO order and each gets its own place in the current eligible fair round (the next round if the final turn has already begun). They do not share a fake singer, singer absence state or per-singer request limit. Remote singer requests still belong to the signed-in session's singer. Back up before the schema-5 upgrade; older apps cannot open the upgraded database.

## Preview and Resizable Panels

The **Singer Preview** shows the singer screen even before its window is opened. One hidden singer renderer provides the real picture and audio; preview is a silent capture, not another player. The display button reveals that same window. Closing it hides it while preview/audio continue. Choose **Preferences → Appearance → Singer Preview Position** for above or below the queue.

Drag the separators between the sidebar, library and Host Queue, or between the preview and queue. Wide Song Library uses a horizontal queue-height separator. Focus a separator and use arrow keys to resize; hold Shift for a larger step. Double-click restores that separator's default size. Sizes save when the drag or key adjustment commits, and fit the current viewport without overwriting larger saved desktop dimensions. **Reset Panel Sizes** in Appearance restores the defaults when preferences are saved. Playback controls stay visible while the library's combined results scroll if their panel is shown.

Open **Window → Panels** to show or hide the Navigation Sidebar, Library Explorer, Song Queue, Preview Container or Playback Controls. These choices persist across launches. **Reset Visible Panels** shows all five. **Save Current View** keeps the current panel visibility, sizes, and preview position in a named view. Switch views in **Preferences → Appearance → Workspace layout**. **Find Song** restores the sidebar and library if you hid them.

## Account Songbook

Open **Collections → Account Songbook** or **View → Account Songbook** and sign in with the same email or username and password you use in KaraBooth on your phone. Starred songs and playlists saved to that account appear on the desktop. Click **Refresh** to check for a change immediately, or keep the view open to refresh automatically.

Choose a playlist and use **Add to Queue** when this library has an exact recording or the downloaded Karaoke Nerds catalog confirms the video saved on your phone. For a newly published catalog, choose **Refresh** after Discover finishes updating. Choose the singer and submit the request through the usual queue dialog. If the exact recording is unavailable or was saved in another room without a portable recording ID, use **Find in Library** and choose the version you want. KaraBooth matches a room-only reference directly only while the same room is active on this host.

Right-click one or more songs and choose **Add to Playlist**. Select **KJ Picks**, a show playlist, a singer’s playlist or Favorites, or a list in **Account Songbook**. **New playlist…** creates a list and saves the selection together. **This show** and singer lists stay in the local show. Favorites appears for each active singer even before their first save. Drop songs on a pinned playlist to add them directly. Dropping filesystem songs on an imported playlist moves their imported grouping.

Choosing an account playlist syncs the title, artist, source and recording reference. Local and cloud files stay on this computer or with their provider. Their private references resolve automatically only in the same show and account. A playlist marked **Public** can share titles and artists on your profile. If another device changed your Songbook or a save could not be confirmed, refresh and check the destination before saving again.

Use **My Music** on your phone for other account playlist edits. Device-only playlists first need **Import Device Playlists** after Account Sync connects. Show saves, exports and guest views do not include your account Songbook. On a shared desktop, leave **Remember on this computer** off and sign out when you finish.

## Browsing and refreshing your library

Select **Library** to return to your sources, local folders, playlists, collections and genres. **Other files** holds individual imports outside the added folders. Folder membership follows the original file location, even when you move a song between Imported playlists.

Use **Refresh local library** beside Song Library, **File → Refresh Local Library**, or `karabooth-cli library refresh-local` after adding files. This is an on-demand scan. It looks for new files under added folders, skips previously removed paths, and applies saved filename templates to eligible local tracks. Matching fields can replace edits without a preview. ZIP containers keep the original member metadata. To choose which edits to apply, use the preview in Preferences instead. The separate Collections refresh updates Discover tags.

Click a pin beside a source, folder, artist, collection or playlist. Pins appear between Workspace and Host Workspace. Click a row and use Shift+click or Shift+Up/Down to select a range. Drag to a pinned playlist to add songs. Dropping on an Imported playlist moves its membership without moving the files. Right-click and choose **Add to Playlist** to create a list or choose a singer’s Favorites, a show playlist or a signed-in Account Songbook list.

Use **Window → Back** and **Window → Forward** (Alt+Left and Alt+Right) to revisit views and searches. In **Collections → Artists**, search or sort by track count and right-click for actions. In **Discover**, choose **Show recordings** to use the track grid. In **History**, the Singer, Performed and Outcome columns distinguish performances. In **Queue** or Singer Rotation, drag above or below a waiting request to switch to manual order. Press Delete on a queue row and confirm to remove it.

## Latest Tracks

Open **Collections → Latest Tracks** to browse new recordings by provider, newest first in each group. **Preferences → Library & Sources → Latest Tracks** controls how many calendar days count as new. The default is 30 days. Set the window to 0 to hide new-track badges and recent online results. Filesystem always appears first when it has visible songs. New imports sort by batch, then newest file modification time. Older entries use their available saved dates.

KaraBooth prefers a full release date captured by a filename template or embedded in a newly imported MP4. For local media, it falls back to the original file’s creation date or its first successful import date. Older imports without a stored date use the available filesystem date. Provider tracks use dates supplied by the provider or catalog. Latest Tracks includes dated library records, recent tracks from the local Karaoke Nerds catalog snapshot when available, and dated provider results encountered during browsing. Sources without known dates have no new-track badge.

A completed performance or adding a track to a regular playlist or KJ Picks removes its **New** badge. Local tracks stay in Latest Tracks. Removing it from that playlist does not restore the badge. The automatic **Imported** grouping leaves the badge intact.

## Filesystem sources

Go to **Sources → Filesystem**. **Add Files…** accepts individual recordings and **Add Folder…** scans the selected folder and all subfolders. Include MP4 and TPV Kit files, CDG with a matching MP3, LRC with matching audio or a ZIP containing one CD+G pair. [Filename rules](metadata-templates.md) run as each track enters the library.

**Manage Files and Folders…** lists your recordings and source directories. Search for a file or folder and choose **Remove…** or **Remove Folder…**. The folder count in this list covers files directly inside it. The confirmation includes all subfolders. To remove a parent containing only nested folders, choose **Remove Folder…** in Sources or File and select that parent. You can also right-click a local song and choose **Remove Containing Folder…**.

Check the path and count. Finish or remove any affected queue entries first. **Remove from Library** keeps the files on disk and preserves performance history. You can add them again later.

[Filesystem controls](qa/screenshots/desktop-sources-files-night.png) · [Folder manager](qa/screenshots/desktop-files-folders-night.png)

## Discover

Open **Collections → Discover** or **View → Discover**. Expand **Catalog** and choose **My library** to see only saved recordings. To check for new genres, styles and moods from any Collections tab, use the refresh button beside **Collections**. You can also choose **File → Refresh Discover Metadata** anywhere in the app or **Catalog → Refresh** in Discover. Your current tab, filters and sort order stay in place while the library is matched in the background.

The app checks on startup and every six hours while open. It rematches your library after imports or edits. The public catalog is downloaded in verified parts. Your titles, paths and playlists stay on this computer during matching.

Matches use the exact video ID or a unique artist and title. For an otherwise unclassified file, a consistent artist match can supply a genre or style. KaraBooth labels artist and release tags and keeps mood estimates specific to the original recording. A missing or ambiguous match can leave some fields blank. Expand **Catalog** to check coverage. A saved edition remains usable when the server is offline. Disabling Karaoke Nerds stops catalog downloads and hides its recordings.

From the CLI, run `karabooth-cli collections refresh` or its alias `karabooth-cli library refresh`. In Home Assistant, press **Refresh Discover Metadata** on the KaraBooth device with [additional host controls](local-control-api.md#choose-home-assistant-controls) enabled. These controls update song tags. To rescan local files and apply filename templates, use **Refresh local library** beside **Song Library**. To sync personal playlists, use **Account Songbook**.

[Collections refresh](qa/screenshots/collections-refresh-night.png) · [Keyboard focus](qa/screenshots/collections-refresh-compact-day.png) · [File menu](qa/screenshots/file-refresh-discover-windows.png) · [Catalog and filters](qa/screenshots/desktop-discover-catalog-night.png) · [Library matches](qa/screenshots/desktop-discover-library-night.png)

Selecting several genres includes songs with any selected genre. Style and mood apply additional filters. Choose **Find in Library**, or select one of several available recordings, to open the exact video in Song Library. **Back to Discover** restores the filters, sort and scroll position.

**Most listened to** uses ListenBrainz listener counts for the linked original recording and shows total listens with their source. **Most sung here** uses completed performances from the last 90 days on this installation. Original BPM and keys describe the original recording. The karaoke video's tempo and key may differ. **Unclassified** shows songs whose genre, style and mood remain unknown.

When available, recording options show the full producer code, duration and verified karaoke arrangement tempo and key separately from the original recording.

## Song and Artist Blacklists

Open **Preferences → Library & Sources → Song and Artist Blacklist** to add or remove artist names and artist/title pairs. Save to apply. A song rule covers every version matching that complete artist and title. An artist rule covers that artist's songs. Rules match whole names and ignore differences in case and typographic spacing. A blank artist matches unknown-artist results only.

The rules apply across shows and filter discovery, requests and playback. Existing queue items remain available for the host to remove or change. Each show has its own clean/explicit and version-specific policy.

## YouTube Karaoke Search

Choose **Stable** or **Nightly** in **Preferences → Library & Sources → Caching & Filesystem**. **Prepare yt-dlp** fetches the selected, verified tool in advance. The app can also prepare it when search or a download first needs it. This topic checks FFmpeg and FFprobe and offers setup through an available system package manager on Windows and macOS. Debian installs them as a package dependency.

With **All Songs** selected, type at least two characters in global search to include online sources. Local, Karaoke Nerds, curated YouTube, connected KaraFun and public service matches share one selectable list. YouTube discovery uses bounded yt-dlp search, adds karaoke and excludes live/private/restricted/out-of-range candidates. Video/channel hints and artist/title suggestions are heuristics rather than a quality guarantee.

Connected catalogs search as you type. The indicator in Song Library stays visible while results are pending, and you can select any results already shown. KaraFun results, including previously saved recordings, are hidden until Sources reports a connected account. Signing out hides pending search replies immediately. Other libraries stay available. Generic YouTube results, including cached recordings, are the last fallback even when sorting: they are hidden when another visible source has the same artist and title. Fresh YouTube discoveries also defer to an existing saved YouTube recording. Missing artists and different live/remix titles stay distinct. This changes discovery visibility, not your saved recordings, metadata, ratings or queue.

For library recordings with the same artist, title and DJ code, search and new requests use the highest track number. For example, **PVOL-275** replaces **PVOL-127** for **Pink Pony Club** by Chappell Roan. The rule applies across folders and connected library sources. A temporarily unavailable replacement stays preferred. Existing requests keep their exact recordings, and older playlist entries remain visible with a “Newer recording available in the library” status. Recordings from other DJ codes stay available. External provider discovery keeps its own recording identities.

Open **Preferences → Library & Sources → YouTube Search** and choose **Trusted channels only** for stricter curation. Add channel IDs or handles under **Trusted YouTube channels**, or import a Google Takeout subscriptions CSV or JSON file. The app does not sign into the private subscriptions feed or extract browser cookies. **Block Channel** on a candidate persists a channel rule; blocked IDs/handles override approvals. A subscribed channel still needs a karaoke-indicated candidate.

**Add to Queue** opens the optional singer dialog. Leave **Singer (optional)** empty to queue an unassigned song, or choose/create a singer. Submission validates a current-search receipt and policy before committing the recording/request. Approved requests dispatch permanent acquisition and automatically prepare/stage; manual moderation waits for Accept. A fresh approval can start idle playback when **Automatically play queued requests** is on. The next eligible turn starts when its media and singer are ready.

## LAN Singer Screens

For the mobile app, **Preferences → Queue & Rooms → Live Queue → Suggest my active internet room to nearby mobile singers** defaults on. It advertises only a live room's public join address on trusted private interfaces and allows same-internet-connection suggestions. A singer still chooses to join; discovery grants no host controls. Disable it to use manual room links only. See [mobile modes](mobile-app.md).

Open **Live Queue → LAN Singer Screens** and select **Start Singer-Screen Sharing**. On Windows, start sharing again after each launch. **Preferences → Displays → Singer Display** retains your preference and port, which defaults to 4051. Copy the local computer link to each venue browser. If the name is unavailable or fails to open, expand **View All URLs** and copy a private address. This is a silent visual mirror, separate from singer requests. Windows verifies each adapter's Private classification before opening its address, and rechecks trust every 30 seconds. See [LAN setup and limits](singer-screen-sharing.md).

## KaraFun playback

Open **Sources → KaraFun → Sign In to KaraFun** and complete the official sign-in window. Search the unified library, choose a connected KaraFun recording and leave the singer empty or choose a singer. Accepted requests prepare and stage automatically. Pending moderation waits. Check **Song Preparation** in Sources and retry failures there. By default, approved requests can start idle playback. Press Play to start manually when queued-request autoplay is off. Booth restores a valid sign-in from operating-system protected storage. If KaraFun confirms expiration, select **Re-authenticate** in the red **Source sign-in required** notice above playback or **Sign In to KaraFun** in Sources. The official window can submit securely saved credentials once and remains visible for any remaining steps.

If the app could not check your remembered session at launch, use **Retry Saved Sign-In** in Sources. The app keeps the encrypted session through temporary service or secure-storage errors and a cancelled new login. Sign in again if KaraFun confirms it has expired or the saved record is unreadable.

A muted real-account Windows rehearsal on 15 November 2026 passed official sign-in, search, queue/preparation, native playback, pause, seek, Previous, sign-out and paused restart. Version 0.7.0 adds OS-encrypted remembered sign-in where safeStorage is available; the next launch validates it and reuses the same opaque account cache identity. Linux plaintext fallback is refused. Explicit sign-out forgets the saved session and silences native playback. Expiry offers normal sign-in; retained media never bypasses per-performance authorization. Primary completed lyrics use KaraFun pink. The provider's count-in appears as compact beat dots before lyrics and other entries. Native community playback, pitch/tempo and fixed-mix fallback remain planned. Version 0.8.0 adds the per-channel Audio Levels controls described below. Physical audio, full-song listening, device recovery, Linux/macOS native provider playback and distribution terms remain open. See [native limits](karafun-native-integration.md).

## Audio Levels

During a prepared native KaraFun performance, choose **Audio Levels** beside the playback controls to open a compact control above the button. Press **Escape** or click outside to close it. Each supplied instrumental, lead or backing channel has its own 0–100% slider. Duets and multiple backing parts appear separately when provided; the app cannot separate voices already mixed into one stem. Lead vocals start at 0%; instrumental/backing/other channels start at 100%. Master Volume still controls the complete output.

Changes apply immediately without restarting the track, including with the singer window hidden. Pause, seek and Previous retain the current mix. **Reset This Song** restores its starting levels. Stop, sign-out or a new performance clears the mix; it is not a saved per-song or per-singer preference. The fader icon opens Audio Levels and glows gold when a channel differs from its starting level. Hover or focus the icon for availability. These controls were verified with synthetic Ogg audio; listen through the intended mixer before using them in a show.

## Navigation and Menus

The larger sidebar links put **Library**, **Collections** and **Sources** first. **Requests**, **Singers** and **Live Queue** form the Host Workspace group at the bottom. Sources contains KaraFun and Party Tyme consumer account setup and preparation, Karaoke Nerds discovery, the Custom YouTube Video Importer and Third-Party Services catalog search and configuration.

Choose **Import Songs** in the Song Library toolbar, then choose files or a folder. Booth detects MP4 videos, CD+G and LRC pairs, and ZIPs containing one MP3/CDG pair. Folder imports scan subfolders. An explicitly selected audio file needs matching lyrics. CD+G and LRC conversion requires FFmpeg, and LRC also uses FFprobe. The **File** menu and keyboard shortcuts still offer direct entry points. **File → Save Session As…** saves the show database. Back up song media and preferences separately.

Right-click a local song and select **Remove from Library**. Use **Manage library files and folders** in the Song Library toolbar to review indexed songs or folders, import more media, and remove entries. Confirm the song count before removing a folder. The **Review Missing Files** warning icon appears when a scan finds missing media. It also lets you remove a missing song or its saved parent folder. Booth keeps all source files and performance history. For CD+G archives, the initial import reads the song name inside the ZIP. Filename preview skips these archives so the archive name cannot overwrite the song title. Removed songs no longer appear in playlists, and Booth asks you to finish or remove any queued or active requests before removing their media entries.

New LRC conversions retain their original source folder and filename so that folder removal and filename sorting include them. New CD+G songs link to their original files. Remove an older converted song from its individual row if it was imported before Booth recorded its original location.

To restore a show, stop playback, finish any active import or relink, and choose **File → Load Session…**. Review the backup counts before confirming. Booth saves the current show under `show-restore-backups` in app data, ends remote sessions, and restarts silently. A restored performance stays paused until you press Play.

After moving media or restoring a show, use **Review Missing Files** when the library scan finds unavailable media. Search the affected songs, then use **Relink File** to choose the original or an identical copy. Choose **Check Again** after reconnecting a drive. The review shows filenames without folder paths and checks saved locations for local songs that the current show permits.

Under **Singers**, open a singer’s **Actions** menu and choose **Hold until returned** to let the queue continue while they are away. Their existing requests and any current performance stay in place. Only the host can choose **Return now** after an indefinite hold.

To move a playlist, choose **Export Playlist** in **Singer Playlists** or **KJ Picks**. On the receiving booth, choose **Import Playlist** and review the exact matches. Confirm a new playlist for an active singer, or add the available matches to KJ Picks. Import the media separately. Export asks for a new file and keeps an existing file at the chosen location.

**View → Appearance** opens appearance settings or selects System, Night or Day. **View → Choose Accent Color** selects Blue, Pink or Purple. **View → Layout** selects Standard, Wider Singer Rotation or Wide Song Library. The palette icon opens the Appearance preferences section. These choices do not interrupt a performance.

## Booth Branding and Bumper Music

Under **Displays → Singer Display**, set a booth name, choose a PNG/JPEG logo and adjust its size from 10–85% of viewport width. The chosen image immediately appears beside the picker. The interlude shows the booth name. A scrolling banner can run at the top or bottom indefinitely or until an expiry; it resets next launch unless **Show After Restart** is selected. Saved text is retained for reuse.

**Audio → Bumper Music** controls launch and between-song music. Both start enabled with **Bumper De Sofá** selected. Fade-in defaults to 1000 ms and can be set from 500–1700 ms. Every bumper plays from the beginning by default; enable **Resume bumper from last played position** to continue a track that was interrupted before the next song instead of restarting it. Preview a track with **Start with** and **Play bumper**. Choose any bundled track or one of up to five custom files. Clear **Include built-in tracks** to use only your files. The default audio output works with the singer window hidden. Music after completion or Skip waits for karaoke-silence acknowledgement, and the next karaoke waits for bumper-stop acknowledgement. System output changes preserve automation when audio can still be routed. A confirmed output failure requires deliberate recovery. [Bumper behavior](bumper-playback-design.md)

When bumper music keeps playing after a track ends, it continues through the available tracks in order.

## Preferences and Keyboard Shortcuts

Choose **Preferences → Appearance → Font** to change the typeface used in the host workspace, singer-screen overlays, and native KaraFun lyrics. Options include Booth Default, System Sans, Serif, and Monospace. The singer preview and shared screens mirror the singer display. Imported videos and converted CD+G or LRC lyrics retain their rendered style.

Use [Preferences Reference](preferences-reference.md) to find settings. The default shortcuts include:

| Action | Default bindings |
| --- | --- |
| Search library | Ctrl+F or Cmd+F |
| Open Preferences | Ctrl+, or Cmd+, or Alt+, |
| Open Keyboard Shortcuts | Ctrl+/ or Cmd+/ or F1 |
| Play/Pause | Spacebar |
| Toggle singer fullscreen | F or Shift+F, in the player window |
| Remove selected waiting queue request | Delete, while the queue has focus |

Open **Keyboard Shortcuts** to change, add or remove bindings. A conflict is rejected with an explanation. **Save Shortcuts** applies the draft immediately and independently from other preferences. **Reset to Defaults** restores and saves the defaults. **Edit custom shortcuts** opens `keybindings.json` in the default editor; close the app before editing that file manually and restart afterward. See [keyboard shortcut help](keyboard-shortcuts.md).

Typing in text fields does not pause music or trigger a bare-letter custom shortcut. The modified navigation defaults and F1 remain available. While recording a replacement shortcut, keys belong to the recorder. Repeated Help/Appearance navigation reopens and scrolls to its section without discarding other preference drafts.

Preferences sends only changed fields to the serialized settings authority. A volume change cannot overwrite a newer accent or another unrelated setting. Invalid edits leave the saved file intact.

## Play and Previous

Approved eligible requests stage automatically. With **Automatically play queued requests** on, a fresh approval starts the idle queue when ready. Use **Play/Pause** to start manually or resume a paused turn. The singer window opens on its saved connected monitor, then the nearest non-host monitor, then the current screen. With automatic advance enabled, completion or confirmed Skip waits for the 0–300-second gap and ready media. A queued song that fails to start moves to the back so a healthy recording can play. Stop cancels delayed starts and stops interlude music. Launch and restart leave karaoke stopped or paused. Startup bumper music has its own preference. [Playback controls](playback-controls.md)

**Previous — Restart Current Song** seeks the same performance to the beginning and resumes it if paused. It does not choose a previous queue item, consume a turn, or change singers. The normal timeline also supports scrubbing and ten-second seek actions.

When you press **Play** and a newer MP4 is at the saved path, KaraBooth verifies it, updates the existing library entry, and tells you it is using the newer video. The song ID, metadata edits, playlists, and queue entries carry forward. A change detected during playback pauses the turn. Press **Play** to check the replacement and resume from the saved position. If an export or sync is incomplete, wait for it to finish and try again.

Use **Relink File** when the song moved or disappeared. If you select a different path containing different bytes, **Use This Replacement** confirms the link. Revised footage needs a new content rating before it can play in an age-restricted show. Use **Retry Download** for a missing or changed YouTube or Karaoke Nerds cache file.

Library results mark a confirmed missing local file as **File missing** and disable queueing. Use **Relink File** from the row’s context menu to locate the original. If a cloud-synced file is still downloading or temporarily unreadable, let it finish syncing and press **Play** to retry.

### Google Drive folders

Open **Sources → Manage My Sources** and choose **Choose Google Drive Folder…**. On Windows and macOS, pick a folder from Google Drive for desktop with **Stream files** selected in Drive preferences. For a folder shared with you, add its Google Drive shortcut to My Drive before choosing a folder. KaraBooth follows nested Google-managed shortcuts on the same Drive mount. It skips unavailable targets and reports their count. Use **Refresh Google Drive** after files or sharing access change.

KaraBooth indexes MP4 names without opening video contents. It asks Google Drive to download and verify upcoming videos once their requests enter the queue. Google Drive manages the local copies.

### FTP, FTPS and SFTP folders

Open **Sources → Manage My Sources → Connect Server…**. Enter the hostname, optional port, username and password, and an absolute remote folder such as `/karaoke`. For SFTP, enter the `SHA256:` host key fingerprint from your server administrator. FTPS uses explicit TLS and requires a trusted server certificate. FTP sends the password and media unencrypted. KaraBooth uses the system credential store for saved connections.

The initial scan indexes MP4 files recursively. **Refresh Server Folder** updates the catalog. Upcoming requests download and verify their videos in a local cache. KaraBooth reuses the saved copy until the indexed file changes. The cache holds up to 24 GiB and videos can be up to 8 GiB each. **Clear Server Video Cache** removes cached copies, leaving server files, library entries and playlists in place.

### Dropbox cloud folders

Open **Preferences → Library & Sources → Search Sources → My Sources** or **Sources → My Sources**. Choose **Connect Dropbox**, approve read access in your browser, then choose a cloud folder and use **Use This Folder**. This works with your Dropbox account directly. To select an existing shared folder, it must already appear in your Dropbox account. KaraBooth indexes MP4 filenames in that folder and its subfolders. Videos up to 1 GiB are supported. Results use the **Dropbox** source.

One cloud folder can be selected at a time. **Refresh Folder** picks up additions and removals while preserving existing track IDs and host edits. The folder picker and refresh only read metadata. KaraBooth prepares temporary copies for the next few requests, starting with the staged song and approved requests. Copies are removed after playback or when the song falls outside that lookahead. An internet connection is required. For offline shows, use an imported file under Filesystem instead.

KaraBooth includes the public Dropbox App key that opens the browser sign-in. For development, set `KARABOOTH_DROPBOX_APP_KEY` or put one line in `dropbox-app-key.txt` beside the profile’s `settings.json` to use your own public App key. Custom apps need `files.metadata.read` and `files.content.read` and both redirect URIs, `http://localhost:48272/dropbox/callback` and `http://localhost:24872/dropbox/callback`. KaraBooth tries the second address if the first port is busy. **Full Dropbox** access lets the app browse existing shared folders. KaraBooth uses PKCE and stores the connection in system-encrypted storage. The App secret stays in the Dropbox console. [Dropbox authorization guide](https://docs.dropboxapi.com/dropbox-api/docs/oauth)

Songs added earlier from a Dropbox-synced folder stay in **Filesystem** with their saved paths, recording IDs, playlists and history. They play when the saved files are available. The cloud connection creates its own Dropbox library entries when you select a cloud folder.

## Catalog and KJ Picks

The Song Library opens without tracks until you search or choose sources to browse. Open **Source** to select one or more catalogs, including **Filesystem** for imported tracks. Booth remembers your selections on restart. With the filter cleared, typing searches all enabled sources and shows YouTube for songs without another visible match. Online catalogs need a search term to find new tracks. The source switches in Preferences control which providers can contribute results.

Open the caret at the end of the results header or right-click a heading to choose columns or restore the defaults. Booth remembers the selection. Click a heading to cycle ascending, descending and import order. With a song selected, Up and Down select the previous or next song, and Page Up and Page Down select the first or last visible song, then move on by a page. The library starts with **Date Added ↓**, and unknown dates appear last. Set your starting order in **Preferences → Library & Sources → Search Results → Default song sort**. The toolbar’s reset icon restores that order and clears the search and filters. Choose **Filename** in **Sort** to order local tracks by their original filenames, or enable that column to sort directly from its heading. A value Booth could not read sorts after known values. YouTube shows its channel name in **Source** and uses its publication date when available.

Enable **Format** in the column picker to see **Video/MP4**, **CDG/MP3**, **LRC/MP3** or the paired audio type such as **LRC/FLAC**, **KIT** for KaraFun, and **TPVKIT** for KaraStudio. Older imports may show **LRC** or **Lyric pair** when the stored selection leaves the audio or lyric type uncertain. Hover or focus a format for details. Select **TPVKIT** to open the KaraStudio downloads page. [KaraStudio downloads](https://release.thepropervolume.com/studio/)

Choose **Filter → Duets** to show recordings marked with a **Duet** badge. KaraBooth uses the KaraFun catalog flag when available, and you can mark saved recordings as duets in **Edit Metadata**. A saved host choice takes priority. The filter works on saved songs and on the current KaraFun search results.

The unified result list uses the same provider color for the Source label and the 3px left border. Filesystem is purple `#601CE9`, Karaoke Nerds blue `#007bff`, YouTube deep red `#30070d`, and KaraFun pink `#d5167a`. YouTube searches show only songs with an identifiable artist. Right-click any result for the common menu. KaraFun and Party Tyme results appear when you have an eligible account connection.

In **Preferences → Library & Sources → Search Sources**, choose which sources appear in song search. **My Sources** includes Filesystem, Dropbox, Google Drive and FTP / SFTP. The **Sources** switches edit the same search preferences. KaraFun and Party Tyme results use a connected account with playback access. Strict show age restrictions or a version allowlist can limit provider results. See [source status](source-status.md).

Fresh installs can search the shared Karaoke Nerds catalog without a reader configuration file or a bundled secret. Optional private catalog profiles remain supported; an invalid selected private file is reported rather than bypassed. The shared service schedules upstream refreshes centrally. The catalog status reports the latest successful refresh when known. Saved searches can be reused offline. See [shared catalog help](shared-catalog.md).

Select a song’s star in **Song Library** to add that exact recording to **Collections → KJ Picks**. Select the filled star to remove it. Starring a playable provider discovery saves its library entry and playlist membership together.

## Launcher Flags

Run the installed executable with `--settings` or `--keybindings`. It opens the requested section in the already-running app for that profile, or starts one stopped at that view. When both flags are supplied, Keyboard Shortcuts wins. No second show database writer is started.

These navigation flags work with the Local API disabled.

## Local API and CLI

Enable **Preferences → Advanced Settings → API → Enable Local API and CLI**, then save. **Check Local API** reports whether the running app accepts local commands. **Show CLI Tool** opens the folder that contains the launcher. The CLI uses the KaraBooth runtime and signs in with the running app’s private connection file.

```text
karabooth-cli status
karabooth-cli library "Oasis"
karabooth-cli queue
karabooth-cli room status
karabooth-cli room start
karabooth-cli room stop
karabooth-cli open keybindings
```

These commands return JSON and documented exit codes. For a custom running profile, add `--profile-dir` before the command. The launcher flags `--settings` and `--keybindings` open the desktop directly.

**Allow Local API to change the queue** lets authorized local scripts add, modify and moderate requests. **Allow Local API to control playback** enables supported playback and bumper commands. Quitting or disabling the Local API closes the connection. Keep the private connection file on this computer. See [API and CLI details](local-control-api.md).

## Party Tyme Consumer Premium

Open **Sources → Party Tyme → Sign In to Party Tyme…** and select a private credentials file. Use one username:password line or JSON with username/email and password. The accepted session is remembered securely when available. Pro credentials use a separate service. KaraFun and Party Tyme show a green check when signed in with playback access, with **Sign Out** beside the disabled sign-in button.

Search and right-click Party Tyme results to add them to the ordinary queue with an optional singer. For a successful empty multiword search, the app retries one word and checks all words against artist and title; a true empty result is shown as no matches, not an error. Preparation starts in the background; its progress and retry are in Sources. Play/Pause, seek, Previous, volume and the singer display use the normal transport. Each start/resume requires a fresh account and recording check, even with cached media. Sign-out stops playback. This consumer path has no separate vocal stems or verified commercial-hosting rights; see [setup and verification](partytyme-consumer-integration.md).


## Singa browser turns

Browser-assisted Singa turns from earlier releases are retired. Existing saved song references, singer history and playlist records are retained. They are unavailable for new requests, searches or playback; choose a different recording for any queued Singa request, or remove the unavailable request from the rotation.

If the app was closed during a Singa performance, first ensure the browser player is silent. Use **Complete Turn**, **Skip Turn** or **Return to Queue** in KaraBooth's recovery panel and confirm. Completion records the performance; return preserves the unavailable request. Previously staged Singa requests are unlocked so the next eligible recording can stage.

### Singers and playlists

In **Singers**, right-click a singer or choose their actions button for **Rename Singer**, availability and **Remove from show**. Rename updates the display name on their existing singer record. Queued songs, playlists and points stay assigned to that record, and past performances retain the names recorded at the time. Removal requires confirmation and is blocked until their pending, waiting, staged or playing songs, including duets, are removed or reassigned. It archives their show identity: existing history, playlist ownership and points remain, but the singer no longer appears in new song selections and their remote session and resume access end. A returning person can join again as a new singer.

**Active Singers** lists people who have recently refreshed an open Live Queue page or completed a performance in the last three hours, including duet partners. The most recent check-in or performance appears first. An idle or disconnected phone drops off after about 45 seconds unless the singer has performed recently. Hold and return times continue to control where a singer can enter the rotation. Expand **Inactive Singers** to see older or archived show records.

To permanently remove a singer record from this KaraBooth, open their actions menu and choose **Delete Singer…**. This deletes their personal playlists, points and individual performance history, removes their name from shared performances, and ends access from the current room session. Other performers keep their shared turns. Reassign or remove any pending, queued or staged requests and finish any playing turn before deleting their record. Manage the singer’s KaraBooth account and any permanent co-host access separately.

For duplicate names in a saved show, the earliest singer record keeps its name. Later records receive a numeric suffix, such as **Big Daddy #2**. Each singer keeps their own playlists, queue entries, points, and history.

In **Collections → Singer Playlists**, search the visible list by playlist or singer name and select a result. Choose **New Playlist** to add one for an active singer. KaraBooth fills in the singer when the list is filtered to an active singer. Existing playlists belonging to removed singers retain their names and contents. Select a playlist row to see its tracks below the list. If a track leaves the library or its file is missing, its saved row stays in the playlist. That row explains why Select is disabled and lets you remove it. Playlist entries hidden by current library or show settings keep their place without displaying the song details. These rules also apply to KJ Picks.

In **Collections → Imported**, folder imports appear under the folder you selected, including tracks in its subfolders. Files picked individually appear under **Other**. For an older library, Booth groups tracks with the same saved parent folder and places single tracks or conversions with no saved original location in **Other**.

The song count appears at the right of each imported playlist. Long names wrap on the left. Select a playlist to see its songs below the list.

[Imported playlists with song counts](qa/screenshots/collections-imported-playlists-day.png)

Choose **Rename playlist** to change a group name, or **Create an imported playlist** to organize the library your way. Use **Move** beside a song and choose its destination. Each recording belongs to one Imported playlist. Moving it keeps the original file, its library metadata and any KJ Picks or singer playlist entries.


Choose **Share Internet Screen** under an active internet session. Share the complete link only with intended viewers. It contains a fresh private viewing code after `#`. Copy the viewer link as provided, including its code. The screen shows about one frame per second for up to 32 concurrent browsers. Audio plays at the venue. Stopping sharing or ending the room revokes future frame access. A viewer may retain an image their browser already received.


In **Preferences → Library & Sources → Imported Song Metadata**, save edited filename templates or the fallback format with **Save metadata patterns**. Then choose **Preview filename metadata changes**. Review the saved and extracted values, choose individual entries or **Select changed songs**, then choose **Apply**. KaraBooth skips songs that changed after the preview and reports the outcome. Applying updates the library. Custom placeholders found during import or review appear in the column picker. See [filename templates](metadata-templates.md).

For an imported local MP4, right-click the song and open **Edit Song Details → Read Embedded Tags**. Booth checks that the file still matches the imported recording and shows the title and artist that FFprobe reports. Choose either field, then **Save Details** to update the library. The original file is read-only throughout this edit. Check FFprobe availability under **Preferences → Library & Sources → Caching & Filesystem**.


### Upgrade backups and approximate queue waits

Before migrating an older show database, KaraBooth verifies a standalone copy in `show-upgrade-backups` in the app-data directory. If the backup cannot be created or validated, the upgrade stops; check free space and folder access before reopening. The copy contains the database. Back up media and settings separately. On Windows the copy inherits the parent directory's permissions. Use **File → Load Session…** with a compatible version to restore a backup. [Backup and restore](show-database-safety.md)

During active playback with automatic advance enabled, eligible queue rows show an approximate wait. The calculation uses the current song's remaining time, the configured gap, and four minutes plus a gap per earlier ready song, rounded up to a minute. It assumes uninterrupted playback and playable files. Paused/stopped playback, disabled automatic advance, missing or changing timeline information, or an unready singer/song can make an estimate and following estimates unavailable. Actual waits vary.

## Show Reports

Open **Collections → Show Reports** for total shows, minutes and tracks across all time or the last 30 or 90 days. Open any report to see the recording IDs, titles and artists. Each show row lists distinct performers, displayed photos and the applause count.

A report starts when karaoke playback actually advances. Its duration runs from first playback to the last confirmed playback, including the breaks between tracks. A 90-minute gap starts a new report when the next track plays. Use **End Current Report** after stopping the last track to separate shows on the same computer. **Refresh** updates the report view during a show.

Reports are stored on this computer in `show-reports.sqlite` in the app data folder. They persist across app updates and session loads. To back them up, close KaraBooth and copy that file separately from a show snapshot. Earlier playback history has no show-by-show metrics.

## Photo approval

Open **Live Queue → Photos** to manage casts. **Review before display** is enabled by default. Choose **Allow live photos** to let compatible guests send a photo straight to the open Singer Display. Your choice is saved across shows and app restarts, and is also available in **Preferences → Queue & Rooms → Photo Display**. Each pending photo produces a dismissible alert with a link to the review queue. Guests see the live-display option before they send. Enabled singer-screen mirrors can also show the photo.

Photos already waiting for approval stay in the review queue. Choose **Review before display** to return to approval and clear a live photo. **Clear Display** removes the current photo at any time. Room Safety reports and blocking remain available. **Live Queue → Reports** appears when the current show has a singer-submitted report and retains resolved reports for review.

## Remote Host Controller

Open **Preferences → Queue & Rooms → Remote Host Controller**. Start Live Queue, then copy the room link and open it on the phone you want to use. Join as a singer. On the desktop, choose **Singers → Grant Co-Host** beside their name. You can grant access for this room or grant permanent access if they joined while signed in to their KaraBooth account. The phone's **Playback** tab appears when the grant is active. The room link only lets someone join as a singer.

To grant access in advance, open **Permanent co-hosts** under **Remote Host Controller**, enter the verified account email, and choose **Grant Permanent Access**. You can add your own verified TPV account for the phone you use to host. Anyone on the list must still sign in and join the room. The grant is saved immediately for this desktop profile and can be revoked in the same panel. The updated relay is required for grants by email.

For the private-network browser controller, open **Advanced private-network controller** in the same Preferences section. Save a separate username and a password of at least four characters. Use the eye button to check the password as you type or display a password saved with secure device storage. Older verifier-only passwords can be replaced to make them viewable. Choose the desktop’s private IPv4 address, the HTTPS hostname that resolves to it, a port, and matching TLS certificate and key files. KaraBooth and the controller browser must trust the certificate. Select **Start Controller**, then use **Copy Controller URL** or **View Live Controller**. Open the copied URL on a device on the private network and sign in.

The page shows the current song, upcoming rotation, and pending requests. It can play or pause, stop, skip, and approve or decline pending requests. Choose **Stop Controller** to end all remote sessions. It also stops on quit. Changing the credentials ends current sessions. The desktop stores a salted password verifier outside portable configuration and show backups. The controller uses its own listener and credentials, separate from Live Queue and the loopback CLI.

## Event Logs and cache details

Open **Help → View Logs** or **Window → Show Event Logs** to see recent queue, playback, download, room and application events. Filter by severity or search for a singer, title, source or event. Playback failures report what happened and use the **Source** column when the recording is known. Live Queue requests are labeled by how they arrived. Recent entries stay in the local profile and can include singer names and song details.

Use **View In Settings** or **Show Files** when a Karaoke Nerds batch ends. **View Details** filters the Event Logs to that batch when it reports unmatched selections or other exceptions.

Use **Filter Sources** to choose visible providers or drag a source by its grip to change its result priority. With a grip focused, Up and Down move it one place. **Show all Sources** clears the source filters, and **Reset to Default** restores the default priority. The selected library field still determines the primary field sort.
