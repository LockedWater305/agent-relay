// Offline: one pure accepted-output helper + inert PostgreSQL schema in PGlite.
// node --test tests/reference-acceptance-ledger.test.mjs
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { registerHooks } from "node:module";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";

const hook = registerHooks({ resolve(specifier, context, next) {
  return next(specifier === "./pngDimensions" ? "./pngDimensions.ts" : specifier, context);
}});
const { deriveReferenceAcceptanceDigest } = await import("../src/lib/buzzy/referenceAcceptanceDigest.ts");
hook.deregister();

const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGOIAgAAXABb2LRWWgAAAABJRU5ErkJggg==","base64");
const limits = {format:"png",minimumWidth:1,minimumHeight:1};
const exact = Object.freeze({ownerId:"fixture-owner",attemptId:"fixture-attempt",fingerprint:"a".repeat(64)});
const attempt = "beezilla_reference_approval_draft.attempt";
const outcomes = "beezilla_reference_approval_draft.outcome";

test("validated PNG evidence can reconcile only the exact claimed attempt, never reopen it",async()=>{
  const db = new PGlite();
  try {
    await db.exec(await readFile(new URL("../docs/review-drafts/reference-approval.sql",import.meta.url),"utf8"));
    const key = b => [b.ownerId,b.attemptId,b.fingerprint];
    await db.query(`INSERT INTO ${attempt}
     (owner_id,attempt_id,fingerprint,job_id,session_id,stance,expires_at)
     VALUES($1,$2,$3,'fixture-job','fixture-session','personal',clock_timestamp()+interval '5 minutes')`,key(exact));
    await db.query(`UPDATE ${attempt} SET state='approved',approval_event_id='fixture-event'
      WHERE owner_id=$1 AND attempt_id=$2 AND fingerprint=$3`,key(exact));
    const claim = async b => (await db.query(`UPDATE ${attempt} SET state='claimed'
      WHERE owner_id=$1 AND attempt_id=$2 AND fingerprint=$3 AND job_id='fixture-job'
      AND session_id='fixture-session' AND stance='personal' AND company_id IS NULL
      AND state='approved' AND clock_timestamp()<expires_at RETURNING fingerprint`,key(b))).rows;
    // Fixture reconciler accepts only closed-set typed outcomes. The raw DB
    // validates binding + digest shape; it cannot attest provenance on its own.
    async function reconcile(binding,result) {
      const digest = deriveReferenceAcceptanceDigest(binding,limits,result);
      if (result !== "reconcile_only" && digest === null) return false;
      const state = digest === null ? "unknown" : "accepted";
      const row = await db.query(`INSERT INTO ${outcomes}
        (owner_id,attempt_id,fingerprint,outcome,evidence_digest)
        VALUES($1,$2,$3,$4,$5) RETURNING outcome,evidence_digest`,[...key(binding),state,digest]);
      return row.rows[0];
    }
    const accepted = {status:"accepted",output:{contentType:"image/png",bytes:png}};
    const digest = deriveReferenceAcceptanceDigest(exact,limits,accepted);
    assert.match(digest ?? "",/^[a-f0-9]{64}$/);
    await assert.rejects(reconcile(exact,accepted),/exact claimed/);
    assert.deepEqual(await claim(exact),[{fingerprint:exact.fingerprint}]);
    assert.equal(await reconcile(exact,{...accepted,output:{...accepted.output,bytes:png.subarray(0,33)}}),false);
    assert.deepEqual((await db.query(`SELECT outcome FROM ${outcomes}`)).rows,[]);
    for(const wrong of [{...exact,fingerprint:"b".repeat(64)},{...exact,ownerId:"wrong-owner"},
      {...exact,attemptId:"wrong-attempt"}]) {
      await assert.rejects(reconcile(wrong,accepted),/exact claimed/);
    }
    assert.deepEqual(await reconcile(exact,"reconcile_only"),{outcome:"unknown",evidence_digest:null});
    assert.deepEqual(await claim(exact),[]);
    assert.deepEqual(await reconcile(exact,accepted),{outcome:"accepted",evidence_digest:digest});
    assert.deepEqual(await claim(exact),[]);
    assert.deepEqual((await db.query(`SELECT fingerprint,state FROM ${attempt}`)).rows,
      [{fingerprint:exact.fingerprint,state:"claimed"}]);
    assert.deepEqual((await db.query(`SELECT fingerprint,outcome,evidence_digest FROM ${outcomes}
      ORDER BY outcome`)).rows,[
      {fingerprint:exact.fingerprint,outcome:"accepted",evidence_digest:digest},
      {fingerprint:exact.fingerprint,outcome:"unknown",evidence_digest:null},
    ]);
  } finally { await db.close(); }
});
