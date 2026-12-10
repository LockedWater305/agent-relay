#!/usr/bin/env node
/**
 * Check the selected Windows installer file and the separate unpacked build tree.
 * Requires a previous desktop build and its installed desktop dependencies.
 *
 * Run without flags to inspect the only .exe in dist-desktop, if exactly one exists.
 * For acceptance evidence, provide an explicit installer file and expected SHA-256.
 * This does not check Authenticode or establish what that installer installs.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { closeSync, existsSync, fstatSync, openSync, readFileSync, readdirSync, readSync, statSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(ROOT, "dist-desktop");
const UNPACKED = join(OUT, "win-unpacked", "resources");
const ASAR = join(UNPACKED, "app.asar");
const APP = join(UNPACKED, "app");

const usage = [
  "Usage: node scripts/verify-installer.mjs [--installer PATH] [--expected-sha256 HEX] [--allow-zero-pins]",
  "       node scripts/verify-installer.mjs --acceptance --installer PATH --expected-sha256 HEX",
  "",
  "Without --installer, diagnostics require exactly one .exe in dist-desktop.",
  "--allow-zero-pins is for diagnostics only. The unpacked resources are checked separately.",
].join("\n");

let values;
try {
  ({ values } = parseArgs({
    options: {
      acceptance: { type: "boolean" },
      installer: { type: "string" },
      "expected-sha256": { type: "string" },
      "allow-zero-pins": { type: "boolean" },
      help: { type: "boolean" },
    },
  }));
  if (values.help) {
    console.log(usage);
    process.exit(0);
  }
  if (values.installer !== undefined && !values.installer.trim()) {
    throw new Error("--installer must name a file");
  }
  const digest = values["expected-sha256"];
  if (digest !== undefined && !/^[a-f0-9]{64}$/i.test(digest)) {
    throw new Error("--expected-sha256 must be 64 hexadecimal characters");
  }
  if (values.acceptance && (!values.installer || digest === undefined)) {
    throw new Error("--acceptance requires --installer and --expected-sha256");
  }
  if (digest !== undefined && !values.installer) {
    throw new Error("--expected-sha256 requires an explicit --installer");
  }
  if (values.acceptance && values["allow-zero-pins"]) {
    throw new Error("--allow-zero-pins cannot be used with --acceptance");
  }
} catch (err) {
  console.error(err.message + "\n\n" + usage);
  process.exit(2);
}

const allowZeroPins = values["allow-zero-pins"];
const expectedSha256 = values["expected-sha256"]?.toLowerCase();
let failures = 0;
const check = (name, ok, detail = "") => {
  if (!ok) failures++;
  console.log((ok ? "PASS" : "FAIL") + "  " + name + (detail ? " — " + detail : ""));
};

if (!existsSync(OUT)) {
  console.error("no dist-desktop/ — run: node desktop/dist.mjs all");
  process.exit(2);
}

console.log("MODE  " + (values.acceptance ? "acceptance evidence" : "diagnostic"));
console.log("RESOURCES  " + UNPACKED);
console.log("LIMIT  The unpacked tree is checked separately. This does not prove it came from the installer, validate Authenticode, or install or launch the app.");

function peKind(fd, length) {
  const dos = Buffer.alloc(64);
  if (length < dos.length || readSync(fd, dos, 0, dos.length, 0) !== dos.length || dos.toString("ascii", 0, 2) !== "MZ") return null;
  const offset = dos.readUInt32LE(60);
  const header = Buffer.alloc(26); // PE signature, COFF header, optional-header magic
  if (offset < dos.length || offset > length - header.length ||
      readSync(fd, header, 0, header.length, offset) !== header.length ||
      header.readUInt32LE(0) !== 0x00004550) return null;
  const optionalLength = header.readUInt16LE(20);
  const characteristics = header.readUInt16LE(22);
  if (optionalLength < 2 || offset + 24 + optionalLength > length ||
      !(characteristics & 0x0002) || (characteristics & 0x2000)) return null;
  const magic = header.readUInt16LE(24);
  if (magic === 0x10b) return "PE32";
  if (magic === 0x20b) return "PE32+";
  return null;
}

function inspectInstaller(path) {
  if (!statSync(path).isFile()) throw new Error("not a regular file");
  const fd = openSync(path, "r");
  try {
    const before = fstatSync(fd);
    if (!before.isFile()) throw new Error("not a regular file");
    const kind = peKind(fd, before.size);
    const hash = createHash("sha256");
    const buffer = Buffer.alloc(1024 * 1024);
    for (let offset = 0; offset < before.size;) {
      const size = readSync(fd, buffer, 0, Math.min(buffer.length, before.size - offset), offset);
      if (size === 0) throw new Error("installer changed while being read");
      hash.update(buffer.subarray(0, size));
      offset += size;
    }
    const after = fstatSync(fd);
    if (after.size !== before.size || after.mtimeMs !== before.mtimeMs || after.ctimeMs !== before.ctimeMs) {
      throw new Error("installer changed while being read");
    }
    return { size: before.size, kind, sha256: hash.digest("hex") };
  } finally {
    closeSync(fd);
  }
}

// ── the explicitly selected installer or the only diagnostic candidate ─────
let installer = values.installer ? resolve(values.installer) : null;
if (!installer) {
  const candidates = readdirSync(OUT, { withFileTypes: true }).filter((entry) => entry.isFile() && /\.exe$/i.test(entry.name));
  if (candidates.length === 1) installer = join(OUT, candidates[0].name);
  else check("choose a single installer", false, candidates.length + " .exe files; pass --installer PATH");
}
if (installer) {
  console.log("INSTALLER  " + installer);
  try {
    const { size, kind, sha256 } = inspectInstaller(installer);
    check("installer exceeds 50 MiB", size > 50 * 1024 * 1024, (size / 1024 / 1024).toFixed(1) + " MiB");
    check("installer has a Windows PE executable header", Boolean(kind), kind ?? "missing or invalid PE32/PE32+ header");
    console.log("SHA-256  " + sha256);
    if (expectedSha256) check("installer SHA-256 matches expected", sha256 === expectedSha256, "expected " + expectedSha256);
    else console.log("NOTE  No expected SHA-256 provided; installer identity was not compared.");
  } catch (err) {
    check("read selected installer", false, err.message);
  }
}

function listAsar() {
  // The desktop lockfile installs @electron/asar. Invoke its declared JS bin
  // through this Node process, not a shell/executable shim or a registry lookup.
  const packageDir = join(ROOT, "desktop", "node_modules", "@electron", "asar");
  const manifestPath = join(packageDir, "package.json");
  if (!existsSync(manifestPath)) throw new Error("installed @electron/asar not found; install the locked desktop dependencies");
  const { bin } = JSON.parse(readFileSync(manifestPath, "utf8"));
  const script = typeof bin === "string" ? bin : bin?.asar;
  if (typeof script !== "string" || !script) throw new Error("installed @electron/asar has no asar CLI entry");
  const cli = resolve(packageDir, script);
  const withinPackage = relative(packageDir, cli);
  if (!withinPackage || withinPackage === ".." || withinPackage.startsWith(".." + sep) ||
      isAbsolute(withinPackage) || !/\.(?:[cm])?js$/i.test(cli) || !existsSync(cli) || !statSync(cli).isFile()) {
    throw new Error("installed @electron/asar CLI entry is invalid or missing");
  }
  return execFileSync(process.execPath, [cli, "list", ASAR], { encoding: "utf8", cwd: ROOT, stdio: ["ignore", "pipe", "pipe"] });
}

// ── the app shell inside the asar ───────────────────────────────────────────
if (!existsSync(ASAR)) {
  check("app.asar exists", false, "missing");
} else {
  try {
    const files = new Set(listAsar().split(/\r?\n/).map((p) => p.replaceAll("\\", "/").replace(/^\//, "")));
    for (const file of ["main.mjs", "preload.cjs", "settings.mjs", "supervisor.mjs", "connect.mjs"]) {
      check("the shell ships " + file, files.has(file), file);
    }
  } catch (err) {
    check("list app.asar with the installed CLI", false, err.message);
  }
  // The connect flow is the only thing that can obtain OUR credentials, so a stage
  // that ships it without the search half would silently ship BYOK-only behaviour.
  // asar stores file bodies uncompressed, so the bytes of connect.mjs are searchable
  // in the archive itself — no extraction, no temp files, no cwd surprises.
  try {
    const archive = readFileSync(ASAR, "latin1");
    check("the connect flow also asks for a search token", archive.includes("api/search-token"));
    // s9g: without a baked default the Connect item is dead on every real install.
    check("the app knows the BeeZilla address without env", /https:\/\/beezilla[a-z0-9.-]*\.(railway\.app|beezilla\.ai)/.test(archive));
    // These two live OUTSIDE app.asar (scripts/ and .output/ are staged as real files
    // in resources/app), so searching the archive finds nothing and lies about a good
    // build — the same mistake as the earlier PGLite check.
    const launcherText = existsSync(join(APP, "scripts", "beezilla-local.mjs"))
      ? readFileSync(join(APP, "scripts", "beezilla-local.mjs"), "utf8")
      : "";
    const serverText = existsSync(join(APP, ".output", "server", "index.mjs"))
      ? readFileSync(join(APP, ".output", "server", "index.mjs"), "utf8")
      : "";
    // s9i: the shipped shell must degrade honestly when our cloud is unreachable.
    check("the app says so when BeeZilla is unreachable", archive.includes("could not reach BeeZilla at"));
    // s9f: the shipped launcher must be able to say "expired", not "off".
    check("the launcher can distinguish an expired session", launcherText.includes("BZ_SEARCH_EXPIRED"));
    check("the runtime API reports needsReconnect", serverText.includes("needsReconnect"));
  } catch (err) {
    check("the connect flow also asks for a search token", false, `could not read the asar: ${err instanceof Error ? err.message : err}`);
  }
}

// ── the runtime tree inside the asar's extraResources ───────────────────────
if (!existsSync(APP)) {
  check("the runtime tree exists (resources/app)", false, "missing");
} else {
  const server = join(APP, ".output", "server", "index.mjs");
  check("the server bundle exists", existsSync(server));

  if (existsSync(server)) {
    const code = readFileSync(server, "utf8");
    check("the server bundle meets the size sanity check", code.length > 500_000, `${Math.round(code.length / 1024)} KB`);
    // Feature markers: each one is a route the packaged app must actually contain.
    check("the recipe catalog client is present", code.includes("BZ_CATALOG_URL"));
    check("managed search routing is present", code.includes("BZ_SEARCH_GATEWAY_URL"));
    check("the managed-expiry refusal is present", code.includes("BZ_MANAGED_EXPIRED"));
  }

  const migrations = join(APP, "migrations");
  const sql = existsSync(migrations) ? readdirSync(migrations).filter((f) => f.endsWith(".sql")).length : 0;
  check("migrations are staged", sql > 0, `${sql} .sql file(s)`);

  // PGLite's data/wasm files are restored into .output/server/_libs by the launcher
  // at boot, from the package that ships them. Either location is correct; what
  // matters is that the bytes are present somewhere the launcher can find them.
  const libs = join(APP, ".output", "server", "_libs");
  const pkgDist = join(APP, "node_modules", "@electric-sql", "pglite", "dist");
  const assets = ["pglite.data", "pglite.wasm", "initdb.wasm"].filter(
    (f) => existsSync(join(libs, f)) || existsSync(join(pkgDist, f)),
  );
  check("PGLite assets are available to the launcher", assets.length === 3, `${assets.length}/3`);
  check(
    "the launcher restores them at boot",
    existsSync(join(APP, "scripts", "beezilla-local.mjs")) &&
      readFileSync(join(APP, "scripts", "beezilla-local.mjs"), "utf8").includes("ensurePgliteAssets"),
  );

  const settingsPage = join(APP, "public", "buzzy", "settings.html");
  const page = existsSync(settingsPage) ? readFileSync(settingsPage, "utf8") : "";
  check("the settings page is staged", page.length > 5000, `${page.length} bytes`);
  check("the settings page can connect an account", page.includes("connect-account"));

  const pinsFile = join(APP, "publishers.json");
  let pins = -1;
  try {
    const { publishers } = JSON.parse(readFileSync(pinsFile, "utf8"));
    if (Array.isArray(publishers)) pins = publishers.length;
  } catch {}
  check("the publisher pin file is staged", pins >= 0, pins >= 0 ? `${pins} pin(s)` : "missing/unreadable");
  if (allowZeroPins) {
    console.log(`NOTE  Nonzero pin count is not required in --allow-zero-pins diagnostics (found ${Math.max(0, pins)}).`);
  } else {
    check("at least one publisher is pinned (or every recipe is untrusted)", pins > 0, `${pins} pin(s)`);
  }

  const scripts = join(APP, "scripts", "beezilla-local.mjs");
  check("the launcher is staged", existsSync(scripts));
  check("the parent watchdog is staged", existsSync(join(APP, "scripts", "lib", "parent-watchdog.cjs")));
  check("the CLI is staged", existsSync(join(APP, "bin", "beezilla.mjs")));

  // The installer carries behaviour, not sources. `scripts/` was copied wholesale
  // until desktop/dist.mjs grew a closure walk, so every install shipped the
  // recipe-seal sources, the check corpus and the test harness as readable .ts.
  const staged = [];
  const walk = (dir) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else staged.push(p);
    }
  };
  const scriptRoot = join(APP, "scripts");
  if (existsSync(scriptRoot)) walk(scriptRoot);
  const sources = staged.filter((p) => /\.ts$/i.test(p));
  const harness = staged.filter((p) =>
    relative(scriptRoot, p).split(/[\\/]/).some((part) => /^(test-|seed-|give-)/i.test(part)),
  );
  check("no TypeScript sources ride along in the runtime tree", sources.length === 0, `${sources.length} .ts file(s)`);
  check("no test/seed harness rides along", harness.length === 0, `${harness.length} file(s)`);
  check("the runtime script closure is small", staged.length <= 12, `${staged.length} files`);
}

console.log(`\ninstaller file and unpacked contents checks: ${failures === 0 ? "passed" : `${failures} failed`}`);
process.exit(failures === 0 ? 0 : 1);
