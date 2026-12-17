import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { confirmBoardLink, previewBoardLink, readBoardLink, revokeBoardLink, scrubUnavailableBoardLinkText } from "../src/lib/buzzy/boardLinkText.ts";

const migrations = ["0016_buzzy_chat.sql", "0017_buzzy_sessions.sql", "0057_buzzy_privacy_mode.sql",
  "0061_buzzy_whiteboards.sql", "0064_buzzy_page_shares.sql", "0101_buzzy_board_link_text.sql"];
const env = { BZ_BOARD_LINK_TEXT: "1" };
const off = {};
const local = { ...env, BZ_RUNTIME: "local" };
const epoch = 2_208_988_800_000;
const oldStamp = "2040-01-01 00:00:00.000001+00";
const newStamp = "2040-01-01 00:00:00.000002+00";
const alpha = { id: "alpha", email: "alpha@example.test", emailVerified: true };
const bravo = { id: "bravo", email: "bravo@example.test", emailVerified: true };
const denied = { status: 404, body: { ok: false, code: "board_link_unavailable" } };
const conflict = { status: 409, body: { ok: false, code: "review_changed_or_unavailable" } };
const board = { board: "alpha_board", cards: ["good_b", "good_a"] };
const selected = [{ title: "Second", text: "The other approved note" }, { title: "<Draft>", text: "  Keep reviewed spaces.  " }];
const notes = [
  { id: "good_a", kind: "note", title: "<Draft>", body: "  Keep reviewed spaces.  ", x: 4, y: 7 },
  { id: "good_b", kind: "note", title: "Second", body: "The other approved note", url: "" },
  { id: "unselected", kind: "note", title: "private not selected", body: "private body" },
  { id: "ref_a", kind: "note", title: "Link", body: "click https://example.test/details" },
  { id: "ref_b", kind: "note", title: "Bare URL", body: "placeholder.example" },
  { id: "attachment", kind: "note", title: "Screenshot", body: "Caption", thumb: "/buzzy/file" },
  { id: "malformed", kind: "note", title: "Wrong data", body: { internal: "No serialization" } },
  { id: "toolcard", kind: "ask", title: "transcript", body: "never copy this", chat: "private history" },
  { id: "empty", kind: "note", title: " ", body: "" },
  { id: "large", kind: "note", title: "", body: "é".repeat(2049) },
  { id: "at_limit", kind: "note", title: "", body: "é".repeat(2048) },
];
const state = (cards: unknown) => JSON.stringify({ v: 2, cards, links: [{ from: "good_a", to: "unselected" }], view: {} });

async function world(t: { after: (fn: () => Promise<void>) => void }) {
  const db = new PGlite();
  t.after(() => db.close());
  for (const name of migrations) await db.exec(readFileSync(new URL("../migrations/" + name, import.meta.url), "utf8"));
  const query = async <T>(q: string, args?: unknown[]) => (await db.query(q, args)).rows as T[];
  let trap: ((q: string) => Promise<void>) | undefined;
  const sql = { query: async <T>(q: string, args?: unknown[]) => {
    if (trap) await trap(q);
    return query<T>(q, args);
  } };
  await query(`INSERT INTO buzzy_privacy_mode (user_id, mode, updated_at)
    VALUES ('alpha', 'advocate', $1), ('bravo', 'open', $1)`, [oldStamp]);
  await db.exec(`
    INSERT INTO buzzy_sessions (id,user_id,title) VALUES
      ('alpha_board','alpha','private title'), ('alpha_other','alpha','other title'),
      ('bravo_board','bravo','another owner'), ('unsaved_board','unsaved','unsaved privacy');
    INSERT INTO buzzy_chat_messages (user_id,session_id,role,content)
      VALUES ('alpha','alpha_board','user','private raw history');
    INSERT INTO buzzy_page_shares (id,user_id,board_id,token,search_blocked,snapshot,bytes)
      VALUES ('old_link','alpha','alpha_board','legacy_item_unchanged',FALSE,'{"v":1,"title":"Legacy unchanged"}',30);
  `);
  await query(`INSERT INTO buzzy_whiteboards (user_id, session_id, state)
    VALUES ('alpha','alpha_board',$1), ('alpha','talk',$1), ('alpha','bravo_board',$1),
    ('unsaved','unsaved_board',$1), ('bravo','bravo_board',$2), ('alpha','alpha_other',$3)`, [
    state(notes), state([{ id: "good_a", kind: "note", title: "", body: "Bravo only" }]),
    state([{ id: "good_a", kind: "note", title: "", body: "Different alpha board" }]),
  ]);
  async function prepare(scope = board) {
    const p = await previewBoardLink(sql, alpha, scope, env, epoch);
    assert.equal(p.status, 200);
    const review = p.body.review as { id: string; expires: number; proof: string; notes: unknown; audience: string; linkLifetimeDays: number };
    return { review, input: { ...scope, id: review.id, expires: review.expires, proof: review.proof, confirm: true } };
  }
  async function publish(scope = board) {
    const prepared = await prepare(scope);
    const p = await confirmBoardLink(sql, alpha, prepared.input, env, epoch);
    assert.equal(p.status, 201);
    return { ...prepared, capability: String(p.body.capability), expiresAt: String(p.body.expiresAt) };
  }
  return { query, sql, trap: (cb?: typeof trap) => { trap = cb; }, prepare, publish };
}

test("flag and local runtime refuse all four operations before touching SQL", async () => {
  const sql = { query: async (): Promise<never> => { throw new Error("must not touch storage"); } };
  for (const f of [off, local]) {
    assert.deepEqual(await previewBoardLink(sql, alpha, board, f), denied);
    assert.deepEqual(await confirmBoardLink(sql, alpha, { ...board, confirm: true }, f), denied);
    assert.deepEqual(await readBoardLink(sql, "bl_" + "Z".repeat(43), f), denied);
    assert.deepEqual(await revokeBoardLink(sql, alpha, "alpha_board", f), denied);
  }
});

test("requires a verified owner of an explicit persistent board AND session, never scratch or delegated scope", async (t) => {
  const w = await world(t);
  assert.equal((await previewBoardLink(w.sql, null, board, env, epoch)).status, 401);
  assert.equal((await previewBoardLink(w.sql, { ...alpha, emailVerified: false }, board, env, epoch)).status, 403);
  for (const [who, scope] of [
    [bravo, board], [alpha, { board: "bravo_board", cards: ["good_a"] }],
    [alpha, { board: "unknown", cards: ["good_a"] }],
    [{ ...alpha, id: "unsaved" }, { board: "unsaved_board", cards: ["good_a"] }],
  ] as const) assert.deepEqual(await previewBoardLink(w.sql, who, scope, env, epoch), denied);
  for (const scope of [{ cards: ["good_a"] }, { board: "talk", cards: ["good_a"] },
    { board: "alpha_board", cards: ["good_a", "good_a"] }, { board: "alpha_board", cards: Array(9).fill("good") }]) {
    assert.equal((await previewBoardLink(w.sql, alpha, scope, env, epoch)).status, 400);
  }
  assert.deepEqual(await w.query("SELECT id FROM buzzy_board_link_text"), []);
});

test("preview is exact, ordered, and side-effect-free; links, files, raw history, wrong types and giant UTF-8 are excluded", async (t) => {
  const w = await world(t);
  for (const id of ["ref_a", "ref_b", "attachment", "malformed", "toolcard", "empty", "large", "missing"]) {
    assert.deepEqual(await previewBoardLink(w.sql, alpha, { ...board, cards: [id] }, env, epoch), denied);
  }
  const p = await w.prepare();
  assert.deepEqual(p.review.notes, selected);
  assert.equal(p.review.audience, "anyone_with_link");
  assert.equal(p.review.linkLifetimeDays, 7);
  const max = await w.prepare({ ...board, cards: ["at_limit"] });
  assert.deepEqual(max.review.notes, [{ title: "", text: "é".repeat(2048) }]);
  assert.deepEqual(await w.query("SELECT id FROM buzzy_board_link_text"), []);
});

test("only exact affirmative fresh confirmation can mint; one active link and a tombstoned review cannot be reused", async (t) => {
  const w = await world(t);
  const p = await w.prepare();
  assert.equal((await confirmBoardLink(w.sql, alpha, { ...p.input, confirm: false }, env, epoch)).status, 400);
  assert.deepEqual(await confirmBoardLink(w.sql, alpha, { ...p.input, proof: "0".repeat(64) }, env, epoch), conflict);
  assert.deepEqual(await confirmBoardLink(w.sql, alpha, p.input, env, p.review.expires), conflict);
  assert.deepEqual(await confirmBoardLink(w.sql, alpha, { ...p.input, cards: ["good_a", "good_b"] }, env, epoch), conflict);
  assert.deepEqual(await confirmBoardLink(w.sql, alpha, { ...p.input, board: "alpha_other", cards: ["good_a"] }, env, epoch), conflict);
  assert.deepEqual(await confirmBoardLink(w.sql, bravo, { ...p.input, board: "bravo_board", cards: ["good_a"] }, env, epoch), conflict);
  const minted = await confirmBoardLink(w.sql, alpha, p.input, env, epoch);
  assert.equal(minted.status, 201);
  const second = await w.prepare();
  assert.deepEqual(await confirmBoardLink(w.sql, alpha, second.input, env, epoch), conflict);
  assert.equal((await revokeBoardLink(w.sql, alpha, board.board, env)).body.revoked, true);
  assert.deepEqual(await confirmBoardLink(w.sql, alpha, p.input, env, epoch), conflict);
  const fresh = await w.publish();
  assert.notEqual(fresh.capability, minted.body.capability);
  assert.deepEqual(await readBoardLink(w.sql, minted.body.capability, env, epoch), denied);
});

test("only exact selected snapshot is resolved; hashes only at rest, existing links are untouched", async (t) => {
  const w = await world(t);
  const live = await w.publish();
  assert.match(live.capability, /^bl_[A-Za-z0-9_-]{43}$/);
  const [stored] = await w.query<{ capability_hash: string; snapshot: unknown }>("SELECT capability_hash, snapshot FROM buzzy_board_link_text");
  assert.deepEqual(stored.snapshot, selected);
  assert.equal(stored.capability_hash, createHash("sha256").update(live.capability).digest("hex"));
  assert(!JSON.stringify(stored).includes(live.capability));
  assert.deepEqual(await readBoardLink(w.sql, live.capability, env, epoch), { status: 200, body: { ok: true, notes: selected } });
  assert.deepEqual(await readBoardLink(w.sql, "bl_" + "Z".repeat(43), env, epoch), denied);
  assert.deepEqual(await readBoardLink(w.sql, "legacy_item_unchanged", env, epoch), denied);
  assert.deepEqual(await revokeBoardLink(w.sql, bravo, board.board, env), { status: 200, body: { ok: true, revoked: false } });
  await w.query("UPDATE buzzy_whiteboards SET rev=rev+1, state=$1 WHERE user_id='alpha' AND session_id='alpha_board'", [state([])]);
  assert.deepEqual(await readBoardLink(w.sql, live.capability, env, epoch), { status: 200, body: { ok: true, notes: selected } });
  assert.deepEqual(await readBoardLink(w.sql, live.capability, env, Date.parse(live.expiresAt)), denied);
  assert.deepEqual(await w.query("SELECT token, search_blocked, snapshot FROM buzzy_page_shares"),
    [{ token: "legacy_item_unchanged", search_blocked: false, snapshot: { v: 1, title: "Legacy unchanged" } }]);
});

test("guarded insert refuses changes before and after its defensive second source read", async (t) => {
  const w = await world(t);
  const preview = await w.prepare();
  await w.query("UPDATE buzzy_whiteboards SET rev=rev+1 WHERE user_id='alpha' AND session_id='alpha_board'");
  assert.deepEqual(await confirmBoardLink(w.sql, alpha, preview.input, env, epoch), conflict);
  const second = await w.prepare();
  // Deliberately mutate content at the same revision after SELECT. The guard compares the exact projected JSON.
  w.trap(async (q) => {
    if (!q.includes("INSERT INTO buzzy_board_link_text")) return;
    await w.query("UPDATE buzzy_whiteboards SET state=$1 WHERE user_id='alpha' AND session_id='alpha_board'", [
      state(notes.map((r) => r.id === "good_a" ? { ...r, body: "A different version" } : r)),
    ]);
  });
  assert.deepEqual(await confirmBoardLink(w.sql, alpha, second.input, env, epoch), conflict);
  assert.deepEqual(await w.query("SELECT id FROM buzzy_board_link_text"), []);
});

test("mode freshness retains exact SQL microseconds and new mode saves never restore an old capability", async (t) => {
  const w = await world(t);
  const live = await w.publish();
  await w.query("UPDATE buzzy_privacy_mode SET updated_at=$1 WHERE user_id='alpha'", [newStamp]);
  assert.deepEqual(await readBoardLink(w.sql, live.capability, env, epoch), denied);
  const p = await w.prepare();
  w.trap(async (q) => {
    if (q.includes("INSERT INTO buzzy_board_link_text"))
      await w.query("UPDATE buzzy_privacy_mode SET mode='lockdown', updated_at=$1 WHERE user_id='alpha'",
        ["2040-01-01 00:00:00.000003+00"]);
  });
  // Revoke the prior link first so only the privacy mode, not uniqueness, can stop this insertion.
  await revokeBoardLink(w.sql, alpha, board.board, env);
  assert.deepEqual(await confirmBoardLink(w.sql, alpha, p.input, env, epoch), conflict);
  assert.deepEqual(await previewBoardLink(w.sql, alpha, board, env, epoch), denied);
  assert.deepEqual(await readBoardLink(w.sql, live.capability, env, epoch), denied);
  await w.query("UPDATE buzzy_privacy_mode SET mode='advocate', updated_at=$1 WHERE user_id='alpha'",
    ["2040-01-01 00:00:00.000004+00"]);
  assert.deepEqual(await readBoardLink(w.sql, live.capability, env, epoch), denied);
  assert.deepEqual(await w.query("SELECT snapshot FROM buzzy_board_link_text"), [{ snapshot: [] }]);
});

test("owner can scrub in Lockdown; deletion and reinsertion of privacy or board rows does not revive any link", async (t) => {
  const w = await world(t);
  const old = await w.publish();
  await w.query("UPDATE buzzy_privacy_mode SET mode='lockdown', updated_at=$1 WHERE user_id='alpha'", [newStamp]);
  assert.deepEqual(await readBoardLink(w.sql, old.capability, env, epoch), denied);
  assert.equal((await revokeBoardLink(w.sql, alpha, board.board, env)).body.revoked, true);
  assert.deepEqual(await w.query("SELECT snapshot FROM buzzy_board_link_text"), [{ snapshot: [] }]);
  await w.query("UPDATE buzzy_privacy_mode SET mode='advocate', updated_at=$1 WHERE user_id='alpha'", [oldStamp]);
  assert.deepEqual(await readBoardLink(w.sql, old.capability, env, epoch), denied);

  const privacy = await w.publish();
  await w.query("DELETE FROM buzzy_privacy_mode WHERE user_id='alpha'");
  await w.query("INSERT INTO buzzy_privacy_mode (user_id,mode,updated_at) VALUES ('alpha','advocate',$1)", [oldStamp]);
  assert.deepEqual(await readBoardLink(w.sql, privacy.capability, env, epoch), denied);
  assert.deepEqual(await w.query("SELECT id FROM buzzy_board_link_text"), []);

  const source = await w.publish();
  await w.query("DELETE FROM buzzy_whiteboards WHERE user_id='alpha' AND session_id='alpha_board'");
  await w.query("INSERT INTO buzzy_whiteboards (user_id,session_id,state) VALUES ('alpha','alpha_board',$1)", [state(notes)]);
  assert.deepEqual(await readBoardLink(w.sql, source.capability, env, epoch), denied);
  assert.deepEqual(await w.query("SELECT id FROM buzzy_board_link_text"), []);

  const session = await w.publish();
  await w.query("DELETE FROM buzzy_sessions WHERE id='alpha_board'");
  await w.query("INSERT INTO buzzy_sessions (id,user_id) VALUES ('alpha_board', 'alpha')");
  assert.deepEqual(await readBoardLink(w.sql, session.capability, env, epoch), denied);
  assert.deepEqual(await w.query("SELECT id FROM buzzy_board_link_text"), []);
});

const scrubEnv = { ...env, BZ_BOARD_LINK_SCRUB: "1" };

test("scrubbing requires both internal flags, nonlocal runtime and a trusted valid clock", async () => {
  let queries = 0;
  const sql = { query: async (): Promise<never> => { queries++; throw new Error("should not query"); } };
  for (const [configuration, time] of [
    [off, epoch], [env, epoch], [{ BZ_BOARD_LINK_SCRUB: "1" }, epoch],
    [{ ...scrubEnv, BZ_RUNTIME: "local" }, epoch],
    [scrubEnv, NaN], [scrubEnv, -1], [scrubEnv, epoch + 0.2],
  ] as const) {
    assert.equal(await scrubUnavailableBoardLinkText(sql, configuration, time), 0);
  }
  assert.equal(queries, 0);
});

test("scrubs expiry at the boundary without reopening the consumed review or disturbing a different fresh link", async (t) => {
  const w = await world(t);
  const expired = await w.publish();
  const fresh = await w.publish({ board: "alpha_other", cards: ["good_a"] });
  await w.query("UPDATE buzzy_board_link_text SET expires_at_ms=$1 WHERE id=$2", [epoch + 1, expired.input.id]);
  assert.equal(await scrubUnavailableBoardLinkText(w.sql, scrubEnv, epoch), 0);
  assert.equal((await readBoardLink(w.sql, expired.capability, env, epoch)).status, 200);
  assert.deepEqual(await readBoardLink(w.sql, expired.capability, env, epoch + 1), denied);
  assert.equal(await scrubUnavailableBoardLinkText(w.sql, scrubEnv, epoch + 1), 1);
  assert.equal(await scrubUnavailableBoardLinkText(w.sql, scrubEnv, epoch + 1), 0);
  const [tombstone] = await w.query("SELECT snapshot, revoked_at IS NOT NULL AS revoked FROM buzzy_board_link_text WHERE id=$1", [expired.input.id]);
  assert.deepEqual(tombstone, { snapshot: [], revoked: true });
  assert.deepEqual(await confirmBoardLink(w.sql, alpha, expired.input, env, epoch + 1), conflict);
  const newReview = await w.prepare();
  assert.equal((await confirmBoardLink(w.sql, alpha, newReview.input, env, epoch + 1)).status, 201);
  assert.equal((await readBoardLink(w.sql, fresh.capability, env, epoch + 1)).status, 200);
  assert.deepEqual(await w.query("SELECT token FROM buzzy_page_shares"), [{ token: "legacy_item_unchanged" }]);
});

test("scrubs privacy-invalidation, including one-microsecond same-mode changes; unaffected owner remains active", async (t) => {
  const w = await world(t);
  const old = await w.publish();
  const otherScope = { board: "bravo_board", cards: ["good_a"] };
  const other = await previewBoardLink(w.sql, bravo, otherScope, env, epoch);
  const input = { ...otherScope, ...other.body.review as object, confirm: true };
  const active = await confirmBoardLink(w.sql, bravo, input, env, epoch);
  assert.equal(active.status, 201);
  await w.query("UPDATE buzzy_privacy_mode SET updated_at=$1 WHERE user_id='alpha'", [newStamp]);
  assert.equal(await scrubUnavailableBoardLinkText(w.sql, scrubEnv, epoch + 1), 1);
  await w.query("UPDATE buzzy_privacy_mode SET updated_at=$1 WHERE user_id='alpha'", [oldStamp]);
  assert.deepEqual(await readBoardLink(w.sql, old.capability, env, epoch + 1), denied);
  assert.equal((await readBoardLink(w.sql, active.body.capability, env, epoch + 1)).status, 200);
});

test("one maintenance sweep changes at most 100 matching rows, not an active or legacy link", async (t) => {
  const w = await world(t);
  const live = await w.publish();
  await w.query(`
    INSERT INTO buzzy_sessions (id, user_id, title)
    SELECT 'test_board_' || n, 'alpha', 'Synthetic board' FROM generate_series(1, 101) n
  `);
  await w.query(`
    INSERT INTO buzzy_whiteboards (user_id, session_id, state)
    SELECT 'alpha', id, '{"v":2,"cards":[],"links":[]}' FROM buzzy_sessions WHERE id LIKE 'test_board_%'
  `);
  await w.query(`
    INSERT INTO buzzy_board_link_text
      (id, owner_user_id, board_id, capability_hash, privacy_mode, privacy_updated_at, snapshot, expires_at_ms)
    SELECT 'test_' || b.session_id, 'alpha', b.session_id, lpad(split_part(b.session_id,'_',3),64,'0'),
      p.mode, p.updated_at, '[{"title":"Synthetic","text":"Temporary only"}]', 1
    FROM buzzy_whiteboards b JOIN buzzy_privacy_mode p ON p.user_id=b.user_id
    WHERE b.session_id LIKE 'test_board_%'
  `);
  assert.equal(await scrubUnavailableBoardLinkText(w.sql, scrubEnv, epoch), 100);
  assert.equal(await scrubUnavailableBoardLinkText(w.sql, scrubEnv, epoch), 1);
  assert.equal(await scrubUnavailableBoardLinkText(w.sql, scrubEnv, epoch), 0);
  const [count] = await w.query("SELECT CAST(count(*) AS INTEGER) AS n FROM buzzy_board_link_text WHERE revoked_at IS NOT NULL AND snapshot='[]'");
  assert.deepEqual(count, { n: 101 });
  assert.equal((await readBoardLink(w.sql, live.capability, env, epoch)).status, 200);
});
