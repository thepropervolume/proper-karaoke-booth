# Tempo and key design

[Key & Tempo](playback-controls.md#key--tempo) works in Add to Queue and during a performance on every source KaraBooth can play. The desktop adjusts the authorized performance in memory. Tempo changes the rate of the music and lyrics together. Key changes pitch while keeping their timing.

## Playback paths

| Source | Current playback | Adjustment path |
| --- | --- | --- |
| Local MP4 | The singer-screen video element reads a verified file through a generation-scoped media URL. | Pitch-preserving tempo and independent key work through the singer player. Physical audio output and synchronization remain part of release verification. |
| CD+G and LRC imports | CD+G pairs and ZIPs play from the original files. LRC pairs are converted into managed MP4s at import. | Use the same video controls and preserve the source and managed files. [Import guide](cdg-import.md) |
| YouTube and Karaoke Nerds | An eligible recording is prepared to a retained or temporary file and uses the same video path. A separate YouTube preview uses an isolated player. | Apply the video controls to prepared recordings in the show. The preview has its own transport. [Download playback](youtube-streaming.md), [preview window](../src/main/youtube-player-window.ts) |
| Party Tyme Consumer | Premium-authorized progressive MP4 uses the video element. Audio is mixed and lyrics are embedded. The Pro catalog is search-only. | The same video transforms apply after authorization. Verify entitlement, range reads, revocation and playback with each supported plan. [Consumer integration](partytyme-consumer-integration.md) |
| KaraFun and TPV Kit | The singer renderer schedules decoded KIT stems together in Web Audio and paints timed lyrics from the player clock. Hosts can adjust individual stems. | All stems follow the same clock and tempo. The pitch processor works on the mix after the individual stem faders. [Native player](../src/display/karafun-player.ts), [KaraFun integration](karafun-native-integration.md) |
| Catalog-only or external sources | A catalog row can describe a recording without supplying show media. External programs use their own transport. | Show an unavailable reason. An external player needs its own supported capability and adjustment API. [Source status](source-status.md) |

The singer renderer owns audio and lyrics. The host preview and optional screen shares capture its frames, so each sees the same adjusted lyric display. Apply the controls to karaoke audio alone. Bumpers, applause and microphones keep their usual mix and timing. Existing room clients keep their show projection and authority. [Architecture](architecture.md), [singer screen sharing](singer-screen-sharing.md)

## Host controls and state

A queued adjustment can connect the video to Web Audio before the first frame plays. Route audio to the selected device through the active audio owner. Check ownership again after an asynchronous output change. Routing the HTML video element after Web Audio has taken over can abort startup and leave the song at zero. See [the playback checks](qa/live-show-rehearsal.md).

- **Key** runs from −6 to +6 semitones in one-semitone steps and **Tempo** from 75% to 125% in one-percentage-point steps. Reset either independently to **Original key** or **100%**. These relative controls work when the recording has no key or BPM metadata.
- Let the host set values for a queue entry before it starts. For supported sources, let the host adjust the current performance while playing or paused. Pause, Resume, seek, restart from the beginning and output recovery preserve the performance values. Skip and Stop retire them. A new turn takes its own values or the original defaults.
- Show Key and Tempo availability separately with a short reason when unavailable. When applying during playback, show the last confirmed value and indicate the pending operation. A failed change leaves the last confirmed setting visible. Display position and duration in recording seconds so a lyric cue and seek target have the same timestamp at every tempo.
- Start with generation-scoped, current-performance settings and neutral defaults. Save explicit queue-entry values with the request and its recording ID. A saved preference for a solo singer and recording overrides the recording default. A queue-entry setting takes precedence over both. Duets share the setting for the turn and the host decides if individual preferences differ. Older shows default to original key and tempo. Startup and restore still leave an interrupted performance paused.

## Adapter and clock design

Main owns transform intent. Use a narrow host IPC command carrying the active generation, operation revision and bounded integer settings. Check the sender, recording, generation, range and source capability before publishing. Accept an acknowledgement only from the active singer renderer for the matching generation and revision. Fence asynchronous setup and output routing. A transform update must never start playback or advance the queue. Preserve the generation and verified media identity through seek, retry and output recovery. [Display publisher and event ingress](../src/main/index.ts), [playback timeline](../src/main/playback-timeline.ts)

### Video tempo

Set the player's `playbackRate` and explicitly keep `preservesPitch = true`. Apply the selected rate before playback and after decoder replacement or metadata load as needed. A live adjustment uses the same player and acknowledges the actual applied rate. Embedded lyrics and audio share the media clock. Use `currentTime`, duration and seek bounds in recording seconds. [HTML media standard](https://html.spec.whatwg.org/multipage/media.html), [singer player](../src/display/index.ts)

### Video key

The video element supplies a stereo AudioWorklet that shifts pitch with overlapping delay taps. The video clock and its native pitch-preserving tempo stay independent. The singer player connects the graph on the first nonzero key adjustment and routes it through the selected audio output. Saved defaults can prepare the graph at the beginning of a turn. A generation replacement disposes the graph. Timing and playback quality targets for physical output are listed below.

`MediaElementAudioSourceNode` routes the audio through the context, so the element's `setSinkId()` no longer selects that graph's output. Use the existing mute-before-route behavior with `AudioContext.setSinkId()`. Prove that audio samples reach the worklet in the packaged sandbox and restrictive singer content policy. A video can render normally while a CORS-cross-origin source yields silence in Web Audio. Scope any required media-origin changes to the trusted singer renderer and current generation. Keep provider range reads authorized. [Web Audio specification](https://www.w3.org/TR/webaudio/#MediaElementAudioSourceNode), [Chromium audio output routing](https://developer.chrome.com/blog/audiocontext-setsinkid), [Electron custom protocol](https://www.electronjs.org/docs/latest/api/protocol)

### KaraFun and TPV Kit stems

The [native player](../src/display/karafun-player.ts) schedules the decoded stems on one audio context with a shared start time and offset. Each source uses the same play rate. Since changing a [buffer source’s rate](https://www.w3.org/TR/webaudio/#AudioBufferSourceNode) also changes its pitch, the processor applies a correction of `key - 12 * log2(rate)` semitones after mixing. The same worklet handles video and native audio.

On a tempo change the player records how far the song progressed at the old rate and starts measuring at the new rate from there. The [singer display](../src/display/index.ts) uses this position for lyric timing, seek and progress reports. If the shared output clock stops for five seconds while the renderer keeps ticking, the player pauses all stems and keeps the turn available for recovery. The recording remains in search.

### Provider access

KaraFun documents independent controls in its own player and offers an OEM integration. Party Tyme documents key controls in its Pro player and a vendor API. Confirm what the KaraBooth connection may transform for each supported plan. Keep fresh authorization on start and resume, generation and account checks, retention limits and silence on sign-out. Process paid-provider audio in memory for the authorized performance. [KaraFun player options](https://www.karafun.com/help/web_611.html), [KaraFun OEM](https://business.karafun.com/oem), [Party Tyme Pro integration](https://www.partytymeplayer.com/partytyme/site/?page_id=2345)

## Delivery and verification

1. **Local and prepared video tempo.** Exercise staged Play with synthetic MP4, converted CD+G and LRC, and a prepared-video fixture. Verify 75%, 100% and 125%, unchanged audible pitch, lyric timing, seek in recording seconds, hidden singer preview and retry with a fresh decoder. Cover rapid changes around pause, seek, Stop and generation replacement.
2. **Local and prepared video key.** Use synthetic stereo audio with known frequencies and timed pulses paired with on-screen markers. Measure independent and combined controls across the song, including live changes and reset. Initial wired-output targets are pitch within 10 cents on a steady tone, tempo within 1% over 30 seconds and audio-to-lyric skew below 50 ms after accounting for baseline device delay. Listen to percussion, backing tracks and guide vocals at the bounds. Check clicks, gaps, clipping and stereo placement.
3. **KaraFun stem timing.** Extend the synthetic KIT rehearsal with distinct stem tones and matching timed text. Verify stem alignment, live faders, lyric clock, seek and reset, end of audible output and stale worklet replies. Exercise the decoded-memory ceiling and confirm loss of authorization, output or renderer leaves playback paused. [Existing stem rehearsal](../scripts/karafun-native-smoke.mjs)
4. **Packaged outputs and providers.** Verify Windows x64, Linux x64 and both macOS architectures with the packaged renderer. Cover default, USB or wired, and HDMI output. Test Bluetooth separately for latency and device recovery. Exercise 44.1 and 48 kHz, unplug/reselect, sleep/wake and consecutive performances. Report capability by source and platform. Provider testing needs an authorized account and permitted recording through preparation, playback, both transforms, pause, seek, disconnect and sign-out. Add queue and singer persistence with old-profile, save/restore and recording-replacement checks. [Existing timeline rehearsal](../scripts/timeline-smoke.mjs), [release acceptance](release-acceptance.md)
