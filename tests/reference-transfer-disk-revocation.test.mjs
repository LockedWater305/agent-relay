// Offline regression; synthetic owner, references, and destination only.
// node --test tests/reference-transfer-disk-revocation.test.mjs
// One embedded PGlite engine for competing calls; child processes open it
// sequentially. This is not concurrent PostgreSQL, power loss, or provider proof.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { createHash } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import { createReferenceTransferConsent } from "../src/lib/buzzy/referenceTransferConsent.ts";

const USER = "fixture-owner", OTHER = "different-fixture-owner";
const APPROVED_AT = 1_000, EXPIRES_AT = 2_000;
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const preparedBytes = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLttAAAAABJRU5ErkJggg==", "base64");
const plan = (attemptId) => ({
  ownerId: USER, attemptId, purpose: "edit_with_references",
  providerId: "fixture-provider", providerDestinationId: "fixture-destination",
  metadataPolicy: "strip",
  references: [{ ownerId: USER, assetId: 42, assetVersion: "fixture-v1",
    sourceSha256: sha(preparedBytes), preparedBytes }],
});
const getFingerprint = (p) => createReferenceTransferConsent(p)?.receipt.fingerprint;

async function approval(db, p, ownerId) {
  const gate = createReferenceTransferConsent(p);
  const fingerprint = gate.receipt.fingerprint;
  if (!gate.approve({ ownerId, attemptId: p.attemptId,
    decision: "approve_reference_transfer", confirmedFingerprint: fingerprint })) return false;
  return (await db.query(`INSERT INTO reference_fixture
     (owner,attempt,fingerprint,approved_at,expires_at,state)
     VALUES ($1,$2,$3,$4,$5,'approved') ON CONFLICT DO NOTHING RETURNING state`,
     [ownerId,p.attemptId,fingerprint,APPROVED_AT,EXPIRES_AT])).rows.length === 1;
}
async function revoke(db, p, ownerId) {
  return (await db.query(`UPDATE reference_fixture SET state='revoked'
     WHERE owner=$1 AND attempt=$2 AND fingerprint=$3 AND state='approved'
     RETURNING state`, [ownerId,p.attemptId,getFingerprint(p)])).rows.length === 1;
}
async function claim(db, p, ownerId, now) {
  const fingerprint = getFingerprint(p);
  if (p.ownerId !== ownerId || !fingerprint || !Number.isSafeInteger(now)) return "blocked";
  // CHECK and claim happen in the same write; a wrong request cannot spend a row.
  const params = [ownerId,p.attemptId,fingerprint,now];
  const won = await db.query(`UPDATE reference_fixture SET state='sending'
    WHERE owner=$1 AND attempt=$2 AND fingerprint=$3 AND state='approved'
      AND approved_at <= $4 AND expires_at > $4 RETURNING state`, params);
  if (won.rows.length) return "send";
  const existing = await db.query(`SELECT state FROM reference_fixture
    WHERE owner=$1 AND attempt=$2 AND fingerprint=$3`, params.slice(0,3));
  return existing.rows[0]?.state === "sending" ? "reconcile_only" : "blocked";
}
const selectStates = async (db) =>
  (await db.query("SELECT attempt,state FROM reference_fixture ORDER BY attempt")).rows;

async function fixtureWorker(dir, phase) {
  const db = new PGlite(dir);
  try {
    await db.exec(`CREATE TABLE IF NOT EXISTS reference_fixture (
      owner TEXT NOT NULL, attempt TEXT NOT NULL, fingerprint TEXT NOT NULL,
      approved_at INTEGER NOT NULL, expires_at INTEGER NOT NULL,
      state TEXT NOT NULL CHECK (state IN ('approved','revoked','sending')),
      PRIMARY KEY(owner,attempt), CHECK(expires_at > approved_at)
    )`);
    const expired = plan("expired"), revoked = plan("revoked"), valid = plan("valid");
    if (phase === "seed") {
      assert.equal(await approval(db, valid, OTHER), false);
      for (const p of [expired, revoked, valid]) assert.equal(await approval(db, p, USER), true);
      assert.equal(await revoke(db, revoked, OTHER), false);
      assert.equal(await revoke(db, revoked, USER), true);
      return;
    }
    if (phase === "crash-after-claim") {
      const replaced = { ...valid, references: valid.references.map((r) =>
        ({ ...r, preparedBytes: Buffer.from("changed prepared bytes") })) };
      assert.ok(getFingerprint(replaced));
      assert.notEqual(getFingerprint(replaced), getFingerprint(valid));
      assert.equal(await claim(db, replaced, USER, 1_500), "blocked");
      assert.equal(await claim(db, { ...valid, metadataPolicy: "preserve" }, USER, 1_500), "blocked");
      assert.equal(await claim(db, valid, OTHER, 1_500), "blocked");
      assert.equal(await claim(db, valid, USER, APPROVED_AT-1), "blocked");
      assert.equal(await claim(db, expired, USER, EXPIRES_AT), "blocked");
      assert.equal(await claim(db, revoked, USER, 1_500), "blocked");
      assert.equal(await approval(db, revoked, USER), false);
      const contenders = await Promise.all(Array.from({length: 8},
        () => claim(db, valid, USER, 1_500)));
      assert.equal(contenders.filter((x) => x === "send").length, 1);
      assert.equal(contenders.filter((x) => x === "reconcile_only").length, 7);
      process.exit(42);  // After awaited SQL claim, before provider or close.
    }
    assert.equal(phase, "recover");
    assert.equal(await approval(db, valid, USER), false);
    assert.equal(await claim(db, valid, USER, 1_500), "reconcile_only");
    assert.equal(await revoke(db, valid, USER), false); // Cannot un-send an ambiguous claim.
    assert.equal(await claim(db, valid, USER, EXPIRES_AT), "reconcile_only");
    assert.equal(await claim(db, revoked, USER, 1_500), "blocked");
    assert.equal(await claim(db, expired, USER, EXPIRES_AT), "blocked");
    assert.deepEqual(await selectStates(db), [
      {attempt:"expired",state:"approved"}, {attempt:"revoked",state:"revoked"},
      {attempt:"valid",state:"sending"},
    ]);
  } finally { await db.close(); }
}
if (process.argv[2] === "--fixture-worker") {
  await fixtureWorker(process.argv[3],process.argv[4]);
} else {
  test("prepared-reference approval revocation and unique claim survive PGlite restart", () => {
    const dir = mkdtempSync(join(tmpdir(),"beezilla-reference-consent-"));
    try {
      for (const [phase, expected] of [["seed",0],["crash-after-claim",42],["recover",0]]) {
        const child = spawnSync(process.execPath,
          [fileURLToPath(import.meta.url),"--fixture-worker",join(dir,"db"),phase],
          {encoding:"utf8",timeout:30_000});
        assert.ifError(child.error);
        assert.equal(child.signal,null);
        assert.equal(child.status,expected,phase+": "+child.stderr+child.stdout);
      }
    } finally { rmSync(dir,{recursive:true,force:true}); }
  });
}
