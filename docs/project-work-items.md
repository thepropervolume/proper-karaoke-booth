# KaraBooth project work items

Updated 29 November 2026. Development work here targets **0.10.26**. The live manifest reports the currently downloadable release. **1.0.0** is reserved for the official release. The list covers desktop KaraBooth, the singer app, releases and hosted room services. [Latest release manifest](https://release.thepropervolume.com/booth/latest/release-manifest.json) · [Release archive](https://release.thepropervolume.com/booth/) · [Product specification](product-specification.md) · [Release acceptance](release-acceptance.md)

**P0** protects an active show, its data or safe delivery. **P1** covers core host, singer and provider workflows. **P2** covers broader capabilities and polish. **P3** is discovery or future product direction. Within a priority, list order is the proposed delivery sequence. Completed source work can still have a separate release or hardware check. Milestone percentages count named checks only and are rounded to the nearest whole percent. They do not estimate overall project completion or time remaining.

## In Progress

| ID | Priority | Milestone | Progress | Scope and next evidence |
| --- | --- | --- | ---: | --- |
| IP-01 | P1 | Cache operation on real media | **4/5 (80%)** | Cache settings and storage policy, automatic Karaoke Nerds scheduling, exact brand-code filtering on Linode, and managed cache reporting and cleanup are in place. The remaining check is a real-media batch through cancellation and restart. |
| IP-02 | P1 | Shared catalog and brand data | **2/5 (40%)** | The searchable centralized MySQL snapshot and versioned 22-brand seed are in place. Remaining checks are live read-only brand lookup from the app, monitoring and restore rehearsal, and confirmation that the upstream updater maintains its intended cadence. The [public status](https://apps.thepropervolume.com/v1/catalog/public/status) reported a successful refresh on 29 November. |
| IP-03 | P1 | Singer account and room identity | **3/7 (43%)** | Booth email/password and email-link flows, guest admission, and the live website-account link for the browser are in place. Remaining checks are account-linked room identity and native sign-in return, shared collections, enforceable room staff roles and audit, and account export/deletion. |
| IP-04 | P0 | Dependable show rehearsal | **4/9 (44%)** | Isolated import/relink, backup/reopen, and transport/rotation checks passed. The installed Debian 13 WSL build exercised hosted remote queuing. Remaining checks are installed desktop upgrade/rollback, real sound output, real singer display and device loss, actual venue networks and phones, and a long interrupted-show recovery rehearsal. |
| IP-05 | P1 | Mobile testing and store delivery | **2/6 (33%)** | The hosted singer app and Android/iOS development builds are available. Remaining checks are a current iPhone TestFlight group build, signed Play testing with the owner’s account, phone/venue verification, and paired production submissions after privacy and provider review. |

The percentages track the named checks. Work items below capture the remaining changes and reviews. [0.10.25 release notes](release-notes/v0.10.25.md) · [Shared catalog](shared-catalog.md) · [Mobile requirements](mobile-requirements.md) · [Desktop room media](desktop-room-media.md)

## To Do

### Bugs

| ID | Priority | Work item |
| --- | --- | --- |
| B-01 | P0 | Reproduce the installed Windows Firewall prompt with sharing off. Distinguish the optional LAN listener, neighboring network profiles and local policy. Windows currently leaves the optional listener off on launch. Keep the prompt scoped to deliberately started sharing. |
| B-02 | P0 | Reproduce any remaining first-queue “missing/relink” warning on the real Dropbox or other synced library. Isolated fixes already retry transient checks and dim files confirmed missing. Record the exact file status and queue/play sequence if it recurs. |
| B-03 | P0 | Rehearse audio output and monitor loss during preparation, karaoke and intermission. Correct any unexpected start, lost request, duplicate audio or unusable recovery action. |
| B-04 | P0 | Confirm stopped app, second instance and restored show cannot start karaoke or replay an already completed or skipped turn. Cover interrupted database/configuration writes and updates. |
| B-05 | P1 | Reproduce recurrent KaraFun sign-in loss on the installed platform. Differentiate upstream session expiry or revocation, an unavailable OS keyring, and transient network failure. Preserve an eligible remembered connection and provide a clear re-authentication path. |
| B-06 | P1 | Recheck connected Party Tyme results with real subscriptions, including the reported Coldplay search. Record a provider no-match separately from transport, filter or account errors. |
| B-07 | P1 | Verify saved, failed, greyed-out and retried online tracks through restart and queue changes. Confirm a slow preparation moves behind a playable track without costing the singer a turn. |
| B-08 | P1 | Verify hosted singer search and queued results after joins, reconnects, host source changes and app backgrounding. Include search beyond the first page and withdraw/retry without duplicates. |
| B-09 | P1 | Recheck the original remote-room, media-tool and CLI failures on Big Daddy Debian and repeat on a physical phone and the same venue Wi-Fi. Hosted-room and tool checks passed in Debian 13 WSL. |

### Enhancements and improvements

| ID | Priority | Work item |
| --- | --- | --- |
| E-01 | P0 | Improve actionable playback and import errors for missing files, unreadable synced placeholders, permission failures, changed content, corrupt video, unsupported codecs and missing tools. |
| E-02 | P0 | Verify worker-thread import/fingerprinting, cancellation, duplicates and relinking on large Dropbox, removable, read-only and network-backed libraries. Keep the show responsive. |
| E-03 | P0 | Exercise exact desktop installers, CLI PATH, upgrades, updater and uninstall/rollback on supported Windows, Linux and macOS. Include real Linux sandbox/launcher behavior, macOS Gatekeeper and Intel runtime. |
| E-04 | P0 | Run audible checks for launch bumper, automatic transitions, configurable pause interval, applause and KaraFun vocal mix, including device switch, mute, Stop and Skip. |
| E-05 | P0 | Validate catalog and relay backup restoration, service readiness, alerting, rate limits, overload behavior and recovery on an isolated copy. Record production capacity and rehearse a venue show through loss of internet. |
| E-06 | P1 | Verify the Preferences session end to end. Cover keyboard access, search and nested groups, tooltips, editable settings and keybindings links, migrating older preferences, logo preview and media-path validation. |
| E-07 | P1 | Extend the Search Library’s large-library performance and accessibility. Verify virtualized scrolling, dense column choices, sorting, source filtering, stable keyboard selection, original filenames and friendly brands. |
| E-08 | P1 | Improve bulk cache previews and review. Show which selections matched, which versions lacked usable dates and when a prior cache file was reused. Rehearse cancellation, collisions, custom location and source interruption with actual eligible media. |
| E-09 | P1 | Extend the managed cache summary with cleanup and review by source, including media saved at previously configured locations. Verify policies for queued, active, imported, and account-scoped files. |
| E-10 | P1 | Extend filename-template metadata review to imports and rescans. Show provenance for embedded and filename values, preserve manual edits and support reverting a local override. |
| E-11 | P1 | Improve singer playlists, KJ Picks, history and duplicate/alternate recording navigation. Verify cross-library playlist import/export behavior with missing media and source identities. |
| E-12 | P1 | Refine real-show wait estimates and fairness after absences, slow downloads, manual moves and duets. Keep reasons visible to the host and keep the prepared row editable. |
| E-13 | P1 | Verify local CD+G, ZIP and LRC on real producer files and show hardware. Compare lyric timing, readability, seek/resume and chosen backdrops. |
| E-14 | P1 | Improve intermission mixing with fade-out and independent bumper volume. Verify custom-only selection and fade behavior across master/output changes. |
| E-15 | P2 | Expand keyboard-only, screen reader, focus, contrast, text scaling and touch checks across the host, singer display, browser room and mobile app. Add automation where the existing rehearsals cannot catch regressions. |
| E-16 | P2 | Extend privacy-minded diagnostics. Classify failures with useful recovery advice and redact paths, account details, tokens, media and private notes. |
| E-17 | P2 | Keep the canonical Markdown requirements, generated planning documents, host and singer help, API/CLI docs and QA guide in step with releases. |
| E-18 | P2 | Extend supported locales and accessible date, time, number, text and accent formatting. |

### Features

| ID | Priority | Work item |
| --- | --- | --- |
| F-01 | P0 | Complete a single centrally coordinated Karaoke Nerds feed updater that enforces the provider’s daily limit across attempts and restarts. Reconcile prior refresh history and validate the existing gate before enabling it. |
| F-02 | P1 | Add a vetted public read-only brand lookup backed by the shared catalog and use it in the desktop app, with sensible behavior while offline. Review uncertain mappings and store source-specific creator codes when proven. |
| F-03 | P1 | Add host-selectable import metadata precedence for embedded tags, filename templates and manual overrides. Add explicit per-edit embedded artist/title write-back for supported files. Keep local-only as the default and retain a local edit if an optional file write fails. |
| F-04 | P1 | Add watched-folder rescans and a consolidated review for newly available files, moves, duplicates and alternate song versions. |
| F-05 | P1 | Complete named-show lifecycle and searchable archive handling around existing save/load, backups and CSV history. Verify restore boundaries and safe reuse of a saved queue. |
| F-06 | P1 | Add explicit skip-turn, an actor/reason audit for queue edits, and singer-managed group invitations with accept and decline. Host-managed group turns are covered in the Queue Management guide. |
| F-07 | P1 | Complete independent key adjustment and add tempo for KaraFun and Party Tyme where their playback engines support it. Local and prepared videos have confirmed tempo, reset, and recording/singer defaults. The synthetic key proof added about 46 ms of processing delay and continued producing audio briefly after the video ended. Verify lyrics stay in sync, audio drains before advancing, and physical outputs recover after device changes. |
| F-08 | P1 | Link verified Booth accounts to room membership while supporting ordinary guest entry. Add shared profile fields, self-editing, private host notes, cross-device collections and a secure sign-in return to the installed iOS and Android apps. |
| F-09 | P1 | Enforce Host, Co-host, Moderator, Singer and Audience permissions at the service boundary. Add explicit grants/revocation, administrative review and a redacted audit trail. |
| F-10 | P1 | Add self-service personal data view, export and deletion. Set account/profile/photo retention and consent rules and verify guest and staff workflows independently. |
| F-11 | P1 | Add desktop approval before optional guest photos appear, with sender status, host clear/reject actions, mirror cleanup and account-linked moderator authorization where applicable. |
| F-12 | P1 | Extend authenticated local API and CLI actions for the library, playback, settings, sources and events. Keep one show writer and publish supported scopes, stable exits and structured errors. |
| F-13 | P1 | Complete in-app Party Tyme sign-in and supported renewal/outage flows. Add other paid-provider playback only with approved credentials and applicable rights. |
| F-14 | P2 | Implement genre browsing, richer singer playlists and history filters, and optional playlist exchange or sharing. |
| F-15 | P2 | Expand display presets for idle, intermission, now playing and next up. Preserve current logo sizing/placement, timed banners and LAN/internet viewer controls. |
| F-16 | P2 | Add closed-app singer notifications if needed, with consent, deduplication and an in-app fallback. The current alert path depends on live updates reaching the mobile app. |
| F-17 | P2 | Evaluate and restore mobile Full Host as a distinct workflow after singer-companion priorities. Complete source authorization, offline playback/storage, transport and casting on supported native devices before shipping it. |
| F-18 | P2 | Add configurable content-policy presets and source/role controls. Cover rating visibility, explicit-content rules and safe defaults for uncertain versions. |
| F-19 | P2 | Expand the editable keyboard shortcut catalog to remaining specialized commands as they are released. Maintain conflict checks, reset and in-app hint updates. |
| F-20 | P2 | Implement anonymous crash and usage reporting if approved. Define the allowed event fields, retention, consent screen, and how to withdraw consent. The existing diagnostics are saved locally. |

### Research and discovery

| ID | Priority | Work item |
| --- | --- | --- |
| R-01 | P1 | Follow KaraFun OEM availability and confirm eligible subscription types, existing-account linking, signed playback SDK, platform, pricing, venue, territory, retention and reporting terms. Keep the current experimental desktop consumer flow and official partner access tracked separately. |
| R-02 | P1 | Obtain Stingray partnership contact, test credentials, supported playback requirements and a quote. Verify a real authorized catalog and entitlement before implementing playback. |
| R-03 | P1 | Obtain Sunfly trial or partner access, SDK and quote. Verify coverage, subscriptions, withdrawal, media licensing and required reporting. Treat Store search as a separate source. |
| R-04 | P1 | Confirm Party Tyme Consumer, Pro and player-vendor program compatibility and restrictions. Assess Karaoke Cloud and other approved provider options against the requested **under $20/month per additional service** target. |
| R-05 | P2 | Assess the nominated shared Google Drive folder as an app source. Confirm access, permissions, indexing, owner policy, quotas, catalog identity and downloads. Current synced local folders can use filesystem import. |
| R-06 | P2 | Evaluate further Player 2 formats and compatible multiplex/stem providers. Prioritize formats with usable fixtures, adoption, safe isolated decoding and a clear licensing path. |
| R-07 | P2 | Validate which display URL and native casting/discovery paths hold up across venue Wi-Fi, mixed address families, guest networks and internet viewers. |
| R-08 | P3 | Define optional host plans, billing, device limits and bounded offline entitlement. Keep provider subscription charges legible and protect the active show from unrelated billing or network interruption. |

## Pending Review

| ID | Priority | Review or decision | Required evidence |
| --- | --- | --- | --- |
| PR-01 | P0 | **Windows release signing deferred.** | The owner deferred signing until the release cadence slows. Development installers can be unsigned. Track this separately from signed update-manifest verification and revisit for public 1.0.0 distribution. [Signing guide](windows-release-signing.md) |
| PR-02 | P0 | Physical show acceptance. | An installed show build on Windows with the intended mixer/output and extended singer display, plus real Linux/macOS follow-up. Record device changes, audible results, full tracks and recovery. [QA checklist](release-acceptance.md) |
| PR-03 | P1 | Native mobile release readiness. | Verify current App Store Connect/TestFlight build availability and Apple export compliance, then verify Google Play Console ownership and internal track. Capture real iPhone and Android results and required store privacy disclosures. [iOS](store-ios.md) · [Android](store-android.md) |
| PR-04 | P1 | Provider correspondence and rights. | Official approvals, eligible accounts, territorial/venue/offline terms and any fees. The latest source correspondence record documents pending agreements. [Source status](source-status.md) |
| PR-05 | P1 | Desktop photo moderation and account identity design. | Approve a default temporary retention policy and decide whether profiles or approved photo albums need persistent storage. Agree on verified roles and cross-client compatibility. [Media proposal](desktop-room-media.md) |
| PR-07 | P1 | Catalog history and approved daily refresh. | Find or retire old refresher instances and identify the last actual upstream attempt. Keep desktop cache reads independent of the upstream schedule. [Catalog operations](karaokenerds-catalog.md) |
| PR-08 | P1 | Official 1.0.0 scope. | Review outstanding release blockers, agreed deferrals, provider claims and test evidence for the exact candidate. [Official gates](release-acceptance.md#official-release-gates) |
| PR-09 | P1 | Shared sign-in on the hosted singer app. | Verify the real member’s authenticated return to KaraBooth and the first-time email delivery and dashboard redirect across devices. The deployed account lookup recognizes an existing verified website member. Database-backed fixture coverage checks the account link, single-use proof and member access rules. [Website implementation](https://github.com/thepropervolume/thepropervolume-website/pull/118) |

## Ideas

- **P3** Offer a show debrief using existing history and points. Include rotation balance, completed requests and optional privacy-safe exports.
- **P3** Add venue presets for sound outputs, display placement, branding and queue policy, with a preview before applying.
- **P3** Explore a shorter QR-to-queue journey on mobile, with a visible room identity, one singer-name prompt, immediate access to search, and a compact Now Playing bar. Use a clear pending or shown receipt for photos.
- **P3** Offer an opt-in media readiness report for a saved show or playlist so a host can identify offline, expired or missing tracks before opening the room.
- **P3** Explore guest-friendly discovery from local history, performer preferences and approved versions after privacy and cross-device foundations are settled.
- **P3** Consider a Karaoke Studio/Core handoff for user-owned video, CD+G or TPV Kit assets. Studio’s production and export features have their own backlog.

## Completed

| ID | Area | Delivered or verified |
| --- | --- | --- |
| C-01 | Desktop foundation | Windows, Linux and macOS development packages with native icons, installer branding, Signature Band splash, local Help, About and release notes. Public Linode downloads expose latest redirects, five downloadable sets and older release notes. [Releasing](releasing.md) |
| C-02 | Installer and CLI | Branded Windows install path, CLI PATH options, package-owned Debian launcher, current `karabooth-cli` entry point and authenticated local control for supported operations. Earlier compatibility launchers have separate platform receipts. [Installation](installation.md) · [API and CLI](local-control-api.md) |
| C-03 | Updates | Download preferences, signed update-manifest verification, verified artifacts, installer handoff and release automation. Windows executable code signing is tracked separately. [Releases](release-notes/v0.10.22.md) |
| C-04 | Host layout | Persistent workspace layouts, adjustable separators, singer preview when the singer window is hidden, visible global search, clean provider-marked list and keyboard-friendly transport. [Host workspace](host-workspace.md) |
| C-05 | Preferences | Grouped settings open collapsed and support search, Collapse All and Alt/Option to keep other sections open. Compact controls and contextual help cover grouped search sources, unavailable results, tools and filesystem settings. Appearance, zoom, configuration and shortcut file actions remain available. [0.10.25 notes](release-notes/v0.10.25.md) |
| C-06 | Library | File and directory import, paired MP3/CD+G and ZIP, missing-file review, changed-file checks and relink. Configurable columns, source filters, sort cycle and original filename sorting. [0.10.21 notes](release-notes/v0.10.21.md) · [Import guide](import-jobs.md) |
| C-07 | Metadata | Multiple filename patterns with extracted custom column support, DJ prefix and friendly brand display, local artist/title edits and filename metadata before/after review. [0.10.24 notes](release-notes/v0.10.24.md) |
| C-08 | Requests and rotation | Default auto-approval with moderation, FIFO and singer rotation, optional singer assignment, rename, availability, future-request limits, queue edits/reorder, host Play Song Now and persistent missing-song requests. [Host workspace](host-workspace.md) |
| C-09 | Show recovery | Durable local show database, versioned migrations, safe import and backup/restore, session save/load and recovery without launch autoplay in isolated checks. [Database safety](show-database-safety.md) |
| C-10 | Playback and display | Seekable timeline, time and volume, Previous, selected audio outputs, configurable automatic gap/bumper, singer display fullscreen and preview, display names/logos/banners and elapsed/next-singer information. [Host workspace](host-workspace.md) |
| C-11 | Library collections | KJ Picks, singer playlists, history and export. Host stars save to KJ Picks. Mobile/guest stars save to a local playlist. Existing votes are retained separately. [0.10.17 notes](release-notes/v0.10.17.md) |
| C-12 | Online discovery | Unified per-source search switches, signed-in KaraFun gating, formatted YouTube artist/title and metadata, channel controls and fallback priority. Artist/song blacklist applies at supported discovery and request boundaries. [Source status](source-status.md) |
| C-13 | Source playback | Individual yt-dlp download and cache reuse, experimental KaraFun consumer desktop playback with independent supplied stem volumes, and Party Tyme Consumer desktop playback. Official paid integration work remains open. [KaraFun guide](karafun-native-integration.md) · [Party Tyme guide](partytyme-consumer-integration.md) |
| C-14 | Online rooms and screens | LAN and hosted internet guest requests, room codes/QR, approved host handle/custom slug, separate visual singer-screen hosting and host toolbar start/stop. [Singer guide](singer-guide.md) · [Screen sharing](singer-screen-sharing.md) |
| C-15 | Applause and points | Configurable applause and points default on, six owner-provided clap recordings, three simultaneous audio clips, singer credits and points rules, desktop display feedback and support for mobile/browser actions. [Specification](product-specification.md#applause-show-points-and-shared-photos) |
| C-16 | Mobile singer companion | Guest and optional account entry, search, playlists, room discovery and manual join, queue, Now Playing, withdrawal and applause. Hosted version and development builds exist, with native store acceptance tracked separately. [Mobile guide](mobile-app.md) · [Mobile QA](qa/mobile-090-summary.md) |
| C-17 | Planning and verification | Canonical Markdown spec and generated documents, plain-language QA guide, source/build receipts and separate ongoing physical acceptance checks. [Planning generation](planning-generation.md) · [QA guide](qa/qa-test-guide.md) |
| C-18 | Linux verification | A separate WSL2 distribution named `KaraBooth-Debian13` runs Debian 13.5. The published 0.10.25 Debian package was hash-checked and installed over 0.10.24. A browser joined by public room code and queued an imported fixture. The QR, authenticated CLI shutdown, both yt-dlp channels, FFmpeg and FFprobe were checked. The packaged Preferences panel passed the collapsed and Alt/Option interaction checks. [Host workspace](host-workspace.md) |
| C-19 | Media caching | Opt-in retained cache and location, automatic Karaoke Nerds caching by artist or brand, queued-track priority, cancellation and progress. Linode catalog search supports exact creator prefix filters. [0.10.25 notes](release-notes/v0.10.25.md) |
| C-20 | Hosted shared sign-in | Booth recognizes verified The Proper Volume website members, sends them to the correct website sign-in or account setup, and uses a single-use proof on return. Website member access is separate from admin authorization. [Website implementation](https://github.com/thepropervolume/thepropervolume-website/pull/118) |
| C-21 | Desktop workflow | Start, review or trash eligible Karaoke Nerds cache files, see managed cache usage, and recover from retained temporary downloads. Host notices are fixed at the bottom left. Window → Panels supports named views. Artist/brand browsing and the compact Vocal Mix popover are available. [0.10.26 notes](release-notes/v0.10.26.md) |
| C-22 | Invitation compatibility | WebKit rejected the old browser request's null origin. Both the direct guest page and the mobile web client now send the site origin. A public WebKit rehearsal covered direct-link and mobile room-code admission and a song request. The isolated relay rehearsal also covered applause and QR visibility. Physical iPhone acceptance remains open. [Internet sessions](internet-sessions.md) |
| C-23 | Community metadata | Verified and stored all 161 creator names present in the current shared Karaoke Nerds snapshot. The reader exposes a separate catalog addition date when supplied. [Catalog](shared-catalog.md) |
| C-24 | Legacy integration cleanup | Retired the unused KHost bridge, keeping previous profiles readable and the historical code and notices accessible. [History](khost-bridge.md) |
