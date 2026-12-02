/** Node-only tests: no Electron, Xvfb, provider requests, or real child launches. */
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { existsSync, readFileSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { runInNewContext } from "node:vm";
import { isAppPage, webUrl } from "../desktop/security.mjs";
import test from "node:test";
import {
  configureDesktopTestApp, createDesktopSandbox, desktopLaunchPlan,
  desktopLaunchStatus, desktopFirstRunSettingsStatus, desktopTestEnv, runDesktopLaunch, withDesktopSandbox,
} from "./lib/desktop-test-harness.mjs";

const fixturePaths = Object.fromEntries([
  ["root", "/tmp/bz-fixture"],
  ...["home", "tmp", "data", "userData", "sessionData", "logs", "crashDumps", "config", "cache", "state"]
    .map((name) => [name, `/tmp/bz-fixture/${name}`]),
]);
const plan = (options = {}) => desktopLaunchPlan({
  root: "/project with spaces", paths: fixturePaths, mode: "firstrun", platform: "darwin", sourceEnv: {}, ...options,
});
const goodOutput = (page = "/buzzy/talk") =>
  `[desktop] runtime ready on 127.0.0.1:12345\n[desktop-test] owned main page loaded http://127.0.0.1:12345${page}\n`;
const result = (changes = {}) => ({
  code: 0, signal: null, error: null, timedOut: false, outputLimit: false, out: goodOutput(), ...changes,
});

test("macOS launches the installed Electron binary natively with no security overrides", () => {
  const actual = plan();
  assert.equal(actual.command, "/project with spaces/desktop/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron");
  assert.deepEqual(actual.args, ["/project with spaces/scripts/lib/desktop-test-entry.mjs"]);
  assert.equal(actual.cwd, "/project with spaces");
  assert.equal(actual.env.BZ_FIRSTRUN_TEST, "1");
  assert.equal(actual.env.BZ_SETTINGS_TEST, undefined);
});

test("Linux uses xvfb-run without disabling Chromium's sandbox", () => {
  const actual = plan({ platform: "linux", mode: "settings-ui" });
  assert.equal(actual.command, "xvfb-run");
  assert.deepEqual(actual.args, [
    "-a", "--server-args=-screen 0 1400x900x24",
    "/project with spaces/desktop/node_modules/electron/dist/electron",
    "/project with spaces/scripts/lib/desktop-test-entry.mjs", "--disable-gpu",
  ]);
  assert.equal(actual.env.BZ_SETTINGS_TEST, "1");
  assert.equal(actual.env.BZ_SETTINGS_DRIVE, "1");
  assert.equal(actual.env.BZ_PROBE_PATH, "/buzzy/settings");
  assert.equal(actual.env.BZ_FIRSTRUN_TEST, undefined);
});

test("unsupported platforms and unknown test modes fail, never pass as skipped", () => {
  assert.throws(() => plan({ platform: "win32" }), /no launcher/);
  assert.throws(() => plan({ mode: "arbitrary-env" }), /Unknown desktop test mode/);
});

test("environment is a positive allowlist, not a credential denylist", () => {
  const source = {
    PATH: "/usr/bin:/bin", LANG: "en_US.UTF-8", LC_ALL: "C", LC_CTYPE: "UTF-8", TZ: "UTC",
    HOME: "/real/home", TMPDIR: "/real/tmp", XDG_CONFIG_HOME: "/real/config",
    AWS_ACCESS_KEY_ID: "synthetic-aws", AWS_SECRET_ACCESS_KEY: "synthetic-secret",
    DATABASE_URL: "postgres://synthetic", PGHOST: "synthetic-host", PGPASSWORD: "synthetic-password",
    OPENAI_API_KEY: "synthetic-key", BZ_ELEVEN_KEY: "synthetic-music", BZ_CHAT_KEY: "synthetic-chat",
    BZ_CHAT_BASE_URL: "https://remote.invalid", BZ_CHAT_MODEL: "production-model",
    BZ_DATA_DIR: "/production/data", BZ_LOG_DIR: "/production/logs", BZ_RUNTIME: "cloud",
    BZ_PROBE_URL: "https://untrusted.invalid", BZ_SKIP_READY_PROBE: "1", BZ_CONNECT_TEST: "1",
    ELECTRON_RUN_AS_NODE: "1", ELECTRON_DISABLE_SANDBOX: "1", NODE_OPTIONS: "--require=/evil.cjs",
    NODE_EXTRA_CA_CERTS: "/real/cert", HTTPS_PROXY: "https://synthetic:secret@proxy.invalid",
    SSH_AUTH_SOCK: "/real/ssh", GITHUB_TOKEN: "synthetic-token", UNKNOWN_FUTURE_SECRET: "synthetic-secret",
    DYLD_INSERT_LIBRARIES: "/evil.dylib", LD_PRELOAD: "/evil.so", DISPLAY: ":0", XAUTHORITY: "/real/xauth",
  };
  const original = { ...source };
  const env = desktopTestEnv(fixturePaths, "firstrun", source);
  for (const key of ["PATH", "LANG", "LC_ALL", "LC_CTYPE", "TZ"]) assert.equal(env[key], source[key]);
  for (const key of Object.keys(source).filter((key) => !["PATH", "LANG", "LC_ALL", "LC_CTYPE", "TZ"].includes(key))) {
    assert.notEqual(env[key], source[key], key);
  }
  assert.equal(env.HOME, fixturePaths.home);
  assert.equal(env.TMPDIR, fixturePaths.tmp);
  assert.equal(env.BZ_DATA_DIR, fixturePaths.data);
  assert.equal(env.BZ_LOG_DIR, fixturePaths.logs);
  assert.equal(env.BZ_RUNTIME, "local");
  assert.equal(env.BZ_CHAT_KEY, "");
  assert.equal(env.BZ_CHAT_BASE_URL, "");
  assert.equal(env.BZ_CHAT_MODEL, "");
  assert.deepEqual(source, original, "the parent environment must remain unchanged");
});

test("each test gets private, distinct home/data/log/userData directories", (t) => {
  const first = createDesktopSandbox("unit-isolation");
  const second = createDesktopSandbox("unit-isolation");
  t.after(() => { for (const paths of [first, second]) rmSync(paths.root, { recursive: true, force: true }); });
  assert.notEqual(first.root, second.root);
  assert.equal(new Set(Object.values(first)).size, Object.values(first).length);
  for (const paths of [first, second]) {
    for (const directory of Object.values(paths)) {
      assert.ok(statSync(directory).isDirectory());
      assert.equal(statSync(directory).mode & 0o077, 0, directory);
    }
  }
});

test("sandbox removal runs after successful and failed assertions", async () => {
  let successful, failing;
  assert.equal(await withDesktopSandbox("unit-success", async (paths) => { successful = paths.root; return 42; }), 42);
  assert.equal(existsSync(successful), false);
  await assert.rejects(withDesktopSandbox("unit-failure", async (paths) => {
    failing = paths.root;
    throw new Error("fixture assertion");
  }), /fixture assertion/);
  assert.equal(existsSync(failing), false);
});

test("test bootstrap sets lock/session/log paths before importing production main", () => {
  const calls = [];
  const app = {
    isPackaged: false,
    setName: (...args) => calls.push(["name", ...args]),
    setPath: (...args) => calls.push(args),
    setAppLogsPath: (path) => calls.push(["logs", path]),
    on: () => {},
  };
  configureDesktopTestApp(app, desktopTestEnv(fixturePaths, "firstrun", {}));
  assert.deepEqual(calls, [
    ["name", "BeeZilla Desktop Test"], ["userData", fixturePaths.userData],
    ["sessionData", fixturePaths.sessionData], ["crashDumps", fixturePaths.crashDumps], ["logs", fixturePaths.logs],
  ]);
  const entry = readFileSync(new URL("./lib/desktop-test-entry.mjs", import.meta.url), "utf8");
  assert.ok(entry.indexOf("configureDesktopTestApp(app)") < entry.indexOf('await import("../../desktop/main.mjs")'));
  assert.equal(/import\s+.*from\s+["'].*desktop\/main\.mjs/.test(entry), false, "no hoisted production import before isolation");
});

test("test bootstrap records page completion and failures for every window", () => {
  const app = Object.assign(new EventEmitter(), {
    isPackaged: false, setName() {}, setPath() {}, setAppLogsPath() {},
  });
  const lines = [];
  configureDesktopTestApp(app, desktopTestEnv(fixturePaths, "firstrun", {}), (line) => lines.push(line));
  const webContents = Object.assign(new EventEmitter(), { getURL: () => "http://127.0.0.1:12345/buzzy/settings" });
  app.emit("browser-window-created", {}, { webContents });
  webContents.emit("did-finish-load");
  webContents.emit("did-fail-load", {}, -2, "ERR_FAILED", "http://127.0.0.1:12345/buzzy/settings", true);
  webContents.emit("render-process-gone", {}, { reason: "crashed" });
  assert.deepEqual(lines, [
    "[desktop-test] page loaded http://127.0.0.1:12345/buzzy/settings",
    "[desktop-test] load failed -2 ERR_FAILED",
    "[desktop-test] renderer failed crashed",
  ]);
  for (const line of lines.slice(1)) assert.equal(desktopLaunchStatus(result({ out: goodOutput() + line })).ok, false);
});

test("bootstrap refuses packaged use and non-isolated directory settings", () => {
  const env = desktopTestEnv(fixturePaths, "firstrun", {});
  assert.throws(() => configureDesktopTestApp({ isPackaged: true }, env), /unpackaged/);
  assert.throws(() => configureDesktopTestApp({ isPackaged: false }, {}), /isolated/);
  assert.throws(() => configureDesktopTestApp({ isPackaged: false }, { ...env, BZ_TEST_ROOT: "/" }), /isolated/);
  assert.throws(() => configureDesktopTestApp({ isPackaged: false }, { ...env, BZ_DATA_DIR: "/production/data" }), /do not match/);
});

test("positive launch needs clean exit, ready runtime, and the expected local page", () => {
  assert.equal(desktopLaunchStatus(result()).ok, true);
  assert.equal(desktopLaunchStatus(result({ out: goodOutput("/buzzy/settings") }), "/buzzy/settings").ok, true);
  for (const bad of [
    { code: 1 }, { code: null }, { signal: "SIGSEGV" }, { timedOut: true }, { error: "spawn ENOENT" },
    { outputLimit: true }, { out: "" }, { out: "[desktop-test] owned main page loaded http://127.0.0.1:12345/buzzy/talk\n" },
    { out: "[desktop] runtime ready on 127.0.0.1:12345\n" },
    { out: goodOutput("/buzzy/settings") },
    { out: goodOutput().replace("http://127.0.0.1:12345", "https://remote.invalid") },
    { out: goodOutput() + "[desktop] load failed -2 ERR_FAILED\n" },
    { out: goodOutput() + "[desktop] failed to start: fixture\n" },
    { out: goodOutput() + "[desktop] loadURL TIMED OUT\n" },
    { out: goodOutput() + "[supervisor] runtime exited unexpectedly (code 0)\n" },
    { out: goodOutput() + "unhandledRejection: fixture\n" },
  ]) assert.equal(desktopLaunchStatus(result(bad)).ok, false, JSON.stringify(bad));
});

function fakeLaunch(script, { pid = 567890, stopGroup } = {}) {
  const child = Object.assign(new EventEmitter(), { pid, stdout: new EventEmitter(), stderr: new EventEmitter() });
  const calls = [];
  const options = {
    timeoutMs: 100,
    spawnImpl: (command, args, opts) => {
      calls.push({ command, args, opts });
      queueMicrotask(() => script(child));
      return child;
    },
    stopGroup: async (id) => { calls.push({ stopped: id }); await stopGroup?.(child); },
  };
  return { options, calls };
}

test("runner captures output and awaits owned-group cleanup after a clean exit", async () => {
  let cleanupFinished = false;
  const fake = fakeLaunch((child) => {
    child.stdout.emit("data", Buffer.from(goodOutput()));
    child.stderr.emit("data", Buffer.from("fixture diagnostic\n"));
    child.emit("close", 0, null);
  }, { stopGroup: async () => { await Promise.resolve(); cleanupFinished = true; } });
  const actual = await runDesktopLaunch(plan(), fake.options);
  assert.equal(desktopLaunchStatus(actual).ok, true);
  assert.equal(actual.stderr, "fixture diagnostic\n");
  assert.equal(cleanupFinished, true);
  assert.equal(fake.calls[0].opts.detached, true);
  assert.deepEqual(fake.calls[0].opts.stdio, ["ignore", "pipe", "pipe"]);
  assert.deepEqual(fake.calls.at(-1), { stopped: 567890 });
});

test("runner preserves nonzero exit and signal even after positive output", async () => {
  for (const [code, signal] of [[2, null], [null, "SIGABRT"]]) {
    const fake = fakeLaunch((child) => { child.stdout.emit("data", goodOutput()); child.emit("close", code, signal); });
    const actual = await runDesktopLaunch(plan(), fake.options);
    assert.equal(actual.code, code);
    assert.equal(actual.signal, signal);
    assert.equal(desktopLaunchStatus(actual).ok, false);
  }
});

test("spawn failures cannot turn into passing skips", async () => {
  let stopped = false;
  // No child PID exists on a failed spawn.
  const actual = await runDesktopLaunch(plan({ platform: "linux" }), {
    spawnImpl: () => {
      const child = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), stderr: new EventEmitter() });
      queueMicrotask(() => child.emit("error", new Error("spawn xvfb-run ENOENT")));
      return child;
    },
    stopGroup: async () => { stopped = true; },
  });
  assert.match(actual.error, /ENOENT/);
  assert.equal(desktopLaunchStatus(actual).ok, false);
  assert.equal(stopped, false);
  const thrown = await runDesktopLaunch(plan(), { spawnImpl: () => { throw new Error("fixture invalid executable"); } });
  assert.match(thrown.error, /invalid executable/);
});

test("timeout fails even with positive markers and a zero exit during shutdown", async () => {
  const fake = fakeLaunch((child) => child.stdout.emit("data", goodOutput()), {
    stopGroup: async (child) => child.emit("close", 0, null),
  });
  const actual = await runDesktopLaunch(plan(), { ...fake.options, timeoutMs: 5 });
  assert.equal(actual.timedOut, true);
  assert.equal(actual.code, 0);
  assert.equal(desktopLaunchStatus(actual).ok, false);
  assert.equal(fake.calls.filter((call) => call.stopped).length, 1);
});

test("timeout is bounded even when the child never emits close", async () => {
  const fake = fakeLaunch(() => {});
  const actual = await runDesktopLaunch(plan(), { ...fake.options, timeoutMs: 5 });
  assert.equal(actual.timedOut, true);
  assert.equal(actual.code, null);
  assert.equal(desktopLaunchStatus(actual).ok, false);
});

test("excess output and stream errors fail and clean up", async () => {
  const large = fakeLaunch((child) => child.stdout.emit("data", "x".repeat(100)));
  const limited = await runDesktopLaunch(plan(), { ...large.options, maxOutputBytes: 20 });
  assert.equal(limited.outputLimit, true);
  assert.equal(limited.out, "");
  assert.equal(desktopLaunchStatus(limited).ok, false);
  const broken = fakeLaunch((child) => child.stderr.emit("error", new Error("fixture stream error")));
  const actual = await runDesktopLaunch(plan(), broken.options);
  assert.match(actual.error, /stream error/);
  assert.deepEqual(broken.calls.at(-1), { stopped: 567890 });
});

test("uncertain process cleanup fails and retains only its temporary data", async (t) => {
  let root;
  const fake = fakeLaunch((child) => child.emit("close", 0, null), {
    stopGroup: async () => { throw new Error("fixture could not stop"); },
  });
  await assert.rejects(withDesktopSandbox("unit-pending", async (paths) => {
    root = paths.root;
    return runDesktopLaunch(plan({ paths }), fake.options);
  }), /cleanup failed.*isolated test data retained/);
  t.after(() => rmSync(root, { recursive: true, force: true }));
  assert.equal(existsSync(join(root, "data")), true);
});

const readyLine = (port) => `[desktop] runtime ready on 127.0.0.1:${port}\n`;
const pageLine = (port) => `[desktop-test] owned main page loaded http://127.0.0.1:${port}/buzzy/talk\n`;
for (const [name, out] of [
  ["different port", readyLine(12345) + pageLine(12346)],
  ["old port after runtime replacement", readyLine(12345) + readyLine(12346) + pageLine(12345)],
  ["page logged before readiness", pageLine(12345) + readyLine(12345)],
  ["invalid ready port", readyLine(70000) + pageLine(12345)],
  ["unverified ready authority", "[desktop] runtime ready on remote.invalid:12345\n" + pageLine(12345)],
]) test(`desktop launch cannot pass with ${name}`, () => {
  assert.equal(desktopLaunchStatus(result({ out })).ok, false);
});

test("a newly ready runtime can supply its own exact subsequent page load", () => {
  const out = readyLine(12345) + readyLine(12346) + pageLine(12346);
  assert.equal(desktopLaunchStatus(result({ out })).ok, true);
});

test("successful load evidence expires when a different runtime becomes current", () => {
  const stale = readyLine(12345) + pageLine(12345) + readyLine(12346);
  assert.equal(desktopLaunchStatus(result({ out: stale })).ok, false);
  assert.equal(desktopLaunchStatus(result({ out: stale + pageLine(12346) })).ok, true);
  assert.equal(desktopLaunchStatus(result({ out: readyLine(12345) + pageLine(12345) +
    "[desktop] runtime ready on malformed\n" })).ok, false);
});

const settingsUrl = (port) => "http://127.0.0.1:" + port + "/buzzy/settings";
const ownedSettingsLine = (port) => "[desktop-test] owned first-run Settings loaded " + settingsUrl(port) + "\n";
const genericSettingsLine = (port) => "[desktop] settings window opened " + settingsUrl(port) + "\n" +
  "[desktop-test] page loaded " + settingsUrl(port) + "\n";

test("first-run Settings must be owned by the current ready runtime, not an older window", () => {
  const retired = readyLine(12345) + genericSettingsLine(12345) + ownedSettingsLine(12345);
  const current = readyLine(12346) + pageLine(12346);
  assert.equal(desktopLaunchStatus(result({ out: retired + current })).ok, true);
  assert.equal(desktopFirstRunSettingsStatus(result({ out: retired + current })).ok, false);
  assert.equal(desktopFirstRunSettingsStatus(result({ out: retired + current + ownedSettingsLine(12345) })).ok, false);
  assert.equal(desktopFirstRunSettingsStatus(result({ out: retired + current + ownedSettingsLine(12346) })).ok, true);
});
test("generic events, prefixed relayed output and stderr don't prove owned Settings", () => {
  const active = readyLine(12345) + pageLine(12345);
  assert.equal(desktopFirstRunSettingsStatus(result({ out: active + genericSettingsLine(12345) })).ok, false);
  assert.equal(desktopFirstRunSettingsStatus(result({ out: active + "[renderer] " + ownedSettingsLine(12345) })).ok, false);
  assert.equal(desktopFirstRunSettingsStatus(result({
    stdout: active, stderr: ownedSettingsLine(12345), out: active + ownedSettingsLine(12345),
  })).ok, false);
  assert.equal(desktopFirstRunSettingsStatus(result({
    stdout: active + ownedSettingsLine(12345), stderr: "[desktop-test] renderer failed crashed",
    out: active + ownedSettingsLine(12345) + "[desktop-test] renderer failed crashed",
  })).ok, false);
});

const mainSource = readFileSync(new URL("../desktop/main.mjs", import.meta.url), "utf8");
const settingsLoader = mainSource.slice(mainSource.indexOf("async function loadSettingsPage("), mainSource.indexOf("\nfunction settingsWindowFor("));
async function simulateSettingsCompletion({ committed, change, firstrun = true, status = 200, detailed = false } = {}) {
  let resolveLoad;
  const url = settingsUrl(12345);
  const base = new URL(url).origin;
  let binding = { base };
  const lines = [], failures = [];
  const win = Object.assign(new EventEmitter(), {
    isDestroyed: () => false,
    webContents: { getURL: () => committed ?? url },
    loadURL(target) { assert.equal(target, url); return new Promise(resolve => { resolveLoad = resolve; }); },
  });
  const ctx = {
    process: { env: firstrun ? { BZ_FIRSTRUN_TEST: "1" } : {} },
    currentRuntimeBinding: () => binding, supervisor: { runtime: {} },
    settingsWindow: win, settingsPagesToRetry: new WeakSet(), settingsPagesLoaded: new WeakSet(), quitting: false,
    setTimeout: () => ({ unref() {} }), clearTimeout() {},
    reportSettingsLoadProblem: (window, slow) => { failures.push(slow); ctx.settingsPagesToRetry.add(window); },
    console: { log: line => lines.push(line) },
  };
  const load = runInNewContext(settingsLoader + "\nloadSettingsPage", ctx);
  const pending = load(win, url);
  if (status >= 200 && status < 300 && isAppPage(win.webContents.getURL(), base)) ctx.settingsPagesLoaded.add(win);
  if (change === "same-port-rebind") binding = { base };
  if (change === "retire-binding") binding = null;
  if (change === "replace-window") ctx.settingsWindow = {};
  if (change === "quit") ctx.quitting = true;
  resolveLoad();
  await pending;
  const proof = lines.filter(line => line.startsWith("[desktop-test]"));
  return detailed ? { proof, failures, retry: ctx.settingsPagesToRetry.has(win) } : proof;
}
test("Settings evidence requires actual committed route of the current owned window and binding", async () => {
  const expected = ownedSettingsLine(12345).trimEnd();
  assert.deepEqual(await simulateSettingsCompletion(), [expected]);
  for (const change of ["same-port-rebind", "retire-binding", "replace-window", "quit"]) {
    assert.deepEqual(await simulateSettingsCompletion({ change }), [], change);
  }
  assert.deepEqual(await simulateSettingsCompletion({ committed: "http://127.0.0.1:12345/buzzy/landing" }), []);
  assert.deepEqual(await simulateSettingsCompletion({ firstrun: false }), []);
});

const mainLoader = mainSource.slice(mainSource.indexOf("async function loadMainPage("), mainSource.indexOf("\nfunction installMenu("));
const activeMainMarker = "[desktop-test] owned main page loaded ";

async function simulateMainCompletion({ request = "/buzzy/talk", committed = request, change = "",
  probe = true, packaged = false, generic = false, status = 200, reopen = true, detailed = false } = {}) {
  const port = 12345;
  const base = "http://127.0.0.1:" + port;
  const requested = new URL(request, base).href;
  assert.equal(isAppPage(requested, base), true);
  let binding = { base }, resolveLoad;
  const lines = [readyLine(port).trimEnd()];
  const win = {
    isDestroyed: () => change === "destroyed",
    webContents: { getURL: () => new URL(committed, base).href },
    loadURL: url => {
      assert.equal(url, requested);
      return new Promise(resolve => { resolveLoad = resolve; });
    },
  };
  const ctx = {
    runtimeBase: base, mainPagesToRetry: new WeakMap(), mainPagesLoaded: new WeakSet(),
    canReopenMainWindow: reopen, mainWindow: win, quitting: false, app: { isPackaged: packaged }, testPageUrl: null,
    process: { env: probe ? { BZ_TEST_ROOT: "/fixture-only" } : {} },
    supervisor: { runtime: {} }, currentRuntimeBinding: () => binding, webUrl, isAppPage,
    setTimeout: () => 1, clearTimeout() {},
    console: { log: line => lines.push(line) },
  };
  const load = runInNewContext(mainLoader + "\nloadMainPage", ctx);
  const finished = load(win, requested);
  if (status >= 200 && status < 300 && isAppPage(win.webContents.getURL(), base)) ctx.mainPagesLoaded.add(win);
  if (change === "same-port-rebind") {
    binding = { base };
    lines.push(readyLine(port).trimEnd());
  }
  if (change === "previous-window") {
    ctx.mainWindow = {};
    lines.push(readyLine(port).trimEnd());
  }
  if (change === "retired") binding = null;
  if (change === "quit") ctx.quitting = true;
  if (generic) lines.push("[desktop-test] page loaded " + requested);
  resolveLoad();
  let success, error;
  if (detailed) { try { success = await finished; } catch (err) { error = err.message; } }
  else assert.equal(await finished, true, "a trusted 2xx commit retains the previous success behavior");
  const out = lines.join("\n") + "\n";
  const receipt = result({ out, stdout: out, stderr: "" });
  return detailed ? { receipt, success, error, retry: ctx.mainPagesToRetry.get(win) } : receipt;
}

test("a committed allowed same-origin redirect is evidence for the actual main route, not its request", async () => {
  const receipt = await simulateMainCompletion({ request: "/buzzy/library.html", committed: "/buzzy/library" });
  assert.equal(desktopLaunchStatus(receipt, "/buzzy/library.html").ok, false);
  assert.equal(desktopLaunchStatus(receipt, "/buzzy/library").ok, true);
  const otherWindow = await simulateMainCompletion({ committed: "/buzzy/landing", generic: true });
  assert.equal(desktopLaunchStatus(otherWindow).ok, false);
});

test("late completion from a retired same-port binding or prior main window is not proof", async () => {
  for (const change of ["same-port-rebind", "previous-window", "destroyed", "retired", "quit"]) {
    const receipt = await simulateMainCompletion({ change });
    assert.equal(desktopLaunchStatus(receipt).ok, false, change);
    assert.equal(receipt.stdout.includes(activeMainMarker), false, change);
  }
});

test("the actual owned main document proves only its origin and path in the unpackaged test entry", async () => {
  for (const path of ["/buzzy/talk", "/buzzy/settings"]) {
    const receipt = await simulateMainCompletion({ request: path + "?fixture=private#fixture-hidden" });
    assert.equal(desktopLaunchStatus(receipt, path).ok, true);
    const proof = receipt.stdout.split("\n").find(line => line.startsWith(activeMainMarker));
    assert.equal(proof, activeMainMarker + "http://127.0.0.1:12345" + path);
  }
  for (const options of [{ probe: false }, { packaged: true }]) {
    const receipt = await simulateMainCompletion(options);
    assert.match(receipt.stdout, /\[desktop\] loadURL resolved /, "diagnostic stays unchanged");
    assert.equal(desktopLaunchStatus(receipt).ok, false);
  }
});

test("generic and requested URL lines or stderr cannot stand in for owned main proof", () => {
  const diagnostic = readyLine(12345) + "[desktop] loadURL resolved http://127.0.0.1:12345/buzzy/talk\n" +
    "[desktop-test] page loaded http://127.0.0.1:12345/buzzy/talk\n";
  assert.equal(desktopLaunchStatus(result({ out: diagnostic })).ok, false);
  const positive = activeMainMarker + "http://127.0.0.1:12345/buzzy/talk\n";
  assert.equal(desktopLaunchStatus(result({
    stdout: diagnostic, stderr: positive, out: diagnostic + positive,
  })).ok, false);
});

function slowMainWindow({ reopen = false, committed = false, closing = false, rejected = false } = {}) {
  const base = "http://127.0.0.1:12345", target = base + "/buzzy/talk";
  const lines = [], token = {};
  let deadline, rejectLoad, cleared = false;
  const win = { isDestroyed: () => false, loadURL: url => {
    assert.equal(url, target);
    return new Promise((_resolve,reject) => { rejectLoad = reject; }); // no did-finish-load
  } };
  const ctx = {
    runtimeBase: base, mainPagesToRetry: new WeakMap(), mainPagesLoaded: new WeakSet(),
    canReopenMainWindow: reopen, mainWindow: win, quitting: false,
    app: { isPackaged: true }, process: { env: {} }, testPageUrl: null,
    setTimeout(fn, ms) { assert.equal(ms, 30_000); deadline = fn; return token; },
    clearTimeout(handle) { assert.equal(handle, token); cleared = true; },
    console: { log: line => lines.push(line) },
  };
  const load = runInNewContext(mainLoader + "\nloadMainPage", ctx);
  const pending = load(win, target);
  if (committed) ctx.mainPagesLoaded.add(win); // the trusted main-frame did-navigate hook
  if (closing) ctx.quitting = true;
  if (rejected) rejectLoad(new Error("fixture navigation rejected"));
  else deadline();
  return { pending, ctx, win, base, target, lines, get cleared() { return cleared; } };
}
test("first launch reports a bounded actionable error if no main page commits", async () => {
  const f = slowMainWindow();
  await assert.rejects(f.pending, /did not load.*30 seconds.*open BeeZilla/i);
  assert.equal(f.cleared, true);
  assert.equal(f.ctx.mainPagesToRetry.has(f.win), false, "existing startup failure path exits; do not retain dead window");
  assert.ok(!f.lines.some(line => line.startsWith(activeMainMarker)));
});
test("a committed page with a slow resource stays open on first launch and reopen", async () => {
  for (const reopen of [false, true]) {
    const f = slowMainWindow({ reopen, committed: true });
    assert.equal(await f.pending, true);
    assert.equal(f.cleared, true);
    assert.equal(f.ctx.mainPagesToRetry.has(f.win), false);
    assert.ok(!f.lines.some(line => line.startsWith(activeMainMarker)), "timeout is not owned load proof");
  }
});
test("a timed-out reopened window keeps its retry target; intentional shutdown stays quiet", async () => {
  const f = slowMainWindow({ reopen: true });
  await assert.rejects(f.pending, /Open BeeZilla again to retry/);
  assert.equal(f.ctx.mainPagesToRetry.get(f.win)?.url, f.target);
  assert.equal(f.ctx.mainPagesToRetry.get(f.win)?.base, f.base);
  for (const reopen of [false, true]) {
    const closing = slowMainWindow({ reopen, closing: true });
    assert.equal(await closing.pending, false);
    assert.equal(closing.ctx.mainPagesToRetry.has(closing.win), false);
    assert.equal(closing.cleared, true);
  }
});
test("an explicit first-launch navigation rejection is still fatal, even if an earlier page committed", async () => {
  const f = slowMainWindow({ committed:true, rejected:true });
  await assert.rejects(f.pending,/fixture navigation rejected/);
  assert.equal(f.cleared,true);
});


test("resolved HTML error documents do not prove or complete a first-run main page", async () => {
  for (const status of [404, 503]) {
    const first = await simulateMainCompletion({ status, reopen: false, detailed: true });
    assert.match(first.error, /did not return a usable response.*Reopen BeeZilla/);
    assert.equal(first.success, undefined);
    assert.equal(first.retry, undefined);
    assert.ok(!first.receipt.stdout.includes(activeMainMarker));
    const reopened = await simulateMainCompletion({ status, detailed: true });
    assert.match(reopened.error, /Open BeeZilla again to retry/);
    assert.equal(reopened.retry?.url, "http://127.0.0.1:12345/buzzy/talk");
    assert.ok(!reopened.receipt.stdout.includes(activeMainMarker));
  }
});

test("resolved Settings errors arm the existing retry and do not emit an owned first-run receipt", async () => {
  for (const status of [404, 503]) {
    const outcome = await simulateSettingsCompletion({ status, detailed: true });
    assert.deepEqual(outcome, { proof: [], failures: [false], retry: true });
  }
});

test("a resolved redirect outside trusted app routes is not a usable main or Settings document", async () => {
  for (const committed of ["/not-a-beezilla-page", "http://127.0.0.1:12346/buzzy/talk"]) {
    const main = await simulateMainCompletion({ committed, detailed: true });
    assert.match(main.error, /Open BeeZilla again to retry/);
    assert.ok(!main.receipt.stdout.includes(activeMainMarker));
    const settings = await simulateSettingsCompletion({ committed: new URL(committed, settingsUrl(12345)).href, detailed: true });
    assert.deepEqual(settings, { proof: [], failures: [false], retry: true });
  }
});

test("only the exact bundled file probe keeps its exception to the HTTP commit requirement", async () => {
  const testPageUrl = "file:///isolated-fixture/test-settings.html";
  let committed = testPageUrl;
  const win = { isDestroyed: () => false, loadURL: async () => {}, webContents: { getURL: () => committed } };
  const ctx = {
    runtimeBase: "http://127.0.0.1:12345", mainPagesToRetry: new WeakMap(), mainPagesLoaded: new WeakSet(),
    canReopenMainWindow: true, mainWindow: win, quitting: false, app: { isPackaged: false }, testPageUrl,
    process: { env: {} }, setTimeout: () => 1, clearTimeout() {}, console: { log() {} },
  };
  const load = runInNewContext(mainLoader + "\nloadMainPage", ctx);
  assert.equal(await load(win, testPageUrl), true);
  assert.equal(ctx.mainPagesToRetry.has(win), false);
  committed = "file:///isolated-fixture/unrelated.html";
  await assert.rejects(load(win, testPageUrl), /Open BeeZilla again to retry/);
  assert.equal(ctx.mainPagesToRetry.has(win), true);
});
