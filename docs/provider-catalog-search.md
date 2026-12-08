# Provider Catalog Search

The 0.4.3 development build extends the 0.4.2 provider metadata search with default public Sunfly Store title/SF-SKU discovery. Windows 0.4.3 is built and installed; packaged and installed search/identity, privacy, profile-file retention and no-autoplay checks passed. Linux 0.4.3 AppImage/Debian package checks passed from the same frozen runtime, including 52 focused tests and actual search/CLI/profile-clear checks. It does **not** connect their subscription playback. Windows 0.4.2 setup/ZIP and the actual 0.4.1→0.4.2 upgrade are verified. Live public KaraFun/Party Tyme metadata search passed in both the packaged and installed app. Linux 0.4.2 package checks passed; no native macOS build is claimed. See [installation status](installation.md) for delivered artifacts.

## Host Workflow

1. In **Preferences → Library & Sources → Search Results**, enable **Show results from unavailable sources**. Enable the desired catalogs in **Search Sources**, then search in **Song Library** with **All songs** selected. Public Sunfly Store discovery covers titles and SF SKUs.
2. Each service result shows its own service name alongside the artist, replacing the local DJ/brand-code position. These rows cannot be selected as playable songs, double-clicked into the queue, or added as local library versions. **View on Provider**, when available, opens an approved official page; it does not start booth playback.
3. Open **Sources → Third-Party Services** to see KaraFun and Party Tyme connection status or search those service catalogs directly.
4. Turn off **Show results from unavailable sources** to hide search-only matches from Song Library.

Service results appear only under **All Songs**. The library's local metadata review and content filters do not establish provider content coverage. The host authority also refuses all service discovery when the show is age-restricted or has a version allowlist, because these records have not been approved for that show. Changing the query, selected profile, enablement or policy hides obsolete results; late responses cannot replace the latest search. An unavailable service reports its own status without removing local or Karaoke Nerds matches.

## Available Catalogs

| Service | Metadata Source | What Is Verified | What Is Still Required |
| --- | --- | --- | --- |
| KaraFun | Its official [catalog-download page](https://www.karafun.com/karaoke-song-list.html) and linked public CSV. | The 13 November 2026 export parsed 90,284 records, preserving provider IDs, title, artist, language and the source's explicit-content advisory. Public metadata search needs no login or paid API plan. | Account linking, subscription entitlement, playback SDK/API, reporting, platform support and applicable usage rights. |
| Party Tyme | Its official [public catalog table](https://www.partytyme.com/Party_Tyme_Pro_update.htm). | The 13 November 2026 table parsed 44,967 rows. Search retains provider code, title, artist, language and duration where valid. Public metadata search needs no login or paid API plan. | Player-vendor access, account linking, subscription playback, reporting and applicable usage rights. |
| Sunfly Store (0.4.3 development build default) | Public store search and matching public product-page metadata; no credential required. | The source adapter returns at most five first-page individual-song products by title/SF SKU, with separately retained store IDs/SKUs. Artist/duration are accepted only from cross-matched Product/MusicRecording JSON-LD. | 0.4.3 delivery verification, artist-search validation and broader discovery. This is not the full streaming catalog or a streaming entitlement. |
| Sunfly Developer (optional) | Its protected developer catalog API, with an explicitly selected provider-issued access key. | The desktop adapter is fixture-tested and searches only a complete, bounded catalog snapshot. | A real approved developer key and live schema/catalog validation. An ordinary Sunfly account password is insufficient; an invalid selected profile does not fall back publicly. |
| Stingray | Its documented v1 device login and song-search API, with a provider-issued API-key profile. | The desktop adapter is fixture-tested for device authentication and metadata-only song search. | An issued API key and authorized device profile, plus live compatibility and account/usage validation. Consumer sign-in and the separately documented OAuth flow are not interchangeable with this profile. |

The record counts describe the inspected exports, not a promise that every recording is playable or available in a particular territory. Title/artist similarity does not merge recordings across services: each result retains its provider and provider-specific ID. A catalog row, explicit-content advisory or successful login does not establish a playback entitlement. Public searches do not read the owner's website credentials, reuse a Business management token, or reconstruct private web-player request signatures.

## Caching and Failures

KaraFun and Party Tyme fetch their public snapshots on demand and reuse complete snapshots for up to 24 hours **in the running app process**. Concurrent searches share a load. Refresh failures apply backoff rather than repeatedly fetching on each keystroke; an existing complete public snapshot can still be searched with an older-cache warning. A cold start without internet cannot recover those snapshots. They are not persisted to disk or copied to the shared MySQL catalog, and this is separate from Karaoke Nerds' durable saved-query cache.

KaraFun and Party Tyme each return at most 50 matches. Refine the artist/title phrase for a narrower result. Text searches are bounded and invalid input is rejected before network work. Authentication, rate limits, timeouts and malformed provider data produce a classified message without provider bodies, credentials or private file paths.

The optional Sunfly developer adapter's complete snapshot is cached in memory for up to 24 hours per validated profile and returns at most 20 matches. The adapter follows bounded catalog pages and handles withdrawal state before publishing results; an incomplete or timed-out scan returns no partial matches. Stingray searches the provider on demand and returns at most 20 projected matches. Stingray queries are limited to 3–40 characters; protected Sunfly queries require 3–128. Live partner-provider access remains unverified.

## Public Sunfly Store Mode (0.4.3)

An empty Sunfly developer-profile path selects public Store search by default. This needs no login, developer key or paid-client key. Queries accept 2–160 characters and return at most five eligible individual-song products from the first page; it does not paginate the entire store, and an empty result is not proof that a song is absent from the streaming catalog. Artist search is not verified.

Store records use `store:productID` rather than protected Sunfly streaming IDs. Optional `providerSku` keeps the exact SF SKU from the product response. Artist, duration and language are enriched only when public Product/MusicRecording JSON-LD cross-matches the chosen product; missing artists remain unknown. Neither artist names nor recording identity are guessed from URL slugs. Store metadata is not a subscription entitlement, download grant or playable booth version.

Store query results are cached for five minutes and product details for 24 hours in main-process memory. The app reports an error when a saved developer profile is missing, invalid or denied. An empty profile path selects public Sunfly Store search.

## Private Provider Profiles

Existing Sunfly and Stingray developer-profile paths remain available to the opt-in Song Library search. The main process reads the private file. Keep the file in a private folder. Linux and macOS require current-user ownership and no group or other permissions. The app rejects symlinks. Restrict Windows folder ACLs to the account that runs the app.

Stingray expects a UTF-8 JSON object with **only** these four fields, using provider-issued values:

```json
{
  "apiKey": "PROVIDER_ISSUED_API_KEY",
  "deviceId": "PROVIDER_APPROVED_STABLE_DEVICE_ID",
  "languageCode": "en",
  "countryCode": "US"
}
```

`languageCode` is `en` or `fr`; `countryCode` is a two-letter uppercase code. The API-key/device flow differs from Stingray's client-ID/client-secret OAuth inspector. See [Stingray operator details](stingray-catalog.md).

Sunfly expects a UTF-8 text file containing **only** the raw provider-issued access key, with an optional trailing newline. It does not accept an email/password pair or a JSON website account export. See [Sunfly diagnostics and catalog details](sunfly-account-status.md).

In `settings.json`, `providerCatalogEnabled` defaults to `true`. `providerCatalogProfiles` contains `karafun`, `partytyme`, `sunfly` and `stingray` keys with empty paths by default. The public catalog adapters require no developer profile. An installed profile is configuration only, and invalid files and rejected access report explicit failures.

## Developer Boundary

The host renderer calls `getProviderCatalogStatus`, `searchProviderCatalog`, `chooseProviderCatalogProfile`, `clearProviderCatalogProfile` and `openProviderCatalogSong` through host-only IPC. Search results contain projected metadata and `playbackAvailable: false`; they are not show versions or commands to play. Provider credentials, tokens, media URLs and licensing payloads stay outside the renderer and singer projections. Official external links are resolved from the latest search by provider/ID and checked against an HTTPS allowlist rather than accepting an arbitrary renderer-supplied URL.

The initial local control API/CLI does not yet expose provider search or connection mutations. No playback, media download, license acquisition, play reporting or subscription change occurs during catalog search. These capabilities need their own approved implementation and tests. Keep metadata discovery available independently from a future playable-provider adapter, and preserve local hosting during provider failures.

## 0.4.2 Verification Scope

Windows setup/ZIP use frozen runtime source `e501475`; the later `553c873` change affects only a QA helper. The full Windows suite passed 723 tests with seven skips, and type checking passed. Actual packaged and installed rehearsals checked live public KaraFun/Party Tyme search, explicit unconfigured partner states, search-only rows that cannot enter playback/queue, the saved search toggle, restored restrictive-policy guards and no autoplay. The app/setup executables contain all nine approved icon frames and all 69 branding hashes passed.

Before the actual Windows upgrade, a private backup was retained. All seven checked original show/configuration file hashes were unchanged afterward. These results do not verify live Sunfly/Stingray access, any paid-provider playback, physical show hardware or Linux 0.4.2 installation; Linux package checks passed; actual Linux installation remains unverified.

## 0.4.3 Verification Status

Windows installer/ZIP and the actual 0.4.2-to-0.4.3 upgrade passed from frozen runtime `d14bfb2`. The full suite passed 736 tests with seven platform/environment skips; type checking and all 69 branding hashes passed. Actual packaged and installed runs verified KaraFun/Party Tyme search, exact Sunfly Store SKU `SF1124621`/`store:553`/Our Song identity with the verified Anne-Marie & Niall Horan credit on this Windows connection, inactive Stingray status, search-only controls, saved preference/policy guards, compiled-CLI private-path redaction and clearing a profile without deleting its file.

A protected backup was retained. All seven original show/configuration hashes were unchanged. Linux 0.4.3 AppImage/Debian package checks passed from the same frozen runtime, including 52 focused tests and actual search/CLI/profile-clear checks. In the Linode test environment the public Store API succeeds but its product-detail page returns HTTP 403, so artist/duration stay explicitly unknown rather than being guessed. This is an environment-dependent metadata limitation, not a playable-provider or artist-search claim. Paid playback and real developer API access remain unfinished.
