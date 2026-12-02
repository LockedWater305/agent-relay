#!/usr/bin/env node
// npm ci, then: node --experimental-vm-modules --test scripts/test-local-db-migration-paths.mjs
// Executes the production migration loop against a real embedded Postgres. Each
// launch gets a new module context. Only the install root and source of SQL are
// virtual: Node's actual win32/posix path functions run on every host.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { stripTypeScriptTypes } from "node:module";
import { posix, win32 } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { PGlite } from "@electric-sql/pglite";

const sourceUrl = new URL("../src/lib/db.ts", import.meta.url);
const source = stripTypeScriptTypes(await readFile(sourceUrl, "utf8"));
const first = "0001_state.sql", second = "0002_next.sql";
const probe = n => `
  CREATE TABLE IF NOT EXISTS probe (id INT PRIMARY KEY, runs INT NOT NULL);
  INSERT INTO probe VALUES (${n},1) ON CONFLICT (id) DO UPDATE SET runs=probe.runs+1;
`;
const c = String.raw`C:\Program Files\BeeZilla\resources\app`;
const d = String.raw`D:\Apps\BeeZilla\resources\app`;

async function launch(pg, root, files, path = win32, bundled = false) {
  const context = vm.createContext({ process: { env: { BZ_RUNTIME: "local" }, cwd: () => root }, console });
  const directory = path.join(root, "migrations");
  const dependencies = {
    "./runtime": { isLocalRuntime: () => true, localDataDir: () => "fixture" },
    "@electric-sql/pglite": { PGlite: class { constructor() { return pg; } } },
    "node:path": { dirname: path.dirname, join: path.join },
    "node:url": { fileURLToPath },
    "node:fs/promises": {
      readdir: async dir => { assert.equal(dir, directory); return Object.keys(files); },
      readFile: async file => {
        assert.equal(path.dirname(file), directory);
        const sql = files[path.basename(file)];
        assert.equal(typeof sql, "string");
        return sql;
      },
    },
  };
  const module = new vm.SourceTextModule(source, {
    context, identifier: sourceUrl.href,
    initializeImportMeta(meta) {
      meta.url = sourceUrl.href;
      if (bundled) meta.glob = () => Object.fromEntries(Object.entries(files).map(([f, sql]) => [`/migrations/${f}`, sql]));
    },
    async importModuleDynamically(id) {
      const dependency = getDependency(id);
      if (dependency.status === "unlinked") await dependency.link(getDependency);
      if (dependency.status === "linked") await dependency.evaluate();
      return dependency;
    },
  });
  const modules = new Map();
  function getDependency(id) {
    assert.ok(Object.hasOwn(dependencies, id), `unexpected dependency: ${id}`);
    if (!modules.has(id)) {
      const exports = dependencies[id];
      modules.set(id, new vm.SyntheticModule(Object.keys(exports), function () {
        for (const [name, value] of Object.entries(exports)) this.setExport(name, value);
      }, { context }));
    }
    return modules.get(id);
  }
  await module.link(getDependency);
  await module.evaluate();
  // Observe the same eager bootstrap the production runtime also observes.
  // Otherwise a deliberate failure leaks a duplicate rejected promise from the VM.
  const [explicit] = await Promise.allSettled([
    module.namespace.ensureDbReady(), context.__pgBootstrapPromise__,
  ]);
  if (explicit.status === "rejected") throw explicit.reason;
}

const ledger = async pg => (await pg.query("SELECT name, applied_at::text AS stamp FROM _migrations ORDER BY name")).rows;
const runs = async pg => (await pg.query("SELECT id,runs FROM probe ORDER BY id")).rows;

test("new Windows installs store bare filenames and can move without replay", async t => {
  const pg = new PGlite(); t.after(() => pg.close());
  await launch(pg, c, { [first]: probe(1) });
  const old = await ledger(pg);
  assert.deepEqual(old.map(r => r.name), [first]);
  await launch(pg, d, { [first]: probe(1), [second]: probe(2) });
  assert.deepEqual((await ledger(pg)).map(r => r.name), [first,second]);
  assert.deepEqual((await ledger(pg)).filter(r => r.name === first), old);
  assert.deepEqual(await runs(pg), [{ id: 1, runs: 1 },{ id: 2, runs: 1 }]);
});

test("an existing absolute Windows key survives relocation and bundled or POSIX restarts", async t => {
  const pg = new PGlite(); t.after(() => pg.close());
  // Seed a legacy ledger row exactly as the previous Windows fallback did.
  await pg.exec("CREATE TABLE _migrations(name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())");
  await pg.exec(probe(1));
  const legacy = win32.join(c, "migrations", first);
  await pg.query("INSERT INTO _migrations(name) VALUES ($1)", [legacy]);
  const original = (await ledger(pg))[0], files = { [first]: probe(1), [second]: probe(2) };
  await launch(pg, d, files);
  const upgraded = await ledger(pg);
  assert.deepEqual(upgraded.map(r => r.name).sort(), [legacy,second].sort());
  assert.deepEqual(upgraded.find(r => r.name === legacy), original);
  await launch(pg, "/applications/beezilla", files, posix);
  await launch(pg, "/bundle", files, posix, true);
  assert.deepEqual(await ledger(pg), upgraded);
  assert.deepEqual(await runs(pg), [{ id: 1, runs: 1 },{ id: 2, runs: 1 }]);
});

test("a failed local SQL migration reports a safe class and rolls back only that migration", async t => {
  const pg = new PGlite(); t.after(() => pg.close());
  await launch(pg, "/local", { [first]: probe(1) }, posix, true);
  const original = await ledger(pg);
  const conflict = "INSERT INTO probe VALUES (1,99);";
  await assert.rejects(
    launch(pg, "/local", { [first]: probe(1), [second]: probe(2) + conflict }, posix, true),
    (error) => {
      assert.equal(error.name, "LocalDatabaseMigrationError");
      assert.equal(error.message, "Local database migration failed.");
      assert.equal(error.cause?.code, "23505");
      return true;
    },
  );
  assert.deepEqual(await ledger(pg), original);
  assert.deepEqual(await runs(pg), [{ id: 1, runs: 1 }]);
  await launch(pg, "/local", { [first]: probe(1), [second]: probe(2) }, posix, true);
  assert.deepEqual((await ledger(pg)).find(row => row.name === first), original[0]);
  assert.deepEqual(await runs(pg), [{ id: 1, runs: 1 }, { id: 2, runs: 1 }]);
});
