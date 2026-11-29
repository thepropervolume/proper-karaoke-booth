import { test } from 'node:test';
import assert from 'node:assert/strict';
import QRCode from 'qrcode';
import { resolveBoothTheme } from '../../src/domain/booth-workspace-settings';
import { liveQueueQrBitmap, liveQueueQrSvg } from '../../src/domain/live-queue-qr';

test('rounded Live Queue art preserves the exact code and clear borders at module centers', () => {
  const sample = 'https://queue.thepropervolume.com/preview-stage';
  const matrix = QRCode.create(sample, { errorCorrectionLevel: 'M' }).modules;
  for (const [theme, inkHex, inkBgra] of [['day', '#131457', [87, 20, 19, 255]], ['night', '#090E18', [24, 14, 9, 255]]] as const) {
    const { width, pixels } = liveQueueQrBitmap(sample, theme);
    const scale = width / (matrix.size + 8);
    const color = (x: number, y: number) => {
      const offset = ((y * scale + Math.floor(scale / 2)) * width + x * scale + Math.floor(scale / 2)) * 4;
      return Array.from(pixels.subarray(offset, offset + 4));
    };
    const paper = [243, 255, 255, 255];
    const ink = color(4, 4);
    assert.deepEqual(ink, inkBgra);
    for (let y = 0; y < matrix.size + 8; y++) {
      for (let x = 0; x < matrix.size + 8; x++) {
        const inside = x >= 4 && x < matrix.size + 4 && y >= 4 && y < matrix.size + 4;
        assert.deepEqual(color(x, y), inside && matrix.get(y - 4, x - 4) ? ink : paper);
      }
    }
    const svg = decodeURIComponent(liveQueueQrSvg(sample, theme).slice('data:image/svg+xml,'.length));
    assert.ok(svg.includes(`fill="${inkHex}"`));
    assert.match(svg, /fill="#FFFFF3"/);
    assert.match(svg, /rx="0.8"/);
  }
});

test('Live Queue follows an explicit theme or the system preference', () => {
  assert.equal(resolveBoothTheme('day', true), 'day');
  assert.equal(resolveBoothTheme('night', false), 'night');
  assert.equal(resolveBoothTheme('system', true), 'night');
  assert.equal(resolveBoothTheme('system', false), 'day');
});
