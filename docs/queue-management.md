# Queue Management

Version 0.7.1 allows the host to queue a song with no singer. The request stores `singerId: null`, the host queue labels it **Unassigned**, and playback does not require a placeholder singer. Host/staff request commands may use null; only the host may later assign or clear an eligible request. Remote singer commands remain bound to their own singer identity.

The application automatically stages the next eligible approved request. Auto-approval is enabled by default; with manual moderation, pending requests wait for Accept. Staging prepares the selected turn without starting audio. The host presses **Play/Pause** to start or resume; there is no routine Stage Next step.

A fresh approval can start the idle queue when **Automatically play queued requests** is on. With automatic advancement enabled, natural completion or confirmed Skip starts the next eligible performance after the configured gap and media preparation. Stop, Pause, errors and device/display-loss recovery cancel delayed starts. Launch/restart never starts karaoke, even when requests are queued or downloads finish. A failed download or missing source retains the staged turn for Retry/Relink. See [playback controls](playback-controls.md).

The host may reorder queued requests, promote a waiting singer or restore automatic FIFO/fair order. Preparation does not lock a queued song: the host can change its place, edit its track or singer, or remove it before playback. Edits retain the request ID, and changing the next song does not start it. Changes during background Start checks cancel an obsolete start; review the queue and press Play again. Active performances cannot be edited.

Unassigned requests each receive an independent FIFO place in the current eligible fair round, or the next round once the final turn has begun. They share no singer profile, availability deadline or per-singer future-request limit. Assigning one to a singer rechecks that singer’s limits and fair round; clearing an assignment restores an independent slot without changing an explicit manual position or staged request ID.

Track changes must satisfy policy. Singer reassignment respects the destination's request limit and next free fair round while preserving an explicit manual position. Edits consume no turn and never rewrite performance history. Completed unassigned performances retain a null singer identity in schema-5 history. Stop returns the current performance to the queue.

Timed absence accepts 1–60 whole minutes and permits at most one future request while away; existing extras remain but block additions. Available singers are eligible first. Saved return times restore eligibility under the FIFO/fair and manual-order rules. A prepared song does not prevent its singer from marking themselves away. Approximate waits take every performer into account. Explicit skip-turn policy and a fuller edit audit remain planned.

Commands persist through the single host authority. Snapshot validation accepts older shows without manual order, rejects repeated/unknown/terminal order IDs and retains the active slot when Stop makes it waiting again. Stale completion callbacks cannot consume a newer turn.

## Duets and group turns

In **Add to Queue**, choose the first singer and use **Add another singer** for up to five more people already in the show. Right-click a waiting turn and choose **Edit Queued Request** to add or remove singers or change the track. Any supported recording can be used. The Duet badge still describes the recording's arrangement.

A group performs the song once. It counts as one queued request for each performer and occupies the first round available to all of them in singer rotation mode. If anyone is away or on hold, the group waits while other ready turns continue. Removing a waiting group turn removes it for everyone. A host can change the lineup before playback.

The singer displays, Live Queue and show history identify the group. Each performer receives their own completion count and applause credit when they finish. With points enabled, each performer receives the existing 14-point duet bonus once per request. The primary singer keeps the standard queueing bonus. Additional singers can see their turn in Live Queue and can ask the host to change it. Their room access does not grant authority to withdraw the group's request.

### Next up and queue controls

The orange outline includes the next ready singer and their song. The waiting list scrolls under that card. Select a waiting turn and use the arrow buttons beside **Automatic Order** to move it up or down. Use the trash button to remove that turn after confirming the song and singer. **Playback → Queue Controls** also includes **Move to Front** for a waiting turn.
