# Karaoke source status

KaraBooth searches enabled local files and playable online catalogs together. Connect KaraFun or Party Tyme Premium in **Sources**. Use **Preferences → Library & Sources → Search Sources** to choose where KaraBooth searches. **My Sources** includes the files and folders you add to your library. [Host workspace](host-workspace.md#choose-search-sources)

| Source | What works in KaraBooth | What you need |
| --- | --- | --- |
| Filesystem | Import MP4 files and folders. Import paired MP3/CD+G, single-pair CD+G ZIP archives and supported LRC/audio pairs as playable local videos. | Source media must be readable. Timed-lyric conversion uses FFmpeg, and LRC conversion also uses FFprobe. [Import guide](cdg-import.md) |
| Google Drive | Index folders and nested shared shortcuts from Google Drive for desktop. Read and verify upcoming requests through the mounted drive. | Windows or macOS with a mounted Drive in Stream files mode and read access. [Host setup](host-workspace.md#google-drive-folders) |
| FTP / SFTP | Index MP4s recursively using SFTP, explicit FTPS or FTP. Download and cache upcoming requests. | Server read access, system credential storage, and a verified host key for SFTP or trusted certificate for FTPS. [Host setup](host-workspace.md#ftp-ftps-and-sftp-folders) |
| Dropbox | Use the browser to connect a Dropbox account, choose a cloud folder and search and queue its MP4s. KaraBooth prepares verified temporary copies for upcoming requests. | Read access to the folder and an internet connection. [Host setup](host-workspace.md#dropbox-cloud-folders) |
| Karaoke Nerds | Search the shared community catalog. Queue playable videos by their exact YouTube recording ID. Reuse successful catalog queries offline, and optionally pre-cache videos by artist or creator code. | New searches use the shared snapshot. Catalog freshness and each video’s availability can vary. [Shared catalog](shared-catalog.md) · [Automatic caching](karaokenerds-catalog.md) |
| YouTube | Search curated karaoke results, optionally restrict results to selected channels, and prepare supported videos when queued. | KaraBooth manages a verified Stable or Nightly yt-dlp release. FFmpeg is needed when a recording’s audio and video are offered separately. Search results require an artist from YouTube metadata or a recognizable video title. Results and availability still vary by recording. [Download guide](youtube-downloads.md) |
| KaraFun | Experimental desktop account sign-in, connected search, queueing, native lyric playback and volume mixing for the vocal stems the track provides. | Sign in with an eligible account and renew the connection if it expires. Provider approval and broader hardware and platform verification remain open. [KaraFun guide and test scope](karafun-native-integration.md) |
| Party Tyme | Experimental desktop consumer Karaoke Premium sign-in, connected search, queueing and playback of eligible MP4 tracks. | Sign in with an eligible Premium account. [Consumer integration](partytyme-consumer-integration.md) |

The former Singa browser-assisted source is retired. Existing Singa records are kept for history and interrupted-turn recovery. [Host guide](host-workspace.md#singa-browser-turns)

You can import fully synced, locally readable cloud folders through Filesystem. Connected singers use the host’s available sources and show rules. The mobile workspace is a singer companion. Browse public catalog metadata, save songs and join a desktop room to make requests. [Mobile singer guide](mobile-app.md)

KaraFun checks playback authorization when preparing a recording and again before starting or resuming it. A green **Signed In** card reflects the current account connection. If playback authorization requires a new sign-in, the card changes to **Playback Sign-In Required**, new requests are unavailable, and the red source notice offers **Re-authenticate**. Use it to renew the connection. A failure affecting just one recording or a temporary connection failure has its own preparation detail. If KaraFun accepts your session but refuses a recording, **Re-authenticate KaraFun** remains available in Sources while other eligible recordings can still be requested.

The release notes record changes by version. Managed download tools and CLI setup landed in [0.10.22](release-notes/v0.10.22.md). Preferences and cache settings changed in [0.10.24](release-notes/v0.10.24.md). Karaoke Nerds artist and brand caching landed in [0.10.25](release-notes/v0.10.25.md), with cache usage and recovery controls in [0.10.26](release-notes/v0.10.26.md).

## Provider integration status

Experimental playback and documented rehearsals establish what this app has exercised with eligible accounts. Provider agreements, commercial hosting rights, venue and territory terms, and offline retention need separate confirmation. The [provider catalog guide](provider-catalog-search.md) tracks implementation limits. The [provider research notes](provider-research.md) and [KaraFun Business API notes](karafun-business-api.md) record earlier research.
