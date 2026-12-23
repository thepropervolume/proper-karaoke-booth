# Desktop room media and moderation

## Current desktop behavior

- The LAN singer API and internet relay both authenticate a room guest before forwarding applause or a photo to the desktop host. They use the same show authority. The relay sign-in pilot verifies a Booth account separately. A room guest still joins by display name and gets a show-scoped singer ID. The desktop has no verified account-to-singer mapping.
- A guest image is reduced to JPEG in the sender and checked and re-encoded by the desktop. The payload is limited to 256 KiB and 1280 pixels per side. The guest receives a submission receipt promptly while the photo waits privately in **Live Queue → Photos**. The queue holds three pending photos, with one pending per singer. Pending images expire after one minute and stay in memory. The host chooses **Show** or **Discard**. Each pending photo opens a dismissible host alert linking to Photos. The review requirement is a saved desktop preference, enabled by default. Choosing **Allow live photos** permits compatible guests to choose direct display; already-pending previews still require approval.
- An approved image can appear on the singer display for about ten seconds. The desktop records a 24-point award once after the singer renderer acknowledges displaying it and the submission is still authorized. **Clear from Screen** also cancels a photo that is waiting for the display. The preview and enabled LAN or internet mirrors capture the same display. Viewers can copy frames they already received.
- Reports can refer to photos after confirmed display. The show database stores receipts and point events without retaining photo bytes. Room or show changes, revocation and shutdown invalidate pending approval. Updated guests can negotiate the screened-photo capability. The relay allows one photo submission RPC per room without leaving the connection waiting for the host's decision.

## Proposed verified profile photos

Add an optional account-linked join flow alongside ordinary guest join. The relay issues a short-lived, single-use grant derived from a verified account session and bound to the room, room generation, join ID and resume proof. The host trusts only the relay’s attested account subject. It binds that subject to a local singer ID and verifies show and room scope on resume. The authenticated account and the display name serve separate purposes.

Associate the avatar with the verified subject using an opaque asset ID and version. Decode, resize and re-encode uploads before storage. Require the singer to choose whether the avatar may appear at the venue and in the internet mirror. Authorize each fetch for its intended audience. Clear the display and invalidate its capture when the singer removes consent or the account binding ends. Guests, older clients and avatar lookup failures fall back to initials or the standard placeholder. Keep account tokens, email addresses and private profile data out of room replies and screen frames.

## Proposed guest photo status and retention

Add a guest-readable review result alongside the submission receipt. Pending, Approved, Displayed, Rejected, Expired and Display Failed each describe a different result. A guest can use the same submission ID after reconnecting to recover the current status.

Offer retention as a separate opt-in for the host and submitting singer. Store sanitized copies in a private media store keyed by opaque photo ID, with a deletion deadline. Show receipts can refer to that ID and record review status without embedding the image in SQLite. Provide host deletion and cleanup of expired content. Cancel pending decode and clear the overlay on revocation, room end, display replacement, restore and quit. Invalidate captured frames when the overlay clears and expire the relay’s last frame promptly. Tell the singer which display audiences can see the image before submission.

## Proposed moderator controls

Give the host a room-scoped grant and revocation workflow for verified members. Define specific permissions such as approving or rejecting song requests and reviewing photos. Authorize each action at the host boundary and recheck the grant at commit, including for requests that wait on the display. Record idempotent, redacted audit events with the actor, room generation, action, target and outcome. Keep playback, provider credentials, private singer notes and role assignment with the host authority. Ordinary guest sessions retain the existing singer permissions.

Test matching names on unrelated accounts, cross-room and replayed grants, revoked access during an approval, and old clients using normal guest join. Test malformed images, opt-out and deletion, interrupted review, duplicate awards, stale renderer acknowledgements, and overlay cleanup in the host preview and both mirrors. Verify that logs, show backups and guest responses exclude photos and account credentials.

## Desktop and mobile responsibilities

Desktop owns the review queue, casting, points, permission grants, authorization and audit. Mobile and the relay own capability negotiation, account-linked admission, receipt delivery and the singer-facing controls. Start with temporary photo review. Agree on the request and receipt schemas in shared protocol fixtures before wiring the clients. Scope retention and moderator access as separate follow-ups.
