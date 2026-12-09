import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { registerHooks } from "node:module";
import { test } from "node:test";

// Tests the real provider adapter only, deliberately not a fake consent-to-send dispatcher.
test("actual image adapter puts ordered PNG payloads on the configured transport once", async () => {
  const keys = ["BZ_CHAT_KEY", "BZ_CHAT_BASE_URL", "BZ_IMAGE_MODEL"];
  const values = keys.map((key) => process.env[key]);
  const previousFetch = globalThis.fetch;
  const endpoint = "https://fixture.invalid/v1";
  const model = "fixture-image-model";
  process.env.BZ_CHAT_KEY = "synthetic-key";
  process.env.BZ_CHAT_BASE_URL = endpoint;
  process.env.BZ_IMAGE_MODEL = model;
  const hook = registerHooks({
    resolve(specifier, context, nextResolve) {
      if (specifier === "./pngDimensions" && context.parentURL?.endsWith("/imageProviderProtocol.ts")) return nextResolve("./pngDimensions.ts", context);
      if (context.parentURL?.endsWith("/art.ts")) {
        if (specifier === "./imageProviderProtocol") return nextResolve("./imageProviderProtocol.ts", context);
        if (specifier === "./pngDimensions") return nextResolve("./pngDimensions.ts", context);
        if (specifier === "@/lib/db") {
          return { url: "data:text/javascript,export const getSql = () => { throw Error('Unexpected database access') }", shortCircuit: true };
        }
      }
      return nextResolve(specifier, context);
    },
  });
  try {
    const pngs = [
      Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGOIAgAAXABb2LRWWgAAAABJRU5ErkJggg==", "base64"),
      Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGMwAgAANAAzzoMkbwAAAABJRU5ErkJggg==", "base64"),
    ];
    const refStrings = pngs.map((bytes) => "data:image/png;base64," + bytes.toString("base64"));
    const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
    const capture = [];
    globalThis.fetch = async (url, options) => {
      // This is the only transport: the fixture never calls the previous fetch.
      capture.push({ url, body: JSON.parse(options.body), signal: options.signal });
      throw new DOMException("Synthetic deadline elapsed", "TimeoutError");
    };
    const { generateImage } = await import("../src/lib/buzzy/art.ts");
    const result = await generateImage("Offline probe", { referenceImages: refStrings, minimumPngDimensions: { width: 1, height: 1 } });
    assert.equal(result.ok, false);
    assert.equal(result.code, "provider_unreachable");
    assert.equal(capture.length, 1);
    assert.equal(capture[0].url, endpoint + "/chat/completions");
    assert.equal(capture[0].body.model, model);
    const serialized = capture[0].body.messages[0].content.filter((item) => item.type === "image_url").map((item) => item.image_url.url);
    assert.deepEqual(serialized, refStrings);
    assert.deepEqual(serialized.map((url) => sha(Buffer.from(url.split(",")[1], "base64"))), pngs.map(sha));
    assert.ok(capture[0].signal instanceof AbortSignal);
  } finally {
    hook.deregister();
    globalThis.fetch = previousFetch;
    for (let i = 0; i < keys.length; i++) {
      if (values[i] === undefined) delete process.env[keys[i]];
      else process.env[keys[i]] = values[i];
    }
  }
});
