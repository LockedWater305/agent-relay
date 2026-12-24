/**
 * What each feature means inside the app on a computer (docs/beezilla/DESKTOP-APP.md), asked of the
 * server the way the app's window asks it: BZ_RUNTIME=local, the one owner, no account in the cloud.
 *
 *   the app's mode and the website's are two settings, and everything that shows one says which;
 *   what needs the website says so, with a way forward;
 *   whose AI answers, hears and speaks is judged by the key the app was handed;
 *   setup opens by itself once, and never for someone who already has work here;
 *   the practice Hive, approvals and deleting a conversation work with nobody signed in anywhere.
 *
 * The desktop shell's own rules are in test-sweep-desktop-window.mjs.
 * Run: npx tsx scripts/test-sweep-desktop-features.ts   (run by run-sweep-tests.mjs)
 */
import assert from "node:assert/strict";
import { createCipheriv, createHash, randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { H3 } from "h3";

delete process.env.DATABASE_URL;
for (const k of ["BZ_KEY_SEAL_SECRET", "BETTER_AUTH_SECRET", "AUTH_SECRET", "BZ_CHAT_KEY", "BZ_CHAT_BASE_URL", "BZ_MANAGED_EXPIRED", "BZ_SYNC_CLOUD_URL", "BZ_CLOUD_URL"]) delete process.env[k];
process.env.BZ_RUNTIME = "local";
process.env.BZ_DATA_DIR = mkdtempSync(join(tmpdir(), "bz-desktop-features-"));
process.env.BZ_LOCAL_TOKEN = "the-token-of-this-start";
process.env.BZ_SETUP_FIRST_VISIT = "1";
process.env.BZ_ALLOW_LOCAL_AI_KEY_URL = "1"; // saving a key looks no name up
const ME = "local_owner";
const LOCAL = { BZ_RUNTIME: "local" };
const PASS = "bz1.eyJzdWIiOiJ1In0.c2lnbmF0dXJl";

let pass = 0, fail = 0;
const ok = async (name: string, fn: () => void | Promise<void>) => {
  try { await fn(); pass++; console.log(`  ok   ${name}`); }
  catch (e) { fail++; console.log(`  FAIL ${name}: ${(e as Error).stack ?? e}`); }
};
/** Run with these settings, then put back what was there. */
async function having<T>(env: Record<string, string | undefined>, fn: () => T | Promise<T>): Promise<T> {
  const before = Object.keys(env).map((k) => [k, process.env[k]] as const);
  for (const [k, v] of Object.entries(env)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  try { return await fn(); }
  finally { for (const [k, v] of before) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } }
}
const read = (p: string) => readFileSync(new URL("../" + p, import.meta.url), "utf8");

const { getSql } = await import("../src/lib/db");
const { ensureLocalOwner } = await import("../src/lib/local-owner");
const mode = await import("../src/lib/buzzy/appMode");
const { getModeReply, openBoardsRoute, setMode } = await import("../src/lib/buzzy/openBoards");
const { getSetup, setupRoute } = await import("../src/lib/buzzy/setup");
const { modeChoices, setupSteps } = await import("../src/lib/buzzy/setupSteps");
const { voiceInLockdown } = await import("../src/lib/buzzy/voiceAccount");
const { noteKinds } = await import("../src/lib/buzzy/privacyNotes");
const { ownKeyFor, saveKey, deleteKey, sealSecret } = await import("../src/lib/buzzy/userKeys");
const { boardShareRoute } = await import("../src/lib/buzzy/boardShare");
const { pageShareRoute } = await import("../src/lib/buzzy/pageShare");
const { hiveRoute } = await import("../src/lib/buzzy/hive/route");
const { approvalsRoute } = await import("../src/lib/buzzy/approvals");
const { conversationRoute } = await import("../src/lib/buzzy/deleteConversation");
const { selfKnowledgeNote } = await import("../src/lib/buzzy/self-knowledge");
const pages = (await import("../src/lib/buzzy/pages.nitro")).default;

const sql = await getSql();
await ensureLocalOwner();

console.log("\nTwo modes, never mixed up\n");

await ok("the app says the mode is its own, with nothing linked and nothing connected", async () => {
  const j = (await getModeReply(sql, ME)).body as any;
  assert.deepEqual(j.where, { here: "app", says: mode.APP_MODE_IS_ITS_OWN });
  assert.match(j.where.says, /on this computer/);
  assert.match(j.where.says, /website keeps its own/);
  assert.deepEqual(j.words, mode.APP_MODE_WORDS);
  assert.deepEqual(((await getSetup(sql, ME)).body as any).where, j.where, "setup's mode step says the same");
});
await ok("answering on their BeeZilla account, or linked to it, there is a way to the website's own setting", async () => {
  const url = (await having({ BZ_CHAT_KEY: PASS, BZ_CLOUD_URL: "https://beezilla.example" }, () => mode.modeWhere(sql, ME)))!.link!.url;
  assert.equal(url, "https://beezilla.example/buzzy/setup#mode");
  await sql`INSERT INTO buzzy_sync_link (user_id, cloud_url, token_sealed) VALUES (${ME}, 'https://linked.example', ${sealSecret("device-key")})`;
  assert.deepEqual((await mode.modeWhere(sql, ME))!.link, { label: mode.CHANGE_THE_WEBSITES, url: "https://linked.example/buzzy/setup#mode" });
  await sql`UPDATE buzzy_sync_link SET cloud_url = 'javascript:alert(1)' WHERE user_id = ${ME}`;
  assert.equal((await mode.modeWhere(sql, ME))!.link, undefined, "an address that is no website is not offered");
  await sql`DELETE FROM buzzy_sync_link WHERE user_id = ${ME}`;
});
await ok("on the website nothing is said until a computer is linked, and nothing after it is unlinked", async () => {
  const web = {};
  assert.equal(await mode.modeWhere(sql, "web-user", web), null);
  assert.ok(!("where" in (await getModeReply(sql, "web-user", web)).body) && !("where" in (await getSetup(sql, "web-user", web)).body));
  await sql`INSERT INTO buzzy_sync_devices (id, user_id, name, token_hash) VALUES ('dev_1', 'web-user', 'Laptop', 'h1')`;
  assert.deepEqual(await mode.modeWhere(sql, "web-user", web), { here: "website", says: mode.WEBSITE_MODE_IS_ITS_OWN });
  await sql`UPDATE buzzy_sync_devices SET revoked_at = now() WHERE id = 'dev_1'`;
  assert.equal(await mode.modeWhere(sql, "web-user", web), null);
});
await ok("a question that fails leaves the sentence standing in the app, and nothing on the website", async () => {
  const broken = (async () => { throw new Error("no database"); }) as unknown as typeof sql;
  assert.equal((await mode.modeWhere(broken, ME))!.says, mode.APP_MODE_IS_ITS_OWN);
  assert.equal(await mode.modeWhere(broken, ME, {}), null);
});

console.log("\nWhat needs the website says so\n");

await ok("Open is in view with its reason and a way forward, and choosing it changes nothing", async () => {
  const j = (await getModeReply(sql, ME)).body as any;
  assert.ok(j.openAvailable === false && /no one to share with/.test(j.openSays) && /push .* to the cloud/i.test(j.openSays) && /on the website/.test(j.openSays));
  const r = await setMode(sql, ME, { mode: "open", confirm: true });
  assert.deepEqual([r.status, r.body.code, r.body.mode], [409, "not_available_here", "advocate"]);
});
await ok("sharing a board, a page and looking through shared boards each say where that works", async () => {
  const boards = (await boardShareRoute(sql, ME, "GET", "", new URLSearchParams(), null)).body as any;
  assert.deepEqual(boards.choices.map((c: any) => [c.available, c.code]), Array(3).fill([false, "not_available_here"]));
  const page = (await pageShareRoute(sql, ME, "GET", "preview", new URLSearchParams(), null)).body as any;
  const open = await openBoardsRoute(sql, ME, "GET", "", null);
  for (const says of [boards.choices[0].reason, page.message, String(open.body.error)]) assert.ok(/website/.test(says) && /push/i.test(says), says);
  assert.deepEqual([page.canShare, open.status], [false, 409]);
});
await ok("setup in the app promises nothing that happens on the website only", () => {
  for (const ai of ["beezilla", "own", "none", "expired"] as const) for (const ownKey of [false, true]) {
    const facts = { local: true, ownKey, ai };
    const words = JSON.stringify([setupSteps(facts), modeChoices(facts)]);
    assert.doesNotMatch(words, /stay in your account|It looks through boards|unless you share that board|step 6 .*daily/);
    const step = (id: string) => setupSteps(facts).find((s) => s.id === id)!;
    assert.match(step("background").note!, /only while it's open/);
    assert.match(step("background").note!, /doesn't start with your computer/);
    if (!ownKey) assert.match(step("ai").lead, /app's Settings window/);
    assert.match(modeChoices(facts)[2]!.aware, /works on the website only/);
  }
  const web = JSON.stringify([setupSteps({ local: false, ownKey: false }), modeChoices({ local: false, ownKey: false })]);
  assert.doesNotMatch(web, /Settings window|only while it's open|this app/);
});

console.log("\nWhose AI, and what Lockdown does here\n");

await ok("a pass from the BeeZilla account, a run-out one, their own key, and nothing are told apart", () => {
  assert.equal(mode.appAi({ ...LOCAL, BZ_CHAT_KEY: PASS }), "beezilla");
  assert.equal(mode.appAi({ ...LOCAL, BZ_MANAGED_EXPIRED: "1", BZ_CHAT_KEY: "" }), "expired");
  assert.equal(mode.appAi({ ...LOCAL, BZ_CHAT_KEY: "sk-theirs" }), "own");
  assert.equal(mode.appAi(LOCAL), "none");
  assert.equal(mode.appAi({ BZ_CHAT_KEY: "the-website's" }), null, "on the website the key is BeeZilla's");
});
await ok("in Lockdown a voice goes to the account that answers: theirs on their key, BeeZilla's on its pass", async () => {
  await having({ BZ_CHAT_KEY: PASS, BZ_CHAT_BASE_URL: "https://gateway.example/v1" }, async () => assert.deepEqual(await voiceInLockdown(sql, ME), { kind: "beezilla" }));
  await having({ BZ_CHAT_KEY: "sk-theirs", BZ_CHAT_BASE_URL: "https://api.example.com/v1" }, async () =>
    assert.deepEqual(await voiceInLockdown(sql, ME), { kind: "own", account: { baseUrl: "https://api.example.com/v1", apiKey: "sk-theirs" } }));
  await having({ BZ_RUNTIME: undefined, BZ_CHAT_KEY: "sk-house" }, async () => assert.deepEqual(await voiceInLockdown(sql, ME), { kind: "beezilla" }, "the website is as it was"));
});
await ok("the privacy note knows a key in the app's Settings is their own, and a pass isn't", async () => {
  const at = (key: string, url: string) => having({ BZ_CHAT_KEY: key, BZ_CHAT_BASE_URL: url }, () => noteKinds(sql, ME));
  assert.deepEqual(await at("sk-theirs", "https://api.example.com/v1"), ["other-ai"]);
  assert.deepEqual(await at("sk-theirs", "https://generativelanguage.googleapis.com/v1beta/openai"), ["google-key"]);
  assert.deepEqual(await at("anything", "http://localhost:11434/v1"), [], "a model on this computer is no company");
  assert.deepEqual(await at(PASS, "https://gateway.example/v1"), []);
});
await ok("Lockdown's words in the app: what still goes out is named, the update check included", () => {
  assert.match(mode.APP_MODE_WORDS.lockdown, /still reach the AI that answers you/);
  assert.match(mode.APP_MODE_WORDS.lockdown, /looks for its own updates/);
  const server = read("src/lib/buzzy/server.ts");
  assert.match(server, /\(isLocalRuntime\(\) \? APP_LOCKDOWN_NOTE :/);
  assert.match(server, /whereThingsLiveNote\(isLocalRuntime\(\)\) \+ \(isLocalRuntime\(\) \? APP_FACTS_NOTE : ""\)/);
});
await ok("a key an older app locked with the printed value still opens, and a new one is locked with this app's own file", async () => {
  const iv = randomBytes(12), c = createCipheriv("aes-256-gcm", createHash("sha256").update("bz-user-ai-key:beezilla-dev-key-seal-not-for-prod", "utf8").digest(), iv);
  const ct = Buffer.concat([c.update("sk-from-before", "utf8"), c.final()]);
  const old = ["v1", iv.toString("base64url"), c.getAuthTag().toString("base64url"), ct.toString("base64url")].join(".");
  await sql`INSERT INTO buzzy_user_ai_keys (user_id, base_url, key_sealed, key_hint) VALUES (${ME}, 'https://openrouter.ai/api/v1', ${old}, 'fore')`;
  const opened = await ownKeyFor(sql, ME);
  assert.ok(opened.kind === "ready" && opened.override.apiKey === "sk-from-before");
  assert.equal((await saveKey(sql, ME, { provider: "openrouter", apiKey: "sk-a-new-key-0123" })).ok, true);
  assert.ok(readdirSync(process.env.BZ_DATA_DIR!).includes("key-seal"));
  const again = await ownKeyFor(sql, ME);
  assert.ok(again.kind === "ready" && again.override.apiKey === "sk-a-new-key-0123");
  await deleteKey(sql, ME);
});

console.log("\nSetup opens by itself, once\n");

const app = new H3();
app.all("/buzzy/**", pages);
const visit = async (path = "/buzzy/talk", token = process.env.BZ_LOCAL_TOKEN) => {
  const r = await app.fetch(new Request("http://127.0.0.1:7331" + path, { headers: { host: "127.0.0.1:7331", authorization: `Bearer ${token}` } }));
  return r.status === 302 ? r.headers.get("location") : r.status;
};
const forget = () => sql`DELETE FROM buzzy_setup WHERE user_id = ${ME}`;

await ok("the first start opens setup, with no cookie: the app's window has none", async () => {
  assert.equal(await visit(), "/buzzy/setup");
  assert.equal(await visit("/buzzy/setup"), 200);
  assert.equal(await visit("/buzzy/talk?job=j1"), 200, "a visit that asks for something gets it");
  assert.equal(await having({ BZ_SETUP_FIRST_VISIT: undefined }, () => visit()), 200, "off, nobody is sent anywhere");
});
await ok("put off or finished, never again", async () => {
  for (const change of [{ later: true }, { finished: true }]) {
    await forget();
    assert.equal(await visit(), "/buzzy/setup");
    assert.equal((await setupRoute(sql, ME, "PUT", change)).status, 200);
    assert.equal(await visit(), 200);
  }
  await forget();
});
await ok("never for someone whose app has work in it from an older version", async () => {
  await sql`INSERT INTO buzzy_jobs (id, user_id, template, title) VALUES ('old_job', ${ME}, 'proposal', 'From before')`;
  assert.equal(await visit(), 200, "a project");
  await sql`DELETE FROM buzzy_jobs WHERE id = 'old_job'`;
  assert.equal(await visit(), "/buzzy/setup");
  await sql`INSERT INTO buzzy_chat_messages (user_id, role, content) VALUES (${ME}, 'user', 'hello')`;
  assert.equal(await visit(), 200, "a message");
});

console.log("\nWith no account anywhere\n");

await ok("the practice Hive runs here, says it is practice on this computer, and Lockdown empties it", async () => {
  const pace = { pace: { showWithin: 0, gather: 0, work: 0, moveEvery: 0 } } as Parameters<typeof hiveRoute>[5];
  const m = (await hiveRoute(sql, ME, "GET", "market", null, pace)).body as any;
  assert.deepEqual([m.ok, m.honey, m.place], [true, 100, mode.APP_HIVE_SAYS]);
  const kind = ((await hiveRoute(sql, ME, "GET", "catalogue", null)).body as any).skills[0].id;
  const need = await hiveRoute(sql, ME, "POST", "needs", { skill: kind, amount: 1, days: 7, honey: 20, pay: "either" }, pace);
  assert.equal(need.status, 200, JSON.stringify(need.body));
  assert.equal((await setMode(sql, ME, { mode: "lockdown" })).status, 200);
  const locked = (await hiveRoute(sql, ME, "GET", "market", null, pace)).body as any;
  assert.ok(locked.locked === true && locked.needs.length === 0 && /Lockdown is on/.test(locked.say));
  assert.equal((await hiveRoute(sql, ME, "POST", "needs", { skill: kind, amount: 1, days: 7 }, pace)).status, 403);
  assert.equal((await setMode(sql, ME, { mode: "advocate" })).status, 200);
  const src = readdirSync(new URL("../src/lib/buzzy/hive", import.meta.url)).map((f) => read("src/lib/buzzy/hive/" + f)).join("\n");
  assert.doesNotMatch(src, /fetch\(|process\.env|setInterval/, "it asks no server and waits for no timer");
  const web = (await having({ BZ_RUNTIME: undefined }, () => hiveRoute(sql, "web-user", "GET", "market", null, pace))).body as any;
  assert.ok(!("place" in web), "the website's screen is as it was");
});
await ok("approvals are there for the one owner", async () => {
  const r = await approvalsRoute(sql, ME, "GET", "", null);
  assert.ok(r.status === 200 && (r.body as any).items.length > 0);
});
await ok("deleting a conversation says what stays in the BeeZilla folder, and names no backups the app doesn't have", async () => {
  await sql`INSERT INTO buzzy_sessions (id, user_id, title) VALUES ('sess_del', ${ME}, 'To go')`;
  const q = (await conversationRoute(sql, ME, "GET", "sess_del/deleting", null)).body as any;
  assert.ok(q.stays.some((s: string) => /BeeZilla folder on this computer/.test(s)));
  assert.ok(!q.stays.some((s: string) => /backup|computers linked/i.test(s)));
  assert.equal((await conversationRoute(sql, ME, "DELETE", "sess_del", { confirm: true })).status, 200);
});

console.log("\nWhat BeeZilla says about itself here\n");

await ok("asked about the modes, it answers for the app; on the website it answers as before", () => {
  const here = selfKnowledgeNote("What does Lockdown turn off?", true)!, there = selfKnowledgeNote("What does Lockdown turn off?")!;
  assert.match(here, /In this app: web lookups/);
  assert.doesNotMatch(there, /In this app/);
  assert.match(selfKnowledgeNote("Is my idea board saved?", true)!, /saved on this computer/);
});
await ok("a thing only the website does is given as that", () => {
  assert.match(selfKnowledgeNote("How do I share a document?", true)!, /on the website only/);
  assert.doesNotMatch(selfKnowledgeNote("How do I share a document?")!, /This is on the website only/);
  assert.doesNotMatch(selfKnowledgeNote("What is the Inspiration wall?", true)!.split("\nQ: ")[1]!, /This is on the website only/);
});
await ok("it knows the app stops when it is closed", () => {
  assert.match(selfKnowledgeNote("Does the BeeZilla app keep working when I close it?", true)!, /works only while it is open/);
});

console.log(`\n${pass} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
