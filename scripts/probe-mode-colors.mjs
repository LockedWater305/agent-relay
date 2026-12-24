// The three privacy modes keep their own colours (owner, 2026-11-21): "open should be green,
// advocate should be yellow, lockdown should be red. But right now, the open icon is yellow,
// lockdown is red, advocate is yellow. So be careful with that."
//
// Real browser, no server: the mode's sign (#privacyBtn, beside the settings gear) and the setting
// itself (the row in Settings, taken from mode-setting.js) with the real mode-setting.css and
// fold.css, in the dark and the light theme. For every mode and every state a person can put the
// sign in (rest, pointer over it, Settings open, keyboard focus) it reads what the browser actually
// draws and asks: is Open green, Advocate yellow, Lockdown red?
// usage: node scripts/probe-mode-colors.mjs            (BZ_PROBE_CDP=<DevTools URL> to reuse a browser;
//        BZ_SHOT=<folder> writes a picture of each theme)
//        node scripts/probe-mode-colors.mjs <origin>   ALSO checks the real page of a built server, signed in:
//        the sign beside the gear and the row in Settings, on Talk and on Library, dark and light
//        (sign-in as in probe-soft-nav.mjs: BZ_PROBE_COOKIE, or the dev magic-link inbox, BZ_MAIL_LOG).
import { createRequire } from "node:module";
import { readFileSync, mkdirSync } from "node:fs";
import path from "node:path";
const require = createRequire(import.meta.url);
const { chromium } = require("playwright");

const root = path.resolve(import.meta.dirname, "..");
const file = (name) => readFileSync(path.join(root, "public/buzzy", name), "utf8");
const css = file("fold.css") + file("mode-setting.css");

// The row is mode-setting.js's own markup, so a rule that only matches the real thing is tested
// against the real thing.
const row = (/'(<div class="fold bzm-row"[^']*>)',/.exec(file("mode-setting.js")) || [])[1];
const choices = [...file("mode-setting.js").matchAll(/'(<button type="button" class="fold-item" role="radio"[^']*<\/button>)',/g)].map((m) => m[1]);
if (!row || choices.length !== 3) throw new Error("mode-setting.js no longer draws the row this probe reads");
const markup = `
<div style="display:flex;justify-content:flex-end;padding:24px">
  <button type="button" id="privacyBtn" class="privacy-btn" aria-expanded="false" aria-label="Mode"></button>
</div>
<div id="bzSettings" style="width:326px;padding:16px;background:#121212">${row}${choices.join("")}</div></div>`;

const MODES = ["open", "advocate", "lockdown"];
const WANT = { open: "green", advocate: "yellow", lockdown: "red" };

function parse(c) {
  const m = /rgba?\(([^)]+)\)/.exec(c || "");
  if (!m) return null;
  const [r, g, b, a] = m[1].split(/[,\s/]+/).filter(Boolean).map(Number);
  return { r, g, b, a: a == null ? 1 : a };
}
// A colour's family by hue, ignoring greys (a button that is plain grey is "none").
function family(c) {
  const p = parse(c);
  if (!p || p.a === 0) return "none";
  const r = p.r / 255, g = p.g / 255, b = p.b / 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  if (max < 0.06 || d / max < 0.22) return "grey"; // near-black or near-grey
  let h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  h = (h * 60 + 360) % 360;
  if (h >= 85 && h <= 170) return "green";
  if (h >= 38 && h < 65) return "yellow";
  if (h >= 340 || h <= 14) return "red";
  if (h > 14 && h < 38) return "orange";
  return "other:" + Math.round(h);
}

const browser = process.env.BZ_PROBE_CDP
  ? await chromium.connectOverCDP(process.env.BZ_PROBE_CDP)
  : await chromium.launch({ args: ["--no-sandbox"] });
const context = await browser.newContext({ viewport: { width: 760, height: 420 } });
const results = [];
const failures = [];
const note = (theme, mode, where, got, want) => {
  const ok = got === want;
  results.push({ theme, mode, where, got, want, ok });
  if (!ok) failures.push(`${theme}/${mode}: ${where} is ${got}, should be ${want}`);
};

for (const theme of ["dark", "light"]) {
  const page = await context.newPage();
  await page.setContent(
    `<!doctype html><html lang="en" data-theme="${theme}"><head><meta charset="utf-8"><style>${css}</style></head>` +
      `<body style="margin:0;background:${theme === "light" ? "#ffffff" : "#0E0E0E"};font-family:system-ui">${markup}</body></html>`,
  );
  const colors = (mode) => page.evaluate((m) => {
    const cs = (el, p) => getComputedStyle(el)[p];
    const btn = document.getElementById("privacyBtn");
    const on = document.querySelector('.bzm-row [data-mode="' + m + '"]');
    const off = [...document.querySelectorAll('.bzm-row [aria-checked="false"]')];
    return {
      btnColor: cs(btn, "color"), btnOutline: cs(btn, "outlineColor"), btnOutlineStyle: cs(btn, "outlineStyle"),
      onBg: cs(on, "backgroundColor"), onLine: cs(on, "textDecorationLine"),
      off: off.map((el) => ({ mode: el.getAttribute("data-mode"), color: cs(el, "color") })),
    };
  }, mode);

  for (const mode of MODES) {
    // Paint exactly what mode-setting.js paints: the mode on the sign, and the row.
    await page.evaluate((m) => {
      const ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/></svg>';
      const btn = document.getElementById("privacyBtn");
      btn.innerHTML = '<span class="pv-icons">' + ICON + '</span><span class="pv-label">' + m + "</span>";
      btn.setAttribute("data-mode", m);
      btn.setAttribute("aria-expanded", "false");
      document.querySelectorAll(".bzm-row [data-mode]").forEach((b) => b.setAttribute("aria-checked", b.getAttribute("data-mode") === m ? "true" : "false"));
    }, mode);
    await page.mouse.move(700, 400);
    const want = WANT[mode];

    // rest
    let c = await colors(mode);
    note(theme, mode, "sign at rest", family(c.btnColor), want);
    note(theme, mode, "the choice that is on, its fill", family(c.onBg), want);
    note(theme, mode, "the choice that is on, underlined too", c.onLine, "underline");
    for (const o of c.off) note(theme, o.mode, `its word while ${mode} is on`, family(o.color), WANT[o.mode]);

    // pointer over it
    await page.hover("#privacyBtn");
    c = await colors(mode);
    note(theme, mode, "sign under the pointer", family(c.btnColor), want);
    await page.mouse.move(700, 400);

    // Settings open (aria-expanded), which is what a person sees right after pressing it
    await page.evaluate(() => document.getElementById("privacyBtn").setAttribute("aria-expanded", "true"));
    c = await colors(mode);
    note(theme, mode, "sign with Settings open", family(c.btnColor), want);
    await page.evaluate(() => document.getElementById("privacyBtn").setAttribute("aria-expanded", "false"));

    // keyboard focus: the ring is the mode's colour too
    await page.focus("#privacyBtn");
    await page.keyboard.press("Shift+Tab");
    await page.keyboard.press("Tab");
    c = await colors(mode);
    note(theme, mode, "keyboard focus ring", c.btnOutlineStyle === "none" ? "none" : family(c.btnOutline), want);
    if (process.env.BZ_SHOT) {
      mkdirSync(process.env.BZ_SHOT, { recursive: true });
      await page.screenshot({ path: path.join(process.env.BZ_SHOT, `modes-${theme}-${mode}.png`) });
    }
  }
  await page.close();
}

// ── The real page: a built server, signed in ─────────────────────────────────────────────────
const ORIGIN = (process.argv[2] || "").replace(/\/+$/, "");
if (ORIGIN) {
  const { existsSync } = await import("node:fs");
  const MAIL_LOG = process.env.BZ_MAIL_LOG || ".data/outbound-mail.jsonl";
  async function devSignIn() {
    const email = `probe-modes-${Date.now().toString(36)}@test.local`;
    const res = await fetch(`${ORIGIN}/api/auth/sign-in/magic-link`, {
      method: "POST", headers: { "content-type": "application/json", origin: ORIGIN }, body: JSON.stringify({ email, callbackURL: "/" }),
    });
    if (!res.ok) throw new Error(`magic-link request failed ${res.status}`);
    for (let i = 0; i < 30; i++) {
      if (existsSync(MAIL_LOG)) {
        for (const line of readFileSync(MAIL_LOG, "utf8").trim().split("\n").reverse()) {
          let mail; try { mail = JSON.parse(line); } catch { continue; }
          if (mail.to !== email) continue;
          const link = mail.actionUrl || (mail.text || "").match(/https?:\/\/\S*magic-link\/verify\S*/)?.[0];
          if (!link) continue;
          const v = await fetch(link.replace(/&amp;/g, "&").replace(/^https?:\/\/[^/]+/, ORIGIN), { redirect: "manual" });
          const c = (v.headers.getSetCookie?.() ?? []).map((x) => x.split(";")[0]).find((x) => x.includes("session_token"));
          if (c) return c;
        }
      }
      await new Promise((r) => setTimeout(r, 500));
    }
    throw new Error(`no magic-link mail for ${email} in ${MAIL_LOG}`);
  }
  const cookie = process.env.BZ_PROBE_COOKIE || (await devSignIn());
  const eq = cookie.indexOf("=");
  const lctx = await browser.newContext({ viewport: { width: 1366, height: 900 } });
  await lctx.addCookies([{ name: cookie.slice(0, eq), value: cookie.slice(eq + 1), domain: new URL(ORIGIN).hostname, path: "/", httpOnly: true, secure: ORIGIN.startsWith("https:"), sameSite: "Lax" }]);
  // BZ_OLD_CSS=<a mode-setting.css>: serve that file instead, to see an older stylesheet fail.
  if (process.env.BZ_OLD_CSS) {
    const older = readFileSync(process.env.BZ_OLD_CSS, "utf8");
    await lctx.route(/\/buzzy\/mode-setting\.css/, (r) => r.fulfill({ status: 200, contentType: "text/css", body: older }));
  }
  const lp = await lctx.newPage();
  await lp.route(/openpanel\.dev/, (r) => r.abort());
  const lerrors = [];
  lp.on("pageerror", (e) => lerrors.push(String(e).slice(0, 200)));
  const live = () => lp.evaluate(() => {
    const cs = (el, p) => getComputedStyle(el)[p];
    const btn = document.getElementById("privacyBtn"), on = document.querySelector('.bzm-row [aria-checked="true"]');
    return { btnColor: cs(btn, "color"), onBg: cs(on, "backgroundColor"), mode: btn.getAttribute("data-mode") };
  });
  for (const where of ["Talk", "Library"]) {
    await lp.goto(`${ORIGIN}/buzzy/${where === "Talk" ? "talk" : "library"}`, { waitUntil: "load" });
    await lp.waitForFunction(() => document.querySelector("#privacyBtn[data-mode]") && window.BeeZillaShell, null, { timeout: 25000 });
    await lp.waitForTimeout(1200);
    for (const theme of ["dark", "light"]) {
      await lp.evaluate((t) => { document.documentElement.setAttribute("data-theme", t); }, theme);
      for (const mode of ["advocate", "lockdown", "open"]) {
        const label = `real page, ${where}, ${theme}`;
        // choose the mode the way a person does: press the sign, press the mode in Settings
        await lp.mouse.move(5, 5);
        await lp.locator("#privacyBtn").click();
        await lp.locator("#privacyDesc").waitFor({ state: "visible" });
        const choice = lp.locator(`#bzSettings [role="radio"][data-mode="${mode}"]`);
        const already = (await choice.getAttribute("aria-checked")) === "true";
        await choice.click();
        // Open asks first: answer the question the way a person does.
        if (mode === "open" && !already) await lp.locator("#privacyYes").click();
        await lp.waitForFunction((m) => document.getElementById("privacyBtn").getAttribute("data-mode") === m, mode);
        const want = WANT[mode];
        let c = await live();
        note(label, mode, "sign with Settings open", family(c.btnColor), want);
        // With an outline of its own (shapes.js) a fill could move to a layer: a fold has none, so this is it.
        note(label, mode, "the choice that is on, its fill", family(c.onBg), want);
        if (process.env.BZ_SHOT && theme === "dark" && where === "Talk") {
          await lp.screenshot({ path: path.join(process.env.BZ_SHOT, `real-talk-settings-${mode}.png`) });
        }
        // Settings closed, pointer elsewhere: at rest
        await lp.locator("#bzSettings .bzs-close").click();
        await lp.mouse.move(5, 5);
        await lp.waitForTimeout(200);
        c = await live();
        note(label, mode, "sign at rest", family(c.btnColor), want);
        // pointer over it
        await lp.locator("#privacyBtn").hover();
        c = await live();
        note(label, mode, "sign under the pointer", family(c.btnColor), want);
      }
      await lp.evaluate(() => document.documentElement.removeAttribute("data-theme"));
    }
  }
  // leave the account the way a fresh one is: Advocate, everyone's default
  await lp.evaluate(() => fetch("/api/buzzy/privacy", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ mode: "advocate" }) }));
  note("real page", "all", "no page errors", lerrors.length === 0 ? "none" : lerrors.join(" | "), "none");
  await lctx.close();
}

await context.close();
if (!process.env.BZ_PROBE_CDP) await browser.close();

for (const r of results) if (!r.ok) console.log("FAIL", `${r.theme}/${r.mode}: ${r.where} is ${r.got}, should be ${r.want}`);
console.log(`${results.filter((r) => r.ok).length} of ${results.length} checks right`);
console.log("VERDICT:", failures.length ? "FAIL" : "PASS");
process.exit(failures.length ? 1 : 0);
