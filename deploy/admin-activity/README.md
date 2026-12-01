# Private karaoke activity integration

This operator package connects the website backend to live KaraBooth presence and forward-only KaraBooth/KaraStudio package-response counters. It does not require a remote database connection. The website's own administrator authorization must protect its dashboard and API.

## Read interfaces

The apps TLS virtual host proxies only these exact GET routes to `127.0.0.1:8773`:

* `/internal/admin/v1/downloads`: `{version:1,since,observed_at,counts:{booth,studio},unit:"eligible-desktop-package-start-responses-v1",range_policy:"full200-and-initial206",historical_complete:false,coverage_complete_since_start:true}`.
* `/internal/admin/v1/booth/sessions`: `{ok:true,observedAt,onlineWindowSeconds:45,onlineCount,sessions:[{id,lastHostPollAt,expiresAt}],truncated}`. This compatible version contains online internet rooms only.
* `/internal/admin/v2/booth/sessions`: `{ok:true,version:2,observedAt,scope:"reporting-shows",internetWindowSeconds:45,localWindowSeconds:75,onlineCount,counts:{internet,local},sessions:[{id,mode,lastContactAt,expiresAt}],truncated,localReportingEnabled}`. Modes are exactly `internet` or `local`.

Read requests require a dedicated website-backend bearer. The website generates at least 32 random bytes, stores its token privately, and provisions only its SHA-256 digest to the adapter. The adapter compares `SHA256(the supplied token)` in constant time; the digest itself is not a bearer. Keep the token out of browser code, URLs, logs, chat and release artifacts. No CORS is enabled. Use verified TLS, a fixed origin, a 3-second website timeout, a 32 KiB response cap and a cache of at most 15 seconds.

Missing, stale, incomplete or failed sources return HTTP 503 with a generic error; this must display as unavailable, never zero. HTTP 401 rejects a missing/incorrect read token. A genuine available zero is valid. All responses prohibit caching.

## Presence and local-show writers

The relay exposes a separate loopback listener on `127.0.0.1:8774`, using an independent internal reader token. It is never mounted on the public relay listener. Both `TPV_QUEUE_ADMIN_ACTIVITY_PORT` and `TPV_QUEUE_ADMIN_ACTIVITY_TOKEN_FILE` must be configured; neither enables it by default. Configure `TPV_QUEUE_LOCAL_PRESENCE=yes` explicitly to enable local enrollment. Both remain opt-in server features. Invalid observer configuration or a failed observer listener leaves public Live Queue available. Local writes require the private observer to be available.

Internet presence requires the current active, unexpired, unfenced lease and an authenticated host poll within 45 seconds. Reporting reads neither renew presence nor perform database expiry work. A reserved lease, website login, or Booth account login does not establish an online show.

Local reporting requires deliberate opt-in in a compatible desktop app and a private connection file for an operator-provisioned host owner. Nothing reports at startup or from a quiet restored show; a confirmed play activates a reporting epoch. The client stops reporting for Live Queue, Stop, quit, restore and opt-out, with a bounded pause/intermission grace. Old apps and apps without internet access cannot be enumerated. Presence is self-reported activity, not attested hardware identity.

The native/main-process client uses fixed `https://queue.thepropervolume.com` HTTPS POST routes, omits `Origin`, rejects redirects and sends JSON only:

* `/v1/presence/enroll` accepts exactly `{}` with an operator-provisioned room owner bearer. A device proof or a temporary automatic-host bearer cannot enroll a local reporter. Success returns `{token,expiresAt}`. The fresh 32-byte base64url writer grants local reporting only. Its expiry is epoch milliseconds.
* `/v1/presence/heartbeat`: `{}` plus the new writer bearer; returns `{ok:true,expiresAt}`. Heartbeat every 20 seconds. The server fixes mode to local and extends a 75-second TTL.
* `/v1/presence/close`: `{}` plus that writer; returns `{ok:true}` and revokes it.

Enrollment alone is invisible. Expired/closed writers cannot revive; reenrollment replaces the owner's old writer. A fresh internet room suppresses the local reporter for the same private host authority. Sharing one managed authority across independent shows therefore shares its presence slot. Owner identifiers, proofs and tokens remain private. Exported IDs are random per live session; there are no slugs, join URLs, names, addresses, device types, media, queue details or local paths. The snapshot caps rows at 100 while retaining full per-mode counts and an explicit truncation flag.

## Download accounting and durable state

`downloads/apache-download-events.conf` classifies canonical package names with strict maintained role patterns and matching directory/filename versions. A successful final static response establishes the package role without a periodically refreshed map, so a new release's first request is covered immediately. Keep these patterns/tests aligned with package naming changes. Android/iOS development packages have separate counters and never enter desktop totals.

Eligible starts are GET 200 responses with a nonempty response body size, plus GET 206 responses whose server Content-Range starts at byte zero. Exclude HEAD, redirects, 304/errors, zero-size bodies, nonzero-offset and multipart range responses, metadata, source archives, blockmaps, documents and assets. A suffix request resolved by the server to the full file starting at zero also counts under this response-based rule. Apache `%B` is response body size, not proof of transferred bytes or completion. Retries, updater payloads and initial-byte probes each count; totals are not unique people, installations or completed downloads.

The dedicated log retains only request time, fixed app/role, final status, body size and a fixed range class. It contains no raw URI, query, IP, user agent, credentials or arbitrary headers. It lives outside Apache's ordinary log glob. A root-owned generation registry plus per-file headers identifies rename/gzip rotations. The collector's SQLite transactions commit cursors and counts together, detect rewrites/lost generations and retain totals after binary pruning. Known coverage loss makes public totals unavailable. A missing/corrupt database is never silently recreated, even by rerunning explicit initialization against the old registry.

Use `tpv-admin-metrics` as a dedicated unprivileged user. Keep `/var/lib/tpv-admin-metrics` and `/run/tpv-admin-metrics` mode 0700, database files 0600, and root-owned registry/log directories 2750 with the metrics group. No broad `adm` membership, publisher write access or MySQL access is needed. Use `firstaction` for the open-worker guard: deployed logrotate 3.21 compresses old archives before `prerotate`. Keep the early hook on newer versions too. Rotate only through the supplied guarded stanza: do not gzip/remove a raw segment still open by an old Apache worker, and write the new generation header before graceful reopen.

## Configuration, rollout and rollback

The adapter config contains exactly `website_token_sha256`, `relay_token_file` and `downloads_snapshot_file`. Install it privately using systemd `LoadCredential`; `%d` is expanded by systemd command lines, not inside JSON. The usual token path in adapter JSON is `/run/credentials/tpv-admin-activity.service/relay-admin-token`, and the export path is `/run/tpv-admin-metrics/downloads.json`.

Provision a fresh internal relay-reader token as a root-only 0600 file. Load it independently into both units. The relay's strict reader requires a copy with mode 0400 in its private RuntimeDirectory, following its existing credential-copy pattern; do not relax that check for systemd's possible 0440 mount modes. Never reuse host, voter, account, publisher or website credentials.

For first installation: stage and syntax-check Apache/units, initialize the private log generation, enable logging with a graceful Apache reload, wait for old untracked workers to retire, then set the immutable tracking start and explicitly initialize counters as root. Chown SQLite/sidecars to the metrics user before starting the collector. The one-time migration scripts intentionally refuse existing state; inspect their fixed deployment pins/paths before use. Retain the actual cutover timestamp and do not invent earlier totals.

A relay restart deactivates active leases. Verify zero active/unexpired leases immediately before any rollout, and coordinate a quiet window otherwise. Do not add reporting objects to the relay's exact-four-table database. Validate local health through the loopback listener with the expected Host/proxy header; an edge's rejection of a default scripting user agent is not a relay health failure. Validate the real native public ingress separately.

Rollback can disable the new proxy/listeners/collector configuration and restore the previous relay code in another quiet window. Preserve the SQLite state, generation registry and log segments. Never restore the application's MySQL database to roll back this feature. Keep private SQLite backups; recovery must preserve the original tracking epoch and database identity, and replay retained logs instead of resetting counters.

The separate `tpv-admin-download-backup.timer` runs at 04:25 America/New_York with up to 20 minutes of jitter and persistent catch-up. It runs the SQLite backup helper as the same metrics user, publishes private standalone snapshots and retains the latest snapshot for each of 30 UTC dates. The helper refuses root to avoid creating root-owned source WAL/SHM sidecars. Its snapshots contain aggregate/cursor state only, with no session information or credentials. Retain the root-owned generation registry and event logs as well; never lower the original tracking start when recovering a snapshot.

## Validation

```sh
python3 -m unittest discover -s deploy/admin-activity/service -p 'test_*.py'
python3 -m unittest discover -s deploy/admin-activity/downloads -p 'test_*.py'
npm run typecheck
node --import tsx --test tests/relay/*.test.ts
```

The isolated Apache tests require root, Apache modules and a Debian-style module path; they start their own temporary loopback instance and never control the installed daemon. All HTTP fixtures, IDs and credentials in tests are synthetic. For a positive live test, use a dedicated, disposable operator-provisioned owner and pass its protected token file to `service/live_presence_qa.py --owner-token-file`. Production verification should report aggregate status only. Keep bearer values and session records private. Clean up any disposable reporter immediately after its bounded end-to-end check.
