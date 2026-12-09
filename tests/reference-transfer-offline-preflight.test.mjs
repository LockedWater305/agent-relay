import { createHash } from "node:crypto";
import { registerHooks } from "node:module";
import { test } from "node:test";
import assert from "node:assert/strict";
import { deflateSync } from "node:zlib";

const hook = registerHooks({
  resolve(specifier, context, nextResolve) {
    return nextResolve(specifier === "./pngDimensions" && /\/(?:ownedPngReferences|scrubPngReferenceMetadata)\.ts$/.test(context.parentURL || "")
      ? "./pngDimensions.ts" : specifier, context);
  },
});
const { prepareOwnedPngReferences } = await import("../src/lib/buzzy/ownedPngReferences.ts");
const { scrubPngReferenceMetadata } = await import("../src/lib/buzzy/scrubPngReferenceMetadata.ts");
const { createReferenceTransferConsent } = await import("../src/lib/buzzy/referenceTransferConsent.ts");
hook.deregister();

const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const encode = (type, payload) => {
  const data = Buffer.concat([Buffer.from(type), payload]);
  let crc = 0xffffffff;
  for (const value of data) {
    crc ^= value;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  const size = Buffer.alloc(4), checksum = Buffer.alloc(4);
  size.writeUInt32BE(payload.length);
  checksum.writeUInt32BE((crc ^ 0xffffffff) >>> 0);
  return Buffer.concat([size, data, checksum]);
};
function png(pixel, withPrivateMetadata) {
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    encode("IHDR", Buffer.from([0, 0, 0, 1, 0, 0, 0, 1, 8, 0, 0, 0, 0])),
    ...(withPrivateMetadata ? [encode("tEXt", Buffer.from("Author\0Synthetic private note " + pixel))] : []),
    encode("IDAT", deflateSync(Buffer.from([0, pixel]))),
    encode("IEND", Buffer.alloc(0)),
  ]);
}

test("offline preflight binds ordered owned PNGs to exact post-scrub bytes, without provider egress", async () => {
  const ownerId = "synthetic-owner";
  const original = new Map([[17, png(50, true)], [42, png(90, true)], [99, png(100, true)]]);
  const selected = [42, 17];
  const sql = {
    async query(statement, [owner, selection]) {
      assert.match(statement, /WHERE a\.user_id = \$1/);
      assert.equal(owner, ownerId);
      assert.deepEqual(JSON.parse(selection), selected);
      // Storage rows intentionally arrive in a different order.
      return [...original].filter(([id]) => JSON.parse(selection).includes(id)).map(([id, body]) => ({
        id, content_type: "image/png", bytes: body.length, body,
      }));
    },
  };
  const prepared = await prepareOwnedPngReferences(sql, ownerId, selected);
  assert.equal(prepared.ok, true);
  assert.equal(prepared.referenceImages.length, 2);
  const unmodified = prepared.referenceImages.map((url) => {
    assert.ok(url.startsWith("data:image/png;base64,"));
    return Buffer.from(url.slice("data:image/png;base64,".length), "base64");
  });
  assert.deepEqual(unmodified, selected.map((id) => original.get(id)));
  const clean = unmodified.map(scrubPngReferenceMetadata);
  assert.deepEqual(clean, [png(90, false), png(50, false)]);
  assert.ok(clean.every((bytes) => !bytes.includes(Buffer.from("Synthetic private note"))));

  const references = selected.map((assetId, i) => ({
    ownerId, assetId, sourceSha256: sha(original.get(assetId)), assetVersion: "synthetic-v1", preparedBytes: clean[i],
  }));
  const plan = {
    ownerId, attemptId: "offline-reference-proof", purpose: "edit_with_references",
    providerId: "fixture-provider", providerDestinationId: "fixture-destination", metadataPolicy: "strip", references,
  };
  const gate = createReferenceTransferConsent(plan);
  assert.ok(gate);
  assert.equal(gate.receipt.fingerprint, sha(JSON.stringify([
    "buzzy-reference-transfer-v1", ownerId, plan.attemptId, plan.purpose,
    plan.providerId, plan.providerDestinationId, "strip",
    [[42, sha(png(90, true)), "synthetic-v1", sha(png(90, false))],
     [17, sha(png(50, true)), "synthetic-v1", sha(png(50, false))]],
  ])));
  assert.equal(gate.claim(plan), false);
  assert.equal(gate.approve({
    ownerId, attemptId: plan.attemptId, decision: "approve_reference_transfer",
    confirmedFingerprint: gate.receipt.fingerprint,
  }), true);
  assert.equal(gate.claim({ ...plan, references: [...references].reverse() }), false);
  assert.equal(gate.claim({
    ...plan, references: references.map((ref, i) => ({ ...ref, preparedBytes: unmodified[i] })),
  }), false);
  assert.equal(gate.claim(plan), true);
  assert.equal(gate.claim(plan), false);
});
