import assert from 'node:assert/strict';
import { test } from 'node:test';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CDG_HEIGHT, CDG_WIDTH, CdgDecoder } from '../../src/domain/cdg';

const packet = (instruction: number, payload: number[] = []) => {
  const data = new Uint8Array(24); data[0] = 9; data[1] = instruction; data.set(payload, 4); return data;
};
const song = (...packets: Uint8Array[]) => { const data = new Uint8Array(packets.length * 24); packets.forEach((item, i) => data.set(item, i * 24)); return data; };
const palette = (colors: number[]) => colors.flatMap(color => [color >> 6, color & 63]);
const at = (count: number) => count / 300;
const paint = (decoder: CdgDecoder, backdrop = false) => { const out = new Uint8ClampedArray(CDG_WIDTH * CDG_HEIGHT * 4); decoder.paint(out, backdrop); return out; };
const pixel = (image: Uint8ClampedArray, x: number, y: number) => [...image.subarray((y * CDG_WIDTH + x) * 4, (y * CDG_WIDTH + x) * 4 + 4)];
const solid = Array(12).fill(63);
const colors = palette([0x000, 0x000, 0xfff, 0xf00, 0x0f0, 0x00f, 0x000, 0x000]);

test('CDG drawing matches FFmpeg across tiles, XOR, palettes, presets and coarse scrolling', { skip: spawnSync('ffmpeg', ['-version'], { stdio: 'ignore' }).status !== 0 }, () => {
  let seed = 7;
  const random = (limit: number) => (seed = seed * 1103515245 + 12345 & 0x7fffffff) % limit;
  const packets = [packet(30, palette(Array.from({ length: 8 }, () => random(4096)))), packet(31, palette(Array.from({ length: 8 }, () => random(4096)))), packet(1, [3, 0])];
  while (packets.length < 3000) {
    const pick = random(100);
    if (pick < 90) packets.push(packet(pick < 60 ? 6 : 38, [random(16), random(16), random(18), random(50), ...Array.from({ length: 12 }, () => random(64))]));
    else if (pick < 94) packets.push(packet(random(2) ? 20 : 24, [random(16), random(3) << 4, random(3) << 4]));
    else if (pick < 96) packets.push(packet(30 + random(2), palette(Array.from({ length: 8 }, () => random(4096)))));
    else if (pick < 97) packets.push(packet(1, [random(16), random(2)]));
    else packets.push(new Uint8Array(24));
  }
  const data = song(...packets), dir = mkdtempSync(join(tmpdir(), 'cdg-reference-'));
  try {
    writeFileSync(join(dir, 'song.cdg'), data);
    const frames = [10, 299, 1000, 2047, 2990];
    const result = spawnSync('ffmpeg', ['-v', 'error', '-f', 'cdg', '-i', join(dir, 'song.cdg'), '-vf', `select='${frames.map(n => `eq(n,${n})`).join('+')}'`,
      '-fps_mode', 'passthrough', '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1'], { maxBuffer: 16 * 1024 * 1024 });
    assert.equal(result.status, 0, result.stderr.toString());
    assert.equal(result.stdout.length, frames.length * CDG_WIDTH * CDG_HEIGHT * 3);
    const decoder = new CdgDecoder(data);
    frames.forEach((frame, index) => {
      decoder.seek(at(frame + 1));
      const image = paint(decoder); let different = 0;
      for (let y = 12; y < CDG_HEIGHT - 12; y++) for (let x = 6; x < CDG_WIDTH - 6; x++) for (let c = 0; c < 3; c++)
        if (image[(y * CDG_WIDTH + x) * 4 + c] !== result.stdout[(index * CDG_WIDTH * CDG_HEIGHT + y * CDG_WIDTH + x) * 3 + c]) different++;
      assert.equal(different, 0, `frame ${frame}`);
    });
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('seeking in either direction gives the same picture as playing to that point', () => {
  const data = song(packet(30, colors), packet(1, [0, 0]), ...Array.from({ length: 40 }, (_, i) => packet(38, [1, 2, 2 + i % 10, 5 + i % 30, ...solid])));
  const played = new CdgDecoder(data), jumped = new CdgDecoder(data);
  for (let i = 0; i <= 20; i++) played.seek(at(i));
  jumped.seek(at(42)); jumped.seek(at(20));
  assert.deepEqual(paint(jumped), paint(played));
  assert.equal(jumped.seek(at(20)), false, 'an unchanged picture is not redrawn');
  jumped.seek(999); assert.equal(jumped.seek(NaN), true);
});

test('a backdrop shows through the background index and border but not through same-colored lyrics', () => {
  const transparent = Array(16).fill(0); transparent[2] = 63;
  const decoder = new CdgDecoder(song(packet(30, colors), packet(1, [0, 0]), packet(6, [0, 1, 5, 10, ...solid]), packet(6, [0, 2, 5, 20, ...solid]),
    packet(28, transparent), packet(30, colors)));
  decoder.seek(at(5));
  assert.deepEqual(pixel(paint(decoder), 150, 100), [0, 0, 0, 255], 'opaque without a backdrop');
  let image = paint(decoder, true);
  assert.equal(pixel(image, 150, 100)[3], 0); assert.equal(pixel(image, 1, 1)[3], 0);
  assert.deepEqual(pixel(image, 62, 62), [0, 0, 0, 255], 'black lyrics survive a black background');
  assert.deepEqual(pixel(image, 122, 62), [255, 255, 255, 255], 'transparency waits for the palette');
  decoder.seek(at(6)); image = paint(decoder, true);
  assert.equal(pixel(image, 122, 62)[3], 3);
});

test('only latched foreground transparency disables edge contrast, including after a seek', () => {
  const decoder = new CdgDecoder(song(packet(28, [48]), packet(30, colors), packet(1, [0, 0]),
    packet(6, [0, 2, 5, 20, ...solid]), packet(28, [0, 0, 48]), packet(30, colors),
    packet(28, [0]), packet(30, colors)));
  decoder.seek(at(5));
  assert.equal(decoder.hasTranslucentInk, false);
  decoder.seek(at(6));
  assert.equal(decoder.hasTranslucentInk, true);
  assert.equal(pixel(paint(decoder, true), 122, 62)[3], 63);
  decoder.seek(at(8));
  assert.equal(decoder.hasTranslucentInk, false);
  decoder.seek(at(6));
  assert.equal(decoder.hasTranslucentInk, true);
});

test('damaged data is tolerated: partial packets, unknown commands and tiles outside the screen', () => {
  const good = song(packet(30, colors), packet(1, [3, 0]), packet(6, [1, 2, 31, 63, ...solid]), packet(55), packet(20, [0, 7, 15]));
  const damaged = new Uint8Array(good.length + 10); damaged.set(good);
  const decoder = new CdgDecoder(damaged); decoder.seek(10);
  const image = paint(decoder);
  assert.deepEqual(pixel(image, 150, 100), [255, 0, 0, 255]);
  assert.equal(new CdgDecoder(new Uint8Array(5)).seek(1), true);
});
