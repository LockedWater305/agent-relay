import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createReferenceTransferConsent } from "../src/lib/buzzy/referenceTransferConsent.ts";

const h = (bytes) => createHash("sha256").update(bytes).digest("hex");
const ref = (id) => ({
  ownerId: "owner", assetId: id, sourceSha256: h(Buffer.from([id])),
  assetVersion: "v1", preparedBytes: Buffer.from([id]),
});
const make = () => ({
  ownerId: "owner", attemptId: "attempt-a", purpose: "edit_with_references",
  providerId: "approved-provider", providerDestinationId: "locked-destination",
  metadataPolicy: "strip", references: [ref(7), ref(13)],
});
const approval = (receipt, overrides = {}) => ({
  ownerId: "owner", attemptId: receipt.attemptId, confirmedFingerprint: receipt.fingerprint,
  decision: "approve_reference_transfer", ...overrides,
});

test("one explicit authenticated approval authorizes one exact attempt only", () => {
  const gate = createReferenceTransferConsent(make());
  assert.equal(gate.claim(make()), false);
  assert.equal(gate.approve("approve_reference_transfer"), false);
  assert.equal(gate.approve(approval(gate.receipt, { decision: "model_text" })), false);
  assert.equal(gate.approve(approval(gate.receipt, { ownerId: "someone else" })), false);
  assert.equal(gate.approve(approval(gate.receipt, { attemptId: "other" })), false);
  assert.equal(gate.approve(approval(gate.receipt, { confirmedFingerprint: "other" })), false);
  assert.equal(gate.approve(approval(gate.receipt)), true);
  assert.equal(gate.approve(approval(gate.receipt)), false);
  assert.equal(gate.claim(make()), true);
  assert.equal(gate.claim(make()), false);
});

test("approval does not transfer across metadata policy, order, payload, version, purpose or destination", () => {
  const gate = createReferenceTransferConsent(make());
  assert.equal(gate.approve(approval(gate.receipt)), true);
  for (const current of [
    { ...make(), metadataPolicy: "preserve" },
    { ...make(), purpose: "generate_with_references" },
    { ...make(), providerId: "other" },
    { ...make(), providerDestinationId: "other" },
    { ...make(), attemptId: "other" },
    { ...make(), references: [ref(13), ref(7)] },
    { ...make(), references: [ref(7), ref(9)] },
    { ...make(), references: [{ ...ref(7), assetVersion: "v2" }, ref(13)] },
    { ...make(), references: [{ ...ref(7), sourceSha256: h(Buffer.from([99])) }, ref(13)] },
    { ...make(), references: [{ ...ref(7), preparedBytes: Buffer.from([99]) }, ref(13)] },
  ]) assert.equal(gate.claim(current), false);
  assert.equal(gate.claim(make()), true);
});

test("validates server plan shape, same owner, caps, and source match in preserve mode", () => {
  for (const current of [
    { ...make(), references: [{ ...ref(7), ownerId: "foreign" }] },
    { ...make(), references: [ref(7), ref(7)] },
    { ...make(), references: [] },
    { ...make(), references: [1, 2, 3, 4, 5].map(ref) },
    { ...make(), references: [{ ...ref(7), preparedBytes: Buffer.alloc(6 * 1024 * 1024 + 1) }] },
    { ...make(), references: [1, 2, 3].map((id) => ({ ...ref(id), preparedBytes: Buffer.alloc(6 * 1024 * 1024) })) },
    { ...make(), metadataPolicy: "preserve", references: [{ ...ref(7), preparedBytes: Buffer.from([8]) }] },
  ]) assert.equal(createReferenceTransferConsent(current), null);
  assert.ok(createReferenceTransferConsent({ ...make(), metadataPolicy: "preserve" }));
});
