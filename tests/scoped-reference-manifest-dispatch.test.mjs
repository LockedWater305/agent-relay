// Offline integration only. Node >=24; PGlite from repo dependencies.
// node --test tests/scoped-reference-manifest-dispatch.test.mjs
import assert from "node:assert/strict";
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

test("scoped database rebuild binds the exact selection and bytes to the locked mock dispatch",async()=>{
  const db = new PGlite();
  try {
    for(const migration of ["0048_buzzy_assets.sql","0052_buzzy_project_deliverables.sql"]) {
      await db.exec(await readFile(new URL("../migrations/"+migration,import.meta.url),"utf8"));
    }
    await db.query(`INSERT INTO buzzy_assets
      (id,user_id,job_id,session_id,sha256,filename,rel_path,content_type,bytes,body)
      VALUES (1,$1,$2,$3,$4,'fixture.png','fixture.png','image/png',$5,$6)`,
      [scope.ownerId,scope.jobId,scope.sessionId,sha(one),one.byteLength,one]);
    const sql = {query:async (statement, args)=>(await db.query(statement,args)).rows};
    let selected = [1];
    async function rebuild(requested) {
      if (requested.ownerId !== scope.ownerId || requested.attemptId !== request.attemptId) return null;
      // Explicit fixed test seam: production must resolve authoritative job,
      // session, order, and approved fingerprint from this owner+attempt.
      const manifest = await loadVerifiedPngReferenceManifest(sql,scope,selected);
      if (!manifest) return null;
      return {target,inputs,scope,plan:{...requested,purpose:"edit_with_references",providerId:"fixture-provider",
        providerDestinationId:"fixture-destination",metadataPolicy:"preserve",
        references:manifest.map(x=>({ownerId:scope.ownerId,assetId:x.assetId,assetVersion:x.assetVersion,
          sourceSha256:x.sourceSha256,preparedBytes:x.sourceBytes}))}};
    }
    const prepared = await rebuild(request);
    const approved = bindReferenceDispatch(prepared.plan, target, inputs, prepared.scope);
    assert.match(approved?.fingerprint ?? "", /^[0-9a-f]{64}$/);
    let won = false, claimAttempts = 0, sends = 0;
    const deps = {loadVerified:rebuild, async claimDurably(binding) {
      claimAttempts++;
      // Injected fake claim. It verifies the v3 tuple but does not establish
      // persistence, authenticated approval, or external delivery.
      if (binding.ownerId !== approved.ownerId || binding.attemptId !== approved.attemptId ||
          binding.fingerprint !== approved.fingerprint || JSON.stringify(binding.scope) !== JSON.stringify(approved.scope)) return "blocked";
      if (won) return "reconcile_only";
      won = true;
      return "won";
    }, sendOnce:createLockedReferenceImageAdapter(
      async alias=>({...alias,key:"synthetic-not-a-secret"}), async (endpoint,options)=>{
        sends++;
        assert.equal(endpoint,target.endpoint);
        assert.equal(options.redirect,"error");
        const body=JSON.parse(options.body);
        assert.equal(body.model,target.model);
        const [prompt,ref] = body.messages[0].content;
        assert.equal(prompt.text,inputs.effectivePrompt);
        assert.equal(ref.image_url.url,"data:image/png;base64,"+one.toString("base64"));
        return new Response(JSON.stringify({choices:[{message:{images:[{image_url:{
          url:"data:image/png;base64,"+validOutput.toString("base64"),
        }}]}}]}));
      })};
    // A legitimate replacement body and matching DB digest still invalidates approval.
    await db.query("UPDATE buzzy_assets SET body=$1, sha256=$2, bytes=$3 WHERE id=1",
      [two,sha(two),two.length]);
    assert.equal(await dispatchExactReference(request,deps),"blocked");
    assert.equal(claimAttempts,1,"changed but valid bytes reached exact-binding comparison");
    assert.equal(sends,0);
    await db.query("UPDATE buzzy_assets SET body=$1, sha256=$2, bytes=$3 WHERE id=1",
      [one,sha(one),one.length]);
    await db.query("UPDATE buzzy_assets SET session_id='other-session' WHERE id=1");
    assert.equal(await dispatchExactReference(request,deps),"blocked");
    await db.query("UPDATE buzzy_assets SET session_id=$1 WHERE id=1",[scope.sessionId]);
    await db.query(`INSERT INTO buzzy_assets
      (id,user_id,job_id,session_id,sha256,filename,rel_path,content_type,bytes,body)
      VALUES (2,$1,$2,$3,$4,'second.png','second.png','image/png',$5,$6)`,
      [scope.ownerId,scope.jobId,scope.sessionId,sha(two),two.byteLength,two]);
    assert.equal(claimAttempts,1,"out-of-scope row never reaches claim");
    selected=[2,1]; // valid scoped change, not just missing or malformed input
    assert.equal(await dispatchExactReference(request,deps),"blocked");
    assert.equal(claimAttempts,2);
    selected=[1];
    assert.equal(await dispatchExactReference({...request,ownerId:"other-owner"},deps),"blocked");
    assert.equal(claimAttempts,2);
    assert.equal(sends,0);
    const result=await dispatchExactReference(request,deps);
    assert.deepEqual(result,{status:"accepted",output:{contentType:"image/png",bytes:validOutput}});
    assert.notEqual(result.output.bytes,validOutput);
    assert.equal(await dispatchExactReference(request,deps),"reconcile_only");
    assert.equal(sends,1);
  } finally { await db.close(); }
});
