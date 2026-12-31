# KaraBooth architecture

KaraBooth hosts a show locally in Electron. A separate singer window renders the performance, and guest clients can follow the show and submit requests through a room. The desktop host remains authoritative for the show when either room transport is active.

| Area | Implementation |
| --- | --- |
| Show rules, queue and policy | `src/domain/` and `src/main/` |
| Desktop host and singer display | `src/renderer/`, `src/display/` and `src/preload/` |
| Guest protocol, room transports and singer clients | `src/remote/`, `src/relay/` and `src/mobile/` |
| Local control API and CLI | `src/control/` |
| Shared catalog and ratings services | `src/catalog/`, `src/ratings/` and their runbooks under `deploy/` |

## Show authority and recovery

Electron main owns SQLite writes, local media paths, provider accounts, network listeners and child processes. The isolated, sandboxed host and display renderers use narrow preload bridges. Main validates caller identity and command input before applying domain rules. Validated commands commit before acknowledgement. Expected revisions, host epochs, receipts and playback generations fence retries and stale callbacks. The relay, CLI and singer clients route changes through the show authority.

The show database uses SQLite WAL and synchronous FULL. The current schema is version 10, defined in [schema-migrations.ts](../src/main/schema-migrations.ts). Main reserves the writer before taking a verified pre-upgrade snapshot and applying transactional migrations. Older apps need a compatible pre-upgrade snapshot to read a show whose schema has advanced. Main creates a new host epoch on startup and restores interrupted karaoke paused.

**File → Save Session As…** writes a standalone SQLite show snapshot with the `.json.pbj` extension. Opening an associated file and **File → Load Session…** use the same confirmation and restore flow. Booth validates a private copy, closes active room and playback services during restart, and saves a verified snapshot of the current show before installing the replacement. Session files carry media references. Back up referenced media, profile settings and keybindings separately. See [database safety](show-database-safety.md) for the migration and restore invariants.

## Queue and playback

A request can be assigned to a singer or left unassigned by the host. Each unassigned request occupies its own FIFO slot in the eligible round. Authenticated guest requests are bound to their room singer, and provider receipt validation and policy checks apply to assigned and unassigned requests. Changing the singer or recording of an eligible entry preserves request identity. Removing a singer archives their record while preserving requests, history, points and playlists. Pending, accepted, staged or playing requests involving the singer block archiving. Archived singers cannot resume guest access.

Approved requests can stage without starting karaoke. The staged turn respects queue authority and show policy. `ShowAdvance` handles the next turn after natural completion or a confirmed skip, waiting for the show gap and media readiness. **Start queued songs automatically** can also arm playback when a new request is approved. Stop, pause and device loss cancel delayed starts. A recording that fails preparation or cannot decode before playback starts can move to the end of the queue without losing its approval or singer assignment. The next eligible recording can play. A sole failed request waits for deliberate recovery. An active performance that encounters an output or media fault stays recoverable with its position and request intact.

Main keeps one singer renderer for video playback, native KaraFun stems and lyrics, and bumper audio. Closing the singer window hides it and keeps the renderer available for playback and preview. The host preview and optional screen sharing use bounded captures of that renderer. Capture generation and demand checks reject stale frames and prevent overlapping work. Between-song bumpers wait for karaoke silence. Before starting or resuming karaoke, main waits for the bumper renderer to acknowledge its stop. The host can select a bundled or custom track, with Bumper De Sofá as the default. Logo size and corner, current and upcoming singers, banner settings, and the active room QR destination are presentation state and can change independently of playback.

Local MP4s retain their source paths and fingerprints. CD+G/audio pairs and supported ZIPs play directly from the original files. LRC/audio pairs are converted to managed MP4s at import through FFmpeg. The original files remain in place. Playback verifies the local media identity and associates access with the current generation. Filename-derived and manually edited metadata can be stored without changing that identity. See [lyric imports](cdg-import.md) and [playback controls](playback-controls.md).

## Discovery, media and provider access

`sourceVisibility` controls which sources appear in discovery. The persisted desktop Source filter (`librarySourceFilters`) limits the current view, and `libraryResultFields` controls its columns. A blank query with no selected sources starts with an empty library view. A visibility change fences pending searches and invalidates provider selection receipts. It also advances the show revision so joined clients can refresh. The revision can advance even if the following settings write fails. The authority applies current policy and source capabilities at discovery, request and playback boundaries.

Recording identity stays separate from display metadata and source labels. `Version.discoveryOrigin` lets newly created unbranded Karaoke Nerds entries preserve their discovery source while retaining strict YouTube identity. The host requests local file metadata in bounded recording-ID batches. FFprobe reads supported containers in main using fixed arguments and a bounded cache. The metadata projection to the host list omits file paths.

Dropbox, Google Drive and FTP/SFTP share a bounded preparation worker for queued cloud recordings. It prioritizes staged and approved requests and can prepare pending requests when it has room. It verifies the available video before playback and shares the same preparation with a request for immediate playback. Drive manages the locally available bytes for streamed files, while the other adapters manage their supported cache. Definitive preparation failures appear in the host notice and Event Logs with a source label.

Karaoke Nerds provides recording metadata and video identifiers. Booth can prepare and reuse eligible YouTube media with yt-dlp. Main prepares a pinned Stable or Nightly binary on supported systems and verifies its byte count and SHA-256. A configured custom executable takes precedence. FFmpeg and FFprobe are separate system tools. Show requests take precedence over optional background Karaoke Nerds cache batches. Media completion attaches the file to the same version and request identity. Cache inventory and cleanup use managed media and preserve protected references. A manually opened YouTube preview has an audio gate against show playback. See [video downloads and cache](youtube-downloads.md).

Offline Discogs refinement uses a [separate bounded metadata job](../deploy/song-metadata/discogs-managed-job.md). A fixed root supervisor passes a pinned archive descriptor to a dedicated unprivileged XML parser without catalog credentials or network access. Only complete gzip/XML/SHA verification can produce a root-sealed candidate. A separate intake validates that exact result and compare-and-swaps only the hourly evidence pointer under its existing nonblocking lock. It neither restarts the hourly worker nor publishes an edition directly. Dated absent credits are skipped; source integrity and ambiguity checks remain closed.

Native KaraFun uses its account sign-in flow, canonical recording IDs and account-scoped, checksum-verified KIT media. Main applies bounded archive and media validation. Start and resume obtain current authorization even if the bytes are cached. `KaraFunSessionVault` uses Electron safeStorage for saved session material, with memory-only use when OS key protection is unavailable. Sign-out revokes active playback authority. `KaraFunMixer` uses a generation-bound stem list and bounded levels. The singer renderer changes existing gain nodes without replacing decoded sources or altering their shared clock.

Party Tyme Consumer playback also checks account and generation authority. KaraFun, Party Tyme and other public catalog listings have separate discovery and playback capabilities. The historical [KHost bridge](khost-bridge.md) used external search and handoff. Older profiles may retain an inactive bridge-profile setting. The shared Karaoke Nerds catalog provides bounded public reads and a bounded offline query cache. Shared ratings use exact provider recording identifiers, while local fingerprint-based votes stay in the show database. See [source status](source-status.md), [catalog](karaokenerds-catalog.md) and [ratings](song-ratings.md).

## Rooms, singer clients and screen sharing

Desktop LAN rooms and hosted internet rooms have separate access scopes. Both route show changes to the desktop authority. The relay validates and forwards the allowed operations and keeps hosted room leases in MySQL. Joined search in `RemoteCatalog` applies host policy and can issue per-guest, expiring provider selections. Request acceptance rechecks the selection, provider generation, guest scope and current policy. Public recording keys used by playlists are independent of temporary selection IDs. Guest response projections omit private paths and account material.

The Ionic React singer interface in `src/mobile/SingerWorkspace.tsx` is shared by the web app and Capacitor builds. Public catalog browsing works outside a room and uses bounded, read-only metadata. Playlists, saved recording keys and local singer preferences persist on the device. The app supports optional Booth account sign-in in addition to guest admission. Same-egress discovery and native DNS-SD can suggest a public room link. A room code or invitation also works without local discovery. Trusted LAN-only HTTPS invitations open in the browser. See [internet sessions](internet-sessions.md) and the [mobile guide](mobile-app.md).

Read-only local screen sharing binds to trusted private interfaces plus loopback. On Windows, it requires an explicit start each launch and checks that any non-loopback network is classified Private. The internet screen shares bounded, expiring JPEG frames from the singer renderer after the host explicitly starts sharing in an active room. The private viewer link carries a scoped capability in its fragment. The viewer removes it from the visible URL and authorizes frame requests with it. Stopping the share or closing the room revokes further reads. See [screen sharing](singer-screen-sharing.md).

## Show points, applause and guest photos

`src/domain/points.ts` owns the show-scoped ledger, performance participants, event receipts and awards. The host decides who receives credit using the admitted guest identity, performance and history. Repeated requests use scoped receipts and command fingerprints. Applause and photos use display or audio acknowledgement before an award is recorded. Reopening a show restores the ledger without replaying sounds or photos.

Applause plays through the selected singer output. A committed event drives the reduced-motion-aware badge on the singer display. Guest photo selection accepts JPEG or PNG in the browser. The transmitted JPEG is resized and limited to 256 KiB, and main checks the dimensions and re-encodes it to strip metadata before submitting a transient overlay. Image bytes stay out of show state and receipts. LAN and hosted relay paths apply separate size and concurrency limits to photo requests. See the [room media proposal](desktop-room-media.md) for proposed approval, retention and moderator capabilities.

## Local control API and CLI

The API in `src/control/` binds only to loopback. Each start publishes an owner-only discovery file with credentials scoped to that instance. Shutdown removes only its own file. The API has explicit host-settings controls, and Windows setup can enable it for new installed profiles. The compiled `karabooth-cli` uses the same authenticated server for bounded reads, navigation, permitted queue commands and supported room operations. Queue mutations require their own setting. The server uses explicit actions and deliberate projections. See [Local API and CLI](local-control-api.md).

## Verification references

Use the [current work list](project-work-items.md) for pending features and checks, [release guide](releasing.md) for publication and package evidence, and the [acceptance checklist](release-acceptance.md) for device, operating-system and live-show rehearsals. Report source, packaged-build, installed-device and live-service results at the level actually exercised.
