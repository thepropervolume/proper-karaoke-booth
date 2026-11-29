# Development handoff

Start with the [contributor guide](../AGENTS.md), the [current work list](project-work-items.md), and the [product specification](product-specification.md). Check [release acceptance](release-acceptance.md) for the evidence needed on the build you are testing. Release notes and deployment records identify where changes went live.

- For venue workflows, use the [host guide](host-workspace.md), [singer guide](singer-guide.md), and [room guide](internet-sessions.md).
- For data and controls, use [show database safety](show-database-safety.md), [local API and CLI](local-control-api.md), and [the media write-back design](metadata-writeback-design.md).
- For provider behavior and permissions, start with [source status](source-status.md). For build and delivery steps, use [installation](installation.md) and [releasing](releasing.md).

## Historical verification

The checks below apply to the stated versions. Muted or simulated rehearsals cover app behavior. Use the exact build, audible equipment, physical display and actual phones for a venue acceptance check.

| Milestone | Evidence recorded at the time |
| --- | --- |
| 0.3.0–0.3.1 | A disposable library imported 237 MP4s from a synced folder after a bounded retry fix. The 0.3.1 Windows build at `33eab78` passed packaged CD+G backdrop selection, restart and import checks. Real FFmpeg decoded all 16,549 frames of the bundled backdrop. |
| 0.4.0–0.4.4 | Source tests and package receipts cover the app/CLI sharing one authority, policy locking, safe relinking, Windows in-place upgrades, and Linux launcher checks. The [0.4.4 macOS workflow](https://github.com/thepropervolume/proper-karaoke-booth/actions/runs/43528558467) checks both package architectures and launches arm64. |
| 0.5.0 | Windows, Linux and macOS package checks used runtime `8d4c003`. The source suite reported 861 passes and eight skips on each platform. A muted Windows rehearsal verified the host preview and two browser mirrors, including clearing, reconnect and shutdown. |
| 0.6.0–0.7.1 | A real-account, muted Windows run exercised KaraFun sign-in, acquisition, the playback clock, rendered lyrics, seek and sign-out. Later rehearsals checked protected session storage, bumper transitions, stale playback callbacks, and the search focus ring. See the [native integration notes](karafun-native-integration.md). |
| 0.9.0 | An isolated browser rehearsal covered mobile discovery, joining, a song request and withdrawal, playback clock, shell caching and revocation. The Windows package rehearsal at `8c5ffea` checked launch and restart. Mobile compilation succeeded, and GitHub Actions rejected artifact storage at the time. See the [mobile QA report](qa/mobile-090-summary.md). |
| 0.9.1 | A real-account, muted Windows run exercised Party Tyme Consumer search, preparation, playback, protected session restart and sign-out. See the [Party Tyme QA report](qa/partytyme-091-summary.md). |

[Full versioned handoff through 0.9.1](https://github.com/thepropervolume/proper-karaoke-booth/blob/6bc8896055c52e20cb7b0922d6d65e0cb0b19a5f/docs/handoff.md) · [Release notes](release-notes/) · [Release acceptance](release-acceptance.md)
