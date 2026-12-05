# YouTube acquisition and local playback

## Find and prepare a recording

Search from **Song Library** with **All Songs** selected. KaraBooth searches enabled sources together. Generic YouTube results follow matches from other sources. The video’s channel appears in the **Source** column when available. Results with the same exact YouTube ID reuse an existing recording and its edited library metadata. Different versions of a song can still appear separately. [Search sources and fields](host-workspace.md#catalog-and-kj-picks)

Double-click a result, press Enter, or choose **Add to Queue** from its context menu. The download starts after the request is approved. With default auto-approval this happens immediately. A manual request waits for the host to approve it. By default, a newly approved request can start the idle queue once preparation completes. Press Play when queued-request autoplay is off or a previous start was cancelled. A failed download keeps the request in the queue.

Use **Sources → Custom YouTube Video Importer** to save an exact link, title and optional artist. Then queue the track or choose **Download Video / Retry** from its context menu. Use **Sources → Karaoke Nerds → Preview YouTube** for a separate internet player with manual controls. Preview plays through system audio and closes on blur, minimize or hide. Close it before starting karaoke or bumper playback.

KaraBooth uses karaoke and channel cues to choose results. To tighten the rules, set **Trusted channels only** in **Preferences → Library & Sources → YouTube Search**. Add trusted channels yourself or import a Google Takeout subscriptions file. Blocked channels override trusted channels. KaraBooth uses the imported channel list and never asks for a Google password. [YouTube search settings](host-workspace.md#youtube-karaoke-search)

## Set up tools and storage

Open **Preferences → Library & Sources → Caching & Filesystem**. Choose a verified **Stable** or **Nightly** yt-dlp release. **Prepare yt-dlp** downloads it in advance. Leave **Custom yt-dlp executable** blank for managed setup or enter an absolute path to your own executable. Install FFmpeg for downloads that need to merge separate audio and video. See [media tool setup](installation.md#media-tools).

With **Keep downloaded tracks between sessions** on, KaraBooth saves new videos in **Remote media cache folder**, or defaults to **Videos → The Proper Volume Karaoke**. Use **Open saved cache folder** to view your current location. With retention off, KaraBooth prepares new videos in a temporary folder and cleans it during normal quit. Existing saved copies stay in place. Retained or temporary MP4s play through the regular host transport and selected output.

Mapped Karaoke Nerds versions use `karaokenerds/Brands/BRAND_SLUG/ARTIST/ARTIST - TITLE.mp4` beneath the base folder. Unmapped results and manual links use `youtube/ARTIST/ARTIST - TITLE.mp4`. A collision can add the exact video ID to the filename. Keep each `.mp4.tpv.json` sidecar with its video for verified reuse. Back up the video and sidecar separately from the show database. [Download engine and recovery](youtube-downloads.md)

With retention on, you can opt in to automatic Karaoke Nerds caching by artist or brand. A batch yields to queued tracks between files. Turn off automatic caching to review eligible downloads, open the folder or move unused, verified files to Trash. [Cache controls](host-workspace.md#remote-media-cache)

Open **Show in Files…** from a saved video’s context menu. If the file goes missing, use **Download Video / Retry** or relink it. A download or relink never silently substitutes another recording. When cleanup must preserve an interrupted download’s staging folder, its notice offers **View Cache Directory**. A retry uses a new staging folder.

## Development verification

After building, run `node scripts/youtube-cache-smoke.mjs` for isolated queueing, save, seek and restart/offline tests with synthetic media. Run `node scripts/unified-library-smoke.mjs` for merged search, exact-ID reuse, late replies and offline search behavior. One real-download rehearsal verified an H.264/AAC video and reused it without a second network request. Device, platform and recording availability vary. [Release acceptance](release-acceptance.md)
