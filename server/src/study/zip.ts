import { crc32, inflateRawSync } from 'node:zlib';
import { HttpError } from '../util.js';

const EOCD = 0x06054b50;
const CENTRAL = 0x02014b50;
const LOCAL = 0x04034b50;
const MAX_ENTRIES = 1000;

/** Reads a zip into memory. Sizes are capped while unpacking, so a "zip bomb" cannot fill the server. */
export function readZip(zip: Buffer, maxBytes: number): Map<string, Buffer> {
  const broken = () => new HttpError(400, 'This is not a zip file, or it is damaged');
  let end = zip.length - 22;
  while (end >= 0 && zip.readUInt32LE(end) !== EOCD) end -= 1;
  if (end < 0) throw broken();
  const count = zip.readUInt16LE(end + 10);
  if (count > MAX_ENTRIES) throw new HttpError(400, `A course pack can hold at most ${MAX_ENTRIES} files`);

  const files = new Map<string, Buffer>();
  let at = zip.readUInt32LE(end + 16);
  let total = 0;
  try {
    for (let index = 0; index < count; index += 1) {
      if (zip.readUInt32LE(at) !== CENTRAL) throw broken();
      const flags = zip.readUInt16LE(at + 8);
      const method = zip.readUInt16LE(at + 10);
      const crc = zip.readUInt32LE(at + 16);
      const packed = zip.readUInt32LE(at + 20);
      const size = zip.readUInt32LE(at + 24);
      const nameLength = zip.readUInt16LE(at + 28);
      const local = zip.readUInt32LE(at + 42);
      const name = zip.toString('utf8', at + 46, at + 46 + nameLength).replaceAll('\\', '/');
      at += 46 + nameLength + zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32);
      // Folders, and the extra files that macOS and Windows add.
      if (name.endsWith('/') || /(^|\/)(__MACOSX\/|\.DS_Store$|Thumbs\.db$)/.test(name)) continue;
      if (flags & 1) throw new HttpError(400, 'Password-protected zip files cannot be used');
      if (name.startsWith('/') || name.split('/').includes('..')) throw new HttpError(400, `Unsafe file name: ${name}`);
      total += size;
      if (total > maxBytes) throw new HttpError(413, 'The files in this pack are too large once unpacked');
      if (zip.readUInt32LE(local) !== LOCAL) throw broken();
      const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
      const raw = zip.subarray(start, start + packed);
      let data: Buffer;
      if (method === 0) data = raw;
      else if (method === 8) data = size ? inflateRawSync(raw, { maxOutputLength: size }) : Buffer.alloc(0);
      else throw new HttpError(400, `${name} uses a kind of compression that is not supported`);
      if (data.length !== size || crc32(data) !== crc) throw broken();
      files.set(name, data);
    }
  } catch (error) {
    throw error instanceof HttpError ? error : broken();
  }
  return files;
}

/** Writes an uncompressed zip. Clips and pictures are already compressed. */
export function writeZip(files: Iterable<[string, Buffer]>): Buffer {
  const parts: Buffer[] = [];
  const index: Buffer[] = [];
  let offset = 0;
  let count = 0;
  for (const [path, data] of files) {
    const name = Buffer.from(path);
    const shared = Buffer.alloc(26);
    shared.writeUInt16LE(20, 0);
    shared.writeUInt16LE(0x0800, 2); // file names are UTF-8
    shared.writeUInt16LE(0x21, 8); // 1 January 1980: the same content always gives the same zip
    shared.writeUInt32LE(crc32(data), 10);
    shared.writeUInt32LE(data.length, 14);
    shared.writeUInt32LE(data.length, 18);
    shared.writeUInt16LE(name.length, 22);
    const local = Buffer.alloc(4);
    local.writeUInt32LE(LOCAL);
    parts.push(local, shared, name, data);
    const central = Buffer.alloc(6);
    central.writeUInt32LE(CENTRAL);
    central.writeUInt16LE(20, 4);
    const tail = Buffer.alloc(14);
    tail.writeUInt32LE(offset, 10);
    index.push(central, shared, tail, name);
    offset += 30 + name.length + data.length;
    count += 1;
  }
  const directory = Buffer.concat(index);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(EOCD);
  end.writeUInt16LE(count, 8);
  end.writeUInt16LE(count, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, directory, end]);
}
