import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { registerHooks } from "node:module";
import test from "node:test";
import { crc32, deflateSync } from "node:zlib";

const hook = registerHooks({resolve(specifier,context,next) {
  return next(["./referenceTransferConsent","./imageProviderProtocol","./pngDimensions"].includes(specifier) ? specifier+".ts" : specifier,context);
}});
const {createReferenceTransferConsent} = await import("../src/lib/buzzy/referenceTransferConsent.ts");
const {bindReferenceDispatch,dispatchExactReference} = await import("../src/lib/buzzy/referenceDispatchBoundary.ts");
const {createLockedReferenceImageAdapter} = await import("../src/lib/buzzy/lockedReferenceImageAdapter.ts");
hook.deregister();

const sha = bytes => createHash("sha256").update(bytes).digest("hex");
const target = {endpoint:"https://fake.invalid/v1/images",model:"synthetic-image"};
const inputs = () => ({
  effectivePrompt:"  Retain the original composition.\n",
  output:{format:"png",minimumWidth:1672,minimumHeight:941},
  credential:{identity:"fixture-image-service",version:"v12"},
});
const pngs = [
  Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGOIAgAAXABb2LRWWgAAAABJRU5ErkJggg==","base64"),
  Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGMwAgAANAAzzoMkbwAAAABJRU5ErkJggg==","base64"),
];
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
const request = {ownerId:"synthetic-owner",attemptId:"fixture-attempt"};
function plan() {
  return {...request,purpose:"edit_with_references",providerId:"fixture-provider",
    providerDestinationId:"fixture-destination",metadataPolicy:"preserve",
    references:pngs.map((bytes,i)=>({assetId:i+1,assetVersion:"v1",ownerId:request.ownerId,
      sourceSha256:sha(bytes),preparedBytes:Buffer.from(bytes)}))};
}
const verifiedScope = () => ({ownerId:request.ownerId,jobId:"job-a",sessionId:"session-a",stance:"personal",companyId:null});
function fixture(current=plan(),currentTarget=target,currentInputs=inputs(), scope=verifiedScope()) {
  const approval = bindReferenceDispatch(plan(),target,inputs(),verifiedScope());
  const sent = [];
  let claimed = false, claimCalls = 0;
  const deps = {
    // Synthetic server input, not an authentication or storage test.
    loadVerified:async()=>({plan:current,target:currentTarget,inputs:currentInputs,scope}),
    // Models the contract only, not actual durable/concurrent database behavior.
    claimDurably:async binding=>{
      claimCalls++;
      if (binding.ownerId !== approval.ownerId || binding.attemptId !== approval.attemptId ||
          binding.fingerprint !== approval.fingerprint || JSON.stringify(binding.scope) !== JSON.stringify(approval.scope)) return "blocked";
      if (claimed) return "reconcile_only";
      claimed = true;
      return "won";
    },
    sendOnce:async payload=>{sent.push(payload);return {status:"accepted",output:{contentType:"image/png",bytes:validOutput}};},
  };
  return {deps,sent,approval,claimCalls:()=>claimCalls};
}

test("exact prepared bytes and order, canonical destination and model reach only the claimant's fake transport",async()=>{
  const mutable=plan();
  const exactInputs=inputs();
  exactInputs.credential.extraField="synthetic-extra-field";
  const {deps,sent,approval}=fixture(mutable,{...target,endpoint:"https://FAKE.invalid:443/v1/images"},exactInputs);
  const claim=deps.claimDurably;
  deps.claimDurably=async binding=>{
    assert.deepEqual(binding,approval);
    const decision=await claim(binding);
    mutable.references[0].preparedBytes.fill(0);
    exactInputs.effectivePrompt="changed";
    exactInputs.output.minimumWidth=1;
    exactInputs.credential.version="changed";
    return decision;
  };
  const answers=await Promise.all([dispatchExactReference(request,deps),dispatchExactReference(request,deps)]);
  assert.deepEqual(answers,[{status:"accepted",output:{contentType:"image/png",bytes:validOutput}},"reconcile_only"]);
  assert.equal(sent.length,1);
  assert.equal(sent[0].redirect,"error");
  assert.equal(sent[0].endpoint,target.endpoint);
  assert.equal(sent[0].model,target.model);
  assert.equal(sent[0].effectivePrompt,inputs().effectivePrompt);
  assert.deepEqual(sent[0].output,inputs().output);
  assert.deepEqual(sent[0].credential,inputs().credential);
  assert.ok(Object.isFrozen(sent[0]) && Object.isFrozen(sent[0].output) && Object.isFrozen(sent[0].credential));
  assert.deepEqual(sent[0].references.map(sha),pngs.map(sha));
});

test("owner mismatch, exact digest/order or model/destination changes fail closed",async()=>{
  const reordered=plan();reordered.references.reverse();
  const change=plan();change.references[0].preparedBytes[0]^=1;
  change.references[0].sourceSha256=sha(change.references[0].preparedBytes);
  for (const [candidate,destination,requested] of [
    [reordered,target,request],[change,target,request],
    [plan(),{...target,model:"another-model"},request],
    [plan(),{...target,endpoint:"https://fake.invalid/v2/images"},request],
    [plan(),{...target,endpoint:"https://fake.invalid/v1/images?credential=private"},request],
    [plan(),target,{...request,ownerId:"another-owner"}],
  ]) {
    const {deps,sent}=fixture(candidate,destination);
    assert.equal(await dispatchExactReference(requested,deps),"blocked");
    assert.equal(sent.length,0);
  }
});

test("ambiguous claim never sends and a won claim never resends after timeout or rejected redirect",async()=>{
  const failure=fixture();
  failure.deps.claimDurably=async()=>{throw new Error("fixture commit acknowledgement lost");};
  assert.equal(await dispatchExactReference(request,failure.deps),"reconcile_only");
  assert.equal(failure.sent.length,0);
  for (const response of ["redirect_rejected","timeout"]) {
    const {deps,sent}=fixture();
    deps.sendOnce=async payload=>{
      sent.push(payload);
      assert.equal(payload.redirect,"error");
      if (response==="timeout") throw new DOMException("synthetic timeout","TimeoutError");
      return response;
    };
    assert.equal(await dispatchExactReference(request,deps),"reconcile_only");
    assert.equal(await dispatchExactReference(request,deps),"reconcile_only");
    assert.equal(sent.length,1);
  }
});

test("prompt, requirements and opaque credential identity/version must exactly match approval",async()=>{
  for (const changed of [
    {...inputs(),effectivePrompt:inputs().effectivePrompt.trim()},
    {...inputs(),output:{...inputs().output,minimumWidth:1673}},
    {...inputs(),output:{...inputs().output,minimumHeight:942}},
    {...inputs(),output:{...inputs().output,format:"jpeg"}},
    {...inputs(),credential:{...inputs().credential,identity:"other-identity"}},
    {...inputs(),credential:{...inputs().credential,version:"v13"}},
    {...inputs(),credential:undefined},
    {...inputs(),output:undefined},
    {...inputs(),effectivePrompt:undefined},
    {...inputs(),effectivePrompt:"a".repeat(4001)},
  ]) {
    const {deps,sent}=fixture(plan(),target,changed);
    assert.equal(await dispatchExactReference(request,deps),"blocked");
    assert.equal(sent.length,0);
  }
});

test("an exact v1 approval cannot authorize the current payload",async()=>{
  const legacyPrepared=createReferenceTransferConsent(plan()).receipt.fingerprint;
  const legacy=sha(JSON.stringify(["buzzy-reference-dispatch-v1",legacyPrepared,target.endpoint,target.model]));
  const {deps,sent,approval}=fixture();
  assert.notEqual(approval.fingerprint,legacy);
  deps.claimDurably=async binding=>binding.fingerprint===legacy?"won":"blocked";
  assert.equal(await dispatchExactReference(request,deps),"blocked");
  assert.equal(sent.length,0);
});

const withImage = (bytes, mime = "image/png") => new Response(JSON.stringify({ choices: [{ message: {
  images: [{ image_url: { url: "data:" + mime + ";base64," + bytes.toString("base64") } }],
} }] }));
test("actual locked adapter sends only exact inputs and returns validated native PNG", async () => {
  const f = fixture();
  const calls = [];
  const credential = "fixture-only-key";
  f.deps.sendOnce = createLockedReferenceImageAdapter(async alias => {
    assert.deepEqual(alias, inputs().credential);
    return { ...alias, key: credential };
  }, async (endpoint, options) => {
    calls.push({ endpoint, options });
    return withImage(validOutput);
  });
  const result = await dispatchExactReference(request, f.deps);
  assert.deepEqual(result, { status:"accepted", output:{ contentType:"image/png", bytes:validOutput } });
  assert.notEqual(result.output.bytes, validOutput);
  assert.equal(await dispatchExactReference(request, f.deps), "reconcile_only");
  assert.equal(calls.length, 1);
  const [{endpoint, options}] = calls;
  assert.equal(endpoint, target.endpoint);
  assert.equal(options.redirect, "error");
  assert.equal(options.headers.authorization, "Bearer " + credential);
  const body = JSON.parse(options.body);
  assert.equal(body.model, target.model);
  const [prompt, ...refs] = body.messages[0].content;
  assert.equal(prompt.text, inputs().effectivePrompt);
  assert.deepEqual(refs.map(ref => ref.image_url.url), pngs.map(bytes => "data:image/png;base64," + bytes.toString("base64")));
});

test("adapter fails closed without redirect, timeout, status, bad PNG or credential resend", async () => {
  for (const [describe, response, wantedCalls] of [
    ["redirect", () => new Response(null, { status: 307, headers: { location: "https://other.invalid/" } }), 1],
    ["server error", () => new Response("private provider body", { status: 503 }), 1],
    ["timeout", () => { throw new DOMException("private timeout details", "TimeoutError"); }, 1],
    ["small native result", () => withImage(pngs[0]), 1],
    ["broken PNG", () => withImage(validOutput.subarray(0, 33)), 1],
    ["wrong MIME", () => withImage(validOutput, "image/jpeg"), 1],
    ["wrong credential version", () => { throw Error("transport must not run"); }, 0],
    ["wrong credential identity", () => { throw Error("transport must not run"); }, 0],
    ["missing credential", () => { throw Error("transport must not run"); }, 0],
  ]) {
    const f = fixture();
    let calls = 0;
    f.deps.sendOnce = createLockedReferenceImageAdapter(async alias => {
      if (describe === "missing credential") return null;
      return { identity: describe === "wrong credential identity" ? "other" : alias.identity,
        version: describe === "wrong credential version" ? "other" : alias.version, key: "fake" };
    }, async (_endpoint, options) => {
      calls++;
      assert.equal(options.redirect, "error");
      return response();
    });
    assert.equal(await dispatchExactReference(request, f.deps), "reconcile_only", describe);
    assert.equal(await dispatchExactReference(request, f.deps), "reconcile_only", describe);
    assert.equal(calls, wantedCalls, describe);
  }
});

test("dispatcher will not return a malformed or undersized typed acceptance from an adapter", async () => {
  for (const bytes of [validOutput.subarray(0, 33), pngs[0]]) {
    const f = fixture();
    f.deps.sendOnce = async () => ({ status:"accepted",output:{contentType:"image/png",bytes} });
    assert.equal(await dispatchExactReference(request,f.deps),"reconcile_only");
  }
});

test("locked response cap counts decoded bytes, cancels oversize, and never resends", async () => {
  for (const length of [undefined, "1", "bogus", "17"]) {
    const f = fixture();
    let sends = 0, cancels = 0, pulls = 0;
    f.deps.sendOnce = createLockedReferenceImageAdapter(async alias => ({ ...alias, key: "fixture" }), async () => {
      sends++;
      const body = new ReadableStream({
        pull(controller) {
          pulls++;
          // Keep the stream open so cancellation reaches the underlying source.
          controller.enqueue(Buffer.alloc(9, 32));
        },
        cancel() { cancels++; },
      });
      return new Response(body, { headers: length === undefined ? {} : { "content-length": length } });
    }, 16);
    assert.equal(await dispatchExactReference(request, f.deps), "reconcile_only");
    assert.equal(await dispatchExactReference(request, f.deps), "reconcile_only");
    assert.equal(sends, 1);
    assert.equal(cancels, 1);
    assert.ok(pulls <= 3);
  }
});

test("streamed native PNG still succeeds exactly at the body cap", async () => {
  const f = fixture();
  const json = Buffer.from(await withImage(validOutput).text());
  let offset = 0;
  f.deps.sendOnce = createLockedReferenceImageAdapter(async alias => ({ ...alias, key: "fixture" }), async () => {
    const body = new ReadableStream({
      pull(controller) {
        if (offset >= json.length) { controller.close(); return; }
        const end = Math.min(offset + 11, json.length);
        controller.enqueue(json.subarray(offset, end));
        offset = end;
      },
    });
    return new Response(body, { headers: { "content-length": "1" } });
  }, json.length);
  assert.deepEqual(await dispatchExactReference(request, f.deps),
    { status: "accepted", output: { contentType: "image/png", bytes: validOutput } });
});

test("the canonical loader scope is mandatory and exact; old v2 bindings and client claims are rejected",async()=>{
  const good=verifiedScope();
  const badScopes=[
    null,{...good,ownerId:"someone-else"},{...good,jobId:null,sessionId:null},
    {...good,jobId:" job-a"},{...good,sessionId:undefined},{...good,stance:"unknown"},
    {...good,stance:"company",companyId:null},{...good,companyId:"company-a"},
  ];
  for (const scope of badScopes) {
    const {deps,sent,claimCalls}=fixture(plan(),target,inputs(),scope);
    assert.equal(await dispatchExactReference({...request,scope:good},deps),"blocked");
    assert.equal(claimCalls(),0);
    assert.equal(sent.length,0);
  }
  for (const scope of [
    {...good,jobId:"job-b"},{...good,sessionId:"session-b"},
    {...good,stance:"company",companyId:"company-a"},
  ]) {
    const {deps,sent,claimCalls}=fixture(plan(),target,inputs(),scope);
    assert.equal(await dispatchExactReference({...request,scope:good},deps),"blocked");
    assert.equal(claimCalls(),1);
    assert.equal(sent.length,0);
  }
  const {deps,sent,approval}=fixture();
  const read = deps.loadVerified;
  deps.loadVerified = async value=>{
    assert.deepEqual(value,request);
    return read(value);
  };
  const source=createReferenceTransferConsent(plan()).receipt.fingerprint;
  const value=inputs();
  const v2=sha(JSON.stringify(["buzzy-reference-dispatch-v2",source,target.endpoint,target.model,
    value.effectivePrompt,[value.output.format,value.output.minimumWidth,value.output.minimumHeight],
    [value.credential.identity,value.credential.version]]));
  assert.notEqual(approval.fingerprint,v2);
  deps.claimDurably=async binding=>binding.fingerprint===v2?"won":"blocked";
  assert.equal(await dispatchExactReference({...request,scope:good},deps),"blocked");
  assert.equal(sent.length,0);
  assert.deepEqual(approval.scope,good);
  assert.ok(Object.isFrozen(approval.scope));
});

test("a verified company scope and its exact claim are supported without leaking scope to transport",async()=>{
  const scope={...verifiedScope(),stance:"company",companyId:"company-a"};
  const {deps,sent}=fixture(plan(),target,inputs(),scope);
  const approved=bindReferenceDispatch(plan(),target,inputs(),scope);
  const other=bindReferenceDispatch(plan(),target,inputs(),{...scope,companyId:"company-b"});
  assert.notEqual(approved.fingerprint,other.fingerprint);
  deps.claimDurably=async binding=>{
    assert.deepEqual(binding,approved);
    scope.companyId="changed-after-binding";
    assert.equal(binding.scope.companyId,"company-a");
    return "won";
  };
  assert.equal((await dispatchExactReference(request,deps)).status,"accepted");
  assert.equal(sent.length,1);
  assert.ok(!Object.hasOwn(sent[0],"scope"));
});
