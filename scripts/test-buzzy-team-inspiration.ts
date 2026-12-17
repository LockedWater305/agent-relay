import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { teamInspirationRoute, type TeamInspirationPrincipal } from "../src/lib/buzzy/teamInspiration.ts";

const migration = readFileSync(new URL("../migrations/0100_buzzy_team_inspiration.sql", import.meta.url), "utf8");
const fixtures = `
  CREATE TABLE buzzy_sessions (id TEXT PRIMARY KEY, user_id TEXT NOT NULL);
  CREATE TABLE buzzy_chat_messages (
    id BIGINT PRIMARY KEY, user_id TEXT NOT NULL, session_id TEXT NOT NULL, role TEXT NOT NULL, content TEXT NOT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE buzzy_privacy_mode (user_id TEXT PRIMARY KEY, mode TEXT NOT NULL);
  CREATE TABLE buzzy_team_members (
    owner_user_id TEXT NOT NULL, member_user_id TEXT NOT NULL, email TEXT NOT NULL, role TEXT NOT NULL, status TEXT NOT NULL
  );
  INSERT INTO buzzy_sessions VALUES ('alpha_session', 'alpha'), ('bravo_session', 'bravo');
  INSERT INTO buzzy_chat_messages (id, user_id, session_id, role, content) VALUES
    (101, 'alpha', 'alpha_session', 'user', 'First saved selection'),
    (102, 'alpha', 'alpha_session', 'assistant', 'Second saved selection'),
    (103, 'alpha', 'alpha_session', 'assistant', 'Not selected'),
    (104, 'alpha', 'alpha_session', 'system', 'System metadata stays out'),
    (105, 'alpha', 'alpha_session', 'assistant', 'This has /api/buzzy/assets/42'),
    (106, 'bravo', 'bravo_session', 'user', 'Other owner saved text'),
    (107, 'bravo', 'alpha_session', 'user', 'An unrelated account’s row stays out');
  INSERT INTO buzzy_team_members VALUES
    ('alpha', 'member', 'member@example.test', 'member', 'active'),
    ('bravo', 'member', 'member@example.test', 'reviewer', 'active'),
    ('alpha', 'mod', 'mod@example.test', 'admin', 'active'),
    ('alpha', 'pending', 'pending@example.test', 'member', 'invited');
`;

async function world() {
  // A portable SQL fixture is useful for read-only executors. When the repo's
  // installed PGlite is available, rerun the same statements through PostgreSQL.
  let close: () => void | Promise<void>;
  let query: <T>(text: string, args?: unknown[]) => Promise<T[]>;
  if (process.argv.includes("--pglite")) {
    const { PGlite } = await import("@electric-sql/pglite");
    const db = new PGlite();
    await db.exec(fixtures);
    await db.exec(migration);
    close = () => db.close();
    query = async <T>(text: string, args?: unknown[]) => (await db.query(text, args)).rows as T[];
  } else {
    const { DatabaseSync } = await import("node:sqlite");
    const db = new DatabaseSync(":memory:");
    db.exec("PRAGMA foreign_keys = ON");
    db.exec(fixtures);
    db.exec(migration);
    close = () => db.close();
    query = async <T>(text: string, args: unknown[] = []) => {
      const positional: Array<string | number | null> = [];
      const sqlite = text.replace(/\$(\d+)/g, (_, key: string) => {
        positional.push(args[Number(key) - 1] as string | number | null);
        return "?";
      });
      return db.prepare(sqlite).all(...positional) as T[];
    };
  }
  let before: ((statement: string) => Promise<void>) | undefined;
  const wrapped = async <T>(s: string, args?: unknown[]) => {
    if (before) await before(s);
    return query<T>(s, args);
  };
  const route = (principal: TeamInspirationPrincipal | null, owner = "alpha", method = "GET", path = "", body?: unknown, now?: number) =>
    teamInspirationRoute({ query: wrapped }, principal, owner, method, path, body, now);
  const who = (id: string, verified = true): TeamInspirationPrincipal => ({ id, email: id + "@example.test", emailVerified: verified });
  const body = { session: "alpha_session", messages: ["102", "101"] };
  const excerpt = [{ role: "assistant", text: "Second saved selection" }, { role: "user", text: "First saved selection" }];
  async function init() {
    const p = await route(who("alpha"), "alpha", "POST", "preview", body);
    assert.equal(p.status, 200);
    const preview = p.body.preview as { item: string; token: string; expires: number; messages: unknown };
    assert.deepEqual(preview.messages, excerpt);
    return { ...body, item: preview.item, token: preview.token, expires: preview.expires, confirm: true };
  }
  async function publish() {
    const yes = await init();
    const created = await route(who("alpha"), "alpha", "POST", "", yes);
    assert.equal(created.status, 201);
    return yes.item;
  }
  return { route, who, query, close, body, excerpt, init, publish, intercept: (fn: typeof before) => { before = fn; } };
}

test("sign-in, verified address, active role and explicit scope are required", async (t) => {
  const w = await world(); t.after(w.close);
  assert.equal((await w.route(null)).status, 401);
  assert.equal((await w.route(w.who("member", false))).status, 403);
  assert.equal((await w.route({ id: "member", email: "different@example.test", emailVerified: true })).status, 404);
  assert.equal((await w.route(w.who("pending"))).status, 404);
  assert.equal((await w.route(w.who("stranger"))).status, 404);
  assert.equal((await w.route(w.who("member"), "")).status, 404);
  assert.equal((await w.route(w.who("member"), "other")).status, 404);
  assert.equal((await w.route(w.who("member"))).status, 200);
  assert.deepEqual((await w.route(w.who("mod"))).body.items, []);
});

test("only the owning account can preview a valid subset of visible saved messages", async (t) => {
  const w = await world(); t.after(w.close);
  assert.equal((await w.route(w.who("mod"), "alpha", "POST", "preview", w.body)).status, 404);
  for (const messages of [["103", "104"], ["105"], ["106"], ["107"], ["999"]]) {
    assert.equal((await w.route(w.who("alpha"), "alpha", "POST", "preview", { ...w.body, messages })).status, 404);
  }
  assert.equal((await w.route(w.who("alpha"), "alpha", "POST", "preview", { session: "bravo_session", messages: ["106"] })).status, 404);
  assert.equal((await w.route(w.who("alpha"), "alpha", "POST", "preview", { ...w.body, messages: ["101", "101"] })).status, 400);
  const ok = await w.init();
  assert.deepEqual((await w.route(w.who("member"))).body.items, [], "preview must not publish");
  assert.equal((await w.route(w.who("alpha"), "alpha", "POST", "", { ...ok, confirm: false })).status, 400);
  assert.equal((await w.query("SELECT item_id FROM buzzy_team_inspiration_parts")).length, 0);
});

test("one confirmation cannot append extra parts to its opaque item id", async (t) => {
  const w = await world(); t.after(w.close);
  const yes = await w.init();
  assert.equal((await w.route(w.who("alpha"), "alpha", "POST", "", { ...yes, token: "0".repeat(64) })).status, 409);
  assert.equal((await w.route(w.who("alpha"), "alpha", "POST", "", yes, yes.expires)).status, 409);
  assert.equal((await w.route(w.who("bravo"), "bravo", "POST", "", { ...yes, session: "bravo_session", messages: ["106"] })).status, 409);
  assert.equal((await w.route(w.who("alpha"), "alpha", "POST", "", yes)).status, 201);
  assert.equal((await w.route(w.who("alpha"), "alpha", "POST", "", yes)).status, 409);
  assert.equal((await w.query("SELECT item_id FROM buzzy_team_inspiration_parts")).length, 2);
});

test("valid reviewed snapshot is scoped to one Team; the other active Team stays empty", async (t) => {
  const w = await world(); t.after(w.close);
  const item = await w.publish();
  const listed = await w.route(w.who("member"));
  assert.equal(listed.status, 200);
  const items = listed.body.items as Array<Record<string, unknown>>;
  assert.equal(items.length, 1);
  assert.equal(items[0]?.id, item);
  assert.equal(items[0]?.messages, 2);
  assert.equal(Object.hasOwn(items[0]!, "source_session_id"), false);
  assert.deepEqual((await w.route(w.who("member"), "alpha", "GET", item)).body, { ok: true, item: { id: item, messages: w.excerpt } });
  assert.deepEqual((await w.route(w.who("member"), "bravo")).body.items, []);
  assert.equal((await w.route(w.who("member"), "bravo", "GET", item)).status, 404);
  assert.equal((await w.route(null, "alpha", "GET", item)).status, 401);
  assert.equal((await w.route(w.who("stranger"), "alpha", "GET", item)).status, 404);
  assert.equal((await w.route(w.who("mod"), "alpha", "DELETE", item)).status, 404);
  await w.query("INSERT INTO buzzy_chat_messages (id, user_id, session_id, role, content) VALUES (108, 'alpha', 'alpha_session', 'user', 'Later unshared turn')");
  assert.deepEqual((await w.route(w.who("member"), "alpha", "GET", item)).body, { ok: true, item: { id: item, messages: w.excerpt } });
});

test("rejects changed review and a source change immediately before guarded insert", async (t) => {
  const w = await world(); t.after(w.close);
  const yes = await w.init();
  assert.equal((await w.route(w.who("alpha"), "alpha", "POST", "", { ...yes, messages: ["101"] })).status, 409);
  w.intercept(async (s) => {
    if (!s.includes("WITH requested")) return;
    w.intercept(undefined);
    await w.query("UPDATE buzzy_chat_messages SET content = 'Changed after confirming' WHERE id = 101");
  });
  assert.equal((await w.route(w.who("alpha"), "alpha", "POST", "", yes)).status, 409);
  assert.equal((await w.query("SELECT item_id FROM buzzy_team_inspiration_parts")).length, 0);
});

test("current membership and viewer/author Lockdown are rechecked, explicit revoke clears the text", async (t) => {
  const w = await world(); t.after(w.close);
  const item = await w.publish();
  await w.query("UPDATE buzzy_team_members SET status = 'revoked' WHERE owner_user_id = 'alpha' AND member_user_id = 'member'");
  assert.equal((await w.route(w.who("member"))).status, 404);
  assert.equal((await w.route(w.who("member"), "alpha", "GET", item)).status, 404);
  assert.equal((await w.route(w.who("mod"), "alpha", "GET", item)).status, 200);
  await w.query("INSERT INTO buzzy_privacy_mode VALUES ('mod', 'lockdown')");
  assert.equal((await w.route(w.who("mod"), "alpha", "GET", item)).status, 404);
  await w.query("INSERT INTO buzzy_privacy_mode VALUES ('alpha', 'lockdown')");
  assert.equal((await w.route(w.who("alpha"), "alpha", "GET", item)).status, 404);
  assert.equal((await w.route(w.who("alpha"), "alpha", "POST", "preview", w.body)).status, 404);
  assert.equal((await w.route(w.who("alpha"), "alpha", "DELETE", item)).body.revoked, true);
  await w.query("DELETE FROM buzzy_privacy_mode");
  assert.equal((await w.route(w.who("alpha"), "alpha", "GET", item)).status, 404, "Unlock does not restore a revoked share");
  const rows = await w.query<{ message_text: string }>("SELECT message_text FROM buzzy_team_inspiration_parts");
  assert.deepEqual(rows.map((row) => row.message_text), ["", ""]);
});

test("source deletion and changed ownership hide all of the item, not a partial snapshot", async (t) => {
  const w = await world(); t.after(w.close);
  const item = await w.publish();
  await w.query("UPDATE buzzy_sessions SET user_id = 'bravo' WHERE id = 'alpha_session'");
  assert.equal((await w.route(w.who("member"), "alpha", "GET", item)).status, 404);
  await w.query("UPDATE buzzy_sessions SET user_id = 'alpha' WHERE id = 'alpha_session'");
  await w.query("DELETE FROM buzzy_chat_messages WHERE id = 101");
  assert.equal((await w.route(w.who("member"), "alpha", "GET", item)).status, 404);
  assert.deepEqual((await w.route(w.who("member"))).body.items, []);
  await w.query("DELETE FROM buzzy_sessions WHERE id = 'alpha_session'");
  assert.equal((await w.query("SELECT item_id FROM buzzy_team_inspiration_parts")).length, 0);
});

test("the owner's source picker returns exact, previewable saved text with no extra metadata", async (t) => {
  const w = await world(); t.after(w.close);
  await w.query("INSERT INTO buzzy_sessions VALUES ('second_session', 'alpha'), ('empty_session', 'alpha')");
  await w.query(`INSERT INTO buzzy_chat_messages
    (id, user_id, session_id, role, content, created_at) VALUES
    (999999999999999991, 'alpha', 'alpha_session', 'user', '  Exact bytes stay  ', '2040-01-01 12:00:00'),
    (122, 'alpha', 'alpha_session', 'assistant', '   ', '2040-01-01 12:00:00'),
    (123, 'alpha', 'alpha_session', 'user', 'Attachment data:image/png;base64,fixture', '2040-01-01 12:00:00'),
    (124, 'alpha', 'second_session', 'assistant', 'Elsewhere stays out', '2040-01-01 12:00:00'),
    (125, 'alpha', 'bravo_session', 'assistant', 'Crossed session owner stays out', '2040-01-01 12:00:00'),
    (126, 'alpha', 'alpha_session', 'tool', 'A non-conversation event', '2040-01-01 12:00:00')`);
  const reply = await w.route(w.who("alpha"), "alpha", "GET", "source", "alpha_session");
  assert.equal(reply.status, 200);
  assert.deepEqual(reply.body, { ok: true, owner: "alpha", sessionId: "alpha_session", messages: [
    { id: "101", role: "user", text: "First saved selection" },
    { id: "102", role: "assistant", text: "Second saved selection" },
    { id: "103", role: "assistant", text: "Not selected" },
    { id: "999999999999999991", role: "user", text: "  Exact bytes stay  " },
  ] });
  const preview = await w.route(w.who("alpha"), "alpha", "POST", "preview", {
    session: "alpha_session", messages: ["101", "102", "103", "999999999999999991"],
  });
  assert.equal(preview.status, 200, "every offered ID is an eligible exact saved selection");
  assert.deepEqual((await w.route(w.who("alpha"), "alpha", "GET", "source", "empty_session")).body,
    { ok: true, owner: "alpha", sessionId: "empty_session", messages: [] });
  assert.deepEqual(await w.query("SELECT item_id FROM buzzy_team_inspiration_parts"), []);
});

test("the source picker fails closed for foreign accounts, foreign sessions, missing scope, and Lockdown", async (t) => {
  const w = await world(); t.after(w.close);
  const source = (who: TeamInspirationPrincipal | null, owner: string, session: unknown) =>
    w.route(who, owner, "GET", "source", session);
  assert.deepEqual(await source(null, "alpha", "alpha_session"), { status: 401, body: { ok: false, code: "signed_out" } });
  assert.deepEqual(await source(w.who("alpha", false), "alpha", "alpha_session"),
    { status: 403, body: { ok: false, code: "verified_sign_in_required" } });
  const unavailable = { status: 404, body: { ok: false, code: "team_item_unavailable" } };
  // These include active member/admin, active reviewer of Bravo, pending invite and outsider.
  for (const id of ["member", "mod", "pending", "stranger"]) {
    assert.deepEqual(await source(w.who(id), "alpha", "alpha_session"), unavailable);
  }
  assert.deepEqual(await source(w.who("member"), "bravo", "bravo_session"), unavailable);
  assert.deepEqual(await source(w.who("bravo"), "alpha", "alpha_session"), unavailable);
  assert.deepEqual(await source(w.who("alpha"), "alpha", "bravo_session"), unavailable);
  assert.deepEqual(await source(w.who("alpha"), "", "alpha_session"), unavailable);
  assert.deepEqual(await source(w.who("alpha"), "alpha", "unknown_session"), unavailable);
  assert.deepEqual(await source(w.who("alpha"), "alpha", "alpha/session"), unavailable);
  assert.deepEqual(await source(w.who("alpha"), "alpha", undefined), unavailable);
  assert.deepEqual(await w.route(w.who("alpha"), "alpha", "POST", "source", { session: "alpha_session" }), unavailable);
  await w.query("INSERT INTO buzzy_privacy_mode VALUES ('alpha', 'lockdown')");
  assert.deepEqual(await source(w.who("alpha"), "alpha", "alpha_session"), unavailable);
  const bravo = await source(w.who("bravo"), "bravo", "bravo_session");
  assert.deepEqual(bravo.body, { ok: true, owner: "bravo", sessionId: "bravo_session",
    messages: [{ id: "106", role: "user", text: "Other owner saved text" }] });
});

test("the source picker uses the latest bounded rows, oldest first, with stable numeric ties and byte bounds", async (t) => {
  const w = await world(); t.after(w.close);
  await w.query("INSERT INTO buzzy_sessions VALUES ('bounded_session', 'alpha')");
  for (let i = 200; i < 245; i++) {
    await w.query(`INSERT INTO buzzy_chat_messages
      (id, user_id, session_id, role, content, created_at)
      VALUES ($1, 'alpha', 'bounded_session', 'user', $2, '2040-01-01 12:00:00')`, [i, "Line " + i]);
  }
  // A later timestamp with a lower ID comes after the numeric tie group.
  const maxBytes = "é".repeat(2048);
  await w.query(`INSERT INTO buzzy_chat_messages
    (id, user_id, session_id, role, content, created_at) VALUES
    (199, 'alpha', 'bounded_session', 'assistant', $1, '2040-01-01 12:00:01'),
    (246, 'alpha', 'bounded_session', 'assistant', $2, '2040-01-01 12:00:02'),
    (0, 'alpha', 'bounded_session', 'assistant', 'No selectable zero', '2040-01-01 12:00:03'),
    (1000000000000000000, 'alpha', 'bounded_session', 'assistant', 'Too many id digits', '2040-01-01 12:00:03')`, [maxBytes, maxBytes + "é"]);
  const source = () => w.route(w.who("alpha"), "alpha", "GET", "source", "bounded_session");
  const reply = await source();
  assert.equal(reply.status, 200);
  const rows = reply.body.messages as { id: string; role: string; text: string }[];
  assert.deepEqual(rows.map((r) => r.id), [...Array.from({ length: 39 }, (_, i) => String(i + 206)), "199"]);
  assert.equal(rows.at(-1)?.text, maxBytes);
  assert.equal(Buffer.byteLength(rows.at(-1)?.text ?? "", "utf8"), 4096);
  assert.deepEqual((await source()).body, reply.body);
});
