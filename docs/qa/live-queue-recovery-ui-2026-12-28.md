# Live Queue recovery controls — synthetic UI verification

The actual `SettingsDialog`, `LiveQueueAdvancedOptions`, `LiveQueuePreferenceActions` and `InternetSessionPanel` React components were rendered with application styles in headless Chromium 158.0.8127.18. The host bridges and settings were fictional. No Electron user profile, relay, room, account or provider was contacted. This verifies the presentation and bridge calls; host/relay recovery behavior is covered separately by the integrated engine tests.

All 12 cases passed: Preferences and Live Queue workspace, Day and Night, at 390 and 1440 pixels, plus 1440 pixels with body text set to 200%. The latter is an enlarged body-text check rather than a claim about native OS scaling. The narrow Preferences screenshots scroll the existing dialog content to keep both new controls visible; the header and save/cancel actions remain available.

Checks included keyboard expansion of Advanced Queue Options, default-off settings, explicit opt-in saving, a Host Handle edit selecting the next code while preserving the display brand, a single Resume action, End Session returning to a fresh-start state, an actionable End Session after a failed cleanup, and no unexpected new-session action. All cases had no horizontal overflow, uncaught page errors or external requests. All 12 original PNGs were visually reviewed.

The [machine-readable receipt](live-queue-recovery-ui-2026-12-28.json) records source-input hashes, capture hashes and individual cases. Reproduce with `node scripts/live-queue-recovery-ui-smoke.mjs [OUTPUT_DIRECTORY]` using a Playwright-compatible Chromium installation. The script uses only a temporary loopback Vite server and ignored `release/` fixtures.

![Night preferences with both options off](screenshots/live-queue-recovery-preferences-night-1440.png)

![Day preferences at 390 pixels](screenshots/live-queue-recovery-preferences-day-390.png)

![Night recovery controls](screenshots/live-queue-recovery-workspace-night-1440.png)

![Day recovery controls at 390 pixels](screenshots/live-queue-recovery-workspace-day-390.png)
