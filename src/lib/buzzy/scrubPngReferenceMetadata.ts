import { checkPngDimensions } from "./pngDimensions";

const critical = new Set(["IHDR", "PLTE", "IDAT", "IEND"]);
const standardColor = new Map([["gAMA", 4], ["cHRM", 32], ["sRGB", 1], ["cICP", 4], ["mDCV", 24], ["cLLI", 8]]);

/**
 * Optional metadata policy for a static PNG already selected for reference use.
 * Keeps critical chunks, valid tRNS and the listed bounded color signals; drops
 * everything else, including ICC profiles, EXIF, text, physical dimensions,
 * thumbnails and unknown private chunks. It never decompresses/re-encodes IDAT
 * or changes sample bytes. Dropping ICC and other display metadata can change
 * appearance in a color-managed renderer; identical rendered pixels are not
 * promised. Not a steganography scrubber. No I/O and not wired into sending.
 */
export function scrubPngReferenceMetadata(bytes: Uint8Array): Uint8Array | null {
  const min = { width: 1, height: 1 };
  if (!checkPngDimensions(bytes, min).ok) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const depth = bytes[24]!;
  const color = bytes[25]!;
  const kept = [bytes.subarray(0, 8)];
  const seen = new Set<string>();
  let paletteEntries = 0;
  let seenData = false;
  for (let i = 8; i < bytes.length;) {
    const length = view.getUint32(i);
    const type = String.fromCharCode(...bytes.subarray(i + 4, i + 8));
    const start = i + 8;
    const end = start + length + 4;
    let keep = critical.has(type);
    if (type === "PLTE") paletteEntries = length / 3;
    if (type === "IDAT") seenData = true;
    if (type === "tRNS") {
      if (seen.has(type) || seenData) return null;
      const maxSample = 2 ** depth - 1;
      const valid = color === 0 ? length === 2 && view.getUint16(start) <= maxSample
        : color === 2 ? length === 6 && [0, 2, 4].every((n) => view.getUint16(start + n) <= maxSample)
        : color === 3 && paletteEntries > 0 && length > 0 && length <= paletteEntries;
      if (!valid) return null;
      keep = true;
    } else if (standardColor.has(type)) {
      const valid = !seen.has(type) && !seenData && !paletteEntries && length === standardColor.get(type)
        && (type !== "sRGB" || bytes[start]! <= 3)
        && (type !== "gAMA" || view.getUint32(start) > 0);
      if (!valid) return null;
      keep = true;
    }
    if (keep) {
      kept.push(bytes.subarray(i, end));
      seen.add(type);
    }
    i = end;
  }
  const sanitized = Buffer.concat(kept);
  return checkPngDimensions(sanitized, min).ok ? sanitized : null;
}
