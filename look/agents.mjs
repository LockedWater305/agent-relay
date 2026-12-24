// node agents.mjs <outdir> : whose work it is, in History and in the Library, on a wide screen and a phone
import { openBrowser, closeBrowser, shots, openTalk, errors, person, conversation, ORIGIN } from "./harness.mjs";
const [OUT] = process.argv.slice(2); const b = await openBrowser(); const shot = shots(OUT);
const sam = await person(b, "Sam Owner"); await openTalk(sam.page); await sam.page.waitForTimeout(1500);
const list = (await sam.api("GET", "/api/buzzy/agents")).json; const agents = (list && (list.agents || list.items)) || []; const monkey = agents.find((a) => /monkey/i.test(a.name || ""));
console.log("agents", JSON.stringify(agents.map((a) => [a.id, a.name])).slice(0, 300));
await conversation(sam, "Letter to the landlord");
const r = await sam.api("POST", "/api/buzzy/sessions", { title: "Code for a website", fresh: true, agentId: monkey && monkey.id }); console.log("with the agent", r.status, JSON.stringify(r.json).slice(0, 200));
const doc = (id, title, type, agent) => ({ id, type, status: "draft", title, content: "# " + title + "\n\nThree short lines\n\nof real words\n\nto look at.", updated_at: new Date().toISOString(), agent_id: agent });
const docs = [doc("d1", "Letter to the landlord", "letter", null), doc("d2", "A website for the bakery", "report", monkey && monkey.id), doc("d3", "Bakery business plan", "business_plan", null)];
for (const [dev, o] of [["desk", {}], ["phone", { viewport: { width: 390, height: 844 }, touch: true, dpr: 2 }]]) {
  const p = await person(b, "Sam Owner", { ...o, cookie: sam.cookie });
  await p.context.route(/\/api\/buzzy\/documents(\?|$)/, (q) => q.fulfill({ json: { documents: docs } }));
  await openTalk(p.page); await p.page.locator('[data-tab="history"]').first().click(); await p.page.waitForTimeout(1500); await shot(p.page, dev + "-history");
  await openTalk(p.page); await p.page.locator('[data-tab="library"]').first().click(); await p.page.waitForTimeout(1500); await shot(p.page, dev + "-library-tab", { fullPage: true });
  await p.page.goto(ORIGIN + "/buzzy/library"); await p.page.waitForTimeout(2200); await shot(p.page, dev + "-library", { fullPage: true });
}
console.log("errors", errors.slice(0, 5)); closeBrowser(); process.exit(0);
