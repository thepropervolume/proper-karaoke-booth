import assert from 'node:assert/strict';
import { test } from 'node:test';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, readdir, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { crc32 } from 'node:zlib';
import { CdgImport } from '../../src/main/cdg-import';
import { cdgSourceMatches, checkCdgSong, isDirectCdg, linkCdgSong, readCdgSong, resolveCdgPair } from '../../src/main/cdg-song';
import { mediaVerificationDetail } from '../../src/main/media-error-message';
import { readMp3, wrapMp3 } from '../../src/main/mp3-audio';

const mp3Duration = (data: Buffer) => readMp3(data).durationSeconds;

function zip(entries: { name: string; data: Buffer; flags?: number; checksum?: number }[]): Buffer {
  const locals: Buffer[] = [], central: Buffer[] = []; let offset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.name), checksum = entry.checksum ?? crc32(entry.data);
    const header = Buffer.alloc(30); header.writeUInt32LE(0x04034b50); header.writeUInt16LE(20, 4); header.writeUInt16LE(entry.flags ?? 0, 6); header.writeUInt32LE(checksum, 14); header.writeUInt32LE(entry.data.length, 18); header.writeUInt32LE(entry.data.length, 22); header.writeUInt16LE(name.length, 26);
    locals.push(header, name, entry.data);
    const index = Buffer.alloc(46); index.writeUInt32LE(0x02014b50); index.writeUInt16LE(20, 4); index.writeUInt16LE(20, 6); index.writeUInt16LE(entry.flags ?? 0, 8); index.writeUInt32LE(checksum, 16); index.writeUInt32LE(entry.data.length, 20); index.writeUInt32LE(entry.data.length, 24); index.writeUInt16LE(name.length, 28); index.writeUInt32LE(offset, 42); central.push(index, name); offset += header.length + name.length + entry.data.length;
  }
  const directory = Buffer.concat(central), end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10); end.writeUInt32LE(directory.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}
// Silent 128 kbit/s, 44.1 kHz Layer III frames.
const mp3 = (frames: number) => Buffer.concat(Array.from({ length: frames }, () => { const frame = Buffer.alloc(417); frame.writeUInt32BE(0xfffb9000); return frame; }));
const graphics = Buffer.alloc(24 * 300 + 7); // Real rips can end in a partial packet.
const audio = mp3(100), signal = () => new AbortController().signal;
const pair = [{ name: 'folder/Artist - Title.mp3', data: audio }, { name: 'folder/Artist - Title.CDG', data: graphics }];
const temporary = async (run: (dir: string) => Promise<void>) => {
  const dir = await mkdtemp(join(tmpdir(), 'cdg-song-'));
  try { await run(dir); } finally { await rm(dir, { recursive: true, force: true }); }
};

test('a ZIP is unpacked in memory with a fingerprint of its songs and nothing written', () => temporary(async dir => {
  const path = join(dir, 'song.zip'), archive = zip(pair); await writeFile(path, archive);
  const song = await readCdgSong(path, signal());
  assert.equal(song.fingerprint, createHash('sha256').update(`cdg+mp3:${crc32(graphics)}:${graphics.length}:${crc32(audio)}:${audio.length}`).digest('hex'));
  assert.equal(song.audioType, 'audio/mp4'); assert.deepEqual(song.audio.subarray(-audio.length), audio, 'MP3 frames are not re-encoded'); assert.deepEqual(song.graphics, graphics);
  assert.equal(song.metadataPath, join(dir, 'folder/Artist - Title.mp3')); assert.deepEqual([song.path, song.format], [path, 'cdg-zip']);
  assert.ok(Math.abs(song.durationSeconds - 100 * 1152 / 44100) < 1e-9);
  const { audio: _audio, audioType: _type, graphics: _graphics, ...source } = song;
  assert.deepEqual(await checkCdgSong(path, signal()), source, 'an import check finds the same song without preparing playback');
  assert.deepEqual(await readdir(dir), ['song.zip']); assert.deepEqual(await readFile(path), archive);
}));

test('a ZIP rejects unsafe paths, ambiguous pairs, encryption, corruption, silence, links and cancellation', () => temporary(async dir => {
  const cases: [string, { name: string; data: Buffer; flags?: number; checksum?: number }[]][] = [
    ['traversal', [{ name: '../escape.mp3', data: audio }, pair[1]]],
    ['ambiguous', [...pair, { name: 'other.mp3', data: audio }]],
    ['mismatched', [{ name: 'other.mp3', data: audio }, pair[1]]],
    ['encrypted', [{ ...pair[0], flags: 1 }, pair[1]]],
    ['corrupt', [{ ...pair[0], checksum: 123 }, pair[1]]],
    ['not-audio', [{ ...pair[0], data: Buffer.from('not an mp3') }, pair[1]]],
    ['no-graphics', [pair[0], { ...pair[1], data: Buffer.alloc(5) }]],
  ];
  for (const [name, entries] of cases) {
    const path = join(dir, name + '.zip'); await writeFile(path, zip(entries));
    await assert.rejects(readCdgSong(path, signal()), Error, name);
    if (!['corrupt', 'not-audio'].includes(name)) await assert.rejects(linkCdgSong(path, signal()), Error, name);
  }
  const good = join(dir, 'good.zip'); await writeFile(good, zip(pair));
  await symlink(good, join(dir, 'link.zip')); await assert.rejects(readCdgSong(join(dir, 'link.zip'), signal())); await assert.rejects(linkCdgSong(join(dir, 'link.zip'), signal()));
  const cancelled = new AbortController(); cancelled.abort(); await assert.rejects(readCdgSong(good, cancelled.signal)); await assert.rejects(linkCdgSong(good, cancelled.signal));
  for (const read of [readCdgSong, linkCdgSong]) await assert.rejects(read(join(dir, 'missing.zip'), signal()), { code: 'ENOENT' });
}));

test('a ZIP is linked from its index, and damage inside it is refused when the song is read', () => temporary(async dir => {
  const path = join(dir, 'song.zip'), archive = zip(pair); await writeFile(path, archive);
  const linked = await linkCdgSong(path, signal()), { durationSeconds, ...rest } = linked;
  assert.equal(durationSeconds, graphics.length / 7200, 'the length comes from the CDG packet rate');
  const { durationSeconds: _exact, ...checked } = await checkCdgSong(path, signal()); assert.deepEqual(rest, checked);
  // Flip one byte of the stored MP3. The index still looks right, so only reading the song finds it.
  const broken = Buffer.from(archive); broken[1000] ^= 1; await writeFile(path, broken);
  assert.equal((await linkCdgSong(path, signal())).fingerprint, linked.fingerprint);
  await assert.rejects(readCdgSong(path, signal()), (error: unknown) => { assert.match(mediaVerificationDetail(error, false), /damaged/); return true; });
  // Repacking the same songs keeps their identity. Other contents do not.
  await writeFile(path, zip([pair[1], pair[0], { name: 'readme.txt', data: Buffer.from('x') }])); assert.equal((await linkCdgSong(path, signal())).fingerprint, linked.fingerprint);
  await writeFile(path, zip([{ ...pair[0], data: mp3(99) }, pair[1]])); assert.notEqual((await linkCdgSong(path, signal())).fingerprint, linked.fingerprint);
  await writeFile(path, archive.subarray(0, archive.length - 40)); await assert.rejects(linkCdgSong(path, signal()), Error, 'an incomplete download has no index');
}));

test('importing a ZIP links the original without FFmpeg, a backdrop or a managed copy', () => temporary(async dir => {
  const path = join(dir, 'song.zip'); await writeFile(path, zip(pair));
  const commits: unknown[][] = [];
  const job = new CdgImport(join(dir, 'managed'), (...values) => { commits.push(values); return commits.length > 1 ? 'duplicate' : 'imported'; });
  for (const outcome of ['imported', 'duplicate']) {
    job.start(path, undefined, dir);
    assert.equal((await job.wait())?.outcome, outcome, job.snapshot()?.message);
    assert.equal(job.active(), false);
  }
  const [saved, fingerprint, metadata, selected, format, directory, seconds] = commits[0];
  assert.deepEqual([saved, metadata, selected, format, directory], [path, join(dir, 'folder/Artist - Title.mp3'), path, 'cdg-zip', dir]);
  assert.match(String(fingerprint), /^[a-f0-9]{64}$/); assert.equal(seconds, graphics.length / 7200);
  assert.deepEqual(await readdir(dir), ['song.zip']);
  await rename(path, path + '.moved'); job.start(path); assert.equal((await job.wait())?.phase, 'failed'); assert.equal(commits.length, 2);
  await writeFile(path, zip(pair)); const progress = job.start(path); job.cancel(progress.id);
  assert.equal((await job.wait())?.phase, 'cancelled'); assert.equal(commits.length, 2);
}));

test('a loose pair plays from its original files whichever one is selected, and covers both in its fingerprint', () => temporary(async dir => {
  const mp3Path = join(dir, 'Artist - Title.MP3'), cdgPath = join(dir, 'artist - title.cdg');
  await writeFile(mp3Path, audio); await writeFile(cdgPath, graphics);
  assert.deepEqual(await resolveCdgPair(mp3Path), { audio: mp3Path, graphics: cdgPath });
  const [song, other] = [await readCdgSong(cdgPath, signal()), await readCdgSong(mp3Path, signal())];
  assert.deepEqual([song.path, song.metadataPath, song.format, song.companion?.path], [cdgPath, cdgPath, 'cdg', mp3Path]);
  assert.equal(other.path, cdgPath); assert.equal(other.fingerprint, song.fingerprint); assert.match(song.fingerprint, /^[a-f0-9]{64}$/);
  assert.equal(song.audioType, 'audio/mp4'); assert.deepEqual(song.graphics, graphics); assert.deepEqual(song.audio.subarray(-audio.length), audio);
  const { audio: _audio, audioType: _type, graphics: _graphics, ...source } = song;
  assert.deepEqual(await checkCdgSong(mp3Path, signal()), source);
  await writeFile(join(dir, 'packed.zip'), zip(pair)); assert.equal((await linkCdgSong(join(dir, 'packed.zip'), signal())).fingerprint, song.fingerprint, 'the same song in a ZIP is a duplicate');
  await rm(join(dir, 'packed.zip')); assert.equal(await cdgSourceMatches(song), true);
  await writeFile(mp3Path, mp3(99)); assert.equal(await cdgSourceMatches(song), false, 'a changed MP3 is noticed');
  const changed = await readCdgSong(cdgPath, signal()); assert.notEqual(changed.fingerprint, song.fingerprint);
  await writeFile(cdgPath, Buffer.concat([graphics, graphics])); assert.notEqual((await readCdgSong(cdgPath, signal())).fingerprint, changed.fingerprint);
  assert.deepEqual((await readdir(dir)).sort(), ['Artist - Title.MP3', 'artist - title.cdg'], 'nothing is written');
  await writeFile(join(dir, 'Artist - Title.lrc'), '[00:00.00]x'); await assert.rejects(isDirectCdg(mp3Path), /both LRC and CDG/); assert.equal(await isDirectCdg(cdgPath), true);
}));

test('a loose pair rejects missing, ambiguous, empty, silent and linked files', () => temporary(async dir => {
  const mp3Path = join(dir, 'song.mp3'), cdgPath = join(dir, 'song.cdg');
  await writeFile(cdgPath, graphics); await assert.rejects(readCdgSong(cdgPath, signal()), { code: 'ENOENT', message: /unique MP3 and CDG/ });
  await writeFile(mp3Path, 'not an mp3'); await assert.rejects(readCdgSong(cdgPath, signal()), /no playable audio/);
  await writeFile(mp3Path, audio); await writeFile(cdgPath, Buffer.alloc(5)); await assert.rejects(readCdgSong(cdgPath, signal()), /no graphics/);
  await rm(cdgPath); await writeFile(join(dir, 'real'), graphics); await symlink(join(dir, 'real'), cdgPath); await assert.rejects(readCdgSong(cdgPath, signal()), /regular files/);
  await rm(cdgPath); await writeFile(cdgPath, graphics); const cancelled = new AbortController(); cancelled.abort(); await assert.rejects(readCdgSong(cdgPath, cancelled.signal));
  await writeFile(join(dir, 'song.MP3'), audio);
  if ((await readdir(dir)).includes('song.MP3')) await assert.rejects(readCdgSong(cdgPath, signal()), /unique MP3 and CDG/);
}));

test('importing a loose pair links the originals without FFmpeg or a managed copy', () => temporary(async dir => {
  const mp3Path = join(dir, 'Artist - Title.mp3'), cdgPath = join(dir, 'Artist - Title.cdg');
  await writeFile(mp3Path, audio); await writeFile(cdgPath, graphics);
  const commits: unknown[][] = [], job = new CdgImport(join(dir, 'managed'), (...values) => { commits.push(values); return 'imported'; });
  job.start(mp3Path, undefined, dir); assert.equal((await job.wait())?.outcome, 'imported', job.snapshot()?.message);
  const [saved, , metadata, selected, format, directory, seconds] = commits[0];
  assert.deepEqual([saved, metadata, selected, format, directory], [cdgPath, cdgPath, cdgPath, 'cdg', dir]); assert.ok(Number(seconds) > 2);
  assert.deepEqual((await readdir(dir)).sort(), ['Artist - Title.cdg', 'Artist - Title.mp3']);
}));

test('MP3 frames skip tags and junk, and the MP4 wrapper decodes to the same audio at every bitrate', async t => {
  const tag = Buffer.from([0x49, 0x44, 0x33, 3, 0, 0, 0, 0, 0, 20, ...Array(20).fill(255)]);
  assert.ok(Math.abs(mp3Duration(Buffer.concat([tag, mp3(50), Buffer.from('TAG junk'), mp3(50)])) - 100 * 1152 / 44100) < 1e-9);
  assert.equal(mp3Duration(Buffer.from([0xff, 0xfb, 0x90, 0, 1, 2, 3])), 0);
  const slower = mp3(3); for (let i = 0; i < 3; i++) slower[i * 417 + 2] = 0x94; // 48 kHz frames are 384 bytes.
  const mixed = Buffer.concat([mp3(3), ...[0, 1, 2].map(i => slower.subarray(i * 417, i * 417 + 384))]);
  assert.equal(readMp3(mixed).frames.length, 6); assert.equal(wrapMp3(mixed, readMp3(mixed)), null, 'a changing format keeps the plain MP3');
  if (spawnSync('ffmpeg', ['-version'], { stdio: 'ignore' }).status !== 0) { t.diagnostic('FFmpeg is unavailable.'); return; }
  await temporary(async dir => {
    const formats = [['cbr', ['-b:a', '128k']], ['vbr', ['-q:a', '4']], ['no-index', ['-q:a', '4', '-write_xing', '0']], ['low', ['-ar', '22050', '-ac', '1', '-b:a', '64k']]] as const;
    for (const [name, options] of formats) {
      const path = join(dir, name + '.mp3'), wrapped = join(dir, name + '.mp4');
      assert.equal(spawnSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'anoisesrc=d=6:a=0.3', ...options, path]).status, 0);
      const data = await readFile(path), parsed = readMp3(data); await writeFile(wrapped, wrapMp3(data, parsed)!);
      const probe = JSON.parse(spawnSync('ffprobe', ['-v', 'error', '-count_packets', '-show_entries', 'stream=codec_name,nb_read_packets,duration', '-of', 'json', wrapped]).stdout.toString()).streams[0];
      assert.equal(probe.codec_name, 'mp3', name); assert.equal(Number(probe.nb_read_packets), parsed.frames.length, name);
      assert.ok(Math.abs(probe.duration - parsed.durationSeconds) < 0.001 && Math.abs(parsed.durationSeconds - 6) < 0.15, name);
      const plain = join(dir, name + '-frames.mp3'); await writeFile(plain, Buffer.concat(parsed.frames.map(frame => data.subarray(frame.at, frame.at + frame.bytes))));
      const decode = (file: string) => { const result = spawnSync('ffmpeg', ['-v', 'error', '-i', file, '-f', 's16le', 'pipe:1'], { maxBuffer: 8 * 1024 * 1024 }); assert.equal(result.stderr.toString(), '', name); return result.stdout; };
      assert.ok(decode(wrapped).equals(decode(plain)), name);
    }
  });
});

test('the MP3 scanner accepts exactly one hour and stops on the next frame', () => {
  // MPEG-2 Layer III at 8 kbps, 24 kHz, 576 samples per 24-byte frame.
  const frame = Buffer.alloc(24);
  frame.set([0xff, 0xf3, 0x14, 0]);
  const data = Buffer.alloc(24 * 150001, frame);
  assert.equal(mp3Duration(data.subarray(0, -24)), 3600);
  assert.throws(() => readMp3(data), /longer than one hour/);
});
