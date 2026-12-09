import { inflateSync } from "node:zlib";

export type PngCheck =
  | { ok: true; width: number; height: number }
  | { ok: false; code: "invalid_png" }
  | { ok: false; code: "image_too_small"; width: number; height: number };

const SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10] as const;
const MAX_FILE_BYTES = 32 * 1024 * 1024;
const MAX_SCANLINE_BYTES = 64 * 1024 * 1024;
const MAX_DIMENSION = 16_384;
const MAX_PIXELS = 32 * 1024 * 1024;
const MAX_CHUNKS = 32_768;

const GRAYSCALE_DEPTHS = [1, 2, 4, 8, 16];
const channelsFor = (color: number, depth: number): number => {
  if (color === 0) return GRAYSCALE_DEPTHS.includes(depth) ? 1 : 0;
  if (color === 3) return [1, 2, 4, 8].includes(depth) ? 1 : 0;
  if (depth !== 8 && depth !== 16) return 0;
  if (color === 2) return 3;
  if (color === 4) return 2;
  return color === 6 ? 4 : 0;
};

const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, value) => {
  let crc = value;
  for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  return crc >>> 0;
});

function chunkCrc(bytes: Uint8Array, start: number, end: number): number {
  let crc = 0xffffffff;
  for (let i = start; i < end; i++) crc = (crc >>> 8) ^ CRC_TABLE[(crc ^ bytes[i]!) & 255]!;
  return (crc ^ 0xffffffff) >>> 0;
}

const ADAM7 = [
  [0, 0, 8, 8],
  [4, 0, 8, 8],
  [0, 4, 4, 8],
  [2, 0, 4, 4],
  [0, 2, 2, 4],
  [1, 0, 2, 2],
  [0, 1, 1, 2],
] as const;
const NON_INTERLACED = [[0, 0, 1, 1]] as const;

/**
 * Verify static PNG framing, critical chunks, CRCs and bounded zlib scanlines.
 * Verifies row counts and filter bytes, not color/sample semantics or visual QA.
 * Never resizes or changes the bytes. Only runs for explicitly opted-in requests.
 */
export function checkPngDimensions(
  bytes: Uint8Array,
  minimum: { width: number; height: number },
): PngCheck {
  const invalid = { ok: false, code: "invalid_png" } as const;
  if (bytes.length < 45 || bytes.length > MAX_FILE_BYTES || !SIGNATURE.every((b, i) => bytes[i] === b)) {
    return invalid;
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(8) !== 13 || view.getUint32(12) !== 0x49484452) return invalid;

  const width = view.getUint32(16);
  const height = view.getUint32(20);
  if (!width || !height || width > MAX_DIMENSION || height > MAX_DIMENSION || width * height > MAX_PIXELS) {
    return invalid;
  }
  const depth = bytes[24]!;
  const color = bytes[25]!;
  const channels = channelsFor(color, depth);
  const interlace = bytes[28]!;
  if (!channels || bytes[26] !== 0 || bytes[27] !== 0 || interlace > 1) return invalid;

  const passes = (interlace === 1 ? ADAM7 : NON_INTERLACED).flatMap(([x, y, dx, dy]) => {
    const cols = Math.ceil((width - x) / dx);
    const rows = Math.ceil((height - y) / dy);
    return cols > 0 && rows > 0 ? [{ rows, stride: 1 + Math.ceil(cols * depth * channels / 8) }] : [];
  });
  const expected = passes.reduce((total, { rows, stride }) => total + rows * stride, 0);
  if (!expected || expected > MAX_SCANLINE_BYTES) return invalid;

  const idat: Uint8Array[] = [];
  let dataBytes = 0;
  let palette = false;
  let afterIdat = false;
  let finished = false;
  let count = 0;
  for (let start = 8; start < bytes.length;) {
    if (++count > MAX_CHUNKS || bytes.length - start < 12) return invalid;
    const size = view.getUint32(start);
    const typeOffset = start + 4;
    const data = start + 8;
    const end = data + size;
    if (end + 4 > bytes.length) return invalid;
    const type = String.fromCharCode(
      bytes[typeOffset]!, bytes[typeOffset + 1]!, bytes[typeOffset + 2]!, bytes[typeOffset + 3]!,
    );
    if (!/^[A-Za-z]{2}[A-Z][A-Za-z]$/.test(type) || chunkCrc(bytes, typeOffset, end) !== view.getUint32(end)) {
      return invalid;
    }
    if (type === "IHDR") {
      if (start !== 8) return invalid;
    } else if (type === "IDAT") {
      if (afterIdat || (color === 3 && !palette)) return invalid;
      idat.push(bytes.subarray(data, end));
      dataBytes += size;
    } else if (type === "PLTE") {
      if (palette || idat.length || !size || size % 3 !== 0 || size > 768 || color === 0 || color === 4) {
        return invalid;
      }
      if (color === 3 && size / 3 > 2 ** depth) return invalid;
      palette = true;
    } else if (type === "IEND") {
      if (size !== 0 || !dataBytes || end + 4 !== bytes.length) return invalid;
      finished = true;
      break;
    } else {
      // Reject unknown critical chunks and animation frames this verifier cannot check.
      if (/^[A-Z]/.test(type) || type === "acTL" || type === "fcTL" || type === "fdAT") return invalid;
      afterIdat ||= idat.length > 0;
    }
    start = end + 4;
  }
  if (!finished) return invalid;

  try {
    const compressed = Buffer.concat(idat, dataBytes);
    const inflated = inflateSync(compressed, { info: true, maxOutputLength: expected }) as unknown as {
      buffer: Buffer;
      engine: { bytesWritten: number };
    };
    if (inflated.engine.bytesWritten !== dataBytes || inflated.buffer.length !== expected) return invalid;
    let offset = 0;
    for (const { rows, stride } of passes) {
      for (let row = 0; row < rows; row++, offset += stride) {
        if (inflated.buffer[offset]! > 4) return invalid;
      }
    }
  } catch {
    return invalid;
  }

  if (width < minimum.width || height < minimum.height) {
    return { ok: false, code: "image_too_small", width, height };
  }
  return { ok: true, width, height };
}
