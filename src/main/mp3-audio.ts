export const MAX_CDG_SONG_SECONDS = 3600;
// All supported sample rates divide this timebase, including MPEG-2.5.
const TICKS_PER_SECOND = 14_112_000;
const V1 = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];
const V2 = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160];
const RATES = [44_100, 48_000, 32_000];

type Frame = { at: number; bytes: number; samples: number; hertz: number; channels: number };
export type Mp3Audio = { durationSeconds: number; frames: Frame[] };

/** Read a Layer III frame header. Free-format and reserved values are rejected. */
function readFrame(data: Buffer, at: number): Frame | null {
  if (at + 4 > data.length || data[at] !== 255 || (data[at + 1] & 0xe6) !== 0xe2) return null;
  const version = data[at + 1] >> 3 & 3, bitrate = data[at + 2] >> 4, rate = data[at + 2] >> 2 & 3;
  if (version === 1 || !bitrate || bitrate === 15 || rate === 3) return null;
  const first = version === 3, hertz = RATES[rate] / (first ? 1 : version === 2 ? 2 : 4), samples = first ? 1152 : 576;
  return { at, bytes: Math.floor(samples / 8 * (first ? V1 : V2)[bitrate] * 1000 / hertz) + (data[at + 2] >> 1 & 1),
    samples, hertz, channels: data[at + 3] >> 6 === 3 ? 1 : 2 };
}

/** List every audio frame, skipping tags, damage and the encoder's silent index frame. */
export function readMp3(data: Buffer): Mp3Audio {
  const frames: Frame[] = [];
  let at = 0, ticks = 0, synced = false;
  if (data.length > 10 && data.toString('latin1', 0, 3) === 'ID3')
    at = 10 + ((data[6] & 127) << 21 | (data[7] & 127) << 14 | (data[8] & 127) << 7 | data[9] & 127);
  while (at + 4 <= data.length) {
    const frame = readFrame(data, at);
    // Artwork and junk can imitate one header, so a new run needs two in a row.
    if (!frame || !synced && !readFrame(data, at + frame.bytes)) { synced = false; at++; continue; }
    synced = true;
    if (at + frame.bytes > data.length) break;
    if (frames.length || !/Xing|Info|VBRI/.test(data.toString('latin1', at, at + 48))) {
      // Bound memory while scanning. A low-bitrate input can otherwise build
      // millions of frame records before the caller checks its duration.
      ticks += frame.samples * (TICKS_PER_SECOND / frame.hertz);
      if (ticks > MAX_CDG_SONG_SECONDS * TICKS_PER_SECOND) throw new Error('Songs longer than one hour are not supported.');
      frames.push(frame);
    }
    at += frame.bytes;
  }
  return { durationSeconds: ticks / TICKS_PER_SECOND, frames };
}

const u16 = (...values: number[]) => { const out = Buffer.alloc(values.length * 2); values.forEach((value, i) => out.writeUInt16BE(value, i * 2)); return out; };
const u32 = (...values: number[]) => { const out = Buffer.alloc(values.length * 4); values.forEach((value, i) => out.writeUInt32BE(value, i * 4)); return out; };
const box = (type: string, ...parts: Buffer[]) => {
  const size = parts.reduce((total, part) => total + part.length, 8);
  return Buffer.concat([u32(size), Buffer.from(type, 'latin1'), ...parts], size);
};
const matrix = u32(0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000);

/**
 * Put the unchanged MP3 frames in an MP4 container. Browsers only estimate seek
 * positions in a plain variable-bitrate MP3, by seconds or worse; the MP4 sample
 * table makes them exact, which keeps the lyrics on the audio.
 * Returns null for a file whose audio format changes partway through.
 */
export function wrapMp3(data: Buffer, { frames }: Mp3Audio): Buffer | null {
  const [first] = frames;
  if (!first || frames.some(frame => frame.hertz !== first.hertz || frame.samples !== first.samples)) return null;
  const { hertz, samples, channels } = first, duration = frames.length * samples;
  const bytes = frames.reduce((total, frame) => total + frame.bytes, 0);
  const sizes = Buffer.alloc(frames.length * 4); frames.forEach((frame, i) => sizes.writeUInt32BE(frame.bytes, i * 4));
  // Elementary stream descriptor: MPEG-1 or MPEG-2 Layer III, audio stream.
  const config = Buffer.concat([Buffer.from([4, 13, hertz >= 32_000 ? 0x6b : 0x69, 0x15, 0, 0, 0]), u32(0, Math.round(bytes * 8 * hertz / duration))]);
  const esds = box('esds', u32(0), Buffer.from([3, 3 + config.length + 3, 0, 1, 0]), config, Buffer.from([6, 1, 2]));
  const mp4a = box('mp4a', u16(0, 0, 0, 1, 0, 0, 0, 0, channels, 16, 0, 0), u32(hertz * 65536), esds);
  const ftyp = box('ftyp', Buffer.from('isom'), u32(512), Buffer.from('isommp41'));
  const moov = (offset: number) => box('moov',
    box('mvhd', u32(0, 0, 0, hertz, duration, 0x10000), u16(0x100, 0), u32(0, 0), matrix, u32(0, 0, 0, 0, 0, 0, 2)),
    box('trak',
      box('tkhd', u32(7, 0, 0, 1, 0, duration, 0, 0), u16(0, 0, 0x100, 0), matrix, u32(0, 0)),
      box('mdia',
        box('mdhd', u32(0, 0, 0, hertz, duration), u16(0x55c4, 0)),
        box('hdlr', u32(0, 0), Buffer.from('soun'), u32(0, 0, 0), Buffer.from([0])),
        box('minf', box('smhd', u32(0, 0)), box('dinf', box('dref', u32(0, 1), box('url ', u32(1)))),
          box('stbl', box('stsd', u32(0, 1), mp4a), box('stts', u32(0, 1, frames.length, samples)),
            box('stsc', u32(0, 1, 1, frames.length, 1)), box('stsz', u32(0, 0, frames.length), sizes), box('stco', u32(0, 1, offset)))))));
  const offset = ftyp.length + moov(0).length + 8;
  return Buffer.concat([ftyp, moov(offset), u32(bytes + 8), Buffer.from('mdat'), ...frames.map(frame => data.subarray(frame.at, frame.at + frame.bytes))], offset + bytes);
}
