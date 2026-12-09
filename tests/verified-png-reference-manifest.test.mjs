import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { registerHooks } from "node:module";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";

const hook = registerHooks({ resolve(specifier, context, next) {
  return next(specifier === "./pngDimensions" ? "./pngDimensions.ts" : specifier, context);
}});
const { loadVerifiedPngReferenceManifest: load } = await import("../src/lib/buzzy/verifiedPngReferenceManifest.ts");
hook.deregister();

const one = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGOIAgAAXABb2LRWWgAAAABJRU5ErkJggg==", "base64");
const two = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGMwAgAANAAzzoMkbwAAAABJRU5ErkJggg==", "base64");
const sha = bytes => createHash("sha256").update(bytes).digest("hex");
const scope = { ownerId: "synthetic-owner", jobId: "synthetic-job", sessionId: "synthetic-session" };

test("actual Postgres-compatible 0048+0052 preload enforces full exact scope before returning bodies", async () => {
  const db = new PGlite();
  try {
    for (const file of ["0048_buzzy_assets.sql", "0052_buzzy_project_deliverables.sql"]) {
      await db.exec(await readFile(new URL("../migrations/" + file, import.meta.url), "utf8"));
    }
    const insert = async (id, body, owner, job, session, hash = sha(body), bytes = body.byteLength) => {
      await db.query(`INSERT INTO buzzy_assets (id,user_id,job_id,session_id,sha256,filename,rel_path,content_type,bytes,body)
        VALUES ($1,$2,$3,$4,$5,'fixture.png','fixture.png','image/png',$6,$7)`, [id,owner,job,session,hash,bytes,body]);
    };
    await insert(1,one,scope.ownerId,scope.jobId,scope.sessionId);
    await insert(2,two,scope.ownerId,scope.jobId,scope.sessionId);
    await insert(3,one,"other-owner",scope.jobId,scope.sessionId);
    await insert(4,one,scope.ownerId,scope.jobId,"other-session", "a".repeat(64));
    await insert(5,one,scope.ownerId,null,null,"b".repeat(64));
    await insert(6,one,scope.ownerId,"other-job",scope.sessionId,"c".repeat(64));
    await insert(7,two,scope.ownerId,scope.jobId,scope.sessionId,"d".repeat(64),two.byteLength+1);
    const over = new Uint8Array(6*1024*1024+1);
    await insert(8,over,scope.ownerId,scope.jobId,scope.sessionId);
    const aggregate = new Uint8Array(6*1024*1024);
    for (const id of [9,10,11]) { aggregate[0]=id; await insert(id, aggregate,scope.ownerId,scope.jobId,scope.sessionId); }
    await insert(12,one,"loose-owner",null,"loose-session");
    const totals = [];
    const sql = { async query(statement, args) {
      const { rows } = await db.query(statement, args);
      totals.push(rows.length);
      return rows;
    }};
    const manifest = await load(sql, scope, [2,1]);
    assert.deepEqual(manifest.map(x=>[x.assetId,x.assetVersion]),[[2,"sha256:"+sha(two)],[1,"sha256:"+sha(one)]]);
    assert.deepEqual(manifest.map(x=>Buffer.from(x.sourceBytes)),[two,one]);
    for (const id of [3,4,5,6,7,8,90]) {
      assert.equal(await load(sql,scope,[2,id]),null);
      assert.equal(totals.at(-1),0,"no bodies for an incomplete scoped set");
    }
    assert.equal(await load(sql,scope,[9,10,11]),null);
    assert.equal(totals.at(-1),0,"aggregate rejected before returning bodies");
    assert.equal(await load(sql,{...scope,jobId:null,sessionId:null},[5]),null);
    assert.equal(await load(sql,{...scope,sessionId:null},[1]),null);
    assert.equal(totals.at(-1),0,"job-only is not authorization for a session-bound row");
    assert.equal((await load(sql,{ownerId:"loose-owner",jobId:null,sessionId:"loose-session"},[12]))[0].assetId,12);
  } finally { await db.close(); }
});

test("same-record digest, content revision and copying fail closed on changed or wrongly returned bytes", async () => {
  const rows = [{ id: "7", user_id: scope.ownerId, job_id: scope.jobId, session_id: scope.sessionId,
    sha256: sha(one), bytes: one.byteLength, content_type: "image/png", body: Buffer.from(one) }];
  const sql = { query: async () => rows };
  const original = await load(sql,scope,[7]);
  assert.equal(original[0].sourceSha256,sha(one));
  rows[0].body[0] = 0;
  assert.deepEqual(Buffer.from(original[0].sourceBytes),one);
  assert.equal(await load(sql,scope,[7]),null);
  rows[0].body=Buffer.from(two);rows[0].bytes=two.byteLength;rows[0].sha256=sha(two);
  const changed=await load(sql,scope,[7]);
  assert.notEqual(changed[0].assetVersion,original[0].assetVersion);
  rows[0].sha256=sha(one);
  assert.equal(await load(sql,scope,[7]),null);
  rows[0].body=Buffer.from([1,2,3]);rows[0].bytes=3;rows[0].sha256=sha(rows[0].body);
  assert.equal(await load(sql,scope,[7]),null,"valid digest cannot authorize non-PNG content");
  assert.equal(await load({query:async()=>{throw Error("unavailable");}},scope,[7]),null);
});

test("invalid selection or unscoped contexts never query", async () => {
  const sql={query:async()=>assert.fail("unexpected query")};
  for(const input of [null,[],[1,1],["1"],[0],[1,2,3,4,5],[Number.MAX_SAFE_INTEGER+1]]) {
    assert.equal(await load(sql,scope,input),null);
  }
  assert.equal(await load(sql,{...scope,jobId:null,sessionId:null},[1]),null);
});
