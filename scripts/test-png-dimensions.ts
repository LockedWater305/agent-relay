/** Run: npx tsx scripts/test-png-dimensions.ts */
import assert from "node:assert/strict";
import { crc32, deflateSync } from "node:zlib";
import { checkPngDimensions } from "../src/lib/buzzy/pngDimensions";

const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const check = (bytes: Uint8Array) => checkPngDimensions(bytes, { width: 1, height: 1 });
const invalid = { ok: false, code: "invalid_png" };
function chunk(type: string, data = Buffer.alloc(0)) {
  const b = Buffer.alloc(12 + data.length);
  b.writeUInt32BE(data.length, 0);
  b.write(type, 4);
  data.copy(b, 8);
  b.writeUInt32BE(crc32(b.subarray(4, -4)), b.length - 4);
  return b;
}
function hdr(width: number, height: number, color = 0, depth = 8, interlace = 0) {
  const b = Buffer.alloc(13);
  b.writeUInt32BE(width, 0);
  b.writeUInt32BE(height, 4);
  b.set([depth, color, 0, 0, interlace], 8);
  return chunk("IHDR", b);
}
const idat = (raw: Buffer) => chunk("IDAT", deflateSync(raw));
const finish = chunk("IEND");
const assemble = (...parts: Buffer[]) => Buffer.concat([sig, ...parts]);
function grayscale(width: number, height: number) {
  return assemble(hdr(width, height), idat(Buffer.alloc((width + 1) * height)), finish);
}
const valid = grayscale(1672, 941);
const minimum = { width: 1672, height: 941 };
assert.deepEqual(checkPngDimensions(valid, minimum), { ok: true, width: 1672, height: 941 });
assert.deepEqual(checkPngDimensions(grayscale(1672, 940), minimum), { ok: false, code: "image_too_small", width: 1672, height: 940 });
assert.deepEqual(checkPngDimensions(grayscale(1671, 941), minimum), { ok: false, code: "image_too_small", width: 1671, height: 941 });
assert.deepEqual(check(Buffer.concat([Buffer.alloc(3), grayscale(2560, 1440)]).subarray(3)), { ok: true, width: 2560, height: 1440 });
assert.deepEqual(check(Buffer.from("not png")), invalid);
assert.deepEqual(check(valid.subarray(0, 32)), invalid);
assert.deepEqual(check(valid.subarray(0, 33)), invalid); // Signature and CRC-valid IHDR only.
assert.deepEqual(check(assemble(hdr(1672, 941), finish)), invalid);
assert.deepEqual(check(valid.subarray(0, -12)), invalid); // Missing IEND.
assert.deepEqual(check(valid.subarray(0, -1)), invalid);
assert.deepEqual(check(Buffer.concat([valid, Buffer.of(0)])), invalid);
const badCrc = Buffer.from(valid); badCrc[badCrc.length - 1] ^= 1;
assert.deepEqual(check(badCrc), invalid);
assert.deepEqual(check(assemble(chunk("JUNK", Buffer.alloc(13)), finish)), invalid);
assert.deepEqual(check(assemble(hdr(1, 1), hdr(1, 1), idat(Buffer.alloc(2)), finish)), invalid);
assert.deepEqual(check(assemble(hdr(1, 1), chunk("JUNK"), idat(Buffer.alloc(2)), finish)), invalid);
assert.deepEqual(check(assemble(hdr(1, 1), chunk("acTL"), idat(Buffer.alloc(2)), finish)), invalid);
assert.deepEqual(check(assemble(hdr(1, 1, 6, 2), idat(Buffer.alloc(2)), finish)), invalid); // Illegal RGBA bit depth.
assert.deepEqual(check(assemble(hdr(0, 1), idat(Buffer.alloc(2)), finish)), invalid);
assert.deepEqual(check(assemble(hdr(16_385, 1), idat(Buffer.alloc(2)), finish)), invalid);
assert.deepEqual(check(assemble(hdr(8192, 8192), idat(Buffer.alloc(2)), finish)), invalid); // Pixel cap.
assert.deepEqual(check(assemble(hdr(8192, 2048, 6, 16), idat(Buffer.alloc(2)), finish)), invalid); // Inflate budget.
assert.deepEqual(check(Buffer.alloc(32 * 1024 * 1024 + 1)), invalid);
assert.deepEqual(check(assemble(hdr(1, 1), chunk("IDAT"), finish)), invalid);
assert.deepEqual(check(assemble(hdr(1, 1), chunk("IDAT", Buffer.from("bad zlib")), finish)), invalid);
assert.deepEqual(check(assemble(hdr(1, 1), idat(Buffer.alloc(1)), finish)), invalid); // Too few scanline bytes.
assert.deepEqual(check(assemble(hdr(1, 1), idat(Buffer.alloc(2 * 1024 * 1024)), finish)), invalid); // Inflate overrun.
assert.deepEqual(check(assemble(hdr(1, 1), idat(Buffer.of(5, 0)), finish)), invalid); // Invalid filter.
const z = deflateSync(Buffer.alloc(2));
assert.deepEqual(check(assemble(hdr(1, 1), chunk("IDAT", Buffer.concat([z, Buffer.of(0)])), finish)), invalid);
const partA = chunk("IDAT", z.subarray(0, 3));
const partB = chunk("IDAT", z.subarray(3));
assert.deepEqual(check(assemble(hdr(1, 1), partA, partB, finish)), { ok: true, width: 1, height: 1 });
assert.deepEqual(check(assemble(hdr(1, 1), partA, chunk("tEXt"), partB, finish)), invalid);
const palette = chunk("PLTE", Buffer.of(0, 0, 0, 255, 255, 255));
const indexed = hdr(1, 1, 3, 1);
assert.deepEqual(check(assemble(indexed, palette, idat(Buffer.alloc(2)), finish)), { ok: true, width: 1, height: 1 });
assert.deepEqual(check(assemble(indexed, idat(Buffer.alloc(2)), finish)), invalid);
assert.deepEqual(check(assemble(indexed, idat(Buffer.alloc(2)), palette, finish)), invalid);
assert.deepEqual(check(assemble(indexed, palette, palette, idat(Buffer.alloc(2)), finish)), invalid);
assert.deepEqual(check(assemble(indexed, chunk("PLTE", Buffer.alloc(9)), idat(Buffer.alloc(2)), finish)), invalid);
assert.deepEqual(check(assemble(hdr(1, 1), palette, idat(Buffer.alloc(2)), finish)), invalid);
assert.deepEqual(check(assemble(hdr(2, 2, 0, 8, 1), idat(Buffer.alloc(7)), finish)), { ok: true, width: 2, height: 2 }); // Three active Adam7 passes.
assert.deepEqual(check(assemble(hdr(2, 2, 0, 8, 1), idat(Buffer.alloc(6)), finish)), invalid);
console.log("38 complete PNG validation cases passed");
