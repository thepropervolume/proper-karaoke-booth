import type { TpvKitMetadata, TpvKitLyricLine } from '../main/tpvkit';

import type { KaraFunTiming, KaraFunPage, KaraFunSyllable } from './karafun-kit-timing';

export type TpvKitLyricStyle = { outlineColor: string; backgroundColor: string; fontFamily: string };
export type TpvKitTiming = KaraFunTiming & { tpvkitStyle: TpvKitLyricStyle };

const bounds = { x: 0, y: 0, width: 1920, height: 1080 };
const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
const numeric = (value: unknown, fallback: number, min: number, max: number) =>
  typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;
const color = (value: unknown): string | undefined =>
  typeof value === 'string' && /^#[0-9a-f]{6}(?:[0-9a-f]{2})?$/i.test(value) ? value.toLowerCase() : undefined;
const array = (value: unknown): readonly unknown[] => Array.isArray(value) ? value : [];

function lineSyllables(line: TpvKitLyricLine, start: number, end: number, allCaps: boolean): KaraFunSyllable[] {
  const words: KaraFunSyllable[] = [];
  let textOffset = 0, time = start;
  // Studio normally stores the entire display text in its timed tokens, including
  // whitespace. Also accept imported word cues that omit the separating spaces.
  for (const word of line.words) {
    if (!word.text) continue;
    const found = line.text.indexOf(word.text, textOffset);
    if (found < 0 || line.text.slice(textOffset, found).trim()) break;
    const startSeconds = Math.min(end, Math.max(time, word.startSeconds));
    time = Math.min(end, Math.max(startSeconds, word.endSeconds));
    words.push({ text: line.text.slice(textOffset, found) + word.text, startSeconds, endSeconds: time });
    textOffset = found + word.text.length;
  }
  const remaining = line.text.slice(textOffset);
  // Divergent editable/timed text has no authoritative token mapping. Use its
  // real line boundaries instead of displaying stale lyrics or invented cues.
  const syllables = !words.length || remaining.trim()
    ? [{ text: line.text, startSeconds: start, endSeconds: end }]
    : words;
  if (syllables === words) words[words.length - 1].text += remaining;
  return allCaps ? syllables.map(word => ({ ...word, text: word.text.toUpperCase() })) : syllables;
}

function singerColors(slot: number, style: Record<string, unknown>, singers: readonly unknown[], multiple: boolean) {
  const colors = Array.isArray(style.singerColors) ? style.singerColors : null;
  const singer = record(singers[slot - 1]), appearance = record(colors?.[slot - 1]);
  const storedColor = (index: number) => color(record(colors ? colors[index] : singers[index]).color);
  const primary = storedColor(0) ?? color(style.highlightColor) ?? '#d5167a';
  const defaults = ['#0eb7ff', '#ff9d32', '#9b72ff', '#5ed182'].filter(value => value !== primary.slice(0, 7));
  const activeColor = storedColor(slot - 1) ?? (slot === 1 ? primary : defaults[slot - 2]);
  const textColor = color(style.textColor) ?? '#ffffff';
  const inactiveColor = color(appearance.upcomingColor) ?? (multiple ? '#' + [1, 3, 5].map(offset => {
    const text = Number.parseInt(textColor.slice(offset, offset + 2), 16);
    const voice = Number.parseInt(activeColor.slice(offset, offset + 2), 16);
    return Math.round(text * .45 + voice * .55).toString(16).padStart(2, '0');
  }).join('') + textColor.slice(7) : textColor);
  return { activeColor, inactiveColor, voice: typeof singer.name === 'string' ? singer.name.slice(0, 120) : null };
}

/** Project the validated Studio cues onto the existing shared audio-clock canvas. */
export function tpvKitTiming(metadata: Pick<TpvKitMetadata, 'durationSeconds' | 'lyrics' | 'manifest'>): TpvKitTiming {
  const { durationSeconds, lyrics, manifest } = metadata;
  const style = record(manifest.lyricStyle), singers = array(manifest.singers);
  const requestedRows = Math.round(numeric(style.linesPerScreen, 4, 2, 6));
  const multiple = singers.length > 1 || lyrics.some(line => (line.singer ?? 1) > 1);
  const cues = lyrics.filter(line => line.text.trim() && line.startSeconds < durationSeconds).map(line => ({
    line, start: Math.max(0, line.startSeconds), end: Math.min(durationSeconds, Math.max(line.startSeconds + .1, line.endSeconds)),
  })).sort((first, second) => first.start - second.start);

  const rowEnds = Array<number>(requestedRows).fill(0);
  let nextRow = 0;
  const placements = cues.map(({ line, start, end }, index) => {
    let row = -1;
    for (let offset = 0; offset < rowEnds.length; offset++) {
      const candidate = (nextRow + offset) % rowEnds.length;
      if (rowEnds[candidate] <= start) { row = candidate; break; }
    }
    if (row < 0) {
      // A duet can have simultaneous lines. Bound the presentation rather than
      // drawing several overlapping glyph runs in one row.
      if (rowEnds.length >= 8) throw new Error('The TPV Kit has too many simultaneous lyric lines.');
      row = rowEnds.length; rowEnds.push(0);
    }
    const visibleStart = Math.max(rowEnds[row], start - 2);
    rowEnds[row] = end;
    nextRow = (row + 1) % rowEnds.length;
    return { line, start, end, visibleStart, row, index };
  });

  const fontHeight = numeric(style.fontSize, 87, 24, 220) / .8;
  const maxArea = bounds.height * .76;
  const rowHeight = Math.min(numeric(style.leading, 160, 105, 260), maxArea / rowEnds.length);
  const boxHeight = Math.min(fontHeight, rowHeight * .9);
  const top = (bounds.height - rowHeight * rowEnds.length) / 2;
  const pages: KaraFunPage[] = placements.map(({ line, start, end, visibleStart, row, index }) => {
    const syllables = lineSyllables(line, start, end, style.allCaps === true);
    const slot = line.singer ?? 1, palette = singerColors(slot, style, singers, multiple);
    const box = { x: bounds.width * .065, y: top + row * rowHeight + (rowHeight - boxHeight) / 2, width: bounds.width * .87, height: boxHeight };
    const rightToLeft = /^[^\p{Letter}]*[\p{Script=Arabic}\p{Script=Hebrew}]/u.test(line.text);
    return {
      id: index, startSeconds: visibleStart, endSeconds: end,
      fadeIn: { startSeconds: visibleStart, durationSeconds: 0 }, fadeOut: { startSeconds: end, durationSeconds: 0 },
      trackId: slot, rightToLeft, ...palette,
      lines: [{ id: index, box, leadIn: null, syllables, words: syllables.map((word, id) => ({ id, syllables: [word] })) }],
    };
  });
  return {
    durationSeconds, bounds, rightToLeft: pages.some(page => page.rightToLeft), pages, countIns: [], tracks: [], files: [],
    tpvkitStyle: {
      outlineColor: color(style.outlineColor) ?? '#101020',
      backgroundColor: color(style.backgroundColor) ?? '#171226',
      fontFamily: style.font === 'serif' ? 'Georgia, serif' : style.font === 'mono' ? 'Consolas, monospace' : 'Arial, sans-serif',
    },
  };
}
