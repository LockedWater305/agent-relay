import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, truncateSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const verifier = fileURLToPath(new URL("./verify-installer.mjs", import.meta.url));
const shell = ["main.mjs", "preload.cjs", "settings.mjs", "supervisor.mjs", "connect.mjs"];
const exeSize = 50 * 1024 * 1024 + 1;

function fixture(t, { asarCli = true, pins = [{ keyId: "fixture-only" }], listing = shell } = {}) {
  // The test- prefix must not be classified as a packaged harness. Spaces,
  // unavailable command shims and the Windows ASAR listing format are deliberate.
  const root = mkdtempSync(join(tmpdir(), "test-installer work "));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const put = (rel, data) => {
    const path = join(root, rel);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, data);
    return path;
  };
  const out = join(root, "dist-desktop");
  const app = "dist-desktop/win-unpacked/resources/app";
  const copy = join(root, "scripts", "verify-installer.mjs");
  mkdirSync(dirname(copy), { recursive: true });
  copyFileSync(verifier, copy);
  const asar = put("dist-desktop/win-unpacked/resources/app.asar",
    "fixture bytes only: api/search-token https://beezilla-fixture.beezilla.ai could not reach BeeZilla at");
  if (asarCli) {
    put("desktop/node_modules/@electron/asar/package.json", '{"bin":{"asar":"bin/asar.js"},"type":"commonjs"}');
    put("desktop/node_modules/@electron/asar/bin/asar.js", [
      'const fs = require("node:fs");',
      'fs.writeFileSync("asar-call.fixture", JSON.stringify([process.execPath, ...process.argv.slice(2)]));',
      'process.stdout.write(fs.readFileSync("asar-listing.fixture", "utf8"));',
    ].join("\n"));
  }
  put("asar-listing.fixture", listing.map((name) => "\\" + name).join("\r\n") + "\r\n");
  put(app + "/.output/server/index.mjs",
    "needsReconnect BZ_CATALOG_URL BZ_SEARCH_GATEWAY_URL BZ_MANAGED_EXPIRED " + "x".repeat(500_000));
  for (const name of ["pglite.data", "pglite.wasm", "initdb.wasm"]) {
    put(app + "/.output/server/_libs/" + name, "synthetic");
  }
  put(app + "/migrations/0001-fixture.sql", "select 1;");
  put(app + "/public/buzzy/settings.html", "connect-account" + " ".repeat(5000));
  put(app + "/publishers.json", JSON.stringify({ publishers: pins }));
  put(app + "/scripts/beezilla-local.mjs", "// ensurePgliteAssets BZ_SEARCH_EXPIRED");
  put(app + "/scripts/lib/parent-watchdog.cjs", "// fixture watchdog");
  put(app + "/bin/beezilla.mjs", "// fixture CLI");

  function makeInstaller(name, kind = "PE32+") {
    // A sparse, data-only file: test the header reader without a runnable EXE.
    const header = Buffer.alloc(512);
    header.write("MZ", 0);
    header.writeUInt32LE(128, 60);
    if (kind !== "MZ only") {
      header.writeUInt32LE(0x00004550, 128);
      header.writeUInt16LE(kind === "PE32" ? 0x14c : 0x8664, 132);
      header.writeUInt16LE(kind === "PE32" ? 0xe0 : 0xf0, 148);
      header.writeUInt16LE(0x0002, 150);
      header.writeUInt16LE(kind === "PE32" ? 0x10b : 0x20b, 152);
    }
    const path = put("dist-desktop/" + name, header);
    truncateSync(path, exeSize);
    return path;
  }

  function run(...args) {
    const r = spawnSync(process.execPath, [copy, ...args], {
      cwd: root,
      encoding: "utf8",
      timeout: 15_000,
      env: {
        PATH: join(root, "no command shims"),
        ...(process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {}),
      },
    });
    assert.ifError(r.error);
    return r;
  }
  return { root, out, app, asar, put, makeInstaller, run };
}

const sha256 = (path) => createHash("sha256").update(readFileSync(path)).digest("hex");
const output = (r) => r.stdout + r.stderr;

test("acceptance pins the explicit path and SHA-256, not the first EXE, without file/npx shims", (t) => {
  const f = fixture(t);
  f.put("dist-desktop/00 old candidate.exe", "must not be selected");
  const installer = f.makeInstaller("BeeZilla Setup fixture.EXE");
  const digest = sha256(installer);
  const r = f.run("--acceptance", "--installer", "dist-desktop/BeeZilla Setup fixture.EXE", "--expected-sha256", digest.toUpperCase());
  assert.equal(r.status, 0, output(r));
  assert.ok(r.stdout.includes("INSTALLER  " + installer));
  assert.ok(r.stdout.includes("SHA-256  " + digest));
  assert.match(r.stdout, /PASS  installer SHA-256 matches expected/);
  assert.match(r.stdout, /PASS  installer has a Windows PE executable header.*PE32\+/);
  assert.doesNotMatch(r.stdout, /00 old candidate/);
  assert.match(r.stdout, /does not prove it came from the installer, validate Authenticode, or install or launch the app/);
  assert.deepEqual(JSON.parse(readFileSync(join(f.root, "asar-call.fixture"), "utf8")), [
    process.execPath, "list", f.asar,
  ]);
});

test("diagnostic discovery with multiple EXEs fails closed and requests an explicit path", (t) => {
  const f = fixture(t);
  f.put("dist-desktop/01.exe", "first");
  f.put("dist-desktop/02.EXE", "second");
  const r = f.run();
  assert.equal(r.status, 1, output(r));
  assert.match(r.stdout, /FAIL  choose a single installer.*2 \.exe files; pass --installer PATH/);
  assert.doesNotMatch(r.stdout, /^(INSTALLER|SHA-256)  /m);
});

test("one auto-discovered PE32 file is still supported for diagnostics with zero pins", (t) => {
  const f = fixture(t, { pins: [] });
  const installer = f.makeInstaller("BeeZilla diagnostic.exe", "PE32");
  const r = f.run("--allow-zero-pins");
  assert.equal(r.status, 0, output(r));
  assert.match(r.stdout, /MODE  diagnostic/);
  assert.ok(r.stdout.includes("INSTALLER  " + installer));
  assert.match(r.stdout, /PASS  installer has a Windows PE executable header.*PE32\r?\n/);
  assert.match(r.stdout, /No expected SHA-256 provided; installer identity was not compared/);
});

test("acceptance mode requires both explicit inputs before checking any artifact", (t) => {
  const f = fixture(t);
  for (const args of [
    ["--expected-sha256", "0".repeat(64)],
    ["--installer", "build with spaces.exe"],
  ]) {
    const r = f.run("--acceptance", ...args);
    assert.equal(r.status, 2, output(r));
    assert.match(r.stderr, /--acceptance requires --installer and --expected-sha256/);
    assert.doesNotMatch(r.stdout, /INSTALLER  /);
  }
});

test("a malformed expected digest or an expected digest without an explicit path is rejected", (t) => {
  const f = fixture(t);
  const wrong = f.run("--acceptance", "--installer", "fixture.exe", "--expected-sha256", "g".repeat(64));
  assert.equal(wrong.status, 2, output(wrong));
  assert.match(wrong.stderr, /64 hexadecimal characters/);
  const missing = f.run("--expected-sha256", "0".repeat(64));
  assert.equal(missing.status, 2, output(missing));
  assert.match(missing.stderr, /requires an explicit --installer/);
});

test("acceptance rejects a zero-pin override and still gates a zero-pin resource tree", (t) => {
  const f = fixture(t, { pins: [] });
  const path = f.makeInstaller("fixture.exe");
  const args = ["--acceptance", "--installer", path, "--expected-sha256", sha256(path)];
  const r = f.run(...args, "--allow-zero-pins");
  assert.equal(r.status, 2, output(r));
  assert.match(r.stderr, /--allow-zero-pins cannot be used with --acceptance/);
  const noPins = f.run(...args);
  assert.equal(noPins.status, 1, output(noPins));
  assert.match(noPins.stdout, /FAIL  at least one publisher is pinned/);
});

test("a digest mismatch fails even when the PE header and separate resource tree pass", (t) => {
  const f = fixture(t);
  const installer = f.makeInstaller("fixture.exe");
  const r = f.run("--acceptance", "--installer", installer, "--expected-sha256", "0".repeat(64));
  assert.equal(r.status, 1, output(r));
  assert.match(r.stdout, /PASS  installer has a Windows PE executable header/);
  assert.match(r.stdout, /PASS  the shell ships main\.mjs/);
  assert.match(r.stdout, /FAIL  installer SHA-256 matches expected/);
});

test("a nonexistent explicitly selected file is not replaced by a discovered candidate", (t) => {
  const f = fixture(t);
  f.makeInstaller("other fixture.exe");
  const r = f.run("--installer", "not here.exe");
  assert.equal(r.status, 1, output(r));
  assert.match(r.stdout, /FAIL  read selected installer/);
  assert.doesNotMatch(r.stdout, /SHA-256  |other fixture\.exe/);
});

test("a DOS marker does not by itself pass the Windows PE header check", (t) => {
  const f = fixture(t);
  f.makeInstaller("DOS only fixture.exe", "MZ only");
  const r = f.run();
  assert.equal(r.status, 1, output(r));
  assert.match(r.stdout, /FAIL  installer has a Windows PE executable header/);
});

test("a fitting ASAR basename in a subdirectory cannot stand in for a required root entry", (t) => {
  const f = fixture(t, { listing: ["nested\\main.mjs", ...shell.slice(1)] });
  f.makeInstaller("fixture.exe");
  const r = f.run();
  assert.equal(r.status, 1, output(r));
  assert.match(r.stdout, /FAIL  the shell ships main\.mjs/);
  assert.match(r.stdout, /PASS  the shell ships preload\.cjs/);
});

test("a missing installed ASAR CLI fails with guidance instead of invoking a downloader", (t) => {
  const f = fixture(t, { asarCli: false });
  f.makeInstaller("fixture.exe");
  const r = f.run();
  assert.equal(r.status, 1, output(r));
  assert.match(r.stdout, /FAIL  list app\.asar with the installed CLI.*installed @electron\/asar not found/);
  assert.match(r.stdout, /installer file and unpacked contents checks: 1 failed/);
});

test("both path separators detect staged harnesses within the scripts directory", (t) => {
  const f = fixture(t);
  f.makeInstaller("fixture.exe");
  f.put(f.app + "/scripts/lib\\test-generated.mjs", "// backslash-style path");
  f.put(f.app + "/scripts/seed-examples/readme.txt", "nested fixture");
  const r = f.run();
  assert.equal(r.status, 1, output(r));
  assert.match(r.stdout, /FAIL  no test\/seed harness rides along.*2 file\(s\)/);
});
