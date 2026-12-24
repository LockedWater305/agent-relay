// A person at a BeeZilla: signs in, opens pages, and finds things by the names a person reads
// (roles and labels). Everything their browser asks the server is kept, so it can be counted.
import { existsSync, mkdirSync, readFileSync } from "node:fs";

const MAIL_LOG = process.env.BZ_MAIL_LOG || ".data/outbound-mail.jsonl";
const SHOTS = process.env.BZ_PROBE_SHOTS || "";
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

/** A new account through the e-mailed link, the way probe-agent-talk.mjs does it. */
export async function newAccount(origin, name) {
  const email = `journey-${name}-${Date.now().toString(36)}@test.local`;
  const ask = () => fetch(`${origin}/api/auth/sign-in/magic-link`, {
    method: "POST", headers: { "content-type": "application/json", origin }, body: JSON.stringify({ email, callbackURL: "/" }),
  });
  let asked = await ask();
  if (asked.status === 429) { await new Promise((r) => setTimeout(r, 11000)); asked = await ask(); } // so many a minute
  if (!asked.ok) throw new Error(`magic-link request failed ${asked.status}`);
  for (let i = 0; i < 60; i++) {
    const lines = existsSync(MAIL_LOG) ? readFileSync(MAIL_LOG, "utf8").trim().split("\n").reverse() : [];
    for (const line of lines) {
      let mail;
      try { mail = JSON.parse(line); } catch { continue; }
      const link = mail.to === email && (mail.actionUrl || (mail.text || "").match(/https?:\/\/\S*magic-link\/verify\S*/)?.[0]);
      if (!link) continue;
      const v = await fetch(link.replace(/&amp;/g, "&").replace(/^https?:\/\/[^/]+/, origin), { redirect: "manual" });
      const cookie = (v.headers.getSetCookie?.() ?? []).map((c) => c.split(";")[0]).find((c) => c.includes("session_token"));
      if (cookie) return cookie;
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`no magic-link mail for ${email} in ${MAIL_LOG}`);
}

/** The Hive's own addresses. The window's list of what the agents asked each other is read there too. */
export const toHive = (r) => /^\/api\/buzzy\/hive(\/|$)/.test(r.path);

/** One browser of one account ("" is somebody signed out). `check` gets every fault its pages report. */
export async function personAt(browser, { origin, cookie, size = [1366, 860], name = "" }) {
  const context = await browser.newContext({ viewport: { width: size[0], height: size[1] }, reducedMotion: "reduce" });
  if (cookie) {
    const eq = cookie.indexOf("=");
    await context.addCookies([{ name: cookie.slice(0, eq), value: cookie.slice(eq + 1), domain: new URL(origin).hostname, path: "/", httpOnly: true, secure: origin.startsWith("https:"), sameSite: "Lax" }]);
  }
  await context.route(/openpanel\.dev/, (r) => r.abort()); // a probe is not a visit
  const requests = [], problems = [];
  context.on("request", (r) => {
    const u = new URL(r.url());
    if (u.origin === origin && u.pathname.startsWith("/api/")) requests.push({ at: Date.now(), method: r.method(), path: u.pathname, body: r.postData() || "" });
  });
  const tab = async () => {
    const page = await context.newPage();
    page.setDefaultTimeout(20000);
    page.setDefaultNavigationTimeout(60000); // a busy machine is not a fault
    page.on("pageerror", (e) => problems.push("pageerror: " + String(e).slice(0, 200)));
    page.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) problems.push("console: " + m.text().slice(0, 200)); });
    return page;
  };
  const page = await tab();
  const narrow = size[0] <= 700, past = [];
  /** On a phone: what runs off the side of the window. */
  const fits = async (what, on) => past.push(...await on.evaluate((w) => {
    const box = document.querySelector("#bzHive") || document.body, out = [];
    if (document.documentElement.scrollWidth > innerWidth) out.push(`${w}: the page is ${document.documentElement.scrollWidth} wide`);
    for (const n of box.querySelectorAll("button, h2, h3, h4, h5, p, input, select")) {
      const r = n.getBoundingClientRect();
      if (r.width && r.height && getComputedStyle(n).visibility !== "hidden" && box.id && (r.right > innerWidth + 1 || r.left < -1)) out.push(`${w}: ${n.textContent.trim().slice(0, 40) || n.name}`);
    }
    return out;
  }, what));
  return {
    origin, context, page, tab, requests, problems, past, narrow,
    shot: async (what, on = page) => { if (narrow) await fits(what, on); if (SHOTS) await on.screenshot({ path: `${SHOTS}/journey-${name ? name + "-" : ""}${what}.png` }); },
    /** Ask the server from the page, for counting only. */
    api: (path, method = "GET", body, on = page) => on.evaluate(async ([p, m, b]) => {
      const r = await fetch(p, { method: m, credentials: "same-origin", headers: { "content-type": "application/json" }, body: b === undefined ? undefined : JSON.stringify(b) });
      return { status: r.status, json: await r.json().catch(() => null) };
    }, [path, method, body]),
  };
}

/** The Hive's window on one page, by what is written on it. */
export function hiveOn(page) {
  const win = page.getByRole("region", { name: "The Hive" }).or(page.locator("#bzHive"));
  const pane = win.locator('[role="tabpanel"]:not([hidden])');
  const text = async () => (await win.first().innerText().catch(() => "")).replace(/\s+/g, " ");
  const sees = async (re, ms = 30000) => {
    for (const end = Date.now() + ms; ;) {
      if (re.test(await text())) return true;
      if (Date.now() > end) return false;
      await page.waitForTimeout(150);
    }
  };
  return {
    win: win.first(), pane, text, sees,
    async open() {
      if (await win.first().isVisible().catch(() => false)) return;
      const drawer = page.getByRole("button", { name: /agents/i }).and(page.locator("#bzAgentsTab"));
      if (await drawer.isVisible().catch(() => false)) await drawer.click();
      await page.getByRole("button", { name: /^Hive\b/ }).last().click();
      await win.first().waitFor();
    },
    tab: (name) => win.getByRole("tab", { name }).first().click(),
    press: (name) => pane.getByRole("button", { name }).first().click(),
    has: (name, ms = 60000) => pane.getByRole("button", { name }).first().waitFor({ timeout: ms }).then(() => true, () => false),
    /** A folded list, opened if it isn't. */
    async unfold(name) {
      const b = pane.getByRole("button", { name: new RegExp(`^${name}`) }).first();
      await b.waitFor();
      if ((await b.getAttribute("aria-expanded")) !== "true") await b.click();
    },
    /** What the window says it has: "◈ 95 trial honey, and ◈ 5 set aside". */
    async honey() {
      const t = await text(), n = (re) => { const m = re.exec(t); return m ? Number(m[1].replace(/\D/g, "")) : null; };
      return { have: n(/◈ ([\d,]+)(?: trial honey)? to use/) ?? n(/◈ ([\d,]+) trial honey/), aside: n(/◈ ([\d,]+)(?: trial honey)? set aside/) ?? 0 };
    },
  };
}
