/**
 * Staged Vite/Nitro equivalent of test-desktop-db-upgrade.mjs. Build desktop
 * v0.3.7 in ../db037 and this checkout with npm run build after npm ci.
 * No installer, updater, graph runner, provider calls, or user data.
 *   node scripts/test-desktop-db-runtime-upgrade.mjs [--move-app]
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { basename, dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { once } from "node:events";

const script = fileURLToPath(import.meta.url);
const root = dirname(dirname(script));
const shipped = "a843377929ec01128619956e95f50c26698d60a3";

if (process.argv[2] === "--child") {
  try {
    await launch(process.argv[3]);
    process.exit(0);
  } catch (err) {
    console.error(err);
    process.exit(1);
  }
} else {
  const oldRoot = join(root, "..", "db037");
  assert.equal(execFileSync("git", ["rev-parse", "HEAD"], { cwd: oldRoot, encoding: "utf8" }).trim(), shipped);
  const base = mkdtempSync(join(root, ".bz-runtime-db-"));
  const moved = process.argv.includes("--move-app");
  const previous = join(base, "old app");
  const next = moved ? join(base, "new app") : previous;
  function stage(dir, app) {
    // Only the runtime, SQL, and WASM payloads used by the graph routes. The
    // node_modules in the parent is locked identically for the two builds.
    for (const file of [".output", "migrations", "package.json"]) {
      cpSync(join(dir, file), join(app, file), { recursive: true });
    }
    const libs = join(app, ".output", "server", "_libs");
    mkdirSync(libs, { recursive: true });
    for (const f of ["pglite.data", "pglite.wasm", "initdb.wasm"]) {
      const src = join(dir, "node_modules", "@electric-sql", "pglite", "dist", f);
      if (existsSync(src) && !existsSync(join(libs, f))) copyFileSync(src, join(libs, f));
    }
  }
  const run = (cwd, step) => execFileSync(process.execPath, [script, "--child", step],
    { cwd, timeout: 120_000, stdio: "inherit" });
  try {
    stage(oldRoot, previous);
    run(previous, "seed");
    rmSync(previous, { recursive: true, force: true, maxRetries: 5 });
    stage(root, next);
    run(next, "upgrade");
    run(next, "reopen");
    console.log("PASS: built runtime v0.3.7 -> desktop review -> restart; app path " + (moved ? "changed" : "unchanged"));
  } finally {
    rmSync(base, { recursive: true, force: true, maxRetries: 5 });
  }
}

async function launch(step) {
  const cwd = process.cwd();
  const base = dirname(cwd);
  assert.equal(dirname(base), root);
  assert.match(basename(base), /^\.bz-runtime-db-[a-zA-Z0-9]+$/);
  assert.ok(["old app", "new app"].includes(basename(cwd)));
  assert.ok(["seed", "upgrade", "reopen"].includes(step));
  const token = randomUUID();
  const host = "127.0.0.1";
  const sock = createServer().listen(0, host);
  await once(sock, "listening");
  const port = String(sock.address().port);
  await new Promise(resolve => sock.close(resolve));
  Object.assign(process.env, {
    PORT: port, HOST: host, NITRO_PORT: port, NITRO_HOST: host,
    DATABASE_URL: "", BZ_RUNTIME: "local", BZ_DATA_DIR: join(base, "fixture data"),
    BZ_RUNTIME_TOKEN: token, BZ_LOCAL_TOKEN: token, NODE_ENV: "production",
    BZ_LOCAL_OWNER_NAME: "Upgrade fixture", BZ_LOCAL_OWNER_EMAIL: "fixture@example.invalid",
  });
  const request = async (suffix = "", body, status = 200) => {
    const r = await fetch("http://" + host + ":" + port + "/api/buzzy/graphs" + suffix, {
      method: body ? "POST" : "GET", redirect: "error", signal: AbortSignal.timeout(25_000),
      headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    });
    assert.equal(r.status, status, "graph route " + suffix + " returned " + r.status);
    return r.json();
  };
  const id = "graph_fixture";
  const save = n => request("", {
    id, title: "Draft " + n, nodes: [{ key: "a", kind: "gate" }, { key: "b", kind: "review" }],
    edges: [{ from: "a", to: "b", kind: "gate" }],
  });
  const route = "/" + id;
  const history = async () => (await request(route + "/revisions")).revisions.map(r => r.revision);
  await import(pathToFileURL(join(cwd, ".output", "server", "index.mjs")).href);
  for (let retry = 0; ; retry++) {
    try { await request(); break; } catch (err) {
      if (retry >= 60 || err.cause?.code !== "ECONNREFUSED") throw err;
      await new Promise(resolve => setTimeout(resolve, 150));
    }
  }
  const pg = await globalThis.__pgliteInstance__;
  assert.ok(pg, "runtime must use the embedded database");
  try {
    const { rows } = await pg.query("SELECT name, applied_at::text AS at FROM _migrations ORDER BY name");
    console.log("VITE " + step + ": " + rows.length + " ledger entries; " +
      rows.filter(r => r.name !== basename(r.name)).length + " include a directory");
    const files = readdirSync("migrations").filter(f => f.endsWith(".sql")).sort();
    assert.deepEqual(rows.map(r => basename(r.name)).sort(), files);
    const state = join(base, "authored.json");
    const upgraded = join(base, "ledger.json");
    const head = async () => (await request(route)).graph;
    if (step === "seed") {
      assert.equal(rows.length, 59);
      assert.equal((await pg.query("SELECT to_regclass('buzzy_graph_revisions') AS t")).rows[0].t, null);
      for (let n = 1; n <= 3; n++) assert.equal((await save(n)).version, n);
      const graph = await head();
      assert.equal(graph.title, "Draft 3");
      writeFileSync(state, JSON.stringify({ graph, rows }));
      console.log("PASS: built 0.3.7 saved a real local workflow three times via loopback");
      return;
    }
    const original = JSON.parse(readFileSync(state, "utf8"));
    const keys = rows => rows.map(r => [basename(r.name), r.at]).sort();
    assert.deepEqual(keys(rows.filter(r => basename(r.name) !== "0055_local_graph_revisions.sql")), keys(original.rows));
    if (step === "upgrade") {
      assert.deepEqual(await head(), original.graph);
      assert.deepEqual(await history(), [3]);
      await request(route + "/revisions/2", undefined, 404);
      assert.equal((await save(4)).version, 4);
      writeFileSync(upgraded, JSON.stringify(rows));
    } else {
      assert.deepEqual(rows, JSON.parse(readFileSync(upgraded, "utf8")));
    }
    assert.deepEqual(await history(), [4, 3]);
    assert.equal((await request(route + "/revisions/3")).spec.title, "Draft 3");
    const latest = await head();
    assert.equal(latest.title, "Draft 4");
    assert.equal(latest.edges[0].kind, "gate");
    assert.equal((await pg.query("SELECT id FROM buzzy_graph_runs")).rows.length, 0);
    console.log("PASS: Vite " + step + ": history [4,3], graph and gate intact, no runs");
  } finally {
    await pg.close();
  }
}
