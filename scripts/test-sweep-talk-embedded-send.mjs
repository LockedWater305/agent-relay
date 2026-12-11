import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import vm from "node:vm";

const source = readFileSync(process.env.TALK_TEST_SOURCE || "public/buzzy/chat.js", "utf8");
class Element {
  constructor(tag) {
    this.tagName = tag;
    this.children = [];
    this.listeners = {};
    this.attributes = {};
    this.style = {};
    this.value = "";
    this.disabled = false;
  }
  appendChild(el) { this.children.push(el); el.parentNode = this; return el; }
  addEventListener(name, fn) { this.listeners[name] = fn; }
  setAttribute(name, value) { this.attributes[name] = String(value); }
  getAttribute(name) { return this.attributes[name] ?? null; }
  querySelectorAll() { return []; }
}
const host = new Element("host"), head = new Element("head");
const requests = [], scanned = [];
const storage = new Map([["bz_session_id", "embedded-session"]]);
const ctx = vm.createContext({
  document: { head, createElement: (tag) => new Element(tag), getElementById: () => null },
  window: { BeeZillaFieldDictation: { scan(root) { scanned.push(root); } } },
  localStorage: { getItem: (key) => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value) },
  performance: { now: () => 0 },
  fetch: (url, options) => new Promise((resolve) => { requests.push({ url, options, resolve }); }),
  TextDecoder,
});
vm.runInContext(source, ctx);
const mounted = ctx.window.BeeZillaChat.mount(host, { jobId: "embedded-job" });
const row = mounted.root.children.find((el) => el.className === "bzc-row");
assert.ok(row);
const [input, button] = row.children;
assert.equal(input.getAttribute("data-bz-dictate"), "Chat message");
assert.deepEqual(scanned, [mounted.root], "embedded composer is registered with the shared dictation control");

input.value = "first";
button.listeners.click();
assert.equal(button.disabled, true);
assert.equal(input.value, "");
assert.equal(requests.length, 1);
assert.equal(requests[0].url, "/api/buzzy/chat");
assert.equal(requests[0].options.method, "POST");
assert.equal(requests[0].options.credentials, "same-origin");
const first = JSON.parse(requests[0].options.body);
assert.equal(first.message, "first");
assert.equal(first.sessionId, "embedded-session");
assert.equal(first.jobId, "embedded-job");

input.value = "second";
input.listeners.keydown({ key: "Enter" });
assert.equal(requests.length, 1, "Enter must not duplicate the pending send");
assert.equal(input.value, "second");
const reply = () => ({ ok: true, headers: { get: () => "application/json" }, json: async () => ({ reply: "done" }) });
requests[0].resolve(reply());
await new Promise((resolve) => setImmediate(resolve));
assert.equal(button.disabled, false);
assert.equal(input.value, "second", "the pending reply must not clear the next draft");

input.listeners.keydown({ key: "Enter" });
assert.equal(requests.length, 2);
assert.equal(JSON.parse(requests[1].options.body).message, "second");
requests[1].resolve(reply());
await new Promise((resolve) => setImmediate(resolve));
assert.equal(button.disabled, false);
console.log("PASS embedded-send: busy guard preserves the next draft and dictation input");
