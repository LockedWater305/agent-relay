// Real Talk UI with a strictly local fake account, chat SSE and API Skill endpoint.
// Run: BZ_CHROMIUM_PATH=/path/to/chromium node scripts/probe-board-inline-controls.mjs
// No distinct API host, live service, model, credential, or elevated action is used.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const { chromium } = createRequire(import.meta.url)("playwright");
const root = resolve(process.env.BZ_PROBE_ROOT || fileURLToPath(new URL("../", import.meta.url)));
const assets = join(root, "public/buzzy");
const requests = [], turns = [];
const mime = { ".html": "text/html", ".js": "application/javascript", ".css": "text/css", ".svg": "image/svg+xml" };
const server = createServer(async (req, res) => {
  const p = new URL(req.url, "http://localhost").pathname, method = req.method;
  const reply = (data, status = 200) => { res.writeHead(status, { "Content-Type": "application/json" }); res.end(JSON.stringify(data)); };
  if (p.startsWith("/api/")) {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = chunks.length && req.headers["content-type"]?.includes("application/json") ? JSON.parse(Buffer.concat(chunks)) : {};
    if (p === "/api/auth/get-session") return reply({ user: { id: "inline-tester", name: "Inline tester", email: "inline@example.invalid" }, session: { id: "inline-qa" } });
    if (p === "/api/buzzy/sessions" && method === "POST") return reply({ session: { id: "sess_inlineQA" } });
    if (p.startsWith("/api/buzzy/sessions")) return reply({ sessions: [], messages: [], session: { id: "sess_inlineQA" } });
    if (p.startsWith("/api/buzzy/whiteboards/")) return reply({ ok: true, board: null });
    if (p === "/api/buzzy/chat" && method === "POST") {
      res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive" }); res.flushHeaders();
      turns.push(actions => {
        res.end("event: done\ndata: " + JSON.stringify({ ok: true, reply: "Here is the board update.", actions, artifacts: [] }) + "\n\n");
      });
      return;
    }
    if (p === "/api/buzzy/nodes/api-call" && method === "POST") {
      requests.push(body);
      if (requests.length === 2) return reply({ ok: false, code: "lockdown", error: "The test privacy setting refused this call." }, 403);
      return reply({ ok: true, reached: true, status: 200, preview: "TEST RESULT: sunny", at: new Date().toISOString() });
    }
    return reply({ ok: true, items: [], jobs: [], companies: [], agents: [], sessions: [] });
  }
  const file = p === "/buzzy/talk" ? "talk.html" : p.startsWith("/buzzy/") ? p.slice(7) : "";
  if (!file || file.includes("..") || !mime[extname(file)] || !existsSync(join(assets, file))) {
    res.writeHead(404); res.end(); return;
  }
  res.writeHead(200, { "Content-Type": mime[extname(file)] });
  let content = readFileSync(join(assets, file), "utf8");
  if (file === "talk.html" && !content.includes("/buzzy/nav.js")) {
    const bodyClose = content.lastIndexOf("</body>");
    content = content.slice(0, bodyClose) + '<script src="/buzzy/nav.js" defer></script>' + content.slice(bodyClose);
  }
  res.end(content);
});
await new Promise(ok => server.listen(0, "127.0.0.1", ok));
const origin = "http://127.0.0.1:" + server.address().port;
const errors = [];
const near = ".wb-panel.wb-item-active";

async function open(launch, mobile = false) {
  const ctx = await launch.newContext(mobile
    ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2, reducedMotion: "reduce" }
    : { viewport: { width: 1280, height: 800 }, reducedMotion: "reduce" });
  await ctx.route("**/*", r => r.request().url().startsWith(origin + "/") || /^(?:blob|data):/.test(r.request().url()) ? r.continue() : r.abort());
  const page = await ctx.newPage();
  page.setDefaultTimeout(4500);
  page.on("pageerror", e => errors.push(e.message));
  await page.goto(origin + "/buzzy/talk", { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !document.getElementById("chatInput").disabled && !!window.BeeZillaWhiteboard);
  return { page, ctx };
}

async function placeApi(page, mobile) {
  await page.locator("#chatInput").click();
  const board = page.locator(".wb-canvas");
  await board.waitFor();
  const click = locator => mobile ? locator.tap() : locator.click();
  await click(page.locator('.wb-edge-tray[data-edge="left"] .wb-edge-tab'));
  await click(page.locator('.wb-tool[data-group="agent"]'));
  await click(page.locator('.wb-fly-item[data-tool="api"]'));
  const point = await board.evaluate(b => {
    const { x, y, width, height } = b.getBoundingClientRect();
    for (const yf of [.50,.65,.75,.28]) for (const xf of [.50,.70,.40,.81]) {
      const px = x + width * xf, py = y + height * yf;
      const hit = document.elementFromPoint(px, py);
      if (hit?.closest(".wb-canvas") && !hit.closest(".wb-card,.wb-edge-tab,.wb-item-stage")) return [px,py];
    }
    return null;
  });
  assert(point, "No free point for the API card");
  if (mobile) await page.touchscreen.tap(...point); else await page.mouse.click(...point);
}

async function snapshotApi(page) {
  return page.evaluate(() => {
    const shell = document.querySelector(".wb-nwin-api"), card = shell?.closest(".wb-k-api");
    const exit = shell?.querySelector(".wb-nwin-x"), icon = exit?.querySelector("svg");
    if (!shell || !card || !exit || !icon) return null;
    const ctr = e => { const r = e.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; };
    const [x,y] = ctr(exit), [ix,iy] = ctr(icon), hit = document.elementFromPoint(x,y);
    return { panel: getComputedStyle(shell).position, role: shell.getAttribute("role"), inWorld: !!card.closest(".wb-world"),
      overlay: !!shell.closest(".wb-item-screen"), centered: Math.abs(x-ix)<2 && Math.abs(y-iy)<2,
      hittable: hit && exit.contains(hit) };
  });
}

async function apiInline(launch, mobile = false) {
  const {page,ctx} = await open(launch, mobile), before = requests.length;
  try {
    await placeApi(page, mobile);
    const shell = page.locator(".wb-k-api > .wb-nwin-api");
    await shell.waitFor();
    assert.deepEqual(await snapshotApi(page), { panel: "static", role: "region", inWorld: true, overlay: false, centered: true, hittable: true });
    assert.equal(requests.length, before, "Opening an editor must not make a call");
    const url = shell.getByRole("textbox",{name:"Address",exact:true});
    await url.fill("https://weather.example.invalid/forecast?city=Paris&api_key=FIXTURE_PRIVATE_KEY");
    const title = shell.getByRole("textbox",{name:"Name",exact:true});
    await title.fill("Weather preview");
    assert(!String(await url.inputValue()).includes("FIXTURE_PRIVATE_KEY"));
    const savedPanel = await shell.elementHandle();
    await page.locator(".wb-k-api .wb-item-max").click();
    await page.locator(".wb-item-stage .wb-nwin-api").waitFor();
    assert.equal(await title.inputValue(), "Weather preview");
    assert(await savedPanel.evaluate(n => n.isConnected && !!n.closest(".wb-item-stage")), "Maximize changed the live editor");
    if (!mobile) {
      await shell.getByRole("button",{name:"Try it",exact:true}).click();
      await shell.getByText("TEST RESULT: sunny").waitFor();
      assert.equal(requests.length, before+1);
      const sanitized = new URL(requests[before].url);
      assert.equal(sanitized.searchParams.get("city"), "Paris");
      assert(!sanitized.searchParams.get("api_key"));
      assert(requests[before].keys.some(k => k.name === "api_key" && k.value === "FIXTURE_PRIVATE_KEY"));
      await shell.getByRole("button",{name:"Try it",exact:true}).click();
      await shell.getByText("The test privacy setting refused this call.").waitFor();
      assert.equal(requests.length, before+2);
    }
    await page.locator(".wb-item-bar .wb-item-max").click();
    await page.waitForFunction(() => !document.querySelector(".wb-item-screen"));
    assert(await savedPanel.evaluate(n => n.isConnected && !!n.closest(".wb-world")), "Restore replaced the editor");
    await page.locator("#chatInput").click();
    assert.equal(await title.inputValue(), "Weather preview", "Outside click closed the API editor");
    await title.focus();
    await page.keyboard.press("Escape");
    await shell.waitFor({state:"hidden"});
    const boardStorage = await page.evaluate(() => Object.keys(localStorage).map(k => localStorage.getItem(k)).join("\n"));
    assert(!boardStorage.includes("FIXTURE_PRIVATE_KEY"),"Test credential was stored");
    await page.locator(".wb-k-api .wb-nd-btn").click();
    await shell.waitFor();
    assert.equal(await title.inputValue(), "Weather preview");
    assert.equal(await shell.locator('input[type="password"]').first().inputValue(), "");
    console.log("PASS", mobile ? "touch API: inline controls, centered exit, draft survives" : "desktop API: inline Try/denial, no saved credentials, maximize/restore and Esc");
  } finally { await ctx.close(); }
}

async function pilotInline(launch) {
  const {page,ctx}=await open(launch), before = turns.length;
  try {
    const input = page.locator("#chatInput");
    await input.fill("Add two notes to the board");
    await input.press("Enter");
    for (let i = 0; turns.length === before && i < 80; i++) await new Promise(r=>setTimeout(r,25));
    assert(turns[before],"Chat request didn't reach fixture");
    turns[before]([
      { do:"board", value:"note", title:"Immediate fixture note", text:"posted now", say:"Add the first note" },
      { do:"board", value:"note", title:"Gated fixture note", text:"only after approval", say:"Ask before adding the second note", ask:true },
    ]);
    const progress = page.locator("#composerCard > .bz-pilot");
    await progress.waitFor();
    await progress.getByRole("button",{name:"Allow",exact:true}).waitFor();
    assert(await progress.evaluate(n => getComputedStyle(n).position === "static" && !!n.closest(".wb-dock")));
    assert.equal(await page.locator("body > .bz-pilot, .bz-pilot-overlay").count(),0);
    assert(await progress.getByRole("button",{name:"Stop",exact:true}).isVisible());
    assert.equal(await page.getByRole("group",{name:/Immediate fixture note/}).count(),1);
    assert.equal(await page.getByRole("group",{name:/Gated fixture note/}).count(),0);
    assert.equal(await progress.locator(".bz-pilot-min").isDisabled(),true);
    await input.fill("A draft can be typed while awaiting a decision");
    await progress.getByRole("button",{name:"Skip",exact:true}).click();
    await progress.getByText("Done.",{exact:true}).waitFor();
    assert.equal(await page.getByRole("group",{name:/Gated fixture note/}).count(),0);
    assert.match(await input.inputValue(), /A draft can be typed/);
    await progress.getByRole("button",{name:"Close",exact:true}).click();
    await progress.waitFor({state:"hidden"});
    console.log("PASS Pilot: actual chat-driven progress in board's composer; Stop visible, Allow/Skip still gate the second step");
  } finally { await ctx.close(); }
}

let launcher;
try {
  launcher = await chromium.launch({headless:true,executablePath:process.env.BZ_CHROMIUM_PATH,args:["--disable-dev-shm-usage"]});
  await apiInline(launcher);
  await apiInline(launcher,true);
  await pilotInline(launcher);
  assert.deepEqual(errors,[],"Browser page errors");
} finally {
  if (launcher) await launcher.close();
  server.closeAllConnections();
  await new Promise(ok=>server.close(ok));
}
