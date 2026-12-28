# Internet singer sessions

KaraBooth uses an outbound HTTPS connection to [the queue service](https://queue.thepropervolume.com/). The host computer runs the queue and playback. Open a room from the toolbar or from the **Live Queue** workspace.

## Host a session

1. Select the satellite-dish icon in the toolbar. KaraBooth uses the last room code that opened successfully, or your host handle on first use. To change the code, open **Live Queue**, edit **Session address** and select **Start Session**. Codes use 3–48 lowercase letters, numbers and interior hyphens. The relay checks availability when you open the room.
2. Wait for the toolbar icon to glow green. Continue your show on this computer.
3. Singers can scan the QR in the lower-left corner of the singer display. Click the sidebar QR to open its destination in your browser. Right-click it to copy the URL or QR image, hide it, or stop Live Queue. To restore a hidden QR, choose **View → Live Queue → Show QR Code Only**. A singer can also open the queue website and enter the room code. Anyone with the code can join while the room is online.
4. Review joined singers in the workspace. **Remove Access** revokes a current singer session. End the session if its public link has spread beyond the intended group.
5. Choose **End Session** when finished. This closes internet guest access and keeps your library and show history.

KaraBooth remembers the room code on this computer. By default, turn on Live Queue after relaunching when you are ready to admit singers. KaraBooth obtains private, temporary relay access automatically. It keeps the generated device key in its app profile and uses that key to reopen an existing code on the same device. Older relays can open rooms with temporary access that lasts for the current app process. Installations with an existing administrator-provisioned profile continue to use it.

**Ctrl+Alt+R** on Windows or Linux and **Cmd+Option+R** on macOS toggle the same room as the toolbar. Enable the local API to use `karabooth-cli room status`, `room start [CODE]`, `room resume`, `room stop`, or `room toggle`. Read status to confirm a requested transition. When the relay cannot confirm a room opened, choose **End Session** to resolve the previous attempt before retrying.

## Advanced Queue Options

Open **Advanced Queue Options** in Live Queue or Preferences. Both settings are off by default and apply to this desktop profile across shows:

| Setting | Behavior |
| --- | --- |
| Auto-Enable Live Queue | Reopens Live Queue at launch only when it was active when the app closed. Turning on this preference does not open a room immediately. |
| Smart Live Queue Recovery | A compatible relay holds the exact room for up to 15 minutes after its last authenticated host contact, within the room's existing hard expiry. The same show on the same desktop profile can recover its admitted singers and command receipts. |

With recovery alone, choose **Resume Session** after relaunching, or run `karabooth-cli room resume`. With both settings enabled, launch attempts recovery automatically. Auto-enable without recovery opens a fresh session and does not preserve singer admission. Launch and recovery never start karaoke playback or Internet screen sharing.

Recovery requires the matching updated desktop and relay. The desktop shows recovery as available only after the relay confirms support. During an outage singers cannot change the show; after recovery their clients refresh authorization for the same singer identity. Session-only co-host grants must be confirmed again. A relay restart, expired lease, revoked singer, replaced show or missing private recovery file requires a fresh session. Recovery does not extend the room's maximum lease.

**End Session**, `room stop`, and **End Show** cancel both startup intent and recovery before network cleanup. Restoring a show or importing configuration also cancels recovery. An uncertain close still needs confirmation; an automatic startup must never undo an explicit stop. Recovery credentials are kept separately from settings and portable show/configuration exports. Ordinary singers and CLI status never receive them.

Use `karabooth-cli settings set autoEnableLiveQueue true` and `karabooth-cli settings set smartLiveQueueRecovery true` for the same preferences. `settings explain KEY` describes each control. `room status` reports safe recovery availability and expiry, without credentials.

## Host name and room code

Edit the DJ/brand name and Host Handle in Preferences. The display name can be shared by several computers. The Host Handle selects the next suggested room code; it is not a permanent account username. Saving a different handle leaves an active room at its current address. After End Session confirms closure, the host can release that unused old code. Availability is checked when opening the next room. Releasing an unused old reservation requires an authenticated confirmation from a compatible relay; active and recoverable rooms remain protected. An older relay or an unknown prior reservation retains its ordinary expiry.

## Singer flow

Singers on venue Wi-Fi can open the [queue homepage](https://queue.thepropervolume.com/) and choose their host from the nearby room suggestions. This uses the trusted relay connection and the host's discovery setting. Ask your host for a room code or link whenever suggestions are absent. Joining by code works from other networks.

Open the shared link, enter your name, join and request songs from the host's available library. Watch request status, withdraw an eligible request or mark yourself temporarily unavailable from the singer page. The host's approval and future-request limits still apply. A queued YouTube recording downloads on the host computer once approved; it never downloads onto the singer's phone and preparation can complete an armed start on the host computer.

## Co-host playback

In the desktop **Singers → In This Show** list, open the menu for a singer who joined the internet room. **Promote as Co-Host** gives that participant control until the room ends. If they open the room while signed in to a registered KaraBooth account, **Promote to Permanent Co-Host** also becomes available. A permanent co-host must join and be signed in on that account to control a future room hosted from this desktop profile. Use **Manage Co-Hosts** to review or revoke room and permanent access.

With the updated desktop and relay, the host can also grant permanent access by verified account email in **Preferences → Queue & Rooms → Remote Host Controller**. When that singer joins an internet room and signs in, KaraBooth links the grant to their account and the existing **Playback** tab appears. Accounts verified by The Proper Volume website and Booth accounts verified by an email link qualify. For accounts created with a password and an unverified email, use **Manage Co-Hosts** after they join. Removing a grant by email in Preferences ends that access. Other grants apply independently.

The **Playback** tab appears first in the native singer app and in the mobile web app for an authorized co-host. It can control the current performance, output volume and supported audio stems, remove queued requests, reorder upcoming turns, update singers, and replace a queued recording with a match from the host's library. The host's playback and queue rules still apply. A co-host can pause Live Queue guest access and reopen it from the connected Playback tab. New joins and regular guest actions are blocked while it is off. Keep Playback open if you need to reopen it remotely. The desktop toolbar can also reopen access, and **End Session** closes the room and revokes its room-only grants.


## Outages and limits

Session names reserve a temporary room, not a permanent account address. A configured host owner can hold up to four names during the lease window; automatic device owners can hold one. Reuse a prior name rather than making a new one for every restart. End revokes guest access; unused-name release is a separate confirmed operation. The current relay lease is at most 12 hours. A temporary connection loss keeps the same room so guests can reconnect and recover their original request receipts. Ending or replacing the room fences its old generation. A host restart also requires a fresh join unless Smart Live Queue Recovery succeeds. An interrupted request can have an uncertain outcome, so the singer client checks its original receipt rather than silently sending a second performance request. An ended or replaced generation cannot route to another show that later chooses the same name.

The relay handles only a fixed, bounded set of singer operations. There is no arbitrary URL proxy or inbound host listener. The booth keeps the single local show database authority. Local songs and the running show remain available during an internet outage; internet singers cannot make new changes while the booth is disconnected. Physical phone, venue-network, non-root platform and long-show checks remain part of release verification. This is an experimental remote flow, not a paid-provider login or a full user-account system.

## Singer names

Remote singer names are unique within a show. Capitalization, extra spaces and equivalent Unicode spellings are treated as the same name. When a singer rejoins from the same browser or app with the same name, KaraBooth keeps their queue entries, song history and playlists. A verified account can rejoin its named seat from another device.

An anonymous join from a different device replaces the earlier anonymous seat and clears its future requests. Completed performances and saved playlists stay with the previous singer. A new join cannot take a host-created or account-linked name. If the previous singer is on stage, wait for their performance to finish or enter a different name. A browser that clears its saved site data is treated as a new device.

When the room reports that a name is in use, enter a different singer name to join. Older room connections can return the same conflict for a name refusal and a change to the show. In that case the browser offers both retrying and choosing another name. When the show is confirmed unavailable, the join prompt displays “This show is no longer available.” and removes the singer name field.

## Developer verification

Set `TPV_QA_COHOST=yes` when running the internet-session rehearsal to exercise co-host access through the compiled Windows desktop, loopback relay and mobile web app. The rehearsal uses disposable room and account credentials and synthetic footage. Run `node --import tsx scripts/mobile-cohost-browser-smoke.mts` for the compact mobile web and simulated iOS layouts, including guarded controls and the playback and queue editors.

Run `npm run build` and `npm run build:mobile`, then run `node --import tsx scripts/internet-session-smoke.mjs . <synthetic-mp4>` with a synthetic MP4 at least 30 seconds long. Set `TPV_QA_AUTOMATIC_ROOM=yes` to start without a connection file, toggle the room from the toolbar and verify the same device can reuse its room code after relaunch. The rehearsal runs the mobile web app in Chromium, opens an internet room in Electron and confirms that a mobile clap reaches the desktop singer screen during a performance. It also checks credits and points. The browsers and the loopback relay use disposable profiles, generated credentials and an in-memory lease store. The fixture intercepts public relay URLs and preserves the browser’s real Origin. Set `TPV_QA_BROWSER=webkit` with Playwright WebKit installed to check Safari-compatible networking.

The Windows rehearsal passed Start/custom address/Copy/End, browser joining and requests, withdrawal, availability, missing-song requests, no autoplay, ended-generation rejection and app shutdown. This does not establish public-network or production-database operation. Focused tests also cover private-file permissions, malformed success responses, uncertain delivery, original receipt recovery and independent local-network access; the POSIX filesystem-permission test requires Linux or macOS and is skipped on Windows.

## Live verification

On 29 November 2026, the updated browser assets passed over public HTTPS. WebKit joined by direct link, queued a synthetic recording on the installed Debian 13 WSL host, then joined the same session by code in the mobile web app. The CLI closed the test room. The isolated relay rehearsal also confirmed that the previous request policy sent `Origin: null` in WebKit and received HTTP 403. The fixed request sends the site origin while keeping the full invitation URL out of the referrer. A physical iPhone rehearsal is still pending.

A packaged Windows 0.3.0 host and a separate Chromium singer exercised the real HTTPS/MySQL service: custom slug, copy link, join, request, withdrawal, availability, missing-song review, End and app-shutdown fencing. Deliberate response loss recovered the original committed request without duplication. Physical phone and venue-network checks remain. The host and singer used disposable data and synthetic media; the real show was untouched.

## Analytics

In **Preferences → Updates & Support → Analytics**, turn on **Share local show activity** to let KaraBooth report an active local show to the private TPV admin dashboard. This is off by default. The choice applies immediately on this installation and stays outside portable configurations and show backups. Turning it off ends reporting for the current run even if the preference cannot be saved. Review the message if that happens before restarting.

Windows Setup offers the same choice under **Privacy** for the installing account's default profile. It preserves the current choice unless you change it during interactive setup. Silent updates do not change consent.

Reporting begins after the singer player confirms advancing playback. Starting the app, restoring a paused song, staging the queue, opening the preview and playing bumpers do not start reporting. A pause or gap between songs can keep the show active for up to five minutes after the last playback progress. Stop, a show restore and quit end the report. The relay expires an abandoned report within 75 seconds of its last heartbeat. Reporting does not delay playback or Live Queue if the service is unreachable.

When you opt in, the main process enrolls at the fixed queue origin using the installation's existing private device proof or its provisioned room-owner bearer. Automatic Live Queue access alone does not turn on local reporting. The relay issues a separate short-lived writer for 20-second heartbeats. The app keeps that writer in memory, and heartbeat and close requests send no song, singer, show, machine or room-link fields. Local reporting stops when opening Live Queue and can resume after the hosted room is definitively closed. The relay gives a live internet room priority over a local report for the same private owner. Managed installations should use one owner per installation.

Hosted rooms still use their existing authenticated host polls. The website projection is admin-only and reports local and internet activity separately. A local show cannot appear when the desktop cannot reach the relay.

## Audience song requests

After joining with a display name, open a song's options and choose **Request for a singer**. Pick one person who has joined the same room. Only that person gets the initial offer, shown in **Requests for you**. The requester can see the status of offers they sent. If the singer declines, the request appears under **Open Requests** and one singer can claim it. Accepting or claiming follows the host's existing approval and rotation settings. When the performance completes, the requester and performer each earn 50 bonus points if the host has points enabled. A skipped or removed song awards no request bonus.

This flow supports desktop-hosted Internet and LAN sessions through the guest browser, including direct room links. Internet use requires compatible desktop, relay and guest web versions. The notification appears inside the open room. Phone-hosted rooms use their existing queue flow.
