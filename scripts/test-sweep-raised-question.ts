// npx tsx scripts/test-sweep-raised-question.ts
// BeeZilla raised something in the bar at the top, the person pressed OK, and answers it in the chat.
// What she raised goes with that answer: it is kept in the conversation as hers, before their words, and
// the AI that answers reads it there. Once only, never in Lockdown, and never longer than a question is.
// The real chat over a real database; the model is a stand-in.
import assert from "node:assert/strict";
import { H3 } from "h3";

delete process.env.DATABASE_URL;
Object.assign(process.env, {
  VITE_AUTH_ENABLED: "true", BZ_DEFAULT_PLAN: "pro", BZ_CHAT_BASE_URL: "https://house.stand-in.test/v1", BZ_CHAT_KEY: "k", BZ_CHAT_MODEL: "answers",
  BZ_EXTRACT_MODEL: "reads-aside", BZ_SUMMARY_MODEL: "labels",
});
const { getSql, getPglite } = await import("../src/lib/db");
const chat = new H3().all("/**", (await import("../src/lib/buzzy/chat.nitro")).default);

type Said = { role: string; content?: string };
let asked: Said[][] = [];
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  if (url.pathname.endsWith("/models")) return Response.json({ data: [{ id: "answers", context_length: 32000 }] });
  assert.equal(url.hostname, "house.stand-in.test");
  const body = JSON.parse(String(init?.body)) as { model: string; stream?: boolean; messages: Said[] };
  if (body.model === "answers") asked.push(body.messages);
  const content = body.model === "answers" ? "Here is the cheapest one." : "{}";
  if (body.stream) return new Response(`data: ${JSON.stringify({ choices: [{ delta: { content }, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`, { headers: { "content-type": "text/event-stream" } });
  return Response.json({ model: body.model, choices: [{ message: { role: "assistant", content }, finish_reason: "stop" }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } });
}) as typeof fetch;

let pass = 0, fail = 0;
const ok = async (name: string, fn: () => void | Promise<void>) => {
  try { await fn(); pass++; console.log(`  ok   ${name}`); }
  catch (e) { fail++; console.log(`  FAIL ${name}: ${(e as Error).stack?.split("\n").slice(0, 8).join("\n       ")}`); }
};
const HERS = "2 offers for logos came back from the practice Hive.\n\nThe lowest price is 18 trial honey.";

try {
  const sql = await getSql();
  for (const [id, mode] of [["raised", "advocate"], ["raised-locked", "lockdown"]] as const) {
    await sql`INSERT INTO "user" (id, name, email, "emailVerified", "createdAt", "updatedAt") VALUES (${id}, 'Raised test', ${`${id}@example.test`}, true, now(), now())`;
    await sql`INSERT INTO "session" (id, token, "userId", "expiresAt", "createdAt", "updatedAt") VALUES (${`${id}-auth`}, ${`${id}-token`}, ${id}, now() + interval '1 day', now(), now())`;
    await sql`INSERT INTO buzzy_privacy_mode (user_id, mode) VALUES (${id}, ${mode})`;
  }
  const say = async (who: string, session: string, message: string, raised?: unknown) => {
    asked = [];
    await sql`INSERT INTO buzzy_sessions (id, user_id, title) VALUES (${session}, ${who}, 'Kept name') ON CONFLICT DO NOTHING`;
    const res = await chat.fetch(new Request("https://beezilla.test/api/buzzy/chat", { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${who}-token` }, body: JSON.stringify({ message, sessionId: session, raised }) }));
    assert.equal(res.status, 200, await res.clone().text());
    assert.ok(asked.length, "the AI was asked");
    return (await sql<{ role: string; content: string }>`SELECT role, content FROM buzzy_chat_messages WHERE session_id = ${session} ORDER BY created_at, id`).map((r) => [r.role, r.content]);
  };

  await ok("what she raised is kept as hers, before the answer to it", async () => {
    assert.deepEqual(await say("raised", "s-raised", "Tell me about the first one", HERS), [["assistant", HERS], ["user", "Tell me about the first one"], ["assistant", "Here is the cheapest one."]]);
  });
  await ok("and the AI reads it there, so it knows what is being answered", () => {
    const at = asked[0]!.findIndex((m) => m.role === "assistant" && m.content === HERS), mine = asked[0]!.findIndex((m) => m.role === "user" && String(m.content).includes("the first one"));
    assert.ok(at > 0 && mine > at, JSON.stringify(asked[0]!.map((m) => [m.role, String(m.content).slice(0, 60)])));
  });
  await ok("sent again (a second try), it is not there twice", async () => {
    const rows = await say("raised", "s-raised", "And the other?", HERS);
    assert.equal(rows.filter(([, t]) => t === HERS).length, 1);
    assert.equal(rows.length, 5);
  });
  await ok("an ordinary message brings nothing with it, and neither does anything that isn't words", async () => {
    for (const [i, odd] of [undefined, "", "   ", 7, { text: "x" }, null].entries()) assert.deepEqual((await say("raised", `s-odd-${i}`, "Hello there", odd)).map(([r]) => r), ["user", "assistant"], String(odd));
  });
  await ok("it can't be longer than a question is", async () => {
    const rows = await say("raised", "s-long", "Hello there", "a".repeat(9000));
    assert.equal(rows[0]![1]!.length, 1200);
  });
  await ok("in Lockdown nothing from the Hive comes into the conversation", async () => {
    assert.deepEqual((await say("raised-locked", "s-locked", "Hello there", HERS)).map(([r]) => r), ["user", "assistant"]);
    assert.ok(!JSON.stringify(asked).includes("18 trial honey"));
  });
} finally {
  const pg = await getPglite?.().catch(() => null);
  await (pg as { close?: () => Promise<void> } | null)?.close?.();
}
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
