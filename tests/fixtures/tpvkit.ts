import { crc32, deflateRawSync } from 'node:zlib';

export type FixtureEntry = { name: string; data: Buffer; flags?: number; attributes?: number; checksum?: number; compression?: 0 | 8 };

/** Build controlled synthetic ZIP fixtures, including malformed entry metadata. */
export function zip(entries: FixtureEntry[]): Buffer {
  const locals: Buffer[] = [], central: Buffer[] = [];
  let offset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.name), checksum = entry.checksum ?? crc32(entry.data), method = entry.compression ?? 0;
    const data = method === 8 ? deflateRawSync(entry.data) : entry.data;
    const flags = (entry.flags ?? 0) | 0x800;
    const header = Buffer.alloc(30);
    header.writeUInt32LE(0x04034b50); header.writeUInt16LE(20, 4); header.writeUInt16LE(flags, 6); header.writeUInt16LE(method, 8);
    header.writeUInt32LE(checksum, 14); header.writeUInt32LE(data.length, 18); header.writeUInt32LE(entry.data.length, 22); header.writeUInt16LE(name.length, 26);
    locals.push(header, name, data);
    const index = Buffer.alloc(46);
    index.writeUInt32LE(0x02014b50); index.writeUInt16LE(0x0314, 4); index.writeUInt16LE(20, 6); index.writeUInt16LE(flags, 8); index.writeUInt16LE(method, 10);
    index.writeUInt32LE(checksum, 16); index.writeUInt32LE(data.length, 20); index.writeUInt32LE(entry.data.length, 24); index.writeUInt16LE(name.length, 28);
    index.writeUInt32LE(entry.attributes ?? 0, 38); index.writeUInt32LE(offset, 42); central.push(index, name);
    offset += header.length + name.length + data.length;
  }
  const directory = Buffer.concat(central), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directory.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}
