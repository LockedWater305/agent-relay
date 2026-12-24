// The Hive's screens in a real browser: offers and answers, trades, swaps, the approvals page and the bar in
// which BeeZilla asks something, also about what she noticed in the person's own work. Serves the pages from
// this checkout with a stubbed account and a made-up Hive (scripts/fixtures), so no build, server, sign-in or
// model is needed.
//
// usage: node scripts/probe-hive-screens.mjs [offers|trades|swaps|approvals|ask-bar|notice …]
//   SHOTS=<folder>   keep pictures of each screen
import { createRequire } from "node:module";
import { checker } from "./fixtures/hive-page.mjs";

const { chromium } = createRequire(import.meta.url)("playwright");
const ALL = ["offers", "trades", "swaps", "approvals", "ask-bar", "notice"];
const asked = process.argv.slice(2).filter((a) => ALL.includes(a));
const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN || undefined, args: ["--no-sandbox"] });
const c = checker();
try {
  // Side by side: each opens pages of its own, with a Hive of its own.
  await Promise.all((asked.length ? asked : ALL).map(async (name) => {
    const { run } = await import(`./probes/hive/${name}.mjs`);
    await run(browser, (what, cond, detail) => c.check(`${name}: ${what}`, cond, detail)).catch((e) => c.check(`${name}: ran to its end`, false, String((e && e.stack) || e)));
  }));
} finally { await browser.close(); }
console.log(c.failures ? `hive-screens: ${c.failures} failed` : "hive-screens: all passed");
process.exit(c.failures ? 1 : 0);
