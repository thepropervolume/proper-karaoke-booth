# Optional Spotify artist import

A signed-in singer can request Spotify authorization, review a private list of up to 20 top artists returned by Spotify for its approximately six-month time range, and explicitly save that list to their Songbook. Existing manually curated favorite artists have their own list and sharing controls. Imported top artists retain their exact Spotify artist ID and name so that the profile can link to the source artist. Public profiles, karaoke recommendation scoring and challenge features leave Spotify data private.

Spotify authorization uses one fresh server-side PKCE verifier and one callback state per import. A callback consumes state once and supplies a code. A subsequent authenticated result request using the same TPV session exchanges the code and reads Spotify's top artists. The names and IDs are the only provider data returned to the app. Refresh tokens, access tokens and code verifiers are never returned to the app, logged or persisted. Nothing runs in the background without an import request. Cancel, expiry and a new import invalidate previous temporary authorization materials. The user can remove the private imported list and manage or revoke the grant at [Spotify account app access](https://www.spotify.com/account/apps/).

## Provider review and deployment

The feature is disabled by default. The December 2026 Spotify platform changes define a Personal tier for limited, non-commercial testing and a Business tier for products offered to the public. KaraBooth needs one approved Spotify Business integration and business verification before enabling general access. TPV completes registration once; singers authorize using their existing Spotify accounts. Review that the approved use case is the user-directed transfer of their own top-artist data. The Spotify data remains outside profiling, derived listenership metrics and karaoke challenges. The deployment privacy policy must disclose the private data transfer and deletion flow and reflect the provider's requirements. An approved operator should complete this process in the Spotify Developer Dashboard.

The current native clients use the operating system's browser authorization surface and resume the existing server-owned HTTPS PKCE flow in KaraBooth. Spotify's platform-native SDKs have distinct authorization and callback contracts. Direct Spotify-app authorization requires an approved integration, registered native callback configuration and testing of that SDK flow without exposing provider tokens to the singer UI. Until that is available, the standard browser consent flow remains supported. Account Sync must be confirmed before starting a fresh import. If Spotify itself is disabled or the server has no Spotify route, the UI explains availability without offering an ineffective retry action. Previously imported lists can still be removed.

1. Register the KaraBooth application and set the exact HTTPS callback URI `https://queue.thepropervolume.com/v1/mobile/spotify/callback`. Enable the Web API scope `user-top-read`. The PKCE authorization flow uses the client ID.
2. With the existing trusted Node and locked dependencies, build the separate gateway using `npx esbuild scripts/spotify-artists-gateway.ts --bundle --platform=node --format=cjs --outfile=release/spotify-artists-gateway.cjs`. Test the bundle and install it beside the protected queue-relay bundle. The target is a new service. The existing relay remains in its localhost-only IP sandbox.
3. Prepare `/etc/tpv-queue-relay/spotify-artists.env`, root-owned mode 0600, with `TPV_SPOTIFY_ARTISTS=yes` and `TPV_SPOTIFY_CLIENT_ID` equal to the registered client ID. Create a dedicated random 32-byte base64url bearer (43 characters) in root-owned mode-0600 `/etc/tpv-queue-relay/spotify-artists.token` solely for this gateway.
4. Confirm loopback port 8775 is unused. Install the reviewed `tpv-spotify-artists.service` and optional `spotify-artists.conf` drop-in for the relay. The gateway listens only on 127.0.0.1 and accepts its dedicated bearer for the fixed import route. It has no public Apache mapping or database access. Its two outbound HTTPS URLs are fixed in code. Check external and local network policy on this new service separately.
5. Verify that the public reverse proxy, error and access telemetry, and any edge service omit complete callback URLs and query strings. The committed queue Apache log format already omits paths. The provider callback is the relay's one narrowly validated query-bearing path and immediately redirects to a clean status page after accepting a one-time state. Other relay paths reject URL queries.
6. Start the private gateway and coordinate a quiet relay cutover. Verify backend support and compatible mobile Songbook UI before testing with a consenting allowed test Spotify user. Check success, denial, rate limit, token expiry, cancellation, removal, public-profile omission and rollback. Disable the feature by removing the opt-in and restarting the relay in a coordinated window. Old Songbook records and their removal action remain accessible.

## Official references

- [Authorization Code with PKCE](https://developer.spotify.com/personal/documentation/web-api/concepts/authorization-code-pkce-flow)
- [Spotify authorization](https://developer.spotify.com/business/documentation/web-api/concepts/authorization)
- [Spotify Android authorization](https://developer.spotify.com/documentation/android/tutorials/authorization)
- [Spotify iOS authentication](https://github.com/spotify/ios-auth)
- [Get User's Top Items](https://developer.spotify.com/business/documentation/web-api/reference/get-users-top-artists-and-tracks)
- [Spotify access tiers](https://developer.spotify.com/personal/documentation/web-api/concepts/access-tiers)
- [December 2026 access update](https://developer.spotify.com/blog/2026-12-08-updates-to-spotify-for-developers)
- [Spotify developer policy](https://developer.spotify.com/policy)
- [Design and branding attribution requirements](https://developer.spotify.com/documentation/design)

The synthetic tests exercise the fixed provider routes and relay session/state boundary. No live Spotify account or registered production client was used.
