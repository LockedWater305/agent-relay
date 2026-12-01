/** Run after npm ci: node --test scripts/test-desktop-staged-pglite.mjs
 * Tests the real installed engine with assets staged by the production helper.
 * No network, installer, Electron, Nitro bundle or user database is involved.
 */
import assert from "node:assert/strict";
import { copyFileSync, cpSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import test from "node:test";
import { ensurePgliteAssets, PGLITE_PAYLOADS } from "../desktop/stage-inputs.mjs";

test("the real installed PGlite can boot from staged loader bytes without the fallback directory", async t => {
  const root = fileURLToPath(new URL("../", import.meta.url));
  const source = join(root, "node_modules", "@electric-sql", "pglite");
  const installed = JSON.parse(readFileSync(join(source,"package.json"), "utf8"));
  const lock = JSON.parse(readFileSync(join(root,"package-lock.json"), "utf8")).packages["node_modules/@electric-sql/pglite"];
  assert.equal(installed.name, "@electric-sql/pglite");
  assert.equal(installed.version, lock.version, "install the locked dependencies with npm ci");

  const work = mkdtempSync(join(tmpdir(), "bee-staged-postgres-"));
  t.after(() => rmSync(work, {recursive:true, force:true}));
  const app = join(work,"app"), loader = join(app,".output","server","_libs");
  const fallback = join(app,"node_modules","@electric-sql","pglite","dist");
  mkdirSync(fallback, {recursive:true});
  mkdirSync(dirname(loader), {recursive:true});
  // Use the distribution's own JS loader, not a hand-written WASM decoder.
  cpSync(join(source,"dist"), loader, {
    recursive:true, filter: path => !PGLITE_PAYLOADS.includes(basename(path)),
  });
  writeFileSync(join(loader,"package.json"), '{"type":"module"}');
  for (const name of PGLITE_PAYLOADS) copyFileSync(join(source,"dist",name),join(fallback,name));
  ensurePgliteAssets(app);
  for (const name of PGLITE_PAYLOADS) {
    assert.ok(readFileSync(join(loader,name)).equals(readFileSync(join(source,"dist",name))),name);
  }
  renameSync(fallback, join(work,"unused-fallback"));
  const {PGlite} = await import(pathToFileURL(join(loader,"index.js")).href);
  const db = new PGlite();
  try {
    await db.exec("CREATE TABLE stage_smoke(id INT PRIMARY KEY, label TEXT NOT NULL); INSERT INTO stage_smoke VALUES (7,'copied-by-stage')");
    assert.deepEqual((await db.query("SELECT id,label FROM stage_smoke")).rows,[{id:7,label:"copied-by-stage"}]);
  } finally { await db.close(); }
});
