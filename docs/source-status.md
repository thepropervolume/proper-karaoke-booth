# Karaoke source status

KaraBooth searches enabled local files and online catalogs together. Connect paid accounts in **Sources**. Use **Preferences → Library & Sources → Search Sources** to choose which services can contribute results. Enable **Show results from unavailable sources** under **Search Results** to include the search-only commercial catalogs. [Host workspace](host-workspace.md#choose-search-sources)

| Source | What works in KaraBooth | What you need |
| --- | --- | --- |
| Filesystem | Import MP4 files and folders. Import paired MP3/CD+G, single-pair CD+G ZIP archives and supported LRC/audio pairs as playable local videos. | Source media must be readable. Timed-lyric conversion uses FFmpeg, and LRC conversion also uses FFprobe. [Import guide](cdg-import.md) |
| Karaoke Nerds | Search the shared community catalog. Queue playable videos by their exact YouTube recording ID. Reuse successful catalog queries offline, and optionally pre-cache videos by artist or creator code. | New searches use the shared snapshot. Catalog freshness and each video’s availability can vary. [Shared catalog](shared-catalog.md) · [Automatic caching](karaokenerds-catalog.md) |
| YouTube | Search curated karaoke results, optionally restrict results to selected channels, and prepare supported videos when queued. | KaraBooth manages a verified Stable or Nightly yt-dlp release. FFmpeg is needed when a recording’s audio and video are offered separately. Results are heuristic and availability varies by recording. [Download guide](youtube-downloads.md) |
| KaraFun | Experimental desktop account sign-in, connected search, queueing, native lyric playback and volume mixing for the vocal stems the track provides. | Sign in with an eligible account and renew the connection if it expires. Provider approval and broader hardware and platform verification remain open. [KaraFun guide and test scope](karafun-native-integration.md) |
| Party Tyme | Experimental desktop consumer Karaoke Premium sign-in, connected search, queueing and playback of eligible MP4 tracks. The separate Pro catalog is search-only. | Consumer Premium and Pro are separate. The consumer track path requires valid Premium authorization. [Consumer integration](partytyme-consumer-integration.md) · [Pro catalog](partytyme-catalog.md) |
| Sunfly | Search public Sunfly Store titles and SF SKUs. An optional developer profile enables protected catalog search. | Catalog results are search-only. The protected catalog requires issued access. [Sunfly Store](sunfly-store-catalog.md) |
| Stingray | Search a protected catalog when configured with an eligible provider profile. | Catalog results are search-only. Partner access and playback remain separate work. [Stingray catalog](stingray-catalog.md) |

You can import fully synced, locally readable cloud folders through Filesystem. Connected singers use the host’s available sources and show rules. The mobile workspace is a singer companion. Browse public catalog metadata, save songs and join a desktop room to make requests. [Mobile singer guide](mobile-app.md)

The release notes record changes by version. Managed download tools and CLI setup landed in [0.10.22](release-notes/v0.10.22.md). Preferences and cache settings changed in [0.10.24](release-notes/v0.10.24.md). Karaoke Nerds artist and brand caching landed in [0.10.25](release-notes/v0.10.25.md), with cache usage and recovery controls in [0.10.26](release-notes/v0.10.26.md).

## Provider integration status

Experimental playback and documented rehearsals establish what this app has exercised with eligible accounts. Provider agreements, commercial hosting rights, venue and territory terms, and offline retention need separate confirmation. The [provider catalog guide](provider-catalog-search.md) tracks implementation limits. The [provider research notes](provider-research.md) and [KaraFun Business API notes](karafun-business-api.md) record earlier research.
