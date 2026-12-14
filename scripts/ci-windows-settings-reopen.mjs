// Test only. One disposable Windows profile, three full launches of the same
// unsigned, unpacked app. No installer, live account, model or cloud interaction.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

assert.equal(process.platform, "win32");
assert.equal(process.env.GITHUB_ACTIONS, "true");
const exe = resolve("dist-desktop/win-unpacked/BeeZilla.exe");
assert.ok(existsSync(exe));
const fixture = mkdtempSync(join(tmpdir(), "bee-reopen-"));
const data = join(fixture, "data");
const profile = join(fixture, "profile");
const handshake = join(data, "runtime.json");
const kinds = ["inference", "search", "music"];
const fake = { inference: "sk-fake-demo-inference-only-1111", search: "BSA-fake-demo-search-only-2222", music: "sk_fake_demo_music_only_3333" };
const url = "http://127.0.0.1:1/v1";
const model = "synthetic-reopen";
const env = Object.fromEntries(Object.entries(process.env).filter(([name]) =>
  !/^(?:BZ_|ELECTRON_|NODE_OPTIONS$|PORT$|OPENAI_|BRAVE_|ELEVENLABS_)/i.test(name)));
Object.assign(env, {
  BZ_DATA_DIR: data, BZ_LOG_DIR: join(fixture, "logs"), BZ_RUNTIME: "local",
  BZ_DISABLE_UPDATES: "1", BZ_CONNECT_DISABLED: "1", BZ_CLOUD_URL: "http://127.0.0.1:1",
  BZ_CHAT_KEY: "", BZ_CHAT_BASE_URL: "", BZ_CHAT_MODEL: "", BZ_BRAVE_KEY: "", BZ_ELEVEN_KEY: "",
});

function snapshot(expectStored) {
  return kinds.map(kind => {
    const file = join(data, kind + ".json");
    assert.equal(existsSync(file), expectStored, kind + " store presence");
    if (!expectStored) return null;
    const source = readFileSync(file, "utf8");
    const record = JSON.parse(source);
    assert.ok(record.encrypted === true && record.keyCipher && !source.includes(fake[kind]), kind + " must be encrypted");
    return source; // only compare in memory; never print credentials or packaged app logs
  });
}

// Runs in the packaged app's real Settings page and uses its normal preload.
// Return fixed flags only, never the settings object or a form value.
async function checkPage(phase, kinds, fake, url, model) {
  const get = id => document.getElementById(id);
  const wait = async (check, timeout = 10000) => {
    const until = Date.now() + timeout;
    do {
      if (check()) return true;
      await new Promise(r => setTimeout(r, 100));
    } while (Date.now() < until);
    return false;
  };
  const ready = await wait(() => window.beezilla?.settings && get("inference-current")?.textContent &&
    get("search-current")?.textContent && get("music-current")?.textContent);
  if (!ready) return { ready: false };
  const field = kind => get(kind === "inference" ? "key" : kind + "-key");
  const clean = () => get("save-summary").textContent === "No unsaved changes." &&
    kinds.every(kind => field(kind).value === "");
  const status = async () => {
    const reply = await window.beezilla.settings.get();
    if (!reply?.ok) throw Error("Status unavailable");
    return reply.data;
  };
  const stored = async () => {
    const state = await status();
    return clean() && get("provider-byok").checked && get("model").value === model && get("baseUrl").value === url &&
      state.inference?.provider === "byok" && state.inference.source === "store" && state.inference.encrypted === true &&
      state.inference.baseUrl === url && state.inference.model === model &&
      state.search?.provider === "brave" && state.music?.provider === "elevenlabs" &&
      kinds.every(kind => {
        const mask = state[kind].key;
        return get("save-" + kind).disabled && !get("clear-" + kind).disabled &&
          mask?.includes(fake[kind].slice(-4)) && !mask.includes(fake[kind]) &&
          !document.body.textContent.includes(fake[kind]);
      });
  };
  const empty = async () => {
    const state = await status();
    return clean() && get("provider-beezilla").checked && get("model").value === "" && get("baseUrl").value === "" &&
      /nothing configured/i.test(get("inference-current").textContent) &&
      kinds.every(kind => state[kind] === null && get("clear-" + kind).disabled);
  };
  const fill = (element, value) => {
    element.value = value;
    element.dispatchEvent(new Event("input", { bubbles: true }));
  };
  const act = async (kind, save) => {
    const button = get((save ? "save-" : "clear-") + kind);
    const message = get(kind + "-status");
    if (save) {
      fill(field(kind), fake[kind]);
      if (!message.textContent.includes("Not saved yet")) return false;
    }
    if (button.hidden || button.disabled) return false;
    button.click();
    const finished = await wait(() => /^(Saved\.|Key removed\.|Not saved\.|Could not )/.test(message.textContent), 75000);
    return finished && message.textContent.startsWith(save ? "Saved." : "Key removed.") &&
      message.textContent.includes("No further save is needed") && clean();
  };
  if (phase === 1) {
    if (!await empty()) return { fresh: false };
    get("provider-byok").click();
    fill(get("baseUrl"), url); fill(get("model"), model);
    for (const kind of kinds) if (!await act(kind, true)) return { saveFailed: kind };
    return { fresh: true, saved: await stored() };
  }
  if (phase === 2) {
    if (!await stored()) return { restored: false };
    const noOldResult = kinds.every(kind => get(kind + "-status").textContent === "");
    // Replace each synthetic value in the running app. Clear the Model override
    // but keep a non-routable loopback URL; full URL clearing is tested offline.
    fake.inference = "sk-replacement-inference-only-4444";
    fake.search = "BSA-replacement-search-only-5555";
    fake.music = "sk_replacement_music_only_6666";
    fill(get("model"), "");
    for (const kind of kinds) {
      if (!await act(kind, true)) return { replacementFailed: kind };
      const changed = (await status())[kind];
      if (!changed?.key?.includes(fake[kind].slice(-4)) || changed.key.includes(fake[kind])) return { staleValue: kind };
    }
    const updated = await status();
    const modelCleared = updated.inference?.model === null && get("model").value === "" &&
      get("baseUrl").value === url && updated.inference?.baseUrl === url;
    const remaining = new Set(kinds);
    for (const kind of [...kinds].reverse()) {
      if (!await act(kind, false)) return { removeFailed: kind };
      remaining.delete(kind);
      const current = await status();
      if (!get("clear-" + kind).disabled || !kinds.every(k => remaining.has(k)
        ? current[k]?.key?.includes(fake[k].slice(-4)) : current[k] === null)) return { staleAfterRemove: kind };
    }
    return { restored: true, noOldResult, replaced: true, modelCleared, removedImmediately: true };
  }
  return { emptyAfterRelaunch: await empty() };
}

async function launch(phase, firstSnapshot) {
  assert.ok(!existsSync(handshake), "Previous runtime is still registered");
  const listener = createServer();
  listener.listen(0, "127.0.0.1");
  await once(listener, "listening");
  const port = listener.address().port;
  await new Promise(done => listener.close(done));
  const app = spawn(exe, [
    "--user-data-dir=" + profile, "--remote-debugging-address=127.0.0.1", "--remote-debugging-port=" + port,
    "--disable-background-networking", "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1",
  ], { env, stdio: "ignore" });
  const closed = new Promise((done, fail) => {
    app.once("error", () => fail(Error("Could not launch fixture")));
    app.once("close", (code, signal) => done({ code, signal }));
  });
  const pages = async () => {
    const response = await fetch("http://127.0.0.1:" + port + "/json/list", {
      signal: AbortSignal.timeout(1600), redirect: "error",
    });
    return (await response.json()).filter(row => row.type === "page" && /^http:\/\/127\.0\.0\.1:\d+\/buzzy\//.test(row.url));
  };
  const talk = row => /\/buzzy\/talk(?:[?#].*)?$/.test(row.url);
  const settings = row => /\/buzzy\/settings\.html$/.test(row.url);
  let id = 0;
  async function command(target, method, params = {}, ms = 12000) {
    const endpoint = new URL(target.webSocketDebuggerUrl);
    assert.ok(endpoint.protocol === "ws:" && endpoint.hostname === "127.0.0.1" && endpoint.port === String(port));
    const ws = new WebSocket(endpoint);
    try {
      await once(ws, "open", { signal: AbortSignal.timeout(7000) });
      return await new Promise((done, fail) => {
        const timer = setTimeout(() => fail(Error(method + " timed out")), ms);
        const ticket = ++id;
        ws.addEventListener("message", event => {
          const response = JSON.parse(event.data);
          if (response.id !== ticket) return;
          clearTimeout(timer);
          if (response.error || response.result?.exceptionDetails) {
            // Log the protocol stage, never arguments, browser data or app output.
            const info = response.result?.exceptionDetails;
            const navigation = /context.*destroyed|cannot find context|navigat/i.test(response.error?.message || "");
            const cause = navigation ? "navigation" : info ? "script line " + info.lineNumber : "protocol " + response.error?.code;
            fail(Error(method + " failed on launch " + phase + " command " + ticket + ": " + cause));
          } else done(response.result);
        });
        ws.send(JSON.stringify({ id: ticket, method, params }));
      });
    } finally {
      ws.close();
    }
  }
  const evaluate = async (target, expression, ms) =>
    (await command(target, "Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true }, ms)).result.value;
  const targetFor = async predicate => {
    const deadline = Date.now() + 80000;
    while (Date.now() < deadline) {
      assert.equal(app.exitCode, null, "App exited unexpectedly during launch " + phase);
      const match = (await pages().catch(() => [])).find(predicate);
      if (match) return match;
      await delay(250);
    }
    throw Error("Window missing on launch " + phase);
  };
  // A target URL can be advertised before the preceding renderer document is
  // gone. Poll only a read-only DOM predicate, never a click or form action.
  async function ready(target, path, id) {
    const probe = 'location.pathname === ' + JSON.stringify(path) +
      ' && document.readyState === "complete" && !!document.getElementById(' + JSON.stringify(id) + ')';
    for (let n = 0; n < 60; n++) {
      try {
        if (await evaluate(target, probe)) {
          console.log("Ready " + path + " in process " + phase);
          return;
        }
      } catch (error) {
        console.log("Read-only readiness: " + error.message);
      }
      await delay(250);
    }
    throw Error("Document never became ready: " + path);
  }
  try {
    console.log("Starting clean process " + phase);
    const main = await targetFor(talk);
    if (phase === 2) {
      // Normal launch into Talk, without the first-run window. Load the same
      // local Settings route in this sandboxed renderer, not a test document.
      await ready(main, "/buzzy/talk", "chatInput");
      await delay(500);
      assert.ok(!(await pages()).some(settings), "Configured desktop reopened onboarding");
      const kind = new URL(main.url).origin;
      assert.match(kind, /^http:\/\/127\.0\.0\.1:\d+$/);
      await command(main, "Page.navigate", { url: kind + "/buzzy/settings.html" });
    }
    const target = await targetFor(settings);
    await ready(target, "/buzzy/settings.html", "save-inference");
    if (phase === 2) {
      assert.equal(target.id, main.id);
      assert.ok(snapshot(true).every((file, i) => file === firstSnapshot[i]), "A cold open rewrote a saved credential");
    } else {
      assert.notEqual(target.id, main.id, "First-run Settings should be a separate window");
    }
    const args = [phase, kinds, fake, url, model].map(value => JSON.stringify(value)).join(",");
    console.log("Beginning Settings actions, process " + phase);
    const observed = await evaluate(target, "(" + checkPage.toString() + ")(" + args + ")", 250000);
    console.log("SETTINGS_REOPEN_" + phase + ":" + JSON.stringify(observed));
    assert.deepEqual(observed, [
      null, { fresh: true, saved: true }, { restored: true, noOldResult: true, replaced: true, modelCleared: true, removedImmediately: true }, { emptyAfterRelaunch: true },
    ][phase]);
    const stored = snapshot(phase === 1);
    assert.ok(existsSync(handshake), "No runtime registered before quit");
    // Ask the app's windows to close in order. This uses window-all-closed
    // and before-quit. A force-kill below is failure cleanup, never a pass.
    for (const row of target.id === main.id ? [target] : [target, main]) {
      await evaluate(row, "setTimeout(() => window.close(), 80); true");
      await delay(350);
    }
    const result = await Promise.race([
      closed, delay(40000, null, { ref: false }),
    ]);
    assert.deepEqual(result, { code: 0, signal: null }, "Normal app quit required before relaunch");
    assert.ok(!existsSync(handshake), "Runtime handshake survived full exit");
    assert.ok(snapshot(phase === 1).every((file, i) => file === stored[i]), "Exit changed credential state");
    console.log("Full process quit " + phase + ": exit 0, runtime released, store unchanged");
    return stored;
  } finally {
    if (app.pid && app.exitCode === null && app.signalCode === null) {
      spawnSync("taskkill.exe", ["/PID", String(app.pid), "/T", "/F"], { stdio: "ignore", timeout: 8000 });
    }
  }
}

try {
  snapshot(false);
  const stored = await launch(1);
  await launch(2, stored);
  await launch(3);
  console.log("Same-build cold reopen and removal durability passed for Intelligence, Search and Music.");
} finally {
  rmSync(fixture, { recursive: true, force: true, maxRetries: 5 });
}
