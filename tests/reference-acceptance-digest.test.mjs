import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { registerHooks } from "node:module";
import test from "node:test";

const hook = registerHooks({resolve(specifier,context,next) {
  return next(specifier === "./pngDimensions" ? "./pngDimensions.ts" : specifier,context);
}});
const {deriveReferenceAcceptanceDigest} = await import("../src/lib/buzzy/referenceAcceptanceDigest.ts");
hook.deregister();

const first = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGOIAgAAXABb2LRWWgAAAABJRU5ErkJggg==","base64");
const second = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGMwAgAANAAzzoMkbwAAAABJRU5ErkJggg==","base64");
const binding = {fingerprint:"a".repeat(64)};
const png = {format:"png",minimumWidth:1,minimumHeight:1};
const accepted = (bytes,contentType="image/png") => ({status:"accepted",output:{contentType,bytes}});
const sha = data=>createHash("sha256").update(data).digest("hex");

test("versioned digest is derived only from the exact binding and actual validated PNG metrics",()=>{
  const result=deriveReferenceAcceptanceDigest(binding,png,accepted(first));
  assert.equal(result,sha(JSON.stringify([
    "buzzy-reference-acceptance-v1",binding.fingerprint,"validated-inline-png","image/png",1,1,first.length,sha(first),
  ])));
  assert.equal(deriveReferenceAcceptanceDigest(binding,png,accepted(Uint8Array.from(first))),result);
  const differentBytes=deriveReferenceAcceptanceDigest(binding,png,accepted(second));
  const differentBinding=deriveReferenceAcceptanceDigest({fingerprint:"b".repeat(64)},png,accepted(first));
  for (const other of [differentBytes,differentBinding]) {
    assert.match(other,/^[0-9a-f]{64}$/);
    assert.notEqual(other,result);
  }
});

test("rejects invalid binding, output constraints, MIME, header-only bytes and malformed PNG",()=>{
  const crcBroken=Buffer.from(first);
  crcBroken[32]^=1;
  for (const [b,minimum,result] of [
    [null,png,accepted(first)],[{fingerprint:"A".repeat(64)},png,accepted(first)],
    [{fingerprint:"a".repeat(63)},png,accepted(first)],
    [binding,{...png,minimumWidth:2},accepted(first)],[binding,{...png,minimumHeight:2},accepted(first)],
    [binding,{...png,minimumWidth:0},accepted(first)],[binding,{...png,minimumHeight:NaN},accepted(first)],
    [binding,{...png,format:"jpeg"},accepted(first)],[binding,null,accepted(first)],
    [binding,png,accepted(first,"image/jpeg")],[binding,png,accepted(first.subarray(0,33))],
    [binding,png,accepted(crcBroken)],[binding,png,accepted(first.toString("base64"))],
    [binding,png,accepted(new Uint8Array(32 * 1024 * 1024 + 1))],
  ]) assert.equal(deriveReferenceAcceptanceDigest(b,minimum,result),null);
});

test("unknown, blocked, redirects and other unverified outcomes never produce evidence",()=>{
  for (const outcome of [
    "reconcile_only","blocked","unknown","redirect_rejected",null,undefined,
    {status:"unknown",output:accepted(first).output},{status:"accepted"},
  ]) assert.equal(deriveReferenceAcceptanceDigest(binding,png,outcome),null);
});
