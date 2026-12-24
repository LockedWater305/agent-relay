// Why does the books' answer never end? Asked raw, by Node, and by the page in several ways.
import net from "node:net"; import { chromium } from "playwright";
const BASE = process.argv[2], u = new URL(BASE); const b = process.env.BZ_PROBE_CDP ? await chromium.connectOverCDP(process.env.BZ_PROBE_CDP) : await chromium.launch();
const raw = (path) => new Promise((done) => { const t0 = Date.now(), parts = []; const s = net.connect(+u.port, u.hostname, () => s.write(`GET ${path} HTTP/1.1\r\nHost: ${u.host}\r\nAccept: application/json\r\nConnection: keep-alive\r\n\r\n`)); s.on("data", (d) => parts.push([Date.now() - t0, d.toString("latin1")])); setTimeout(() => { s.destroy(); done(parts); }, 2500); s.on("error", (e) => done([["error", String(e)]])); });
for (const p of ["/api/buzzy/video-books", "/api/buzzy/documents?owner=self", "/api/buzzy/video-books"]) console.log("RAW", p, JSON.stringify(await raw(p)).slice(0, 900));
console.log("browser", b.version());
const ctx = await b.newContext({ viewport: { width: 1280, height: 800 } }); const page = await ctx.newPage(); const t0 = Date.now();
const cdp = await ctx.newCDPSession(page); await cdp.send("Network.enable"); const ids = new Map();
cdp.on("Network.requestWillBeSent", (e) => { if (/video-books|documents\?/.test(e.request.url)) { ids.set(e.requestId, e.request.url.replace(BASE, "")); console.log("CDP", Date.now() - t0, "sent", ids.get(e.requestId)); } });
for (const n of ["responseReceived", "dataReceived", "loadingFinished", "loadingFailed"]) cdp.on("Network." + n, (e) => { if (ids.has(e.requestId)) console.log("CDP", Date.now() - t0, n, ids.get(e.requestId), e.response ? e.response.status + " " + JSON.stringify(e.response.headers) : e.errorText || e.dataLength || ""); });
await page.goto(BASE + "/buzzy/login", { waitUntil: "domcontentloaded" });
for (const [name, how] of [["unread", "fetch('/api/buzzy/video-books?a=1').then((r) => r.status)"], ["read", "fetch('/api/buzzy/video-books?a=2').then((r) => r.text())"], ["cancelled", "fetch('/api/buzzy/video-books?a=3').then((r) => r.body.cancel()).then(() => 'x')"], ["unread, json route", "fetch('/api/buzzy/documents?owner=self&a=4').then((r) => r.status)"]]) {
  console.log("==", name, Date.now() - t0); console.log("  got", JSON.stringify(await page.evaluate(how)), Date.now() - t0); await page.waitForTimeout(2500); }
for (const p of ["sketch", "orchestrate"]) { const pg = await ctx.newPage(); const open = new Set(); pg.on("request", (r) => open.add(r)); pg.on("requestfinished", (r) => open.delete(r)); pg.on("requestfailed", (r) => open.delete(r)); const t = Date.now();
  console.log("PAGE", p, await pg.goto(BASE + "/buzzy/" + p, { waitUntil: "networkidle", timeout: 20000 }).then(() => "quiet after " + (Date.now() - t), () => "never quiet"), [...open].map((r) => r.url().replace(BASE, ""))); await pg.close(); }
process.exit(0);
