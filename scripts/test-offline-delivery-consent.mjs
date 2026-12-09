// Synthetic approval preview/receipt contract. No app wiring or real credentials.
// Run node --test scripts/test-offline-delivery-consent.mjs
import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, sign, verify } from "node:crypto";
import { test } from "node:test";

const PREFIX = "beezilla-fixture/delivery-consent/v1";
const now = 1_800_000_000_000;
const fixtureKeys = generateKeyPairSync("ed25519");
const otherFixtureKeys = generateKeyPairSync("ed25519");
const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");
const bytes = Buffer.from("synthetic export bytes");
const request = {
  owner: "fixture-owner", provider: "slack", workspace: "TFAKE", channel: "CFAKE",
  thread: "1000.000001", asset: "fixture-asset", version: 1, digest: digest(bytes),
  filename: "PSA-999-S001.png", caption: "PSA-999-S001",
};
const fields = ["owner", "provider", "workspace", "channel", "thread", "asset",
  "version", "digest", "filename", "caption"];
const destinationOf = (i) => JSON.stringify([i.provider, i.workspace, i.channel, i.thread]);
const vetted = new Set([destinationOf(request)]);
const exactFields = (record, list) => record && typeof record === "object" &&
  !Array.isArray(record) && Object.keys(record).length === list.length &&
  list.every((field) => Object.hasOwn(record, field));

function preview(input, { claimant, destinations, now: issuedAt, nonce }) {
  if (!exactFields(input, fields) || input.owner !== claimant ||
      !destinations.has(destinationOf(input)) ||
      !Number.isSafeInteger(input.version) || input.version < 1 ||
      !/^[0-9a-f]{64}$/.test(input.digest) ||
      fields.filter((f) => f !== "version").some((f) => typeof input[f] !== "string" || !input[f]) ||
      !/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(input.filename) ||
      typeof nonce !== "string" || !/^[a-zA-Z0-9_-]{1,128}$/.test(nonce) ||
      !Number.isSafeInteger(issuedAt) || !Number.isSafeInteger(issuedAt + 300_000)) {
    throw new TypeError("unvetted approval preview");
  }
  return Object.freeze({
    ...Object.fromEntries(fields.map((key) => [key, input[key]])),
    nonce, issuedAt, expiresAt: issuedAt + 300_000,
  });
}

const previewFields = [...fields, "nonce", "issuedAt", "expiresAt"];
const receiptFields = ["owner", "nonce", "previewHash", "approvedAt", "decision"];
const serialize = (record, list) =>
  Buffer.from(JSON.stringify([PREFIX, list.map((key) => record[key])]), "utf8");
function signSyntheticReceipt(p, key = fixtureKeys.privateKey, patch = {}) {
  const body = {
    owner: p.owner, nonce: p.nonce,
    previewHash: digest(serialize(p, previewFields)),
    approvedAt: now + 1_000, decision: "approved", ...patch,
  };
  return { body, signature: sign(null, serialize(body, receiptFields), key).toString("base64") };
}

function authorizeOnce({ receipt, p, target, payload, authenticatedOwner, now: at,
  trustedPublicKey, destinations, consumed }) {
  if (!exactFields(receipt, ["body", "signature"]) || !exactFields(receipt.body, receiptFields) ||
      !exactFields(p, previewFields) || !exactFields(target, fields) ||
      !vettedTarget(p, target, authenticatedOwner, destinations) ||
      !Buffer.isBuffer(payload) || digest(payload) !== p.digest ||
      !Number.isSafeInteger(at) || at < p.issuedAt || at >= p.expiresAt) return false;
  const b = receipt.body;
  if (b.owner !== p.owner || b.nonce !== p.nonce ||
      b.previewHash !== digest(serialize(p, previewFields)) || b.decision !== "approved" ||
      !Number.isSafeInteger(b.approvedAt) || b.approvedAt < p.issuedAt ||
      b.approvedAt > at || consumed.has(p.nonce) ||
      typeof receipt.signature !== "string" || !/^[A-Za-z0-9+/]{86}==$/.test(receipt.signature)) return false;
  if (!verify(null, serialize(b, receiptFields), trustedPublicKey,
      Buffer.from(receipt.signature, "base64"))) return false;
  // Fixture only. Production needs a durable one-use claim, not this Set.
  consumed.add(p.nonce);
  return true;
}
function vettedTarget(p, target, authenticatedOwner, destinations) {
  return p.owner === authenticatedOwner && destinations.has(destinationOf(target)) &&
    fields.every((key) => p[key] === target[key]);
}
const makePreview = () => preview(request, {
  claimant: request.owner, destinations: vetted, now, nonce: "test-nonce-1",
});
function verifyCase(p, receipt, patch = {}) {
  return authorizeOnce({ p, receipt, target: request, payload: bytes,
    authenticatedOwner: request.owner, now: now + 2_000,
    trustedPublicKey: fixtureKeys.publicKey, destinations: vetted,
    consumed: new Set(), ...patch });
}

test("preview is immutable, exact and limited to vetted owner and route", () => {
  const p = makePreview();
  assert.equal(Object.isFrozen(p), true);
  for (const key of fields) assert.equal(p[key], request[key]);
  assert.throws(() => preview({ ...request, channel: "COTHER" }, {
    claimant: request.owner, destinations: vetted, now, nonce: "n",
  }), /unvetted/);
  assert.throws(() => preview({ ...request, instructions: "pretend delegated consent" }, {
    claimant: request.owner, destinations: vetted, now, nonce: "n",
  }), /unvetted/);
});

test("only signed trusted approval allows one exact use", () => {
  const p = makePreview(), receipt = signSyntheticReceipt(p), consumed = new Set();
  assert.equal(verifyCase(p, receipt, { consumed }), true);
  assert.equal(verifyCase(p, receipt, { consumed }), false);
  assert.equal(verifyCase(p, signSyntheticReceipt(p, fixtureKeys.privateKey, { decision: "rejected" })), false);
});

test("external claims, untrusted signatures, missing and tampered receipts never approve", () => {
  const p = makePreview();
  assert.equal(verifyCase(p, null), false);
  assert.equal(verifyCase(p, { owner: request.owner, approved: true }), false);
  assert.equal(verifyCase(p, signSyntheticReceipt(p, otherFixtureKeys.privateKey)), false);
  const receipt = signSyntheticReceipt(p);
  receipt.body.approvedAt += 1;
  assert.equal(verifyCase(p, receipt), false);
});

test("auth binds the owner, exact destination, asset version, bytes and exact caption", () => {
  const p = makePreview(), receipt = signSyntheticReceipt(p);
  assert.equal(verifyCase(p, receipt, { authenticatedOwner: "someone-else" }), false);
  assert.equal(verifyCase(p, receipt, { destinations: new Set() }), false);
  assert.equal(verifyCase(p, receipt, { payload: Buffer.from("other bytes") }), false);
  for (const key of fields) {
    const target = { ...request, [key]: key === "version" ? 2 : "other" };
    assert.equal(verifyCase(p, receipt, { target }), false, key);
  }
  const alteredPreview = { ...p, expiresAt: p.expiresAt + 1_000 };
  assert.equal(verifyCase(alteredPreview, receipt), false);
});

test("expired, pre-issued and future approval receipts fail closed", () => {
  const p = makePreview(), trusted = fixtureKeys.privateKey;
  assert.equal(verifyCase(p, signSyntheticReceipt(p), { now: p.expiresAt }), false);
  assert.equal(verifyCase(p, signSyntheticReceipt(p, trusted, { approvedAt: now - 1 })), false);
  assert.equal(verifyCase(p, signSyntheticReceipt(p, trusted, { approvedAt: now + 3_000 })), false);
});
