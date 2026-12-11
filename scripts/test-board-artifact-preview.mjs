// node --experimental-strip-types scripts/test-board-artifact-preview.mjs
// Uses real Postgres semantics in private in-memory PGlite, never an account or service.
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { boardArtifactPreviewResponse as preview } from "../src/lib/buzzy/boardArtifactPreview.ts";

const db = new PGlite();
const sql = (chunks, ...values) => db.query(chunks.reduce((out, part, i) => out + (i ? "$" + i : "") + part, ""), values).then(({ rows }) => rows);
let connections = 0;
const connection = async () => { connections++; return sql; };
const A = "sess_TestA1", B = "sess_TestB1", OTHER = "sess_TestO1";
const doc = (id, version, fmt = "md") => `/api/buzzy/documents/doc_${id}?format=${fmt}&version=${version}`;
const asset = id => `/api/buzzy/assets/${id}`;
const size = 65536;
const body = (x) => new TextEncoder().encode(x);
const check = async (name, { owner = "alice", session = A, ref, status = 200, text, mode = "markdown" }) => {
  const r = await preview(owner || undefined, connection, session, ref);
  assert.equal(r.status, status, name);
  assert.equal(r.headers.get("cache-control"), "private, no-store");
  assert.equal(r.headers.get("x-content-type-options"), "nosniff");
  if (status === 200) {
    assert.match(r.headers.get("content-type") || "", /^text\/plain; charset=utf-8$/);
    assert.equal(r.headers.get("x-bz-board-preview"), mode, name);
    assert.equal(await r.text(), text, name);
  } else {
    assert.equal(await r.text(), "", name);
  }
  console.log("PASS", name);
};
try {
  await db.exec(`
    CREATE TABLE buzzy_sessions (id TEXT PRIMARY KEY, user_id TEXT NOT NULL);
    CREATE TABLE buzzy_jobs (id TEXT PRIMARY KEY, user_id TEXT NOT NULL);
    CREATE TABLE buzzy_documents (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, job_id TEXT);
    CREATE TABLE buzzy_document_versions (doc_id TEXT, version INTEGER, content TEXT, PRIMARY KEY (doc_id, version));
    CREATE TABLE buzzy_assets (id BIGINT PRIMARY KEY, user_id TEXT, session_id TEXT, job_id TEXT, content_type TEXT, body BYTEA);
    CREATE TABLE buzzy_turn_log (id BIGSERIAL PRIMARY KEY, user_id TEXT, session_id TEXT, job_id TEXT, artifacts JSONB, created_at TIMESTAMPTZ DEFAULT now());
    CREATE INDEX idx_buzzy_turn_log_session ON buzzy_turn_log(user_id,session_id,created_at DESC);
    INSERT INTO buzzy_sessions VALUES ('sess_TestA1','alice'),('sess_TestB1','alice'),('sess_TestO1','bob');
    INSERT INTO buzzy_jobs VALUES ('job_a','alice'),('job_b','alice'),('job_other','bob');
    INSERT INTO buzzy_documents VALUES ('doc_actual','alice','job_a'),('doc_large','alice','job_a'),('doc_bound_b','alice','job_b'),('doc_other','bob','job_other');
    INSERT INTO buzzy_document_versions VALUES ('doc_actual',1,'# First immutable version'),('doc_actual',2,'# Later revision'),
      ('doc_large',1,repeat('á', 32769)),('doc_bound_b',1,'# Other job'),('doc_other',1,'# Other owner');
  `);
  const append = async (u, s, j, refs, kind = "document", when = new Date()) => db.query(
    "INSERT INTO buzzy_turn_log (user_id,session_id,job_id,artifacts,created_at) VALUES ($1,$2,$3,$4::jsonb,$5)",
    [u,s,j,JSON.stringify(refs.map(url=>({kind,url}))),when.toISOString()]
  );
  await append("alice", A, "job_a", [doc("actual",1),doc("actual",1,"pdf"),doc("large",1),doc("bound_b",1),doc("other",1),asset(11),asset(12),asset(13),asset(14),asset(15),asset(16),asset(17),asset(18),asset(19),asset(22),asset(23),asset(24)]);
  await append("alice", B, "job_b", [doc("bound_b",1)]);
  await append("alice", OTHER, "job_a", [doc("actual",1)]);
  await append("alice", A, "job_a", [asset(20)], "image");
  for (const [id, user, session, job, mime, data] of [
    [11,"alice",A,"job_a","text/typescript",body("export const square = (x: number) => x*x;")],
    [12,"alice",A,"job_a","text/markdown; charset=utf-8",body("**Published fixture**")],
    [13,"alice",A,"job_a","text/html",body("<em>fixture</em>")],
    [14,"alice",A,"job_a","text/plain",body("x".repeat(size+1))],
    [15,"alice",B,"job_a","text/plain",body("Wrong originating conversation")],
    [16,"alice",A,"job_b","text/plain",body("Wrong job")],
    [17,"bob",A,"job_a","text/plain",body("Wrong owner")],
    [18,"alice",A,"job_a","text/plain",new Uint8Array([0xff,0x00,0x42])],
    [19,"alice",A,"job_a","text/plain",body("x".repeat(size))],
    [20,"alice",A,"job_a","text/plain",body("Wrong stored receipt kind")],
    [21,"alice",A,"job_a","text/plain",body("No recorded receipt")],
    [22,"alice",A,"job_a","text/plain",body("a" + String.fromCharCode(9, 13, 10) + "b")],
    [23,"alice",A,"job_a","text/plain",body("a" + String.fromCharCode(0x1b) + "b")],
    [24,"alice",A,"job_a","text/plain",body("a" + String.fromCharCode(0x7f) + "b")],
  ]) await db.query("INSERT INTO buzzy_assets VALUES ($1,$2,$3,$4,$5,$6)",[id,user,session,job,mime,data]);

  await check("signed out; no SQL access", { owner: "", ref: doc("actual",1), status: 401 });
  await check("arbitrary URL; not a target", { ref: "https://example.invalid/file.md", status: 404 });
  await check("unversioned document; no latest fallback", { ref: "/api/buzzy/documents/doc_actual?format=md", status: 404 });
  await check("not a Talk conversation identity", { session: "talk", ref: doc("actual",1), status: 404 });
  assert.equal(connections, 0, "invalid or signed-out requests do not open a database connection");
  await check("exact pinned version 1 survives later revision", { ref: doc("actual",1), text: "# First immutable version" });
  await check("exact PDF receipt previews its saved source text, not binary", { ref: doc("actual",1,"pdf"), text: "# First immutable version" });
  await check("unlogged format and version cannot substitute", { ref: doc("actual",1,"docx"), status: 404 });
  await check("version 2 exists but was never delivered to this board", { ref: doc("actual",2), status: 404 });
  await check("authenticated owner; wrong conversation", { session: B, ref: doc("actual",1), status: 404 });
  await check("turn-log row alone cannot authorize a session owned by another user", { session: OTHER, ref: doc("actual",1), status: 404 });
  await check("authenticated document ownership keeps another user out", { owner:"bob", ref: doc("actual",1), status: 404 });
  await check("wrong document job cannot use another job's log", { ref: doc("bound_b",1), status: 404 });
  await check("other job is readable on its rightful board", { session:B, ref: doc("bound_b",1), text: "# Other job" });
  await check("oversized Unicode document is bounded by bytes", { ref: doc("large",1), status: 413 });
  await check("bound saved code returned as inert plain text", { ref: asset(11), text:"export const square = (x: number) => x*x;", mode:"plain" });
  await check("bound Markdown asset identifies its sanitized rendering mode", { ref:asset(12), text:"**Published fixture**" });
  await check("HTML MIME never served in a preview", { ref:asset(13),status:404 });
  await check("oversize text asset fails without a partial response", { ref:asset(14),status:413 });
  await check("asset belongs to another session", { ref:asset(15),status:404 });
  await check("asset job does not match receipt job", { ref:asset(16),status:404 });
  await check("asset belongs to another account", { ref:asset(17),status:404 });
  await check("invalid UTF-8 fails closed", { ref:asset(18),status:404 });
  await check("tabs and newlines remain verbatim in code", { ref:asset(22), text:"a" + String.fromCharCode(9, 13, 10) + "b", mode:"plain" });
  await check("nonprinting low control bytes are not previewed", { ref:asset(23), status:404 });
  await check("delete control character is not previewed", { ref:asset(24), status:404 });
  await check("exact 64KiB asset is accepted", { ref:asset(19),text:"x".repeat(size),mode:"plain" });
  await check("a receipt labeled image does not authorize a text preview", { ref:asset(20),status:404 });
  await check("matching account, session and job without the exact receipt are insufficient", { ref:asset(21),status:404 });
  await db.query(`INSERT INTO buzzy_turn_log (user_id,session_id,job_id,artifacts,created_at)
    SELECT 'alice','sess_TestA1','job_a','[]'::jsonb, now() + interval '1 hour' FROM generate_series(1,200)`);
  await check("old receipt outside the 200 indexed recent turns remains link-only", { ref:doc("actual",1), status:404 });
} finally {
  await db.close();
}
