/** Run with the repo TS harness: npx tsx scripts/test-chat-png-opt-in.ts */
import assert from "node:assert/strict";

const savedDb = process.env.DATABASE_URL;
delete process.env.DATABASE_URL; // Never touch a configured database in this fixture.
try {
  const { chatLoop, generateChatImage, resolveChatImagePlan } = await import("../src/lib/buzzy/server");
  const fixture = { format: "png", minimumWidth: 1672, minimumHeight: 941 } as const;
  const calls: unknown[][] = [];
  const fakeProvider = async (...args: unknown[]) => {
    calls.push(args);
    return { ok: true };
  };

  // Existing generation has exactly the same provider call (no options).
  const ordinary = resolveChatImagePlan("Draw me a picture of a hill", undefined);
  assert.deepEqual(ordinary, { ok: true, requested: true });
  if (!ordinary.ok) throw new Error("Expected accepted default image intent");
  await generateChatImage("hill", ordinary, fakeProvider);
  assert.deepEqual(calls.pop(), ["hill"]);
  assert.deepEqual(resolveChatImagePlan("PNG 1672 × 941 is a media requirement.", undefined), { ok: true, requested: false });

  const strict = resolveChatImagePlan("Bethlehem at dawn", fixture);
  assert.deepEqual(strict, { ok: true, requested: true, minimum: { width: 1672, height: 941 } });
  if (!strict.ok) throw new Error("Expected accepted typed PNG intent");
  await generateChatImage("Bethlehem", strict, fakeProvider);
  assert.deepEqual(calls.pop(), ["Bethlehem", { minimumPngDimensions: { width: 1672, height: 941 } }]);

  for (const invalid of [
    null,
    [],
    "png",
    { ...fixture, format: "jpeg" },
    { ...fixture, minimumWidth: "1672" },
    { ...fixture, minimumHeight: 0 },
    { ...fixture, minimumHeight: 941.5 },
    { ...fixture, minimumHeight: Infinity },
    { ...fixture, minimumHeight: 0x80000000 },
  ]) {
    assert.equal(resolveChatImagePlan("Bethlehem", invalid).ok, false);
  }

  const invalidTurn = await chatLoop({
    userId: "fixture-user",
    jobId: null,
    sessionId: null,
    message: "Bethlehem at dawn",
    imageRequirements: { ...fixture, minimumHeight: 0 },
  });
  assert.equal(invalidTurn.ok, false);
  assert.equal(invalidTurn.code, "invalid_image_requirements");
  assert.equal(calls.length, 0);
  console.log("Chat PNG opt-in cases passed");
} finally {
  if (savedDb === undefined) delete process.env.DATABASE_URL; else process.env.DATABASE_URL = savedDb;
}
