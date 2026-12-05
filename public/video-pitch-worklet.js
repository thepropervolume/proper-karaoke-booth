/* global AudioWorkletProcessor, registerProcessor, sampleRate */
class VideoPitchProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [{ name: 'semitones', defaultValue: 0, minValue: -6, maxValue: 6, automationRate: 'k-rate' }];
  }

  constructor() {
    super();
    // Two overlapping delay taps move at the requested pitch ratio. A raised
    // cosine crossfade hides their wraps while the video timeline stays intact.
    this.span = Math.round(sampleRate * 0.04);
    this.minimum = Math.round(sampleRate * 0.004);
    this.capacity = this.span + this.minimum + 3;
    this.history = [new Float32Array(this.capacity), new Float32Array(this.capacity)];
    this.write = 0;
    this.phase = 0;
    this.port.onmessage = () => this.history.forEach(channel => channel.fill(0));
  }

  tap(history, delay) {
    const position = this.write + this.capacity - delay;
    const before = Math.floor(position);
    const left = history[before % this.capacity];
    return left + (history[(before + 1) % this.capacity] - left) * (position - before);
  }

  process(inputs, outputs, parameters) {
    const input = inputs[0], output = outputs[0];
    if (!output.length) return true;
    const semitones = parameters.semitones[0];
    const delta = (1 - 2 ** (semitones / 12)) / this.span;
    for (let i = 0; i < output[0].length; i++) {
      const a = this.phase;
      const b = (a + 0.5) % 1;
      const fade = 0.5 - 0.5 * Math.cos(a * Math.PI * 2);
      for (let c = 0; c < output.length; c++) {
        const sample = input[c]?.[i] ?? 0;
        const history = this.history[c];
        history[this.write] = sample;
        output[c][i] = semitones === 0 ? sample :
          this.tap(history, this.minimum + a * this.span) * fade +
          this.tap(history, this.minimum + b * this.span) * (1 - fade);
      }
      if (++this.write === this.capacity) this.write = 0;
      this.phase += delta;
      if (this.phase < 0) this.phase += 1;
      else if (this.phase >= 1) this.phase -= 1;
    }
    return true;
  }
}
registerProcessor('karabooth-video-pitch', VideoPitchProcessor);
