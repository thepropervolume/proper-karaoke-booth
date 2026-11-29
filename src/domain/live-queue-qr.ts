import QRCode from 'qrcode';
import type { BoothTheme } from './booth-workspace-settings';

// A light surface and four clear modules keep the display and copied code readable.
const QUIET_ZONE = 4;
const PAPER = '#FFFFF3';
// Day uses the TPV mark's dark purple. Night uses the window's dark --bg token.
const INK: Record<BoothTheme, string> = { day: '#131457', night: '#090E18' };
type Tile = { x: number; y: number; width: number; height: number; radius: number; paper?: true };

function qrArt(url: string, theme: BoothTheme) {
  const modules = QRCode.create(url, { errorCorrectionLevel: 'M' }).modules;
  const size = modules.size;
  const finderPositions = [[0, 0], [size - 7, 0], [0, size - 7]];
  const tiles: Tile[] = [];
  const dataModule = (row: number, column: number) =>
    column < size && modules.get(row, column) &&
    !finderPositions.some(([x, y]) => column >= x && column < x + 7 && row >= y && row < y + 7);
  for (let row = 0; row < size; row++) {
    for (let column = 0; column < size; column++) {
      if (!dataModule(row, column)) continue;
      const start = column;
      while (dataModule(row, column + 1)) column++;
      tiles.push({ x: start + QUIET_ZONE, y: row + QUIET_ZONE, width: column - start + 1, height: 1, radius: .32 });
    }
  }
  for (const [left, top] of finderPositions) {
    const x = left + QUIET_ZONE;
    const y = top + QUIET_ZONE;
    tiles.push({ x, y, width: 7, height: 7, radius: .8 },
      { x: x + 1, y: y + 1, width: 5, height: 5, radius: .45, paper: true },
      { x: x + 2, y: y + 2, width: 3, height: 3, radius: .4 });
  }
  return { size: size + QUIET_ZONE * 2, tiles, ink: INK[theme] };
}

export function liveQueueQrSvg(url: string, theme: BoothTheme): string {
  const { size, tiles, ink } = qrArt(url, theme);
  const body = tiles.map(({ x, y, width, height, radius, paper }) =>
    `<rect x="${x}" y="${y}" width="${width}" height="${height}" rx="${radius}"${paper ? ` fill="${PAPER}"` : ''}/>`).join('');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}"><rect width="${size}" height="${size}" fill="${PAPER}"/><g fill="${ink}">${body}</g></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

/** Opaque BGRA suitable for the desktop clipboard's native image. */
export function liveQueueQrBitmap(url: string, theme: BoothTheme): { width: number; pixels: Uint8Array } {
  const { size, tiles, ink } = qrArt(url, theme);
  const scale = 8;
  const width = size * scale;
  const pixels = new Uint8Array(width * width * 4);
  const color = (hex: string) => [parseInt(hex.slice(5, 7), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(1, 3), 16), 255];
  const paper = color(PAPER), foreground = color(ink);
  for (let offset = 0; offset < pixels.length; offset += 4) pixels.set(paper, offset);
  for (const tile of tiles) {
    const fill = tile.paper ? paper : foreground;
    const radius = tile.radius * scale;
    const tileWidth = tile.width * scale, tileHeight = tile.height * scale;
    for (let y = 0; y < tileHeight; y++) {
      const dy = Math.max(radius - y - .5, y + .5 - (tileHeight - radius), 0);
      for (let x = 0; x < tileWidth; x++) {
        const dx = Math.max(radius - x - .5, x + .5 - (tileWidth - radius), 0);
        if (dx * dx + dy * dy > radius * radius) continue;
        const offset = ((tile.y * scale + y) * width + tile.x * scale + x) * 4;
        pixels.set(fill, offset);
      }
    }
  }
  return { width, pixels };
}
