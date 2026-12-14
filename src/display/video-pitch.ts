import { isSystemOutput } from './audio-output';

type OutputContext = AudioContext & { setSinkId?: (id: string) => Promise<void> };

async function selectSink(context: OutputContext, id: string): Promise<void> {
  if (context.setSinkId) await context.setSinkId(id);
  else if (id) throw new Error('This platform cannot select a Web Audio output.');
}

export class VideoPitch {
  private graph?: { context: OutputContext; node: AudioWorkletNode; gate: GainNode };
  private closed = false;

  constructor(private readonly video: HTMLVideoElement) {}

  async apply(semitones: number, outputId: string, stillCurrent: () => boolean): Promise<boolean> {
    if (this.closed || typeof AudioContext === 'undefined' || typeof AudioWorkletNode === 'undefined') return false;
    if (!this.graph && semitones === 0) return typeof AudioContext.prototype.createMediaElementSource === 'function';
    if (!this.graph) {
      const context: OutputContext = new AudioContext();
      try {
        await context.audioWorklet.addModule(new URL('../../video-pitch-worklet.js', document.baseURI).href);
        const preferred = isSystemOutput(outputId) ? '' : outputId;
        try { await selectSink(context, preferred); }
        catch (error) {
          if (!preferred) throw error;
          await selectSink(context, '');
        }
        await context.resume();
        if (this.closed || !stillCurrent()) { void context.close().catch(() => {}); return false; }
        const node = new AudioWorkletNode(context, 'karabooth-video-pitch', {
          outputChannelCount: [2], channelCount: 2, channelCountMode: 'explicit',
          parameterData: { semitones },
        });
        const gate = context.createGain();
        gate.gain.value = Number(!this.video.muted);
        node.connect(gate).connect(context.destination);
        context.createMediaElementSource(this.video).connect(node);
        this.graph = { context, node, gate };
      } catch {
        void context.close().catch(() => {});
        return false;
      }
    } else {
      const parameter = this.graph.node.parameters.get('semitones');
      if (!parameter) return false;
      parameter.value = semitones;
    }
    return true;
  }

  mute(muted: boolean): void {
    if (this.graph) this.graph.gate.gain.value = Number(!muted);
  }

  setSinkId(id: string): Promise<void> {
    return this.graph ? selectSink(this.graph.context, id) : Promise.resolve();
  }

  clear(): void { this.graph?.node.port.postMessage('clear'); }

  dispose(): void {
    this.closed = true;
    if (!this.graph) return;
    this.mute(true);
    void this.graph.context.close().catch(() => {});
    this.graph = undefined;
  }
}
