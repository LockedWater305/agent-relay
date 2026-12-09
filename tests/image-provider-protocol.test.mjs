import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";

const hook = registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "./imageProviderProtocol" || specifier === "./pngDimensions") return next(specifier + ".ts", context);
    if (specifier === "@/lib/db" && context.parentURL?.endsWith("/art.ts")) {
      return { url: "data:text/javascript,export const getSql = () => { throw Error('Unexpected database access') }", shortCircuit: true };
    }
    return next(specifier, context);
  },
});
const { buildImageProviderRequest, readImageProviderResponse } = await import("../src/lib/buzzy/imageProviderProtocol.ts");
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGOIAgAAXABb2LRWWgAAAABJRU5ErkJggg==";
const imageResponse = (image) => new Response(JSON.stringify({ choices: [{ message: { images: [{ image_url: { url: image } }] } }] }));
const withoutMs = ({ ms, ...rest }) => { assert.ok(ms >= 0); return rest; };

test("legacy art with ordinary model and strict PNG opt-in preserves URL, body, headers and parsing", async () => {
  const env = { BZ_CHAT_BASE_URL: "https://fixture.invalid/v1", BZ_CHAT_KEY: "fixture-key", BZ_IMAGE_MODEL: "fixture-model" };
  const old = Object.fromEntries(Object.keys(env).map((key) => [key, process.env[key]]));
  const oldFetch = globalThis.fetch;
  const requests = [];
  const pngData = "data:image/png;base64," + PNG;
  try {
    Object.assign(process.env, env);
    globalThis.fetch = async (url, req) => { requests.push([url, req]); return imageResponse(pngData); };
    const { generateImage } = await import("../src/lib/buzzy/art.ts");
    const prompt = "x".repeat(4001);
    assert.deepEqual(withoutMs(await generateImage(prompt)), {
      ok: true, bytes: Buffer.from(PNG, "base64"), contentType: "image/png", model: env.BZ_IMAGE_MODEL,
    });
    assert.equal(requests[0][0], env.BZ_CHAT_BASE_URL + "/chat/completions");
    const { signal, ...wire } = requests[0][1];
    assert.ok(signal instanceof AbortSignal);
    assert.deepEqual(wire, {
      method: "POST", headers: { "content-type": "application/json", authorization: "Bearer fixture-key" },
      body: JSON.stringify({
        model: env.BZ_IMAGE_MODEL, messages: [{ role: "user", content: [{ type: "text", text: prompt.slice(0, 4000) }] }],
        modalities: ["image", "text"],
      }),
    });
    const result = withoutMs(await generateImage("strict", { minimumPngDimensions: { width: 2, height: 1 } }));
    assert.deepEqual(result, { ok: false, code: "image_too_small",
      error: "the provider returned 1×1; this image requires at least 2×1 native pixels" });
    assert.equal(requests.length, 2);
  } finally {
    hook.deregister();
    globalThis.fetch = oldFetch;
    for (const [key, value] of Object.entries(old)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});

test("locked seam preserves the exact frozen destination and model and opts into redirect error", () => {
  const target = Object.freeze({ mode: "locked", endpoint: "https://fixture.invalid/exact",
    model: "locked-model", redirect: "error" });
  const signal = AbortSignal.timeout(1_000);
  const refs = Object.freeze(["data:image/png;base64," + PNG, "data:image/png;base64,QQ=="]);
  const req = buildImageProviderRequest(target, "locked-key", "render", refs, signal);
  assert.equal(req.endpoint, target.endpoint);
  assert.equal(req.options.redirect, "error");
  assert.equal(req.options.signal, signal);
  const body = JSON.parse(req.options.body);
  assert.equal(body.model, target.model);
  assert.deepEqual(body.messages[0].content.map((part) => part.image_url?.url).slice(1), refs);
});

test("response seam preserves permissive defaults and existing strict/error behavior", async () => {
  const started = Date.now();
  const jpeg = "data:image/jpeg;base64,QQ==";
  assert.deepEqual(withoutMs(await readImageProviderResponse(imageResponse(jpeg), undefined, "m", started)),
    { ok: true, contentType: "image/jpeg", bytes: Buffer.from("A"), model: "m" });
  assert.equal((await readImageProviderResponse(imageResponse(jpeg), { width: 1, height: 1 }, "m", started)).code, "invalid_png");
  assert.equal((await readImageProviderResponse(imageResponse("data:image/png;base64,QQ=="), { width: 1, height: 1 }, "m", started)).code, "invalid_png");
  assert.equal((await readImageProviderResponse(new Response("not json"), undefined, "m", started)).code, "no_image");
  assert.equal((await readImageProviderResponse(new Response("plan", { status: 402 }), undefined, "m", started)).code, "provider_plan_required");
});
