/** Run: npx tsx scripts/test-png-dimensions.ts */
import { checkPngDimensions } from "../src/lib/buzzy/pngDimensions";

import assert from "node:assert/strict";
import { crc32 } from "node:zlib";

const minimum = { width: 1672, height: 941 };
function fixture(width: number, height: number) {
  const b = Buffer.alloc(33);
  b.set([137,80,78,71,13,10,26,10]);
  b.writeUInt32BE(13, 8);
  b.write("IHDR", 12);
  b.writeUInt32BE(width, 16);
  b.writeUInt32BE(height, 20);
  b[24] = 8; b[25] = 2;
  b.writeUInt32BE(crc32(b.subarray(12,29)),29);
  return b;
}
const invalid = { ok: false, code: "invalid_png" };
assert.deepEqual(checkPngDimensions(fixture(1672, 941), minimum), {ok:true,width:1672,height:941});
assert.deepEqual(checkPngDimensions(fixture(1672, 940), minimum), {ok:false,code:"image_too_small",width:1672,height:940});
assert.deepEqual(checkPngDimensions(fixture(1671, 941), minimum), {ok:false,code:"image_too_small",width:1671,height:941});
assert.deepEqual(checkPngDimensions(Buffer.from("not png"), minimum), invalid);
assert.deepEqual(checkPngDimensions(fixture(1672,941).subarray(0,32), minimum), invalid);
const wrongChunk = fixture(1672,941); wrongChunk.write("JUNK",12);
assert.deepEqual(checkPngDimensions(wrongChunk, minimum), invalid);
const crcChanged = fixture(1672,941); crcChanged[28] ^= 1;
assert.deepEqual(checkPngDimensions(crcChanged, minimum), invalid);
assert.deepEqual(checkPngDimensions(fixture(0,941), minimum), invalid);
assert.deepEqual(checkPngDimensions(fixture(0x80000000,941), minimum), invalid);
assert.deepEqual(checkPngDimensions(Buffer.concat([Buffer.alloc(3),fixture(2560,1440)]).subarray(3), minimum), {ok:true,width:2560,height:1440});
console.log("10 PNG header checks passed");
