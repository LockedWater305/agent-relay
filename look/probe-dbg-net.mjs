// What does Sketch still ask for, so that it never goes quiet?
import { chromium } from "playwright";
const BASE = process.argv[2]; const b = process.env.BZ_PROBE_CDP ? await chromium.connectOverCDP(process.env.BZ_PROBE_CDP) : await chromium.launch();
for (const [p, routed] of [["sketch", true], ["sketch", false], ["orchestrate", true], ["sketch", true]]) {
  const ctx = await b.newContext({ viewport: { width: 1280, height: 800 } }); const reqs = new Map(), t0 = Date.now();
  if (routed) await ctx.route("**/*", (route) => { const r = route.request(); return r.url().startsWith(BASE + "/") && r.resourceType() !== "media" ? route.continue() : route.abort(); });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => console.log("  pageerror", String(e).slice(0, 200))); page.on("framenavigated", (f) => console.log("  navigated", Date.now() - t0, f.url().slice(0, 120)));
  page.on("request", (r) => reqs.set(r, { u: r.url().replace(BASE, "").slice(0, 110), at: Date.now() - t0, type: r.resourceType() }));
  const end = (r, how) => { const q = reqs.get(r); if (q) { q.end = Date.now() - t0; q.how = how; } };
  page.on("requestfinished", (r) => end(r, "ok")); page.on("requestfailed", (r) => end(r, "failed " + (r.failure() || {}).errorText));
  const said = await page.goto(BASE + "/buzzy/" + p, { waitUntil: "networkidle", timeout: 40000 }).then(() => "idle after " + (Date.now() - t0), (e) => String(e).split("\n")[0]);
  const all = [...reqs.values()], count = {}; all.forEach((q) => { count[q.u] = (count[q.u] || 0) + 1; });
  console.log(p, routed ? "routed" : "plain", said, all.length, "requests");
  console.log("  not ended:", JSON.stringify(all.filter((q) => q.end == null)));
  console.log("  slow:", JSON.stringify(all.filter((q) => q.end - q.at > 1500).map((q) => [q.at, q.end, q.u, q.how])));
  console.log("  many times:", JSON.stringify(Object.entries(count).filter(([, n]) => n > 2)));
  console.log("  last ten:", JSON.stringify(all.sort((x, y) => (x.end || 9e9) - (y.end || 9e9)).slice(-10).map((q) => [q.at, q.end, q.u, q.how])));
  await ctx.close();
}
process.exit(0);
