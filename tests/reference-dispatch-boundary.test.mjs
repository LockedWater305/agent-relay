import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { registerHooks } from "node:module";
import test from "node:test";

const hook = registerHooks({resolve(specifier,context,next) {
  return next(specifier === "./referenceTransferConsent" ? "./referenceTransferConsent.ts" : specifier,context);
}});
const {createReferenceTransferConsent} = await import("../src/lib/buzzy/referenceTransferConsent.ts");
const {bindReferenceDispatch,dispatchExactReference} = await import("../src/lib/buzzy/referenceDispatchBoundary.ts");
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
const request = {ownerId:"synthetic-owner",attemptId:"fixture-attempt"};
function plan() {
  return {...request,purpose:"edit_with_references",providerId:"fixture-provider",
    providerDestinationId:"fixture-destination",metadataPolicy:"preserve",
    references:pngs.map((bytes,i)=>({assetId:i+1,assetVersion:"v1",ownerId:request.ownerId,
      sourceSha256:sha(bytes),preparedBytes:Buffer.from(bytes)}))};
}
function fixture(current=plan(),currentTarget=target,currentInputs=inputs()) {
  const approval = bindReferenceDispatch(plan(),target,inputs());
  const sent = [];
  let claimed = false, claimCalls = 0;
  const deps = {
    // Synthetic server input, not an authentication or storage test.
    loadVerified:async()=>({plan:current,target:currentTarget,inputs:currentInputs}),
    // Models the contract only, not actual durable/concurrent database behavior.
    claimDurably:async binding=>{
      claimCalls++;
      if (binding.fingerprint !== approval.fingerprint) return "blocked";
      if (claimed) return "reconcile_only";
      claimed = true;
      return "won";
    },
    sendOnce:async payload=>{sent.push(payload);return "accepted";},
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
  assert.deepEqual(answers.sort(),["accepted","reconcile_only"]);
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

test("an exact v1 approval cannot authorize the v2 payload",async()=>{
  const legacyPrepared=createReferenceTransferConsent(plan()).receipt.fingerprint;
  const legacy=sha(JSON.stringify(["buzzy-reference-dispatch-v1",legacyPrepared,target.endpoint,target.model]));
  const {deps,sent,approval}=fixture();
  assert.notEqual(approval.fingerprint,legacy);
  deps.claimDurably=async binding=>binding.fingerprint===legacy?"won":"blocked";
  assert.equal(await dispatchExactReference(request,deps),"blocked");
  assert.equal(sent.length,0);
});
