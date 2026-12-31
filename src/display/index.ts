import { DEFAULT_SHORTCUTS, SHORTCUT_ACTIONS, matchesShortcut, seekShortcutOffset, type ShortcutAction, type Shortcuts } from '../domain/shortcuts';
import { playbackArrowIsReserved } from '../shared/desktop-playback-keys';
import { AudioOutputRouter, describeAudioOutputs, isSystemOutput, type AudioRoute } from './audio-output';
import { VideoPitch } from './video-pitch';
import { createBumperPlayer, type BumperRequest } from './bumper-player';
import { DESKTOP_APPLAUSE_REFERENCE, createApplausePlayer, type ApplauseRequest } from './applause-player';
import { createApplauseOverlay } from './applause-overlay';
import { createPhotoOverlay } from './photo-overlay';
import { mediaFailure, playFailure, type MediaFailure } from './media-error';
import { KaraFunPlayer, type KaraFunPlayerEvent, type KaraFunStemSource } from './karafun-player';
import { paintKaraFunLyrics } from './karafun-lyrics';
import { CDG_HEIGHT, CDG_WIDTH, CdgDecoder } from '../domain/cdg';
import { XBR_SCALE, XbrScaler, type CdgSmoothing } from '../domain/cdg-smoothing';
import type { KaraFunTiming } from '../domain/karafun-kit-timing';
import type { TpvKitTiming } from '../domain/tpvkit-timing';
import type { KaraFunStemVolumes } from '../domain/karafun-mix';
import { createSingerDisplayBranding, type SingerDisplayBranding } from './branding';
import { liveQueueQrSvg } from '../domain/live-queue-qr';
import type { BoothTheme } from '../domain/booth-workspace-settings';
import { appearanceFontStack, type AppearanceFont } from '../domain/appearance-font';
import { TRACK_ADJUSTMENT_LIMITS, type DisplayTrackAdjustment } from '../shared/track-adjustments';
import type { SingerQueueDisplayState } from '../shared/singer-queue-display';
import type { AudioRouteChange } from '../shared/audio-route-notice';
import { SingerQueueBoard } from './singer-queue';
type PlaybackCommon = { generation: string; src: string; status: 'playing' | 'paused'; singer: string; title: string; position: number; volume: number; outputId: string };
type NativePlayback = PlaybackCommon & { kind: 'karafun' | 'tpvkit'; karaFun: { timing: KaraFunTiming | TpvKitTiming; durationSeconds: number; stems: KaraFunStemSource[]; stemVolumes: KaraFunStemVolumes }; backdropSrc: string | null; backdropKind?: 'image' | 'video' | 'cdg'; backdropLoop?: boolean };
type CdgPlayback = PlaybackCommon & { kind: 'cdg'; graphicsSrc: string; backdropSrc: string | null; smoothing: CdgSmoothing };
type PlaybackState = PlaybackCommon & { kind?: 'video' } | CdgPlayback | NativePlayback;
const isNative = (state: PlaybackState | null): state is NativePlayback => state?.kind === 'karafun' || state?.kind === 'tpvkit';
type DisplayState = { playback: PlaybackState | null; externalPlayback?: { title: string; singer: string }; next: string[]; logo: string | null; branding?: SingerDisplayBranding; shortcuts: Shortcuts; bumperVolume: number; applauseVolume: number; outputId?: string; fontFamily?: AppearanceFont; roomQrUrl?: string | null; roomQrTheme?: BoothTheme; adjustment?: DisplayTrackAdjustment; queue?: SingerQueueDisplayState };
declare global { interface Window { tpvDisplay: { onSeek(callback: (value: unknown) => void): () => void; onQueuePage?(callback: (direction: -1 | 1) => void): () => void; onOutputRecovery?(callback: (value: unknown) => void): () => void; ready(): void; shortcut(action: ShortcutAction, generation?: string): void; mediaSession?(action: string, generation: string): void; event(event: unknown): void; bumperAck(value: unknown): void; bumperEvent(value: unknown): void; applauseResult?(value: unknown): void; onApplause?(callback: (request: ApplauseRequest) => void): () => void; onApplauseCommitted?(callback: () => void): () => void; onBumperCommand(callback: (request: BumperRequest) => void): () => void; subscribe(callback: (state: DisplayState) => void): () => void } } }
let video = document.querySelector<HTMLVideoElement>('#video')!;
let failedVideo: HTMLVideoElement | null = null;
let firstLoadVideo: HTMLVideoElement | null = null;
let pitch: VideoPitch | null = null;
let lastVideoKey: { player: HTMLVideoElement; revision: number; task: Promise<void> } | null = null;
let lastVideoTempo: { player: HTMLVideoElement; generation: string; revision: number } | null = null;
const waiting = document.querySelector<HTMLElement>('#waiting')!;
const waitingMessage = document.querySelector<HTMLElement>('#waiting-message');
const intermissionRoot = document.querySelector<HTMLElement>('#singer-queue');
const intermissionBoard = intermissionRoot ? new SingerQueueBoard(intermissionRoot, true) : undefined;
const stopQueuePage = window.tpvDisplay.onQueuePage?.(direction => intermissionBoard?.changePage(direction));
window.addEventListener('beforeunload', () => { stopQueuePage?.(); intermissionBoard?.dispose(); }, { once: true });
const roomQr = document.querySelector<HTMLElement>('#singer-room-qr');
const roomQrImage = roomQr?.querySelector<HTMLImageElement>('img');
let displayedRoomQr: string | null = null;
function updateRoomQr(url: string | null, theme: BoothTheme): void {
  if (!roomQr || !roomQrImage) return;
  const key = url ? `${theme}:${url}` : null;
  if (displayedRoomQr === key) return;
  displayedRoomQr = key;
  roomQr.hidden = !url;
  if (url) roomQrImage.src = liveQueueQrSvg(url, theme);
  else roomQrImage.removeAttribute('src');
}
const caption = document.querySelector<HTMLElement>('#caption')!;
const next = document.querySelector<HTMLElement>('#next')!;
const banner = document.querySelector<HTMLElement>('#booth-banner');
// A reduced-motion banner can wrap, so use its rendered height to separate the lower overlays.
const bannerSizeObserver = banner && typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => {
  document.body.style.setProperty('--singer-banner-height', `${banner.offsetHeight}px`);
}) : null;
if (banner && bannerSizeObserver) bannerSizeObserver.observe(banner);
const branding = createSingerDisplayBranding({ root: document.documentElement,
  names: document.querySelectorAll<HTMLElement>('[data-booth-name]'), logos: document.querySelectorAll<HTMLImageElement>('#idle-logo, #header-logo, #corner-logo'),
  banner, bannerText: document.querySelector<HTMLElement>('#booth-banner-text'),
});
window.addEventListener('beforeunload', () => { bannerSizeObserver?.disconnect(); branding.dispose(); });
const lyrics = document.querySelector<HTMLCanvasElement>('#karafun-lyrics');
const backdrop = document.querySelector<HTMLVideoElement>('#karafun-backdrop');
const kitImage = document.querySelector<HTMLImageElement>('#tpvkit-backdrop');
const nativeStage = document.querySelector<HTMLElement>('main');
let kitBackdropPlayRequested = false;
let current: PlaybackState | null = null;
let outputPreference = '';
let updateSequence = 0;
let outputRecoveryGeneration: string | null = null;
let outputRevision = 0;
let rerouteRequested = false;
let shortcuts = DEFAULT_SHORTCUTS;
let fontFamily: string | undefined;
let lastTimelineReport = 0;
let lastNativeCheckpoint = 0;
let nativeAnimation: number | null = null;
let nativeLoading: { generation: string; promise: Promise<void> } | null = null;
let nativeRecovery: { generation: string; revision: number; promise: Promise<boolean> } | null = null;
const nativePlayer = new KaraFunPlayer({ onEvent: nativeEvent });
function nativeEvent(event: KaraFunPlayerEvent): void {
  if (!isNative(current) || current.generation !== event.generation) return;
  if (event.type === 'output-error') {
    outputRecoveryGeneration = event.generation; outputRevision = event.revision;
    rerouteRequested = false; ++updateSequence;
  }
  window.tpvDisplay.event(event);
  if (event.type === 'timeline' && Date.now() - lastNativeCheckpoint > 5000) {
    lastNativeCheckpoint = Date.now();
    window.tpvDisplay.event({ type: 'checkpoint', generation: event.generation, position: event.position });
  }
}
function clearNativeBackdrop(): void {
  kitBackdropPlayRequested = false;
  if (backdrop) {
    backdrop.muted = true; backdrop.pause(); backdrop.removeAttribute('src'); backdrop.removeAttribute('data-tpvkit-cdg'); backdrop.load();
  }
  if (kitImage) { kitImage.hidden = true; kitImage.removeAttribute('src'); }
}
function stopNativeVisuals(): void {
  if (nativeAnimation !== null) window.cancelAnimationFrame(nativeAnimation);
  nativeAnimation = null;
  clearNativeBackdrop();
  if (nativeStage) nativeStage.style.backgroundColor = '';
  if (lyrics) lyrics.getContext('2d')?.clearRect(0, 0, lyrics.width, lyrics.height);
}
function syncKitBackdrop(position: number, playing: boolean): void {
  if (!backdrop || !backdrop.hasAttribute('src') || !Number.isFinite(backdrop.duration) || backdrop.duration <= 0 || backdrop.readyState < 1) return;
  const lastPosition = Math.max(0, backdrop.duration - 1 / 60);
  const target = backdrop.loop ? position % backdrop.duration : Math.min(position, lastPosition);
  const shouldPlay = playing && (backdrop.loop || position < lastPosition);
  if (!shouldPlay) {
    backdrop.pause();
    kitBackdropPlayRequested = false;
  }
  // Avoid issuing a new seek before the previous decoder seek has completed.
  // Paused seeks (including backward seeks) follow the authoritative audio clock
  // more closely than routine playing drift corrections.
  if (!backdrop.seeking && Math.abs(backdrop.currentTime - target) > (shouldPlay ? .15 : .01)) {
    try { backdrop.currentTime = target; } catch { /* An optional visual cannot interrupt the audio. */ }
  }
  if (shouldPlay && backdrop.paused && !kitBackdropPlayRequested) {
    kitBackdropPlayRequested = true;
    void backdrop.play().catch(() => { /* An optional visual cannot interrupt the audio. */ });
  }
}
function animateNativeLyrics(): void {
  if (!isNative(current) || !lyrics) { nativeAnimation = null; return; }
  const snapshot = nativePlayer.snapshot();
  const position = snapshot?.generation === current.generation ? snapshot.position : current.position;
  const timing = current.karaFun.timing;
  const kit = current.kind === 'tpvkit';
  if (kit) syncKitBackdrop(position, snapshot?.generation === current.generation && snapshot.status === 'playing');
  const style = kit && 'tpvkitStyle' in timing ? timing.tpvkitStyle : undefined;
  paintKaraFunLyrics(lyrics, timing, position, { fontFamily: style?.fontFamily ?? fontFamily,
    ...(style ? { outlineColor: style.outlineColor, preserveAuthoredColors: true } : {}) });
  nativeAnimation = window.requestAnimationFrame(animateNativeLyrics);
}
function nativeVisuals(state: NativePlayback): void {
  if (state.kind === 'tpvkit') {
    const timing = state.karaFun.timing;
    if (nativeStage && 'tpvkitStyle' in timing) nativeStage.style.backgroundColor = timing.tpvkitStyle.backgroundColor;
    const generation = encodeURIComponent(state.generation);
    const src = state.backdropSrc === `tpv-media://tpvkit-backdrop/${generation}` ||
      (state.backdropKind === 'video' && state.backdropSrc === `tpv-media://lyric-backdrop/${generation}`) ? state.backdropSrc : null;
    if (state.backdropKind === 'image' && kitImage && src) {
      if (backdrop?.hasAttribute('src')) clearNativeBackdrop();
      if (kitImage.getAttribute('src') !== src) kitImage.src = src;
      kitImage.hidden = false;
    } else if (backdrop && src && (state.backdropKind === 'video' || state.backdropKind === 'cdg')) {
      if (kitImage?.hasAttribute('src')) clearNativeBackdrop();
      backdrop.muted = true; backdrop.volume = 0;
      backdrop.loop = state.backdropKind !== 'cdg' && state.backdropLoop !== false;
      backdrop.toggleAttribute('data-tpvkit-cdg', state.backdropKind === 'cdg');
      if (backdrop.getAttribute('src') !== src) {
        kitBackdropPlayRequested = false;
        backdrop.pause(); backdrop.src = src; backdrop.load();
      }
    } else if (kitImage?.hasAttribute('src') || backdrop?.hasAttribute('src')) clearNativeBackdrop();
  } else if (backdrop) {
    backdrop.muted = true; backdrop.volume = 0; backdrop.loop = true;
    if (state.backdropSrc && backdrop.getAttribute('src') !== state.backdropSrc) {
      backdrop.src = state.backdropSrc; backdrop.load();
      void backdrop.play().catch(() => { /* A silent optional backdrop must not interrupt the song. */ });
    } else if (!state.backdropSrc && backdrop.hasAttribute('src')) { backdrop.pause(); backdrop.removeAttribute('src'); backdrop.load(); }
  }
  if (lyrics && nativeAnimation === null) animateNativeLyrics();
}
// CDG songs stream their MP3 through the ordinary player. The graphics only
// follow its clock, so seeking, tempo and output routing need no second path.
const cdgCanvas = document.querySelector<HTMLCanvasElement>('#cdg-graphics');
let cdg: { generation: string; decoder: CdgDecoder | null; ready: Promise<boolean>; backdropReady: boolean; image: ImageData | null;
  smoothing: CdgSmoothing; smoothed: { scaler: XbrScaler; image: ImageData } | null } | null = null;
let cdgAnimation: number | null = null;
function stopCdg(): void {
  if (!cdg) return;
  cdg = null;
  if (cdgAnimation !== null) window.cancelAnimationFrame(cdgAnimation);
  cdgAnimation = null;
  clearNativeBackdrop();
  cdgCanvas?.getContext('2d')?.clearRect(0, 0, cdgCanvas.width, cdgCanvas.height);
}
/** The backdrop is only decoration. Seeking it to follow the song can take seconds and freeze it. */
function loopCdgBackdrop(playing: boolean): void {
  if (!backdrop?.hasAttribute('src')) return;
  if (!playing) { backdrop.pause(); kitBackdropPlayRequested = false; }
  else if (backdrop.paused && !kitBackdropPlayRequested) {
    kitBackdropPlayRequested = true;
    void backdrop.play().catch(() => { /* An optional visual cannot interrupt the audio. */ });
  }
}
function animateCdg(): void {
  if (!cdg || current?.generation !== cdg.generation) { cdgAnimation = null; return; }
  const position = video.currentTime || 0;
  loopCdgBackdrop(!video.paused);
  const context = cdgCanvas?.getContext('2d');
  // Keep the song's own background until the optional backdrop can be shown. After
  // that, it holds its last frame while it loops or buffers, so it stays visible.
  const backdropReady = !!backdrop?.hasAttribute('src') && !backdrop.error && (cdg.backdropReady || backdrop.readyState >= 2);
  if (cdg.decoder && context) {
    const changed = cdg.decoder.seek(position);
    if (changed || !cdg.image || backdropReady !== cdg.backdropReady) {
      cdg.image ??= context.createImageData(CDG_WIDTH, CDG_HEIGHT);
      cdg.backdropReady = backdropReady;
      cdg.decoder.paint(cdg.image.data, backdropReady);
      // Preserve authored opacity while keeping normal bilinear enlargement.
      cdgCanvas?.toggleAttribute('data-translucent', backdropReady && cdg.decoder.hasTranslucentInk);
      if (cdg.smoothing === 'xbr') {
        cdg.smoothed ??= { scaler: new XbrScaler(), image: context.createImageData(CDG_WIDTH * XBR_SCALE, CDG_HEIGHT * XBR_SCALE) };
        const area = cdg.smoothed.scaler.scale(cdg.image.data, cdg.smoothed.image.data);
        if (area) context.putImageData(cdg.smoothed.image, 0, 0, area.x, area.y, area.width, area.height);
      } else context.putImageData(cdg.image, 0, 0);
    }
  }
  cdgAnimation = window.requestAnimationFrame(animateCdg);
}
/** Resizing also clears the canvas, so the next frame draws the whole picture. */
function sizeCdgCanvas(smoothing: CdgSmoothing): void {
  if (!cdgCanvas) return;
  const scale = smoothing === 'xbr' ? XBR_SCALE : 1;
  cdgCanvas.width = CDG_WIDTH * scale; cdgCanvas.height = CDG_HEIGHT * scale;
  cdgCanvas.dataset.smoothing = smoothing;
}
function updateCdg(state: CdgPlayback, retry: boolean): void {
  if (retry || cdg?.generation !== state.generation) {
    stopCdg();
    const ready = fetch(state.graphicsSrc).then(async response => {
      if (!response.ok) throw new Error('The CDG graphics are unavailable.');
      const bytes = await response.arrayBuffer();
      if (cdg !== loading) return false;
      loading.decoder = new CdgDecoder(new Uint8Array(bytes));
      return true;
    }).catch(() => {
      if (cdg === loading) reportVideoFailure(video, state.generation, 'MEDIA_ERR_DECODE');
      return false;
    });
    const loading: NonNullable<typeof cdg> = { generation: state.generation, decoder: null, ready, backdropReady: false, image: null, smoothing: state.smoothing, smoothed: null };
    cdg = loading;
    sizeCdgCanvas(state.smoothing);
    cdgAnimation = window.requestAnimationFrame(animateCdg);
  } else if (cdg.smoothing !== state.smoothing) {
    cdg.smoothing = state.smoothing;
    cdg.image = null; cdg.smoothed = null;
    sizeCdgCanvas(state.smoothing);
  }
  if (!backdrop) return;
  if (!state.backdropSrc) { if (backdrop.hasAttribute('src')) clearNativeBackdrop(); return; }
  if (backdrop.getAttribute('src') === state.backdropSrc) return;
  backdrop.muted = true; backdrop.volume = 0; backdrop.loop = true;
  kitBackdropPlayRequested = false;
  cdg.backdropReady = false; cdg.image = null;
  backdrop.src = state.backdropSrc; backdrop.load();
}
function reportTimeline(force = false): void {
  if (!current || isNative(current) || (!force && Date.now() - lastTimelineReport < 350)) return;
  lastTimelineReport = Date.now();
  const duration = video.duration;
  if (!Number.isFinite(duration) || duration <= 0) return;
  window.tpvDisplay.event({ type: 'timeline', generation: current.generation, position: video.currentTime || 0, duration,
    seekable: video.seekable.length > 0 });
}
window.tpvDisplay.onSeek((value) => {
  if (!value || typeof value !== 'object') return;
  const request = value as { id?: unknown; generation?: unknown; position?: unknown };
  if (isNative(current)) {
    const generation = current.generation;
    if (request.generation !== generation || typeof request.id !== 'string' || typeof request.position !== 'number' || !Number.isFinite(request.position)) return;
    void nativePlayer.seek(generation, request.position).then(ok => {
      if (isNative(current) && current.generation === generation)
        window.tpvDisplay.event({ type: 'seek-result', id: request.id, generation, position: nativePlayer.snapshot()?.position ?? 0, ok });
    });
    return;
  }
  const player = video, generation = current?.generation;
  if (!generation || request.generation !== generation || typeof request.id !== 'string' || typeof request.position !== 'number' ||
      !Number.isFinite(request.position) || request.position < 0 || !Number.isFinite(player.duration) || request.position >= player.duration) return;
  const target = request.position;
  let withinRange = false;
  for (let i = 0; i < player.seekable.length; i++) if (target >= player.seekable.start(i) && target <= player.seekable.end(i)) withinRange = true;
  const reply = (ok: boolean) => {
    if (video === player && current?.generation === generation)
      window.tpvDisplay.event({ type: 'seek-result', id: request.id, generation, position: player.currentTime || 0, ok });
  };
  if (!withinRange) { reply(false); return; }
  if (Math.abs(player.currentTime - target) < 0.001) { reply(true); return; }
  const done = (ok: boolean) => { clearTimeout(timer); player.removeEventListener('seeked', seeked); player.removeEventListener('error', failed); reply(ok); reportTimeline(true); };
  const seeked = () => done(true), failed = () => done(false);
  const timer = setTimeout(failed, 4500);
  player.addEventListener('seeked', seeked, { once: true });
  player.addEventListener('error', failed, { once: true });
  try { player.currentTime = target; } catch { done(false); }
});
const announceAudioRoute = (route: AudioRouteChange) => window.tpvDisplay.event({ type: 'audio-route', route });
const bumperPlayer = createBumperPlayer(value => window.tpvDisplay.bumperAck(value), value => window.tpvDisplay.bumperEvent(value),
  undefined, () => announceAudioRoute('fallback'));
window.tpvDisplay.onBumperCommand(request => bumperPlayer.handle(request));
// The browser entry supplies bundled recordings; keeping asset imports there
// also lets the display controller run independently in native-display tests.
let applausePlayer: ReturnType<typeof createApplausePlayer> | null = null;
export function setApplauseRecordings(recordings: readonly string[]): void {
  applausePlayer?.stop();
  applausePlayer = createApplausePlayer(recordings, undefined, DESKTOP_APPLAUSE_REFERENCE);
}
window.tpvDisplay.onApplause?.(request => {
  if (!applausePlayer) { window.tpvDisplay.applauseResult?.({ id: request.id, ok: false, error: 'Applause recordings are unavailable.' }); return; }
  void applausePlayer.play(request).then(result => window.tpvDisplay.applauseResult?.(result));
});
const applauseOverlay = createApplauseOverlay(document.querySelector('#applause-overlay'));
const stopApplauseEvents = window.tpvDisplay.onApplauseCommitted?.(applauseOverlay.show);
window.addEventListener('beforeunload', () => {
  stopApplauseEvents?.();
  applauseOverlay.clear();
});
const photoDisplay = window.tpvDisplay as typeof window.tpvDisplay & {
  onPhoto?: (callback: (request: { id: string; dataUrl: string }) => void) => () => void;
  onPhotoClear?: (callback: (id: string) => void) => () => void;
  photoResult?: (value: unknown) => void;
  photoCleared?: (id: string) => void;
};
const photoOverlay = createPhotoOverlay(result => photoDisplay.photoResult?.(result));
photoDisplay.onPhoto?.(request => photoOverlay.show(request));
photoDisplay.onPhotoClear?.(id => {
  photoOverlay.clear();
  photoDisplay.photoCleared?.(id);
});
window.addEventListener('beforeunload', () => photoOverlay.clear());
function videoOutput(player: HTMLVideoElement) {
  const graph = player === video ? pitch : null;
  return {
    get muted() { return player.muted; },
    set muted(value: boolean) { player.muted = value; graph?.mute(value); },
    pause() { player.pause(); graph?.clear(); },
    async setSinkId(id: string) {
      // Selecting the element after a queued pitch change has transferred
      // its audio to Web Audio can abort playback before the first frame.
      if (!graph?.ownsOutput) {
        try {
          if (player.setSinkId) await player.setSinkId(id);
          else if (id) throw new Error('This platform cannot select an audio output.');
        } catch (error) {
          if (!graph?.ownsOutput) throw error;
        }
      }
      // A live key change may also complete during element routing.
      if (graph?.ownsOutput) await graph.setSinkId(id);
    },
  };
}
const listAudioDevices = async () => {
  if (!navigator.mediaDevices?.enumerateDevices) throw new Error('Audio output enumeration is unavailable.');
  return navigator.mediaDevices.enumerateDevices();
};
const output = new AudioOutputRouter(listAudioDevices);
// Only a deliberate, verified Resume authorizes playback after a confirmed
// routing failure. Successful system rerouting does not enter this recovery path.
window.tpvDisplay.onOutputRecovery?.(value => {
  if (!value || typeof value !== 'object') return;
  const recovery = value as { generation?: unknown; revision?: unknown };
  if (recovery.generation !== current?.generation || recovery.generation !== outputRecoveryGeneration ||
    !Number.isSafeInteger(recovery.revision) || recovery.revision !== outputRevision) return;
  if (isNative(current)) {
    const generation = current.generation, revision = outputRevision, outputId = current.outputId;
    rerouteRequested = true;
    const promise = nativePlayer.recoverOutput(generation, revision, outputId).then(ok => {
      if (!isNative(current) || current.generation !== generation || outputRevision !== revision) return false;
      if (ok) { outputRecoveryGeneration = null; rerouteRequested = true; }
      else nativePlayer.invalidateOutput('Could not use the chosen audio output. Check Preferences and press Play again.');
      return ok;
    });
    nativeRecovery = { generation, revision, promise };
    return;
  }
  outputRecoveryGeneration = null;
  rerouteRequested = true;
});
function reportOutputFailure(generation: string, message: string): void {
  if (isNative(current)) { nativePlayer.invalidateOutput(message); return; }
  outputRecoveryGeneration = generation;
  ++outputRevision;
  rerouteRequested = false;
  ++updateSequence;
  output.invalidate(videoOutput(video));
  window.tpvDisplay.event({ type: 'output-error', generation, revision: outputRevision, position: video.currentTime || 0, message });
}
const audioDevices = () => listAudioDevices().then(describeAudioOutputs, () => null);
let previousOutputs = audioDevices(), deviceRevision = 0, routeRevision = 0;
navigator.mediaDevices?.addEventListener('devicechange', async () => {
  const revision = ++deviceRevision;
  const [before, after] = await Promise.all([previousOutputs, audioDevices()]);
  if (revision !== deviceRevision || !after) return;
  previousOutputs = Promise.resolve({ ...after, system: after.system ?? before?.system });
  if (!before) return;
  const preference = current?.outputId ?? outputPreference;
  const system = isSystemOutput(preference);
  const selectedAvailable = !system && after.ids.has(preference);
  const selectedChanged = !system && before.ids.has(preference) !== selectedAvailable;
  const defaultChanged = before.system !== after.system;
  if (!selectedChanged) {
    // A system sink already follows the OS. Touching the players here can
    // interrupt a pending start or discard a running song.
    if (defaultChanged && (system || !selectedAvailable) && after.system && !outputRecoveryGeneration)
      announceAudioRoute(system ? 'system' : 'fallback');
    return;
  }
  const routing = ++routeRevision;
  applausePlayer?.stop();
  applauseOverlay.clear();
  const state = current, player = video, sequence = updateSequence;
  const routeBumper = bumperPlayer.refreshOutput();
  const stillVideo = () => sequence === updateSequence && current?.generation === state?.generation &&
    current?.outputId === preference && video === player && failedVideo !== player && !outputRecoveryGeneration;
  let route: AudioRoute | null = null;
  if (isNative(state)) route = await nativePlayer.refreshOutput(state.generation);
  else if (state && stillVideo() && (state.status === 'paused' || !player.paused)) {
    try { route = await output.follow(videoOutput(player), preference, stillVideo, () => current?.status === 'playing'); }
    catch { if (stillVideo()) reportOutputFailure(state.generation, 'Audio output is unavailable. Check Preferences before playing.'); }
  }
  const bumperRoute = await routeBumper;
  if (routing !== routeRevision || outputRecoveryGeneration || (current?.outputId ?? outputPreference) !== preference) return;
  const effective = route ?? bumperRoute;
  if (effective) announceAudioRoute(effective);
});
window.addEventListener('keydown', event => {
  const target = event.target instanceof Element ? event.target : null;
  if (event.repeat || event.defaultPrevented || event.isComposing || (event.target as HTMLElement | null)?.closest('input, textarea, select, [contenteditable]:not([contenteditable=\"false\"])')) return;
  if (!event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
    const direction = event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0;
    if (direction && intermissionBoard?.changePage(direction)) { event.preventDefault(); return; }
  }
  const input = { code: event.code, control: event.ctrlKey, alt: event.altKey, shift: event.shiftKey, meta: event.metaKey };
  const action = SHORTCUT_ACTIONS.find(action => (action.scope === 'application' || action.scope === 'player') && matchesShortcut(shortcuts, action.id, input))?.id;
  if (!action) return;
  if (seekShortcutOffset(action) !== undefined &&
      (!current || outputRecoveryGeneration || ((event.code === 'ArrowLeft' || event.code === 'ArrowRight') && playbackArrowIsReserved(target)))) return;
  event.preventDefault();
  window.tpvDisplay.shortcut(action, current?.generation);
});

// A fresh element and generation-bound listeners prevent delayed events from an
// old decoder from being attributed to a newly started performance.
function reportVideoFailure(player: HTMLVideoElement, generation: string, code: MediaFailure): void {
  if (video !== player || current?.generation !== generation || isNative(current) || failedVideo === player) return;
  failedVideo = player;
  ++updateSequence;
  const position = player.currentTime || 0;
  const initialLoad = firstLoadVideo === player && current.status === 'playing' &&
    player.currentTime === 0 && player.played.length === 0 && !player.seeking;
  firstLoadVideo = null;
  output.invalidate(videoOutput(player));
  window.tpvDisplay.event({ type: 'error', generation, code, position, ...(initialLoad ? { initialLoad: true } : {}) });
}
function applyVideoTempo(player: HTMLVideoElement, tempo: number): boolean {
  if (!('preservesPitch' in player)) return false;
  const rate = tempo / 100;
  const { playbackRate, defaultPlaybackRate, preservesPitch } = player;
  const matchesRate = (value: number) => Math.abs(value - rate) < 1e-6;
  try {
    player.preservesPitch = true;
    // The media element restores the resource's default rate when loading.
    player.defaultPlaybackRate = rate;
    player.playbackRate = rate;
    if (player.preservesPitch && matchesRate(player.defaultPlaybackRate) && matchesRate(player.playbackRate)) return true;
  } catch { /* A browser may refuse one of the playback settings. */ }
  // Leave the last confirmed settings in place if the adjustment was rejected.
  try { player.defaultPlaybackRate = defaultPlaybackRate; } catch {}
  try { player.playbackRate = playbackRate; } catch {}
  try { player.preservesPitch = preservesPitch; } catch {}
  return false;
}
let nativeCommand: { generation: string; tempo: number; key: number; task: Promise<void> } | undefined;
function updateNativeAdjustments(state: NativePlayback, adjustment?: DisplayTrackAdjustment) {
  const { generation } = state;
  if (!adjustment?.key || adjustment.generation !== generation) return;
  const { revision, tempo, key } = adjustment;
  if (nativeCommand?.generation === generation && nativeCommand.tempo === revision && nativeCommand.key === key.revision)
    return nativeCommand.task;
  const loading = nativeLoading;
  const active = () => nativeLoading === loading && current?.generation === generation && nativeCommand?.task === task;
  const task: Promise<void> = Promise.resolve(loading?.promise).then(async () => {
    if (!active()) return;
    const ok = await nativePlayer.adjust(generation, tempo, key.value).catch(() => false);
    if (!active()) return;
    if (ok && backdrop && state.kind === 'tpvkit') backdrop.playbackRate = tempo / 100;
    window.tpvDisplay.event(ok ? { type: 'tempoApplied', generation, revision, tempo } : { type: 'tempoUnavailable', generation, revision });
    window.tpvDisplay.event(ok ? { type: 'keyApplied', generation, revision: key.revision, key: key.value }
      : { type: 'keyUnavailable', generation, revision: key.revision });
  }, () => { /* The decoder reports the failure. */ });
  nativeCommand = { generation, tempo: revision, key: key.revision, task };
  return task;
}

function updateVideoTempo(player: HTMLVideoElement, generation: string, adjustment?: DisplayTrackAdjustment): void {
  const { min, max, step } = TRACK_ADJUSTMENT_LIMITS.tempo;
  if (!adjustment || generation !== adjustment.generation || !Number.isSafeInteger(adjustment.revision) || adjustment.revision < 0 ||
      !Number.isSafeInteger(adjustment.tempo) || adjustment.tempo < min || adjustment.tempo > max ||
      (adjustment.tempo - min) % step !== 0) return;
  const { revision, tempo } = adjustment;
  if (lastVideoTempo?.player === player && lastVideoTempo.generation === generation && lastVideoTempo.revision >= revision) return;
  lastVideoTempo = { player, generation, revision };
  const applied = player !== failedVideo && applyVideoTempo(player, tempo);
  window.tpvDisplay.event(applied ? { type: 'tempoApplied', generation, revision, tempo } : { type: 'tempoUnavailable', generation, revision });
}
function updateVideoKey(player: HTMLVideoElement, state: PlaybackState, adjustment?: DisplayTrackAdjustment): Promise<void> | undefined {
  const key = adjustment?.key;
  const { min, max } = TRACK_ADJUSTMENT_LIMITS.key;
  const generation = state.generation;
  if (!pitch || !key || adjustment.generation !== generation || !Number.isSafeInteger(key.revision) || key.revision < 0 ||
      !Number.isInteger(key.value) || key.value < min || key.value > max) return;
  if (lastVideoKey?.player === player && lastVideoKey.revision >= key.revision) return lastVideoKey.task;
  const stillCurrent = () => video === player && failedVideo !== player && current?.generation === generation &&
    current.outputId === state.outputId && lastVideoKey?.revision === key.revision;
  const target = pitch;
  const task = Promise.resolve().then(async () => {
    if (!stillCurrent()) return;
    const applied = await target.apply(key.value, state.outputId, stillCurrent).catch(() => false);
    if (stillCurrent()) window.tpvDisplay.event(applied ? { type: 'keyApplied', generation, revision: key.revision, key: key.value }
      : { type: 'keyUnavailable', generation, revision: key.revision });
  });
  lastVideoKey = { player, revision: key.revision, task };
  return task;
}
function playerFor(state: PlaybackState, keySupported: boolean, firstGenerationLoad: boolean): HTMLVideoElement {
  const player = document.createElement('video');
  player.id = 'video';
  player.playsInline = true;
  const generation = state.generation;
  let lastCheckpoint = 0;
  const report = (type: string) => {
    if (video !== player || current?.generation !== generation || isNative(current) || failedVideo === player) return;
    window.tpvDisplay.event({ type, generation, position: player.currentTime || 0 });
  };
  player.addEventListener('ended', () => report('ended'));
  player.addEventListener('error', () => reportVideoFailure(player, generation, mediaFailure(player.error?.code)));
  const endInitialLoad = () => { if (firstLoadVideo === player) firstLoadVideo = null; };
  player.addEventListener('playing', endInitialLoad);
  player.addEventListener('seeking', endInitialLoad);
  player.addEventListener('pause', () => { report('checkpoint'); reportTimeline(true); });
  for (const event of ['loadedmetadata', 'durationchange', 'progress', 'canplay', 'seeked']) player.addEventListener(event, () => {
    if (video === player && current?.generation === generation && !isNative(current)) reportTimeline(true);
  });
  player.addEventListener('timeupdate', () => {
    if (player.currentTime > 0) endInitialLoad();
    if (video === player && current?.generation === generation && !isNative(current)) reportTimeline();
    if (Date.now() - lastCheckpoint > 5000) { lastCheckpoint = Date.now(); report('checkpoint'); }
  });
  video.pause();
  pitch?.dispose();
  pitch = keySupported ? new VideoPitch(player) : null;
  if (keySupported) {
    player.crossOrigin = 'anonymous';
    player.addEventListener('seeking', () => { if (video === player) pitch?.clear(); });
  }
  lastVideoKey = null;
  video.replaceWith(player);
  video = player;
  failedVideo = null;
  firstLoadVideo = firstGenerationLoad && state.status === 'playing' && state.position === 0 ? player : null;
  player.src = state.src;
  player.load();
  if (state.position > 0) {
    player.addEventListener('loadedmetadata', () => {
      if (video === player && current?.generation === generation && !isNative(current) && Number.isFinite(player.duration)) player.currentTime = Math.min(state.position, player.duration);
    }, { once: true });
  }
  return player;
}
// Route OS-provided transport actions to the same generation-bound host
// authority. The system retains ownership of volume keys it does not deliver.
const mediaSessionActions = [
  ['play', 'play'], ['pause', 'pause'], ['stop', 'stop'], ['nexttrack', 'next'], ['previoustrack', 'previous'],
] as const;
let mediaSessionGeneration: string | undefined;
function syncMediaSession(state: PlaybackState | null): void {
  const session = navigator.mediaSession;
  if (!session) return;
  const generation = state?.generation;
  if (generation !== mediaSessionGeneration) {
    mediaSessionGeneration = generation;
    for (const [mediaAction, playbackAction] of mediaSessionActions) {
      try {
        session.setActionHandler(mediaAction, generation ? () => window.tpvDisplay.mediaSession?.(playbackAction, generation) : null);
      } catch { /* The platform does not provide this media-session action. */ }
    }
  }
  session.playbackState = state?.status ?? 'none';
}

// Caption, logo and volume updates reuse the current player. Only a transport
// change may start/pause it; this renderer also stays alive for the host preview
// when its native window is hidden.
window.tpvDisplay.subscribe(async (view) => {
  bumperPlayer.setVolume(view.bumperVolume);
  applausePlayer?.setVolume(view.applauseVolume);
  outputPreference = view.outputId ?? view.playback?.outputId ?? '';
  shortcuts = view.shortcuts;
  const nextFont = appearanceFontStack(view.fontFamily);
  if (fontFamily !== nextFont) {
    fontFamily = nextFont;
    document.documentElement.style.setProperty('--booth-font-family', fontFamily ?? '');
  }
  const state = view.playback;
  syncMediaSession(state);
  const intermission = state || !intermissionBoard ? undefined : view.queue;
  if (intermissionBoard) {
    document.body.classList.toggle('queue-intermission', Boolean(intermission));
    intermissionBoard.update(intermission);
  }
  updateRoomQr(view.roomQrUrl ?? null, view.roomQrTheme ?? 'night');
  document.body.classList.toggle('idle', !state);
  document.body.classList.toggle('native-karafun', isNative(state));
  document.body.classList.toggle('cdg-playback', state?.kind === 'cdg');
  if (state?.kind !== 'cdg') stopCdg();
  next.textContent = view.next.length ? `Coming up: ${view.next.join(' · ')}` : '';
  branding.update(view.branding, view.logo);
  if (!state) {
    ++updateSequence;
    const previousGeneration = current?.generation;
    current = null;
    failedVideo = null;
    firstLoadVideo = null;
    lastVideoTempo = null;
    pitch?.dispose(); pitch = null; lastVideoKey = null;
    outputRecoveryGeneration = null; rerouteRequested = false;
    nativeRecovery = null; nativeLoading = null; nativePlayer.stop(); stopNativeVisuals();
    output.invalidate(videoOutput(video)); video.removeAttribute('src'); video.load();
    waiting.hidden = Boolean(intermission);
    if (waitingMessage) waitingMessage.textContent = view.externalPlayback ? 'Waiting for the host to resolve the interrupted turn' : 'Ready for the next singer';
    caption.textContent = view.externalPlayback ? [view.externalPlayback.singer, view.externalPlayback.title].filter(Boolean).join(' · ') : '';
    // invalidate() mutes and pauses synchronously before this acknowledgement.
    if (previousGeneration) window.tpvDisplay.event({ type: 'silenced', generation: previousGeneration });
    return;
  }
  const firstGenerationLoad = current?.generation !== state.generation;
  const changed = !current || firstGenerationLoad || current.src !== state.src || current.kind !== state.kind;
  // Media errors poison an HTML media element. Only a later authorized Resume
  // can create a fresh decoder for the same performance and checkpoint.
  const retry = !changed && current?.status === 'paused' && state.status === 'playing' && failedVideo === video;
  const retryKit = !changed && state.kind === 'tpvkit' && current?.status === 'paused' && state.status === 'playing' && nativePlayer.snapshot()?.status === 'error';
  const transportChanged = changed || current?.status !== state.status || current.outputId !== state.outputId;
  const previousOutput = current?.outputId;
  if (state.status === 'paused' || previousOutput !== undefined && previousOutput !== state.outputId) firstLoadVideo = null;
  if (changed) { outputRecoveryGeneration = null; rerouteRequested = false; }
  current = state;
  waiting.hidden = true; caption.textContent = [state.singer, state.title].filter(Boolean).join(' · ');
  if (isNative(state)) {
    if (changed || retryKit) {
      if (retryKit) nativePlayer.stop();
      nativeRecovery = null; lastNativeCheckpoint = 0; stopNativeVisuals();
      lastVideoTempo = null;
      pitch?.dispose(); pitch = null; lastVideoKey = null;
      output.invalidate(videoOutput(video)); video.removeAttribute('src'); video.load();
      nativeCommand = undefined;
      nativeLoading = { generation: state.generation, promise: nativePlayer.load({ generation: state.generation, kind: state.kind,
        stems: state.karaFun.stems, durationSeconds: state.karaFun.durationSeconds, position: state.position,
        volume: state.volume, outputId: state.outputId, stemVolumes: state.karaFun.stemVolumes }) };
    } else {
      nativePlayer.setVolume(state.generation, state.volume);
      nativePlayer.setStemVolumes(state.generation, state.karaFun.stemVolumes);
      if (previousOutput !== state.outputId)
        nativePlayer.invalidateOutput('The audio output was changed in Preferences.', true);
    }
    nativeVisuals(state);
    updateNativeAdjustments(state, view.adjustment);
    // Decode and routing can finish after Pause, Stop or another song. Only the
    // newest transport publication may start its prepared generation.
    if (!transportChanged && !rerouteRequested) return;
    const sequence = ++updateSequence;
    try { await nativeLoading?.promise; await nativeCommand?.task; }
    catch { return; /* The player already emitted a generation-bound error. */ }
    if (nativeRecovery?.generation === state.generation) await nativeRecovery.promise;
    if (sequence !== updateSequence || !isNative(current) || current.generation !== state.generation) return;
    if (outputRecoveryGeneration === state.generation || nativePlayer.snapshot()?.outputBlocked) { nativePlayer.pause(state.generation); return; }
    if (current.status === 'playing') { rerouteRequested = false; await nativePlayer.play(state.generation); }
    else {
      nativePlayer.pause(state.generation);
      window.tpvDisplay.event({ type: 'checkpoint', generation: state.generation, position: nativePlayer.snapshot()?.position ?? 0 });
    }
    return;
  }
  if (nativePlayer.snapshot()) { nativePlayer.stop(); nativeLoading = null; nativeRecovery = null; stopNativeVisuals(); }
  const player = changed || retry ? playerFor(state, !!view.adjustment?.key, firstGenerationLoad) : video;
  if (state.kind === 'cdg') updateCdg(state, retry);
  player.volume = state.volume;
  updateVideoTempo(player, state.generation, view.adjustment);
  const keyReady = updateVideoKey(player, state, view.adjustment);
  // Queue, caption, branding, shortcut and volume refreshes do not affect the
  // current route, including one which is still being prepared asynchronously.
  if (!transportChanged && !rerouteRequested) return;
  const sequence = ++updateSequence;
  if (outputRecoveryGeneration === state.generation) {
    output.invalidate(videoOutput(player));
    return;
  }
  if (state.status === 'playing') {
    const recovering = rerouteRequested;
    rerouteRequested = false;
    let ready = false;
    try {
      if (keyReady) await keyReady;
      // The opening cue can fall in the first few packets. Keep the audio
      // clock stopped until this generation has its graphics decoder.
      if (state.kind === 'cdg' && (!cdg || cdg.generation !== state.generation || !await cdg.ready)) return;
      if (sequence !== updateSequence || video !== player || current?.status !== 'playing') return;
      const route = await output.follow(videoOutput(player), state.outputId, () => sequence === updateSequence && video === player && current?.generation === state.generation && current.status === 'playing');
      ready = route !== null;
      if (route && (route === 'fallback' || recovering)) announceAudioRoute(route);
    } catch (error) {
      if (sequence === updateSequence && video === player && current?.generation === state.generation) {
        reportOutputFailure(state.generation, error instanceof Error ? error.message : 'Could not use the selected output.');
      }
    }
    if (ready && sequence === updateSequence && video === player && current?.status === 'playing') {
      try { await player.play(); }
      catch (reason) { if (sequence === updateSequence) reportVideoFailure(player, state.generation, playFailure(reason)); }
    }
  } else output.invalidate(videoOutput(player));
});
window.tpvDisplay.ready();
export {};
