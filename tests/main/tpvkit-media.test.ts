import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fingerprintMedia } from '../../src/main/media-verification';
import { TpvKitMediaCache } from '../../src/main/tpvkit-media';
import { openVerifiedMediaFile } from '../../src/main/verified-media-file';
import { zip } from '../fixtures/tpvkit';

const options = { windowsHide: true, maxBuffer: 4 * 1024 * 1024 };
const hasTools = /\blibopus\b/.test(spawnSync('ffmpeg', ['-hide_banner', '-encoders'], options).stdout?.toString() ?? '') &&
  spawnSync('ffprobe', ['-version'], options).status === 0;
const ffmpeg = (args: string[]) => {
  const result = spawnSync('ffmpeg', ['-hide_banner', '-nostdin', '-v', 'error', ...args], options);
  assert.equal(result.status, 0, result.stderr?.toString());
};
const signal = () => new AbortController().signal;
const manifest = {
  schema: 'com.thepropervolume.karaoke-studio', version: 1, title: 'Signal Check', artist: 'Synthetic Fixture', durationSeconds: 2,
  stems: [
    { id: 'bed', name: 'Instrumental', role: 'instrumental', voice: '', volume: 0.7, path: 'stems/bed.wav', durationSeconds: 2 },
    { id: 'lead', name: 'Lead', role: 'lead', voice: 'Singer 2', volume: 0, path: 'stems/lead.ogg', durationSeconds: 2 },
  ],
  lyrics: [{ id: 'first', text: 'One two', startSeconds: 0.25, endSeconds: 1.5, words: [
    { text: 'One ', startSeconds: 0.25, endSeconds: 0.75 }, { text: 'two', startSeconds: 0.75, endSeconds: 1.5 },
  ] }],
  backgroundPath: 'background/background.png', backgroundLoop: false,
};

async function fixture(root: string): Promise<string> {
  const bed = join(root, 'bed.wav'), lead = join(root, 'lead.ogg'), backdrop = join(root, 'backdrop.png');
  ffmpeg(['-f', 'lavfi', '-i', 'sine=frequency=440:duration=2:sample_rate=44100', '-ac', '2', bed]);
  ffmpeg(['-f', 'lavfi', '-i', 'sine=frequency=880:duration=2:sample_rate=48000', '-c:a', 'libopus', lead]);
  ffmpeg(['-f', 'lavfi', '-i', 'color=c=blue:s=320x180:d=0.1', '-frames:v', '1', '-threads', '1', backdrop]);
  const path = join(root, 'synthetic.TPVKIT');
  await writeFile(path, zip([{ name: 'manifest.json', data: Buffer.from(JSON.stringify(manifest)) },
    { name: 'stems/bed.wav', data: await readFile(bed) }, { name: 'stems/lead.ogg', data: await readFile(lead) },
    { name: 'background/background.png', data: await readFile(backdrop) }]));
  return path;
}

test('real prepared TPV Kit audio is independently playable, preserves channel/role/volume/lyrics and reuses verified cache', { skip: !hasTools }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'tpvkit-media-')), cacheDirectory = join(root, 'cache');
  const cache = new TpvKitMediaCache(cacheDirectory);
  try {
    const archive = await fixture(root), original = await readFile(archive), { fingerprint } = await fingerprintMedia(archive);
    const prepared = await cache.prepare(archive, fingerprint, signal());
    assert.equal(cache.hasEntries(), true);
    assert.equal(prepared.source.fingerprint, fingerprint);
    assert.deepEqual(prepared.metadata.lyrics, manifest.lyrics);
    assert.deepEqual(prepared.stems.map(({ id, index, role, voice, volume, channels, sampleRate, contentType }) =>
      ({ id, index, role, voice, volume, channels, sampleRate, contentType })), [
      { id: 'bed', index: 0, role: 'instrumental', voice: '', volume: 0.7, channels: 2, sampleRate: 48000, contentType: 'audio/ogg' },
      { id: 'lead', index: 1, role: 'lead', voice: 'Singer 2', volume: 0, channels: 1, sampleRate: 48000, contentType: 'audio/ogg' },
    ]);
    for (const stem of prepared.stems) {
      assert.ok(Math.abs(stem.durationSeconds - 2) < 0.05);
      const handle = await openVerifiedMediaFile(stem.path, stem.identity);
      try { assert.equal((await handle.readFile()).toString('ascii', 0, 4), 'OggS'); } finally { await handle.close(); }
      ffmpeg(['-i', stem.path, '-f', 'null', '-']);
    }
    assert.equal(prepared.backdrop?.kind, 'image');
    assert.equal(prepared.backdrop?.contentType, 'image/png');
    const directory = dirname(dirname(prepared.stems[0].path));
    assert.deepEqual(await readdir(directory), ['prepared']);
    assert.strictEqual(await cache.prepare(archive, fingerprint, signal()), prepared);
    cache.setRetained([prepared]);
    await cache.prune([prepared]);
    assert.strictEqual(await cache.prepare(archive, fingerprint, signal()), prepared);
    // A path replaced after preparation does not acquire the old identity.
    await writeFile(prepared.stems[1].path, 'modified fixture');
    await assert.rejects(openVerifiedMediaFile(prepared.stems[1].path, prepared.stems[1].identity), /changed or became unavailable/);
    await assert.rejects(cache.prepare(archive, fingerprint, signal()), /changed during playback/);
    cache.setRetained([]);
    const repaired = await cache.prepare(archive, fingerprint, signal());
    assert.notEqual(repaired.stems[1].path, prepared.stems[1].path);
    assert.deepEqual(await readFile(archive), original);
    await cache.prune([]);
    assert.equal(cache.hasEntries(), false);
    assert.deepEqual(await readdir(cacheDirectory), []);
  } finally { await cache.close(); await rm(root, { recursive: true, force: true }); }
});

test('invalid or changed kit and pre-aborted requests leave no playable staged assets', async () => {
  const root = await mkdtemp(join(tmpdir(), 'tpvkit-media-bad-')), cacheDirectory = join(root, 'cache');
  const cache = new TpvKitMediaCache(cacheDirectory);
  try {
    const archive = join(root, 'bad.tpvkit');
    await writeFile(archive, 'not an archive');
    const { fingerprint } = await fingerprintMedia(archive);
    await assert.rejects(cache.prepare(archive, '0'.repeat(64), signal()), /changed or became unavailable/);
    const cancelled = new AbortController(); cancelled.abort();
    await assert.rejects(cache.prepare(archive, fingerprint, cancelled.signal));
    await assert.rejects(cache.prepare(archive, fingerprint, signal()));
    assert.deepEqual(await readdir(cacheDirectory), []);
    assert.equal(await readFile(archive, 'utf8'), 'not an archive');
  } finally { await cache.close(); await rm(root, { recursive: true, force: true }); }
});

test('rejects over-budget actual decoded audio even with a small compressed archive', { skip: !hasTools }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'tpvkit-media-budget-')), cacheDirectory = join(root, 'cache');
  const cache = new TpvKitMediaCache(cacheDirectory);
  try {
    const long = join(root, 'long.flac'), archive = join(root, 'budget.tpvkit');
    ffmpeg(['-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo', '-t', '1500', '-c:a', 'flac', '-sample_fmt', 's16', long]);
    const data = { ...manifest, durationSeconds: 1500, backgroundPath: null, stems: [{ ...manifest.stems[0], path: 'stems/long.flac', durationSeconds: 1500 }] };
    await writeFile(archive, zip([{ name: 'manifest.json', data: Buffer.from(JSON.stringify(data)) }, { name: 'stems/long.flac', data: await readFile(long) }]));
    const { fingerprint } = await fingerprintMedia(archive);
    await assert.rejects(cache.prepare(archive, fingerprint, signal()), /selectable audio stem playback limits/);
    assert.deepEqual(await readdir(cacheDirectory), []);
  } finally { await cache.close(); await rm(root, { recursive: true, force: true }); }
});

test('prepares a silent CD+G-only graphics stream and a timed-lyrics video backdrop', { skip: !hasTools }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'tpvkit-media-visual-'));
  const cache = new TpvKitMediaCache(join(root, 'cache'));
  try {
    const audio = join(root, 'bed.wav'), video = join(root, 'background.mp4');
    ffmpeg(['-f', 'lavfi', '-i', 'sine=frequency=440:duration=2', audio]);
    ffmpeg(['-f', 'lavfi', '-i', 'color=c=navy:s=320x180:r=25:d=1', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-threads', '1', video]);
    const bed = { name: 'stems/bed.wav', data: await readFile(audio) };
    const cdg = Buffer.alloc(24 * 300);
    for (let packet = 0; packet < 300; packet++) { cdg[packet * 24] = 9; cdg[packet * 24 + 1] = 1; }
    const fixtures = [
      { name: 'cdg', data: { ...manifest, stems: manifest.stems.slice(0, 1), lyrics: [], importedCdg: 'source/lyrics.cdg', backgroundPath: null },
        asset: { name: 'source/lyrics.cdg', data: cdg }, loop: false },
      { name: 'video', data: { ...manifest, stems: manifest.stems.slice(0, 1), backgroundPath: 'background/clip.mp4', backgroundLoop: true },
        asset: { name: 'background/clip.mp4', data: await readFile(video) }, loop: true },
    ];
    for (const entry of fixtures) {
      const archive = join(root, `${entry.name}.tpvkit`);
      await writeFile(archive, zip([{ name: 'manifest.json', data: Buffer.from(JSON.stringify(entry.data)) }, bed, entry.asset]));
      const { fingerprint } = await fingerprintMedia(archive), prepared = await cache.prepare(archive, fingerprint, signal());
      assert.equal(prepared.backdrop?.kind, entry.name);
      assert.equal(prepared.backdrop?.loop, entry.loop);
      const result = spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type:format=duration', '-of', 'json', prepared.backdrop!.path], options);
      assert.equal(result.status, 0);
      const info = JSON.parse(result.stdout.toString());
      assert.deepEqual(info.streams, [{ codec_type: 'video' }]);
      assert.ok(Math.abs(Number(info.format.duration) - (entry.name === 'cdg' ? 2 : 1)) < 0.1);
    }
  } finally { await cache.close(); await rm(root, { recursive: true, force: true }); }
});
