// Fake-only proposed Slack-delivery contract. Run with node --test.
// No runtime dependencies, network, connector credentials, or real recipient IDs.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";

const digestOf = (bytes) => createHash("sha256").update(bytes).digest("hex");
const bytes = Buffer.from("fixture artifact bytes");
const route = { workspace: "TTEST", channel: "CTEST", thread: "1000.000001" };
const intent = { owner: "test-owner", artifact: "asset-1", version: 1,
  sha256: digestOf(bytes), filename: "PSA-999-S001.png",
  comment: "PSA-999-S001", ...route };
const fingerprint = (i) => JSON.stringify([
  i.owner, i.workspace, i.channel, i.thread, i.artifact, i.version,
  i.sha256, i.filename, i.comment,
]);
const approval = (i) => ({ fingerprint: fingerprint(i), approved: true });
const matchingReceipt = (i) => ({ ...i, messageId: "1001.000001",
  fileId: "FTEST", channelDelivery: "confirmed" });
function sameDelivery(receipt, i) {
  return receipt?.channelDelivery === "confirmed" &&
    typeof receipt.messageId === "string" && receipt.messageId.length > 0 &&
    typeof receipt.fileId === "string" && receipt.fileId.length > 0 &&
    fingerprint(receipt) === fingerprint(i);
}
function fixture(transport, ledger = new Map()) {
  const destination = (i) => [i.workspace, i.channel, i.thread].every((v) =>
    typeof v === "string" && v.length > 0);
  return async (i, a, assetBytes) => {
    if (!destination(i) || a?.approved !== true ||
      a.fingerprint !== fingerprint(i) || digestOf(assetBytes) !== i.sha256) {
      return { state: "blocked" };
    }
    const key = fingerprint(i);
    const prior = ledger.get(key);
    if (prior?.state === "confirmed" || prior?.state === "sending") return prior;
    // A real implementation needs an atomic durable unique claim, not this Map.
    ledger.set(key, { state: "sending" });
    let receipt;
    try {
      receipt = prior ? await transport.reconcile(i) : await transport.send(i);
    } catch {
      // A timeout may mean the post succeeded. Never resend without proof.
    }
    const result = sameDelivery(receipt, i) ?
      { state: "confirmed", receipt } : { state: "unconfirmed" };
    ledger.set(key, result);
    return result;
  };
}

test("rejects missing approval, missing thread, changed scope or changed bytes before transport", async () => {
  const send = () => assert.fail("transport ran without scoped approval");
  const deliver = fixture({ send, reconcile: send });
  assert.equal((await deliver(intent, undefined, bytes)).state, "blocked");
  for (const field of ["owner", "workspace", "channel", "thread", "artifact", "version", "filename", "comment"]) {
    assert.equal((await deliver({ ...intent, [field]: "changed" }, approval(intent), bytes)).state, "blocked");
  }
  const noThread = { ...intent, thread: "" };
  assert.equal((await deliver(noThread, approval(noThread), bytes)).state, "blocked");
  assert.equal((await deliver(intent, approval(intent), Buffer.from("other bytes"))).state, "blocked");
});

test("one concurrent claim sends only once and subsequent calls return its matching receipt", async () => {
  let finish, sends = 0;
  const deliver = fixture({
    send(i) { sends++; return new Promise((resolve) => { finish = () => resolve(matchingReceipt(i)); }); },
    reconcile() { assert.fail("confirmed delivery should not be reconciled"); },
  });
  const first = deliver(intent, approval(intent), bytes);
  assert.equal((await deliver(intent, approval(intent), bytes)).state, "sending");
  finish();
  assert.deepEqual(await first, { state: "confirmed", receipt: matchingReceipt(intent) });
  assert.deepEqual(await deliver(intent, approval(intent), bytes), await first);
  assert.equal(sends, 1);
});

test("timeout survives worker replacement; mismatched receipt is never accepted or automatically resent", async () => {
  const ledger = new Map();
  let sends = 0, checks = 0;
  const provider = {
    send() { sends++; throw new Error("ambiguous timeout"); },
    reconcile(i) {
      checks++;
      if (checks === 1) return { ...matchingReceipt(i), thread: "wrong-thread" };
      return matchingReceipt(i);
    },
  };
  assert.equal((await fixture(provider, ledger)(intent, approval(intent), bytes)).state, "unconfirmed");
  assert.equal((await fixture(provider, ledger)(intent, approval(intent), bytes)).state, "unconfirmed");
  assert.equal((await fixture(provider, ledger)(intent, approval(intent), bytes)).state, "confirmed");
  assert.equal(sends, 1);
  assert.equal(checks, 2);
});

test("an upload acceptance without matching visible post IDs is not confirmed", async () => {
  for (const partial of [
    { channelDelivery: "accepted" }, { messageId: "" }, { fileId: undefined },
    { filename: "other.png" }, { comment: "other" }, { channel: "other" },
  ]) {
    const deliver = fixture({ send: (i) => ({ ...matchingReceipt(i), ...partial }) });
    assert.equal((await deliver(intent, approval(intent), bytes)).state, "unconfirmed");
  }
});
