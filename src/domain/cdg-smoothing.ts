import { CDG_HEIGHT, CDG_WIDTH } from './cdg';

export const CDG_SMOOTHING = ['none', 'smooth', 'xbr'] as const;
export type CdgSmoothing = typeof CDG_SMOOTHING[number];
export const isCdgSmoothing = (value: unknown): value is CdgSmoothing => CDG_SMOOTHING.includes(value as CdgSmoothing);

export const XBR_SCALE = 4;
/** The part of the enlarged picture that changed. */
export type SmoothedArea = { x: number; y: number; width: number; height: number };

const REACH = 2, STRIDE = CDG_WIDTH + REACH * 2, SUBPIXELS = XBR_SCALE * XBR_SCALE;
/** Two colors closer than this count as the same when looking for the end of an edge. */
const SIMILAR = 360;
const SHALLOW = 1, STEEP = 2;

/** Offsets of the neighbors used for each corner, named as they lie around the lower right one. */
const CORNERS = [0, 1, 2, 3].map(turns => {
  const turn = (x: number, y: number): [number, number] => { for (let i = 0; i < turns; i++) [x, y] = [-y, x]; return [x, y]; };
  const offset = (x: number, y: number) => { const [dx, dy] = turn(x, y); return dy * STRIDE + dx; };
  // How much of each output pixel lies beyond a 45° line, and beyond a shallower or steeper one.
  const cover = [0, SHALLOW, STEEP, SHALLOW | STEEP].map(lines => Float32Array.from({ length: SUBPIXELS }, (_, i) => {
    const center = (index: number) => (index + 0.5) / XBR_SCALE - 0.5;
    let [x, y] = [center(i % XBR_SCALE), center(Math.floor(i / XBR_SCALE))];
    for (let back = 0; back < turns; back++) [x, y] = [y, -x];
    x += 0.5; y += 0.5;
    const beyond = (distance: number, softness: number) => Math.min(1, Math.max(0, (distance + softness) / (2 * softness)));
    return Math.max(beyond(x + y - 1.5, 0.245), lines & SHALLOW ? beyond(x / 2 + y - 1, 0.193) : 0, lines & STEEP ? beyond(2 * x + y - 2, 0.385) : 0);
  }));
  return { cover, up: offset(0, -1), upRight: offset(1, -1), left: offset(-1, 0), right: offset(1, 0), downLeft: offset(-1, 1), down: offset(0, 1), downRight: offset(1, 1),
    right2: offset(2, 0), downRight2: offset(2, 1), down2: offset(0, 2), down2Right: offset(1, 2) };
});

/**
 * Enlarges a CDG picture four times with the xBR approach: where the pixels around a corner
 * form a slanted edge, the corner is cut along that edge. Straight strokes stay sharp.
 * Only the part of the picture that changed since the last call is calculated again.
 */
export class XbrScaler {
  private readonly source = new Uint32Array(CDG_WIDTH * CDG_HEIGHT);
  /** Color numbers, with the outermost pixels repeated around the picture. */
  private readonly indexed = new Uint16Array(STRIDE * (CDG_HEIGHT + REACH * 2));
  private readonly block = new Float32Array(SUBPIXELS * 4);
  private colors: number[] = [];
  private distances = new Float32Array(0);
  private started = false;

  /** `input` and `output` hold RGBA pixels. Returns null if nothing changed. */
  scale(input: Uint8ClampedArray, output: Uint8ClampedArray): SmoothedArea | null {
    const { source } = this, next = new Uint32Array(input.buffer, input.byteOffset, source.length);
    let left = CDG_WIDTH, right = -1, top = CDG_HEIGHT, bottom = -1;
    if (!this.started) { left = top = 0; right = CDG_WIDTH - 1; bottom = CDG_HEIGHT - 1; }
    else for (let y = 0, i = 0; y < CDG_HEIGHT; y++) for (let x = 0; x < CDG_WIDTH; x++, i++) if (next[i] !== source[i]) {
      if (x < left) left = x; if (x > right) right = x;
      if (y < top) top = y; bottom = y;
    }
    if (right < 0) return null;
    this.started = true;
    source.set(next);
    this.index();
    // A pixel's shape depends on neighbors up to two pixels away.
    left = Math.max(0, left - REACH); right = Math.min(CDG_WIDTH - 1, right + REACH);
    top = Math.max(0, top - REACH); bottom = Math.min(CDG_HEIGHT - 1, bottom + REACH);
    const pixels = new Uint32Array(output.buffer, output.byteOffset, source.length * SUBPIXELS);
    for (let y = top; y <= bottom; y++) for (let x = left; x <= right; x++) this.pixel(x, y, pixels, output);
    return { x: left * XBR_SCALE, y: top * XBR_SCALE, width: (right - left + 1) * XBR_SCALE, height: (bottom - top + 1) * XBR_SCALE };
  }

  private index(): void {
    const { source, indexed } = this, numbers = new Map<number, number>(), bytes = new Uint8Array(4), word = new Uint32Array(bytes.buffer);
    const colors: number[] = [];
    let last = -1, lastNumber = 0;
    for (let y = 0; y < CDG_HEIGHT; y++) {
      const row = (y + REACH) * STRIDE + REACH;
      for (let x = 0; x < CDG_WIDTH; x++) {
        const color = source[y * CDG_WIDTH + x];
        if (color !== last) {
          last = color; word[0] = color;
          // Every fully transparent pixel shows the same backdrop, whatever its color.
          const key = bytes[3] ? color : 0;
          let number = numbers.get(key);
          if (number === undefined) {
            // Sixteen CD+G palette entries plus one transparent border.
            // Bound the quadratic distance table even for a malformed frame.
            if (numbers.size >= 17) throw new RangeError('Invalid CD+G palette size.');
            numbers.set(key, number = numbers.size);
            colors.push(...(bytes[3] ? bytes : [0, 0, 0, 0]));
          }
          lastNumber = number;
        }
        indexed[row + x] = lastNumber;
      }
      indexed.fill(indexed[row], row - REACH, row);
      indexed.fill(indexed[row + CDG_WIDTH - 1], row + CDG_WIDTH, row + CDG_WIDTH + REACH);
    }
    for (let i = 0; i < REACH; i++) {
      indexed.copyWithin(i * STRIDE, REACH * STRIDE, (REACH + 1) * STRIDE);
      indexed.copyWithin((CDG_HEIGHT + REACH + i) * STRIDE, (CDG_HEIGHT + REACH - 1) * STRIDE, (CDG_HEIGHT + REACH) * STRIDE);
    }
    this.colors = colors;
    // Brightness matters most to the eye, so it decides which pixels belong together.
    const count = numbers.size, distances = this.distances = new Float32Array(count * count);
    for (let a = 0; a < count; a++) for (let b = 0; b < a; b++) {
      const [red, green, blue, alpha] = [0, 1, 2, 3].map(i => colors[a * 4 + i] - colors[b * 4 + i]);
      distances[a * count + b] = distances[b * count + a] = 48 * Math.abs(0.299 * red + 0.587 * green + 0.114 * blue) +
        7 * Math.abs(-0.169 * red - 0.331 * green + 0.5 * blue) + 6 * Math.abs(0.5 * red - 0.419 * green - 0.081 * blue) + 48 * Math.abs(alpha);
    }
  }

  private pixel(x: number, y: number, pixels: Uint32Array, output: Uint8ClampedArray): void {
    const { indexed, distances, colors, block } = this, count = colors.length / 4;
    const at = (y + REACH) * STRIDE + x + REACH, own = indexed[at];
    const start = (y * CDG_WIDTH * XBR_SCALE + x) * XBR_SCALE, line = CDG_WIDTH * XBR_SCALE;
    let blended = false;
    for (const corner of CORNERS) {
      const right = indexed[at + corner.right], down = indexed[at + corner.down];
      if (right === own || down === own) continue;
      const up = indexed[at + corner.up], left = indexed[at + corner.left], upRight = indexed[at + corner.upRight];
      const downLeft = indexed[at + corner.downLeft], downRight = indexed[at + corner.downRight];
      const right2 = indexed[at + corner.right2], downRight2 = indexed[at + corner.downRight2];
      const down2 = indexed[at + corner.down2], down2Right = indexed[at + corner.down2Right];
      const across = distances[own * count + upRight] + distances[own * count + downLeft] + distances[downRight * count + right2] +
        distances[downRight * count + down2] + 4 * distances[down * count + right];
      const along = distances[down * count + left] + distances[down * count + down2Right] + distances[right * count + downRight2] +
        distances[right * count + up] + 4 * distances[own * count + downRight];
      if (across >= along) continue;
      const same = (a: number, b: number) => distances[a * count + b] < SIMILAR;
      if (!(!same(right, up) && !same(right, upRight) || !same(down, left) && !same(down, downLeft) ||
        same(own, downRight) && (!same(right, right2) && !same(right, downRight2) || !same(down, down2) && !same(down, down2Right)) ||
        same(own, downLeft) || same(own, upRight))) continue;
      const shallow = distances[right * count + downLeft], steep = distances[down * count + upRight];
      const cover = corner.cover[(2 * shallow <= steep && own !== downLeft && left !== downLeft ? SHALLOW : 0) |
        (shallow >= 2 * steep && own !== upRight && up !== upRight ? STEEP : 0)];
      if (!blended) {
        blended = true;
        for (let i = 0; i < SUBPIXELS; i++) this.blend(i, own, 1);
      }
      const color = distances[own * count + right] <= distances[own * count + down] ? right : down;
      for (let i = 0; i < SUBPIXELS; i++) if (cover[i]) this.blend(i, color, cover[i]);
    }
    if (!blended) {
      const color = this.source[y * CDG_WIDTH + x];
      for (let row = 0; row < XBR_SCALE; row++) pixels.fill(color, start + row * line, start + row * line + XBR_SCALE);
      return;
    }
    for (let i = 0; i < SUBPIXELS; i++) {
      const out = (start + Math.floor(i / XBR_SCALE) * line + i % XBR_SCALE) * 4, alpha = block[i * 4 + 3];
      for (let channel = 0; channel < 3; channel++) output[out + channel] = alpha ? block[i * 4 + channel] / alpha * 255 : 0;
      output[out + 3] = alpha;
    }
  }

  /** Colors are mixed by their opacity, so a transparent neighbor leaves no dark fringe. */
  private blend(subpixel: number, color: number, amount: number): void {
    const { block, colors } = this, at = subpixel * 4, from = color * 4, alpha = colors[from + 3];
    for (let channel = 0; channel < 3; channel++) block[at + channel] = block[at + channel] * (1 - amount) + colors[from + channel] * alpha / 255 * amount;
    block[at + 3] = block[at + 3] * (1 - amount) + alpha * amount;
  }
}
