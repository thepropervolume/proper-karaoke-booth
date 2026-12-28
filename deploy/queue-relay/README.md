# Remote singer relay deployment

## Internet singer screen

The queue relay can serve a separate, read-only viewer at `https://booth.thepropervolume.com/<room>/screen`. The host explicitly starts sharing from an active internet room and distributes the full link, including its private fragment. The viewer receives short-lived still frames from the singer display. Audio plays at the venue.

Issue a dedicated `tpv-booth-screen` certificate for the booth hostname. Stage `apache-booth-screen.conf` as a separate HTTPS vhost and `booth-screen-systemd.conf` as a drop-in for `tpv-queue-relay.service`. Install `tpv-booth-screen-cert-reload` as an executable deploy hook for this certificate lineage. The Apache allowlist and the relay independently restrict this hostname to the viewer page, its script, and authenticated frame reads. The queue hostname retains existing room and host endpoints.

Back up the current bundle and test the new vhost with `apache2ctl -t` before reloading. With the updated relay running, use `curl --resolve booth.thepropervolume.com:443:127.0.0.1` at the origin to check TLS, `/<room>/screen`, unauthenticated frame rejection, and denial of non-viewer routes. Only then point the proxied Cloudflare record at the relay. Check a synthetic share through public HTTPS and confirm stopping sharing revokes frame access. Keep the existing queue origin healthy throughout verification.

## Mobile web and native clients

Version 0.9 adds `https://queue.thepropervolume.com/app/`. Build with `npm run build:mobile`; install only the resulting `dist/mobile` directory, root-owned and unwritable by the runtime, as `/opt/tpv-queue-relay/mobile/`. Install `mobile.conf` at `/etc/apache2/tpv-queue-mobile.conf` and include it in the HTTPS vhost before the catch-all proxy. Stage the public files and omit the build-only `.vite/` directory and any dotfiles. The allowlist includes the app shell, fonts, icons, fixed public YouTube player and the account deletion page. Keep its origin referrer policy: a no-referrer override can cause YouTube error 153. Never serve the repository, native signing material or credentials as the web root. When mobile routes are enabled, the queue homepage redirects temporarily to `/app/?rooms=1`. For a relay upgrade, stage the compatible mobile web build before starting the replacement relay.

For account deletion, stage `account-deletion.html` and its same-origin stylesheet with the rest of the generated mobile bundle. Keep the existing Content Security Policy. Validate the Apache include before reloading it, and confirm the dedicated page and stylesheet return HTTP 200 while `/app/.vite/manifest.json` remains unavailable. Compare the app's HTML, hashed assets and `service-worker.js` against the staged build over public HTTPS. Verify the current shell in a fresh browser profile and an existing profile with the previous worker. `/app/?fresh=1` requests a fresh copy while preserving local user data.

For native room links and website password association, generate the four public association files with `node deploy/queue-relay/build-mobile-associations.mjs release/mobile-associations`. Set `KARABOOTH_APPLE_APP_ID_PREFIX` to the prefix of the signed iOS app's `application-identifier` entitlement and `KARABOOTH_ANDROID_APP_SIGNING_SHA256` to the SHA-256 fingerprints of Google Play's **app signing key certificates**. Use the colon-separated format for each fingerprint and delimit multiple fingerprints with commas. Include the active classical and post-quantum certificates and the previous app signing certificate used for older Android devices when Play uses hybrid signing. The Play upload key signs uploads and has a different role. These public files contain app identifiers and certificate fingerprints. Keep signing private keys and profiles in the existing protected signing setup.

Install the queue host's two files from its generated `.well-known/` directory into the root-owned, runtime-read-only `/opt/tpv-queue-relay/mobile-associations/` directory. Install the apex host's two files at `https://thepropervolume.com/.well-known/` via the website deployment. Merge any existing entries under their respective services. The queue host association claims `/join/*` for room links and the exact `/native/spotify/callback` path for optional native Spotify authorization. The apex host association advertises credential sharing with KaraBooth. Verify all four URLs return HTTP 200 with `Content-Type: application/json` and the correct body without redirects or access challenges. Apple's signed iOS App ID and provisioning profile need the Associated Domains capability.

Deploy the `/join/<room>` browser fallback before distributing a desktop host that generates the new QR link. Without link handling, a QR opens the same room on the mobile web app. The legacy `/<room>` and `/app/?room=<room>` invitations retain their existing browser behavior. On iOS and Android, verify the installed release can receive a QR link at cold launch and in the foreground, and that the link respects the current Room Rules and singer identity. Verify saving and refilling a disposable account from the shared website domain with the platform password manager.

Publish the deletion entry page with the reviewed relay that advertises `capabilities.deleteAccount: true` from `GET /v1/mobile/account/status`. Verify sign-in from the page and deletion using only a disposable account. The relay needs its existing Booth account store and credentials. The current account schema already supplies the cascade relationships.

`TPV_QUEUE_MOBILE=yes` enables bounded same-origin catalog search, nearby suggestions and temporary mobile-host capabilities. The catalog adapter reads the existing public snapshot on fixed loopback port 8765; the service's localhost-only IP sandbox remains in force, and no upstream Karaoke Nerds feed call is made. Mobile owners use a reserved UUID namespace, one reserved slug each and a maximum 50 reservations within the existing 200 total. The store retains configured owner IDs explicitly; expired anonymous owner rows are removed only after both lease and open tombstones have expired. No database migration or new credentials are required.

Mobile Search starts with an empty results list. Browse Host Library shows the songs saved by the room host in the order supplied by the host. Updated hosts sort by the date a song was added, then by title when that date is unavailable. Browse Karaoke Nerds uses the separate public catalog and lets a singer search the joined room for a requestable version. Deploy the Karaoke Nerds catalog service with `order=recent` support before replacing the relay and mobile bundle. Verify the first two public catalog pages preserve descending catalog-added dates and that a joined disposable room opens on an empty Search with the mini-player visible. Older desktop hosts still provide their existing saved library order.

Update the relay bundle with the companion client so the host's verified subscription sources reach updated singers. Legacy clients receive the original room response fields. The public mobile catalog now uses only the Karaoke Nerds snapshot. Older mobile requests for public KaraFun or Party Tyme rows get an empty page. The mobile relay no longer requires the loopback public-provider worker. Before restarting, verify there are no live rooms. Test disconnected Karaoke Nerds cursors, the empty legacy paid-source replies, and a desktop host’s source-aware search and request cycle.

Before restart, check for live rooms and avoid interrupting a show. Back up the existing bundle, static files and configuration to a new private rollback directory, verify disposable MySQL tests, check Apache syntax, then atomically install the reviewed bundle/static files and restart the relay. Confirm health, catalog results, headers, a complete mobile-host/singer queue cycle and old-generation revocation. Keep rollback assets and all existing database credential exports. Native deployment requires the public player at this exact HTTPS path; store signing and device tests are independent of static deployment.

Room Safety requires a supported desktop host and relay. The relay forwards moderation only after the room's authenticated host advertises support in a poll. Verify singers can still join a room hosted by an older desktop and submit queue requests after opening Room Safety. In a disposable room with the updated desktop, verify that a report reaches the host inbox.

### Opt-in host recovery compatibility

Smart Live Queue Recovery requires a matching desktop and relay. An opted-in host opens with the existing `slug` and `openId` plus `recovery: {version: 1, secret, attachment}`. The two distinct capabilities are independently generated 32-byte base64url secrets. The relay acknowledges only `recovery: {version: 1, recoverUntil}` in the private open and poll responses; secrets never appear in public lookup, activity metrics or the lease database. Legacy opens and polls keep their existing schemas. An older relay rejects the extended open before creating a room, so a host may explicitly fall back to an ordinary session without promising recovery.

Every opted-in room's poll, reply, close, screen, inbox and detach request requires its current `x-tpv-host-attachment` header in addition to owner authentication. `POST /v1/relay/host/recover` accepts exactly `{roomId, generation, secret, attachment, previousAttachment, operationId}` and atomically replaces the matching previous attachment while keeping the guest generation. Persist a new operation ID and attachment privately before sending; retry that exact attempt after an uncertain response. The same operation returns its original acknowledgement without extending grace. Older operation IDs cannot reinstate a retired attachment. There are at most 64 recovery operations per room lifetime. No provider, screen or guest mutation is replayed by this operation.

`POST /v1/relay/host/detach` takes the exact room identity and current attachment, marks the host offline and preserves up to 15 minutes of recovery, bounded by the room's original hard expiry. Duplicate detach does not renew grace. Polling with a detached or retired attachment is rejected. A successful authenticated current poll renews grace; public lookup and guest requests do not. Recover does not extend its deadline until the new host actually polls. Explicit close permanently fences the generation. The desktop must clear its local recovery intent before End Session or End Show and keep guest credentials in its private show storage. Existing guest resume issues fresh process-scoped bearers for the original participants.

Recovery state is memory-only on the relay. Startup and shutdown retain their existing lease deactivation policy, so **relay restart still ends these rooms** and still requires the normal no-active-room/no-unexpired-lease rollout window. There is no new MySQL schema or credential requirement. Stage the coupled desktop/relay protocol with a disposable show, verify old clients, detach/recover/expiry, stale host replies and explicit stop, and retain the existing rollback bundle. Do not restart a live relay to test recovery.

The optional `POST /v1/relay/host/release` operation takes exactly `{roomId, generation, slug}` under owner authentication. It releases only that inactive reservation; an active or recovery-protected lease is rejected. It preserves open tombstones and treats a repeated release as complete without touching any newer reservation, even if another owner has since claimed the slug. It does not rename or claim a new room.

These assets serve `https://queue.thepropervolume.com` through an isolated relay
on loopback port 8766. The desktop remains authoritative for show state, guests,
queue changes and command receipts. The server's separate MySQL schema `tpv_queue_relay` contains relay
lease metadata; its backup is not a show backup. The website and shared catalog
retain their independent configurations.

## Optional administration activity listener

The relay source supports an operator-only snapshot on a separate loopback listener. It is disabled when both `TPV_QUEUE_ADMIN_ACTIVITY_PORT` and `TPV_QUEUE_ADMIN_ACTIVITY_TOKEN_FILE` are absent. Set both to enable it. Partial or invalid configuration and listener failures leave the public relay serving Live Queue and disable the private reader and local writer routes. Do not add this listener to either public relay vhost. The website must use its separately authenticated server-side bridge, never this credential in a browser.

Use an unused port such as `8774`, distinct from the public relay backend. In the current deployment, `8770` is the private account lookup service. Generate a new random 32-byte base64url token (43 characters) solely for the relay activity reader. Preserve existing host, account, catalog, ratings, publisher and website credentials. Keep the source token in a root-owned mode-0600 file; never place it in argv, chat, URLs, repository files or logs. Pass it with systemd `LoadCredential`, then copy it into the relay's private runtime directory as mode 0400 before startup. Existing credential mounts on this host use 0440, which the strict reader deliberately rejects. Configure `TPV_QUEUE_ADMIN_ACTIVITY_TOKEN_FILE` with the absolute path to that owner-only runtime copy. The reader rejects symlinks, nonregular or oversized files, group/other-readable files and malformed tokens.

The private routes are `GET http://127.0.0.1:8774/v1/admin/booth/sessions` and `/v2/admin/booth/sessions`, with `Host: 127.0.0.1:8774` and `Authorization: Bearer <dedicated-token>`. They require a loopback peer, reject Origin headers and return no CORS permission. Responses use `Cache-Control: no-store`. The public port 8766 does not mount either route, even when the administration listener is enabled. An unavailable store or stopped broker returns 503, not a fabricated empty result.

Successful responses contain only:

```json
{"ok":true,"observedAt":"2026-12-01T00:00:00.000Z","onlineWindowSeconds":45,"onlineCount":0,"sessions":[],"truncated":false}
```

Each v1 session has only `id`, `lastHostPollAt` and `expiresAt`. The ID is a random memory-only tag, unrelated to the room or owner. It rotates after an offline gap or new room generation and after relay restart. The list is capped at 100; `onlineCount` retains the actual count and `truncated` is explicit. An internet session is online only when its active, unexpired, unfenced lease has a recent authenticated host poll within 45 seconds. The snapshot performs no database reads, expiry work, presence renewal or durable writes. It excludes room codes, links, room/owner/account IDs, host kind, names, addresses, songs, queues and credentials. Self-provisioned desktop hosts and mobile hosts share the anonymous owner namespace, so that namespace cannot identify the app type. Offline, local-only and LAN-only app activity is outside v1's observation scope.

The v2 projection adds optional local-show reporting, while v1 stays compatible and internet-only:

```json
{"ok":true,"version":2,"observedAt":"2026-12-01T00:00:00.000Z","scope":"reporting-shows","internetWindowSeconds":45,"localWindowSeconds":75,"onlineCount":0,"counts":{"internet":0,"local":0},"sessions":[],"truncated":false,"localReportingEnabled":false}
```

V2 rows contain only `id`, `mode` (`internet` or `local`), `lastContactAt` and `expiresAt`. The same 100-row cap applies to the combined list, with accurate total/per-mode counts. A fresh internet room suppresses a local row for the same private host authority; those authority IDs never enter the projection. The source supports the local protocol only when `TPV_QUEUE_LOCAL_PRESENCE=yes`. It defaults off; Desktop reporting also requires its own explicit default-off client setting, a compatible client release, and an operator-provisioned owner connection on that installation. This is expiring presence from reporting shows, not a census of every installed or running app. Offline apps cannot report.

Public writer routes use the existing exact queue Host and trusted proxy boundary, require POST with at most 1024 bytes of JSON and reject every Origin header, including the queue origin. They are for the native/main-process client, not browser or mobile web code. No cookie or website account credential is used:

- `POST /v1/presence/enroll` accepts exactly `{}` with the existing operator-provisioned room owner bearer. A device proof or a temporary automatic-host bearer cannot enroll local reporting. It returns `{token,expiresAt}`, scoped to local reporting.
- `POST /v1/presence/heartbeat`: send exactly `{}` and the current presence writer Bearer. The result is `{ok:true,expiresAt}`. Only this creates/renews visible local presence, with a 75-second expiry.
- `POST /v1/presence/close`: send exactly `{}` and the current presence writer Bearer; the result is `{ok:true}` and immediate removal.

Enrollment alone is invisible, and replacement invalidates the prior writer. Entries, hashes and opaque tags exist only in memory; no additional database objects or history are created. The registry holds at most 200 pending/live writers and rejects additional enrollment until space is available. Enrollment is limited to 12/minute/IP, heartbeat/close to 12/minute/writer, with presence-only limits of 600/minute/IP and 2400/minute globally. These limits are separate from public Live Queue limits. A compatible client must recover from expiry, restart and rate responses without automatically re-enabling an opted-out setting. Keep proofs and writer tokens out of all logs, screenshots and website responses.

Before installing a relay bundle or configuration, coordinate with the desktop and website maintainers and verify no active show will be interrupted. Relay startup deactivates active leases, so any restart requires the normal quiet rollout window. Preserve the deployed application version and source unless a broader upgrade was separately reviewed. This feature requires no database migration or additional schema object. Never add a metrics table/view inside the relay's exact four-table schema. Disabling the listener requires unsetting both variables and another coordinated restart; the separate bridge must show unavailable rather than zero until reconnected.

Run `npm run typecheck` and `node --import tsx --test tests/relay/*.test.ts`. These synthetic tests exercise the capability, network/origin boundary, private file configuration, privacy projection, freshness, expiry, fences, truncation, local enrollment/renewal/closure, host-credential compatibility, duplicate suppression and read-only behavior. They do not establish live production integration or that a compatible desktop reporter has shipped.

## Files and private owner configuration

Install the trusted Node executable from `/opt/tpv-karaoke-catalog/node` as
`/opt/tpv-queue-relay/node` using a copy, not a symlink. Install the tested bundle
as `/opt/tpv-queue-relay/queue-relay.cjs` and the fixed singer build as
`/opt/tpv-queue-relay/web/`. The directory and assets must be root-owned and
unwritable by the service: directories 0755, assets/bundle 0644, executable 0755.
Install `backup-leases.sh` executable and `verify-restore.py` beside the bundle.

Create root-owned mode-0700 `/etc/tpv-queue-relay`. Generate an owner UUID and a
cryptographically random high-entropy owner token privately. The root-owned
mode-0600 `owners.json` contains **only the token hash**:

```json
{"owners":[{"id":"OWNER-UUID","tokenSha256":"SHA256-HEX-OF-OWNER-TOKEN"}]}
```

Use lowercase 64-character SHA-256 hex. Keep the plaintext token only in a
separate root-owned mode-0600 client configuration export for secure transfer to
the authorized desktop. Never put it in argv, chat, repository files, invitation
URLs, renderer storage or request logs. Leave old owner records in place until a
reviewed credential change is required; deleting a record revokes that owner's
future authentication. Restart the service to reload a changed owners file.

`tpv-queue-relay.service` uses DynamicUser, private state and runtime directories,
and systemd credential loading. Its owner hash configuration is copied as
mode 0400 into the private runtime directory to satisfy strict private-file
checks on systems whose credential mounts use mode 0440. Persistent metadata is in MySQL over `/run/mysqld/mysqld.sock`. The runtime
account has SELECT/INSERT/UPDATE/DELETE only on `tpv_queue_relay`; the service
cannot create tables or write code/web assets. Runtime MySQL credentials are
loaded through systemd and copied into the same private runtime directory as
mode 0400 files.

### Recovery after MySQL maintenance

Keep the relay enabled so systemd starts it after MySQL at boot and whenever
MySQL starts again. The relay's `Requires=mysql.service` stops it when MySQL
stops. The weak startup dependency in `mysql.service.wants` brings the relay
back after MySQL starts, while allowing MySQL to run if the relay fails.

For an already-enabled installation, install the updated unit and run
`sudo systemctl add-wants mysql.service tpv-queue-relay.service` to add the
persistent dependency. This operation does not restart either service.
Check that `systemctl show mysql.service --property=Wants` includes the relay
and that `https://queue.thepropervolume.com/healthz` returns HTTP 200.

Rehearse separate MySQL stop and start operations on a staging host. Plan
production maintenance for a quiet window because relay startup invalidates
existing room leases. Verify public HTTPS health after maintenance.

## MySQL provisioning and migrations

Run `python3 provision-db.py --apply` as root only after reviewing the assets.
It creates a new isolated `tpv_queue_relay` schema and three accounts through root
socket authentication, preserving the existing owner registry and host exports:

- `tpv_queue_runtime`: SELECT, INSERT, UPDATE, DELETE.
- `tpv_queue_migrator`: runtime privileges plus CREATE, ALTER, INDEX, REFERENCES.
- `tpv_queue_backup`: SELECT, SHOW VIEW, TRIGGER, used only for private dumps.

All grants escape underscores and apply only to this schema. Passwords and role
`.cnf` files are root-owned mode 0600 under `/etc/tpv-queue-relay`. Client options
are in `[client]`; `database=tpv_queue_relay` is in `[mysql]`, so `mysqldump` does
not receive an unsupported database option. The separate `db-managed.json`
manifest tracks database files only. `--check` verifies account identities,
exact privileges and managed file hashes without altering them. Unknown existing
schemas/accounts, conflicting DB files and incomplete `.db-provisioning` state
are refused; inspect failures privately rather than deleting state and retrying.
No generated credential is printed and `owners.json` is never overwritten.

Apply the bundle's explicit MySQL schema initialization/migrations using the
migrator credential before starting the runtime service. Keep the shared
`/run/lock/tpv-queue-relay/database.lock` locked for DDL, just as the backup script
does. Keep the migrator credential out of the runtime unit and desktop builds.
The service must fail closed on missing/incompatible tables rather than creating
them with its runtime account. No production file database is used.

## Service and TLS activation

1. Verify the bundle and assets, owner configuration, provisioned MySQL schema,
   environment contract and installed Node version. Install the service and backup units into
   `/etc/systemd/system/`, and tmpfiles configuration into
   `/etc/tmpfiles.d/tpv-queue-relay.conf`. Create the private backup directory.
   Verify units and reload systemd, without enabling services yet.
2. Start the relay locally and confirm it listens only on `127.0.0.1:8766`.
   Check exact Host/Origin guards, owner authentication, guest authentication,
   slug lease isolation, duplicate/replayed commands, disconnected-host behavior,
   body/connection/rate limits and static asset path restrictions. The server
   must accept exactly one valid `X-TPV-Client-IP` only from the loopback proxy.
   Direct tests can use proxy trust disabled or explicitly supply that header;
   never add trust for arbitrary external forwarding headers.
3. Obtain a separate certificate lineage `tpv-queue` for
   `queue.thepropervolume.com` using the existing private Certbot Cloudflare DNS
   configuration. DNS A/AAAA records are managed by the PC owner; certificate
   issuance makes only the temporary ACME TXT changes. Preserve the catalog
   certificate and its renewal hook.
4. Install `tpv-queue-cert-reload` as executable root-owned
   `/etc/letsencrypt/renewal-hooks/deploy/tpv-queue-cert-reload`. It reloads Apache
   only for `/etc/letsencrypt/live/tpv-queue`, after a successful configuration
   check. Certbot's existing timer handles renewal scheduling.
5. Enable the required Apache modules, including `remoteip`. Install
   `apache-queue.conf` as `010-tpv-queue-relay.conf`; do not replace or reorder the
   existing catalog's first TLS deny vhost. Run `apache2ctl configtest` and
   inspect `apache2ctl -S` before reloading. The queue vhost serves only the exact
   hostname; other hostnames retain the existing deny fallback or website vhost.
   HTTP queue access is denied without a token-bearing redirect.
6. Verify HTTPS externally through Cloudflare and direct-origin tests, including
   invalid Host/Origin, spoofed forwarding headers and invalid tokens. Verify
   that catalog access and unknown-host denial still work. Test desktop show
   creation and singer join/request through the public hostname before enabling
   the relay at boot. Do not claim physical-device verification from local tests.

The proxy forwards every path to the relay. The relay itself must whitelist
routes and serve static assets exclusively from the configured immutable web
root. Apache preserves Host and Origin so the application can enforce exact
public origin. Both layers enforce bounded input. Access logs contain only time,
status, elapsed time and response size; error output for this vhost goes to
`/dev/null`. Application journals must remain free of tokens, bodies and request
URLs. Browser secrets belong in headers/bodies or invitation fragments, never
query strings; remove invitation fragments from browser history after reading.

## Trusted client addresses through Cloudflare

The queue vhost uses `CF-Connecting-IP` through `mod_remoteip`, trusting only
Cloudflare's published IPv4/IPv6 networks. These directives are vhost-local and
must never become a global unbounded trust setting. Late request-header edits
remove incoming `X-TPV-Client-IP`, `Forwarded`, `X-Forwarded-*` and Cloudflare IP
headers, then set exactly one `X-TPV-Client-IP` from Apache's verified
`REMOTE_ADDR`. Direct-origin clients retain their actual socket IP even if they
send spoofed forwarding headers. The loopback relay must never be exposed on a
public interface. Owner/session limits remain necessary alongside IP limits.

The checked-in range list was read from Cloudflare's official
[IPv4 list](https://www.cloudflare.com/ips-v4) and
[IPv6 list](https://www.cloudflare.com/ips-v6), following its
[visitor IP restoration guidance](https://developers.cloudflare.com/support/troubleshooting/restoring-visitor-ips/restoring-original-visitor-ips/).
Review later changes against those sources before updating and reloading; do
not download and activate unreviewed lists automatically. Apache documents the
[trusted proxy boundary](https://httpd.apache.org/docs/2.4/mod/mod_remoteip.html)
and [late request-header processing](https://httpd.apache.org/docs/2.4/mod/mod_headers.html).
If Cloudflare Pseudo IPv4 is configured to overwrite headers, adjust that setting
with the DNS owner before relying on IP limits; this proxy does not use arbitrary
client-supplied fallback IP headers.

## Lease metadata backup and recovery

The daily root backup service uses only the dedicated read-only MySQL backup
credential at `/etc/tpv-queue-relay/backup.cnf`. It creates a transaction-consistent
InnoDB dump with `mysqldump`, verifies gzip integrity, publishes it atomically
without overwriting another file, and retains 14 snapshots. Files are root-owned
mode 0600 under `/var/backups/tpv-queue-relay`; backup and DDL share a private
lock. Stored routines and events are excluded. Dumps contain lease metadata,
never authoritative show queues or plaintext owner tokens. A valid gzip file
alone does not establish recoverability.

Before enabling the timer, stop the relay, run the installed backup service once,
and run `python3 /opt/tpv-queue-relay/verify-restore.py --apply`. The drill requires
an inactive relay, restores the newest private dump into a new disposable schema
through a temporary account restricted to that schema, and compares DDL, row
counts and all lease contents to the unchanged source. The temporary schema and
account are removed afterward. No live schema is overwritten. If a stale backup
is selected, the comparison fails; take a new dump after stopping the relay.

After the actual dump/recovery drill succeeds, restart the relay and enable its
daily backup timer. Verify that process restart or restored lease metadata never
resumes a host connection, guest session, pending request or autoplay. A real
restore requires stopping the relay and reviewing the target, ownership and
schema version separately; the verification helper intentionally cannot restore
over the live schema. Arrange off-host copies separately if these leases must
survive server loss. Losing relay metadata must leave the desktop's existing
local show usable.

## Booth mobile accounts

Booth accounts use a separate `tpv_booth_accounts` database. The room lease schema,
desktop show ownership, and website member database retain their existing roles.
Room nicknames, playlists, and account sessions remain separate. The service stores
a normalized email, display name, salted scrypt password verifier, and hashes of the
temporary verification and session tokens. Account links expire after 30 minutes
and work once; sessions expire after 30 days. Password reset revokes old sessions
and outstanding account links. Lookups, sign-in attempts and mail are rate limited.

The 0.10.19 candidate adds the private profile endpoint and the
`booth_account_profiles` table. For an existing database, apply the reviewed
`booth-accounts.sql` to `tpv_booth_accounts` with an administrator connection
before starting the new relay. Table creation is idempotent. Verify that the
existing schema-scoped runtime grant covers the new table. Keep the existing
secrets and take a private backup before upgrading. Check that an authenticated
session can read and update only its own profile.

The additive `booth_account_usernames` table stores only explicitly selected
custom handles, unique across accounts and normalized to lowercase. Existing
and new accounts without a handle use their canonical email as their private
username; migration does not copy it into a publicly searchable field. Apply
the reviewed idempotent `booth-accounts.sql` and verify the runtime's existing
CRUD grant covers the new table before enabling username editing.
Authenticated GET/POST `/v1/mobile/account/username` reads or updates only the
signed-in account's handle; setting the account's own email removes the custom
handle. Password authentication accepts handles or email and preserves
the existing email-verification rules. A legacy schema retains email sign-in.
Custom handles remain undiscoverable until the exact profile is approved for
publication. The custom handle is included in the reviewed projection digest;
an edit makes an earlier approval stale. `GET /v1/mobile/account/public-name/<handle>`
applies the same publication and account block policy as lookup by opaque slug.
No account email is exposed by that lookup. Rollback preserves the custom handle
table; an earlier server may accept email sign-in only.

One-time setup on Linode III:

1. Keep the existing relay secrets and install the reviewed `booth-accounts.sql`
   and `provision-booth-accounts.py` beside one another. Run the provisioning
   script with `--apply` through root's MySQL socket. It creates only the Booth
   account database and runtime grant, reuses the verified sender from the private
   website staging mail configuration, and writes account credentials under
   `/etc/tpv-queue-relay` without printing them. A failed apply leaves a marker for
   private operator inspection and never replaces credentials.
2. Install `scripts/booth-account-mail.py` into `/opt/tpv-queue-relay/` and the
   private `tpv-booth-account-mail.service` into `/etc/systemd/system/`. The
   adapter uses the existing Google Workspace relay with verified STARTTLS over
   IPv4 and accepts only token-authenticated loopback traffic. Configure sender and
   envelope addresses on the same TPV domain. Start the unit and keep the queue
   relay itself restricted to localhost egress.
3. Install `booth-accounts.conf` as a queue relay service drop-in. Stage the
   reviewed relay and mobile web builds. Before restart, check for active rooms
   and preserve the current bundle, static app, and configs in a private backup.
   Restart only when idle. Confirm guest routes, Apache syntax, and
   `GET /v1/mobile/account/status` reports `enabled: true`, then verify actual
   email delivery during an account owner’s authorized test.
4. Keep the Booth account schema in the private database backup policy. It is
   independent of the existing queue lease dump. Protect account backups as
   user data. When retiring this beta feature, disabling the config and sidecar
   preserves the account data for a verified restore.

### Account songbook and public profiles

The additive `booth_account_songbooks` table in `booth-accounts.sql`
stores each signed-in account's songbook, playlists, performance history,
recording preferences, manually chosen favorite artists and rooms, and
privately imported Spotify artist references. It also stores the publication
settings, an opaque public profile identifier when published, a monotonic
revision, and 128 recent operation identifiers. Its foreign key deletes all of
this data on account deletion. The existing runtime grant needs SELECT,
INSERT, UPDATE and DELETE for the new table; the relay itself does no DDL.
Apply the idempotent reviewed account schema as the database administrator,
using the coordinated private account backup and restore procedure. Do not
change the queue lease or catalog schema. Confirm the new table and backup
coverage before enabling this feature on a live server.

The account service continues to work against the older schema. Once the
additive table passes preflight, `GET /v1/mobile/account/status` includes
`capabilities.songbook: true`.

- `GET /v1/mobile/account/songbook` requires a current account bearer and
  returns the caller's full private songbook receipt (including revision).
- `POST /v1/mobile/account/songbook` requires the same bearer and a bounded
  JSON mutation `{expectedRevision,operationId,data}` (1 MiB request ceiling).
  Concurrent changes return HTTP 409 with the current receipt; clients reapply
  only their pending operation against that revision. Reusing a retained
  operation UUID acknowledges it without writing the supplied data again.
  The receipt includes `receiptHistoryStartRevision`; an uncertain operation
  attempted earlier than that floor must be reconciled rather than replayed.
  A lost write authorization is rechecked after the account row is locked.
- `GET /v1/mobile/account/public/<opaque slug>` is separately gated by the
  public-profile safety system. The response contains the limited reviewed
  public projection and its content checksum. A singer can independently choose
  the manually favorited artists, titles and artists from history, individual
  playlists, and profile photo to share. The public view excludes account email
  and numeric IDs, timestamps, private room and recording IDs, song preferences,
  and all Spotify-imported artist data. It excludes playlists and avatar unless
  explicitly selected. Turning off publication revokes the link after sync;
  turning it on again issues a new link and requires review. Reads are non-cacheable
  and there is no public profile directory. When an account bearer is provided,
  applicable account-pair blocks are enforced and only the viewer gets an own-profile
  boolean. Anonymous access is limited to reviewed content.
- `GET/POST /v1/mobile/account/public-safety` requires a verified account
  session. It exposes private publication status and the account's own block
  list, or accepts an exact versioned consent/report/block/unblock command.
  Reports use an operation UUID, the viewed checksum and bounded reason/details.
  An accepted report replays its original receipt, and a changed profile cannot
  become substitute evidence for a first-time stale submission.

Verify sign-in, private account isolation, a stale write and a retry after an
intervening update, public publication and revocation, and the foreign-key
cascade using disposable accounts. Do not use an actual singer's songbook for
deployment checks. A production account privacy statement needs to describe
this new storage and opt-in publication, including account backup retention
and moderation handling for public content, before inviting live users.

The HTTPS relay accepts credentials only on `/v1/mobile/account/` routes.
Native clients can use the app's fixed webview origins; room APIs keep their
previous origin policy. Email links carry the one-time proof in the fragment of
`https://queue.thepropervolume.com/app/?account=1`. Keep this public app path deployed with
matching link redemption. On iPhone and Android, users can paste the link into
Booth or verify in the browser and return to Booth to sign in with a password.

### Optional Proper Volume website sign-in

Apply `booth-site-identity.sql` to the existing Booth account database using an
administrator connection. It adds the immutable website-subject mapping and the
used-nonce table. The relay creates a Booth profile only after an authenticated
website callback. An exact verified email can link an existing profile once.
Reassigning a linked profile or changing its email requires separate migration.

Install `booth-site-identity.conf` as a relay service drop-in with both private,
root-owned credential files. The lookup token and the assertion key are distinct
32-byte values written as unpadded base64url. The relay contacts only
`http://127.0.0.1:8770/lookup`; the gateway accepts a bearer-authenticated
`POST {"email":"…"}`, forwards it only to the official website lookup endpoint,
and returns exactly `{"registered":true|false}`. The website can check legacy Booth
membership with the same lookup token in a server-side `POST` to
`/v1/mobile/account/site/lookup`. That route rejects browser origins.

Deploy the website's private `/api/booth/password` endpoint and the updated
loopback bridge before enabling the new mobile client. The bridge uses the
existing fixed website origin, verified TLS connection and lookup credential.
The relay checks the authenticated response's website account ID and exact
email before issuing a Booth session. New Booth signups create the account and
session together without mail. Their password verifier records that email
ownership was not verified, and those accounts cannot establish a website
identity or trigger the earlier email-link flow. No Booth database migration is
required. After accepting password-only registrations, roll back only to a
relay build that recognizes these verifiers and retains the website-link guard.

Deploy the compatible mobile build and website sign-in route before enabling
the integration. The website verifies its public member session and signs the
short-lived callback for the fixed queue app origin. The browser binds the handoff
to its original tab with a PKCE verifier, strips the proof from the URL, then
redeems it once. After email verification in a new tab, open
`/app/?account=1&website=1` to start a new handoff. Guest admission and staff
permissions remain on their existing authority boundaries. On rollback, remove
the drop-in and keep the migration tables and credentials privately backed up.


### Public profile review operations

Public sharing is disabled by default. Private account Songbook sync does not
require the public-profile safety tables. Apply the additional
`booth_public_profile_reviews`, `booth_public_profile_blocks` and
`booth_public_profile_reports` definitions in the reviewed account schema
with the account administrator, following the private consistent-backup and
isolated restore process. No room lease schema changes are involved.
The relay enables public sharing only when `TPV_PUBLIC_PROFILES=yes` is set
and the safety schema (columns, unique indexes and account-deletion cascades)
and Songbook preflight pass. Leave the flag unset until the reviewer workflow,
privacy/rules publication, and disposable tests below are verified.

Use a private Linux operator account and separate local MySQL principal
`tpv_public_profile_reviewer`. Grant only the necessary account ID/name,
profile bio/photo, Songbook projection source columns and the custom username
(`SELECT (account_id,username)` on `booth_account_usernames`), safety-table reads,
review approval/suspension writes and report resolution/retention writes.
The reviewer only locks the review row, so the account, profile, and Songbook
tables need column-scoped SELECT privileges. Review writes can be limited to
INSERT (account_id, suspended) and UPDATE (approved_hash, suspended). The
reviewer must not grant the account's rules consent.
Do not grant the moderator account password hashes, account sessions, room
lease data, provider or website credentials, schema/admin privileges or an
external database connection. The review process necessarily reads the private
Songbook row to compute the explicitly selected projection; it never emits
the private Songbook, passwords, email, or report author's identity. Keep both
database passwords private. Individual authorized reviewers should invoke the
fixed local tool through a root-managed restricted wrapper under its own
non-root OS account, with a fixed private output directory, no direct database
credential access, and audited individual access. There is no public or relay
HTTP reviewer route. Provision the separate credential securely as a private
regular 0600 file readable only by the reviewer service account.

Build the pinned `scripts/public-profile-review.ts` entrypoint with the
repository's local esbuild into a Node 24 CommonJS bundle (bundle
`mysql2`, no desktop modules) or use the verified pinned source checkout
with its local dependencies. Run under the restricted operator wrapper with
`TPV_MYSQL_SOCKET` and `TPV_PUBLIC_PROFILE_REVIEW_PASSWORD_FILE` set to
the private Unix socket and password file. Neither passwords nor account
session tokens belong on the command line. Example commands below use
`node /opt/tpv-public-profile-review.cjs`; replace the review account references,
checksums, receipts and private file names with the actual operator results.

- `queue [after-account-id]` scans up to 50 candidate records per page. Continue
  from the returned `next` cursor until null. Only consented, unsuspended
  profiles requiring review appear as candidates.
- `show ACCOUNT_ID /private/review/candidate.html` creates one new 0600 offline
  HTML preview of the actual candidate text and selected photo. Verify all
  content against the Public Profile Rules. It contains the current checksum
  and is escaped with external resources blocked. Never serve the review file
  over HTTP or reuse a stale preview. Remove it after review under the existing
  private-data procedure.
- `approve ACCOUNT_ID CONTENT_CHECKSUM` approves only that exact contemporary
  projection. A changed candidate, missing consent or suspension rejects the
  action. Public edits immediately hide the previous link until the new
  projection is approved, while private-only edits do not invalidate approval.
- `reports [after-receipt]` lists open reports in pages of 50, and
  `report RECEIPT /private/review/report.html` renders the exact content
  captured when the signed-in viewer reported it and the private details.
  Review promptly. `suspend ACCOUNT_ID` instantly hides the subject's public
  profile across slug rotations, while `resume ACCOUNT_ID` removes suspension
  and requires a new exact-content review. `resolve RECEIPT` records completion.
  A report is not automatically a suspension.
- `prune-resolved` removes up to 1,000 resolved reports older than 90 days;
  run regularly. Unresolved reports remain available to reviewers, while
  either involved account's deletion cascades its linked reports/blocks/
  review state. The reported evidence is a snapshot of already-public
  information, including the opted-in avatar if present. Protect it as
  private safety data. Backup expiry remains a separate retention process.

### Structured private reviewer subprocess

For a separately authenticated moderator gateway, build only the reviewed
`scripts/public-profile-review-json.ts` entrypoint using the same standalone
Node 24 CommonJS/esbuild approach and fixed private reviewer credentials.
The gateway must authorize the designated human staff identity on each request,
serialize reviewer execution, and enforce its own bounded process deadline.
Only the restricted local wrapper may invoke the subprocess. The process has
no HTTP listener and accepts no command-line arguments or destination paths.
It requires the verified username schema to keep the reviewed digest aligned
with the current public projection.

The subprocess reads one UTF-8 JSON object to EOF within five seconds (maximum
4,096 bytes), rejecting duplicate, missing or additional fields. Its inner
request has exactly `version: 1`, `operation` and `params`. For example:

```json
{"version":1,"operation":"queue","params":{}}
```

The allowed operations are `queue` (optional numeric `afterAccountId`), `show`,
`suspend` and `resume` (numeric `accountId`), `approve` (numeric `accountId` and
exact lowercase SHA-256 `digest`), `reports` (optional `afterReceipt`), and
`report` and `resolve` (an exact 43-character base64url `receipt`). Account IDs
are positive uint32s. `queue` returns a `next` scan cursor even when the
filtered candidates array is empty. Reports are limited to 50 per page, with
the last receipt as `next` for a full page. Candidate and report details contain
only the verified selected projection, consent/review metadata or the
historical report subject, reason, details and resolution time. Never log or
cache the JSON content, render profile text as HTML, serve the credential file,
or expose the subprocess directly to a browser. The gateway must supply the
external correlation ID, actor authorization, time, no-store response and
transport failure classification. No report author or private Songbook fields
are returned. The offline CLI remains available for local private review and
retention.

A handled response is one bounded JSON line of at most 4 MiB. Success is
`{ "ok": true, "result": ... }`. Failure is `{ "ok": false, "error": {
"code": "...", "outcome": "NOT_APPLIED" | "UNCONFIRMED" } }`. Invalid input,
missing evidence and exact-content conflicts are definite failures. A generic
read failure is unavailable. After a mutation is dispatched, an uncertain
commit or unconfirmed resolution is returned as `UNCONFIRMED`. A decision
acknowledges application of that exact action, and a resolution acknowledges
its persisted first timestamp. Reconcile with an independent read after an
uncertain outcome. Never automatically repeat a mutation or assume approval
still applies to content that has changed. A crashed or timed-out subprocess
is an unavailable or uncertain transport result for the gateway to classify.

Before enabling the feature, verify the assigned reviewers and response
workflow, published Public Profile Rules and app privacy disclosure, current
private backup coverage/restore including new tables and deletion retention,
locked-down operator access, and successful exact-content consent/review,
report replay, stale-report rejection, suspension, block/unblock across a
republished slug, and account deletion with disposable profiles. Test a signed-in
viewer and anonymous visitor in the real application. Enable the environment
flag during the next coordinated quiet relay window only after these operational
steps are ready. Turning off the flag immediately disables access at the next
relay start without deleting private Songbook or moderation data. The review
feature is independent of existing room safety and room hosts.
