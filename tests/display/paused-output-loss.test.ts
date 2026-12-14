import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { DEFAULT_SHORTCUTS } from '../../src/domain/shortcuts';

/** A devicechange models a changed default sink; this does not actuate real hardware. */
test('system audio follows the default route and explicit output changes preserve transport intent', async () => {
  const descriptors = new Map(['window', 'document', 'navigator', 'Audio'].map(name =>
    [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  const events: { type?: string; generation?: string; revision?: number; route?: string }[] = [];
  let publish: ((value: unknown) => Promise<void>) | undefined;
  let onDeviceChange: (() => Promise<void>) | undefined;
  let recoverOutput: ((value: unknown) => void) | undefined;
  let defaultSink = 'speaker-a';
  let pinnedAvailable = true, defaultAvailable = true, microphone = 'mic-a';
  let video: FakeMedia;

  class FakeMedia extends EventTarget {
    id = ''; src = ''; muted = false; volume = 1; paused = true; playsInline = false;
    currentTime = 0; duration = 60; seekable = { length: 0 }; sinkId = '';
    playCalls = 0; pauseCalls = 0;
    async setSinkId(id: string) {
      if (!id && !defaultAvailable) throw new Error('No system output');
      this.sinkId = id;
    }
    async play() { this.playCalls++; this.paused = false; }
    pause() { this.pauseCalls++; this.paused = true; }
    load() {}
    removeAttribute(name: string) { if (name === 'src') this.src = ''; }
    replaceWith(next: FakeMedia) { video = next; }
  }
  video = new FakeMedia();
  const waiting = { hidden: false }, caption = { textContent: '' }, next = { textContent: '' };
  const byId: Record<string, unknown> = { '#waiting': waiting, '#caption': caption, '#next': next };
  const fakeDocument = {
    body: { classList: { toggle() {} } },
    querySelector(selector: string) { return selector === '#video' ? video : byId[selector]; },
    querySelectorAll() { return []; },
    createElement(tag: string) { assert.equal(tag, 'video'); return new FakeMedia(); },
  };
  const fakeWindow = {
    addEventListener() {},
    tpvDisplay: {
      onSeek() {}, onBumperCommand() {}, ready() {}, shortcut() {}, bumperAck() {}, bumperEvent() {},
      onOutputRecovery(callback: (value: unknown) => void) { recoverOutput = callback; return () => {}; },
      event(value: (typeof events)[number]) { events.push(value); },
      subscribe(callback: (value: unknown) => Promise<void>) { publish = callback; return () => {}; },
    },
  };
  const fakeNavigator = { mediaDevices: {
    addEventListener(name: string, callback: () => Promise<void>) { if (name === 'devicechange') onDeviceChange = callback; },
    async enumerateDevices() {
      return [
        ...(defaultAvailable ? [{ kind: 'audiooutput', deviceId: 'default', groupId: defaultSink }] : []),
        ...(pinnedAvailable ? [{ kind: 'audiooutput', deviceId: 'mixer' }] : []),
        { kind: 'audioinput', deviceId: microphone },
      ];
    },
  } };
  for (const [name, value] of Object.entries({ window: fakeWindow, document: fakeDocument, navigator: fakeNavigator, Audio: FakeMedia })) {
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  }
  try {
    await import('../../src/display/index');
    assert.ok(publish, 'display registered its state subscriber');
    assert.ok(onDeviceChange, 'display registered a devicechange handler');
    const playback = { generation: 'g1', src: 'tpv-media://song', status: 'playing', singer: 'Singer', title: 'Song', position: 0, volume: .8, outputId: '' };
    const view = { playback, next: [], logo: null, shortcuts: DEFAULT_SHORTCUTS, bumperVolume: .5 };
    const notices = () => events.filter(event => event.type === 'audio-route').map(event => event.route);
    const faults = () => events.filter(event => event.type === 'output-error');
    await publish(view);
    const playing = video;
    playing.currentTime = 12;
    const before = [playing.playCalls, playing.pauseCalls];
    microphone = 'mic-b';
    await onDeviceChange();
    assert.deepEqual(notices(), [], 'microphone changes are irrelevant');
    defaultSink = 'speaker-b';
    await onDeviceChange();
    await onDeviceChange();
    assert.deepEqual(notices(), ['system'], 'duplicate device events emit one notice');
    assert.deepEqual([playing.playCalls, playing.pauseCalls], before);
    assert.equal(playing.sinkId, '');
    assert.equal(playing.currentTime, 12);

    await publish({ ...view, playback: { ...playback, status: 'paused' } });
    defaultSink = 'speaker-c';
    await onDeviceChange();
    assert.equal(playing.paused, true);
    assert.equal(playing.muted, true);
    await publish(view);
    assert.equal(playing.paused, false, 'ordinary Play is enough after a healthy route change');
    assert.equal(playing.currentTime, 12);
    assert.deepEqual(faults(), []);

    const pinned = { ...view, playback: { ...playback, generation: 'g2', outputId: 'mixer' } };
    await publish(pinned);
    const mixer = video;
    const pinnedTransport = [mixer.playCalls, mixer.pauseCalls];
    mixer.currentTime = 18;
    assert.equal(mixer.sinkId, 'mixer');
    defaultSink = 'speaker-d'; await onDeviceChange();
    assert.deepEqual(notices(), ['system', 'system'], 'healthy explicit output ignores default changes');
    pinnedAvailable = false;
    await onDeviceChange();
    assert.equal(mixer.sinkId, '');
    assert.equal(mixer.muted, false);
    assert.deepEqual([mixer.playCalls, mixer.pauseCalls, mixer.currentTime], [...pinnedTransport, 18]);
    pinnedAvailable = true;
    await onDeviceChange();
    assert.equal(mixer.sinkId, 'mixer', 'the saved output returns without a second preference change');
    assert.deepEqual(notices(), ['system', 'system', 'fallback', 'selected']);

    defaultAvailable = false; pinnedAvailable = false; await onDeviceChange();
    await onDeviceChange();
    assert.equal(mixer.paused, true);
    assert.equal(mixer.muted, true);
    assert.equal(faults().length, 1);
    assert.ok(recoverOutput, 'display registers its trusted recovery callback');
    const revision = faults()[0].revision;
    assert.ok(Number.isSafeInteger(revision));
    const paused = { ...pinned, playback: { ...pinned.playback, status: 'paused' } };
    await publish(paused);
    defaultAvailable = true;
    await onDeviceChange();
    recoverOutput({ generation: 'old-generation', revision });
    await publish(pinned);
    assert.equal(mixer.muted, true, 'a restored endpoint and stale authorization cannot resume a paused performance');
    recoverOutput({ generation: 'g2', revision });
    await publish(pinned);
    assert.equal(mixer.muted, false);
    assert.equal(mixer.paused, false);
    assert.equal(mixer.currentTime, 18);
    assert.equal(notices().at(-1), 'fallback');
  } finally {
    for (const [name, descriptor] of descriptors) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else Reflect.deleteProperty(globalThis, name);
    }
  }
});
