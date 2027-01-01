import assert from 'node:assert/strict';
import { test } from 'node:test';
import { tpvKitTiming } from '../../src/domain/tpvkit-timing';
import { karaFunLyricFrame } from '../../src/display/karafun-lyrics';
import type { TpvKitLyricLine } from '../../src/main/tpvkit';

const lyric = (id: string, text: string, startSeconds: number, endSeconds: number, words: TpvKitLyricLine['words'] = [], singer?: 1 | 2 | 3 | 4): TpvKitLyricLine =>
  ({ id, text, startSeconds, endSeconds, words, singer });

test('portable kit uses the authored word boundaries, whitespace, singer colors and canvas style', () => {
  const value = tpvKitTiming({
    durationSeconds: 16, lyrics: [
      lyric('first', 'Hel lo!', 3, 6, [{ text: 'Hel ', startSeconds: 3, endSeconds: 4 }, { text: 'lo!', startSeconds: 4, endSeconds: 6 }]),
      lyric('second', 'Second singer', 4, 8, [{ text: 'Second', startSeconds: 4, endSeconds: 6 }, { text: 'singer', startSeconds: 6, endSeconds: 8 }], 2),
    ],
    manifest: { lyricStyle: { allCaps: true, font: 'serif', fontSize: 104, leading: 175, textColor: '#fffafa', outlineColor: '#120033',
      backgroundColor: '#200210', highlightColor: '#ff9911', singerColors: [{ color: '#fef122' }, { color: '#4499ef', upcomingColor: '#eaedff' }] },
      singers: [{ name: 'One', color: '#102030' }, { name: 'Two', color: '#fefefe' }] },
  });
  const [first, second] = value.pages;
  assert.equal(first.startSeconds, 1);
  assert.deepEqual(first.lines[0].syllables.map(word => [word.text, word.startSeconds, word.endSeconds]), [['HEL ', 3, 4], ['LO!', 4, 6]]);
  assert.deepEqual(second.lines[0].syllables.map(word => [word.text, word.startSeconds, word.endSeconds]), [['SECOND', 4, 6], [' SINGER', 6, 8]]);
  assert.deepEqual([first.voice, first.activeColor, second.voice, second.activeColor, second.inactiveColor],
    ['One', '#fef122', 'Two', '#4499ef', '#eaedff']);
  assert.deepEqual(value.tpvkitStyle, { outlineColor: '#120033', backgroundColor: '#200210', fontFamily: 'Georgia, serif' });
  assert.equal(karaFunLyricFrame(value, 0).pages.length, 0);
  assert.equal(karaFunLyricFrame(value, 4.2).pages.length, 2);
  assert.equal(karaFunLyricFrame(value, 7).pages.length, 1);
  assert.equal(karaFunLyricFrame(value, 1.2).pages[0].page.id, first.id);
  assert.notEqual(first.lines[0].box!.y, second.lines[0].box!.y);
});

test('unmatched timed text falls back to current lyric without inventing timing or exposing presentation paths', () => {
  const value = tpvKitTiming({
    durationSeconds: 8,
    lyrics: [lyric('a', 'Edited words', 2, 5, [{ text: 'stale', startSeconds: 2, endSeconds: 3 }])],
    manifest: { lyricStyle: { font: 'custom', customFont: { family: 'Private font', path: 'fonts/secret.ttf' }, outlineColor: 'url(https://example.test/x)' } },
  });
  assert.deepEqual(value.pages[0].lines[0].syllables, [{ text: 'Edited words', startSeconds: 2, endSeconds: 5 }]);
  assert.equal(value.tpvkitStyle.outlineColor, '#101020');
  assert.equal(value.tpvkitStyle.fontFamily, 'Arial, sans-serif');
  assert.doesNotMatch(JSON.stringify(value), /https|Private font|secret\.ttf/);
  assert.equal(tpvKitTiming({ durationSeconds: 4, lyrics: [], manifest: {} }).pages.length, 0);
});

test('simultaneous duet cues use bounded independent rows and no visible rows overlap on a seek', () => {
  const lyrics = Array.from({ length: 8 }, (_, index) => lyric(String(index), 'Line ' + index, 3, 4));
  const value = tpvKitTiming({ durationSeconds: 10, lyrics, manifest: { lyricStyle: { linesPerScreen: 2, leading: 260, fontSize: 220 } } });
  const rows = karaFunLyricFrame(value, 3.5).pages.map(({ page }) => page.lines[0].box!).sort((a, b) => a.y - b.y);
  assert.equal(rows.length, 8);
  assert.ok(rows.every((row, index) => index === 0 || rows[index - 1].y + rows[index - 1].height <= row.y));
  assert.ok(rows[0].y > 0 && rows.at(-1)!.y + rows.at(-1)!.height < value.bounds.height);
  assert.throws(() => tpvKitTiming({ durationSeconds: 10, lyrics: [...lyrics, lyric('9', 'Ninth', 3, 4)], manifest: {} }), /simultaneous lyric lines/);
});

test('a Studio phrase fills four slots ahead and recycles them on the audio clock', () => {
  const lyrics = Array.from({ length: 9 }, (_, i) => lyric(String(i), 'Line ' + i, 3 + i * 3, 5 + i * 3));
  const timing = tpvKitTiming({ durationSeconds: 60, lyrics: [...lyrics, lyric('later', 'Later', 54, 57)], manifest: {} });
  const ids = (time: number) => karaFunLyricFrame(timing, time).pages.map(({ page }) => page.id);
  assert.deepEqual(ids(3), [0, 1, 2, 3]);
  assert.deepEqual(ids(8), [1, 2, 3, 4]);
  assert.deepEqual(ids(40), []);
  assert.deepEqual(ids(3), [0, 1, 2, 3]);
});
