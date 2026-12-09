/** node scripts/test-chat-image-requirements.mjs */
import assert from "node:assert/strict";
import { buildChatImageRequest } from "../public/buzzy/chat-image-requirements.mjs";

const base = Object.freeze({
  message: "A still in a forest", attemptId: "legacy-attempt", mode: "chat", execute: false,
});
const old = { ...base, imageRequirements: { format: "png", minimumWidth: 1, minimumHeight: 1 } };
assert.deepEqual(buildChatImageRequest(base), { ok: true, body: base });
assert.deepEqual(buildChatImageRequest(old, { enabled: false }), { ok: true, body: base });
assert.deepEqual(buildChatImageRequest(old, { enabled: "true" }), { ok: true, body: base });
assert.ok(old.imageRequirements);
assert.deepEqual(buildChatImageRequest({ ...base, message: "A PNG at least 1672×941" }).body, { ...base, message: "A PNG at least 1672×941" });

const strict = buildChatImageRequest(base, { enabled: true, minimumWidth: " 1672 ", minimumHeight: "941" });
assert.deepEqual(strict, { ok: true, body: { ...base, imageRequirements: { format: "png", minimumWidth: 1672, minimumHeight: 941 } } });
assert.equal(typeof JSON.parse(JSON.stringify(strict.body)).imageRequirements.minimumWidth, "number");
assert.equal(buildChatImageRequest(base, { enabled: true, minimumWidth: 1, minimumHeight: 0x7fffffff }).ok, true);

for (const value of ["", "1e3", "0x10", "1,672", "941.5", "-1", "１２", true, null, NaN, 0, Infinity, 0x80000000]) {
  const bad = buildChatImageRequest(base, { enabled: true, minimumWidth: 1672, minimumHeight: value });
  assert.equal(bad.ok, false);
  assert.equal(Object.hasOwn(bad, "body"), false);
}
assert.equal(buildChatImageRequest(base, { enabled: true, minimumWidth: 0, minimumHeight: 941 }).ok, false);
console.log("Talk PNG request builder tests passed");
