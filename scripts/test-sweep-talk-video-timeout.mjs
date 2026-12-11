// Reproduce stopped video watches without creating a new render.
// Run: node scripts/test-sweep-talk-video-timeout.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const html = readFileSync("public/buzzy/talk.html", "utf8");
const watchAt = html.indexOf("    var VIDEO_RETRY =");
const watchEnd = html.indexOf("    // ── One mode:", watchAt);
const quietAt = html.indexOf("    function followQuietly(o)");
const quietEnd = html.indexOf("    function watchModel3d", quietAt);
assert(watchAt >= 0 && watchEnd > watchAt && quietAt >= 0 && quietEnd > quietAt);
const watchers = html.slice(watchAt, watchEnd) + "\n" + html.slice(quietAt, quietEnd);
const stopped = "Stopped checking; the render may still be running.";
const withLibrary = stopped + " Check Library later for a saved copy.";

function setup(reply) {
  const timer = new Map(), calls = [], steps = [];
  let nextTimer = 0, now = 8_000_000, latest = "";
  const addTimer = (callback, ms, once) => {
    timer.set(++nextTimer, { callback, ms, once });
    return nextTimer;
  };
  const ctx = vm.createContext({
    Date: { now: () => now },
    window: {
      __bzFlow: (step) => steps.push(step),
      BeeZillaWhiteboard: { settle: (_id, updates) => steps.push(...updates) },
    },
    document: { querySelector: () => null },
    chatState: { messages: [] },
    setInterval: (fn, ms) => addTimer(fn, ms, false),
    setTimeout: (fn, ms) => addTimer(fn, ms, true),
    clearInterval: (id) => timer.delete(id),
    AbortSignal: { timeout: () => null },
    fetch: async (url, opt) => {
      calls.push({ url, method: opt.method || "GET" });
      return { json: async () => reply(calls.length) };
    },
    renderChatMessages: () => {
      const m = ctx.chatState.messages[0];
      latest = m?.videoStatus ? ctx.renderVideoProgress(m) : "";
    },
  });
  vm.runInContext(watchers, ctx, { filename: "talk.html video watchers" });
  return {
    calls,
    steps,
    get activeTimers() { return timer.size; },
    get rendered() { return latest; },
    watch(id) {
      const message = {};
      ctx.chatState.messages.push(message);
      ctx.watchVideo(id, message, { etaMinutes: 2, state: "queued" });
      return message;
    },
    background(id) { ctx.finishVideoQuietly(id, "fixture-board"); },
    async tick(ms, elapsed = ms) {
      now += elapsed;
      for (const [id, t] of [...timer]) {
        if (t.ms !== ms) continue;
        if (t.once) timer.delete(id);
        t.callback();
      }
      await new Promise((resolve) => setImmediate(resolve));
    },
  };
}

function stoppedAs(fixture, id, want, polls) {
  assert.equal(fixture.activeTimers, 0, "the watcher stops");
  assert.deepEqual(fixture.calls, Array.from({ length: polls }, () =>
    ({ url: "/api/buzzy/video/" + id, method: "GET" })), "only polls the existing job; no fresh render");
  assert.equal(fixture.steps.at(-1).state, "failed", "preserves the board's stopped card state");
  assert.equal(fixture.steps.at(-1).detail, want);
}

for (const [id, want] of [["clip-fixture", withLibrary], ["kit-fixture", stopped]]) {
  const active = setup(() => ({ ok: true, state: "running" }));
  const message = active.watch(id);
  await active.tick(8000, 31 * 60_000);
  await active.tick(8000);
  stoppedAs(active, id, want, 1);
  assert.equal(message.progress, want);
  assert.match(active.rendered, /role="status"/);
  assert.ok(active.rendered.includes(want));
  assert.doesNotMatch(active.rendered, /ask again|try again/i);
  console.log("PASS foreground timeout:", id);

  const background = setup(() => ({ ok: true, state: "running" }));
  background.background(id);
  for (let i = 0; i < 245; i++) await background.tick(8000);
  stoppedAs(background, id, want, 240);
  console.log("PASS offscreen timeout:", id);
}

const missed = setup(() => ({ ok: false, code: "unreachable", retryable: true, error: "The connection stalled." }));
const missedMessage = missed.watch("clip-fixture");
await missed.tick(8000, 31 * 60_000);
await missed.tick(8000);
stoppedAs(missed, "clip-fixture", withLibrary, 1);
assert.equal(missedMessage.progress, withLibrary);
console.log("PASS timed-out transient response uses the same honest message");

const recovered = setup((n) => n === 15 ? { ok: true, state: "running" }
  : { ok: false, code: "unreachable", retryable: true, error: "The maker did not answer." });
recovered.watch("clip-fixture");
for (let i = 0; i < 15; i++) await recovered.tick(8000);
assert.ok(recovered.activeTimers > 0, "a successful check resets the consecutive miss count");
for (let i = 0; i < 20; i++) await recovered.tick(8000);
stoppedAs(recovered, "clip-fixture", "Lost touch with the video maker for two minutes — The maker did not answer.", 30);
console.log("PASS consecutive transient-miss cutoff and recovery are unchanged");

for (const [reply, why] of [
  [{ ok: true, state: "failed", message: "The engine stopped before writing an MP4." }, "The engine stopped before writing an MP4."],
  [{ ok: false, code: "bad_key", error: "The video maker turned down the key." }, "The video maker turned down the key."],
]) {
  for (const background of [false, true]) {
    const refusal = setup(() => reply);
    if (background) refusal.background("clip-fixture"); else refusal.watch("clip-fixture");
    await refusal.tick(8000);
    await refusal.tick(8000);
    stoppedAs(refusal, "clip-fixture", why, 1);
  }
}
console.log("PASS terminal failures retain their reason, foreground and offscreen");

const kept = setup(() => ({ ok: true, state: "done", video: { url: "/api/buzzy/assets/42", type: "video/mp4" } }));
const keptMessage = kept.watch("clip-fixture");
await kept.tick(8000);
await kept.tick(8000);
assert.equal(kept.activeTimers, 0);
assert.equal(kept.calls.length, 1);
assert.equal(keptMessage.videoStatus, null);
assert.equal(keptMessage.asset.url, "/api/buzzy/assets/42");
assert.equal(kept.steps.at(-1).state, "done");
console.log("PASS finished video still replaces progress with its saved file");
