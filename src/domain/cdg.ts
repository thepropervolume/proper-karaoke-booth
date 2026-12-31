export const CDG_WIDTH = 300, CDG_HEIGHT = 216;
export const CDG_PACKET_BYTES = 24, CDG_PACKETS_PER_SECOND = 300;
const BORDER_X = 6, BORDER_Y = 12;

/**
 * Draws CD+G packets into a palette-indexed screen. Every packet edits the
 * existing picture, so moving backwards replays the song from its first packet.
 */
export class CdgDecoder {
  private readonly pixels = new Uint8Array(CDG_WIDTH * CDG_HEIGHT);
  private readonly rgb = new Uint8Array(16 * 3);
  // Transparency is latched: a new table applies when the palette next loads.
  private readonly alpha = new Uint8Array(16).fill(255);
  private readonly pendingAlpha = new Uint8Array(16).fill(255);
  private background = 0;
  private border = 0;
  private offsetX = 0;
  private offsetY = 0;
  private next = 0;
  private changed = true;
  private readonly packets: number;

  /** A trailing partial packet, common in real rips, is ignored. */
  constructor(private readonly data: Uint8Array) { this.packets = Math.floor(data.length / CDG_PACKET_BYTES); }

  /** Advance to a position in the audio. Returns true if the picture changed. */
  seek(seconds: number): boolean {
    const target = Math.min(this.packets, Math.max(0, Math.floor((Number.isFinite(seconds) ? seconds : 0) * CDG_PACKETS_PER_SECOND + 1e-6)));
    if (target < this.next) this.reset();
    while (this.next < target) this.apply(this.next++ * CDG_PACKET_BYTES);
    const changed = this.changed;
    this.changed = false;
    return changed;
  }

  /** Edge contrast is only safe for binary alpha. Ignore the background
   * because paint always clears it when a backdrop is present. */
  get hasTranslucentInk(): boolean {
    return this.alpha.some((alpha, index) => index !== this.background && alpha > 0 && alpha < 255);
  }

  /** With a backdrop, the background color, border and transparent colors reveal it. */
  paint(output: Uint8ClampedArray, backdrop: boolean): void {
    const colors = new Uint8Array(16 * 4);
    for (let i = 0; i < 16; i++) {
      colors.set(this.rgb.subarray(i * 3, i * 3 + 3), i * 4);
      colors[i * 4 + 3] = !backdrop ? 255 : i === this.background ? 0 : this.alpha[i];
    }
    let out = 0;
    for (let y = 0; y < CDG_HEIGHT; y++) {
      for (let x = 0; x < CDG_WIDTH; x++, out += 4) {
        const edge = x < BORDER_X || x >= CDG_WIDTH - BORDER_X || y < BORDER_Y || y >= CDG_HEIGHT - BORDER_Y;
        const color = (edge ? this.border : this.pixels[(y + this.offsetY) * CDG_WIDTH + x + this.offsetX]) * 4;
        output[out] = colors[color];
        output[out + 1] = colors[color + 1];
        output[out + 2] = colors[color + 2];
        output[out + 3] = edge && backdrop ? 0 : colors[color + 3];
      }
    }
  }

  private reset(): void {
    this.pixels.fill(0); this.rgb.fill(0); this.alpha.fill(255); this.pendingAlpha.fill(255);
    this.background = this.border = this.offsetX = this.offsetY = this.next = 0;
    this.changed = true;
  }

  private apply(at: number): void {
    const { data } = this;
    if ((data[at] & 63) !== 9) return;
    const value = (index: number) => data[at + 4 + index] & 63;
    const instruction = data[at + 1] & 63;
    switch (instruction) {
      case 1: // Memory preset. Repeats exist only for error recovery on discs.
        if (value(1) & 15) return;
        this.background = this.border = value(0) & 15;
        this.pixels.fill(this.background);
        break;
      case 2: this.border = value(0) & 15; break;
      case 6: case 38: this.tile(at, instruction === 38); break;
      case 20: case 24: this.scroll(value(0) & 15, value(1), value(2), instruction === 24); break;
      case 28:
        for (let i = 0; i < 16; i++) this.pendingAlpha[i] = 255 - (value(i) << 2);
        return;
      case 30: case 31: {
        const first = instruction === 30 ? 0 : 8;
        for (let i = 0; i < 8; i++) {
          const color = value(i * 2) << 6 | value(i * 2 + 1);
          this.rgb.set([(color >> 8 & 15) * 17, (color >> 4 & 15) * 17, (color & 15) * 17], (first + i) * 3);
          this.alpha[first + i] = this.pendingAlpha[first + i];
        }
        break;
      }
      default: return;
    }
    this.changed = true;
  }

  private tile(at: number, xor: boolean): void {
    const { data, pixels } = this;
    const row = data[at + 6] & 31, column = data[at + 7] & 63;
    if (row >= CDG_HEIGHT / 12 || column >= CDG_WIDTH / 6) return;
    const off = data[at + 4] & 15, on = data[at + 5] & 15;
    for (let y = 0; y < 12; y++) {
      const bits = data[at + 8 + y];
      let pixel = (row * 12 + y) * CDG_WIDTH + column * 6;
      for (let mask = 32; mask; mask >>= 1, pixel++) {
        const color = bits & mask ? on : off;
        pixels[pixel] = xor ? pixels[pixel] ^ color : color;
      }
    }
  }

  private scroll(color: number, horizontal: number, vertical: number, copy: boolean): void {
    // Fine offsets move the visible window. Commands move the stored picture one tile.
    this.offsetX = Math.min(horizontal & 7, BORDER_X - 1);
    this.offsetY = Math.min(vertical & 15, BORDER_Y - 1);
    const direction = (value: number) => (value >> 4 & 3) === 1 ? 1 : (value >> 4 & 3) === 2 ? -1 : 0;
    const dx = direction(horizontal) * 6, dy = direction(vertical) * 12;
    if (!dx && !dy) return;
    const before = this.pixels.slice();
    for (let y = 0; y < CDG_HEIGHT; y++) for (let x = 0; x < CDG_WIDTH; x++) {
      const fromX = x - dx, fromY = y - dy;
      const inside = fromX >= 0 && fromX < CDG_WIDTH && fromY >= 0 && fromY < CDG_HEIGHT;
      this.pixels[y * CDG_WIDTH + x] = inside ? before[fromY * CDG_WIDTH + fromX]
        : copy ? before[(fromY + CDG_HEIGHT) % CDG_HEIGHT * CDG_WIDTH + (fromX + CDG_WIDTH) % CDG_WIDTH] : color;
    }
  }
}
