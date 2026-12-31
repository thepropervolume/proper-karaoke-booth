import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { DEFAULT_SHORTCUTS } from '../../src/domain/shortcuts';

/** Simulates display IPC and audio clocks; it does not actuate the venue mixer. */
test('native display isolates video events, serializes recovery, seeks, and cannot autoplay after a paused decode', async () => {
  const names = ['window', 'document', 'navigator', 'Audio', 'AudioContext', 'fetch'];
  const originals = new Map(names.map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  const events: any[] = [], contexts: FakeContext[] = [];
  let publish!: (view: any) => Promise<void>, seek!: (value: unknown) => void, recover!: (value: unknown) => void, deviceChange!: () => Promise<void>;
  let video: FakeMedia;
  let defaultOutput = 'speaker-a', mixerAvailable = true, defaultAvailable = true;
  let releaseFetch: (() => void) | null = null, fetchStarted: (() => void) | null = null, held: Promise<void> | null = null;
  let heldRoute: Promise<void> | null = null, routeStarted: (() => void) | null = null;
  class FakeMedia extends EventTarget {
    id = ''; src = ''; attributes = new Set<string>(); readyState = 4; muted = false; volume = 1; paused = true; playsInline = false; loop = false;
    error: { code: number } | null = null; played = { length: 0 }; seeking = false;
    currentTime = 0; duration = 10; seekable = { length: 1, start: () => 0, end: () => 10 };
    async setSinkId(_id: string) {} async play() { this.paused = false; }
    pause() { this.paused = true; this.dispatchEvent(new Event('pause')); }
    removeAttribute(name: string) { if (name === 'src') this.src = ''; else this.attributes.delete(name); }
    hasAttribute(name: string) { return name === 'src' ? !!this.src : this.attributes.has(name); }
    toggleAttribute(name: string, force: boolean) { if (force) this.attributes.add(name); else this.attributes.delete(name); }
    getAttribute(name: string) { return name === 'src' ? this.src : null; }
    load() {} replaceWith(next: FakeMedia) { video = next; }
  }
  class FakeContext {
    currentTime = 0; state = 'running'; destination = {}; gains: any[] = []; sources: any[] = []; sink = '';
    constructor() { contexts.push(this); }
    createGain() { const gain = { gain: { value: 0 }, connect() {}, disconnect() {} }; this.gains.push(gain); return gain; }
    createBufferSource() { const source = { buffer: null, onended: null, started: false, stopped: false,
      connect() {}, disconnect() {}, start() { this.started = true; }, stop() { this.stopped = true; } }; this.sources.push(source); return source; }
    async decodeAudioData(_data: ArrayBuffer) { return { duration: 10, length: 48_000 * 10, numberOfChannels: 1 }; }
    async resume() {} async close() {}
    async setSinkId(id: string) {
      if (heldRoute) { routeStarted?.(); await heldRoute; heldRoute = null; }
      if (!id && !defaultAvailable) throw new Error('No system output');
      this.sink = id;
    }
  }
  video = new FakeMedia(); const backdrop = new FakeMedia(), kitImage = { hidden: true, src: '', hasAttribute(name: string) { return name === 'src' && !!this.src; }, getAttribute(name: string) { return name === 'src' ? this.src : null; }, removeAttribute(name: string) { if (name === 'src') this.src = ''; } }, waiting = { hidden: false }, caption = { textContent: '' }, next = { textContent: '' };
  const stage = { style: { backgroundColor: '' } };
  const fakeCanvas = { width: 640, height: 360, clientWidth: 640, clientHeight: 360, getContext: () => ({
    setTransform() {}, clearRect() {}, save() {}, restore() {},
  }) };
  let cdgPixels: Uint8ClampedArray | null = null;
  const cdgCanvas = {
    translucent: undefined as boolean | undefined,
    toggleAttribute(name: string, force: boolean) {
      assert.equal(name, 'data-translucent');
      this.translucent = force;
    },
    width: 300, height: 216, dataset: {} as Record<string, string>, getContext: () => ({ clearRect() { cdgPixels = null; }, createImageData: (width: number, height: number) => ({ data: new Uint8ClampedArray(width * height * 4) }),
    putImageData(image: { data: Uint8ClampedArray }) { cdgPixels = image.data.slice(); } }) };
  const frames = new Map<number, () => void>();
  let frameId = 0;
  const tickFrame = () => { const callbacks = [...frames.values()]; frames.clear(); for (const callback of callbacks) callback(); };
  const byId: Record<string, unknown> = { '#waiting': waiting, '#caption': caption, '#next': next, main: stage,
    '#karafun-backdrop': backdrop, '#tpvkit-backdrop': kitImage, '#karafun-lyrics': fakeCanvas, '#cdg-graphics': cdgCanvas };
  const fakeWindow = { addEventListener() {},
    requestAnimationFrame(callback: () => void) { frames.set(++frameId, callback); return frameId; },
    cancelAnimationFrame(id: number) { frames.delete(id); },
 tpvDisplay: {
    onSeek(callback: typeof seek) { seek = callback; return () => {}; }, onOutputRecovery(callback: typeof recover) { recover = callback; return () => {}; },
    subscribe(callback: typeof publish) { publish = callback; return () => {}; }, ready() {}, shortcut() {}, bumperAck() {}, bumperEvent() {}, onBumperCommand() {},
    event(value: unknown) { events.push(value); },
  } };
  const fakeDocument = { body: { classList: { toggle() {} } }, querySelector(selector: string) { return selector === '#video' ? video : byId[selector]; },
    querySelectorAll() { return []; }, createElement() { return new FakeMedia(); } };
  const fakeNavigator = { mediaDevices: {
    async enumerateDevices() {
      return [
        ...(defaultAvailable ? [{ kind: 'audiooutput', deviceId: 'default', groupId: defaultOutput }] : []),
        ...(mixerAvailable ? [{ kind: 'audiooutput', deviceId: 'mixer' }] : []),
      ];
    },
    addEventListener(name: string, callback: typeof deviceChange) { if (name === 'devicechange') deviceChange = callback; },
  } };
  const fakeFetch = async () => { if (held) { fetchStarted?.(); await held; held = null; } return new Response(Uint8Array.of(1, 2, 3), { headers: { 'content-length': '3' } }); };
  for (const [name, value] of Object.entries({ window: fakeWindow, document: fakeDocument, navigator: fakeNavigator, Audio: FakeMedia, AudioContext: FakeContext, fetch: fakeFetch }))
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  const view = (playback: any) => ({ playback, next: [], logo: null, shortcuts: DEFAULT_SHORTCUTS, bumperVolume: .5 });
  const common = { generation: 'first', src: 'tpv-media://play/first', status: 'playing', singer: 'QA', title: 'Native', position: 0, volume: .8, outputId: '' };
  const native = { ...common, outputId: 'mixer', kind: 'karafun', karaFun: { durationSeconds: 10, stemVolumes: { 1: 1 }, timing: { durationSeconds: 10, bounds: { x: 0, y: 0, width: 640, height: 360 }, pages: [], countIns: [], tracks: [], files: [], rightToLeft: false },
    stems: [{ id: 1, role: 'instrumental', src: 'tpv-media://karafun-stem/first/1' }] }, backdropSrc: 'tpv-media://lyric-backdrop/first' };
  try {
    await import('../../src/display/index');
    await publish(view({ ...common, generation: 'legacy' })); const retiredVideo = video;
    await publish(view(native)); const context = contexts[0];
    assert.equal(context.sources.length, 1); assert.equal(context.sources[0].started, true);
    assert.equal(context.sink, 'mixer');
    defaultOutput = 'speaker-b'; await deviceChange();
    assert.equal(context.sink, 'mixer');
    mixerAvailable = false; await deviceChange();
    assert.equal(context.sink, '');
    assert.equal(context.sources[0].stopped, false, 'fallback keeps the scheduled stems playing');
    assert.equal(context.gains[0].gain.value, .8);
    mixerAvailable = true; await deviceChange();
    assert.equal(context.sink, 'mixer');
    assert.equal(context.sources.length, 1);
    assert.deepEqual(events.filter(event => event.type === 'audio-route').map(event => event.route), ['fallback', 'selected']);
    await publish(view({ ...native, karaFun: { ...native.karaFun, stemVolumes: { 1: .35 } } }));
    assert.equal(context.sources.length, 1); assert.equal(context.gains[1].gain.value, .35);
    assert.equal(context.gains[0].gain.value, .8);
    assert.equal(video.muted, true); assert.equal(video.paused, true);
    assert.equal(backdrop.muted, true); assert.equal(backdrop.volume, 0); assert.equal(backdrop.loop, true); assert.equal(backdrop.paused, false);
    const beforeStaleEvent = events.length; retiredVideo.dispatchEvent(new Event('ended')); retiredVideo.dispatchEvent(new Event('error'));
    assert.equal(events.length, beforeStaleEvent);
    await publish({ ...view({ ...native, volume: .4 }), next: ['Another singer'], branding: {
      boothName: 'New Booth Name', displayLogoSize: 80, bannerEnabled: true, bannerText: 'Welcome!', bannerPosition: 'bottom', bannerExpiresAt: '',
    } });
    assert.equal(context.sources.length, 1); assert.equal(context.gains[0].gain.value, .4);
    context.currentTime = 2.025; await publish(view({ ...native, status: 'paused' }));
    assert.equal(context.gains[0].gain.value, 0);
    assert.equal(events.some(event => event.type === 'checkpoint' && event.generation === 'first' && event.position === 2), true);
    mixerAvailable = false; defaultAvailable = false; await deviceChange();
    const firstRevision = events.filter(event => event.type === 'output-error').at(-1).revision;
    await publish(view(native)); assert.equal(context.sources.length, 1, 'state refresh cannot resume after loss');
    recover({ generation: 'first', revision: firstRevision - 1 }); await publish(view(native)); assert.equal(context.sources.length, 1);
    mixerAvailable = true; defaultAvailable = true; await deviceChange();
    recover({ generation: 'first', revision: firstRevision });
    await publish(view(native));
    assert.equal(context.sources.length, 2, 'same-status state publication must await deliberate recovery');
    seek({ id: 'seek-native', generation: 'first', position: 5 });
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(events.some(event => event.type === 'seek-result' && event.id === 'seek-native' && event.ok && event.position === 5), true);
    // A changed selection must revoke even an already-pending recovery route.
    mixerAvailable = false; defaultAvailable = false; await deviceChange();
    await publish(view({ ...native, status: 'paused' }));
    const pendingRevision = events.filter(event => event.type === 'output-error').at(-1).revision;
    let releaseRoute!: () => void;
    const beganRoute = new Promise<void>(resolve => { routeStarted = resolve; });
    heldRoute = new Promise<void>(resolve => { releaseRoute = resolve; });
    defaultAvailable = true;
    recover({ generation: 'first', revision: pendingRevision }); await beganRoute;
    const sourceCount = context.sources.length, resuming = publish(view(native));
    const changedSelection = publish(view({ ...native, status: 'paused', outputId: '' }));
    const newRevision = events.filter(event => event.type === 'output-error').at(-1).revision;
    assert.ok(newRevision > pendingRevision);
    releaseRoute(); await Promise.all([resuming, changedSelection]);
    assert.equal(context.sources.length, sourceCount); assert.equal(context.gains[0].gain.value, 0);
    recover({ generation: 'first', revision: newRevision });
    await publish(view({ ...native, outputId: '' }));
    assert.equal(context.sources.length, sourceCount + 1);
    context.currentTime = 30; context.sources.at(-1).onended?.();
    assert.equal(events.filter(event => event.type === 'ended' && event.generation === 'first').length, 1);
    await publish(view(null)); assert.equal(context.gains[0].gain.value, 0); assert.equal(backdrop.paused, true);
    assert.equal(events.some(event => event.type === 'silenced' && event.generation === 'first'), true);

    // Pause arrives while the replacement recording is still being fetched.
    const began = new Promise<void>(resolve => { fetchStarted = resolve; });
    held = new Promise<void>(resolve => { releaseFetch = resolve; });
    const replacement = { ...native, generation: 'second', src: 'tpv-media://play/second' };
    const loading = publish(view(replacement)); await began;
    const paused = publish(view({ ...replacement, status: 'paused' }));
    releaseFetch!(); await Promise.all([loading, paused]);
    const afterPausedDecode = context.sources.length;
    assert.equal(context.gains[0].gain.value, 0);
    await publish(view({ ...replacement, status: 'paused', volume: .6 })); assert.equal(context.sources.length, afterPausedDecode);
    await publish(view(replacement)); assert.equal(context.sources.length, afterPausedDecode + 1);
    const kit = { ...native, generation: 'kit', src: 'tpv-media://play/kit', kind: 'tpvkit',
      status: 'paused', position: 3, outputId: '', backdropSrc: 'tpv-media://tpvkit-backdrop/kit',
      backdropKind: 'cdg', backdropLoop: true,
      karaFun: { ...native.karaFun, stemVolumes: { 0: .6 }, stems: [{ id: 0, role: 'instrumental', src: 'tpv-media://tpvkit-stem/kit/0' }],
        timing: { ...native.karaFun.timing, tpvkitStyle: { backgroundColor: '#221133', outlineColor: '#101020', fontFamily: 'Arial, sans-serif' } } },
    };
    await publish(view(kit)); tickFrame();
    assert.equal(backdrop.src, kit.backdropSrc);
    assert.equal(backdrop.paused, true); assert.equal(backdrop.loop, false);
    assert.equal(backdrop.hasAttribute('data-tpvkit-cdg'), true);
    assert.equal(backdrop.currentTime, 3);
    assert.equal(stage.style.backgroundColor, '#221133');
    await publish(view({ ...kit, status: 'playing' })); tickFrame();
    assert.equal(backdrop.paused, false);
    context.currentTime += 2.025; tickFrame();
    assert.equal(backdrop.currentTime, 5);
    await publish(view(kit)); tickFrame();
    assert.equal(backdrop.paused, true);
    seek({ id: 'seek-kit', generation: 'kit', position: 1 });
    await new Promise(resolve => setImmediate(resolve)); tickFrame();
    assert.equal(backdrop.currentTime, 1, 'paused backward seek follows kit audio');
    assert.equal(backdrop.paused, true);
    const imageKit = { ...kit, generation: 'kit-image', src: 'tpv-media://play/kit-image', backdropKind: 'image',
      backdropSrc: 'tpv-media://tpvkit-backdrop/kit-image', karaFun: { ...kit.karaFun, stems: [{ id: 0, role: 'instrumental', src: 'tpv-media://tpvkit-stem/kit-image/0' }] } };
    await publish(view(imageKit)); tickFrame();
    assert.equal(kitImage.hidden, false); assert.equal(kitImage.src, imageKit.backdropSrc);
    assert.equal(backdrop.src, ''); assert.equal(backdrop.paused, true);
    await publish(view({ ...imageKit, backdropSrc: 'https://example.test/image.png' })); tickFrame();
    assert.equal(kitImage.hidden, true); assert.equal(kitImage.src, '', 'foreign backdrop discarded');
    await publish(view({ ...common, generation: 'new-video', kind: 'video' }));
    assert.equal(context.gains[0].gain.value, 0); assert.equal(video.paused, false); assert.equal(backdrop.paused, true);
    assert.equal(kitImage.hidden, true); assert.equal(stage.style.backgroundColor, '');
    // CDG songs keep the ordinary player and draw from its clock.
    const cdgSong = { ...common, generation: 'cdg', kind: 'cdg', src: 'tpv-media://cdg-audio/cdg', graphicsSrc: 'tpv-media://cdg-graphics/cdg', backdropSrc: 'tpv-media://lyric-backdrop/cdg', smoothing: 'none' };
    const nativeSources = context.sources.length;
    const graphicsStarted = new Promise<void>(resolve => { fetchStarted = resolve; });
    held = new Promise<void>(resolve => { releaseFetch = resolve; });
    const opening = publish(view(cdgSong));
    await graphicsStarted;
    await new Promise(resolve => setTimeout(resolve, 5));
    assert.equal(video.paused, true, 'the audio clock must wait for the first CD+G cue');
    await publish(view({ ...cdgSong, status: 'paused' }));
    releaseFetch!();
    await opening;
    assert.equal(video.paused, true, 'late graphics cannot undo a host pause');
    await publish(view(cdgSong));
    assert.equal(video.src, cdgSong.src); assert.equal(video.paused, false); assert.equal(context.sources.length, nativeSources);
    const backdropTime = backdrop.currentTime;
    video.currentTime = 4; tickFrame();
    assert.equal(cdgPixels![3], 0, 'the border reveals a ready backdrop');
    assert.equal(backdrop.src, cdgSong.backdropSrc); assert.equal(backdrop.paused, false); assert.equal(backdrop.currentTime, backdropTime, 'the backdrop loops without following the song'); assert.equal(backdrop.muted, true);
    const readyState = backdrop.readyState; backdrop.readyState = 1; video.currentTime = 90; tickFrame();
    assert.equal(cdgPixels![3], 0, 'a buffering backdrop stays visible'); backdrop.readyState = readyState;
    // Smoothing can be changed during a song, even while the picture stands still.
    assert.deepEqual([cdgCanvas.width, cdgCanvas.height, cdgCanvas.dataset.smoothing], [300, 216, 'none']);
    await publish(view({ ...cdgSong, smoothing: 'xbr' })); tickFrame();
    assert.deepEqual([cdgCanvas.width, cdgCanvas.height, cdgCanvas.dataset.smoothing], [1200, 864, 'xbr']);
    assert.equal(cdgPixels!.length, 1200 * 864 * 4); assert.equal(cdgPixels![3], 0);
    await publish(view({ ...cdgSong, smoothing: 'smooth' })); tickFrame();
    assert.deepEqual([cdgCanvas.width, cdgCanvas.height, cdgCanvas.dataset.smoothing], [300, 216, 'smooth']);
    assert.equal(cdgCanvas.translucent, false, 'binary alpha retains edge contrast');
    assert.equal(cdgPixels!.length, 300 * 216 * 4);
    await publish(view({ ...cdgSong, status: 'paused', backdropSrc: null })); tickFrame();
    assert.equal(backdrop.src, ''); assert.equal(cdgPixels![3], 255, 'the song background returns without a backdrop');
    await publish(view({ ...common, generation: 'new-video', kind: 'video' })); tickFrame();
    assert.equal(cdgPixels, null, 'the next video starts without old lyrics'); assert.equal(backdrop.src, '');
    const reportFailure = (code: number, expectedInitialLoad: boolean) => {
      const count = events.filter(event => event.type === 'error').length;
      video.error = { code };
      video.dispatchEvent(new Event('error'));
      video.dispatchEvent(new Event('error'));
      assert.equal(events.filter(event => event.type === 'error').length, count + 1, 'a decoder reports only one failure');
      assert.equal(events.at(-1).type, 'error');
      assert.equal(events.at(-1).initialLoad === true, expectedInitialLoad);
    };
    reportFailure(4, true);
    const retry = { ...common, generation: 'new-video', kind: 'video' };
    await publish(view({ ...retry, status: 'paused' }));
    await publish(view(retry));
    reportFailure(3, false);
    await publish(view({ ...common, generation: 'already-started' }));
    video.dispatchEvent(new Event('playing'));
    reportFailure(3, false); // The decoder may have reset currentTime to zero.
    await publish(view({ ...common, generation: 'already-played' }));
    video.played = { length: 1 };
    reportFailure(3, false);
    await publish(view({ ...common, generation: 'manual-seek' }));
    video.dispatchEvent(new Event('seeking'));
    reportFailure(3, false);
    await publish(view({ ...common, generation: 'paused-restore', status: 'paused' }));
    reportFailure(3, false);
    await publish(view(null));
  } finally {
    if (publish) await publish(view(null));
    for (const [name, original] of originals) { if (original) Object.defineProperty(globalThis, name, original); else Reflect.deleteProperty(globalThis, name); }
  }
});
