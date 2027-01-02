# The Proper Volume Karaoke

Product specification for the desktop host, singer display and companion applications

**Revision:** 21 December 2026. **Application milestone:** 1.1.0 application release. Platform versions, build receipts and installation evidence are maintained in the installation guide and release acceptance checklist. **Implementation reference:** current repository checkout and its Git history. **Document owner:** The Proper Volume. This Markdown file is the maintained source for the product specification and companion mockup book. Generate other planning formats from it.

This specification describes both the current rehearsal build and the product we intend to build. It updates and preserves the scope of the earlier Word specification, including future singer, staff, provider, subscription, API and policy capabilities. It incorporates the later decisions to approve requests automatically by default, support both local-network and internet remote use, and make embedded metadata edits an explicit per-edit choice. User decisions take precedence over older planning text. Mockups use synthetic data and must never be mistaken for evidence that a planned feature or service is live.

**Status key:** **Available** means implemented in the current repository, subject to the stated testing limits. **Experimental** means implemented for rehearsal but not verified for live shows. **Planned** is a requirement or product direction that is not implemented. **Decision open** identifies a behavior, policy or implementation choice that still needs agreement. A partially implemented item states exactly which portion exists.

## 1. Product direction and boundaries

The Proper Volume Karaoke is intended to be a dependable, local-first karaoke hosting product for Windows, macOS and Linux. A desktop host controls a show, its music library, the singer rotation and a separate singer display. The intended ecosystem also includes a singer experience, a dedicated KJ remote and a staff queue workspace, with appropriate boundaries between them. A **party** and a **show** mean the same live session. Hosts or venues are expected to pay; singer participation is free. Subscription prices, plans, billing cadence, trials, limits and launch dates are undecided.

The desktop host is the single authority for its show state, queue rules and playback. Local hosting must remain usable without an internet connection. A singer or remote client requests a change; the host validates it, persists it, and returns an acknowledged result. The current mobile workspace is a singer companion. Its navigation retains a singer’s active room while switching screens. A disconnected room displays its last update and attempts to restore the same singer session on network recovery and when the mobile app returns to the foreground. Search and source selection are retained across a temporary interruption. New requests require a fresh host snapshot; an expired or replaced room requires joining the new room. Standalone phone hosting is paused. The microphone and live vocal processing remain external to the current product; microphone effects and recording are later possibilities, not current features.

**Available:** an Electron desktop rehearsal application with local MP4 import, singer and request management, a separate output window, persisted show state, basic collections, configurable preferences, and an experimental local singer browser. **Experimental:** local-network guest access, output selection, bumper playback, unified local/Karaoke Nerds library search, hosted internet singer sessions, queue-integrated YouTube downloads and local playback, a separate manually started YouTube preview, unified host-only service catalog metadata search, connected desktop KaraFun and Party Tyme consumer playback, and an authenticated loopback API and CLI with preferences, Live Queue, and independently enabled queue and playback controls. **Experimental mobile:** the shared iOS, Android and web workspace browses public catalogs, supports guest device saves and an account-scoped private Songbook, and joins desktop rooms to submit singer requests. Discovery and mobile builds still need physical-device acceptance. **Planned:** the full native companion feature set, complete general local API, complete access-control model, additional paid-provider playback on the desktop and paid subscriptions. Live-show replacement is still an acceptance goal.

### Development versions and installers

In 0.10.47, the installed desktop can connect Dropbox through browser sign-in, index linked Google Drive folders, and connect FTP, FTPS or SFTP. The host begins preparing upcoming cloud recordings in advance. A queued recording that cannot start remains approved and moves behind the other songs. The host receives a source-specific notice and can see the detail in Event Logs. Compatible guests receive a private notice. [Sources](source-status.md) · [Queue management](queue-management.md)

An internet room can grant permanent co-host access by verified account email on a compatible relay. A host can also save a preference for live photo casting while retaining review as the default and preserving report and block controls. The bundled local CLI supports verified updates on eligible installed desktop builds even when KaraBooth is closed. [Internet sessions](internet-sessions.md) · [Host workspace](host-workspace.md) · [CLI](local-control-api.md)

Downloads at `release.thepropervolume.com/booth/` are public. Stable links select the latest files; five releases stay downloadable and older notes are archived. CI publishes desktop, Android development, iOS Simulator and planning builds to Linode. A Simulator build cannot be installed on an iPhone.

Desktop launcher metadata includes **TPV**, **Proper**, **Proper Volume**, **The Proper Volume**, **Karaoke**, **Karaoke App**, **Host**, **Booth**, **Karaoke Booth**, **Karaoke Host**, **Karaoke Player**, **CDG**, **LRC**, **Karaoke Nerds** and **YouTube**. Linux desktop entries use `Keywords` for compatible launchers. The Windows installer names its Start menu shortcut **KaraBooth**, retains the registered application identity and adds the search terms to its shortcut comment. macOS app bundles declare **KaraBooth** as the display name, retain the existing bundle path and supply Spotlight keywords. Which results appear and where they rank depend on the platform and launcher. See the release acceptance record for verification.

Version each delivered application update using numeric semantic major.minor.patch versions and include it in the host interface, installer filename and completion report. The official stable series starts with 1.0.0. Several focused commits delivered together may share one version. Version 0.4.1 Windows installer/ZIP and Linux AppImage/Debian packages use frozen runtime source `24f5f15`, including the owner-selected Microphone Play identity, a text-free icon, full host logo and assisted-installer artwork. All 69 generated asset hashes passed. Actual Windows app/setup/uninstaller resources match all nine approved icon frames; this PC upgraded from 0.2.0 to 0.4.1 with original show/settings bytes preserved after a private backup. Installed Day/Night logos and Start menu/uninstall icon references passed. Linux verified both payloads, default light launcher icons, Day/Night logos, extracted AppRun launch/restart, public catalog, bundled CLI/API lifecycle and policy-lock behavior; 115 targeted checks passed. Linux used a private virtual display and test-only root flags, leaving shipping sandbox defaults unchanged. Real-user Linux installation, upgrade/removal and desktop sandbox remain unverified. The Windows safety-base suite passed 685 tests with seven platform/environment skips. Earlier 0.4.0 packages used Velvet Script; their separately documented playback/backdrop checks remain historical evidence. At the 0.4.1 milestone, macOS Intel and Apple silicon DMG/ZIP still required a Mac build; the 0.4.4 evidence below supersedes that packaging status. Packages exclude private configuration, song media, yt-dlp, FFmpeg and LibreOffice, and preserve the established app-data directory. Windows packages are unsigned. Signing, notarization, uninstallation, remaining native desktop surfaces and physical show checks remain release work. See the installation guide for receipts and platform limits.

Version 0.4.2 adds service catalog search before streaming integration. Windows installer/ZIP use frozen runtime source `e501475`; this PC upgraded from 0.4.1 to 0.4.2 after a private backup, preserving all seven original show/configuration hashes. Actual packaged and installed public-provider search, inactive partner status, disable toggle, restored policy restrictions and no-autoplay checks passed. The full Windows suite passed 723 tests with seven platform/environment skips. The final package receipt records no source revision change during its build. Default local CLI/API settings also redact nested provider-profile paths; explicit private-path inclusion and input immutability were verified. Linux 0.4.2 AppImage/Debian payloads and final packaged public-search/compiled-CLI privacy checks passed from the same frozen archive. Twenty-one focused control/privacy tests passed; 119 unaffected earlier checks are retained with source-comparison evidence. Linux installation, real-user sandbox and physical hardware remain unverified. Metadata discovery is not evidence of paid-provider playback.

The 0.4.3 development build adds default public Sunfly Store title/SF-SKU search and optional developer-profile mode selection. Windows 0.4.3 installer/ZIP and the actual 0.4.2-to-0.4.3 upgrade are verified from frozen runtime `d14bfb2`; 736 Windows tests passed with seven platform/environment skips. Packaged/installed public searches, exact Store identity, optional artist enrichment, profile-file retention, CLI privacy and policy guards passed. All seven original show/configuration hashes were preserved after a private backup. Linux 0.4.3 AppImage/Debian package checks passed from the same frozen runtime, including 52 focused tests and actual search/CLI/profile-clear checks. On the Linode test connection the Store API succeeds but product details return HTTP 403, so artist/duration remain explicitly unknown; Windows verified the known credit for the same SKU. Store metadata is separate from streaming identities and entitlements.

The 0.4.4 update delivers separate Apple silicon/Intel macOS DMG and ZIP packages from frozen source `340eca7`, with the selected text-free Microphone Play icon, bundled CLI and silent TPV backdrop. A native macOS 27.0.1 Apple silicon runner passed 735 tests with eight skips, type checking, 69 branding hashes, both architectures' deep/strict ad-hoc signatures, architecture/payload checks and matching mounted-DMG/ZIP contents. The arm64 app passed disposable muted-profile launch, restart persistence without autoplay, Day/Night logo/minimum-width checks and CLI help without external Node. Intel received static checks only. The declared minimum is macOS 13; older systems, Finder installation/upgrade/removal, Gatekeeper approval, native Dock appearance, full Mac app-to-CLI API lifecycle and physical show hardware remain unverified. Ad-hoc signing does not provide Developer ID certification or notarization. The launcher is sealed under `Contents/Resources/control`; yt-dlp and FFmpeg are not bundled, and Finder's PATH may need separate attention for external tools. Windows/Linux deliveries and this Windows installation remain 0.4.3. See the installation guide for artifact names, receipts and the successful workflow.

### 0.5.0 Source Integration

The reviewed `opencode-audit` interface is integrated with the newer Mac packaging fixes retained. At that milestone the source had persisted pointer/keyboard panel resizing, a silent actual-singer-window preview above/below Host Queue, host-wide song/artist blacklists, curated YouTube discovery and optional read-only LAN lyric screens. Source-less file heart ratings use local database schema 3; exact YouTube/Karaoke Nerds identities retain the authenticated shared MySQL service. At the 0.5.0 milestone native paid-provider playback remained pending. An optional independently written KHost companion bridge implements external search/handoff to a separately installed KHost; authenticated end-to-end use on the owner's target machine remains unverified.

Private muted UI rehearsals cover panel persistence, all layouts keeping the transport visible, preview placement, blacklist save/cancel/removal and local rating saves without a remote writer profile. A separate QA voter passed shared set/repeat/update/clear without changing human votes, credentials or service processes. Initial 0.5.0 core verification passed 857 tests with eight platform/environment skips and zero failures (865 total); type checking passed. A real silent synthetic MP4 played in the actual source app, and the host preview plus two isolated LAN browsers decoded matching singer-window pixels. Stop, display-close, reconnect, port migration and shutdown checks passed. An owner-profile read-only rating IPC check reported readiness/write capability with an empty lookup, left its protected profile hash unchanged and submitted no vote. The installation guide records subsequent complete-suite runs, package receipts and native packaged checks. Source rehearsals do not establish installation, physical audio/display behavior or live-show readiness. Prior 0.4.3/0.4.4 evidence remains version-specific.

### 0.7.0 Search, Show Automation and Display

The current source gives search the main workspace: a persistent sidebar field, one readable result list, common selection/context menus and three-pixel source borders. Source labels match each row's provider border. Filesystem uses purple `#601CE9`, Karaoke Nerds blue `#007bff`, YouTube deep red `#30070d`, and KaraFun pink `#d5167a`. Search-only results retain disabled queue actions. Ctrl/Cmd+F or its assigned shortcut focuses global search from every workspace; extended guidance belongs in brief help/tooltips.

Approved requests auto-stage. Queued-request autoplay defaults on for idle playback after fresh approvals. Automatic advancement defaults on for subsequent completion or confirmed Skip, waiting for the configured gap and ready media without consuming failed turns. Stop/Pause, media/output/display errors and host cancellation fence delayed starts. Launch/restart never starts karaoke. Launch bumper is separately enabled by default, as is between-song music; default output works and fade-in defaults to 1000 ms (500–1700 ms). Gap zero permits a next start without a filler flash.

Desktop queue rows for YouTube, KaraFun and Party Tyme songs being prepared appear muted with their preparation status. If a song is still unready when its turn arrives, the next ready request plays while the waiting request retains its place for reconsideration after that performance. This repeats one song at a time. If no other request is ready, the show waits; a successful preparation can resume an already-armed automatic show. Failed preparation remains visible and can be retried from the queue menu. Pending approvals, singer availability and show policy remain in force.

Desktop Preferences provides automatic playback under Queue Management and the 0–300 second Pause Interval under Audio Controls.

One persistent hidden singer renderer supplies the actual preview and audio. Close hides that window; capture stays hidden and never duplicates a player. Booth name, immediate logo-picker preview, logo size 10–85vw and top/bottom scrolling banners with optional expiry/persistence customize the display. Unless persistence is selected, banner display resets on next launch while saved text remains.

Remembered KaraFun sessions are OS-encrypted where safeStorage is usable, validated on restore and retain their opaque account cache scope. Linux plaintext fallback is rejected. Normal quit preserves the session; explicit sign-out forgets it. Fresh start/resume authorization remains required. Primary completed native lyrics use KaraFun pink. KaraFun's timed count-ins show compact beat dots within the provider cue box. Numeric KaraFun catalog/community recording keys are supported for global ratings without SQL changes; the matching production validator is deployed and verified. Community playback itself remains planned.

**Preferences → Library & Sources** controls individual search sources, including YouTube and Karaoke Nerds, and contains the blacklist and rating profile. Connecting an account enables that source. The Sources cards mark playable KaraFun and Party Tyme accounts with a green check and keep Sign Out beside the disabled Sign In. **Audio → Bumper Music** can exclude bundled bumper tracks and use custom tracks. **Advanced Settings → CLI** links to the built-in guide for `karabooth-cli`, alongside **API** and **External Configuration** topics.

Read-only LAN screens bind concrete trusted private interfaces and loopback. Starting with 0.10.16, Windows keeps the LAN listener closed at launch, even when sharing was previously enabled. Start sharing explicitly in Live Queue. The panel shows the local computer name when it resolves to active private listeners. Numeric links are under **View All URLs**. Windows requires Private classification and unknown or Public results stay loopback-only. The service checks trust every 30 seconds with a 5-second classification bound.

Focused automation/fade/capture/staging tests and isolated muted Electron rehearsals passed hidden preview, default-output launch music, completion/Skip gaps, Stop, paused restart, concurrent Play, Previous and readiness timeout/retry. Windows protected-session persistence passed independent-launch checks. Physical sound, real monitor/device hot-plug, full-song timing, native Linux/macOS provider playback and new platform packages remain separate acceptance gates. Earlier package/planning evidence below remains version-specific.

### 0.7.1 Optional Singer Assignment and Search Focus

Host queueing defaults to no singer assignment: leave **Singer (optional)** empty or select/create a singer. Requests store `singerId: null`; no placeholder Singer is created. The host queue shows **Unassigned**, while singer-display captions omit a missing name. Host/staff may submit unassigned requests; only host may assign/change/clear an eligible request later, including a prepared one without changing its request ID or staged/manual slot. Authenticated remote requests stay bound to their own singer identity.

Each unassigned request has an independent FIFO place in the current eligible fair round, or the next round after its final turn begins. It has no shared singer limit or absence state. Schema 5 transactionally makes performance-history singer IDs nullable while preserving assigned legacy shows/history; older apps refuse it, so back up before upgrade and retain that backup for downgrade. Search uses one outer focus ring, with the inherited inner input glow disabled.

### 0.8.0 KaraFun Vocal Mix

**Experimental:** The compact Vocal Mix popover anchors to its host transport button and shows a 0–100% control for each actual native KaraFun audio stem. Instrumental, backing and lead groups include individual duet/choir channels and provider voice labels when present; unknown channels remain Other Audio. Lead vocals default to 0%, the others to 100%. Master Volume controls their combined output. A mixed stem cannot be separated into additional voices.

Host-only commands validate the current authorized performance and channel ID. Slider changes use 15 ms gain ramps without decoding again, seeking or restarting playback, and work while the singer window is hidden. Pause/seek/Previous retain the current mix. Reset This Song restores defaults; a new performance, Stop or sign-out clears it. Per-song/per-singer saved mix defaults are planned. Source tests and a muted synthetic five-stem desktop rehearsal cover independence, unchanged source count, hidden preview, seek/reset and stale/sign-out rejection. Real-recording listening and physical mixer validation remain open.

## 2. People, interfaces and navigation

Mobile search outside a room uses Karaoke Nerds. A joined room can expose a subscription catalog only when its desktop host verifies the provider account and enables the source. Party Tyme Karaoke uses the host’s current Premium entitlement. KaraFun verifies the subscription plan returned by the authenticated account session and refreshes that proof while connected. Local imported files and other requestable enabled sources are included in the same room catalog. A compatible host and relay negotiate per-source catalog filtering before pagination, while older rooms continue to filter the loaded aggregate page. The desktop host owns playback and request authorization.

The 0.5.0 workspace incorporates the owner-approved interface refresh from `opencode-audit`: compact transport, clearer library and queue headings, sidebar icons/counts, and a sticky Preferences header and footer. Current host notifications sit at the bottom left with compact dismissible status and persistent errors. Routine provider preparation uses informational styling. The integration preserves the newer macOS packaging and configuration fixes. Preview, resizable panels, global artist/song exclusions, filtered YouTube discovery and LAN singer-screen sharing are implemented in source with the specific verification recorded above; a visual refresh alone does not establish packaged or physical-show behavior.

**Available:** the host workspace has Library, Collections and Sources, with Requests, Singers and Remote Sessions grouped at the bottom as Host Workspace. It has persistent playback controls, a singer rotation or FIFO request queue, search, settings and a separate singer display. Sources groups KaraFun, Karaoke Nerds, YouTube and other service setup. KaraFun and Party Tyme consumer playback are experimental. The singer browser is an opt-in local-network page with its own limited view and guest actions. The mobile singer app has four tabs. Rooms becomes Queue after joining, followed by Playlists, Account, and Search. The Booth mark opens the profile outside a room or quick actions in a room. Search mixes enabled catalogs and shows available recording metadata in the song sheet. A compatible desktop host accepts optional per-request key and speed from that sheet for supported recordings. The iOS, Android, and web builds share the singer interface. Native signing, distribution and physical-device acceptance remain separate gates.

**Available:** KaraBooth opens with the Signature Band splash on desktop. The horizontal mark and title sit above a footer with the publisher credit and website. The question-mark control explains free use and the MPL 2.0 license for the original code. The splash applies the saved Day or Night appearance before showing and follows the operating system in System mode. The website opens in the system browser. The host workspace replaces the splash once it has painted and loaded preferences. Escape dismisses the license help, then quits while the workspace loads. If startup takes longer than expected, the splash shows a Quit option.

**Native menus in 0.10.9.** File includes Import Video, Import Folder, CD+G/LRC/ZIP import, backup and restore. Edit includes Find Song and Preferences. View offers Appearance, Choose Accent Color, Font and Layout. Playback uses the existing transport and seek controls. Window has independent host and singer display fullscreen actions. F11 controls the host by default, and F or Shift+F controls the active singer window. Help opens the offline documentation or Keyboard Shortcuts. The documentation browser links only to guides bundled from the repository’s Markdown.

**Available:** the opt-in Remote Host Controller offers a private HTTPS browser view with its own local username and password, the current song, upcoming queue, request moderation, and basic playback. It uses the desktop host’s existing show authority. Show → Private-Network Controller and the local controller CLI can open Preferences or copy and open an active link. Password entry and reveal stay in Preferences. The minimum is four characters. A previously saved verifier alone cannot be revealed. **Planned:** hosted remote access, delegated staff queue workspace, expanded singer web and native clients, and account/billing screens. A KJ remote emphasizes transport, while queue staff moderate and organize future turns without playback or output controls. The singer experience provides discovery, own requests and a safe public view of the show. A singer display is presentation-only and never exposes host controls, private notes, file paths or account information. Native clients are not assumed to inherit browser security properties; their authentication, certificate handling, secure storage, background behavior and reconnection require separate testing.

### Selected Desktop Identity

On 13 November 2026 the owner selected the supplied orange/pink/navy vintage microphone and open play outline, called Microphone Play in the asset manifest (`mic-play`). This supersedes Velvet Script. The installed application icon has **no visible lettering**. Full horizontal and stacked logos read **TPV / KARAOKE BOOTH**, correcting the extra E in the reference. The reference and previous master set are retained as provenance/history. Self-contained SVG masters produce light/dark icons, ICO, ICNS, Linux PNGs, favicon/mobile assets and assisted-installer header/sidebar bitmaps. The default installed icon uses the reference navy mark on a white rounded tile; the dark edition adds a contrast keyline. The host header uses the matching full logo. Actual installation and native platform verification are recorded separately from asset export; an ICNS file is not a Mac build.

### Visual and interaction principles

Use The Proper Volume branding, Nunito Sans and the Avenir Next, Avenir and Novecento Sans fallback stack. Night, Day and Follow system appearances share the same controls. The palette opens Appearance; View and Preferences offer blue/pink/purple accents. Night uses background `#090E18`, panel `#101724`, text `#F4F2E9`, accents `#0EB7FF` / `#FF92BF` / `#C7ADFF`; Day uses `#FDFEF8`, `#F3F2E9`, `#1C1A18`, accents `#1765A6` / `#A91E5C` / `#5B35AA`. Source videos/CDG keep their original colors; native TPV-rendered KaraFun uses pink `#d5167a` for the primary completed lyric rather than pale green.

Use clear status words alongside color, strong headings, visible keyboard focus and accessible names. Primary touch targets should be at least 44 by 44 CSS pixels; phone transport should target 48 pixels. Keep critical transport visible when browsing a long library. Icons reveal immediate, prominent tooltip labels; where an action has a configured shortcut, show that shortcut in the hint. Modal actions keep the user's work and return focus appropriately. Provide keyboard and touch alternatives to drag and drop. Full accessibility, contrast, reduced-motion and screen-reader verification remain planned.

## 3. Host workspace and settings

**Available:** KaraBooth asks for a DJ or brand name and host handle on a new desktop profile. The handle suggests a temporary URL slug. Relay availability is checked at room start. The host sidebar centers the Live Queue QR code between its two menu groups. The code uses TPV dark purple in Day and the desktop window color in Night, on a #FFFFF3 field. Click it to open its destination. Right-click or use Show → Live Queue to copy the URL or QR image, change QR visibility, or stop Live Queue. The same code appears at the bottom left of the singer display during an active room, including during playback. View zoom persists across desktop launches and reflows the host workspace without clipping its playback controls. Configuration transfer includes application preferences, shortcuts and local library metadata and paths. Session snapshots contain the durable show. The local diagnostic log stores fixed event codes. Remote crash and analytics collection is planned and needs explicit consent and a separate privacy-reviewed receiver.

**Available in 0.10.24:** Preferences opens collapsed, with single-section expansion and optional multi-section expansion using Alt or Option. Search sources are grouped with an optional unchecked control for catalog-only results in the library. Caching & Filesystem controls persistent versus temporary storage for new remote preparations. Licensed playback remains account-authorized. Singer branding supports all four corners and a placement preview. Zen is the sole built-in bumper. Updated installations missing a host handle also open the host setup screen.

**Live Queue:** Click the satellite-dish icon in the desktop toolbar to toggle Live Queue with the saved code. The icon glows green while Live Queue is active. Press Escape in the focused fullscreen singer window to exit fullscreen. To use a different code, open **Live Queue**, enter the code and select **Start Session**. KaraBooth remembers the last successful code across launches and waits for the host to open Live Queue. Until the first successful start it suggests the host handle. Share the join link with **Copy Link** or the sidebar QR context menu. The host keyboard shortcut and the CLI offer the same actions. Run `karabooth-cli room start` to open it, or use the `room stop` or `room toggle` subcommand. The CLI requires the enabled owner-only Local API. A private device key preserves ownership of an unexpired code across app restarts when the relay supports it. Account and host credentials stay private, and a singer confirms admission from the public join page.

**Advanced Queue Options:** The global desktop preferences `autoEnableLiveQueue` and `smartLiveQueueRecovery` default off and are available in Preferences, Live Queue and the closed CLI settings interface. Auto-enable opens at launch only with a durable prior-active intent. Recovery alone offers an explicit Resume; both settings together attempt recovery at launch. A compatible relay acknowledges a private owner/device/room-bound recovery capability and holds the same room and guest generation for at most 15 minutes after authenticated host contact, bounded by its hard lease. Recovering the exact local show and relay scope preserves admitted singer identities and durable command receipts, issues fresh process sessions, and fences the prior host attachment. It never replays delivered mutations or starts playback, screen sharing or session-only co-host privileges. Expiry, revocation, relay restart and missing or mismatched private state fail closed. Older relays retain fresh-session behavior without a continuity claim. Explicit Stop/End Session/End Show durably invalidate startup and recovery intent before cleanup; restore and configuration import invalidate it too. Recovery credentials stay outside settings, portable show exports, CLI and guest status.

**Host naming:** Preferences and the authenticated CLI edit the DJ/brand name and Host Handle. The display name is nonunique across computers. An explicit handle edit selects the next suggested room code unless the caller supplies a different room code in the same patch; an active room keeps its current address. Account usernames and host credentials remain separate. A compatible relay can release an inactive unused reservation only for its authenticated owner and exact expected slug, room and generation. Active rooms and eligible recovery are protected; old-open tombstones prevent stale resurrection. An uncertain release is not a confirmed rename or availability claim.

**DJ Direct Alerts:** Open the overlapping message bubbles in the desktop toolbar to send an alert to all joined singers or to a selected admitted singer. Messages appear in compatible singers' private Notifications center. Signed-in singers who have explicitly enabled DJ background alerts can also receive a generic native push when the optional provider service is configured. A saved-alert receipt confirms the host stored the message for its intended room recipients. Broadcasts include the current admitted singers in the originally selected room generations at each room’s first successful save. A retry addresses only rooms without confirmed receipts.

**Host recording details:** Interactive titles across the workspace open the exact saved or catalog recording and its existing actions. The display uses durable version IDs or canonical catalog identity. Historical records without a saved version show read-only details. Keyboard dismissal restores focus to the invoking title when it is still present.

**Song Library views:** The result list starts empty. Selecting one or more sources saves that filter in preferences and shows saved tracks from those sources on later launches. With no filter, typing searches all enabled providers and uses YouTube as a fallback. Internet discovery requires a search term. The result header has a caret and a right-click columns menu with Restore Defaults. Each column cycles ascending, descending and import order. Sort can order imported media by filename even when the Filename column is hidden. The default columns are Name/Title, Artist, Duration, Source, DJ Code, Brand and Date Added. Format, BPM, Key, Track Number and captured custom fields are optional columns. Format classifies original imports and online recordings independently of playback caches. It shows Unknown when the saved record lacks enough evidence. The TPVKIT cell opens KaraStudio downloads. Imported tracks use **Filesystem** in Source. YouTube shows the channel when available and strips recognized production labels from inferred artist/title. Dates use provider publication/catalog dates or local file creation dates when known. Local media details are read in bounded background batches. A sort on local media metadata reads the matching files before applying the complete order. Unknown field values remain blank and sort last. Click an artist, DJ Code or Brand to browse related recordings. Same-brand browsing pages exact creator matches from Karaoke Nerds. Use the Reset icon to clear the search and filters. The library manager lists imported files and folders. Review Missing Files appears when the scan finds unavailable media.

**Available:** global sidebar search stays visible in every host workspace and focuses via the assigned shortcut. One dominant readable result list combines local, Karaoke Nerds, curated YouTube, connected KaraFun and public-service metadata. KaraFun results, saved or newly discovered, are hidden while signed out; account state fences pending replies and public catalog calls. Generic YouTube results, including cached recordings, are the last priority under every sort and hide artist/title matches available from another visible source. Fresh YouTube discoveries also defer to a saved YouTube recording. This is display-only song matching: exact provider recording IDs, saved metadata and ratings remain separate; unknown artists and meaningful live/remix qualifiers do not collapse. A provider label and 3px source border identify each row; Party Tyme uses yellow `#FACC15`. Selection, double-click/Enter and right-click use a common flow; source capabilities disable unsupported operations. Add to Queue leaves the singer optional, or selects/creates one, and commits a request without directly starting a new show. The host context menu offers playback, queue, playlist, related artist or brand, metadata and file/relink actions where supported. Play Song Now can prepare a fresh verified provider result. For longer preparations or an active performance, the host explicitly clicks Play Song Now when the new recording is ready. Manage blacklist rules in Preferences. Queue rows are selectable; Delete protects active playback. Transport/volume remain visible; extended explanation moves to concise help/tooltips.

**Party Tyme discovery:** If an authenticated consumer multiword search succeeds with no results, the app makes one bounded one-word retry and keeps only recordings matching every normalized search word across artist and title. Errors and cancellation are not retried as empty results. A tested account returned no Coldplay matches; this does not establish global catalog availability. Party Tyme result rows use yellow `#FACC15`.

**Available in 0.10.3:** Sources → Show in Search has separate switches for Imported / Local, Karaoke Nerds, YouTube, KaraFun, Party Tyme, Sunfly and Stingray. All default on, including for older settings files. Disabling a source suppresses its new host discovery and its saved recordings in the host and remote singer catalogs; stale guest requests for it are rejected. Existing queued, staged and playing songs, downloads and account sessions are preserved. A singer page can show a cached row until its next 15-second refresh; the authority rejects new requests for a disabled source immediately. Disabling YouTube does not disable Karaoke Nerds downloads. Older saved unbranded Karaoke Nerds records lack an origin marker and may appear as YouTube; newly added unbranded Karaoke Nerds tracks retain their origin. Existing YouTube identities are not silently reclassified when reused.

**Account Songbook** displays the signed-in account’s playlists and starred songs. Add to Playlist and pinned destinations support batch saves to this show, active singers’ playlists and Favorites, and authenticated account playlists. New playlists can be created inline. Account writes use the confirmed owner, expected revision and an operation ID. Conflicts require refresh. Show saves and exports exclude the account document. Exact provider IDs, active room references and account-scoped desktop show references select recordings under the current show and media policy. Verified catalog matches can supply saved Karaoke Nerds recordings. Other entries open a title search for explicit selection. Credentials stay in the main process with optional OS-encrypted persistence. Local paths and media fingerprints stay private. Other Songbook editing remains available on mobile.

**Desktop workspace.** The Library landing page offers source, folder, playlist, genre and collection links. Host-only refresh rescans locally selected folders and reapplies metadata templates. Back and Forward restore navigation without repeating operations. Pinned playlists accept range drops. Shared recording rows support selection and actions in Collections, including artist, queue and performance views. The playlist picker supports new, local, singer and authenticated account destinations. The separate audio stems use human-readable labels in Audio Levels. TPV Kit playback fills four lyric positions when cues permit.

**Latest Tracks:** a provider-grouped view in Collections and a New badge in Song Library use a configurable 30-calendar-day default. Dated imports preserve their release, original creation or import date. Provider dates come from saved metadata, available local catalog snapshots and search results encountered during browsing. Completing a song or adding it to a playlist hides the badge. Visible local tracks remain first, ordered by import batch and then file modification time. See [Latest Tracks](host-workspace.md#latest-tracks).

**Available:** Preferences has nine collapsible categories: Appearance, Library & Sources, Queue & Rooms, Audio, Displays, Integrations, Keyboard Shortcuts, Updates & Support, and Advanced Settings. Search by keyword or phrase. Filtering opens matching topics and preserves unsaved values. Clearing the search restores the prior category view. Library & Sources includes the metadata, provider, download/cache, blacklist and rating controls. The video-download settings select a cache directory and a managed Stable or Nightly yt-dlp build, with an option to use a custom executable. Approved queued YouTube recordings dispatch a serial permanent download to this folder; adding a metadata-only library entry does not start a download; optional brand and artist preferences run background cache batches. The cache settings report the size and count of managed videos. Disabling the background batch prompts the host to keep, review or move eligible Karaoke Nerds files to the system Trash. Booth checks ownership and references immediately before moving files. Unresolved temporary work is preserved and its folder can be opened while unrelated downloads continue. Workspace layouts include Standard, Wider singer rotation and Wide song library. Window → Panels individually toggles the sidebar, library workspace, queue, singer preview and playback controls. Panel visibility and sizes persist, and Reset Visible Panels shows all five without resizing. Choose Visible Panels opens an editor that stays open across multiple changes. Named views capture the layout, visibility, sizes and preview placement, and appear in the Appearance workspace layout selector. Find Song reveals the sidebar and library when needed. Preferences use validated `settings.json`; a link reveals it in the file manager and shows the full path in a tooltip. Missing known fields get defaults; unknown or invalid fields are rejected. A separate `keybindings.json` lists the registered application, playback, display, library, appearance, layout and queue actions. The wide Keyboard Shortcuts preferences section supports multiple bindings, keyboard capture, conflict detection, unassigned actions, immediate saved reset and a link to edit the JSON. Defaults include Ctrl/Cmd+F search, Spacebar Play/Pause, Ctrl/Cmd/Alt+Comma preferences, Ctrl/Cmd+Slash or F1 Keyboard Shortcuts, F/Shift+F player-only fullscreen, and queue-only Delete. Settings sections reopen on repeated navigation without discarding other draft values. Bare printable custom shortcuts do not steal text entry. The executable launcher flags `--settings` and `--keybindings` target the active instance or launch a stopped instance at that section. Preferences saves and volume/menu changes use validated partial patches merged against the latest serialized authority settings.

Preferences uses compact selectors and action rows that wrap as needed. Help beside the related control is available on hover and keyboard focus. Live connection, preparation and update messages remain visible.

**My Sources:** View → My Sources opens the Sources workspace. KaraFun and Party Tyme report sign-in and subscription separately. A connected, enabled commercial source with verified inactive entitlement shows a red nonblocking notice with its official plans page and a disconnect action. Connected accounts can recheck their plan from Sources. Ambiguous or failed checks show an unverified subscription. The local `providers status` operation projects the same subscription evidence without triggering a network check. Dropbox uses browser authorization to choose a cloud folder. Google Drive for desktop on Windows and macOS indexes MP4 names through nested shared-folder shortcuts on the mounted Drive. FTP, explicit FTPS and SFTP index a remote folder recursively and download videos to a bounded local cache for playback. Credentials stay in the system credential store. For host-owned library recordings with matching artist, title and DJ code, the highest track number is the only result for new searches and requests. Existing history, accepted queue entries and playlist references keep their recorded version.

**Service catalogs:** Sources shows account setup for KaraFun and Party Tyme Premium. Song Library uses those services when their accounts are ready for playback. Settings and filters expose sources that support playback. Older metadata-only settings remain readable for compatibility, and diagnostics stay outside the search workspace. The search shortcut focuses Preferences when that dialog is open. The desktop splash fades after five seconds, including while hovered.

**Planned:** complete settings coverage, migrations and helpful error recovery; layout variants including a genuinely compact single-screen show; complete shortcut coverage for remaining specialized actions; and a global action/command interface. Appearance changes must not interrupt a show. Confirm skip and other show-interrupting actions; routine pause, volume and valid queue edits should not require repeated confirmation. Undo of eligible queue edits is a proposed feature, with any expiry and conflict behavior to be specified.

**Font in 0.10.9.** Preferences → Appearance and the View menu offer Booth Default, System Sans, Serif and Monospace. The saved choice applies to the host and the native singer display or preview, including lyrics rendered by Booth. Artwork and lyrics embedded in imported videos retain their original appearance.

**Available in 0.7.0 source:** one persistent hidden singer renderer provides karaoke/bumper audio and silent JPEG preview, even before the singer window is shown. Closing it hides the same renderer. Capture uses stayHidden/stayAwake and background painting, never a second player. Preview may sit above/below Host Queue or be hidden. Sidebar/library, library/queue and preview/queue separators accept dragging, focused arrows/Shift steps and reset; saved dimensions survive viewport clamps. Combined results scroll while transport stays visible.

**End Show:** Show → Manage Show → End Show opens an explicit confirmation. The desktop commits a single operation that clears unfinished requests and offers, stops playback, and invalidates the previous host epoch. It stops bumper music, closes LAN and Internet guest access and network singer screens, and stops the private controller. Library, singers, and history are retained. The authenticated CLI uses the same operation with `show end --confirm` and both queue and playback control enabled. The desktop and `show status` report any unconfirmed network cleanup.

**Between Songs:** Show → Between Songs exposes the saved Queue Display countdown and bumper resume controls from Preferences. The countdown is on by default. The bumper resume setting is off by default.

## 4. Library, import and metadata

**Available:** import local MP4 files or recursively scan a selected folder. Hashing runs in a worker; the host sees progress and paged per-file outcomes and can cancel without losing songs already committed. Results are kept in memory until the next import or app exit. Duplicate contents are detected using SHA-256; source files stay in place. Unreadable or changed files are reported. Actual large-library, network-drive, Dropbox and codec performance require testing. Changed-file errors now receive at most two new complete fingerprint checks after short cancellation-aware waits; other errors are not retried. The real 237-MP4 Dropbox folder first reproduced all-file changed errors, then imported successfully. Final packaged 0.3 imported and persisted all 237 files into a disposable library with zero failures and two non-MP4 files skipped. A separate test injected a changed error on every file before a successful full rehash. Original media and the real show database were unchanged; the exact underlying transient metadata cause is not proven.

**Dropbox cloud folders:** Under My Sources, KaraBooth can connect directly to Dropbox with read-only browser authorization using PKCE and a built-in public App key. KaraBooth indexes the MP4 filenames in one selected cloud folder and its subfolders. Mounted shared folders in the connected account can be selected. The separate Dropbox source appears in library and joined-room search when available. Folder scans retrieve metadata only. At playback KaraBooth checks the file is still within the selected folder, downloads the selected revision, and verifies its length and Dropbox content hash before handing a temporary file to the singer display. Refresh keeps version IDs and local edits. Offline media can be imported through Filesystem. Account credentials stay in OS-encrypted storage on the host. [Host setup](host-workspace.md#dropbox-cloud-folders)

**Previously imported Dropbox filesystem tracks:** KaraBooth retains saved paths, private filesystem snapshots and recording identities. The first playback preparation verifies the snapshot and binds the exact SHA-256. Later playback checks that hash. Background metadata reads and a restored paused show leave the file alone.

**Available:** host search covers title, artist, filename basename, DJ code and track number, with sort and metadata/rating filters. Filenames are supplied only to the host. Play or Resume can verify a revised local MP4 at the saved path, replace its fingerprint, and retain the recording ID and queue turn. The verified file is checked again before the update and media serving. Revised footage resets the content rating and must qualify under the show policy. A changed file at a different path still needs deliberate relink confirmation. An unchanged ordinary resume uses a quick identity check, with a full recheck after an observed change or restart.

**Host tags and notes:** Edit Metadata on a Filesystem song accepts multiple keywords or phrases and multiline private notes. Host library search matches tags. The exact Tag filter limits the view to Filesystem and pauses online search. Notes remain visible in the host editor. Both fields persist through relinking, restart, host configuration transfer and show backup. Guest and mobile catalog searches use their existing public song fields.

The host can remove a local song, select a folder to remove its indexed descendants, or select a missing song’s saved parent folder in Review Missing Files. Removal withdraws source entries from the library without deleting bytes, and retains version IDs for past requests and history. Pending, queued or active requests block removal of that selection. Playlist rows whose recordings were removed are hidden.

New converted lyric pairs record the original selected file privately in SQLite. Folder removal matches the recorded original location as well as the converted asset. The host renderer receives the original basename for filename sorting. Historical conversions without an origin can be removed by row.

One **Import Songs** action routes files or a recursive folder scan through the existing video hash and karaoke pair conversion paths. Explicitly selected audio files use same-name lyrics. Folder scans discover pairs from their lyric files and ZIPs independently. The batch shows per-item outcomes and supports cancellation after any saved items.

**Available:** configurable filename and folder templates are tried in order. They accept the library's built-in field captions and custom placeholders. For `PVOL-0123 - Jank Wagoons - Soggy Fries.mp4`, `${DJ Code}-${Track Number} - ${Artist} - ${Track Name}` captures `PVOL`, `0123`, **Jank Wagoons**, and **Soggy Fries**. Custom values are stored on each local recording, discoverable and sortable in the host column picker, and included in configuration export. A review applies approved proposals against current saved data. Unknown fields and metadata ambiguity are handled by the template parser and review workflow. Source and filename columns continue to represent the source and basename. See [filename templates](metadata-templates.md).

**Duet discovery:** The Song Library badges confirmed duets in the title cell and offers **Filter → Duets** for saved recordings and current KaraFun search results. Authenticated KaraFun metadata takes precedence, with a bounded lookup in the official public CSV by exact catalog ID for missing flags. A saved host choice takes priority. Unknown flags are excluded from the duet filter. A new native recording preserves the provider flag when saved or queued. Performance assignments can contain multiple singers independently of recording metadata.

The **Artist** and **Brand** links and song context menu start an exact artist or brand browse with the song search cleared. A new browse opens across enabled sources and clears transient tag and song filters. Narrow the browse using the source picker or type a new search to return to the saved source choice. Brand browsing includes saved recordings and paged exact Karaoke Nerds matches when a creator code is available.

**Brand display:** DJ Code presents a prefix only. The default Brand column shows the friendly name using the bundled versioned mapping. The optional Track Number column shows the recording number. Catalog Number shows the full prefix and number for local media and official KaraFun tracks, and the latter can be found by typing their full code. The mapping includes `PVOL` for The Proper Volume and `KV` for Karaoke Version, displayed as KaraFun. Provider playback identities and verified Karaoke Nerds slugs remain separate. The [brand catalog](karaoke-brands.md) includes a shared MySQL seed path for web integrations.

**Verified recording revisions:** Desktop library discovery hides an older revision when a visible and available newer revision from the same verified recording group is present. These groups require verified catalog numbers and arrangement equivalence. Both saved identities remain available to existing playlists and requests. Different arrangements and unknown relationships stay separate.

**Planned:** source selection and precedence across embedded tags, filename/path patterns and manual overrides; safe preview, rescan and batch review; alias indexing; broader verified revision coverage; source confidence and provenance; folder watch and duplicate review; and optional regular-expression parsing if a validated design is chosen. Template priority and ambiguous matches must be clear; no silent guess may overwrite an existing host correction.

**Confirmed requirement, not implemented:** each metadata edit lets the host choose whether to also write supported embedded file tags. The default is local-only. Import, rescan and ordinary edits never silently change media or filenames. If an explicitly requested write is unsupported or fails, preserve the local edit and clearly report the file outcome. A safe implementation needs source-change checks, format support, backup/recovery, updating the whole-file fingerprint and tests for interruption, permissions and conflicting tags. See the metadata write-back design in the repository.

**Available:** Import CD+G / LRC / ZIP accepts a same-name MP3/CDG pair or a ZIP with exactly one pair. CD+G songs are linked at import, a ZIP from its index alone, then checked in full at Play. They play directly from the original files without FFmpeg, conversion or a managed copy. The graphics are drawn live from the audio clock. A song whose files are damaged or changed since import is refused at Play until relinked. The job has progress and cancellation, path/symlink checks and explicit ambiguity errors. LRC pairs are still converted to a managed H.264/AAC MP4. The default backdrop, from 0.3.1, is the owner-selected `TPV-Karaoke-Backdrop-Video (Version 3).mp4`, bundled as a smaller, silent, full-duration 1080p playback copy. It loops behind the original CDG lyric colors; only the paired MP3 supplies audio. Preferences → Singer Display → Lyric Backdrop offers TPV Animated Backdrop (Version 3), Solid Background, or a custom local MP4. CD+G songs use the choice in effect when they play. CD+G Smoothing sets how their 300 × 216 graphics are enlarged: None (Original Pixels), Smooth, the default, or xBR, which takes more processing. It applies at once to a playing song. LRC captures it at import. Songs converted by an earlier version retain their picture. Regular video songs retain their own picture. Converted videos use normal playback and require separate media backup. FFmpeg packaging, real-producer synchronization and other Player 2 formats still need evaluation. An extension alone does not prove a codec is playable; publish an evidenced codec matrix per supported platform.

**Available in 0.10.3:** Singer-room search asks the authenticated host authority to search its complete saved, policy- and source-filtered library before paging. Search remains active through refreshes, and outdated responses are ignored. The public relay supports this search when the host is also updated. In the host workspace, singer actions and availability controls live in the singer context menu. Confirmed removal archives the singer and revokes their room access while preserving history, playlists and points. Active or queued participation blocks removal. Singer playlists are browsable in a visible list searchable by playlist or singer name, with an expandable creation form.

**Internet singer screen in 0.10.3:** While an internet session is active, the host can start a visual-only singer-screen share. The complete link includes a viewing code after `#`. The relay keeps its digest and checks the room generation. The dedicated viewer origin is `https://booth.thepropervolume.com/<room>/screen`. The packaged desktop client also supports its existing queue-origin links. Stopping or expiring the stream blocks later frame reads. A viewer may retain an image that has already arrived. Audio plays at the venue. The public synthetic test verified authenticated frame delivery and revocation.

**KaraFun sign-in recovery in 0.10.4:** Temporary service or secure-storage errors preserve the encrypted saved session. **Retry Saved Sign-In** checks it without opening a login window. Cancelling a new login leaves the old session available. Explicit sign-out and confirmed provider expiry still revoke the saved session.

**Filename metadata review.** In Preferences → Library & Sources → Imported Song Metadata, the host can save filename templates and the fallback format independently of other preferences. The host can then preview changes to existing metadata, review the saved and extracted values, and apply changes to the selected songs. Songs changed since preview are skipped, successes and failures are reported, and file tags are not modified. The app cannot reliably identify every older manual edit, so the host must review suggestions before applying them.

**Embedded-tag preview in 0.10.8.** Edit Song Details checks one original local MP4 against its imported fingerprint, then reads the effective artist and title with installed FFprobe. The host can copy either value into the local edit and save it. This flow reads the original file without modifying it. Import precedence and optional file-tag write-back remain planned.

**0.10.4 source in development:** Before upgrading an existing older show database, the desktop creates and validates a standalone snapshot in `show-upgrade-backups` beside the app-data show database. A reserved SQLite writer transaction prevents concurrent writes while the snapshot includes committed WAL data. Backup or validation failure stops the migration and reports recovery guidance; a fresh database does not need an upgrade backup. This adds no new schema version and does not implement an in-app restore. Backups exclude external media, settings and other files; platform installation and interrupted-upgrade tests remain separate. On Windows the backup inherits its parent directory's access controls.

**Current session files:** KaraBooth commits show changes to the current profile and automatically reopens the show after launch. Save Session As creates a standalone SQLite snapshot with the `.json.pbj` extension. The desktop associates `.pbj` with KaraBooth. Opening one prompts to review and restore the show through the same validation, backup and restart flow as Load Session. Earlier `.sqlite` backups remain supported through Load Session.

**Restore in 0.10.6:** File → Restore Show Backup verifies a private copy of the selected database and shows the singer, song and request counts before asking for confirmation. After active tasks drain, Booth saves the current committed show in `show-restore-backups`, closes its writer and installs the checked backup. Booth restarts silently and an interrupted performance stays paused until Play. The restore shuts down guest sessions. Media and preferences stay in place, so the restored library may still need file relinking.

**Media review in 0.10.6:** Song Library → Review Missing Files checks saved locations for local songs the current show can use. It reports missing, unavailable and invalid files by song and filename. Use Check Again to rescan or choose Relink File to locate an identical copy. The review uses file metadata. Relinking separately checks the original fingerprint before changing the saved location.

**Playback recovery in 0.10.6:** Booth keeps the request and last saved position when a file disappears, access fails, or a decoder stops. The host can check the file or device and press Play to retry with a fresh decoder. When the codec is incompatible, import a compatible copy and change the queued recording. The muted Windows rehearsal verified both recovery paths.

The host queue shows approximate waits only during valid, actively playing, automatically advancing playback. Each estimate adds the current recording's remaining time, the configured between-song gap and four minutes plus a gap for each preceding ready queued song; values round up to a minute. Estimates stop at an unready singer or song and remain unavailable for later rows, paused/stopped playback, disabled automatic advance, or invalid/stale/seeking timing. They assume playable local files and uninterrupted playback; real durations and interruptions can change them. Actual show-hardware validation remains open.

**Tempo and key discovery:** the [playback design](tempo-key-design.md) covers independent adjustments, per-performance state and source-specific verification.

## 5. Requests, rotation and singer fairness

For an uncached Karaoke Nerds recording with a verified full producer catalog number from a recent catalog lookup, a request can resolve to a single available imported video with that exact number and matching artist and title. Resolve before saving the request, preserve the original request identity on retries, and apply source visibility and show policy to both recordings. Keep an available remote download or the ordinary remote preparation path whenever eligibility or identity is uncertain.

### Applause, show points and shared photos

**Experimental, implemented in the current source:** Hosts can enable applause in Audio Controls and singer points in Queue Management; both default to on. Applause Volume defaults to 75%. A setting of 65% matches the previous output at the same global volume, and the global mute still applies. The host's applause button has no credit limit. Six owner-supplied applause recordings, approximately 4 to 11.2 seconds long, cycle in order and mix with playback; each plays for its full duration, and up to three can play at once. Singer participants begin with three applause credits and gain one after completing a song, up to five. Singers cannot applaud their own performance. A failed playback does not spend a credit. The host and authenticated room singers can trigger applause; output routing and sound levels still need physical-device rehearsal.

**Desktop applause cue:** After audio starts and the host authority commits the applause receipt, the singer screen shows a single badge for about 2.4 seconds. Another accepted clap refreshes the badge. Reduce Motion keeps the badge static. The ordinary singer-screen capture carries the cue to the host preview and enabled mirrors. Cue delivery is independent of audio playback and score persistence.

Points are show-scoped. For each performance, the first three applauses give each performer 10, 15 and 25 points, then 5 each; each different applauder after the first adds 5. If all eligible participating singers present at the start applaud at least once, each performer gets another 50 immediately; performers are excluded, the host is not required, and there must be at least one eligible listener. The four distinct applauders example awards 70 points before the optional all-participants bonus. A singer applauding another person's performance earns 8, then 4, then 2 points for their first three applauses of that performance. Applause outside active playback uses a credit but earns no performance points.

Queueing an assigned song earns 12 points, plus 6 if nobody else completed that song during this show and 18 if host history shows it has never been queued or sung; unknown history does not earn the 18-point bonus. A duet or group performance earns each assigned performer 14 more points once per request. The host can mark a song as a duet in metadata. A singer's accepted missing-song suggestion earns 10 points, and a photo accepted for display earns 24. No points are awarded when points are disabled. Assigned singers, track identity and stored history determine the applicable bonuses; an unassigned request does not have a singer to score until assigned.

Authenticated singers can send a JPEG or PNG to the desktop host. The host reviews the private preview in **Live Queue → Photos** and chooses whether to show it. The host can save a preference that lets compatible guests choose to cast directly to an open singer display. Review is enabled by default and the preference persists across shows and launches. Changing the setting keeps existing pending previews in review. Every pending preview has a dismissible host alert that opens Photos. Booth shows a cast photo for about ten seconds. Enabled preview and screen mirrors can capture it. The score is recorded after the renderer acknowledges decoding and adding the image. SQLite keeps the points and receipt, including a digest. The photo stays in memory. The [desktop room media and moderation contract](desktop-room-media.md) describes the review and expiry rules.

Compatible singer clients can report a room member, a song offer they can see, or a recent cast photo confirmed by the display. The host derives the reporter from the admitted session and verifies the target in that room. Reports contain a reason and reference, are stored in the desktop show's private database, and can be resolved by the authorized host. The host sees the **Reports** tab in Live Queue only when that show has at least one report, including a resolved report. The report stores no copy of the cast photo. Retrying the same command returns the original receipt. Portable session exports omit moderation records.

Current singer clients require explicit acceptance of the [Room Rules](https://thepropervolume.com/room-rules/) before joining. The mobile join form reuses an agreement to the current version on the same device for the same signed-in account or guest name. Shared-device mode asks each time. A compatible desktop host records the rules version and acceptance time privately for the admitted singer. It requires acceptance before song requests, directed offers, song suggestions, and photo submissions. Guests can still browse, report and block while they have an outstanding rules prompt.

A blocked pair cannot send each other song offers, duet invitations or challenges, or accept or claim offers from each other in that room. Compatible hosts and clients negotiate a separate invitation operation so legacy clients cannot accidentally accept a duet as a solo request. A duet forms a single request for the consenting pair, while an accepted challenge forms a solo request for the recipient; declines close privately. The host enforces the block at the command boundary as well as filtering the offer list. Singers can unblock their own blocks from Room Safety. Accepted turns and the shared singer screen are unaffected. Blocks apply to the current room and reports reach the host's local inbox for both LAN and internet rooms.

**Available:** a host can leave the singer empty, add or select a singer, submit a song and remove eligible requests. Host/staff queue commands may use null; only host may assign or clear an eligible request. Null requests create no Singer and do not acquire remote ownership. New requests are automatically approved by default; switching to host moderation affects new requests and does not silently approve existing pending ones. In Requests the host can accept or reject pending requests and view recent terminal request history. The separate missing-song form saves singer, title and optional artist to a local review table; the host may mark it Pending, Reviewing, Fulfilled or Declined. Saving a missing-song request does not add a recording or create a rotation turn.

**Desktop host controls:** **Rename Singer** changes a display name without changing singer identity or past history. **Play Song Now** verifies a saved ready recording before overriding playback. It keeps existing singer turns intact and returns an interrupted request to the queue. Confirmed missing local files are marked in Library and rejected for new desktop queue requests. Start retries a transient file read before prompting the host. Relink is available from the song menu.

**Available in 0.10.4 source:** FIFO and fair singer rotation use the same durable queue. Approved eligible requests can be prepared automatically, including while another performance plays; pending moderation waits for Accept. Preparation does not lock a queued request: the host can edit its track or singer, remove it, or change the queue order before playback starts. The authority selects the new next item without starting a new show. Queue edits and singer hold/return/withdrawal may also occur during background Start checks; an obsolete start is cancelled and the host is asked to review and press Play again. Active performances remain protected. Future limits default to three per singer (0 unlimited, 1–50 configurable); pending/accepted/prepared requests count and playback does not. Lowered limits preserve existing requests. Unassigned requests bypass named-singer limits and absence rules; each receives an independent FIFO fair-round slot rather than sharing a null-singer bucket. Duplicate identities are not proof of unique people.

Authenticated singers may withdraw their own pending or queued request, including a prepared one. A guest cannot change another singer's requests, the room-wide queue, transport or outputs, and an active performance cannot be withdrawn as a queued request. Completed, skipped, removed, rejected and withdrawn records remain in show state; the host view and guest snapshot show a bounded recent subset. Completed and skipped performance history is saved for generations recorded since the history feature was added; it is not backfilled.

**Required queue invariants:** completion or confirmed Skip consumes exactly one turn; pause, failed preparation and stale callbacks consume none. New singers join the remaining current-round tail while a turn remains, otherwise the next round. Host queue edits can change the next prepared item, but preparation alone never starts a new show; an already armed running show may advance when its gap and media are ready. Start verification rechecks the selected recording and account. Stop/Pause intent invalidates delayed playback.

**Available:** the host may drag or move queued requests, promote a waiting request, reset automatic order, and right-click to change a queued track or singer. Request identity is retained for edits; active performances cannot be edited. Manual order persists and new arrivals follow the explicit list; reassignment respects request limits and assigns the recipient’s next free round while retaining a manual slot. **Add to Queue** and **Edit Queued Request** let the host assign up to six singers to a single turn on any supported recording. The turn reserves a common free fair round and counts toward each singer’s request limit. A lineup or recording change fences a pending start. The mobile local host can also queue a group by name. Singer-managed invitations and an actor/reason audit trail remain planned.

**Available:** hosts and authenticated singers can mark a singer away for 1–60 minutes and return early. An away singer can add one future request, and existing requests are kept. The rotation favors available singers and restores eligibility when the timer ends without starting a new show. Any assigned singer can affect eligibility. The public guest page supports withdrawal before playback, including a prepared request. The host can mark a performer away for future scheduling without interrupting their current song. A separate skip-turn action and duplicate same-singer/version handling remain planned.

**Host-only hold in 0.10.7:** In a desktop singer’s Actions menu, choose Hold until returned. Existing requests keep their place while other eligible singers continue through the rotation. A current performance keeps playing. Only the host can return a held singer. Any performer being held pauses eligibility for a queued group. Schema 8 preserves holds through restart and creates a verified schema 7 backup during upgrade.

The desktop host can also permanently delete a local singer record from its Actions menu, including records under **Inactive Singers**. Delete requires confirmation and is blocked by active or queued assignments, including group turns. The local roster, personal playlists, performance history and guest access change in the same durable transaction. In shared history, KaraBooth keeps the other performers. Room safety records, member accounts and account-level co-host grants have their own controls and retention.

**Desktop queue keyboard navigation in 0.10.8.** With focus on a queue row, Up and Down move between requests and Home and End jump to either end.

**Planned:** skip-turn rules, actor/reason audit history, touch controls, own-song ordering without advancing one's turn, per-request key and tempo, private notes, duplicate handling, group invitations, and better wait estimates. A group performance belongs to one lead singer and consumes one turn. Invitees keep their own place. Wait estimates should use ranges where appropriate, recalculate after changes, and stay unavailable during unbounded pauses. Pre-arrival lists do not reserve a turn.

## 6. Playback, audio and singer display

**Available:** approved requests stage automatically. Play/Pause begins the show or pauses/resumes an active performance. Automatic advancement defaults on after natural completion/confirmed Skip and waits for the saved gap and ready media. Stop returns the active request to the queue, cancels delayed advancement and stops interlude music even without active karaoke. Pause retains the active turn and cancels advancement. Failed/missing media stays staged for Retry/Relink. Generation identity and checkpoints survive restart paused. Startup never resumes karaoke. System Default follows operating-system output changes and temporarily replaces a saved device if it disconnects. A successful change preserves playback, and a confirmed routing failure uses a host notice and requires deliberate recovery. Physical routing still needs verification.

**Available:** global volume and explicit/system-default output are supported. First Play reveals the persistent singer window on its saved connected monitor, otherwise the nearest non-host monitor, otherwise the host screen. The host can show/fullscreen it explicitly; Close hides it while preview/audio continue. Singer Display settings include upcoming names, a booth name, PNG/JPEG logo with immediate picker preview and 10–85vw size, plus scrolling top/bottom text with optional ISO expiry. Banner display resets at launch unless persistence is selected; saved text remains. The inter-song gap is 0–300 seconds, default zero; completion/Skip commits its deadline. An already running automatic show advances after that deadline and media readiness; restart remains paused.

**Queue Display:** The Window menu opens an independent, silent audience window with its own display and fullscreen state. Both queue surfaces use an audience projection of the committed rotation. Show **Next up** only for a staged, ready turn and label an unready staged turn **Preparing**. **Count down to the next singer** is on by default. A ready, scheduled turn shows a countdown on the next card during the pause interval, with a progress bar when the gap length is known. Venue content can switch between the approved upcoming rotation and an alphabetical roster of active singers. Optional, show-scoped points and completed-song counts are off by default. Each member of a duet or group keeps their own counts. The primary Singer Display can show the full queue after completion or Skip through a separate Preferences opt-in. Active, paused and recovering playback retain the performance view. Existing singer-screen shares include the primary intermission view and its separate optional totals. [Queue Display guide](playback-controls.md#queue-display)

The singer video is bounded to the full window viewport (maximum 100vh/100vw) with aspect ratio preserved and no vertical scrolling. Landscape, 4:3 and portrait sources use letterboxing/pillarboxing as needed. Branding, caption and next-singer information overlay the viewport instead of adding height. The separate embedded preview uses its own bounded layout and retains visible native controls.

**Bumper music:** launch and between-song bumper default on under **Audio → Bumper Music**. As of 0.10.37, the bundled recordings are **Bumper De Sofá** (default), **Bumper De Televisión**, and **Bumper De Luna**. Upgrading maps the retired Zen selection to Bumper De Sofá. Up to five custom audio files are available. Selecting another track in the preview waits for the old track to stop before switching. The system default output works with the singer window hidden. Fade-in defaults to 1000 ms, configurable 500–1700 ms, and cancels before stop or output loss. The bumper volume and mute are saved independently of karaoke volume. Unmuting restores the chosen bumper volume. Between-song music requires the old generation silence acknowledgement, and karaoke start or resume waits for bumper-stop acknowledgement. A positive gap plays music until the next turn is ready. Zero avoids filler flash. Stop, Pause, errors and output loss cancel delayed karaoke. Resume requires an explicit play action after recovery. When **Resume bumper from last played position** is enabled — off by default, so bumper starts play from the beginning — a bumper interrupted before the next song resumes from its saved position at the next bumper start instead of restarting; the point clears when the track finishes naturally, is removed or loses the automatic selection, and is not kept across restarts. Retired player callbacks cannot affect a new generation. Physical audible routing remains an acceptance gate.

**Available:** KaraStudio v1 `.tpvkit` packages import as Filesystem tracks with an original file link and verified fingerprint, authored title/artist, duration and filename-derived DJ metadata. Queue lookahead prepares verified private individual audio stems via FFmpeg and FFprobe. A generation-bound native player provides synchronized line/word lyrics or CD+G graphics, supported background media, selectable stem mix and native timeline controls. The original kit is retained. Revisions require explicit verified relink. Key and tempo adjustments apply to the mixed stems. Custom font assets and Studio title animations remain unavailable. Malformed or oversized packages fail with actionable recovery and use normal queued-recording failure handling.

**Available:** the bottom timeline shows elapsed/remaining time, supports dragging or keyboard scrubbing and ten-second rewind/forward. The focused workspace and singer player offer Left/Right seeking by ten seconds and Ctrl+Left/Right by sixty seconds when no focused control owns the keys. Operating-system media commands use the same show authority. A hardware Next Track skips the active turn immediately. Seeking preserves play/pause state and saves acknowledged positions. Stale-generation events are rejected. It supports local MP4s, converted CDG, downloaded YouTube videos and the native KaraFun audio clock. Previous restarts the current generation from zero and resumes a paused performance without consuming a turn. Per-range verified file handles reject observed source replacement and pause the same performance with a recovery path. Real-hardware synchronization and recovery remain unverified.

**Available:** the transport's Key & Tempo panel adjusts key from −6 to +6 semitones and pitch-preserving tempo from 75% to 125% in 1% increments for every playable source including native stems and Party Tyme. Add to Queue overrides either saved value for a single turn. The singer renderer confirms both adjustments for the current performance generation. Reset changes only the current performance. The host may save either confirmed adjustment for the exact recording or for one assigned singer and recording on that installation. A singer-specific value supersedes a recording default. See [playback controls](playback-controls.md#key--tempo).

**Planned:** physical recovery verification, mixing for other compatible sources, richer intermission scheduling and richer output presets. Fade-in and fade-out are implemented: fade-in defaults to 1000 ms (500–1700 ms) and fade-out to 1000 ms (0–1700 ms, where zero stops instantly); the older proposed 1.5-second in/1.0-second out values are historical candidates, not current defaults. Never overlap audible karaoke streams or start filler merely because a performance is paused. Source MP4/CDG text is not restyled by native KaraFun colors.

**LRC in 0.10.6:** File → Import CD+G / LRC / ZIP pairs a UTF-8 LRC file with a same-name MP3, WAV, FLAC, M4A, AAC, Ogg, or Opus file. FFmpeg with libass and FFprobe render timed lines over the selected Lyric Backdrop, including the bundled TPV animation by default. The lyrics and audio share the converted MP4 clock for playback, seeking and resuming. Originals stay intact. LRC support renders whole lines as part of the picture. LRC word highlighting, separate captions and LRC ZIPs remain open.

## 7. Access, identities and privacy

**Available:** the host process validates sender and command boundaries. The current domain has limited host, staff, singer and engine roles; these are foundations, not the complete product access-control system. Local guest sessions identify the singer server-side. Guest catalog and request projections exclude other singers' credentials, private paths and host-only data.

**Planned:** assignable Host, Co-host, Moderator, Singer and Audience Member levels, enforced by the service rather than merely hiding controls. Define capabilities and delegation for moderation, queue edits, transport, settings, private notes, outputs, provider accounts, billing and audit history. Public join links never grant staff or host authority. A host or billing owner can revoke credentials independently.

**Mobile Songbook and opt-in public profiles in development:** Signed-in accounts synchronize private playlists, favorites, performance history, exact recording adjustments and room favorites. A versioned account document, optimistic compare-and-set writes, bounded idempotency receipts, and a durable account-scoped local outbox protect independent devices and uncertain writes. Guest saves remain device-local with an explicit import action. Public sharing is off by default and exposes only the name and bio plus independently selected profile photo, manually curated favorite artists, descriptive history and playlist tracks. The share slug is opaque and revoked on unpublish; account IDs, emails, room IDs, recording IDs, tokens, timestamps and private Spotify imports stay private. An account-generation fence keeps an old device cache out of a recreated account. **Planned:** additional shared user profile notes and access levels. A user can update their own name, email, favorites and playlists; only authorized staff can edit access level or host notes. Define ownership, sign-in, recovery, retention, export and deletion before exposing profiles remotely. Temporary guests need no mandatory account; optional profiles may carry choices across devices only with informed consent. A display name is not authentication. Never expose private staff notes, media paths, provider secrets, account/billing data or tokens through guest views or routine logs.

**Mobile account deletion in the distribution candidate.** Signed-in singers can choose **Delete Booth Account** from Account in the app or use the same flow in a browser. Deletion requires explicit confirmation and a valid Booth session. It removes the Booth account and associated profile, synced Songbook, public links, sessions, recovery links, and website sign-in mapping. Manage the separate The Proper Volume website identity on the website and device playlists and show records on their respective devices. The public deletion page and flow require the new mobile web bundle and relay together. Store disclosure and device acceptance remain open.

## 8. Local and internet singer access

**Mobile singer workspace.** The Ionic React and Capacitor app opens a branded launch on native platforms. The offset TPV blocks appear at launch. iOS recreates the homepage’s stage haze, while Android’s system splash uses solid navy. Welcome offers guest entry or Booth sign-in with email and password in the same form. Rooms, Search, Queue, Account, Playlists, and Now Playing follow the approved mobile design. Search opens in Browse Mode outside a room. Karaoke Nerds is enabled by default and offers pages of matches from the shared catalog snapshot. Browse Sources lets a singer manage the available public catalog. Local imported media and verified subscription catalogs are available through a compatible joined host when enabled and requestable. Party Tyme Pro and the host’s Party Tyme Consumer subscription have separate catalog identities. Browse Mode provides song information and playlist actions. Playback remains at the host.

Android/iOS wrappers use native DNS-SD to find advertised relay rooms when permissions allow. The public queue homepage opens Rooms, where the browser suggests rooms sharing its IPv4 egress or IPv6 subnet with discovery enabled. The same relay suggestions serve as a native fallback. A singer confirms the room before joining. A room code or invitation link works from other networks. A signed-in singer can return to the last room joined on this device while its original room generation is active. A trusted LAN-only invitation opens in the device browser while on the host’s network. A host may disable discovery. Desktop announcements use verified private interfaces, bounded broadcasts and trust rechecks.

**Mobile controls and Now Playing.** Ionic React provides the search field, tabs, adaptive action sheets and prominent touch controls. The companion uses The Proper Volume’s colors, typography and launch artwork. A compact Now Playing control opens the read-only performance view with song, artist, singer and available progress. The My Turn card shows confirmed position and estimates wait using available host durations and an explicit per-song fallback. Search swipe reveals quick star and queue-detail actions. Verified public YouTube recording IDs permit full-screen thumbnail artwork, with bundled artwork as fallback. Singers can applaud, star the current recording or add it to a named playlist. Host-confirmed applause animates on both the phone and desktop singer screen. Reduced motion uses a static cue. Singers can share a prepared internet room invitation. Request a Custom Song opens The Proper Volume’s website form and uses its submission and fulfillment workflow.

**Mobile playlist editing.** Saved recordings use the same artwork and typography as Search. Swipe left to reveal Delete on the right, or drag the handle to reorder. The track actions menu provides both commands for keyboard and assistive-technology users. Tap a playlist title to select and edit the heading text in place. The private account Songbook synchronizes track order and names; guest playlists remain device-local. Custom playlists can be deleted through Playlist Options.

Tap a mobile search result or its options button to open the song details screen. It contains the recording’s metadata, request controls and playlist actions. Back restores the current query, loaded results, and scroll position.

**Mobile settings and discovery.** Account uses grouped Ionic settings rows. Singer Name shows the saved join name next to its edit affordance. Theme changes the interface’s accent and light or dark appearance on this device. The header’s Booth mark uses that color and a steady glow after the joined host confirms the connection, with simulated waveform animation during confirmed playback. It shows the standard artwork when disconnected or awaiting a fresh update after reconnecting. Notifications and Browse Sources expand to show their controls. Rooms uses The Proper Volume’s stage-light artwork. Recent Searches lists full-width rows that run the saved query against the current catalog.

**Room invitations and guidance.** A verified native room link starts admission with the saved singer name and prior explicit acceptance of the current Room Rules on this device. With either missing, it opens Join Room. The browser fallback displays the join form. The in-app route and the signed builds need matching website associations on the queue host. A conflicting name shows feedback beside the name field and stays in the join sheet. The first confirmed connection shows a brief tip explaining the header microphone, followed by the eligible notifications invitation. Account keeps the room menu, Search and Queue tips available for replay.

**Mobile account continuity.** Sign-in and session restore return the stored Booth account name. Signed-in Singer Name edits update it for later joins and on other devices after their next account check. Guests keep a device-local name. Booth can restore an expired access token using a saved non-exportable device key and a single-use server challenge. The device grant has no fixed expiration and can be revoked by sign-out, Booth password reset, or account deletion. Device storage is required for restoration.

**Mobile co-host controls in development.** In the host's Singers view, joined internet-room participants have an explicit Grant Co-Host action. Permanent grants require a linked account. The active roster uses recent authenticated guest refreshes or a completed performance within three hours, independent of queue availability. An authorized participant in a compatible internet room gets a leading Playback tab in the shared native and web singer workspace. Playback and mixing controls address the host’s active performance attempt. Skipping requires confirmation for that attempt. Queue edits use stable request and singer identities, and song swaps select an exact version from the host’s library. Changing the lineup during an active performance remains planned. Live Queue Off closes singer admission and guest operations while connected co-hosts retain control. The desktop authority confirms changes and can revoke access. On reconnect, the last confirmed state is read-only until a fresh grant and state arrive. Release requires a combined desktop, relay and mobile rehearsal.

**Permanent co-hosts in Preferences.** A host can grant access for this desktop profile in advance by entering a verified KaraBooth account email in **Queue & Rooms → Remote Host Controller**. The host can add their own verified TPV account for remote playback and queue management. The account holder still signs in and joins the internet room. The relay matches against the host's room-scoped grants, and the desktop binds the grant to the first verified account. The host can revoke these grants in Preferences. The updated desktop and relay are both required.

**Profile, history and photos.** After applying the account schema, signed-in singers can save a profile photo and a short bio to their private Booth account on Linode III. Profile fields remain in memory while the editor is open. Playlists includes up to 200 completed requests observed for the current singer on this device. With host photo review available, Room and Now Playing can submit a photo for review. The host keeps the cast image in show memory. Verified stage avatars and durable guest-photo albums need account-linked room admission and host-scoped storage and deletion.

**Device alerts and lock screen.** The native app offers upcoming-turn alerts at one, two or three songs away, discovered nearby Wi-Fi rooms and availability of a queued or requested song. The client generates local device notifications as it receives room or discovery updates. Favorite-room alert checks are opt-in and use bounded foreground lookups for confirmed openings. Native haptics honor the device setting and only signal confirmed action success or next-turn transitions. Android can show ongoing current-song and next-turn status with automatic expiry. The separate iOS ActivityKit target displays both on the Lock Screen and Dynamic Island, marks old data stale and needs extension signing. An optional account-bound relay and APNs/FCM gateway now provide background notifications for favorite-room openings and the next eligible turn in a compatible internet room. The gateway requires deployment configuration and signed-device acceptance. The local Live Activity and Android status show the last confirmed snapshot with expiry; continuous remote ActivityKit updates remain planned.

**Joined search and requests.** The host searches its visible library and currently enabled, supported online sources, including KaraFun and Party Tyme when their subscriptions are verified. Compatible singer clients can scope a query to one advertised source. The Host Library includes visible, available filesystem, Google Drive and FTP/SFTP recordings. Other enabled sources remain searchable when an unrelated provider fails. The host applies its room publication policy, source visibility and blacklists. Online results carry short-lived selection receipts scoped to the admitted singer. The host verifies the source, provider access, receipt and policy again when the singer queues a result. Stable recording IDs support local playlists. They are separate from room request receipts. Results and guest responses exclude provider credentials, media URLs and private paths.

**Singer data and playlists.** The display name can fill the join form. Optional Booth accounts use a password by default. The queue account service handles email verification, optional email links, and password reset when enabled. This account does not grant host authority or control a room’s temporary admission. Guest playlists stay on the device in IndexedDB. Signed-in Songbook edits use KaraBooth Account Sync, the private account database and a local synchronization cache, with account-scoped pending changes. Device playlist import becomes available after a confirmed account receipt; the interface distinguishes local edits from synchronized imports. Favorites and recommendations use manually entered artists and observed karaoke history. An all-source Key and Tempo capability is negotiated by the singer client and the room. Hosts with all-source playback support can accept adjustments for eligible recordings from any enabled playback source, including KaraFun and Party Tyme. Older hosts and relays retain the legacy source limits. Recording-level restrictions still apply. Supported song versions remember Key and Tempo adjustments automatically when the singer changes them; the chosen values accompany a future request without changing earlier requests. Spotify top artists can be imported only after explicit user authorization in a separately gated first-party service, with exact source attribution. Their private, unanalysed list lives only in volatile provider storage, expires within four days, and can be disconnected account-wide. Year in Review summarizes observed performances by year. Playlist entries retain exact public recording IDs when available and scoped identities for other catalog or host results. The saved selection stays independent of room credentials and the rotation. Find in Room runs a title search in the active room so a singer can select the right available version. The host receives the name entered at room admission. On a compatible internet room, a signed-in singer may separately share their account email with that room’s host or stop sharing it. The email stays in the desktop host’s room memory and is excluded from guest views, co-host views, and show history. The app remembers public browse preferences and the last room code, with guest credentials and receipts limited to the current session. When both client and host support live rotation, the admitted singer can see the public queue and Now Playing metadata. That projection excludes account data, media paths, and host controls. Older hosts keep the singer’s request status available.

**Singer navigation and notifications.** The compact tab dock contains Rooms or Queue, My Music, Account, Catalog and capability-gated Playback. The app-wide Now Playing bar links to song details and the full player. The right-side Room & Account drawer and left-side Queue drawer follow the finger during an inward edge swipe and snap back after a cancelled gesture. An outward swipe on an open drawer dismisses it. Both destinations still have tap controls. Public room invitations use verified iOS and Android app links, with a dismissible browser offer and ordinary browser admission when the phone stays on the web. The notification inbox collects unread room and song request events with an app-wide count and foreground banner. Background delivery requires the configured notification provider and the relevant consent. The inbox keeps account and room guest identities separate.

**Guest queue management.** The host can allow all admitted singers to move or remove upcoming requests and approve or decline pending requests. This is a persistent, default-off host preference. The guest authority checks the active room, current Room Rules, blocks, host policy, and show revision. Opted-in clients receive a queue-only permission. Co-host permissions remain separate.

Standalone mobile hosting is paused. The earlier Full Host code and locally stored shows, imports, checkpoints, history, recovery and photo review are retained for possible future work. The singer workspace uses a separate store and leaves that data untouched. See [singer guide](mobile-app.md) and [requirements and acceptance](mobile-requirements.md) for the current flow and open device, venue and store checks. Prior Full Host rehearsals remain in [QA reports](qa/mobile-090-summary.md).

**Experimental local browser:** a host explicitly opens a local room from Preferences, selects a private IPv4 interface, hostname, certificate and private key, and creates a time-limited shareable invitation. The hostname must resolve to the chosen host interface and the certificate must be trusted by Node and the singer's device. A singer joins by name, browses policy-filtered loaded pages, submits or withdraws eligible requests, sees their own statuses and can ask for a missing song. Search currently covers loaded catalog pages; the guest can load more. A link grants admission to anyone who has it until expiry or revocation. Closing the room revokes access; revoking invitations alone does not revoke already admitted guests. Access credentials live in page memory; closing or reloading the page requires a fresh invitation. This is not yet verified on physical venue phones and networks.

**Required for both modes:** no unauthenticated public host controls, no source paths or media URLs in guest responses, same-origin and Host validation, bounded requests and responses, role checks, expiration, revocation and rate limits. Guest actor and singer ownership come from the authenticated session. Guest commands carry caller-generated IDs, show identity, host epoch and expected revision. Persist mutations and receipts together. A retry with the same ID and payload returns the original result; changed content is rejected. On an uncertain outcome, query the receipt rather than automatically resending a stale action. Show disconnected/pending/unknown states and refresh authoritative snapshots on reconnect.

**Internet singer requests:** With Remote Room live, singers can visit `https://queue.thepropervolume.com/<room-code>` over Wi-Fi or mobile data, enter a name, and request songs from the host catalog. The active link grants temporary guest access. A separate sign-in establishes an account identity. A brief connection interruption retains the room and guest request receipts. Ending the room closes internet singer access and preserves the local show and separate LAN access.

The desktop host connects outbound to the relay and keeps its scoped credentials in a separate private file. The relay accepts only supported singer operations. A confirmed name conflict asks the singer to choose another name and leaves the join form editable. When an older room reports an ambiguous conflict, the form offers retrying or changing the name. A confirmed unavailable show replaces the join form with a notice. Ending or replacing a room, expiry and denial invalidate prior guest connections. Host restart requires a new join unless the explicitly enabled Smart Live Queue Recovery restores the exact scope within its grace. Singers can check an uncertain request outcome and explicitly retry the same request. Production uses a dedicated MySQL schema. Packaged Windows-to-browser checks covered join, request, withdraw, availability, missing-song suggestions, reconnect and shutdown, including recovery of a lost request reply without a duplicate. Physical-phone, venue-network and prolonged-outage checks remain open.

**Operator activity source:** An optional, disabled-by-default private relay listener reports online internet-hosted rooms through a separate read-only credential. A room must have an active, unexpired, unfenced lease and an authenticated host poll within 45 seconds. Its v2 projection can also include local shows from a compatible desktop client using an operator-provisioned connection file when the host has explicitly enabled reporting. The desktop preference and the server’s local-presence protocol both default off. Local presence expires after 75 seconds without an authenticated heartbeat and uses a separate short-lived writer rather than room authority. A fresh internet room suppresses the same host authority's local row. Responses contain only random temporary tags, internet/local mode and contact/expiry times, with a bounded list and explicit total/truncation. Read-only reporting does not renew presence or modify durable state, and excludes join codes, identities, host kind, song/queue contents and credentials. Offline apps and local shows without reporting enabled remain outside this scope. Website integration, a compatible desktop client and production activation require their separate configuration/release checks and a coordinated relay restart; see the [relay runbook](../deploy/queue-relay/README.md#optional-administration-activity-listener).

**Planned phone and companion features:** playlist and profile synchronization, singer history/favorites, per-version key/tempo memory, pre-arrival check-in, approximate wait estimates, opted-in up-next notifications with an in-app fallback, and accepted/declined duet or group invitations. Alerts derive from acknowledged show state, deduplicate and become stale when a turn changes. Staff/KJ pairing and authorization are separate from singer admission.

A saved playlist prepares a set before joining. If a host opens requests early, show received, approved, checked-in and eligible as distinct states. Revalidate the exact version, policy, access and key support when submitting. Approval and check-in rules remain host-configurable product decisions. A proposed heartbeat every two seconds and disabled controls after five seconds without a host update require actual network measurement before adoption. On reconnection a fresh snapshot precedes new actions. The relay expires stale actions.

**Available, updated in 0.10.16 — LAN visual screens:** a separate opt-in read-only listener defaults to port 4051. On Windows, saved sharing stays off until the host starts it for that launch. Once started, it binds verified Private addresses plus loopback. Unknown and Public profiles stay loopback-only. A 30-second trust recheck and 5-second classification bound remove untrusted listeners. Remote Sessions shows numeric connection addresses, and Singer Display preferences retain enabled state and port. Up to 64 browsers can mirror the singer window with bounded multipart JPEG streams. Sound remains on the host, and song requests use separate links.

Capture polling is approximately 125 ms, deduplicates static frames and never overlaps capture work. Generation fences reject late old-window images; no demand, failures and display invalidation clear stale pixels. Slow-viewer data is bounded and reconnects; the page fits its viewport. Host/origin/method validation, private-peer checks, connection limits, port-conflict recovery and serialized shutdown/reconfiguration are covered by source tests. Numeric addresses are the fallback when `.local` names do not resolve; the app installs no mDNS service or firewall rule. Windows may need a Private-network allowance. Physical multi-device/venue-network latency and endurance remain unverified.

## 9. Recovery, backups and data

**Available:** Booth stores show state and metadata in SQLite schema 10, commits changes before acknowledging them, and checkpoints the active playback position. An interrupted performance opens paused under a fresh host epoch. The checkpoint may lag the last audible position. The single-instance lock and forced-termination recovery have been rehearsed.

Version 0.7.1 upgrades schema 4 transactionally, making `performance_history.singer_id` nullable while retaining existing rows and assigned show state. Back up before upgrading; older applications reject schema 5, and downgrade requires the pre-upgrade backup.

The host can create a validated SQLite snapshot to a new filename. Existing destination files and SQLite sidecars are not overwritten; the destination must support hard links. If cleanup fails, the host is told whether publication occurred and can retry cleanup. Backup contains private singer data and library paths; choose a private destination. Video files, bumper audio, settings, shortcuts and logos are not included and need separate backup.

**Available:** Booth creates a verified standalone backup before migrating a show. File → Restore Show Backup validates the selected database, saves the current show for rollback and restarts silently. Use Booth’s backup action to include committed SQLite WAL data. **Planned:** named shows, archive/reopen and full show lifecycle controls. Real installations and show hardware remain part of release acceptance.

Required failure handling covers missing/corrupt files, unsupported codecs, output and screen loss, media stalls, disk-full and database errors, stale staff edits, provider outages and relay disconnects. A failed persistence operation cannot be acknowledged as successful. Preserve the active singer's turn when preparation fails; do not silently substitute a different recording, reroute sound or resume playback.

## 10. Collections, history and policies

**Available:** Imported groups local songs under the selected import directory, including descendants, and places individually selected files under Other. Older local recordings use shared saved parent directories where available. Hosts can create or rename groups and move a recording between them. Each recording has one Imported group. These actions preserve file paths, recording metadata and existing KJ Picks and singer playlists.

**Starred songs:** the desktop library’s star toggles an exact recording in KJ Picks. An eligible provider search result can be saved and starred in one local show transaction. The singer workspace auto-creates a device-local playlist named for the singer (for example, **Greg The Egg's Starred Songs**). The standalone singer page scopes that list to the current browser and join name. Playlists store exact recording memberships independently from historical scores.

**Portable playlists in 0.10.7:** Export a singer playlist or KJ Picks to a new Booth JSON file. On another Booth library, choose Import Playlist, review the exact recording matches, and confirm a new singer playlist or add matches to KJ Picks. The file contains display metadata and recording identities. The preview groups missing or disallowed recordings under **Unavailable in this library** and calls out ambiguous matches and duplicates. Booth rechecks the matches before saving. The format accepts up to 1,000 entries in a 1 MiB file.

**Available:** host-managed Singer Playlists, KJ Picks, Artists and History views. Singer playlists and KJ Picks keep saved track references when the media leaves the library. Unavailable tracks remain removable, and current show policy controls which song details are displayed. Unassigned completed performances keep a null singer identity. Hosts can search history by singer, artist or title, filter by singer, and export the results to a new CSV file. CSV cells that look like formulas start with an apostrophe. Exports require a destination filesystem that supports hard links. On Windows the file inherits its directory’s access controls. **Planned:** cross-device favorites, personal playlist ownership and sharing, and retention and deletion controls.

**Discover:** Collections supports multiple genre tags and separate style and mood filters. Selecting a recording opens its exact Song Library row and uses the existing singer request flow. Returning to Discover restores the filters, sort, scroll position and recording control focus. The host downloads a versioned catalog with separate evidence for genre, style and mood. Optional artist references provide locally matched genre and style context for private recordings. When verified, the recording choice shows the producer code, duration, tempo and keys for that karaoke arrangement. Original recording BPM, keys, year and ListenBrainz counts retain their own recording scope. Local popularity counts completed performances from the preceding 90 days. Candidate and rights-restricted data stays in the private metadata database. The desktop can use its last complete verified edition offline. [Song metadata](song-metadata.md)

**Operator tooling:** a bounded offline Discogs scan can refine release-context genre/style evidence without exposing service credentials to the parser. Only a complete pinned result is eligible for a separate verified intake; busy hourly work is preserved. A dated credit removed from the current public catalog contributes no classification and does not block unrelated current credits. Malformed, duplicate, conflicting and unsupported evidence still prevents admission. This tooling does not promise complete coverage, automatically re-pin monthly dumps, or change recording identity. Installation and live publication remain separately verified operations.

**Show Reports:** In Collections, open Show Reports to see all-time, 90-day or 30-day show, minute and track totals. Each report shows duration, distinct performers, photos that reached the display, accepted applause and the recording IDs of tracks played. A report begins with confirmed playback and continues through gaps under 90 minutes. Close it explicitly after the last track when starting another show soon. Reports are saved on this installation across app restarts and session loads. Recording begins with this feature, since earlier play history lacks show boundaries and engagement totals.

**Policy foundation exists:** versions can be included or excluded, and age-restricted eligibility hides unrated, uncertain and conflicting material. Guest catalog and request boundaries use the same eligibility decision. **Planned:** an accessible host policy interface, show/party allowlists and exclusions by song/version/source/playlist, preview of affected future turns, owner-only blocked-item maintenance, evidence provenance and audit. Exclusions win; all discovery, direct-ID, favorites, request, stage, playback and API paths must enforce policy. A policy change must not silently stop active audio.

Content evidence belongs to the exact recording and version; title/artist similarity or an absent explicit flag is not proof of a clean edit. Any future lyric or advisory analysis must use permitted sources, retain source, confidence, coverage and expiry, distinguish advisory from automated assessment and host decision, and preserve unknown/conflicting results as unrated. Category severity must not be averaged in a way that hides a severe category. No lyric scraping or protected-content export is specified; evidence availability and licensing are open decisions.

Planned age policies may set separate profanity, sexual-content, violence and substance thresholds, including stricter singer age bands; the party's rule wins because all guests hear the performance. Collect only needed age bands and treat self-declared age as unverified. Version-specific rules should record actor, reason, scope and timestamp; permissions to change policy never imply permission to bypass a provider license. MP4, CDG and protected streams may not expose readable lyrics. Version-specific licensed evidence should be used where available; evaluate language, context, coverage, expiry, clean edits and ambiguity without presenting an automated score as a universal minimum age. Lyric analysis cannot certify video, backing audio or live improvisation.

**Available in 0.5.0 source — global host blacklist:** `artistBlacklist` and `songBlacklist` live in host settings across shows. Artist rules match complete artist identities; song rules match complete artist/title identities across all recordings/providers. Case, whitespace and typographic equivalents normalize, while meaningful punctuation/accents are preserved. No substring/wildcard match is implied; an empty rule artist matches unknown artists only. The host manages rules in Preferences. Discovery, remote requests and playback recheck current settings. Existing queue items remain visible for explicit recovery, and persistent exclusions never contaminate per-show version/clean-content policy.

## 11. Architecture, API and CLI

**Current architecture:** Electron with context-isolated sandboxed renderers and narrow named preload bridges; TypeScript domain and main process; React interfaces; SQLite persistence; a separate presentation window; and a replaceable experimental browser media element. Trusted file operations, network authority, tokens and playback decisions stay in the main process. Renderer inputs and senders are validated. The media engine owns its clock; show state advances on acknowledged generation-specific events. A background importer does not own the database.

Logical entities include Song, exact SongVersion and LocalAsset; Show/Party, Singer, ShowSinger, Request and QueueItem; Playback generation, position and outcome; command result/receipt and show event; preferences and approved provider references. Future entities include profiles, per-version preferences, attendance, invitations, notification preferences, group performances, provider entitlements and billing/device grants. Do not infer a persistent profile from a guest session or a catalog entitlement from a favorite.

**Implemented local API and CLI.** The active desktop profile exposes capability discovery, saved recording and singer lookup, settings and shortcut reads and validated changes, local show reports, cache and provider status, Live Queue control, and updater status, check and download. The API binds to loopback and authenticates with a per-start credential from the owner-only profile discovery file. Queue and playback mutations each require their own opt-in in desktop Preferences. The CLI defaults to table output, offers JSON for automation and emits native Bash, Zsh, Fish, and PowerShell completions through `completion [SHELL]`. Explicit `completion install [SHELL]` installs a per-user script and supplies an activation line when needed. The generator and installer work offline. [API and CLI reference](local-control-api.md), [OpenAPI](local-control-openapi.yaml)

**Home Assistant MQTT:** Each desktop profile can publish playback and Live Queue status to Home Assistant using a stable device ID and a name based on the host computer. The host enables MQTT in **Preferences → Integrations → Home Assistant**, and Home Assistant discovers each configured desktop separately. TLS is the default. The host can opt in to unencrypted MQTT for a private network or loopback address. Each unencrypted socket connection checks the destination address, including addresses resolved from a broker hostname. A separate opt-in and an installation-specific control key authorize start and stop actions for Live Queue. [Home Assistant setup](local-control-api.md#home-assistant)

**CLI installation:** Run `karabooth-cli --help` in a new terminal. Windows setup preselects PATH registration and authenticated Local API access for new profiles. It preserves the API preference of existing profiles. The Debian package installs `/usr/bin/karabooth-cli`, and the macOS PKG installs the launcher in `/usr/local/bin`. A portable ZIP or DMG provides app-local access. Use **Preferences → Advanced Settings → CLI → Install CLI to PATH** to add it for the current account where supported. Preferences checks the bundled launcher’s JSON version before editing PATH. The former `tpv-karaoke-booth` command remains a compatibility alias in packaged installs. `--help` works without a running API. See the [installation guide](installation.md).

**Home Assistant bridge registration:** The companion can register its connection information in the selected desktop profile. The owner-authenticated local API and `karabooth-cli home-assistant status` report the registered URL and device ID. Exporting the bridge token requires a separate explicit request. [Local control API and CLI](local-control-api.md)

**Windows installation in 0.10.10.** A fresh Setup selects All users and uses `The Proper Volume Karaoke Booth` directly under 64-bit Program Files by default. Per-user setup remains available. Upgrades reuse the registered installation directory and register the CLI in the corresponding PATH scope.

**Queue and playback control.** `GET /v1/queue` and `karabooth-cli queue` give an owner up to 100 upcoming and pending requests plus the current show revision. **Allow Local API to change the queue** enables add, edit, approve, reject, remove, move, promote and reset-order operations. The desktop checks the show, host epoch, revision and current rules before saving the outcome with the supplied command ID. An identical retry in that epoch returns the saved outcome. **Allow Local API to control playback** enables play, pause, stop, skip, restart, seek, and supported current-track tempo changes and defaults.

**Saved-library lookup:** `karabooth-cli library` and `GET /v1/library` search visible saved songs and return exact IDs for queue commands. The result includes artist, title, rating, source and the same original format classification as the Library Format column, with no file paths. CDG and LRC conversions save the actual input pair format with the recording so the MP4 playback copy retains its provenance. Older selections keep a generic format when the saved data is ambiguous. Continuation cursors bind to the show, query and visible result sequence. Catalog-wide provider search remains separate.

The host-only catalog IPC introduced in 0.4.2 remains available for diagnostic and compatibility checks. It projects metadata, configuration state and approved official links. Account sign-in for playable services is in Sources. The CLI reads KaraFun and Party Tyme connection states and source visibility.

For revisioned queue commands, validate role, show and epoch, expected revision, item state and active policy. Persist the original result with the command ID before replying and reject reused IDs with different content. Stale clients refresh an authorized snapshot. Clients read current state following an uncertain non-queue action. Generation identifiers protect playback from late events and can guard CLI tempo changes when the song advances.

**Planned general API.** Additional show, user, library, import, catalog, output, policy, and event commands remain future work. New capabilities should use scoped, revocable credentials and advertise supported versions, bounds, roles, and required local confirmations. Provider credentials and local paths require restricted owner scopes. LAN binding requires explicit opt-in and authenticated TLS. Authenticated event subscriptions must be revoked with their token and resume from a fresh authorized state. [Broader design](local-api.md)

## 12. Providers and commercial access

**Experimental shared metadata catalog:** Karaoke Nerds permits its community feed to be called approximately once per day and cached. The dedicated MySQL catalog began with a recovered snapshot of 64,261 searchable recordings. The [shared catalog guide](shared-catalog.md) records the current reader and refresh behavior. Preserve upstream brand codes; never invent a slug or producer code. The original SQLite cooldown history and enrichment were unavailable during recovery. The read-only HTTPS service has passed server-side authentication, pagination, backup and separate-schema restoration checks; live Windows HTTPS status and a cross-field artist/title search passed, and a new client instance recovered the saved search with network access disabled. No feed call was made during this recovery.

**Experimental unified host discovery:** Fresh installs use bounded anonymous read-only `/v1/catalog/public/status` and `/tracks` endpoints on the shared service without shipping any credential. Optional private profiles retain separate authorities/caches; invalid selected files are not silently bypassed. Ordinary Song Library search keeps local matches immediately and adds debounced Karaoke Nerds results by artist/title. Exact YouTube IDs merge with existing host-edited library entries; different recordings remain distinct. A catalog failure does not erase local matches, and saved offline matches show their age. The Source column distinguishes Karaoke Nerds from generic YouTube, and verified brand metadata can supply a DJ prefix. Double-click, Enter or Add to Queue opens singer selection; an unknown recording and its request are saved through the single host authority, and approved accepted/staged requests dispatch a serial yt-dlp download immediately. Pending manual moderation waits for approval. Downloading does not start playback, discard a turn or replace a selected version. Progress, waiting-job cancellation and explicit failed-job retries are available. A metadata-only manual link addition remains optional. The separate manually started internet preview remains outside the queue and selected output, and must not overlap karaoke or bumper audio. Native KaraFun uses the separate account/player path below.

**Central catalog deployment and desktop connection:** use the isolated MySQL 8 schema on Linode III behind the authenticated HTTPS service at `apps.thepropervolume.com`. MySQL and the reader bind to loopback; dedicated reader, writer, migration and backup accounts are separate from website accounts. Daily private backups and an actual scratch-schema restore are verified. Fresh desktop installations use the public read-only catalog without a reader file. A provisioned or explicitly selected private JSON profile uses its scoped reader token instead; database and provider credentials never reach renderers or singers. Choosing or checking a draft configuration does not change saved searches. Up to 100 validated query/status cache entries, bounded to 20 MiB, support previously saved searches after restart during transient outages. Authentication denial invalidates that scope; malformed replies never fall back to stale data. Display offline/stale status and failed cache persistence. Local-only use remains available. The host show database stays local SQLite. The central upstream updater enforces a durable minimum of 24 hours between attempts. A legacy recovery must preserve real attempt history or establish a verified quiet period before enabling the single updater.

The community feed supplies metadata and YouTube watch links, not directly downloadable video files. Its brand value is an internal lookup and join key; cache paths use the corresponding verified brand-page slug. Its `Created` value must not be assumed to be a video's publication date. Individual YouTube downloads are connected to the host catalog and library through yt-dlp, with progress, cancellation and persistent media attachment to the same version. Complete H.264/AAC MP4s are verified and published without overwrite; exact-ID ownership sidecars enable hash-checked reuse. Cancellation waits for child-process termination before safe cleanup, retaining uncertain staging. The host’s optional automatic cache uses the same serial downloader. A metadata API key does not itself establish rights to download or cache the linked media.

**Available video-cache behavior:** With retention enabled, the host can opt into automatic caching by brand, artist or both. A batch runs on launch, after a relevant settings change and about a day after the preceding run ends while KaraBooth remains open. It reads exact filters from one shared catalog revision. The central feed refresh remains independent. Brand selections include all catalog videos returned for a brand. Artist selections choose one recording per normalized artist and title, preferring an explicitly verified video publication date and falling back to yt-dlp's exact-video upload date. The current shared catalog exposes upload dates when available. A ranking that compares any upload-date fallback is approximate. KaraBooth skips competing versions it cannot date and reports the count. The host sees saved, reused, failed and skipped counts and can stop the batch. An active video may finish. The batch uses the existing serial downloader, yields to show requests between videos and never initiates playback. Duplicate video IDs and existing files are reused. Verified slugs use `$BASE_CACHED_VIDEOS_DIR/karaokenerds/Brands/$BRAND_SLUG/$ARTIST/$ARTIST - $TRACK_NAME.mp4`. Unverified slugs use the ordinary YouTube directory. Cache paths and existing files retain the downloader's exclusive publication and fingerprint checks.

**Experimental service catalog discovery in the 0.4.2 development build:** host Song Library and Sources search KaraFun and Party Tyme public metadata independently from local and Karaoke Nerds results. The inspected official KaraFun CSV parsed 90,284 records and the Party Tyme public table parsed 44,967 rows on 13 November 2026. These are observed export counts, not an upstream-freshness or territory/playability guarantee. Provider-specific IDs remain distinct even when artist/title strings match. Results show the service name in place of local DJ/brand codes and are explicitly search-only; they cannot become local versions, enter the queue, start playback or be requested by remote singers. Public metadata search requires no consumer login or paid API plan and does not borrow private web-player client keys or signatures.

Public catalogs load on demand, coalesce concurrent loads and retain a complete snapshot for up to 24 hours in app-process memory. An older complete public snapshot can be searched with a clear warning when refresh fails; bounded failure backoff avoids a fetch on every keystroke. There is no persistent disk or global/shared MySQL cache for these provider catalogs yet. Restart loses the snapshot; a cold offline session cannot reuse it. Each public provider returns at most 50 matches. Source text, sizes, identities and response shapes are bounded and validated; failure of one provider does not erase local/Karaoke Nerds results.

Protected Sunfly and Stingray metadata adapters have fixture coverage but no live developer access is confirmed. Stingray requires a provider-issued strict JSON profile containing only `apiKey`, `deviceId`, `languageCode` and `countryCode`; Sunfly requires a private raw developer access-key file. The separately documented Stingray OAuth inspector and ordinary website subscriptions are not interchangeable credentials. Sunfly must complete a bounded full catalog scan, including withdrawal handling, before publishing any results; no partial scan is searchable. Its complete snapshot lives in process for up to 24 hours and returns at most 20 matches; Stingray also projects at most 20. No media, license or playback request is made by these adapters.

**Experimental public Sunfly Store mode in the 0.4.3 development build:** with no selected Sunfly developer profile, title/SF-SKU queries use the public store without credentials or paid-client keys. The bounded first page contains at most five eligible individual-song products; this is not a full store-catalog sync, and artist search is not verified. Store identities are `store:productID`, with optional `providerSku` retaining the exact SF SKU from the source. These are not protected streaming identities or playback entitlements. Artist/duration/language enrichment requires cross-matched public Product/MusicRecording JSON-LD; missing artists stay unknown, with no URL-slug guesses.

Store query results remain in main-process memory for five minutes and product detail for 24 hours, with no persistent/global cache. An explicitly selected developer profile continues to use the protected full-catalog adapter; missing, invalid or denied credentials fail explicitly without public fallback. The host can clear only the profile pointer to choose public Store mode, preserving the credential file. Stingray can similarly remove its selection while retaining its file, but has no public fallback. Search-only metadata, policy enforcement and CLI path redaction remain unchanged; Store results cannot enter the playable queue.

Service matches appear under All Songs rather than local metadata-review/content filters. Main-process policy enforcement blocks provider discovery for age-restricted shows or any version allowlist because these recordings are not approved show versions. Renderer query/profile/policy generations suppress obsolete responses, while host-only external links resolve the latest provider/ID against an HTTPS allowlist. A provider advisory such as KaraFun's explicit flag is metadata, not proof of complete content coverage or a playback grant. See [provider catalog setup and limitations](provider-catalog-search.md).

**High-priority planned paid playback:** integrate through approved APIs or SDKs with confirmed commercial, geographic, operating-system, playback, cache and reporting rights. A priority is letting hosts link an existing KaraFun account and use its eligible subscription in the app where the provider permits it. KaraFun advertises native login and user-linked subscriptions through its [OEM partnership API](https://business.karafun.com/oem), but the partnership, applicable plans and rights, operating systems, availability and pricing for this project remain unconfirmed. Prioritize Stingray and Sunfly and investigate additional compatible services the host can use for under $20 per month each; this limit applies per service, not to their combined cost. Confirm actual total pricing, developer access, eligible subscriptions and hosting rights before representing a service as within budget. Paid playback research also includes Party Tyme and Karaoke Cloud Pro; public metadata discovery does not promise playback access, pricing, entitlement or endorsement. Adapters must describe exact version, availability, entitlement and capabilities such as seek, key/tempo, offline playback, stems, lyric mode, output restrictions and supported platforms. Never silently replace a chosen recording or bypass protected playback. An unavailable provider must not disable local songs or destroy queue state.

Hosts or venues pay for the application in a future commercial release; singers participate free. App access and provider subscriptions are separate entitlements unless an agreement explicitly bundles them. Plans, prices, tax, refunds, trials, billing cadence, device limits, concurrent shows, grant duration and provider terms remain undecided. A proposed paid release uses server-verified subscription status, signed device-bound offline grants, billing-event idempotency and a bounded grant for a show already started; an outage with a valid grant should not stop local hosting, and billing expiry should not unexpectedly cut live audio. Preserve viewing, export and recovery when an entitlement expires. Account, billing, checkout, licensing and paid access are not implemented.

Proposed account screens distinguish active, verification pending, payment issue, cancellation scheduled and expired; show the full recurring price, billing period, limits and catalog exclusions before checkout. Checkout return alone must not activate access. An authenticated billing owner manages invoices, payment method, cancellation, reactivation and device release; operational staff and singers cannot view or change billing. Billing events require verification, deduplication and ordering protection. A billing outage is not proof of failed payment; an unexpired local grant permits its approved scope, while an expired grant preserves local media, viewing, backup and export. Clock changes, grace periods and offline/show duration limits must be defined before release.

The former Singa browser-assisted source is retired. Saved song references and performance history remain intact, but source discovery, new requests and new playback are unavailable. A previously staged turn is unlocked so the next eligible recording can stage. An interrupted active browser turn still provides explicit local completion, skip and return; the host confirms the external player is silent. A completed turn is recorded at host confirmation without fabricated playback timing.

Provider due diligence must establish documented authentication, commercial and geographic coverage, allowed caching and offline terms, approved presentation, usage reporting, platform-specific SDK behavior, account linkage and data handling before a provider appears as supported. Each integration is independently approved and tested. Licensing and data rights for optional lyric evidence are separate from permission to play a recording. Possible research leads include [KaraFun OEM](https://business.karafun.com/oem), [Party Tyme player integrations](https://www.partytymeplayer.com/partytyme/site/?page_id=2345), [Sunfly API](https://api.sunflykaraoke.com/) and [Stingray integration guidance](https://karaoke-api-doc.stingray.com/docs/introduction/design-guidelines/); these links are leads, not claims of current access.

**Available in 0.5.0 source — YouTube karaoke search:** bounded shell-free `yt-dlp` metadata search appends karaoke. Candidates must identify karaoke and a suitable channel; approved-only mode and stable channel-ID/handle blocklists support host curation. Live, private/restricted and videos outside 45–1800 seconds are omitted. Channel/video hints and artist/title suggestions are heuristics rather than verified quality or musical metadata. Google Takeout CSV/JSON subscriptions can seed approvals; the private subscription feed and browser cookies are not accessed. A live metadata-only probe examined 20 videos and returned 10 candidates (four non-karaoke and six unsuitable-channel results filtered), with no media downloaded during that probe.

Add to Queue uses the usual optional-singer dialog; the host may leave it empty, select a singer or enter a new name. Submission validates an opaque current-search receipt at the authority before saving canonical metadata, recording and request. An approved request schedules the existing permanent download path and never starts playback automatically; manual moderation waits for approval. Search changes, channel rules and global blacklists can invalidate an old receipt. Metadata-only candidate IDs must never be persisted as playable versions.

**Provider correspondence, 14 November:** authorized Gmail follow-ups were successfully sent from the project mailbox to KaraFun, Stingray, Sunfly and Party Tyme. The only substantive earlier reply found in the connected TPV mailbox was Stingray's 12 November direction to commercial partnerships. No new partner keys, approved pricing or API playback access are confirmed. KaraFun's Business management token previously returned HTTP 402/403; the content/OEM route is separate. Sunfly advertises Protected API v2, an on-request Node/Electron SDK and a 30-day API/content trial, with quoted commercial terms. Party Tyme advertises a player-vendor API; its public $49.99 monthly Pro offer exceeds the owner's under-$20/month per-additional-service target. Consumer subscription prices do not establish API access or integration rights. See [current source status](source-status.md) for primary links and pending actions.

**Historical external KHost route:** Booth’s interim bridge delegated search and playback to KHost. The host Sources workspace now uses the native KaraFun connection. Older profiles can retain the inactive bridge-profile setting. See the [historical bridge guide](khost-bridge.md).

**Experimental Party Tyme consumer integration in 0.9.1:** Sources connects the consumer Karaoke Premium account through a selected private credentials file. Accepted sessions and the opt-in credentials use separate OS-encrypted records. On confirmed expiry, Booth can renew the account once with the saved password. Transient failures offer a retry, and rejected saved credentials are removed. This is separate from Party Tyme Pro and does not establish Pro account eligibility, a distribution partnership or commercial hosting rights. Authenticated consumer search results use the unified list, common context menu and optional-singer queue. Account-scoped MP4 preparation runs in the background; the existing transport, preview and singer display play the recording after fresh account/recording approval on each start or resume. Sign-out pauses playback and prevents cached resume. Only inspected non-DRM progressive sources are supported; no separate stems, mobile paid playback or licensed offline export is implied. The real muted Windows rehearsal decoded one 1280×720 recording and verified protected session restart, explicit reauthorization and sign-out refusal. Full-song listening, physical hardware, broader platforms, interactive sign-in and cache management remain open. Local schema 6 marks saved Party Tyme identities transactionally; preserve a pre-upgrade backup for downgrade. See `docs/partytyme-consumer-integration.md`.

**Experimental native KaraFun integration, introduced in 0.6.0 and extended in 0.7.0:** connect an existing account through the official, isolated sign-in window in **Sources → KaraFun**. Its first-party engine opens the session; TPV's independent account client checks the session, searches canonical catalog metadata and requests eligible recordings without an embedded vendor application key. Signed-in library results show **KaraFun**, open the ordinary singer dialog and become durable TPV requests. Approved requests prepare and auto-stage without arming a new show. Host Play uses a fresh authorization, verified account-scoped KIT media, one Web Audio clock for its Ogg stems, and timed canvas lyrics over a muted optional backdrop in TPV's singer screen. Pause, resume, seek, Previous, Stop, output recovery, preview and the visual browser mirror share the normal show authority. A denied search or recording request only clears an encrypted sign-in if the session check confirms expiration. Genuine expiration requires sign-in in the KaraFun window.

Remembered sessions use Electron safeStorage only when OS-backed encryption is available; Linux basic_text/plaintext fallback is refused. Restore validates an accepted saved session without opening a browser and retains its opaque account/cache scope. Normal close preserves encrypted records. Explicit sign-out forgets them and silences native playback. On expiry or revocation the host can fill KaraFun’s official form from a previously selected credentials file, then submit it manually. Every performance still requires current authorization. Private cached KITs do not establish permanent/offline rights. Acquisition is bounded to 128 MiB, retained prepared data targets 128 MiB with a pinned active performance, and decoded audio to 512 MiB. Version 0.8.0 adds current-performance per-stem Vocal Mix. Native community playback, pitch/tempo, fixed-mix fallback and distribution/venue terms remain open. Global ratings now use numeric catalog/community keys without imported fingerprints; production needs the compatible validator deployment and no SQL migration. Schema 5 retains schema 4’s native-asset distinction and adds nullable request/history singer identity; older clients refuse the upgraded database.

When a previously connected, enabled source needs a fresh sign-in, the host sees a dismissible notice above playback. Startup checks for renewal and waits for the host to choose **Re-authenticate** before opening the KaraFun sign-in window. With verified credentials on file, KaraBooth submits the visible official form once. The host completes any additional provider prompts. Temporarily unavailable services can retry their saved session from Sources. First-time and explicitly signed-out profiles receive no renewal notice.

Verification separates real account evidence from simulated flows: ordinary official sign-in, session information, canonical search and acquisition of one eligible 5,516,449-byte recording passed, including size/MD5/SHA256 verification and parsing three stems, six artwork members and timing. Generated Ogg playback passed a real muted Electron audio-clock/lyrics test. The complete TPV synthetic account/search/singer/queue/download/player/pause/seek/Previous/sign-out flow also passed. The actual-account TPV Windows rehearsal also passed official sign-in, search, singer selection, queueing, verified preparation, native audio-clock playback with rendered lyrics, pause, seek to 35 seconds, Previous, sign-out fencing and restart without autoplay. It was muted and used a disposable profile; audible sound, full-song listening, physical display/output recovery and native Linux/macOS playback remain separate acceptance gates. The connected TPV mailbox has no new API/SDK approvals; KaraFun's cancellation email gives no access end date, and successful acquisition does not prove plan duration. See the [native integration guide](karafun-native-integration.md).

**Not implemented:** a Google Drive application source for the proposed shared folder. Fully readable local synced media can use ordinary directory import; remote Drive indexing, identity, acquisition and cache behavior require a dedicated connector.

## 13. Quality, verification and release gates

**Plain-language QA guide:** `docs/qa/qa-test-guide.md` is the maintained tester-facing source for a separate Word guide. It explains the 38 specialist findings in ordinary test language and gives 15 scenarios with setup, steps and expected results. It distinguishes automated evidence from unperformed physical-device checks. Generate its Word edition from this Markdown; keep technical reports as supporting evidence.



The 0.3.0 default Windows test run passed 566 checks with four opt-in/platform skips, including five asynchronous-wait regressions; six document-generator checks passed. Linux passed 76 targeted checks and final AppImage launch/version/restart/persistence/no-autoplay. The server passed 50 relay checks including real MySQL transactions and nonempty backup/restore/restart. Actual packaged Windows-to-public-relay-to-browser operations passed, as did real catalog search and immediate yt-dlp acquisition of the owner’s selected recording after queueing. The final package imported all 237 actual MP4s in a disposable library. Muted integration checks cover automatic bumper completion/Skip/silence and restart. These checks do not establish audible mixer output, physical monitor hot-plug, actual phones, non-root Linux sandbox behavior, long-show reliability, macOS or a complete platform support matrix.

The 0.3.1 backdrop update passed type checking and 571 automated tests with four skips. Nine CDG checks include real FFmpeg pixels/audio, palette-index preservation, timing, looping, cancellation and error recovery. An isolated muted Electron rehearsal verified saved default/custom/solid choices across restarts, imported pixels against the actual bundled TPV video, unchanged source files and no rewriting of an existing converted song after a preference change. The Windows 0.3.1 installer and ZIP were built; the actual packaged app passed the same rehearsal using its real bundled resource, and the ZIP payload hashes match. Linux 0.3.1 and macOS packages have not been built. These synthetic CDG checks do not replace real-producer and physical synchronization verification.

Before a live-show release, verify Windows 11 x64, an agreed Linux desktop and macOS on representative hardware, including codecs, installers/signing, external displays, output selection, hot-unplug/reconnect, audio routing, cross-platform shortcuts, screen readers, database upgrades/backups/recovery and long shows. Test real iOS and Android devices, venue Wi-Fi, DNS, firewall and relay outages. Record machine, OS, media fixtures, versions and observed output. No production support claim should be inferred from a unit test or a mockup.

Proposed targets, not measured guarantees: local search p95 below 150 ms for 100,000 indexed versions; committed desktop queue edits under 100 ms; remote p95 below 500 ms on a healthy network; staged local start to audible output under one second; a four-hour show without lost turns or growing drift; audio/lyric synchronization within 100 ms after pause/seek; desktop target 1280 × 800 logical pixels with a usable compact 1024 × 720 mode; and companion layouts from 320 to 1024 CSS pixels. Verify 200% text scaling and WCAG 2.2 AA as design targets.

Acceptance must include: safe local import and relinking; MP3/CDG and ZIP pairing diagnostics; deterministic rounds, holds and manual overrides; no turn loss on preparation failure or repeated callbacks; separate display and explicit recovery; no unintended karaoke after restart, with configured launch bumper treated separately; persistent acknowledgements and concurrent-edit rejection; guest ownership and protection of active performances; LAN and internet disconnect/reconnect behavior; policy enforcement through every route; provider entitlement and capability checks; private-data redaction; and keyboard/touch accessibility. Paid release additionally requires verified subscription, offline-grant and event-replay behavior without cutting a running show.

## 14. Remaining decisions and maintenance

Open decisions include final naming, commercial packaging and provider agreements; account and singer identity methods; profile retention and deletion; policy thresholds and evidence sources; final media engine, supported formats and operating systems; device/disconnect behavior; restore and backup retention; relay ownership, availability and privacy; notification delivery; and the precise hold/reorder/check-in rules. Proposed behavior is not a shipping promise until implemented and verified.

The current implementation, tests and host/singer help should be reviewed whenever this specification changes. Update this Markdown and the corresponding application help and developer documents in the same focused change as behavior. Regenerate the Word specification and visual mockup book from this source, then visually inspect the outputs; do not maintain independent conflicting copies. Preserve the original handoff as historical context, but do not let its old moderation or source-file defaults override the decisions recorded here.

## 15. Interface mockup specification

This section is the editable source for the generated Night and Day mockup deck. Each `mockup` block describes a screen in both themes. A **Current** badge denotes an implemented screen. **Partial** includes current behavior and acceptance work or clearly identified future ideas. **Planned** is a design goal. Mobile singer screens share the web interface and Android/iOS wrappers. Native builds, physical-phone, venue-network and long-show acceptance are tracked separately. The examples use fictional room and singer data.

Maintain the accepted desktop structure: a host workspace and persistent player, a clear singer rotation, uncomplicated singer display, and paired Night and Day designs. Source video/CDG colors stay unchanged; native primary completed lyrics use KaraFun pink. Tooltips appear immediately and include assigned shortcuts when available. Host-only and singer-facing data remain separate.

```mockup-theme
{
  "product": "THE PROPER VOLUME",
  "deck_title": "Karaoke interface mockups",
  "deck_subtitle": "Current screens and planned experiences | Night and Day",
  "host_actions": [
    "palette",
    "search",
    "display",
    "fullscreen",
    "settings"
  ],
  "themes": {
    "Night": {
      "background": "#090f1b",
      "panel": "#101b2b",
      "card": "#1a293d",
      "line": "#34455b",
      "text": "#f3f7fc",
      "muted": "#a8bad0",
      "accent": "#13bbef",
      "selected": "#153b54"
    },
    "Day": {
      "background": "#f4f7fb",
      "panel": "#ffffff",
      "card": "#e9f0f7",
      "line": "#c4d1df",
      "text": "#17283d",
      "muted": "#51657a",
      "accent": "#007fae",
      "selected": "#d7eef9"
    }
  },
  "brand_logos": {
    "Night": {
      "path": "../assets/branding/logo-dark.png",
      "sha256": "f9318a6ea88dae9a4e1bcbc00801c217f7c6b1486b3c25eeab7ee52355ace86c"
    },
    "Day": {
      "path": "../assets/branding/logo-light.png",
      "sha256": "4e7d7a2b3155491f8d4ab073fd41bef3d4b330f23e2a8571d930246ab0be9960"
    }
  }
}
```

```mockup
{
  "id": "D01",
  "title": "Desktop host",
  "status": "Current",
  "description": "Source filtering, configurable search fields, KJ Picks and the singer preview.",
  "layout": "desktop",
  "navigation": [
    "Library",
    "Playlists",
    "Sources"
  ],
  "selected_navigation": "Library",
  "heading": "Song Library",
  "toolbar": "Sort     Filter     Source",
  "import_actions": [
    {
      "icon": "importVideo",
      "label": "Import Video File"
    },
    {
      "icon": "importFolder",
      "label": "Import Custom Directory"
    },
    {
      "icon": "importCdg",
      "label": "Import CD+G / ZIP"
    }
  ],
  "rows": [
    "Popular | Nada Surf | Filesystem | 3:42 | PVOL-0123",
    "Example Song | Sample Artist | Karaoke Nerds",
    "Another Example | Sample Artist | Sample Karaoke Channel",
    "Catalog Example | Sample Artist | KaraFun | 3:04"
  ],
  "side_heading": "Singer Preview / Host Queue",
  "side_rows": [
    "PREVIEW | Works while singer window is hidden",
    "ON STAGE | Alex - Popular",
    "NEXT | Unassigned - Example Song",
    "Automatic next after gap + ready media"
  ],
  "footer_heading": "Now Playing",
  "footer_rows": [
    "Alex | Popular",
    "01:20 / 03:45 | Seek | Volume | Vocal Mix | Applause"
  ],
  "transport_icons": [
    "previous",
    "playPause",
    "stop",
    "skip"
  ],
  "detail": "Queue a recording with or without a singer. Star it to save to KJ Picks. A confirmed missing file is dimmed and needs relinking. Play Song Now is a host action for a ready recording.",
  "host_navigation": [
    "Requests",
    "Singers",
    "Remote Sessions"
  ],
  "sidebar_search": "Search Songs · Ctrl/Cmd+F",
  "row_sources": [
    "local",
    "karaokenerds",
    "youtube",
    "karafun"
  ],
  "provider_colors": {
    "local": "#601CE9",
    "karaokenerds": "#007bff",
    "youtube": "#30070d",
    "karafun": "#d5167a"
  }
}
```
```mockup
{
  "id": "Q01",
  "title": "Requests and rotation",
  "status": "Partial",
  "description": "Host moderation and the singer rotation, with advanced staff actions reserved for later work.",
  "layout": "desktop",
  "navigation": [
    "Library",
    "Playlists",
    "Sources"
  ],
  "selected_navigation": "Requests",
  "heading": "Requests",
  "toolbar": "Pending requests       Request history",
  "rows": [
    "Unassigned | Example Song | Accept / Reject",
    "Jordan | Another Example | Accepted",
    "Alex | A Song for Tonight | Withdrawn",
    "Sam | Example Song | Removed"
  ],
  "side_heading": "Singer Rotation",
  "side_rows": [
    "ON STAGE | Alex",
    "1 | Casey",
    "2 | Unassigned",
    "Delete removes focused waiting request"
  ],
  "footer_heading": "Transport",
  "footer_rows": [
    "Named singer limit: 3 requests",
    "Rotation: fair singer turns"
  ],
  "transport_icons": [
    "previous",
    "playPause",
    "stop",
    "skip"
  ],
  "detail": "The host may queue without a singer, then assign/change/clear later. Prepared edits retain request ID and slot. Unassigned turns use independent FIFO fair-round places; guest ownership stays fixed.",
  "host_navigation": [
    "Requests",
    "Singers",
    "Remote Sessions"
  ]
}
```

```mockup
{
  "id": "K01",
  "title": "Host and staff companions",
  "status": "Planned",
  "description": "Future staff surfaces for authorized transport and request moderation.",
  "layout": "phones",
  "phone_titles": [
    "Host companion",
    "Staff moderation"
  ],
  "phone_subtitles": [
    "Current show",
    "Requests waiting"
  ],
  "phone_rows": [
    [
      "Alex | Popular",
      "Next: Casey",
      "Play/Pause",
      "Stop / Skip",
      "Audio controls"
    ],
    [
      "Casey | Example Song",
      "Accept / Reject",
      "Jordan | Another Example",
      "Singer notes | staff only",
      "Rotation status"
    ]
  ],
  "detail": "The full Host, Co-host and Moderator roles and these companion apps are not implemented."
}
```

```mockup
{
  "id": "S01",
  "title": "Singer join and request",
  "status": "Partial",
  "description": "Join by name, request songs, applaud and share photos. Native devices still need verification.",
  "layout": "phones",
  "phone_titles": [
    "Join the show",
    "Request a song"
  ],
  "phone_subtitles": [
    "Host shared link",
    "Browse loaded songs"
  ],
  "phone_rows": [
    [
      "Your name",
      "Casey",
      "Join the show",
      "Access lasts for this page",
      "Ask host for help after reload"
    ],
    [
      "Search songs",
      "Popular | Nada Surf",
      "Request",
      "Applause | 3 credits · 24 points",
      "Share a photo | Send to display"
    ]
  ],
  "detail": "Local invitations require trusted venue HTTPS and DNS; internet sessions use the host’s queue.thepropervolume.com link. Persistent accounts remain planned; real-device native joining and network permissions require acceptance."
}
```

```mockup
{
  "id": "S02",
  "title": "Singer discovery and queue",
  "status": "Partial",
  "description": "A singer sees their own request status and can withdraw eligible requests.",
  "layout": "phones",
  "phone_titles": [
    "Song library",
    "Your requests"
  ],
  "phone_subtitles": [
    "Loaded songs",
    "Live status"
  ],
  "phone_rows": [
    [
      "Search loaded songs",
      "Example Song | Sample Artist",
      "Request",
      "Load more songs",
      "Ask for a missing song"
    ],
    [
      "Example Song | Queued",
      "Withdraw",
      "Another Example | Next in queue",
      "Queued turns can be reordered",
      "Away 1-60 min / Return now"
    ]
  ],
  "detail": "Current: statuses, withdrawal and own timed availability. One future request while away. Planned: wait estimates and notifications."
}
```

```mockup
{
  "id": "O01",
  "title": "Singer display",
  "status": "Current",
  "description": "A viewport-fitted singer screen with booth branding, a scrolling announcement and a brief applause cue.",
  "layout": "display",
  "display_title": "THE PROPER VOLUME",
  "display_subtitle": "Your host booth name · Logo size 50vw",
  "display_cue": "Applause",
  "display_next": "Coming up: Casey / Jordan · Scrolling banner at top or bottom",
  "detail": "The hidden singer renderer supplies the preview. Booth can show a brief upper-left Applause badge after an accepted clap. Reduce Motion keeps the badge static. Logo size and announcement expiry are configurable."
}
```

```mockup
{
  "id": "D08",
  "title": "Preferences and audio controls",
  "status": "Current",
  "description": "Grouped, collapsible preferences keep essential show controls in the workspace.",
  "layout": "settings",
  "navigation": [
    "Appearance",
    "Library & Sources",
    "Queue & Rooms",
    "Audio",
    "Displays",
    "Integrations",
    "Keyboard Shortcuts",
    "Updates & Support",
    "Advanced Settings"
  ],
  "selected_navigation": "Audio",
  "heading": "Audio",
  "toolbar": "Search preferences",
  "rows": [
    "Output Device | Explicit device or system default",
    "Applause Volume | 75%",
    "Pause Interval | 2 seconds · Automatic next on",
    "Bumper on launch | Enabled",
    "Bumper between songs | Enabled",
    "Fade-in | 1000 ms · Range 500–1700",
    "Automatic track | Bumper De Sofá",
    "Built-in tracks | Optional · Up to 5 custom files"
  ],
  "side_heading": "Other groups",
  "side_rows": [
    "Appearance | Theme, accent, font, layout, preview",
    "Queue & Rooms | Rotation, approval, singer limit, remote access",
    "Library & Sources | Search sources, metadata, downloads and settings",
    "Singer Display | Booth name, logo size, banner"
  ],
  "footer_heading": "Preferences",
  "footer_rows": [
    "Cancel",
    "Save preferences"
  ],
  "detail": "The hidden singer renderer provides preview and audio. After each song, Booth waits for the bumper to stop and the next recording to be ready. Physical sound remains unverified."
}
```

```mockup
{
  "id": "B01",
  "title": "Account and billing",
  "status": "Planned",
  "description": "Future host or venue subscriptions; singers participate without a required paid subscription.",
  "layout": "panels",
  "heading": "Account and billing",
  "toolbar": "Future account and service settings",
  "rows": [
    "Host or venue account | Sign in and manage account",
    "Subscription | Plan, renewal and payment settings",
    "Provider access | Separate catalog entitlements",
    "Devices and offline access | Subject to provider terms"
  ],
  "side_heading": "Singer participation",
  "side_rows": [
    "Join a show without purchasing a subscription",
    "Optional profile and personal lists",
    "Review privacy and account controls"
  ],
  "footer_heading": "Release gate",
  "footer_rows": [
    "TPV account subscriptions and billing are not implemented"
  ],
  "detail": "Pricing, purchases, external provider access and entitlement models require separate product decisions."
}
```

```mockup
{
  "id": "P01",
  "title": "Song availability and age policy",
  "status": "Planned",
  "description": "Future host-facing controls for policy, visibility and age-appropriate catalog access.",
  "layout": "panels",
  "heading": "Song availability",
  "toolbar": "Show policy   /   Audience settings",
  "rows": [
    "Allowed songs | Select available versions",
    "Excluded songs | Hide selected versions",
    "Age restricted show | Apply content rules",
    "Unrated or uncertain | Hidden until rated"
  ],
  "side_heading": "Guest catalog",
  "side_rows": [
    "Only policy-eligible songs appear",
    "Apply policy on direct requests",
    "Keep host-only notes private"
  ],
  "footer_heading": "Policy",
  "footer_rows": [
    "Domain filtering exists; a complete host policy interface is planned"
  ],
  "detail": "The preview describes the intended interface; existing policy rules do not constitute full moderation or account permissions."
}
```

```mockup
{
  "id": "A01",
  "title": "Local control API",
  "status": "Partial",
  "description": "The owner can read show and library data, open settings, and opt in to queue changes.",
  "layout": "panels",
  "heading": "Local control",
  "toolbar": "API access and integrations",
  "rows": [
    "Local API | Authenticated access on this computer",
    "Read | Show, queue, library and settings",
    "Change queue | Separate opt-in",
    "Navigate | Preferences and Keyboard Shortcuts",
    "Credentials | Owner-only, rotated each start"
  ],
  "side_heading": "Authority",
  "side_rows": [
    "No second database writer",
    "Authenticate every API operation",
    "Single host authority",
    "Install CLI to PATH | User scope"
  ],
  "footer_heading": "Planned Control",
  "footer_rows": [
    "Playback and provider commands",
    "Events and user-scoped tokens"
  ],
  "detail": "The actual Windows and Linux packages passed private-profile read/navigation and lifecycle checks. Windows and Linux bundled-wrapper/package verification passed; full mutations and broader permissions are not implemented."
}
```

```mockup
{
  "id": "S06",
  "title": "Singer library and planning",
  "status": "Planned",
  "description": "Future personal favorites and early song lists do not reserve a live turn.",
  "layout": "phones",
  "phone_titles": [
    "My songs",
    "Plan for a show"
  ],
  "phone_subtitles": [
    "Favorites and memory",
    "A list is not a request"
  ],
  "phone_rows": [
    [
      "Favorites",
      "Example Song | Sample Artist",
      "Remembered key | future",
      "Playlists",
      "Private singer preferences"
    ],
    [
      "Friday song ideas",
      "Another Example",
      "A Song for Tonight",
      "Request after joining",
      "No queue turn is reserved"
    ]
  ],
  "detail": "The current desktop has host-managed playlists and history. Personal accounts, favorites, remembered settings and prearrival lists remain planned."
}
```

```mockup
{
  "id": "S08",
  "title": "Duet and group invitations",
  "status": "Planned",
  "description": "Future group invitations require an explicit response and create one shared performance.",
  "layout": "phones",
  "phone_titles": [
    "Invite a singer",
    "Respond to invitation"
  ],
  "phone_subtitles": [
    "One shared song",
    "Your choice"
  ],
  "phone_rows": [
    [
      "Example Song",
      "Lead singer: Casey",
      "Invite Jordan",
      "Waiting for response",
      "Cancel invitation"
    ],
    [
      "Casey invited you",
      "Example Song",
      "Accept",
      "Decline",
      "No turn until confirmed"
    ]
  ],
  "detail": "Hosts can already assign a group to one turn. This design covers future singer-initiated invitations, acceptance and decline."
}
```

## YouTube acquisition and playback

**YouTube download sign-in:** The host can select a local Netscape-format cookies file in Caching & Filesystem preferences. The default location is `cookies.txt` in the app data folder. The host can turn off file use. Booth reads the file for YouTube video downloads and keeps credentials and their default-redacted path out of catalog search and remote room projections. Configuration imports preserve the destination machine’s cookie preferences.

**Available:** Song Library combines local and exact Karaoke Nerds/YouTube catalog identities. An approved queued request immediately dispatches permanent acquisition through a serial yt-dlp queue, deduplicating requests for the same version. Manual URL additions save metadata only. A host may explicitly choose Download Video before queueing. Accepted/staged requests missing their media reconcile on restart. The host selects the permanent base folder, a verified Stable or Nightly yt-dlp build, or a custom executable. Booth prepares the managed build on first use or from Preferences and checks FFmpeg availability. Debian installs FFmpeg as a package dependency. Waiting jobs can be cancelled and failed downloads explicitly retried. A normal failure does not create an automatic retry loop or remove the singer request. Uncertain cleanup preserves the affected staging files for host review. Unrelated downloads can continue. A prepared recording retains its existing identity. Completed downloads never autoplay.

**0.10.6 catalog reader:** the shared MySQL service revalidates its search snapshot with a primary-key revision query before reloading the full recording data. Exact artist and verified brand filters use sorted in-memory indexes. Freshness timestamps can advance without invalidating a page cursor when the recording revision is unchanged. Concurrent requests share revalidation, and a failed revalidation reports unavailability. The upstream refresh gate remains independent of reads.

**0.10.13 catalog access:** Desktop Song Library and the dedicated Karaoke Nerds source continue through match pages. An authenticated singer can use Load More Songs to continue the same desktop-backed search in a room. Linode III is the central updater. It checks hourly, makes at most one upstream request per rolling 24 hours, and retains the last complete snapshot after a failed refresh. An imported snapshot with unknown attempt history can transition through a verified handoff and a full 24-hour quiet period. Its freshness remains unknown until a real refresh succeeds.

**0.10.14 desktop updates:** Preferences → Updates & Support offers Notify me on startup, Download and Install, Download Only, and Do Nothing. Karaoke Core verifies release signatures and downloaded packages for KaraBooth and KaraStudio. Booth starts the approved installation path only after a normal quit has saved the show and closed its rooms. A writable AppImage can replace itself atomically. Windows setup, macOS PKG and Debian hand off to the platform installer. Portable Windows ZIP updates are opened manually. The platform continues to enforce its native signature and authorization checks.

**0.10.38 CLI upgrades:** With an authenticated connection to the running desktop, `karabooth-cli upgrade` checks the signed feed, waits for verified download, and requests the same normal installer handoff for the desktop and its bundled CLI. Active or paused karaoke, rooms and imports must finish before the desktop exits. The command returns the selected version and acceptance status. The installed CLI version can be checked after the installer completes.

**Analytics:** Preferences → Updates & Support → Analytics hosts the off-by-default local show activity opt-in and links to the details of how the relay processes this signal. Windows Setup offers the same consent choice for the installing account’s default profile under Privacy. Selecting it also initializes incident sharing for a new profile. Setup keeps existing incident-sharing settings, and silent updates preserve the saved choices. Changes to local show activity in Preferences apply immediately on this installation. See [Analytics](internet-sessions.md#analytics).

**Filesystem sources** — Sources and File let hosts manage individual recordings and recursive imports. Removal previews the affected folder and count, requires confirmation and keeps files on disk. Queued or playing selections must be cleared first. The importer applies saved [filename templates](metadata-templates.md) on the first pass, including paired lyrics and TPV Kits.

**Discover** — Collections and View open [catalog browsing](host-workspace.md#discover). **File → Refresh Discover Metadata**, the refresh button beside **Collections**, **Catalog → Refresh**, `karabooth-cli collections refresh` (also `library refresh`) and the Home Assistant **Refresh Discover Metadata** button share one background check. Home Assistant requires additional host controls. Manual checks preserve the current view, filters and sort order. The desktop checks for revised tags on launch, refreshes periodically, and matches recordings locally. Unclassified songs remain visible. Each verified edition replaces the previous cache atomically. Show exclusions and source settings apply before counting matches.

**Windows Setup photo display** — In interactive Windows Setup, **Allow live photos (bypass photo review)** lets guests display photos without host approval. New profiles require review by default. On an upgrade, an explicit change applies to the installing account at the next launch if its saved preferences have not changed in the meantime. Silent upgrades and untouched controls preserve your settings. Change this later under **Preferences → Queue & Rooms → Photo Display** or run `karabooth-cli settings set photoReviewRequired true` to require review again.

**Update checks:** Help → Check for Updates gives the host a manual check in every update mode, including Do Nothing. Notify me on startup shows a notice in the host window when Booth finds a verified update. Download and Install and Download Only show download status in Preferences → Updates & Support. Download and Install prepares the update for a normal quit, and Download Only leaves it ready for the host to install.

**Desktop Help menu:** About opens a native dialog with the Booth icon, full product name, running version and publisher. What's New opens the maintained latest release notes. Resources offers Download Mobile App and Download KaraStudio Desktop App. Both open fixed official pages in the default browser. On macOS the application menu's About item opens the same dialog.

Mapped brands use `BASE/karaokenerds/Brands/BRAND_SLUG/ARTIST/ARTIST - TITLE.mp4`; plain links/unmapped brands use `BASE/youtube/ARTIST/ARTIST - TITLE.mp4`. Safe names and exclusive publication prevent overwrite; a video-ID suffix is used only for an occupied name. A verified ownership/fingerprint sidecar is required to reuse unattached cache files. Same song, request and history identities are retained. Cached media uses normal output selection, transport, timeline and offline playback. Downloads never arm a new show; an already running show can advance when ready. Missing or changed files require deliberate recovery. Complete files survive restart and app exit and need separate media backup.

The separate embedded preview still uses system audio and requires internet; it remains outside the show and does not download. Version 0.5.0 implements bounded, karaoke-filtered YouTube metadata search with channel approvals/blocklists, Takeout subscription import and receipt-validated singer selection through the normal request/download authority. YouTube account login remains planned. The earlier installed tools downloaded the owner's video and verified H.264/AAC with zero-network reuse; that historical check does not verify every new search result. Real show output, each recording's acquisition, supported platforms and packaged tool distribution remain verification work. Version 0.6.0 adds experimental native KaraFun account, queue and playback; public provider metadata discovery and partner catalog adapters remain separate capabilities. The official partner routes still need KaraFun OEM terms, Stingray credentials/terms and Sunfly SDK/trial approval. Native account/media evidence is recorded in the integration guide.


```mockup
{
  "id": "D09",
  "title": "Shared catalog connection",
  "status": "Partial",
  "description": "Host discovery uses public read-only search by default or an optional private profile; freshness remains explicit.",
  "layout": "settings",
  "navigation": [
    "Shared Catalog",
    "Appearance",
    "Queue Management",
    "Audio Controls"
  ],
  "selected_navigation": "Shared Catalog",
  "heading": "Shared Karaoke Nerds Catalog",
  "rows": [
    "Use shared catalog | Public read-only default",
    "Choose configuration | Optional private profile",
    "Check connection | Separate from saving",
    "Catalog freshness | Unknown until verified"
  ],
  "side_heading": "Offline behavior",
  "side_rows": [
    "Previously saved searches | Available after restart",
    "New searches | Connection required",
    "Authentication rejected | Replace client configuration"
  ],
  "footer_heading": "Preferences",
  "footer_rows": [
    "Cancel",
    "Save preferences"
  ],
  "detail": "Illustrative connection state. The Linode updater refreshes the shared snapshot on its own schedule. Freshness reflects the last successful fetch."
}
```

```mockup
{
  "id": "D10",
  "title": "Internet singer session",
  "status": "Partial",
  "description": "Start a hosted singer session with an editable short address and a public join link.",
  "layout": "panels",
  "heading": "Remote Sessions",
  "toolbar": "Internet singer requests at queue.thepropervolume.com",
  "rows": [
    "Session name | proper-volume",
    "Start Session | Explicit host action",
    "Singer link | queue.thepropervolume.com/proper-volume",
    "Copy Link | Share with your guests",
    "End Session | Revoke internet access"
  ],
  "side_heading": "Connected Singers",
  "side_rows": [
    "Casey | Joined",
    "Jordan | Joined",
    "Remove Access | Revoke current session"
  ],
  "footer_heading": "Anyone with this link can join",
  "footer_rows": [
    "Keep the booth running",
    "Local queue remains authoritative"
  ],
  "detail": "Illustrative session. Temporary network loss keeps the same receipt scope; End or replacement invalidates its generation. Accounts, paid providers and physical-device verification remain separate."
}
```

### Application icon review

The owner selected **Microphone Play** on 13 November: a vintage microphone inside an orange and pink play outline, with navy and gray details. The palette is orange `#F68713`, pink `#ED0D63`, navy `#131457` and gray `#E9E9E9`. The application icon contains no text. The default installed icon is the original navy mark on a white rounded tile; matching light and dark exports remain available. The full logo reads **TPV / KARAOKE BOOTH**. Committed `assets/branding` masters and reproducible exports cover Windows ICO/NSIS, macOS ICNS, Linux PNGs, web favicons, horizontal wordmarks and mobile/adaptive icons. Actual Windows app, installer and uninstaller resources and the installed Day/Night logos passed verification; Linux payload checks and macOS 0.4.4 bundle/signature checks passed. Native Dock/launcher appearance and remaining platform installation checks are still open. Host-selected singer-display logos remain independent. See `docs/app-icon-options.md` and `assets/branding/README.md`. Velvet Script, the standalone V and earlier alternatives are retained as historical explorations.

```mockup
{
  "id": "D11",
  "title": "Lyric backdrop preferences",
  "status": "Current",
  "description": "Choose the background for new CDG and LRC conversions.",
  "layout": "settings",
  "navigation": [
    "Appearance",
    "Library Settings",
    "Singer Display",
    "Audio Controls"
  ],
  "selected_navigation": "Singer Display",
  "heading": "Singer Display",
  "rows": [
    "Lyric Backdrop | TPV Animated Backdrop (Version 3)",
    "Other choices | Solid Background / Custom Video",
    "Custom video | Choose a local MP4",
    "Animation audio | Silent; paired MP3 only",
    "Applies to | New CDG and LRC imports",
    "LRC lyrics | Timed lines with paired audio"
  ],
  "side_heading": "Related Settings",
  "side_rows": [
    "Logo and next singers | Separate display choices"
  ],
  "footer_heading": "Preferences",
  "footer_rows": [
    "Cancel",
    "Save preferences"
  ],
  "detail": "Bundled animation loops behind CDG graphics and timed LRC lines. Reimport a pair to change its backdrop. Ordinary video stays unchanged. Singer Display also offers booth name, live logo preview/10–85vw sizing and timed top/bottom banner."
}
```

## Historical Recording Ratings

**Available in 0.10.3 source:** exact recordings receive 1–10-star host ratings. A click saves immediately and closes the control only on confirmation; a failed save leaves it open with an error. Clear My Rating removes the vote. YouTube/Karaoke Nerds uses its case-sensitive YouTube ID. KaraFun uses `karafun:catalog:NUMERIC_ID` or `karafun:community:NUMERIC_ID` without an imported fingerprint. The matching validator is deployed on Linode III. Live disposable-voter lookup, vote, update and withdrawal checks passed in both namespaces on 15 November, with no retained test votes or SQL changes. Identified recordings use the authenticated global MySQL-backed service. A source-less file uses its imported SHA256 and stores its vote in local schema-5 `show.sqlite` (the rating table was introduced in schema 3), works offline and never sends its path or local fingerprint to the shared service. Identical contents share that local score; different converted CDG outputs can have different fingerprints. Provider metadata edits never merge distinct recordings.

The host lookup router returns per-key storage/write capability so local votes remain available when a remote profile is absent or shared lookup fails. A failed global write is never reclassified as a successful local save. Global writer identity comes from a separately provisioned private host credential; readers/public lookup cannot vote or see voter identities. One current vote is replaced or cleared explicitly. This is a host-installation vote, not an individual singer account; remote singer voting and cross-device person ownership remain planned.

The 0.4.0 workspace and keyboard behavior is documented in `docs/host-workspace.md`. Source-based Windows regressions and live QA-only service tests cover public catalog discovery, host voting, restart persistence, permissions, menu routing, template saving, transport readiness and shortcut capture. Physical display/audio/phone and native installation checks remain separate.

```mockup
{
  "id": "D12",
  "title": "Keyboard shortcut editor",
  "status": "Current",
  "description": "Wide grouped shortcut editing with multiple bindings, conflicts and immediate saved reset.",
  "layout": "panels",
  "toolbar": "Click a binding to record a replacement; Add assigns another shortcut.",
  "heading": "Application",
  "rows": [
    "Search Song Library | Ctrl+F, Cmd+F",
    "Open Preferences | Ctrl+Comma, Cmd+Comma, Alt+Comma",
    "Keyboard Shortcuts | Ctrl+Slash, Cmd+Slash, F1"
  ],
  "side_heading": "Playback and Queue",
  "side_rows": [
    "Play/Pause | Spacebar",
    "Host Full Screen | F11",
    "Singer Full Screen | F, Shift+F",
    "Previous | Unassigned",
    "Remove Waiting Request | Delete, queue only"
  ],
  "footer_heading": "Customization",
  "footer_rows": [
    "Reset to Defaults | Restore and save all defaults",
    "Edit custom shortcuts | Open keybindings.json"
  ],
  "detail": "Save Shortcuts applies the draft independently from other preferences. Printable custom bindings do not steal text entry, and shortcut capture does not trigger app actions."
}
```

```mockup
{
  "id": "D13",
  "title": "Song sources",
  "status": "Partial",
  "description": "Imported folders, Karaoke Nerds, curated YouTube discovery, and KaraFun and Party Tyme consumer connections.",
  "layout": "panels",
  "toolbar": "Show in Search | My Sources · Karaoke Nerds · YouTube · KaraFun · Party Tyme",
  "heading": "KaraFun Account",
  "rows": [
    "Sign In | Official account window",
    "Session | OS-encrypted; verified restore after restart",
    "Library Search | Choose singer and queue",
    "Preparation | Private cache; no autoplay"
  ],
  "side_heading": "YouTube Karaoke Search",
  "side_rows": [
    "Query | Adds karaoke automatically",
    "Channels | Karaoke hints / Approved only",
    "Curate | Block ID or import subscriptions",
    "Choose Singer | Queue permanent download"
  ],
  "footer_heading": "Party Tyme Premium",
  "footer_rows": [
    "Connect | Private credentials file",
    "Search and Queue | Consumer recordings",
    "Play | Fresh account check every time"
  ],
  "detail": "Source switches hide eligible results without disconnecting accounts or stopping queued songs. Party Tyme Premium joins the unified queue and uses yellow rows."
}
```
```mockup
{
  "id": "D14",
  "title": "Search sources in Preferences",
  "status": "Current",
  "description": "Choose which playable sources participate in library search.",
  "layout": "panels",
  "toolbar": "Preferences | Search Sources",
  "heading": "Library & Sources",
  "rows": [
    "My Sources | Filesystem",
    "Community | Karaoke Nerds",
    "Commercial | KaraFun and Party Tyme",
    "Unmanaged | YouTube"
  ],
  "side_heading": "Search Results",
  "side_rows": [
    "Default song sort | Date Added ↓"
  ],
  "footer_heading": "Preferences",
  "footer_rows": [
    "Cancel | Save preferences"
  ],
  "detail": "The keyboard search shortcut focuses Search preferences while this dialog is open."
}
```


```mockup
{
  "id": "D15",
  "title": "YouTube karaoke discovery",
  "status": "Current",
  "description": "Curated candidates, channel rules and deliberate queueing through singer selection.",
  "layout": "panels",
  "toolbar": "Song Library | Query includes karaoke | All Songs",
  "heading": "YouTube Karaoke",
  "rows": [
    "Example Song | Sample Artist | Karaoke channel hint",
    "Original video title | Suggested metadata",
    "Duration | 3:45 | Eligible non-live video",
    "Choose Singer | Open ordinary queue dialog"
  ],
  "side_heading": "Channel Rules",
  "side_rows": [
    "Mode | Approved channels only",
    "Approved | Channel ID / @handle",
    "Blocked | IDs override approvals",
    "Import | Takeout CSV or JSON"
  ],
  "footer_heading": "Acquisition",
  "footer_rows": [
    "Approved request | Permanent yt-dlp download",
    "Playback | First Play; next songs follow the gap"
  ],
  "detail": "Curated candidates share the global result list and queue menu. Receipts reject stale results; approved requests dispatch yt-dlp and auto-stage. Preparation alone never arms a new show. Video/channel hints do not guarantee quality."
}
```

```mockup
{
  "id": "D16",
  "title": "Song and artist blacklist",
  "status": "Current",
  "description": "Host-wide metadata rules hide every matching recording while preserving per-show policy.",
  "layout": "settings",
  "navigation": [
    "Appearance",
    "Song and Artist Blacklist",
    "YouTube Search",
    "Singer Display"
  ],
  "selected_navigation": "Song and Artist Blacklist",
  "heading": "Song and Artist Blacklist",
  "rows": [
    "Artist to blacklist | Sample Artist | Add",
    "Artists | Example Artist | Remove",
    "Song Artist | Another Artist",
    "Song Title | Example Song | Add",
    "Songs | Another Artist - Example Song | Remove"
  ],
  "side_heading": "Matching Scope",
  "side_rows": [
    "All sources and recording versions",
    "Complete artist/title identities",
    "Host settings across shows",
    "Context menu | Blacklist song / artist"
  ],
  "footer_heading": "Preferences",
  "footer_rows": [
    "Cancel",
    "Save Preferences"
  ],
  "detail": "Rules normalize case and typographic spacing without substring matching. Existing requests remain visible for recovery. Global rules never rewrite a show-specific allowlist."
}
```

```mockup
{
  "id": "D17",
  "title": "LAN singer-screen sharing",
  "status": "Current",
  "description": "Read-only lyric visuals on venue browsers, separate from singer request admission.",
  "layout": "panels",
  "toolbar": "Remote Sessions | LAN Singer Screens",
  "heading": "Host Sharing Controls",
  "rows": [
    "Sharing | Start after each Windows launch",
    "Port | 4051",
    "Address | http://192.168.1.20:4051",
    "Viewers | 3 of 64 | Illustrative",
    "Stop Sharing | Close listener only"
  ],
  "side_heading": "Viewing Browser",
  "side_rows": [
    "Singer screen | Same captured lyrics",
    "Audio | Host output only",
    "Renderer unavailable | Waiting screen",
    "Network loss | Reconnect"
  ],
  "footer_heading": "Separate Request Link",
  "footer_rows": [
    "Viewing address | No queue or host controls",
    "Remote Session | Use invitation to request"
  ],
  "detail": "Windows leaves sharing off at launch. While running, verified Private addresses and loopback are available. Network trust is rechecked every 30 seconds. The host preview works independently."
}
```

```mockup
{
  "id": "D18",
  "title": "KaraFun vocal mix",
  "status": "Partial",
  "description": "Independent live levels for each stem actually supplied by a native KaraFun recording.",
  "layout": "panels",
  "toolbar": "Host Transport | Vocal Mix",
  "heading": "Vocal Mix - Current Recording",
  "rows": [
    "Instrumental | 100%",
    "Backing Vocals 1 - High | 65%",
    "Backing Vocals 2 - Low | 100%",
    "Lead Vocals 1 - Alex | 40%",
    "Lead Vocals 2 - Casey | 0%"
  ],
  "side_heading": "Per-Performance Controls",
  "side_rows": [
    "Live levels | Keep one playback clock",
    "Master Volume | Whole output",
    "Pause / seek / Previous | Retain mix",
    "New performance / Stop | Reset"
  ],
  "footer_heading": "This Song Only",
  "footer_rows": [
    "Reset This Song | Instrumental/backing 100%, lead 0%",
    "Done | Keep playing with current levels"
  ],
  "detail": "Host-only, authorized current generation. Unknown stems remain Other Audio; mixed voices cannot be separated. Synthetic five-stem audio and hidden-window controls verified. Physical mixer and real duet listening remain acceptance work."
}
```


```mockup
{
  "id": "M01",
  "title": "Mobile Catalog and My Music",
  "status": "Partial",
  "description": "Search public catalogs or a joined room. Save versions to device-local playlists.",
  "layout": "phones",
  "phone_titles": [
    "Search",
    "Playlists"
  ],
  "phone_subtitles": [
    "Song or artist",
    "Saved on this device"
  ],
  "phone_rows": [
    [
      "Source Filter | All · Karaoke Nerds · KaraFun",
      "Popular | Nada Surf · Karaoke Nerds",
      "Song Actions | Queue or Save to Playlist",
      "Load More Songs | Next catalog page",
      "Rooms · Search · Queue · Playlists · Account"
    ],
    [
      "Starred Songs | 2 saved recordings",
      "Warm-up Songs | 4 songs",
      "New Playlist | Create a named list",
      "Find in Room | Search the connected host",
      "Rooms · Search · Queue · Playlists · Account"
    ]
  ],
  "detail": "The available provider list depends on whether the singer is browsing or connected. The header mark glows in the selected theme during a confirmed connection. Only a joined desktop host can queue requests. Starred and named lists remain on the device."
}
```

```mockup
{
  "id": "M02",
  "title": "Mobile Room Discovery and Account",
  "status": "Partial",
  "description": "Join a host with a room code or nearby suggestion. Manage your display name and optional Booth account.",
  "layout": "phones",
  "phone_titles": [
    "Rooms",
    "Account"
  ],
  "phone_subtitles": [
    "Discover a live room",
    "Singer identity and catalogs"
  ],
  "phone_rows": [
    [
      "Nearby · Live | Friday Night Karaoke",
      "Join Room | Confirm the host and your name",
      "Join with a Code | Room code or invitation",
      "Recently Joined | Return to an earlier room",
      "Rooms · Search · Queue · Playlists · Account"
    ],
    [
      "Profile | Guest or signed-in Booth account",
      "Display Name | Shown to hosts",
      "Sign In / Create Account | Optional",
      "Appearance · Browse Sources | Set preferences",
      "Rooms · Search · Queue · Playlists · Account"
    ]
  ],
  "detail": "Network discovery can suggest rooms. A verified native QR invitation joins using a saved singer name and current rules agreement. A Room Tips setting explains the microphone menu, Catalog and Queue."
}
```

```mockup
{
  "id": "M03",
  "title": "Mobile Queue and Now Playing",
  "status": "Partial",
  "description": "See your request status, the room’s rotation, and the current performance from a compatible host.",
  "layout": "phones",
  "phone_titles": [
    "Queue",
    "Now Playing"
  ],
  "phone_subtitles": [
    "Friday Night Karaoke",
    "The host’s current performance"
  ],
  "phone_rows": [
    [
      "Now Playing | Song title and singer",
      "Your Turn | Position 3 · Queued",
      "Coming Up | Song title · Performer",
      "Preparing | Host is preparing the recording",
      "Withdraw | Available for your eligible request"
    ],
    [
      "Song Title | Artist · Sung by Casey",
      "Playback Progress | Elapsed and duration",
      "Applaud | When enabled by the host",
      "Star | Save to your Starred Songs",
      "Up Next | Next song and performer"
    ]
  ],
  "detail": "Updated hosts project bounded, read-only song, display name, and timing data for admitted singers. Earlier hosts still show the singer’s own request statuses."
}
```

```mockup
{
  "id": "M04",
  "title": "Mobile Launch and Sign-In",
  "status": "Partial",
  "description": "The native launch uses The Proper Volume website’s centered offset blocks. Sign-in starts with an email address.",
  "layout": "phones",
  "phone_titles": [
    "Welcome",
    "Sign In"
  ],
  "phone_subtitles": [
    "Karaoke Booth microphone mark",
    "Optional Booth account"
  ],
  "phone_rows": [
    [
      "Continue as Guest | Browse and join rooms",
      "Sign In / Create Account | Optional",
      "Karaoke Booth | Find a song and join a host"
    ],
    [
      "Email Address | Continue to check account",
      "Password | Returning account",
      "Create Account | New email",
      "Email Me a Sign-In Link | Optional",
      "Continue as Guest | Return to room discovery"
    ]
  ],
  "detail": "Only native launch uses the offset blocks. iOS adds the homepage stage haze; Android uses a solid navy system launch. Account creation verifies email ownership. Distribution and physical-device checks are tracked separately."
}
```

## Show reliability

Invalid Tracks identifies a provider recording by service and source identity or a local library recording by saved version. Exclude it from catalog results and requests, keep other versions and preserve completed history. Count real preparation failures in memory for this show, never status reads. On three failures or detected playback failure, remove affected turns, log an incident, alert the host and notify applicable singers privately. Monitor active playback only. A recording that stops advancing for 30 seconds can be skipped. If the shared KaraFun or TPV Kit audio clock stops advancing for five seconds, pause the turn and report the output interruption. Keep the recording available and let the host resume. Unclean quits are detected at next launch. Local incident details, optional feedback and issue references stay in a separate SQLite database. The optional developer counter receives only category, app version and platform with no automatic retries.

## Home Assistant controls and sensors

Under **Preferences → Integrations → Home Assistant**, enable additional controls only for a trusted paired installation. Use **Advanced Options** to open home-assistant.yaml and customize names and visibility. Choose **Edit → Reload Home Assistant Options** after saving. Private choices and confirmations stay on the host. See the [YAML example and permissions](local-control-api.md#choose-home-assistant-controls).
