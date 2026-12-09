// Offline prototype only. Run: node --test scripts/test-pglite-delivery-ledger.mjs
// A single embedded engine serializes SQL; this does not prove multiple process
// contention, live Slack delivery, power-loss recovery, genuinely independent PostgreSQL sessions, or scheduler wiring.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";

const route = { workspace: "TFAKE", channel: "CFAKE", thread: "1000.000001" };
const body = Buffer.from("synthetic PNG placeholder");
const sha = (s) => createHash("sha256").update(s).digest("hex");
const intent = Object.freeze({ owner: "fixture-owner", job: "job-1",
  asset: "asset-1", version: 1, sha256: sha(body), filename: "PSA-999-S001.png",
  comment: "PSA-999-S001", ...route });
const fingerprint = (i) => sha(JSON.stringify([
  i.owner, i.job, i.workspace, i.channel, i.thread,
  i.asset, i.version, i.sha256, i.filename, i.comment,
]));
const approved = (i) => ({ fingerprint: fingerprint(i), approved: true });
const exact = (i, a, bytes) => i.owner && i.job && i.workspace && i.channel &&
  i.thread && a?.approved === true && a.fingerprint === fingerprint(i) &&
  sha(bytes) === i.sha256;
const providerReceipt = (i) => ({
  ...i, confirmed: true, messageId: "1001.000001", fileId: "FFAKE",
});

async function openLedger(options) {
  const db = options ? new PGlite(options) : new PGlite();
  await db.exec(`CREATE TABLE IF NOT EXISTS receipt_fixture (
    owner text NOT NULL, job text NOT NULL, fingerprint text NOT NULL,
    state text NOT NULL CHECK (state IN ('sending','uncertain','confirmed')),
    message_id text, file_id text, PRIMARY KEY(owner,job),
    CHECK ((state = 'confirmed') = (message_id IS NOT NULL AND file_id IS NOT NULL))
  )`);
  return db;
}
async function claim(db, i, approval, bytes) {
  if (!exact(i, approval, bytes)) return { kind: "blocked" };
  const fp = fingerprint(i);
  const inserted = await db.query(`INSERT INTO receipt_fixture(owner,job,fingerprint,state)
    VALUES($1,$2,$3,'sending') ON CONFLICT(owner,job) DO NOTHING RETURNING state`,
    [i.owner, i.job, fp]);
  if (inserted.rows.length) return { kind: "send" };
  const existing = (await db.query(`SELECT fingerprint,state,message_id,file_id
    FROM receipt_fixture WHERE owner=$1 AND job=$2`, [i.owner, i.job])).rows[0];
  if (existing?.fingerprint !== fp) return { kind: "conflict" };
  if (existing.state === "confirmed") return { kind: "confirmed",
    messageId: existing.message_id, fileId: existing.file_id };
  // A stale 'sending' claim may already have hit the provider; never reassign SEND.
  return { kind: existing.state === "sending" ? "pending" : "reconcile_only" };
}
async function markUncertain(db, i) {
  await db.query(`UPDATE receipt_fixture SET state='uncertain'
    WHERE owner=$1 AND job=$2 AND fingerprint=$3 AND state='sending'`,
    [i.owner, i.job, fingerprint(i)]);
}
async function recordConfirmed(db, i, receipt) {
  if (receipt?.confirmed !== true || fingerprint(receipt) !== fingerprint(i) ||
      typeof receipt.messageId !== "string" || !receipt.messageId ||
      typeof receipt.fileId !== "string" || !receipt.fileId) return false;
  return (await db.query(`UPDATE receipt_fixture
    SET state='confirmed', message_id=$4, file_id=$5
    WHERE owner=$1 AND job=$2 AND fingerprint=$3 AND state IN ('sending','uncertain')
    RETURNING state`, [i.owner, i.job, fingerprint(i), receipt.messageId, receipt.fileId])).rows.length === 1;
}

test("only one of eight concurrent claim calls on one embedded engine gets send", async () => {
  const db = await openLedger();
  try {
    const results = await Promise.all(Array.from({ length: 8 },
      () => claim(db, intent, approved(intent), body)));
    assert.equal(results.filter((r) => r.kind === "send").length, 1);
    assert.equal(results.filter((r) => r.kind === "pending").length, 7);
    assert.equal(await recordConfirmed(db, intent, providerReceipt(intent)), true);
    assert.equal(await recordConfirmed(db, intent,
      { ...providerReceipt(intent), messageId: "wrong-replacement" }), false);
    assert.deepEqual(await claim(db, intent, approved(intent), body),
      { kind: "confirmed", messageId: "1001.000001", fileId: "FFAKE" });
  } finally { await db.close(); }
});

test("approval and immutable asset/scope are bound; second approval cannot retarget an already claimed job", async () => {
  const db = await openLedger();
  try {
    assert.equal((await claim(db, intent, null, body)).kind, "blocked");
    assert.equal((await claim(db, intent, approved(intent), Buffer.from("replacement"))).kind, "blocked");
    const missingThread = { ...intent, thread: "" };
    assert.equal((await claim(db, missingThread, approved(missingThread), body)).kind, "blocked");
    assert.equal((await claim(db, intent, approved(intent), body)).kind, "send");
    for (const patch of [{ workspace: "wrong" }, { channel: "wrong" }, { thread: "wrong" },
      { filename: "other.png" }, { comment: "other" }, { asset: "asset-2" }, { version: 2 }]) {
      const retarget = { ...intent, ...patch };
      assert.equal((await claim(db, retarget, approved(intent), body)).kind, "blocked");
      assert.equal((await claim(db, retarget, approved(retarget), body)).kind, "conflict");
    }
  } finally { await db.close(); }
});

test("PGlite snapshot/reopen: uncertain claims stay reconcile-only until exact provider receipt", async () => {
  const initial = await openLedger();
  let snapshot;
  try {
    assert.equal((await claim(initial, intent, approved(intent), body)).kind, "send");
    await markUncertain(initial, intent);
    snapshot = await initial.dumpDataDir();
  } finally { await initial.close(); }
  const restarted = await openLedger({ loadDataDir: snapshot });
  try {
    assert.equal((await claim(restarted, intent, approved(intent), body)).kind, "reconcile_only");
    assert.equal(await recordConfirmed(restarted, intent,
      { ...providerReceipt(intent), thread: "wrong-thread" }), false);
    assert.equal(await recordConfirmed(restarted, intent,
      { ...providerReceipt(intent), confirmed: false }), false);
    assert.equal((await claim(restarted, intent, approved(intent), body)).kind, "reconcile_only");
    assert.equal(await recordConfirmed(restarted, intent, providerReceipt(intent)), true);
    assert.equal((await claim(restarted, intent, approved(intent), body)).kind, "confirmed");
  } finally { await restarted.close(); }
});

test("snapshot/reopen after claim but before uncertain-state write still refuses a second send", async () => {
  const initial = await openLedger();
  let snapshot;
  try {
    assert.equal((await claim(initial, intent, approved(intent), body)).kind, "send");
    snapshot = await initial.dumpDataDir();
  } finally { await initial.close(); }
  const restarted = await openLedger({ loadDataDir: snapshot });
  try {
    assert.equal((await claim(restarted, intent, approved(intent), body)).kind, "pending");
    // Only the recovery coordinator may classify a stale claim as uncertain.
    await markUncertain(restarted, intent);
    assert.equal((await claim(restarted, intent, approved(intent), body)).kind, "reconcile_only");
  } finally { await restarted.close(); }
});


// Each worker imports the installed package, runs the same production-shaped
// fixture functions, and gets only its synthetic fixture and temporary path.
function diskWorker(dbDir, work, expectedStatus = 0) {
  const helperNames = { openLedger, claim, markUncertain, recordConfirmed };
  const helperSource = Object.values(helperNames).map((fn) => fn.toString()).join("\n");
  const variables = [
    `const sha = ${sha.toString()};`,
    `const intent = Object.freeze(${JSON.stringify(intent)});`,
    `const body = Buffer.from(${JSON.stringify(body.toString("base64"))},"base64");`,
    `const fingerprint = ${fingerprint.toString()};`,
    `const approved = ${approved.toString()};`,
    `const exact = ${exact.toString()};`,
    `const providerReceipt = ${providerReceipt.toString()};`,
  ].join("\n");
  const packageUrl = import.meta.resolve("@electric-sql/pglite");
  const source = `import assert from "node:assert/strict";
import { createHash } from "node:crypto";
const { PGlite } = await import(${JSON.stringify(packageUrl)});
${variables}
${helperSource}
const db = await openLedger({ dataDir: process.argv[1] });
try { ${work} } finally { await db.close(); }`;
  const child = spawnSync(process.execPath, ["--input-type=module", "-e", source, dbDir], {
    cwd: process.cwd(), encoding: "utf8", timeout: 30_000,
  });
  assert.ifError(child.error);
  assert.equal(child.signal, null);
  assert.equal(child.status, expectedStatus, child.stderr + child.stdout);
}

function withDisposableDb(run) {
  const dir = mkdtempSync(join(tmpdir(), "beezilla-receipt-ledger-"));
  try { run(join(dir, "database")); }
  finally { rmSync(dir, { recursive: true, force: true }); }
}

test("disk reopen in separate Node processes preserves uncertainty and exact confirmation", () => {
  withDisposableDb((dir) => {
    diskWorker(dir, `
      assert.equal((await claim(db, intent, approved(intent), body)).kind, "send");
      await markUncertain(db, intent);
    `);
    diskWorker(dir, `
      assert.equal((await claim(db, intent, approved(intent), body)).kind, "reconcile_only");
      assert.equal(await recordConfirmed(db, intent,
        { ...providerReceipt(intent), thread: "wrong-thread" }), false);
      assert.equal((await claim(db, intent, approved(intent), body)).kind, "reconcile_only");
      assert.equal(await recordConfirmed(db, intent, providerReceipt(intent)), true);
    `);
    diskWorker(dir, `
      assert.deepEqual(await claim(db, intent, approved(intent), body),
        { kind: "confirmed", messageId: "1001.000001", fileId: "FFAKE" });
    `);
  });
});

test("disk reopen after immediate worker exit blocks a second send", () => {
  withDisposableDb((dir) => {
    diskWorker(dir, `
      assert.equal((await claim(db, intent, approved(intent), body)).kind, "send");
      // Deliberately bypass finally/db.close after the awaited SQL claim.
      process.exit(42);
    `, 42);
    diskWorker(dir, `
      assert.equal((await claim(db, intent, approved(intent), body)).kind, "pending");
      await markUncertain(db, intent);
      assert.equal((await claim(db, intent, approved(intent), body)).kind, "reconcile_only");
    `);
  });
});
