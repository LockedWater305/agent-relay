// Offline only. node --test tests/reference-approval-schema-draft.test.mjs
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";

const table = "beezilla_reference_approval_draft.attempt";
const owner = "synthetic-owner", digest = "4".repeat(64);
test("inert approval schema preserves immutable binding, revocation, expiry and the unique claim", async () => {
  const db = new PGlite();
  try {
    await db.exec(await readFile(new URL("../docs/review-drafts/reference-approval.sql",import.meta.url),"utf8"));
    const insert = (id,interval = "1 minute") => db.query(`INSERT INTO ${table}
      (owner_id,attempt_id,job_id,stance,fingerprint,expires_at)
      VALUES ($1,$2,'fixture-job','personal',$3,clock_timestamp()+$4::interval)`,
      [owner,id,digest,interval]);
    const approve = id => db.query(`UPDATE ${table} SET state='approved',approval_event_id=$3
      WHERE owner_id=$1 AND attempt_id=$2`,[owner,id,"fixture-event:"+id]);
    const claim = (by,id,fp,job="fixture-job") => db.query(`UPDATE ${table} SET state='claimed'
      WHERE owner_id=$1 AND attempt_id=$2 AND fingerprint=$3 AND job_id=$4
      AND session_id IS NULL AND stance='personal' AND company_id IS NULL
      AND state='approved' AND clock_timestamp()<expires_at RETURNING state`,[by,id,fp,job]);
    await insert("normal");
    assert.equal((await claim(owner,"normal",digest)).rows.length,0);
    await assert.rejects(db.query(`UPDATE ${table} SET fingerprint=$2 WHERE attempt_id=$1`,["normal","5".repeat(64)]),/immutable/);
    await approve("normal");
    for (const args of [["different-owner","normal",digest],[owner,"normal","5".repeat(64)],
      [owner,"normal",digest,"wrong-job"]]) {
      assert.equal((await claim(...args)).rows.length,0);
    }
    const attempts = await Promise.all(Array.from({length:4},()=>claim(owner,"normal",digest)));
    assert.equal(attempts.filter(r=>r.rows[0]?.state==="claimed").length,1);
    await assert.rejects(db.query(`UPDATE ${table} SET state='approved' WHERE attempt_id='normal'`),/invalid/);
    await assert.rejects(db.query(`DELETE FROM ${table} WHERE attempt_id='normal'`),/cannot be deleted/);
    assert.equal((await claim(owner,"normal",digest)).rows.length,0);
    await insert("revoked");
    await approve("revoked");
    await db.query(`UPDATE ${table} SET state='revoked' WHERE attempt_id='revoked'`);
    assert.equal((await claim(owner,"revoked",digest)).rows.length,0);
    await assert.rejects(approve("revoked"),/invalid/);
    await insert("expired","2 seconds");
    await insert("unapproved-expired","2 seconds");
    await approve("expired");
    await db.query("SELECT pg_sleep(2.1)");
    assert.equal((await claim(owner,"expired",digest)).rows.length,0);
    await assert.rejects(approve("unapproved-expired"),/invalid/);
    assert.deepEqual((await db.query(`SELECT attempt_id,state FROM ${table} ORDER BY attempt_id`)).rows,
      [{attempt_id:"expired",state:"approved"},{attempt_id:"normal",state:"claimed"},
       {attempt_id:"revoked",state:"revoked"},{attempt_id:"unapproved-expired",state:"prepared"}]);
  } finally { await db.close(); }
});
