# Queue Management

## Live Queue restart preferences

**Advanced Queue Options** in Live Queue and Preferences contains two global, opt-in controls. **Auto-Enable Live Queue** reopens requests at launch only when Live Queue was active at closure. **Smart Live Queue Recovery** lets the same desktop profile and show recover admitted singers within a compatible relay's bounded 15-minute grace. Both default off. Recovery alone offers **Resume Live Queue**; both enabled attempt it at launch. This never starts karaoke playback. Explicit End Session, `karabooth-cli room stop`, End Show, show restore and configuration import cancel the saved intent. See [Internet session recovery](internet-sessions.md#advanced-queue-options) for credentials, expiry and compatibility limits.

A host can queue a song without assigning a singer. The queue labels it **Unassigned**. Use **Edit Queued Request** to assign, replace or clear a singer before playback. Remote singers make requests under their own identity.

The application automatically stages the next eligible approved request. Auto-approval is enabled by default; with manual moderation, pending requests wait for Accept. Staging prepares the selected turn without starting audio. The host presses **Play/Pause** to start or resume; there is no routine Stage Next step.

A fresh approval can start the idle queue when **Automatically play queued requests** is on. With automatic advance enabled, natural completion or confirmed Skip starts the next eligible performance after the configured gap and media preparation. Stop, Pause and an output or display failure can cancel the delayed start. Existing karaoke stays stopped or paused after relaunch, even when requests are queued or downloads finish.

If an approved recording cannot start, KaraBooth keeps its approval and singer assignment, moves it to the back and tries the next eligible song. A queued recording still preparing can yield to one that is ready. Check the notice or **Help → View Logs** for the source and reason. Repair or replace the recording, then promote it or press **Play** to retry a sole failed request. The affected singer can receive a private prompt to choose another song. See [Playback Controls](playback-controls.md).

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
