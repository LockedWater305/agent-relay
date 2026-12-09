// Offline fixture only: real PGlite transactions and disk reopen; mock provider only.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { registerHooks } from "node:module";
import { test } from "node:test";
import { crc32, deflateSync } from "node:zlib";
import { PGlite } from "@electric-sql/pglite";

const hook = registerHooks({ resolve(specifier, context, next) {
  const deps = ["./pngDimensions", "./referenceTransferConsent", "./imageProviderProtocol"];
  return next(deps.includes(specifier) ? specifier + ".ts" : specifier, context);
}});
const { loadVerifiedPngReferenceManifest } = await import("../src/lib/buzzy/verifiedPngReferenceManifest.ts");
const { bindReferenceDispatch, dispatchExactReference } = await import("../src/lib/buzzy/referenceDispatchBoundary.ts");
const { createLockedReferenceImageAdapter } = await import("../src/lib/buzzy/lockedReferenceImageAdapter.ts");
hook.deregister();

const one = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGOIAgAAXABb2LRWWgAAAABJRU5ErkJggg==","base64");
const two = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGMwAgAANAAzzoMkbwAAAABJRU5ErkJggg==","base64");
const sha = bytes => createHash("sha256").update(bytes).digest("hex");
function outputPng(width, height) {
  const chunk = (type, payload) => {
    const data = Buffer.concat([Buffer.from(type), payload]);
    const size = Buffer.alloc(4), checksum = Buffer.alloc(4);
    size.writeUInt32BE(payload.length);
    checksum.writeUInt32BE(crc32(data));
    return Buffer.concat([size, data, checksum]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]), chunk("IHDR", header),
    chunk("IDAT", deflateSync(Buffer.alloc((width + 1) * height))), chunk("IEND", Buffer.alloc(0))]);
}
const validOutput = outputPng(1672, 941);

const scope = Object.freeze({ownerId:"synthetic-owner", jobId:"synthetic-job", sessionId:"synthetic-session", stance:"personal", companyId:null});
const request = Object.freeze({ownerId:scope.ownerId, attemptId:"fixture-attempt"});
const target = Object.freeze({endpoint:"https://fake.invalid/v1/images",model:"synthetic-image"});
const inputs = Object.freeze({
  effectivePrompt:"Retain original composition.\n",
  output:Object.freeze({format:"png",minimumWidth:1672,minimumHeight:941}),
  credential:Object.freeze({identity:"synthetic-alias",version:"v1"}),
});

test("v3 approval and reverified manifest claim are atomic in one embedded engine and survive disk reopen",async()=>{
  const dir = mkdtempSync(join(tmpdir(),"bee-v3-reference-claim-"));
  const database = join(dir,"db");
  let db, sends=0, beforeClaim;
  const revokedRequest = Object.freeze({...request,attemptId:"fixture-revoked-attempt"});
  async function rebuild(sql, requested) {
    if (requested.ownerId !== scope.ownerId ||
        ![request.attemptId,revokedRequest.attemptId].includes(requested.attemptId)) return null;
    const manifest = await loadVerifiedPngReferenceManifest(
      {query:async (stmt,params)=>(await sql.query(stmt,params)).rows}, scope,[1]);
    if (!manifest) return null;
    return {target,inputs,scope,plan:{...requested,purpose:"edit_with_references",
      providerId:"fixture-provider",providerDestinationId:"fixture-destination",
      metadataPolicy:"preserve",
      references:manifest.map(x=>({ownerId:scope.ownerId,assetId:x.assetId,
        assetVersion:x.assetVersion,sourceSha256:x.sourceSha256,preparedBytes:x.sourceBytes}))}};
  }
  const bind = value => value && bindReferenceDispatch(value.plan,value.target,value.inputs,value.scope);
  const same = (x,y) => x && x.ownerId===y.ownerId && x.attemptId===y.attemptId &&
     x.fingerprint===y.fingerprint && JSON.stringify(x.scope)===JSON.stringify(y.scope);
  const values = b => [b.ownerId,b.attemptId,b.scope.jobId,b.scope.sessionId,b.scope.stance,b.scope.companyId,b.fingerprint];
  const deps = {loadVerified:async req=>rebuild(db,req),
    async claimDurably(binding) {
      // Hook is fixture plumbing for mutating storage after initial load.
      await beforeClaim?.();
      // Actual SQL transaction (not a fake boolean claim). Re-read through the
      // transaction executor before matching full scope and making the CAS.
      return db.transaction(async tx=>{
        const exact = bind(await rebuild(tx,{ownerId:binding.ownerId,attemptId:binding.attemptId}));
        if (!same(exact,binding)) return "blocked";
        const params=values(binding);
        const match=`owner=$1 AND attempt=$2 AND job=$3 AND session_id=$4
          AND stance=$5 AND company_id IS NOT DISTINCT FROM $6::text AND fingerprint=$7`;
        const claim=await tx.query(`UPDATE fixture_dispatch_approval SET state='sending'
          WHERE ${match} AND state='approved' RETURNING state`,params);
        if (claim.rows.length===1) return "won";
        const prior=await tx.query(`SELECT state FROM fixture_dispatch_approval WHERE ${match}`,params);
        return prior.rows[0]?.state==="sending"?"reconcile_only":"blocked";
      });
    },
    sendOnce:createLockedReferenceImageAdapter(async alias=>({...alias,key:"synthetic-not-secret"}),async (_url,opts)=>{
      sends++;
      assert.equal(opts.redirect,"error");
      const [,ref]=JSON.parse(opts.body).messages[0].content;
      assert.equal(ref.image_url.url,"data:image/png;base64,"+one.toString("base64"));
      return new Response(JSON.stringify({choices:[{message:{images:[{image_url:{
        url:"data:image/png;base64,"+validOutput.toString("base64"),
      }}]}}]}));
    }),
  };
  try {
    db = new PGlite(database);
    for (const m of ["0048_buzzy_assets.sql","0052_buzzy_project_deliverables.sql"]) {
      await db.exec(await readFile(new URL("../migrations/"+m,import.meta.url),"utf8"));
    }
    await db.exec(`CREATE TABLE fixture_dispatch_approval (
      owner text NOT NULL, attempt text NOT NULL, job text, session_id text,
      stance text NOT NULL, company_id text, fingerprint text NOT NULL,
      state text NOT NULL CHECK(state IN ('approved','revoked','sending')),
      PRIMARY KEY(owner,attempt)
    )`);
    await db.query(`INSERT INTO buzzy_assets
      (id,user_id,job_id,session_id,sha256,filename,rel_path,content_type,bytes,body)
      VALUES (1,$1,$2,$3,$4,'synthetic.png','synthetic.png','image/png',$5,$6)`,
      [scope.ownerId,scope.jobId,scope.sessionId,sha(one),one.length,one]);
    for(const req of [request,revokedRequest]){
      const approved=bind(await rebuild(db,req));
      assert.ok(approved);
      await db.query(`INSERT INTO fixture_dispatch_approval VALUES
        ($1,$2,$3,$4,$5,$6,$7,'approved')`,values(approved));
    }
    await db.query("UPDATE fixture_dispatch_approval SET state='revoked' WHERE attempt=$1",
      [revokedRequest.attemptId]);
    assert.equal(await dispatchExactReference(revokedRequest,deps),"blocked");
    for (const stale of [
      async()=>db.query("UPDATE buzzy_assets SET body=$1, sha256=$2, bytes=$3 WHERE id=1",[two,sha(two),two.length]),
      async()=>db.query("UPDATE buzzy_assets SET session_id='other-session' WHERE id=1"),
    ]) {
      beforeClaim=stale;
      assert.equal(await dispatchExactReference(request,deps),"blocked");
      assert.equal(sends,0);
      beforeClaim=undefined;
      await db.query("UPDATE buzzy_assets SET body=$1, sha256=$2, bytes=$3, session_id=$4 WHERE id=1",
        [one,sha(one),one.length,scope.sessionId]);
    }
    const existing=(await db.query("SELECT state FROM fixture_dispatch_approval WHERE attempt=$1",[request.attemptId])).rows;
    assert.deepEqual(existing,[{state:"approved"}]);
    const results=await Promise.all(Array.from({length:4},()=>dispatchExactReference(request,deps)));
    const accepted=results.filter(x=>x?.status==="accepted");
    assert.deepEqual(accepted,[{status:"accepted",output:{contentType:"image/png",bytes:validOutput}}]);
    assert.equal(results.filter(x=>x==="reconcile_only").length,3);
    assert.equal(sends,1);
    await db.close();
    db=new PGlite(database);
    assert.equal(await dispatchExactReference(request,deps),"reconcile_only");
    assert.equal(await dispatchExactReference(revokedRequest,deps),"blocked");
    assert.equal(sends,1);
  } finally {
    if(db && !db.closed) await db.close();
    rmSync(dir,{recursive:true,force:true});
  }
});
