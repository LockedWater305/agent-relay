#!/usr/bin/env node
/**
 * Release staging for the desktop app.
 *
 * `stage` builds the self-contained runtime tree that ships beside the window:
 * the Nitro output, the launcher, the CLI and — crucially — only the PRODUCTION
 * dependency closure. Copying node_modules wholesale ships ~700 MB of test and
 * build tooling and every Windows user pays for it in download size.
 *
 * `all` then hands that tree to electron-builder (NSIS on Windows).
 *
 * `dir` is the LOCAL TEST build: the same stage, then an unpacked, unsigned app
 * for the current platform only (`--mac dir` on macOS). It carries no publisher
 * pins and writes no installer, so it exists to launch the packaged layout on a
 * machine that cannot make a release. Its output is never a release.
 *
 * Layout it produces (and that main.mjs expects when packaged):
 *   <install>/resources/app.asar        main.mjs, supervisor.mjs
 *   <install>/resources/app/            .output/ scripts/ bin/ package.json node_modules/
 */
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { cpSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, posix, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { requireServerEntry, writeCspManifest } from "../scripts/build-desktop-csp.mjs";
import { productionDependencyClosure, copyProductionDependency, ensurePgliteAssets } from "./stage-inputs.mjs";
import { finishCheckout, observeCheckout, observeStagedRuntime } from "./stage-receipt.mjs";

const DESKTOP = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(DESKTOP, "..");
const STAGE = join(DESKTOP, "stage");
const APP = join(STAGE, "app");
const RECEIPT = join(STAGE, "MANIFEST.json");
const STAGE_LOCK = join(STAGE, ".build-lock");
const OUT = join(ROOT, "dist-desktop"); // package.json build.directories.output

const log = (msg) => console.log(`[dist] ${msg}`);

// Invoke the pinned JS entry rather than an npm shim (npx.cmd is not a native
// executable on Windows). Never search PATH/parent node_modules or install here.
function lockedCli(cwd, name, bin) {
  const lockfile = join(cwd, "package-lock.json");
  const pin = JSON.parse(readFileSync(lockfile, "utf8")).packages?.[`node_modules/${name}`];
  if (typeof pin?.version !== "string" || typeof pin.integrity !== "string" || !pin.integrity || pin.bin?.[name] !== bin) {
    throw new Error(`${name}: ${lockfile} does not pin ${bin}`);
  }

  const pkg = join(realpathSync(cwd), "node_modules", name);
  const manifest = join(pkg, "package.json");
  const entry = join(pkg, bin);
  for (const file of [manifest, entry]) {
    if (!existsSync(file)) {
      throw new Error(`${name}: missing installed file ${file}; install the locked dependencies separately in ${cwd}`);
    }
    if (!statSync(file).isFile() || relative(file, realpathSync(file)) !== "") {
      throw new Error(`${name}: expected a regular file at the locked install path ${file}`);
    }
  }
  const installed = JSON.parse(readFileSync(manifest, "utf8"));
  const declared = typeof installed.bin === "string" ? installed.bin : installed.bin?.[name];
  if (installed.name !== name || installed.version !== pin.version ||
      typeof declared !== "string" || declared.replace(/^\.\//, "") !== bin) {
    throw new Error(`${name}: installed package does not match locked ${pin.version} and entry ${bin}`);
  }
  return entry;
}

function runCli(cwd, entry, args, env = process.env) {
  execFileSync(process.execPath, [entry, ...args], { cwd, env, stdio: "inherit", shell: false });
}

function runBuilder(builder, args, attempt) {
  // Only the direct locked packaging CLI receives the ID. Neither prebuild
  // child commands nor a separate electron-builder invocation can claim it.
  runCli(DESKTOP, builder, args, {
    ...process.env, BZ_DESKTOP_STAGE_ATTEMPT: attempt, BZ_DESKTOP_PACK_DIR: mode === "dir" ? "1" : "0",
  });
}

async function stage(receiptFile) {
  const checkoutBefore = observeCheckout(ROOT);
  const vite = lockedCli(ROOT, "vite", "bin/vite.js");
  // Calling Vite directly bypasses npm's prebuild hooks. A clean source tree
  // has no recipe modules yet. Use the same pinned sync and leak checks as the
  // normal build before replacing any previous stage. With no credentials the
  // sync uses the checked-in public stubs, unless BZ_REQUIRE_PRIVATE forbids it.
  runCli(ROOT, join(ROOT, "scripts/sync-private.mjs"), []);
  runCli(ROOT, join(ROOT, "scripts/assert-no-private-modules.mjs"), []);
  // This invocation owns STAGE_LOCK. Clear old generated contents, not the
  // lock that keeps another stage/pack attempt from racing this copy.
  for (const name of readdirSync(STAGE)) {
    const child = join(STAGE, name);
    if (child !== STAGE_LOCK) rmSync(child, { recursive: true, force: true });
  }
  mkdirSync(APP, { recursive: true });

  // Always rebuild. `vite build` takes under a second here, and skipping it when
  // `.output` merely EXISTS ships whatever was built last — that is how the
  // packaged app ended up running pre-pin-file server code and reporting zero
  // publisher keys while the shipped publishers.json had one.
  log("building the runtime (vite build)…");
  runCli(ROOT, vite, ["build"], { ...process.env, NODE_ENV: "production" });
  // dist uses Vite directly, so npm's postbuild hook does not run here.
  // Generate from the exact trees that will be copied, before staging anything.
  await writeCspManifest(ROOT);

  // `migrations/` is not optional: the schema comes from those .sql files at
  // boot. A stage without them starts, listens, and fails every DB route with
  // 'relation "ar_missions" does not exist' — which looks like a data bug.
  for (const dir of [".output", "bin", "migrations", "public"]) {
    if (!existsSync(join(ROOT, dir))) continue;
    log(`copying ${dir}`);
    cpSync(join(ROOT, dir), join(APP, dir), { recursive: true });
  }
  // We called the CSP-only builder helper above. Require the entry from the
  // actual staged copy, not merely the source output, before issuing a receipt.
  requireServerEntry(APP);
  // `scripts/` used to be copied wholesale: 89 files of test probes, seeds and
  // TypeScript sources rode along with the launcher, so every installer shipped
  // the recipe-seal sources, the check corpus and the internal test harness in
  // readable form. Stage the import closure of the three scripts the runtime
  // actually starts instead, and refuse the build if anything else appears.
  stageRuntimeScripts();
  cpSync(join(ROOT, "package.json"), join(APP, "package.json"));

  // Publisher pins travel with the app. A build that ships zero pins trusts no
  // recipe — correct-but-useless, so `all` (the release path) refuses outright.
  // Production pins should NOT live in the repo — they come from a build secret.
  // Same resolution order the runtime uses (env file -> repo file), so what the
  // installer trusts is exactly what the build was told to trust.
  const pinsFile = process.env.BZ_RECIPE_PUBLISHER_FILE || join(ROOT, "publishers.json");
  if (existsSync(pinsFile)) {
    cpSync(pinsFile, join(APP, "publishers.json"));
    const pins = JSON.parse(readFileSync(pinsFile, "utf8")).publishers ?? [];
    log(`publisher pins: ${pins.length} (from ${pinsFile})`);
    if (pins.length === 0 && mode === "all") {
      throw new Error(
        "refusing to build a release with no publisher pins — point BZ_RECIPE_PUBLISHER_FILE at the production key set",
      );
    }
  } else if (mode === "all") {
    throw new Error("refusing to build a release with no publishers.json");
  } else if (mode === "dir") {
    log("no publishers.json — this local test build trusts no recipe publisher");
  }

  // Production dependency closure.
  //
  // `npm ls --omit=dev` was the obvious tool and it is the wrong one: it prints
  // the installed tree, so a local `npm install --no-save electron` (269 MB) and
  // stray dev packages ended up in the release — 714 MB instead of ~150 MB. Walk
  // the manifest's `dependencies` instead, resolving each name the way Node does.
  log("resolving the production dependency closure");
  const { directories: closure, optionalMissing } = productionDependencyClosure(ROOT);
  for (const entry of optionalMissing) log(`optional dependency absent: ${entry.name} from ${entry.from}`);
  let copied = 0;
  for (const dir of closure) {
    const target = join(APP, dir.slice(ROOT.length + 1));
    if (/[\\/]node_modules[\\/]electron([\\/]|$)/.test(dir)) continue;
    if (copyProductionDependency(dir, target)) copied++;
  }
  log(`staged ${copied} packages`);

  // A staged tree without the PGLite runtime assets boots and then 500s every DB
  // route, so check for them here rather than after install.
  // Ship the payloads instead of letting the launcher copy them on first start:
  // that restore WRITES into the install folder, which a per-machine NSIS install
  // cannot do, and a read-only install must not need to write to start.
  ensurePgliteAssets(APP);
  const migrations = existsSync(join(APP, "migrations"))
    ? readdirSync(join(APP, "migrations")).filter((f) => f.endsWith(".sql")).length
    : 0;
  if (migrations === 0) {
    throw new Error("staged tree has no migrations/*.sql — the runtime would boot with an empty schema");
  }
  log(`${migrations} migrations staged`);

  // The gate that would have caught 0.2.0. See assertPackagedImports for what it
  // checks and why the failure is invisible in a dev run.
  assertPackagedImports();

  const stagedRuntime = observeStagedRuntime(APP);
  // Logical file bytes, not filesystem block allocation. No platform command
  // (du is normally absent on Windows) or bogus zero if reading fails.
  const megabytes = stagedRuntime.bytes === null ? null : Math.round(stagedRuntime.bytes / 1e6);
  writeFileSync(receiptFile, JSON.stringify({
    stagedAt: new Date().toISOString(),
    version: JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")).version,
    productionPackages: copied,
    megabytes,
    source: finishCheckout(checkoutBefore, observeCheckout(ROOT)),
    stagedRuntime,
  }, null, 2) + "\n");
  log(`staged tree: ${megabytes === null ? "size unavailable" : `${megabytes} MB`} at ${APP}`);
}

/**
 * Stage only the scripts the installed runtime starts, plus their relative
 * import closure.
 *
 * The rule this enforces is "the installer carries behaviour, not sources".
 * `scripts/` holds 89 files on the dev line: TypeScript test harnesses, seeds,
 * probes and the whole recipe-seal test corpus. Copying the directory shipped
 * all of it — readable `.ts` included — inside every 454 MB install.
 *
 * Entries are the three things that actually run in the installed tree
 * (`scripts/beezilla-local.mjs` is spawned by supervisor.mjs, `scripts/migrate.mjs`
 * by the start command, `bin/beezilla.mjs` is the CLI). `parent-watchdog.cjs` is
 * named by a string in NODE_OPTIONS, so it cannot be found by following imports.
 */
const RUNTIME_SCRIPT_ENTRIES = [
  "scripts/beezilla-local.mjs",
  "scripts/migrate.mjs",
  "bin/beezilla.mjs",
  "scripts/lib/parent-watchdog.cjs",
  // Loaded at call time through runtimeLib() from the shell, never imported.
  "scripts/lib/inference.mjs",
  "scripts/lib/search-keys.mjs",
  "scripts/lib/music-keys.mjs",
];

/** Files that must never be staged, whatever the closure says. */
const FORBIDDEN_STAGED = /(^|\/)(test-|seed-|give-|probe|purity-check|parity-check|run-local-suites|dev-fake-cloud|verify-installer|mcp-server)|\.ts$/;

function stageRuntimeScripts() {
  const seen = new Set();
  const queue = [...RUNTIME_SCRIPT_ENTRIES];
  while (queue.length > 0) {
    const rel = queue.shift();
    if (seen.has(rel)) continue;
    const full = join(ROOT, rel);
    if (!existsSync(full)) throw new Error(`runtime script entry is missing: ${rel}`);
    seen.add(rel);
    if (!/\.[mc]?js$/.test(rel)) continue;
    const src = readFileSync(full, "utf8");
    for (const m of src.matchAll(/(?:\bfrom\s+|\bimport\s*\(\s*|\brequire\s*\(\s*)["'](\.{1,2}\/[^"']*)["']/g)) {
      const spec = m[1];
      const resolved = posix.normalize(posix.join(posix.dirname(rel), spec));
      if (resolved.startsWith("..")) continue;
      if (existsSync(join(ROOT, resolved))) queue.push(resolved);
    }
  }

  const staged = [...seen].sort();
  const forbidden = staged.filter((f) => FORBIDDEN_STAGED.test(f));
  if (forbidden.length > 0) {
    throw new Error(`refusing to ship source/test files in the runtime tree: ${forbidden.join(", ")}`);
  }
  for (const rel of staged) {
    const target = join(APP, rel);
    mkdirSync(dirname(target), { recursive: true });
    cpSync(join(ROOT, rel), target);
  }
  log(`staged ${staged.length} runtime scripts (was the whole scripts/ tree: 89 files)`);
}

/** Package files the shell loads out of the runtime tree at call time. */
const REQUIRED_RUNTIME_FILES = [
  "scripts/lib/inference.mjs",
  "scripts/lib/search-keys.mjs",
  "scripts/lib/music-keys.mjs",
  "bin/beezilla.mjs",
];

/**
 * Prove every relative import in the packaged shell resolves in the INSTALLED
 * layout, not just in this repo.
 *
 * 0.2.0 shipped `import { loadInference } from "../scripts/lib/inference.mjs"`.
 * In the repo that file is `<repo>/scripts/lib/inference.mjs`, so every dev run
 * passed. Packaged, the shell lives at `resources/app.asar/main.mjs`, so `..` is
 * `resources/` and the import asked for `resources/scripts/lib/inference.mjs` —
 * never shipped (the tree is at `resources/app/scripts`). Electron dies at
 * module-LINK time, before a line of main.mjs runs, so the app shows a bare
 * "A JavaScript error occurred in the main process" with no log at all.
 *
 * Rules encoded here:
 *   - a specifier that stays inside the asar must name another build.files entry
 *     (a file that is not listed is silently absent from the asar);
 *   - a specifier that climbs out with `../` must exist in the staged tree, i.e.
 *     be something the installer actually ships;
 *   - the runtime libraries the shell loads dynamically must be staged.
 */
function assertPackagedImports() {
  const pkg = JSON.parse(readFileSync(join(DESKTOP, "package.json"), "utf8"));
  const asarFiles = (pkg.build?.files ?? []).filter((f) => typeof f === "string");
  const problems = [];

  for (const file of asarFiles.filter((f) => /\.(mjs|cjs|js)$/.test(f))) {
    const full = join(DESKTOP, file);
    if (!existsSync(full)) {
      problems.push(`${file}: listed in build.files but missing from desktop/`);
      continue;
    }
    const src = readFileSync(full, "utf8");
    const specs = [
      ...src.matchAll(/(?:\bfrom\s+|\bimport\s*\(\s*|\brequire\s*\(\s*)["'](\.{1,2}\/[^"']*)["']/g),
    ].map((m) => m[1]);

    for (const spec of new Set(specs)) {
      // Every build.files entry is flat at the asar root, so resolve against it.
      const rel = posix.normalize(spec);
      if (!rel.startsWith("../")) {
        if (!asarFiles.includes(rel.replace(/^\.\//, ""))) {
          problems.push(
            `${file}: imports "${spec}" but "${rel.replace(/^\.\//, "")}" is not in build.files — it would be absent from app.asar`,
          );
        }
        continue;
      }
      // Escaped the asar: from resources/app.asar/<file>, ../.. is resources/.
      const escaped = rel.replace(/^(\.\.\/)+/, "");
      if (!existsSync(join(STAGE, escaped))) {
        problems.push(
          `${file}: imports "${spec}" → <install>/resources/${escaped}, which the installer does not ship ` +
            `(the runtime tree is at <install>/resources/app/${escaped}). Load it with runtimeLib() from paths.mjs.`,
        );
      }
    }
  }

  for (const rel of REQUIRED_RUNTIME_FILES) {
    if (!existsSync(join(APP, rel))) problems.push(`runtime tree is missing ${rel} — the packaged shell cannot start`);
  }

  if (problems.length > 0) {
    throw new Error(
      `packaged layout is broken (${problems.length}):\n  - ${problems.join("\n  - ")}\n` +
        `A dev run cannot see any of these; only the installed layout can.`,
    );
  }
  log(`packaged imports: ok (${asarFiles.length} shell files, ${REQUIRED_RUNTIME_FILES.length} runtime libs)`);
}

const LOCAL_TEST = "LOCAL TEST BUILD — unpacked app only, no installer, no publish";

function localTestBanner() {
  const rule = "*".repeat(LOCAL_TEST.length + 6);
  log(rule);
  log(`**  ${LOCAL_TEST}  **`);
  log(rule);
}

/**
 * `dir`: unpacked, current platform only. electron-builder's `dir`
 * target writes the app under dist-desktop/ (macOS: mac-arm64/BeeZilla.app,
 * Windows: win-unpacked/). It is not an installer and not a release.
 */
function packDir(builder, attempt, pending) {
  const flag = { darwin: "--mac", win32: "--win", linux: "--linux" }[process.platform];
  if (!flag) throw new Error(`no electron-builder target for ${process.platform}`);
  log(`running electron-builder ${flag} dir (unpacked, no installer, no publish)…`);
  runBuilder(builder, [flag, "dir", "--publish", "never"], attempt);
  const evidence = `${pending}.dir-output.json`;
  let app, relativeApp;
  try {
    if (!lstatSync(evidence, { throwIfNoEntry: false })?.isFile()) throw new Error("no receipt");
    ({ relativeApp } = JSON.parse(readFileSync(evidence, "utf8")));
    if (typeof relativeApp !== "string" || !relativeApp || isAbsolute(relativeApp)) throw new Error("invalid output path");
    app = resolve(OUT, relativeApp);
    if (!inside(OUT, app) || relative(OUT, app) !== relativeApp ||
        !lstatSync(OUT, { throwIfNoEntry: false })?.isDirectory() ||
        relative(realpathSync(OUT), realpathSync(app)) !== relativeApp) {
      throw new Error("output path outside expected build directory or redirected");
    }
  } catch {
    throw new Error("electron-builder did not supply verified unpacked runtime evidence from this build");
  }
  // Use the actual output path from this attempt, not the first historical
  // platform directory that happens to exist. Check it again after the child
  // exits so a later pack step cannot report a changed runtime as complete.
  const expected = JSON.parse(readFileSync(pending, "utf8")).stagedRuntime;
  const observed = observeStagedRuntime(app);
  if (!expected?.sha256 || observed.sha256 !== expected.sha256 ||
      observed.files !== expected.files || observed.bytes !== expected.bytes ||
      !lstatSync(join(app, "node_modules", "@electric-sql", "pglite"), { throwIfNoEntry: false })?.isDirectory()) {
    throw new Error("unpacked runtime now differs from this build's verified stage");
  }
  return join("dist-desktop", relativeApp);
}

function inside(directory, path) {
  const rel = relative(directory, path);
  return Boolean(rel && !isAbsolute(rel) && rel !== ".." && !rel.startsWith(`..${sep}`));
}

function lockedWindowsInstaller() {
  const { version, build } = JSON.parse(readFileSync(join(DESKTOP, "package.json"), "utf8"));
  // Same NSIS > Windows > global artifactName precedence as the locked
  // builder. This entry point does not support custom output or app metadata.
  const pattern = build?.nsis?.artifactName || build?.win?.artifactName || build?.artifactName;
  if (pattern !== "BeeZilla-Setup-${version}.${ext}" || build?.directories?.output !== "../dist-desktop" ||
      build.extends != null || build.extraMetadata?.version != null || build.directories.app != null ||
      ["app", "www"].some(name => lstatSync(join(DESKTOP, name, "package.json"), { throwIfNoEntry: false })) ||
      typeof version !== "string" || !/^\d+\.\d+\.\d+(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/.test(version)) {
    throw new Error("desktop/package.json does not use the pinned Windows installer output");
  }
  return join(OUT, `BeeZilla-Setup-${version}.exe`);
}

function checkInstallerOutputDirectory() {
  const directory = lstatSync(OUT, { throwIfNoEntry: false });
  if (directory && !directory.isDirectory()) throw new Error("dist-desktop must be a real directory for Windows installer output");
}

function requireUnoccupiedInstallerPath(installer) {
  checkInstallerOutputDirectory();
  // Preserve existing same-version outputs; absence also lets a deterministic
  // rebuild prove freshness without requiring different bytes or timestamps.
  for (const file of [installer, `${installer}.blockmap`]) {
    if (lstatSync(file, { throwIfNoEntry: false })) {
      throw new Error(`move the existing ${file} aside before building this version`);
    }
  }
}

// Parse before touching the stage or its receipt. An unknown mode cannot be
// green, and an ignored trailing flag (e.g. "all --dry-run") must never build.
const [mode = "stage", ...extra] = process.argv.slice(2);
if (extra.length || !["stage", "dir", "all"].includes(mode)) {
  console.error("Usage: node desktop/dist.mjs [stage|dir|all]. No additional arguments are accepted.");
  process.exitCode = 2;
} else {
  const attempt = randomBytes(16).toString("hex");
  const pending = join(STAGE_LOCK, `pending-${process.pid}-${attempt}.json`);
  const priorStage = lstatSync(STAGE, { throwIfNoEntry: false });
  if (priorStage && !priorStage.isDirectory()) throw new Error("desktop/stage must be a real directory");
  mkdirSync(STAGE, { recursive: true });
  try { mkdirSync(STAGE_LOCK); }
  catch (error) {
    if (error.code !== "EEXIST") throw error;
    throw new Error("another desktop stage or packaging attempt owns desktop/stage/.build-lock; remove an abandoned lock only after confirming all desktop build processes have stopped");
  }
  try {
    // Preflight can preserve the old stage bytes for inspection, but nothing
    // should package that old stage after this new attempt has started.
    rmSync(RECEIPT, { force: true });
    if (mode === "dir") localTestBanner();
    const builder = mode === "all" || mode === "dir"
      ? lockedCli(DESKTOP, "electron-builder", "cli.js")
      : null;
    const installer = mode === "all" ? lockedWindowsInstaller() : null;
    if (installer) requireUnoccupiedInstallerPath(installer);
    await stage(pending);
    let installerOutput = null;
    if (installer) {
      requireUnoccupiedInstallerPath(installer);
      log("running electron-builder…");
      runBuilder(builder, ["--win", "nsis", "--publish", "never"], attempt);
      checkInstallerOutputDirectory();
      installerOutput = lstatSync(installer, { throwIfNoEntry: false });
      if (!installerOutput?.isFile() || installerOutput.size < 1 || installerOutput.nlink !== 1) {
        throw new Error(`electron-builder did not produce a fresh nonempty regular Windows installer output at ${installer}`);
      }
    }
    const unpacked = mode === "dir" ? packDir(builder, attempt, pending) : null;
    // Commit the stage-only receipt atomically after any requested packaging.
    // Windows output presence is reported separately, not an installer trust receipt.
    renameSync(pending, RECEIPT);
    if (unpacked) {
      localTestBanner();
      log(`verified local unpacked app written at ${unpacked}`);
    }
    if (installerOutput) log(`fresh Windows installer output present at ${installer} (${installerOutput.size} bytes; presence only)`);
  } catch (error) {
    // A later failure (including afterPack/packager failure) cannot leave
    // successful evidence from this attempt either.
    rmSync(RECEIPT, { force: true });
    throw error;
  } finally {
    rmSync(pending, { force: true });
    if (mode === "dir") rmSync(`${pending}.dir-output.json`, { force: true });
    rmdirSync(STAGE_LOCK);
  }
}
