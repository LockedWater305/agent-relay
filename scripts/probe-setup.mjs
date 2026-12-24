// Setting up BeeZilla (/buzzy/setup) in a real browser: the eight steps that fold into each other.
//
// Serves the real page, its scripts and Talk's header from this checkout with a stubbed account
// that remembers what is saved, the way probe-bounding-box.mjs does: no build, server or sign-in.
// At 1280, 390 and 320 wide it walks every step and measures it, then checks the choices, a save
// that fails, coming back, the whole way by keyboard alone, and arriving from another page.
//
// Before this page existed, /buzzy/setup answered 404 and nothing here could start.
// usage: node scripts/probe-setup.mjs     (CHROME_BIN=<browser>)
//   SHOTS=<folder>   every step at 1280, and steps 1, 7 and 8 at 390 and 320
import { createRequire } from "node:module";
import { mkdirSync, readFileSync } from "node:fs";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const ts = require("typescript");

// The real words: setupSteps.ts is plain data, so its types are taken off and it is used as it is.
const source = readFileSync(new URL("../src/lib/buzzy/setupSteps.ts", import.meta.url), "utf8");
const plain = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
const words = await import("data:text/javascript;base64," + Buffer.from(plain).toString("base64"));

const file = (name) => readFileSync(new URL("../public/buzzy/" + name, import.meta.url));
const SHOTS = process.env.SHOTS || "";
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const origin = "http://127.0.0.1";
const TYPES = { css: "text/css", js: "text/javascript", mjs: "text/javascript", svg: "image/svg+xml", png: "image/png", webp: "image/webp", jpg: "image/jpeg", gif: "image/gif", woff2: "font/woff2" };
// nav.js goes before the last </body>, as pages.nitro.ts puts it.
const served = (name) => {
  const html = file(name).toString("utf8"), at = html.lastIndexOf("</body>");
  return html.slice(0, at) + '<script src="/buzzy/nav.js" defer></script>\n' + html.slice(at);
};
const PAGES = { "/buzzy/setup": served("setup.html"), "/buzzy/talk": served("talk.html"), "/buzzy/options": served("options.html") };
const CONFIRM = "Everyone signed in to BeeZilla will be able to see your boards.";

let failures = 0;
function check(name, cond, detail) {
  console.log(`${cond ? "PASS" : "FAIL"}  ${name}${cond ? "" : "  (" + (typeof detail === "string" ? detail : JSON.stringify(detail)) + ")"}`);
  if (!cond) failures++;
}

/** An account: what a page saves is there when it asks again. */
const account = () => ({ step: "what", level: null, finished: false, mode: "advocate", saved: false, puts: [], failing: false });
async function open(browser, width, height, who, address = "/buzzy/setup") {
  const page = await browser.newPage({ viewport: { width, height }, reducedMotion: "reduce", serviceWorkers: "block" });
  page.setDefaultTimeout(15000);
  page.bzErrors = [];
  page.on("pageerror", (e) => page.bzErrors.push(String((e && e.message) || e)));
  await page.route("**/*", (route) => {
    const req = route.request(), url = req.url(), method = req.method();
    if (!url.startsWith(origin + "/")) return route.abort();
    const path = url.slice(origin.length).split(/[?#]/)[0];
    const json = (body, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
    if (path === "/api/auth/get-session") return json({ user: { id: "su-user", email: "su@buzzy.test", name: "SU" } });
    if (path === "/api/buzzy/setup" || path === "/api/buzzy/privacy") {
      if (method === "PUT") {
        const sent = req.postDataJSON();
        who.puts.push([path.split("/").pop(), sent]);
        if (who.failing) return json({ ok: false, error: "The database is resting." }, 500);
        if (path.endsWith("privacy")) {
          if (sent.mode === "open" && sent.confirm !== true) return json({ ok: false, code: "confirm_needed", error: "Open asks first.", confirm: CONFIRM }, 409);
          who.mode = sent.mode; who.saved = true;
          return json({ ok: true, mode: who.mode });
        }
        if (sent.step) who.step = sent.step;
        if (sent.level !== undefined) who.level = sent.level;
        if (sent.finished) who.finished = true;
      }
      if (path.endsWith("privacy")) return json({ ok: true, mode: who.mode, saved: who.saved, sharing: who.mode === "open", confirm: CONFIRM, openAvailable: true });
      const facts = { local: false, ownKey: false };
      return json({ ok: true, facts, steps: words.setupSteps(facts), modes: words.modeChoices(facts), levels: words.LEVEL_CHOICES, building: words.BEING_BUILT, at: who.step, level: who.level, finished: who.finished, mode: { mode: who.mode, saved: who.saved }, openAvailable: true });
    }
    if (path === "/api/buzzy/ai-key") return json({ ok: true, key: { saved: false }, providers: [{ id: "openrouter", label: "OpenRouter" }, { id: "openai", label: "OpenAI" }] });
    if (path.startsWith("/api/")) return json({ error: "no backend in this test" }, 404);
    if (PAGES[path]) return route.fulfill({ contentType: "text/html; charset=utf-8", body: PAGES[path] });
    const m = /^\/buzzy\/([\w./-]+\.(\w+))$/.exec(path);
    if (m && !m[1].includes("..") && TYPES[m[2]]) {
      try { return route.fulfill({ contentType: TYPES[m[2]], body: file(m[1]) }); } catch { /* not there: setup-talk.js may not be */ }
    }
    return route.fulfill({ status: 404, body: "" });
  });
  await page.goto(origin + address, { waitUntil: "load" });
  await ready(page);
  return page;
}
async function ready(page) {
  await page.waitForFunction(() => window.BeeZillaSetup && window.BeeZillaSetup.data() && !!document.getElementById("bzChrome") && !!document.getElementById("bzDock"));
  await page.waitForFunction(() => [...document.styleSheets].some((s) => (s.href || "").endsWith("/buzzy/shapes.css")));
}
const at = (page, id) => page.waitForFunction((x) => window.BeeZillaSetup && window.BeeZillaSetup.at() === x, id);
const says = (page, re) => page.waitForFunction((r) => new RegExp(r).test(document.getElementById("setupSays").textContent), re.source);
const shot = async (page, name) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true }); };

const look = (page) => page.evaluate(() => {
  const row = [...document.querySelectorAll("#setupSteps > .fold-item")].map((b) => {
    const r = b.getBoundingClientRect(), s = getComputedStyle(b);
    const shown = [...b.children].filter((c) => getComputedStyle(c).display !== "none").map((c) => c.getBoundingClientRect());
    return {
      l: r.left, r: r.right, w: r.width, h: r.height, t: r.top, label: b.getAttribute("aria-label"), here: b.getAttribute("aria-current"),
      clip: s.clipPath, radius: s.borderTopLeftRadius, tip: parseFloat(s.getPropertyValue("--fold-tip")),
      fits: shown.length > 0 && shown.every((c) => c.left >= r.left + 1 && c.right <= r.right - 1 && c.width > 0),
      name: getComputedStyle(b.querySelector(".su-name")).display !== "none",
    };
  });
  const h = document.getElementById("setupTitle"), hr = h.getBoundingClientRect();
  const small = [...document.querySelectorAll("#setupPage button, #setupPage [role=radio], #setupPage select, #setupPage input")]
    .filter((n) => n.offsetParent && (n.getBoundingClientRect().height < 36)).map((n) => n.outerHTML.slice(0, 90));
  const out = [...document.querySelectorAll("#setupPage *")].filter((n) => n.offsetParent && n.getBoundingClientRect().right > innerWidth + 1).map((n) => n.className || n.id || n.tagName);
  return { scroll: scrollY, vw: innerWidth, vh: innerHeight, pan: document.documentElement.scrollWidth - innerWidth, row, small, out, where: document.getElementById("setupWhere").textContent, focus: document.activeElement === h, title: { t: hr.top, b: hr.bottom, says: h.textContent } };
});

/** Words that answer a press: are they in the window (not below it), in which card, and in a status line? */
const inView = (page, words) => page.evaluate((t) => {
  const has = (n) => n.textContent.includes(t), leaf = (n) => has(n) && ![...n.children].some(has);
  const all = [...document.querySelectorAll("#setupPage *")].filter(leaf).map((n) => ({ n, r: n.getBoundingClientRect() }));
  const shown = all.filter((x) => x.r.width > 20 && x.r.height > 10 && getComputedStyle(x.n).visibility !== "hidden");
  const seen = shown.find((x) => x.r.top >= 0 && x.r.bottom <= innerHeight);
  const card = shown.length ? shown[0].n.closest(".su-choice") : null;
  return { seen: !!seen, at: shown.map((x) => Math.round(x.r.top)), of: innerHeight, card: card ? [...document.querySelectorAll(".su-choice")].indexOf(card) : -1,
    status: all.some((x) => x.n.closest('[role="status"], [aria-live="polite"]')) };
}, words);

const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN || undefined, args: ["--no-sandbox"] });
const IDS = words.STEP_IDS;
try {
  // 1. Every step, at three widths.
  for (const [w, h] of [[1366, 860], [1280, 800], [390, 844], [320, 640]]) {
    const who = account();
    const page = await open(browser, w, h, who);
    for (let i = 0; i < IDS.length; i++) {
      const on = `[${w}] step ${i + 1}:`;
      await at(page, IDS[i]);
      const m = await look(page);
      check(`${on} a new step starts at the top, with the whole header`, m.scroll <= 0.5, m.scroll);
      check(`${on} each step is 36px wide or more, also on a small phone`, m.row.every((b) => b.w >= 36), m.row.map((b) => Math.round(b.w)));
      if (w === 1280 || [0, 6, 7].includes(i)) await shot(page, `${w}-step-${i + 1}-${IDS[i]}`);
      check(`${on} no sideways scroll, nothing past the edge`, m.pan <= 0 && !m.out.length, { pan: m.pan, out: m.out.slice(0, 5) });
      check(`${on} says where you are in words`, m.where === `Step ${i + 1} of 8`, m.where);
      check(`${on} all eight steps are on screen, 36px high or more`, m.row.length === 8 && m.row.every((b) => b.l >= -0.5 && b.r <= m.vw + 0.5 && b.h >= 36 && b.w >= 16), m.row.map((b) => [Math.round(b.l), Math.round(b.r), Math.round(b.h)]));
      check(`${on} each one's name or number fits in it`, m.row.every((b) => b.fits), m.row.filter((b) => !b.fits).map((b) => b.label));
      check(`${on} each point sits in the next one's dent, on one line, at one height`, m.row.every((b, n) => !n || (b.l < m.row[n - 1].r && b.l > m.row[n - 1].r - b.tip && Math.abs(b.t - m.row[0].t) < 1 && Math.abs(b.h - m.row[0].h) < 1)), m.row.map((b) => [b.l, b.r]));
      check(`${on} square corners, cut to the fold shape`, m.row.every((b) => b.radius === "0px" && /^polygon/.test(b.clip)), m.row[0]);
      check(`${on} both outside ends of the row point outward, like a button on its own`, /, 0(px|%)? 50%\)$/.test(m.row[0].clip) && m.row.every((b, n) => b.clip.includes("100% 50%") && (!n || !/, 0(px|%)? 50%\)$/.test(b.clip))), [m.row[0].clip, m.row[7].clip]);
      check(`${on} the step you're on is the widest, shows its name and is the current one`, m.row[i].name && m.row.every((b, n) => n === i ? b.here === "step" : b.here === null && b.w < m.row[i].w), m.row.map((b) => [Math.round(b.w), b.here]));
      check(`${on} what is still to come shows less than what is done`, w !== 1280 || i === 0 || i === 7 || m.row[i + 1].w < m.row[i - 1].w, m.row.map((b) => Math.round(b.w)));
      check(`${on} every button and field is 36px high or more`, !m.small.length, m.small);
      if (i) check(`${on} focus landed on the title, in view`, m.focus && m.title.t >= 0 && m.title.t < m.vh, m.title);
      if (IDS[i] === "mode") {
        // No pick yet: Next says what it waits for, and so does the step after it.
        for (const sel of ["#setupNext", '#setupSteps [data-step="background"]']) {
          await page.evaluate((s) => { document.getElementById("setupSays").textContent = ""; document.querySelector(s).click(); }, sel);
          await says(page, /Pick a mode first/);
        }
        const now = await page.evaluate(() => ({ at: window.BeeZillaSetup.at(), on: document.querySelectorAll('#setupBody [aria-checked="true"]').length,
          focus: document.activeElement.closest(".su-choice")?.dataset.mode, off: document.getElementById("setupNext").getAttribute("aria-disabled"), pan: document.documentElement.scrollWidth - innerWidth }));
        check(`${on} Next waits for a pick, with focus on the recommended one and nothing chosen`, now.at === "mode" && now.on === 0 && now.focus === "advocate" && now.off === "true" && now.pan <= 0 && !who.saved, now);
        const told = await inView(page, "Pick a mode first");
        check(`${on} why Next waits is said where the page lands, and to a screen reader`, told.seen && told.status, told);
        await shot(page, `${w}-pick-first`);
        if (SHOTS) await page.screenshot({ path: `${SHOTS}/${w}-pick-first-screen.png` });
        await page.locator('#setupBody [role="radio"]').nth(1).click();
        await says(page, /Your mode is Advocate/);
      }
      if (IDS[i] === "background") {
        for (const [n, words] of [[0, "won't look out for you between conversations"], [5, "Thank you."]]) {
          await page.locator('#setupBody [role="radio"]').nth(n).click();
          await says(page, new RegExp(n ? "Saved: 20%" : "Saved: 0%"));
          const told = await inView(page, words);
          check(`${on} ${n ? "the thanks at 20" : "the warning at 0"} is on screen, in the card that was pressed, and said to a screen reader`, told.seen && told.card === n && told.status, told);
          if (SHOTS) await page.screenshot({ path: `${SHOTS}/${w}-level-${n ? 20 : 0}-screen.png` });
        }
      }
      if (i < 7) await page.click("#setupNext");
    }
    check(`[${w}] no script error`, !page.bzErrors.length, page.bzErrors);
    await page.close();
  }

  // 2. The choices, a save that fails, and coming back.
  {
    const who = account();
    const page = await open(browser, 1280, 800, who, "/buzzy/setup#mode");
    await at(page, "mode");
    const radios = page.locator('#setupBody [role="radio"]');
    check("the address opens a step: three modes, none chosen", (await radios.count()) === 3 && (await page.locator('#setupBody [aria-checked="true"]').count()) === 0, await radios.count());
    const order = await radios.evaluateAll((rs) => rs.map((r) => r.closest(".su-choice").dataset.mode + (/Recommended/.test(r.textContent) ? "*" : "")));
    check("Advocate is recommended, in the middle", order.join() === "lockdown,advocate*,open", order);
    await radios.nth(2).click();
    await page.waitForSelector(".su-ask");
    await shot(page, "1280-open-asks");
    await page.click("#setupTitle");
    check("Open asks first; a press beside the question leaves it open and saves nothing", (await page.locator(".su-ask").count()) === 1 && !who.puts.some((p) => p[0] === "privacy"), who.puts);
    await page.locator(".su-ask button", { hasText: "Not now" }).click();
    await says(page, /Nothing is shared/);
    await radios.nth(2).click();
    await page.waitForSelector(".su-ask");
    await page.keyboard.press("Escape");
    await says(page, /Nothing is shared/);
    check("Esc answers no and stays on the step", (await page.locator(".su-ask").count()) === 0 && who.mode === "advocate" && (await page.evaluate(() => window.BeeZillaSetup.at())) === "mode", who);
    who.failing = true;
    await radios.nth(0).click();
    await says(page, /That didn't save/);
    check("a mode that didn't save is not shown as chosen", (await page.locator('#setupBody [aria-checked="true"]').count()) === 0 && who.mode === "advocate", who);
    await shot(page, "1280-not-saved");
    who.failing = false;
    await radios.nth(2).click();
    await page.locator(".su-ask button", { hasText: "Yes, share my boards" }).click();
    await says(page, /Your mode is Open/);
    check("Yes shares, with the yes sent along", who.mode === "open" && who.puts.at(-1)[1].confirm === true, who.puts.at(-1));
    await radios.nth(0).click();
    await says(page, /Your mode is Lockdown/);
    check("the whole browser knows the new mode", (await page.evaluate(() => window.bzPrivacy())) === "lockdown", await page.evaluate(() => window.bzPrivacy()));

    await page.click("#setupNext");
    await at(page, "background");
    check("six amounts, none chosen, none recommended; the note says nothing spends it", (await radios.count()) === 6 && (await page.locator('#setupBody [aria-checked="true"]').count()) === 0 && !/Recommended/.test(await page.textContent("#setupBody")) && /nothing spends it yet/.test(await page.textContent("#setupNote")), await page.textContent("#setupBody"));
    check("in Lockdown it says the plan is for background work to stay off", await page.getByText("stay off in Lockdown").isVisible(), "not shown");
    await radios.nth(0).click();
    await says(page, /Saved: 0%/);
    check("0 warns in words", await page.locator("#setupBody").getByText("won't look out for you between conversations").isVisible(), "not shown");
    await shot(page, "1280-zero");
    await radios.nth(5).click();
    await says(page, /Saved: 20%/);
    check("20 says thanks and the warning is gone", (await page.locator("#setupBody").getByText("Thank you.").isVisible()) && (await page.locator("#setupBody .su-strong:visible").count()) === 1, "words");

    await page.goto(origin + "/buzzy/options", { waitUntil: "load" });
    await page.goto(origin + "/buzzy/setup", { waitUntil: "load" });
    await ready(page);
    check("coming back returns to the saved step with the choice kept", (await page.evaluate(() => window.BeeZillaSetup.at())) === "background" && (await radios.nth(5).getAttribute("aria-checked")) === "true", who);
    await page.reload({ waitUntil: "load" });
    await ready(page);
    check("so does a reload", (await page.evaluate(() => window.BeeZillaSetup.at())) === "background", who.step);

    // Suggesting marks a choice and saves nothing.
    const before = who.puts.filter((p) => p[1].level !== undefined).length;
    await page.evaluate(() => window.BeeZillaSetup.suggest({ level: 7 }));
    await page.waitForSelector(".su-choice.is-tipped");
    check("a suggestion saves nothing until Use this", who.puts.filter((p) => p[1].level !== undefined).length === before && (await page.getByRole("button", { name: /^Use this ?: 7 percent, A regular look$/ }).isVisible()), who.puts.at(-1));

    // A page of its own: no website header, agents or gear over the steps, and a link from
    // another page loads it for real, on the step the link names.
    check("nothing of the website's bar, agents or corner is over the steps", await page.evaluate(() => !document.getElementById("bzHead") && !document.querySelector("#bzAgents") && !["bzGear", "privacyBtn", "bzNav"].some((id) => { const n = document.getElementById(id); return n && n.getClientRects().length; })), "something is");
    await page.goto(origin + "/buzzy/options", { waitUntil: "load" });
    await page.waitForFunction(() => !!window.BeeZillaShell);
    await page.evaluate(() => { const a = document.createElement("a"); a.href = "/buzzy/setup#mode"; a.id = "toSetup"; a.textContent = "What each mode does"; document.body.appendChild(a); a.click(); });
    await page.waitForFunction(() => location.pathname === "/buzzy/setup");
    await ready(page);
    check("a link to a step opens that step", (await page.evaluate(() => window.BeeZillaSetup.at())) === "mode", await page.evaluate(() => window.BeeZillaSetup.at()));
    check("no script error", !page.bzErrors.length, page.bzErrors);
    await page.close();
  }

  // 3. By keyboard alone, from the first step to Talk.
  for (const [w, h] of [[1280, 800], [390, 844]]) {
    const who = account();
    const page = await open(browser, w, h, who);
    const tabTo = async (what, test, most = 400) => {
      for (let n = 0; n < most; n++) {
        if (await page.evaluate(test)) return true;
        await page.keyboard.press("Tab");
      }
      check(`[${w}] the keyboard reaches ${what}`, false, await page.evaluate(() => document.activeElement && document.activeElement.outerHTML.slice(0, 120)));
      return false;
    };
    const onNext = () => document.activeElement && document.activeElement.id === "setupNext";
    let far = true;
    for (let i = 0; far && i < 7; i++) {
      if (IDS[i] === "mode") {
        far = await tabTo("the modes", () => document.activeElement && document.activeElement.getAttribute("role") === "radio");
        await page.keyboard.press("ArrowRight");
        await page.keyboard.press("Space");
        await says(page, /Your mode is Advocate/);
      }
      far = far && await tabTo(`Next on step ${i + 1}`, onNext);
      if (far) { await page.keyboard.press("Enter"); await at(page, IDS[i + 1]); }
    }
    if (far && await tabTo("Start with BeeZilla", onNext)) {
      await page.keyboard.press("Enter");
      await page.waitForFunction(() => location.pathname === "/buzzy/talk");
      check(`[${w}] by keyboard alone: from the first step, choosing a mode, to Talk`, who.finished && who.mode === "advocate" && who.saved, who);
    }
    await page.close();
  }

  // 4. High contrast: the steps still show as steps.
  {
    const page = await open(browser, 390, 844, account());
    await page.emulateMedia({ forcedColors: "active", reducedMotion: "reduce" });
    const m = await look(page);
    await shot(page, "390-high-contrast");
    check("[high contrast] eight steps, the current one marked", m.row.length === 8 && m.row.filter((b) => b.here === "step").length === 1 && m.pan <= 0, m.row.length);
    await page.close();
  }
  // The other colour scheme too, and from the last step, where seven of the eight are done.
  for (const colorScheme of ["light", "dark"]) for (const from of ["#ai", "#background"]) {
    const who = account(); who.saved = true;
    const page = await open(browser, 1366, 860, who, "/buzzy/setup" + from);
    await page.emulateMedia({ forcedColors: "active", colorScheme, reducedMotion: "reduce" });
    const worst = await page.evaluate(() => {
      const rgb = (c) => (c.match(/[\d.]+/g) || []).slice(0, 3).map((v) => v / 255);
      const lum = (c) => { const [r, g, b] = rgb(c).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
      return [...document.querySelectorAll("#setupSteps > .fold-item")].map((b) => {
        const [a, z] = [lum(getComputedStyle(b).color), lum(getComputedStyle(b, "::before").backgroundColor)].sort((x, y) => y - x);
        return [b.getAttribute("aria-label"), Math.round((a + 0.05) / (z + 0.05) * 10) / 10];
      }).sort((x, y) => x[1] - y[1])[0];
    });
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/forced-${colorScheme}-${from.slice(1)}.png` });
    check(`[high contrast, ${colorScheme}] ${from}: every step can be read`, worst[1] >= 4.5, worst);
    await page.close();
  }

  // 5. The browser's own text size at 200%: no step's name loses a letter.
  for (const [w, h] of [[1366, 860], [390, 844]]) {
    const who = account(); who.saved = true;
    const page = await open(browser, w, h, who);
    await page.addStyleTag({ content: "html { font-size: 200% !important; }" });
    for (const id of IDS) {
      await page.evaluate((x) => window.BeeZillaSetup.go(x), id);
      await at(page, id);
      const m = await look(page);
      check(`[${w}, text at 200%] ${id}: names whole, no sideways scroll`, m.row.every((b) => b.fits && b.r <= m.vw + 0.5) && m.pan <= 0, [m.pan, m.row.filter((b) => !b.fits).map((b) => b.label)]);
      if (id === "background") await shot(page, `${w}-text200-background`);
    }
    await page.close();
  }
} finally {
  await browser.close();
}
console.log(failures ? `\n${failures} failed` : "\nsetup: all checks passed");
process.exit(failures ? 1 : 0);
