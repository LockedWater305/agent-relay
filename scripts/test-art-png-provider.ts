/** Run with the repo TS harness: npx tsx scripts/test-art-png-provider.ts */
import assert from "node:assert/strict";
import { crc32, deflateSync } from "node:zlib";

function pngChunk(type: string, data: Buffer) {
  const prefix = Buffer.alloc(8);
  prefix.writeUInt32BE(data.length);
  prefix.write(type, 4);
  const suffix = Buffer.alloc(4);
  suffix.writeUInt32BE(crc32(Buffer.concat([prefix.subarray(4), data])));
  return Buffer.concat([prefix, data, suffix]);
}

function png(width: number, height: number) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // grayscale, 8-bit
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", deflateSync(Buffer.alloc((width + 1) * height))),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

const realFetch = globalThis.fetch;
const key = process.env.BZ_CHAT_KEY;
const base = process.env.BZ_CHAT_BASE_URL;
const fixture = png(1672, 941);
const short = png(1672, 940);
let payload = fixture;
let mime = "image/png";
let calls = 0;
try {
  process.env.BZ_CHAT_KEY = "fixture-only";
  process.env.BZ_CHAT_BASE_URL = "https://fixture.invalid/v1";
  globalThis.fetch = async (input) => {
    assert.equal(String(input), "https://fixture.invalid/v1/chat/completions");
    calls++;
    return Response.json({
      choices: [{ message: { images: [{ image_url: { url: `data:${mime};base64,${payload.toString("base64")}` } }] } }],
    });
  };

  const { generateImage } = await import("../src/lib/buzzy/art");
  const opts = { minimumPngDimensions: { width: 1672, height: 941 } };
  let result = await generateImage("valid", opts);
  assert.equal(result.ok, true);
  assert.deepEqual(result.bytes, fixture);
  assert.equal(result.contentType, "image/png");

  payload = short;
  result = await generateImage("undersize", opts);
  assert.equal(result.ok, false);
  assert.equal(result.code, "image_too_small");
  assert.match(result.error ?? "", /1672×940/);
  assert.equal(result.bytes, undefined);

  payload = Buffer.from("<html>not a PNG</html>");
  result = await generateImage("spoofed", opts);
  assert.equal(result.ok, false);
  assert.equal(result.code, "invalid_png");
  assert.equal(result.bytes, undefined);

  mime = "image/jpeg";
  result = await generateImage("wrong MIME", opts);
  assert.equal(result.ok, false);
  assert.equal(result.code, "invalid_png");

  payload = fixture.subarray(0, 33);
  mime = "image/png";
  result = await generateImage("CRC-valid IHDR without image data", opts);
  assert.equal(result.ok, false);
  assert.equal(result.code, "invalid_png");
  assert.equal(result.bytes, undefined);

  payload = short;
  result = await generateImage("default behavior unchanged");
  assert.equal(result.ok, true);
  assert.deepEqual(result.bytes, short);

  result = await generateImage("invalid constraints", { minimumPngDimensions: { width: NaN, height: 941 } });
  assert.equal(result.ok, false);
  assert.equal(result.code, "invalid_image_constraints");
  assert.equal(calls, 6); // Invalid constraints are rejected before calling the provider.
  console.log("7 fake-provider cases passed");
} finally {
  globalThis.fetch = realFetch;
  if (key === undefined) delete process.env.BZ_CHAT_KEY; else process.env.BZ_CHAT_KEY = key;
  if (base === undefined) delete process.env.BZ_CHAT_BASE_URL; else process.env.BZ_CHAT_BASE_URL = base;
}
