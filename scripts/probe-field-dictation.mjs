// node scripts/probe-field-dictation.mjs
// Real Studio and Sketch pages, with a fake microphone and local-only provider/API fixtures.
// BZ_CHROMIUM_PATH selects an installed Chromium; BZ_PROBE_ROOT overrides the repo root.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync, existsSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
const { chromium } = createRequire(import.meta.url)("playwright");

const root = resolve(process.env.BZ_PROBE_ROOT || fileURLToPath(new URL("../", import.meta.url)));
const posts = [];
const studio = { plan: { prompt: "Original studio draft", lyrics: "", instruments: [] }, edits: [], versions: [] };
const server = createServer(async (req, res) => {
  const path = new URL(req.url, "http://localhost").pathname;
  const json = value => { res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify(value)); };
  if (path.startsWith("/api/")) {
    if (req.method === "POST") {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      posts.push({ path, type: req.headers["content-type"], body: Buffer.concat(chunks) });
    }
    if (path === "/api/auth/get-session") return json({ user: { id: "dictation-fixture", name: "Dictation tester" } });
    if (path === "/api/buzzy/studio" && req.method === "GET") return json(studio);
    if (path === "/api/buzzy/transcribe") return json({ ok: true, text: "Review what I just said." });
    return json({ ok: true, sessions: [], items: [], jobs: [], agents: [], companies: [] });
  }
  if (!path.startsWith("/buzzy/") || path.includes("..")) { res.writeHead(404); res.end(); return; }
  let rel = path.slice(7);
  if (!extname(rel)) rel += ".html";
  const file = join(root, "public/buzzy", rel);
  if (!existsSync(file)) { res.writeHead(404); res.end(); return; }
  const type = ({ ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml" })[extname(rel)];
  res.writeHead(200, { "content-type": type || "application/octet-stream" });
  if (type === "text/html") {
    // Production's pages route injects this into every app page.
    const html = readFileSync(file, "utf8"), end = html.lastIndexOf("</body>");
    res.end(html.includes('/buzzy/nav.js"') || end < 0 ? html : html.slice(0, end) + '<script src="/buzzy/nav.js" defer></script>' + html.slice(end));
  } else res.end(readFileSync(file));
});
await new Promise(r => server.listen(0, "127.0.0.1", r));
let browser, ctx;
try {
  const origin = "http://127.0.0.1:" + server.address().port;
  browser = await chromium.launch({ headless: true, ...(process.env.BZ_CHROMIUM_PATH ? { executablePath: process.env.BZ_CHROMIUM_PATH } : {}) });
  ctx = await browser.newContext({ viewport: { width: 1280, height: 840 } });
  await ctx.route("**/*", r => r.request().url().startsWith(origin + "/") || /^(blob|data):/.test(r.request().url()) ? r.continue() : r.abort());
  await ctx.addInitScript(() => {
    window.micCalls = 0; window.stoppedTracks = 0; window.denyMic = false;
    Object.defineProperty(navigator.mediaDevices, "getUserMedia", { value: async () => {
      window.micCalls++;
      if (window.denyMic) throw new DOMException("Fixture denied", "NotAllowedError");
      return { getTracks: () => [{ stop: () => { window.stoppedTracks++; } }] };
    }, configurable: true });
    window.MediaRecorder = class {
      static isTypeSupported(t) { return t.startsWith("audio/webm"); }
      constructor(_stream, opts) { this.mimeType = opts.mimeType; this.state = "inactive"; }
      start() { this.state = "recording"; }
      stop() {
        this.state = "inactive";
        queueMicrotask(() => {
          this.ondataavailable?.({ data: new Blob([new Uint8Array(1600)], { type: this.mimeType }) });
          this.onstop?.();
        });
      }
    };
  });
  const page = await ctx.newPage();
  page.setDefaultTimeout(5000);
  await page.goto(origin + "/buzzy/studio?job=job_fixture");
  const prompt = page.locator("textarea#prompt");
  const mic = page.getByRole("button", { name: "Dictate: Music brief", exact: true });
  await mic.waitFor();
  await page.waitForFunction(() => document.getElementById("prompt").value === "Original studio draft");
  assert.equal(await page.evaluate(() => window.micCalls), 0);
  await mic.evaluate(n => n.click());
  assert.equal(await page.evaluate(() => window.micCalls), 0, "An untrusted click opened the mic");
  const count = path => posts.filter(p => p.path === path).length;
  const transcript = "/api/buzzy/transcribe";
  await mic.click(); await page.getByRole("button", { name: "Stop & fill dictation" }).waitFor();
  assert.equal(await page.evaluate(() => window.micCalls), 1);
  assert.equal(count(transcript), 0, "A recording was uploaded automatically");
  // Typing while speaking survives; the captured words go into this existing draft.
  await prompt.fill("User typed a local change.");
  await page.getByRole("button", { name: "Stop & fill dictation" }).click();
  await page.waitForFunction(() => document.getElementById("prompt").value === "User typed a local change. Review what I just said.");
  assert.equal(count(transcript), 1);
  assert.equal(posts.find(p => p.path === transcript).type, "audio/webm");
  assert.equal(await page.evaluate(() => window.stoppedTracks), 1);
  assert.equal(await page.locator("textarea#lyrics").inputValue(), "");
  assert.equal(count("/api/buzzy/studio") + count("/api/buzzy/chat"), 0, "The recorded words took a substantive action");
  await page.locator("#savePlan").click();
  await page.waitForFunction(() => document.getElementById("status").textContent === "Brief saved.");
  assert.equal(count("/api/buzzy/studio"), 1);
  assert.equal(JSON.parse(posts.find(p => p.path === "/api/buzzy/studio").body.toString()).plan.prompt, "User typed a local change. Review what I just said.");

  // Auth and existing microphone affordances aren't part of the opt-in.
  await page.evaluate(() => {
    const f = document.createElement("input"); f.type = "password"; f.setAttribute("data-bz-dictate", "Password");
    document.body.appendChild(f); window.BeeZillaFieldDictation.scan();
  });
  assert.equal(await page.getByRole("button", { name: "Dictate: Password" }).count(), 0);
  assert.equal(await page.locator("#chatInput + .bz-field-dictation").count(), 0);

  await page.evaluate(() => { window.denyMic = true; });
  await mic.click();
  await page.getByText(/Microphone unavailable\. Check this site/).waitFor();
  assert.equal(count(transcript), 1);
  await page.evaluate(() => { window.denyMic = false; });
  await mic.click(); await page.getByRole("button", { name: "Stop & fill dictation" }).waitFor();
  await page.goto(origin + "/buzzy/sketch");
  const drawMic = page.getByRole("button", { name: "Dictate: Picture description" });
  await drawMic.waitFor();
  assert.equal(count(transcript), 1, "Leaving a field uploaded an unfinished clip");
  await drawMic.click(); await page.getByRole("button", { name: "Stop & fill dictation" }).click();
  await page.waitForFunction(() => document.querySelector("input#prompt").value === "Review what I just said.");
  assert.equal(count(transcript), 2);
  assert.equal(count("/api/buzzy/art") + count("/api/buzzy/chat"), 0);
  console.log("PASS actual Studio/Sketch: trusted click only; Stop sends one transcribe, writes only the intended draft; Save remains explicit; denied, detached and sensitive fields safe.");
} finally {
  if (ctx) await ctx.close();
  if (browser) await browser.close();
  server.close();
}
