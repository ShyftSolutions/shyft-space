/**
 * A small zip reader for `npm run quake:setup`: finds the entries through the central directory and unpacks only the
 * ones asked for (stored or deflated). It refuses what it does not need and cannot judge: zip64, encrypted entries,
 * several disks, other compression methods, and any offset or size that points outside the file.
 */
import zlib from 'node:zlib';

export class ZipError extends Error {}

export interface ZipEntry {
  name: string;
  /** 0 = stored, 8 = deflate. */
  method: 0 | 8;
  crc: number;
  compressedSize: number;
  size: number;
  /** Where the entry's local header starts. */
  offset: number;
  /** Where the central directory starts: the entry's data must end before it. */
  limit: number;
}

const EOCD = 0x06054b50;
const ZIP64_LOCATOR = 0x07064b50;
const CENTRAL = 0x02014b50;
const LOCAL = 0x04034b50;
/** No entry we unpack is anywhere near this; it keeps a made-up size from asking for gigabytes. */
const MAX_ENTRY = 256 * 1024 * 1024;

/** Every entry of a zip held in memory, by name. */
export function readZip(buf: Buffer): Map<string, ZipEntry> {
  // The end record sits in the last 22 bytes plus a comment of at most 65535.
  let end = -1;
  for (let p = buf.length - 22; p >= 0 && p >= buf.length - 22 - 0xffff; p--) {
    if (buf.readUInt32LE(p) === EOCD) {
      end = p;
      break;
    }
  }
  if (end < 0) throw new ZipError('it is not a zip file');
  if (end >= 20 && buf.readUInt32LE(end - 20) === ZIP64_LOCATOR) throw new ZipError('zip64 files are not supported');
  if (end + 22 + buf.readUInt16LE(end + 20) > buf.length) throw new ZipError('the zip file is cut short');

  const diskA = buf.readUInt16LE(end + 4);
  const diskB = buf.readUInt16LE(end + 6);
  const here = buf.readUInt16LE(end + 8);
  const total = buf.readUInt16LE(end + 10);
  const cdSize = buf.readUInt32LE(end + 12);
  const cdOffset = buf.readUInt32LE(end + 16);
  if (total === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) throw new ZipError('zip64 files are not supported');
  if (diskA !== 0 || diskB !== 0 || here !== total) throw new ZipError('zip files in several parts are not supported');
  if (cdOffset + cdSize > end) throw new ZipError('the zip file is damaged (its list of entries points outside it)');

  const entries = new Map<string, ZipEntry>();
  let p = cdOffset;
  for (let i = 0; i < total; i++) {
    if (p + 46 > cdOffset + cdSize || buf.readUInt32LE(p) !== CENTRAL) throw new ZipError('the zip file is damaged (its list of entries is broken)');
    const flags = buf.readUInt16LE(p + 8);
    const method = buf.readUInt16LE(p + 10);
    const crc = buf.readUInt32LE(p + 16);
    const compressedSize = buf.readUInt32LE(p + 20);
    const size = buf.readUInt32LE(p + 24);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const offset = buf.readUInt32LE(p + 42);
    const next = p + 46 + nameLen + extraLen + commentLen;
    if (next > cdOffset + cdSize) throw new ZipError('the zip file is damaged (its list of entries is broken)');
    const name = buf.toString('utf8', p + 46, p + 46 + nameLen);
    // Bit 0 = encrypted, bit 6 = strong encryption.
    if (flags & 0x41) throw new ZipError(`"${name}" is encrypted, which is not supported`);
    if (compressedSize === 0xffffffff || size === 0xffffffff || offset === 0xffffffff) throw new ZipError('zip64 files are not supported');
    if (method !== 0 && method !== 8) throw new ZipError(`"${name}" uses a compression method that is not supported`);
    if (entries.has(name)) throw new ZipError(`the zip file lists "${name}" twice`);
    entries.set(name, { name, method, crc, compressedSize, size, offset, limit: cdOffset });
    p = next;
  }
  return entries;
}

/** The bytes of one entry, checked against its size and its CRC. */
export function extractEntry(buf: Buffer, e: ZipEntry): Buffer {
  if (e.size > MAX_ENTRY) throw new ZipError(`"${e.name}" is too big`);
  if (e.offset + 30 > e.limit || buf.readUInt32LE(e.offset) !== LOCAL) throw new ZipError(`"${e.name}" is damaged (its header is missing)`);
  const start = e.offset + 30 + buf.readUInt16LE(e.offset + 26) + buf.readUInt16LE(e.offset + 28);
  const end = start + e.compressedSize;
  if (end > e.limit) throw new ZipError(`"${e.name}" is damaged (its data runs past the end of the file)`);
  const raw = buf.subarray(start, end);

  let out: Buffer;
  if (e.method === 0) {
    if (e.compressedSize !== e.size) throw new ZipError(`"${e.name}" is damaged (its sizes disagree)`);
    out = Buffer.from(raw);
  } else {
    try {
      // Never grows past the size the entry declares, so a deflate bomb stops early.
      out = zlib.inflateRawSync(raw, { maxOutputLength: Math.max(e.size, 1) });
    } catch {
      throw new ZipError(`"${e.name}" is damaged (it does not unpack)`);
    }
  }
  if (out.length !== e.size) throw new ZipError(`"${e.name}" is damaged (its size is wrong after unpacking)`);
  if (zlib.crc32(out) !== e.crc) throw new ZipError(`"${e.name}" is damaged (its check number is wrong)`);
  return out;
}
