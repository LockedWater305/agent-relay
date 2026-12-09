// One synthetic regression: durable consent consumption and claim are one insert.
// No real owner, provider request, credentials, app route, or connector.
// Run: node --test scripts/test-atomic-delivery-consent-claim.mjs
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash, generateKeyPairSync, sign, verify } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const fields = ["owner", "job", "nonce", "workspace", "channel", "thread",
  "asset", "version", "digest", "name", "caption"];
const payload = Buffer.from("only synthetic bytes");
const hash = (x) => createHash("sha256").update(x).digest("hex");
const encode = (i) => Buffer.from(JSON.stringify(["fixture/atomic-consent/v1",
  fields.map((key) => i[key])]));
const intent = { owner: "owner-synthetic", job: "job-1", nonce: "nonce-1",
  workspace: "TTEST", channel: "CTEST", thread: "1000.000001",
  asset: "asset-7", version: 1, digest: hash(payload),
  name: "PSA-999-S001.png", caption: "PSA-999-S001" };

async function claim(db, i, signature, publicKey) {
  if (hash(payload) !== i.digest || !verify(null, encode(i), publicKey,
    Buffer.from(signature, "base64"))) return "blocked";
  // One commit consumes the signed nonce and obtains the job's dispatch claim.
  // A conflicting nonce OR job cannot create an independent dispatch row.
  const { rows } = await db.query(`INSERT INTO synthetic_dispatch
    (owner, job, nonce, intent_hash, state) VALUES ($1, $2, $3, $4, 'sending')
    ON CONFLICT DO NOTHING RETURNING state`, [i.owner, i.job, i.nonce, hash(encode(i))]);
  if (rows.length) return "send";
  const existing = (await db.query(`SELECT intent_hash,state FROM synthetic_dispatch
    WHERE owner=$1 AND job=$2 AND nonce=$3`, [i.owner, i.job, i.nonce])).rows[0];
  return existing?.intent_hash === hash(encode(i)) ? "reconcile_only" : "conflict";
}
const fixtureData = JSON.stringify({ fields, intent, payload: payload.toString("base64") });
const pglite = import.meta.resolve("@electric-sql/pglite");
const schema = `CREATE TABLE IF NOT EXISTS synthetic_dispatch (
  owner text NOT NULL, job text NOT NULL, nonce text NOT NULL, intent_hash text NOT NULL,
  state text NOT NULL CHECK (state='sending'),
  PRIMARY KEY (owner,job), UNIQUE (owner,nonce)
)`;
function worker(dir, signatures, keys, stage, expected) {
  const code = `import assert from "node:assert/strict";
  import { createHash, verify, createPublicKey } from "node:crypto";
  const { PGlite } = await import(${JSON.stringify(pglite)});
  const { fields, intent, payload: b64 } = ${fixtureData};
  const payload = Buffer.from(b64,"base64");
  const hash = ${hash.toString()}, encode = ${encode.toString()};
  ${claim.toString()}
  const [dir, stage, spec] = process.argv.slice(1);
  const { signatures, key } = JSON.parse(spec);
  const publicKey = createPublicKey(key);
  const db = new PGlite(dir);
  await db.exec(${JSON.stringify(schema)});
  try {
    if (stage === "crash") {
      assert.equal(await claim(db,intent,signatures.valid,publicKey),"send");
      process.exit(42);
    }
    assert.equal(await claim(db,intent,signatures.valid,publicKey),"reconcile_only");
    // Same old approval transported to another job is cryptographically invalid.
    const otherJob = {...intent,job:"job-2"};
    assert.equal(await claim(db,otherJob,signatures.valid,publicKey),"blocked");
    // Even a separately signed intent cannot reuse the consumed nonce.
    assert.equal(await claim(db,otherJob,signatures.nonceReuse,publicKey),"conflict");
    // A fresh separately signed nonce cannot dispatch the already-claimed job.
    assert.equal(await claim(db,{...intent,nonce:"nonce-2"},signatures.jobReuse,publicKey),"conflict");
    assert.equal((await db.query("SELECT COUNT(*)::int AS n FROM synthetic_dispatch")).rows[0].n,1);
  } finally { await db.close(); }`;
  const child = spawnSync(process.execPath, ["--input-type=module", "-e", code, dir, stage,
    JSON.stringify({ signatures, key: keys.publicKey.export({ format: "pem", type: "spki" }) })],
    { encoding: "utf8", timeout: 30_000 });
  assert.ifError(child.error);
  assert.equal(child.signal, null);
  assert.equal(child.status, expected, child.stderr + child.stdout);
}
test("atomic consent claim stays consumed after worker exit and blocks fresh duplicate dispatch", () => {
  const temp = mkdtempSync(join(tmpdir(), "beezilla-consent-atomic-"));
  try {
    const keys = generateKeyPairSync("ed25519");
    const signed = (i) => sign(null, encode(i), keys.privateKey).toString("base64");
    const signatures = { valid: signed(intent), nonceReuse: signed({ ...intent, job: "job-2" }),
      jobReuse: signed({ ...intent, nonce: "nonce-2" }) };
    const db = join(temp, "db");
    worker(db, signatures, keys, "crash", 42);
    worker(db, signatures, keys, "fresh", 0);
  } finally { rmSync(temp, { recursive: true, force: true }); }
});
