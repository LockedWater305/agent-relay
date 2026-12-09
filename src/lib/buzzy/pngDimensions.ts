export type PngCheck =
  | { ok: true; width: number; height: number }
  | { ok: false; code: "invalid_png" }
  | { ok: false; code: "image_too_small"; width: number; height: number };

const SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10] as const;

/** Checks physical PNG header and opt-in native pixel minima; does not decode pixels. */
export function checkPngDimensions(
  bytes: Uint8Array,
  minimum: { width: number; height: number },
): PngCheck {
  if (bytes.length < 33 || !SIGNATURE.every((b, i) => bytes[i] === b)) {
    return { ok: false, code: "invalid_png" };
  }

  const header = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  // The first PNG chunk must be the 13-byte IHDR.
  if (header.getUint32(8) !== 13 || header.getUint32(12) !== 0x49484452) {
    return { ok: false, code: "invalid_png" };
  }

  let crc = 0xffffffff;
  for (let i = 12; i < 29; i++) {
    crc ^= bytes[i]!;
    for (let bit = 0; bit < 8; bit++) {
      crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
    }
  }
  if (((crc ^ 0xffffffff) >>> 0) !== header.getUint32(29)) {
    return { ok: false, code: "invalid_png" };
  }

  const width = header.getUint32(16);
  const height = header.getUint32(20);
  if (width === 0 || height === 0 || width > 0x7fffffff || height > 0x7fffffff) {
    return { ok: false, code: "invalid_png" };
  }
  if (width < minimum.width || height < minimum.height) {
    return { ok: false, code: "image_too_small", width, height };
  }
  return { ok: true, width, height };
}
