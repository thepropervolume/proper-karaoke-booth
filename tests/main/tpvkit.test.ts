import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { test } from 'node:test';
import { extractTpvKit, inspectTpvKit } from '../../src/main/tpvkit';
import { zip, type FixtureEntry } from '../fixtures/tpvkit';
const fixture = {
  schema: 'com.thepropervolume.karaoke-studio', version: 1, title: 'Signal Check', artist: 'Synthetic TPV', durationSeconds: 20,
  stems: [
    { id: 'backing', name: 'Instrumental', role: 'instrumental', voice: '', path: 'stems/01 backing.WAV', durationSeconds: 20, volume: 0.75 },
    { id: 'lead', name: 'Lead', role: 'lead', voice: 'Singer 2', path: 'stems/02-vocal.ogg', durationSeconds: 19.8, volume: 0 },
  ],
  lyrics: [{ id: 'line-1', text: 'Hello world', timingText: 'Hel-lo world', singer: 2, startSeconds: 1.2, endSeconds: 3,
    words: [{ text: 'Hello ', startSeconds: 1.2, endSeconds: 2 }, { text: 'world', startSeconds: 2, endSeconds: 3 }] }],
  importedCdg: 'source/lyrics.cdg', backgroundPath: 'background/backdrop.mp4', backgroundLoop: false,
  lyricStyle: { font: 'custom', customFont: { path: 'fonts/Custom.ttf' } },
  videoPresentation: { logo: { path: 'presentation/logo.svg' }, openingAnimation: { path: 'presentation/opening.webm' },
    titleCard: { backgroundPath: 'presentation/title.png', footerCustomFont: { path: 'presentation/footer.otf' } } },
};
const asset = (name: string, value = name): FixtureEntry => ({ name, data: Buffer.from(value) });
const assets = [asset('stems/01 backing.WAV'), { ...asset('stems/02-vocal.ogg'), compression: 8 as const },
  asset('source/lyrics.cdg'), asset('background/backdrop.mp4'), asset('fonts/Custom.ttf'), asset('presentation/logo.svg'),
  asset('presentation/opening.webm'), asset('presentation/title.png'), asset('presentation/footer.otf'), asset('lyrics/lyrics.json', 'unused')];
const archive = (manifest: unknown, entries = assets) => zip([{ name: 'manifest.json', data: Buffer.from(JSON.stringify(manifest)), compression: 8 }, ...entries]);

test('inspects and extracts a portable Studio v1 kit without modifying its source', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'tpvkit-'));
  try {
    const source = join(dir, 'fixture.TPVKIT'), output = join(dir, 'stage');
    await mkdir(output, { mode: 0o700 });
    const bytes = archive(fixture); await writeFile(source, bytes);
    const inspected = await inspectTpvKit(source);
    assert.equal(inspected.title, 'Signal Check'); assert.equal(inspected.artist, 'Synthetic TPV');
    assert.equal(inspected.durationSeconds, 20); assert.equal(inspected.stems[1].volume, 0);
    assert.equal(inspected.stems[0].role, 'instrumental'); assert.deepEqual(inspected.lyrics, fixture.lyrics);
    assert.equal(inspected.hasCdg, true); assert.equal(inspected.hasBackground, true); assert.equal(inspected.backgroundLoop, false);
    assert.deepEqual(await readdir(output), []);
    const result = await extractTpvKit(source, output);
    const canonicalOutput = await realpath(output);
    assert.equal(result.stems[0].path, join(canonicalOutput, 'stem-1.wav'));
    assert.equal(result.stems[1].path, join(canonicalOutput, 'stem-2.ogg'));
    assert.equal((await readFile(result.stems[1].path)).toString(), 'stems/02-vocal.ogg');
    assert.equal(basename(result.cdgPath!), 'source.cdg'); assert.equal(basename(result.backgroundPath!), 'background.mp4');
    assert.equal(basename(result.fontPath!), 'lyric-font.ttf');
    assert.equal(basename(result.presentationPaths.logo!), 'logo.svg');
    assert.equal(basename(result.presentationPaths.openingAnimation!), 'opening.webm');
    assert.equal(basename(result.presentationPaths.titleBackground!), 'title-background.png');
    assert.equal(basename(result.presentationPaths.titleFooterFont!), 'title-footer-font.otf');
    assert.ok([...result.stems.map(stem => stem.path), result.cdgPath!, result.backgroundPath!, result.fontPath!, ...Object.values(result.presentationPaths)]
      .every(path => dirname(path) === canonicalOutput));
    assert.equal((await readdir(output)).length, 9); // Convenience lyrics are not extracted.
    assert.deepEqual(await readFile(source), bytes);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('rejects invalid manifests, traversal, duplicate paths, special files, and encryption without extraction', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'tpvkit-invalid-'));
  try {
    const source = join(dir, 'fixture.tpvkit'), output = join(dir, 'stage'); await mkdir(output, { mode: 0o700 });
    const bad = [archive({ ...fixture, version: 2 }), archive({ ...fixture, durationSeconds: 0 }),
      archive({ ...fixture, stems: [] }), archive({ ...fixture, stems: [fixture.stems[0], { ...fixture.stems[0] }] }),
      archive({ ...fixture, stems: [{ ...fixture.stems[0], volume: 2 }] }),
      archive({ ...fixture, lyrics: [{ ...fixture.lyrics[0], words: [{ text: 'bad', startSeconds: 5, endSeconds: 1 }] }] }),
      archive({ ...fixture, stems: [{ ...fixture.stems[0], path: '../escape.wav' }] }),
      archive(fixture, [...assets, asset('../escape.wav')]), archive(fixture, [...assets, asset('STEMS/01 BACKING.wav')]),
      archive(fixture, [...assets, { ...asset('other/link.txt'), attributes: (0xa000 << 16) >>> 0 }]),
      archive(fixture, [...assets, { ...asset('other/encrypted.txt'), flags: 1 }]),
      archive(fixture, assets.filter(entry => entry.name !== fixture.importedCdg)),
      archive({ ...fixture, stems: [fixture.stems[0], { ...fixture.stems[1], path: fixture.stems[0].path }] })];
    for (const bytes of bad) {
      await writeFile(source, bytes);
      await assert.rejects(inspectTpvKit(source)); await assert.rejects(extractTpvKit(source, output));
      assert.deepEqual(await readdir(output), []);
      assert.deepEqual(await readFile(source), bytes);
    }
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('cleans only extracted files after CRC failure, preserves other staging contents, and honors cancellation', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'tpvkit-crc-'));
  try {
    const source = join(dir, 'fixture.tpvkit'), output = join(dir, 'stage'); await mkdir(output, { mode: 0o700 });
    const bytes = archive(fixture, assets.map(entry => entry.name === 'stems/02-vocal.ogg' ? { ...entry, checksum: 123 } : entry));
    await writeFile(source, bytes);
    await assert.rejects(extractTpvKit(source, output), /integrity check/);
    assert.deepEqual(await readdir(output), []);
    assert.deepEqual(await readFile(source), bytes);
    const sentinel = join(output, 'existing.txt'); await writeFile(sentinel, 'do not touch');
    await assert.rejects(extractTpvKit(source, output), /empty private staging/);
    assert.equal(await readFile(sentinel, 'utf8'), 'do not touch');
    const controller = new AbortController(); controller.abort();
    await assert.rejects(inspectTpvKit(source, controller.signal), /cancelled/);
    await assert.rejects(extractTpvKit(source, output, controller.signal), /cancelled/);
    assert.deepEqual(await readdir(output), ['existing.txt']);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
