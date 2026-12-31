import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CDG_HEIGHT, CDG_WIDTH } from '../../src/domain/cdg';
import { XBR_SCALE, XbrScaler } from '../../src/domain/cdg-smoothing';
import { DEFAULT_SETTINGS, parseSettings } from '../../src/domain/settings';

const WHITE = [255, 255, 255, 255], BLACK = [0, 0, 0, 255], CLEAR = [0, 0, 160, 0];
const picture = (color: (x: number, y: number) => number[]) => {
  const pixels = new Uint8ClampedArray(CDG_WIDTH * CDG_HEIGHT * 4);
  for (let y = 0; y < CDG_HEIGHT; y++) for (let x = 0; x < CDG_WIDTH; x++) pixels.set(color(x, y), (y * CDG_WIDTH + x) * 4);
  return pixels;
};
const enlarged = () => new Uint8ClampedArray(CDG_WIDTH * CDG_HEIGHT * XBR_SCALE * XBR_SCALE * 4);
const scale = (input: Uint8ClampedArray) => { const output = enlarged(); new XbrScaler().scale(input, output); return output; };
const at = (image: Uint8ClampedArray, x: number, y: number) => [...image.subarray((y * CDG_WIDTH * XBR_SCALE + x) * 4, (y * CDG_WIDTH * XBR_SCALE + x) * 4 + 4)];

test('straight strokes and square corners keep their exact pixels', () => {
  const box = (x: number, y: number) => x >= 20 && x < 40 && y >= 30 && y < 34 ? WHITE : BLACK;
  const output = scale(picture(box));
  for (let y = 0; y < CDG_HEIGHT * XBR_SCALE; y++) for (let x = 0; x < CDG_WIDTH * XBR_SCALE; x++)
    if (at(output, x, y)[0] !== box(Math.floor(x / XBR_SCALE), Math.floor(y / XBR_SCALE))[0]) assert.fail(`changed at ${x},${y}`);
});

test('a diagonal staircase becomes a straight edge in every direction', () => {
  for (const [name, inside] of Object.entries({ falling: (x: number, y: number) => x > y, rising: (x: number, y: number) => x + y < 200 })) {
    const output = scale(picture((x, y) => inside(x, y) ? WHITE : BLACK));
    // Along the staircase, the white part of each row must move by one output pixel at a time.
    const widths = Array.from({ length: 200 }, (_, row) => { let sum = 0; for (let x = 0; x < CDG_WIDTH * XBR_SCALE; x++) sum += at(output, x, 200 + row)[0]; return sum / 255; });
    for (let i = 1; i < widths.length; i++) assert.ok(Math.abs(Math.abs(widths[i] - widths[i - 1]) - 1) < 0.5, `${name}: row ${i} moved ${widths[i] - widths[i - 1]}`);
  }
});

test('edges against the backdrop fade out without a dark or colored fringe', () => {
  const output = scale(picture((x, y) => x > y ? WHITE : CLEAR));
  let partial = 0;
  for (let i = 0; i < output.length; i += 4) {
    if (output[i + 3] > 0 && output[i + 3] < 255) partial++;
    if (output[i + 3]) assert.ok(output[i] > 250 && output[i + 1] > 250 && output[i + 2] > 250, 'the hidden background color leaked');
  }
  assert.ok(partial > 100);
});

test('updating the changed part gives the same picture as starting over', () => {
  let seed = 3;
  const random = (limit: number) => (seed = seed * 1103515245 + 12345 & 0x7fffffff) % limit;
  const palette = Array.from({ length: 16 }, (_, i) => i ? [random(16) * 17, random(16) * 17, random(16) * 17, 255] : CLEAR);
  const input = picture(() => palette[random(16)]), scaler = new XbrScaler(), output = enlarged();
  assert.deepEqual(scaler.scale(input, output), { x: 0, y: 0, width: CDG_WIDTH * XBR_SCALE, height: CDG_HEIGHT * XBR_SCALE });
  assert.equal(scaler.scale(input, output), null, 'an unchanged picture needs no work');
  for (const [column, row] of [[0, 0], [49, 17], [20, 9]]) {
    const before = output.slice();
    for (let y = 0; y < 12; y++) for (let x = 0; x < 6; x++) input.set(palette[random(16)], ((row * 12 + y) * CDG_WIDTH + column * 6 + x) * 4);
    const area = scaler.scale(input, output)!;
    assert.ok(area.width <= 10 * XBR_SCALE && area.height <= 16 * XBR_SCALE);
    assert.deepEqual(output, scale(input));
    // The display copies only this area to the screen, so nothing outside it may differ.
    for (let i = 0; i < output.length; i += 4) {
      const x = i / 4 % (CDG_WIDTH * XBR_SCALE), y = Math.floor(i / 4 / (CDG_WIDTH * XBR_SCALE));
      if ((x < area.x || x >= area.x + area.width || y < area.y || y >= area.y + area.height) && output[i] !== before[i]) assert.fail(`changed outside the area at ${x},${y}`);
    }
  }
});

test('CD+G smoothing defaults to Smooth and accepts only the offered choices', () => {
  assert.equal(DEFAULT_SETTINGS.cdgSmoothing, 'smooth');
  assert.equal(parseSettings({ lyricBackdrop: 'none' }).cdgSmoothing, 'smooth', 'settings saved by an earlier version');
  for (const choice of ['none', 'smooth', 'xbr']) assert.equal(parseSettings({ cdgSmoothing: choice }).cdgSmoothing, choice);
  for (const choice of ['', 'browser', true, null]) assert.throws(() => parseSettings({ cdgSmoothing: choice }), /CD\+G smoothing/);
});

test('the scaler accepts all sixteen colors plus a clear border and bounds invalid frames', () => {
  const frame = picture((x, y) => y === 0 ? CLEAR : [x % 16 * 17, 0, 0, 255]);
  assert.doesNotThrow(() => scale(frame));
  frame.set([1, 1, 1, 255], 0);
  assert.throws(() => scale(frame), /palette size/);
});
