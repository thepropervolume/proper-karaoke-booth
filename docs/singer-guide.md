# Singer Guide for Development Version 0.10.8

If the host puts you on hold, your queued songs stay in rotation and you become eligible again when the host selects **Return now**. Ask the host when you are ready to return. A timed break still ends automatically.

## Applause, Points and Photos

When your host enables applause, tap **Applause** to play a clap sound. You begin with three credits and regain one whenever you complete a song, up to five. You cannot applaud yourself. Your available credits and, when enabled, points appear in your room. A failed sound does not use a credit. The six recorded claps play in order and vary in length; up to three can overlap.

The desktop singer screen shows a brief **Applause** badge when Booth accepts a clap, including claps from a room guest.

Earn points for queueing songs, singing duets and group numbers, applauding other performers, suggesting a missing song and sending a photo. Singers also earn points when others applaud their performances. Your host can turn the points system off.

To share a photo, choose **Share a photo**, select a JPEG or PNG, and tap **Send to singer display**. With a desktop host, a successful photo appears immediately for about ten seconds and can earn points. It may also appear in enabled singer-screen mirrors. If the display is unavailable or showing another photo, try again later. Booth reduces photos for transmission and keeps them out of the host’s show database.

Your host can hide sources from the singer catalog. Songs you already requested stay in your queue; an unavailable source cannot be used for a new request. An old result may remain visible until the page refreshes, normally within 15 seconds.

For a duet or group number, ask the host to add everyone to the same turn. Your group appears in the room queue and waits if anyone is away. Ask the host to change your assignment if you need to leave the group.

When a requested online song is still downloading at its turn, the host can continue with the next ready song. Your request stays in the rotation and is reconsidered after each performance.

Tell the host your name and the song or artist you would like to sing. They can enter a request, invite you to an experimental venue-network singer page or share an internet Remote Session link. Persistent singer accounts are not implemented. Physical-phone, venue-network and long-show checks remain; ask which installed version they are using.

## Choose a Song

The host's global search combines local files, Karaoke Nerds, curated YouTube and connected providers in one list. A colored edge and source label identify the recording. Singer search uses the host's published library and enabled, available catalogs. Compatible host and singer builds offer source-specific search. The Host Library includes the host's shared local files, Google Drive and FTP/SFTP recordings, and Dropbox has its own source.

KaraFun and Party Tyme guest results require the host to enable each source and verify its active subscription. Generic YouTube fallback results appear last in an all-source search. Choose YouTube to search that source directly. Stored recordings remain in the host library.

The host double-clicks a playable result or chooses **Add to Queue**. They may leave the optional singer empty, select your existing name or enter a new one. An unnamed request shows **Unassigned** and can be assigned later. Approved requests prepare and stage automatically; manual moderation waits for acceptance. Karaoke Nerds/YouTube requests download through yt-dlp, while native KaraFun prepares privately through the host's account. Failed preparation keeps your turn for recovery.

The host starts the show with Play. By default subsequent performances start after the configured gap when the recording and singer are ready. The host can disable automatic advancement or stop/pause it. Order follows fair rotation or request order, with host overrides. Preparation does not lock a queued song; the host may change the order before playback starts. Preparation alone never starts a new show, and restarting never resumes karaoke automatically.

The host may limit pending, accepted and staged future requests; playback does not count. They may edit the track or singer of a waiting/staged request without changing its identity. Remote requests always remain assigned to the singer who joined the session; guests cannot submit or take ownership of unassigned host requests. A duet can have two assigned singers when the host marks the recording as a duet; both singers’ availability is considered. Larger groups remain planned.

Ask the host if your singer name needs a correction. Renaming your show entry keeps your queued songs, playlists and points. If the host starts another track using **Play Song Now**, an interrupted performance returns to its place in the rotation.

Native KaraFun checks the host's subscription for each start/resume. Its remembered session uses operating-system protection where available; expiry may require another official sign-in. Signing out silences native playback and forgets the session. Retained media never guarantees future access. Physical audio and native provider playback on Linux/macOS remain unverified.

## Join a Session

For a local room, connect to the venue network and open the private invitation. Enter your name and choose **Join the show**. Search the host’s saved library, load more matching results if needed, request one and check status. In the 0.10.5 singer page, you can withdraw your pending or queued request, including the next prepared song. Ask the host once your performance has started. Anyone holding an invitation may use it until expiry or revocation. Your device must trust the local hostname and certificate.

For an internet session, open the host's `queue.thepropervolume.com` link over Wi-Fi or mobile internet. Public browser recovery rehearsals passed; real iOS/Android and venue checks remain. After an uncertain connection result, check its outcome, then explicitly retry the original action if offered. Ending the session revokes access. If the host removes you from the show, your session and resume access also end; ask the host to join again.

In the [mobile singer app](https://queue.thepropervolume.com/app/), choose **Join Room** for a detected room or enter a room code or invitation. Native builds can discover rooms on the local network. Browser suggestions can include rooms at another venue sharing the same internet connection, so confirm the room with your host. See the [mobile guide](mobile-app.md) for accounts, playlists and device limits.

## Watch the Singer Screen

If the host enables LAN Singer Screens, open their address, such as `http://192.168.1.20:4051`, on the venue network. It is a silent visual mirror; sound stays on the host. It works while the separate singer window is hidden. A `.local` name works only if the network resolves it. Viewing does not join the request queue.

During an active room, your host can share a private internet singer-screen link at `booth.thepropervolume.com` or `queue.thepropervolume.com`. Open the full link, including the code after `#`. The viewer shows still images from the singer screen while audio plays at the venue. Viewing access ends when the host stops sharing or the stream expires.

On Windows, screen sharing listens on verified Private interfaces, with loopback fallback when classification is unavailable or Public. Network rechecks may stop sharing; ask for a current address. This read-only screen and authenticated singer-request rooms are separate services.

The host may show a booth name, adjustable logo, upcoming singers and a scrolling top/bottom announcement. A banner can expire and normally resets on next launch. Video fits the viewport. The host’s font choice applies to the screen’s overlays and live-rendered lyrics, including KaraFun. Imported and converted videos retain the lyric style rendered into them. Native KaraFun's primary completed-lyric color is pink.

## Missing Songs, Availability and Starred Songs

Use **Can't find your song?** to send a title and optional artist. This creates a review request, not a recording or rotation entry. The host privately tracks Pending, Reviewing, Fulfilled and Declined.

Use availability to step away for 1–60 minutes or return immediately. While away, at most one future request is allowed; existing extras remain. At return you become eligible in the existing fair/FIFO order, subject to host overrides. If already singing, speak to the host first.

Tap a song’s star to save it to your **Starred Songs** playlist. For example, Greg The Egg sees **Greg The Egg's Starred Songs**. Tap the filled star to remove the song. In the mobile app, open **Playlists** to find the list. On a room’s singer page, expand the starred list beneath search. The playlist stays in the app or browser that saved it. See [the mobile guide](mobile-app.md).

Singer/request information stays in the host show; internet requests also pass through the relay. Installers exclude private profiles, song media, yt-dlp and FFmpeg. Development versions remain `0.x.y`; `1.0.0` is the approved official-release target.

## Vocal Assistance

For native KaraFun recordings, ask the host to adjust **Vocal Mix** if you want guide vocals or different backing levels. Separate duet/choir controls appear only when the recording supplies separate audio channels. Singers cannot change these host controls remotely.

## Party Tyme Songs

A connected desktop host with a verified Party Tyme Premium subscription can search and publish its eligible recordings in the room library. Request an offered recording normally. The host handles account access, preparation and playback, and keeps its subscription credentials private.
