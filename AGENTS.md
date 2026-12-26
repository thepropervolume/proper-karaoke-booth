# Contributing to KaraBooth

This guide applies across the repository. Read [CONTRIBUTING.md](CONTRIBUTING.md) for the contribution process, [architecture](docs/architecture.md) for code ownership and invariants, and the [product specification](docs/product-specification.md) for behavior and design. Use the Git checkout root (`git rev-parse --show-toplevel`) as the project root.

## Working in the repository

- Start with `git status --short --branch` and check the current branch and diff. Preserve existing changes. Use a separate branch or worktree when work would overlap. Work in a local, non-synced checkout and keep generated packages and planning artifacts in the ignored `release/` directory.
- Keep each change focused on its issue. Follow the application flow from its normal entry point through to persistence, playback or display. Reuse existing controllers, domain operations and validation. Avoid unrelated refactors, reformatting, dependency upgrades or policy changes.
- Send changes through a focused pull request against `main` unless a maintainer has requested a different delivery method. Review the complete diff before committing. Avoid force-pushes to shared branches, destructive Git commands and changes to shared infrastructure as part of ordinary contributions.
- Use synthetic fixtures and disposable application profiles for tests, demos and screenshots. Do not commit local paths tied to a contributor, auth tokens, database dumps, logs, real show data or downloaded provider media. See [licensing](LICENSING.md), [trademark terms](TRADEMARKS.md) and [dependency notices](docs/dependency-notices.md) before adding assets or vendored code.
- Embed relevant screenshots in pull requests that change the interface or rendered output. Use the [release screenshot procedure](docs/releasing.md#release-screenshots) for version updates.

## Code ownership

| Area | Where to work |
| --- | --- |
| Show rules, shared data and commands | `src/domain/` |
| Electron main, durable show state, migrations, media and provider adapters | `src/main/` |
| Main-to-renderer IPC bridges | `src/preload/` |
| Host workspace, preferences and styles | `src/renderer/`, `src/styles/` |
| Singer output and startup | `src/display/`, `src/splash/` |
| Guest and mobile web UI, native app shells | `src/remote/`, `src/mobile/`, `mobile/` |
| Loopback control API and CLI | `src/control/`, `assets/cli/` |
| Internet relay, shared catalog and ratings | `src/relay/`, `src/catalog/`, `src/ratings/` |
| Tests, build and operational code | `tests/`, `scripts/`, `deploy/`, `.github/workflows/` |

## Behavior to protect

- **One show authority.** Electron main owns the show and local SQLite writes. Host UI, CLI, relay and singer clients submit validated commands. Preserve revision and generation checks, idempotent receipts, transactional commits, migration safety and stale-callback handling. Verify with an existing-profile or restore case when changing persisted state. [Show database safety](docs/show-database-safety.md)
- **Intentional playback.** Launch and restore never start karaoke. A fresh approval can arm idle playback when Automatically play queued requests is enabled. A download can finish an already armed start. Preserve staging, rotation fairness, manual ordering, recovery and output handoff. Keep preview subordinate to the singer renderer, which owns playback. [Queue management](docs/queue-management.md) · [Playback controls](docs/playback-controls.md)
- **Privilege stays in main.** Keep narrow, validated IPC and explicit renderer and sender authorization. Keep provider credentials, local paths and privileged file or process operations out of guest projections. Preserve the separate trust boundaries for the desktop, the authenticated loopback API, LAN guests and internet guests. Recheck authority for asynchronous operations before committing. [Local control API](docs/local-control-api.md) · [Internet sessions](docs/internet-sessions.md)
- **Media ownership and access.** Keep relink verification, playback authorization and cache ownership checks intact. Cache cleanup must be scoped to Booth-owned files and respect user consent. Preserve imported recordings and third-party accounts. Document provider restrictions and keep commercial integration tests synthetic unless a maintainer explicitly authorizes a live verification. [Sources](docs/source-status.md) · [Downloads and cache](docs/youtube-downloads.md)
- **Compatibility.** Preserve supported saved shows and existing remote and CLI clients. Coordinate schema/protocol changes across desktop, relay and mobile callers. Keep provider IDs stable independently of display metadata, and cover retry, expired authorization and old-client behavior when the change affects them.
- **Usable UI.** Follow existing theme tokens and interaction patterns. Check day/night themes, keyboard and focus behavior, and a narrow viewport or enlarged UI when applicable. Use original Booth assets and screenshots with fictional data and public URLs.
- **Ionic first for mobile.** Check Ionic's components and utilities for the installed version before implementing a new mobile control or gesture. Reuse the appropriate Ionic API where it fits the existing app.

## Verification

Match the Node version pinned in the [release build workflow](.github/workflows/release-build.yml). Run commands from the checkout root.

```sh
npm ci
npm run build
npm run test:ci
```

- Add focused regression coverage for bugs or new behavior when existing tests miss the affected case. Run the relevant suites first, for example `node --import tsx --test tests/domain/queue-edit.test.ts` for a queue edit.
- Run `npm run test:release` for packaging, installer or release changes. Run `npm run build:mobile` for mobile web or shared mobile changes. For native shell changes, also install the native workspace dependencies with `npm --prefix mobile ci`, run `npm --prefix mobile run typecheck`, and use the relevant [Android](docs/store-android.md) or [iOS](docs/store-ios.md) checks.
- Use a clean, isolated profile for any app rehearsal. Report which platform, entry point and checks you exercised. Separate source tests, packaged builds, installed operation, real devices and live-service verification.

## Documentation and release boundaries

- Update the user guide and the relevant part of [the product specification](docs/product-specification.md) alongside material behavior changes. Distinguish implemented, experimental and planned work. Generate planning Word/PDF from the Markdown using [the generation guide](docs/planning-generation.md). Keep generated deliverables out of Git.
- Keep public guides current. Link dated QA records, release notes and design proposals when their historical context matters. Link [project work items](docs/project-work-items.md) for outstanding work.
- Coordinate version changes with a maintainer. A version change on the default branch can trigger public publication. A release groups reviewed changes, synchronizes the required app and native versions, adds release notes and records actual package verification. Documentation-only fixes do not need a version bump. Version `1.0.0` is reserved for the official release. [Release procedure](docs/releasing.md) · [Acceptance checks](docs/release-acceptance.md)
- Changes to release signing, credentials, deployment, store submissions and production data require separate coordination with a maintainer. Run local or isolated checks for ordinary contributions.
