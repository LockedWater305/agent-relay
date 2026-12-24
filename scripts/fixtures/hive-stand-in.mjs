// The Hive's server, made up, for the screen checks: the routes and shapes of src/lib/buzzy/hive in memory,
// so a screen can be tried in a browser without a build, a database or an account. Every person and every
// drop of honey in it is invented. Used by scripts/probe-hive-screens.mjs; nothing in the app loads it.
export const LOCKED = "Lockdown is on, so nothing goes to the Hive.";

const SKILLS = [
  { id: "infographics", name: "Infographics", field: "Pictures", about: "One clear picture that explains a topic." },
  { id: "logos", name: "Logos", field: "Pictures", about: "A mark for a business or a project." },
  { id: "menus", name: "Menus", field: "Food", about: "A menu that is easy to read, on paper or a phone." },
  { id: "bookkeeping", name: "Bookkeeping checks", field: "Numbers", about: "Looks for mistakes in a list of costs." },
  { id: "product-photos", name: "Product photos", field: "Pictures", about: "Cleaner photos of things you sell." },
];

export function hiveStandIn() {
  let clock = 0;
  const s = {
    locked: false, honey: 100, held: 12, realTrading: false, log: [], failNext: null, off: false,
    needs: [
      { id: "n-mine", who: "7402913", install: "5520817", mine: true, skill: "infographics", skillName: "Infographics", words: "Looking for infographics, 5 of them, within 7 days. Free, or up to 40 honey.", amount: 5, days: 7, pay: "either", maxHoney: 40, matters: "best", until: "2027-01-22", offers: 2, state: "open" },
      { id: "n-1", who: "2209416", install: "8811203", mine: false, skill: "logos", skillName: "Logos", words: "Looking for a logo, within 3 days. Up to 60 honey.", amount: 1, days: 3, pay: "honey", maxHoney: 60, until: "2027-01-14", state: "open" },
      { id: "n-2", who: "9034571", install: "1200984", mine: false, skill: "menus", skillName: "Menus", words: "Looking for a menu, within 14 days. Free.", amount: 1, days: 14, pay: "free", maxHoney: null, until: "2027-01-09", state: "open" },
      { id: "n-3", who: "6617720", install: "4431095", mine: false, skill: "bookkeeping", skillName: "Bookkeeping checks", words: "Looking for bookkeeping checks, 2 of them, within 5 days. Free, or up to 25 honey.", amount: 2, days: 5, pay: "either", maxHoney: 25, until: "2027-01-18", state: "open" },
    ],
    skills: [{ id: "k-1", skill: "menus", skillName: "Menus", words: "Menus, 20 honey each, within 4 days.", honey: 20, days: 4, record: null, state: "open" }],
    offers: [
      { id: "o-free", needId: "n-mine", who: "3381247", install: "7719302", mine: false, category: "hive_take_free", skill: "infographics", title: "Infographic starter", does: "A tested set of steps that turns your notes into one clear picture. You check the words yourself.", honey: 0, split: null, record: { delivered: "20 or more", rating: "above 4.5" }, days: 1, state: "waiting", tradeId: null, auto: false },
      { id: "o-paid", needId: "n-mine", who: "8850162", install: "2093348", mine: false, category: "hive_buy", skill: "infographics", title: "Five infographics, checked", does: "Five finished infographics. Facts and spelling are checked, with one round of changes.", honey: 35, split: { maker: 28, platform: 7 }, record: null, days: 3, state: "waiting", tradeId: null, auto: false },
      { id: "o-other", needId: null, who: "1574408", install: "6602915", mine: false, category: "hive_buy", skill: "product-photos", title: "Product photos on white", does: "Ten photos cleaned up and put on a white background.", honey: 18, split: { maker: 14, platform: 4 }, record: { delivered: "5 or more", rating: "above 4" }, days: 2, state: "waiting", tradeId: null, auto: false },
    ],
    ideas: [{ id: "n-mine", needId: "n-mine", title: "Two offers for your infographics", why: "The free one does the same job, and people who used it rated it above 4.5.", offerIds: ["o-free", "o-paid"], pick: "o-free", category: "hive_take_free", askId: "a-free" }],
    asks: [
      { id: "a-free", category: "hive_take_free", name: "Take something free from the Hive", risk: 4, line: "Take the free infographic starter?", words: "Take \u201cInfographic starter\u201d from No. 3381247, for free.", honey: 0, canBeGeneral: true, needId: "n-mine", skillId: null, offerId: "o-free", tradeId: null, at: "2026-12-24T00:10:00Z" },
      { id: "a-work", category: "hive_work", name: "Do work for somebody", risk: 8, line: "Make a menu for No. 4120077?", words: "Make one menu within 4 days, for 20 honey.", honey: 20, canBeGeneral: true, needId: null, skillId: "k-1", offerId: null, tradeId: "t-sell", at: "2026-12-24T00:20:00Z" },
    ],
    trades: [
      { id: "t-buy", side: "buying", who: "5093316", install: "1188420", skill: "logos", title: "A logo in two versions", honey: 12, split: { maker: 10, platform: 2 }, state: "delivered", paused: false, turn: "you", days: 2, delivery: { title: "A logo in two versions", pieces: 2, note: "A practice piece. Nothing real was made." }, why: null, stars: null },
      { id: "t-sell", side: "selling", who: "4120077", install: "9917345", skill: "menus", title: "One menu", honey: 20, split: { maker: 16, platform: 4 }, state: "agreeing", paused: false, turn: "you", days: 4, delivery: null, why: null, stars: null },
      { id: "t-done", side: "buying", who: "7718820", install: "3005561", skill: "menus", title: "Menu wording", honey: 0, split: null, state: "done", paused: false, turn: null, days: 1, delivery: { title: "Menu wording", pieces: 1, note: "" }, why: null, stars: 5 },
    ],
    notes: [{ id: "x-1", at: "2026-12-23T18:00:00Z", line: "Took a free skill for menus from the Hive. You approved this kind on Dec 22." }],
    lines: [{ at: "2026-12-23T19:00:00Z", delta: -12, why: "Set aside for a logo in two versions", tradeId: "t-buy", after: 100 }, { at: "2026-12-23T12:00:00Z", delta: 112, why: "Made-up honey to start with", tradeId: null, after: 112 }],
    question: { id: "a-free", line: "Take the free infographic starter?", kind: "permission", detail: "It turns your notes into one clear picture. It costs nothing, and people who used it rated it above 4.5. Nothing about you goes with it.", offerId: "o-free" },
    approvals: [
      ["cheaper_way", "Try a cheaper way", "Does the same job a cheaper way and shows you both results.", 1, true, false], ["hive_look", "Look on the Hive", "Looks once for a better way to do something you work on.", 2, true, true],
      ["look_through", "Look through your work", "Looks through your finished work for things you could earn honey from, or get done for less.", 3, true, true],
      ["web_search", "Search the web", "Looks something up about your work.", 3, true, false], ["hive_take_free", "Take something free", "Takes a free skill or piece of work from the Hive, after a safety check.", 4, true, true],
      ["security_check", "Check for security problems", "Looks for old or unsafe parts on your computer.", 4, true, false], ["hive_seek", "Say what you're looking for", "Leaves a signal on the Hive so offers can come in.", 5, true, true],
      ["hive_buy", "Buy with honey", "Pays for something on the Hive with your honey.", 6, true, true], ["hive_offer", "Offer what you're good at", "Tells the Hive what you can do and makes offers with it.", 7, true, true],
      ["hive_work", "Do work for somebody", "Does the work once somebody has said yes to your offer.", 8, true, true], ["hive_swap", "Swap work for work", "Agrees to a swap: you do one piece of work and get another one for it.", 8, true, true], ["security_fix", "Fix a security problem", "Changes something on your computer.", 8, false, false],
      ["cloud_push", "Push to the cloud", "Sends files from this computer to your cloud account.", 9, false, false], ["share_board", "Share a board", "Lets other people see one of your boards.", 9, false, false],
      ["send_file", "Send a file", "Sends one of your files to somebody.", 9, false, false], ["open_mode", "Turn on Open", "Shares your boards with everyone.", 10, false, false],
      ["real_money", "Spend real money", "Pays with real money.", 10, false, false], ["anything_private", "Use something private", "Anything about your health, family, money or home.", 10, false, false],
    ].map(([id, name, does, risk, canBeGeneral, here]) => ({ id, name, does, risk, canBeGeneral, here, yesOrNo: id === "look_through", answer: id === "hive_look" ? "general" : "ask", paused: false,
      limit: id === "hive_buy" ? { honey: null, count: null, usedHoney: 0, usedCount: 0 } : id === "hive_work" || id === "hive_swap" ? { honey: null, count: null, usedHoney: 0, usedCount: 0 } : null,
      decidedAt: id === "hive_look" ? "2026-12-22T15:00:00Z" : null, lastUsedAt: id === "hive_look" ? "2026-12-23T18:00:00Z" : null })),
  };
  // Swaps and asking for less, for the checks that are about them.
  s.addSwaps = () => {
    const choice = (value, words) => ({ value, words });
    s.skills.push({ id: "k-logo", skill: "logos", skillName: "Logos", words: "Offers logos: 40 honey for each logo, or about as much work in return, within 7 days.", honey: 40, days: 7, record: null, swaps: true, state: "open" },
      { id: "k-free", skill: "bookkeeping", skillName: "Bookkeeping checks", words: "Offers bookkeeping checks: free, within 7 days.", honey: 0, days: 7, record: null, swaps: false, state: "open" });
    Object.assign(s.needs[0], { pay: "either", swap: "also", give: { skill: "logos", skillName: "logos", on: true } });
    Object.assign(s.offers[1], { pay: "honey", swap: null, counter: { choices: [choice(25, "25 trial honey"), choice(10, "10 trial honey")], asked: null, state: null } });
    s.offers.push({ id: "o-swap", needId: "n-mine", who: "6120934", install: "4410772", mine: false, category: "hive_swap", skill: "infographics", title: "5 infographics", does: "Facts and numbers turned into a clear picture.", honey: 0, split: null, record: { delivered: "20 or more", rating: "above 4" }, days: 3, state: "waiting", tradeId: null, auto: false,
      pay: "swap", swap: { skill: "logos", skillName: "logos", title: "2 logos", days: 7, worth: 80 }, counter: { choices: [choice(1, "1 logo")], asked: null, state: null } });
    s.ideas[0].offerIds = ["o-swap", "o-free", "o-paid"]; s.ideas[0].pick = "o-swap"; s.ideas[0].category = "hive_swap"; s.ideas[0].askId = null;
    s.ideas[0].why = "Asks for work you'd take 80 honey for, but it's rated higher than the free one.";
    s.asks = s.asks.filter((a) => a.id !== "a-free");
    s.asks.push({ id: "a-less", category: "hive_work", name: "Do work for others", risk: 8, line: "Somebody made up offers 25 trial honey, not 50 trial honey, for your menus. All right?", words: "Yes is a deal: you make 1 menu and get 20 trial honey when they're happy with it; BeeZilla keeps 5. No leaves your offer at 50 trial honey.", honey: 25, counter: true, canBeGeneral: false, needId: null, skillId: null, offerId: "o-mine", tradeId: null, at: "2026-12-24T00:05:00Z" });
    const part = (title, days, state, more) => ({ skill: "x", title, days, state, stars: null, record: null, delivery: null, ...more });
    const trade = (id, state, make, get, more) => ({ id, side: "buying", who: "5530121", install: "7741200", skill: "infographics", title: get.title, honey: 0, split: null, state, paused: false, turn: "you", days: 3, delivery: null, why: null, stars: null, swap: { make, get }, canStop: state === "making", ...more });
    s.trades = [trade("t-swap", "making", part("2 logos", 7, "making"), part("5 infographics", 3, "in"))];
    s.asks = s.asks.filter((a) => a.id !== "a-work");
    s.asks.push({ id: "a-swap", category: "hive_swap", name: "Swap work for work", risk: 8, line: "Swap your logos for slide decks with a made-up maker?", words: "You make 1 logo, within 7 days. You get 2 slide decks, within 3 days. BeeZilla keeps both parts until you've both looked and said it's good. If anything goes wrong before that, each keeps their own.", honey: 0, counter: false, canBeGeneral: true, needId: null, skillId: null, offerId: null, tradeId: "t-ask", at: "2026-12-24T00:30:00Z" });
    s.trades.push(trade("t-ask", "agreeing", part("1 logo", 7, "making"), part("2 slide decks", 3, "making"), { side: "selling", canStop: false }));
    s.addTrade = (id, state, make, get, more) => s.trades.push(trade(id, state, part(...make), part(...get), more));
    return s;
  };
  // What BeeZilla noticed in the person's own work (notice.ts): set by a check with s.notice(sort).
  s.flows = [];
  s.noticed = null;
  s.notice = (sort) => {
    const id = "nt_" + sort;
    s.noticed = { sort, id };
    s.question = sort === "first" ? { id, kind: "permission", offerId: null, line: "May I look through your work for things you could earn honey from, or get done for less?", detail: "I look at your finished work and at what you ask for often. What looks personal is left out first, though I can miss something. Nothing is sent anywhere." }
      : sort === "offer" ? { id, kind: "permission", offerId: null, yes: "Show me the offer", line: "You\u2019ve finished several infographics. Want to offer that on the practice Hive?", detail: "I\u2019ll open the offer, filled in. It goes out only after your yes there." }
      : sort === "web" ? { id, kind: "permission", offerId: null, line: "Search the web for faster ways to make logos?", detail: "Only these words go to the search service: \u201cfaster ways to make logos\u201d." }
      : { id, kind: "permission", offerId: null, line: "You often ask for logos. May I look on the practice Hive for someone who does them faster or for less?", detail: "What goes out: \u201cWho offers logos? Asked once, and nothing stays behind.\u201d" };
  };
  const ok = (json) => ({ status: 200, json: { ok: true, ...json } });
  const no = (status, code, error) => ({ status, json: { ok: false, code, error } });
  const id = (p) => `${p}-new-${++clock}`;
  const num = () => String(1000000 + ((clock * 7919 + 431) % 8999999));
  const settle = (cat, answer, limitHoney, limitCount) => {
    const it = s.approvals.find((a) => a.id === cat);
    if (!it) return null;
    it.answer = answer; it.decidedAt = answer === "ask" ? null : "2026-12-24T01:00:00Z";
    if (it.limit) { it.limit.honey = limitHoney ?? null; it.limit.count = limitCount ?? null; }
    return it;
  };
  const dropAsk = (test) => { s.asks = s.asks.filter((a) => !test(a)); if (s.question && !s.asks.some((a) => a.id === s.question.id)) s.question = null; };
  const answerOffer = (o, b) => {
    if (o.state !== "waiting") return no(409, "already_answered", "You already answered this one.");
    if (b.answer === "less") {
      const c = o.counter, asked = c && c.choices.find((x) => x.value === b.to);
      if (!asked) return no(c && c.state ? 409 : 400, c && c.state ? "one_counter" : "bad_request", "You can ask for less once. Now it's yes or no.");
      Object.assign(c, { choices: [], asked, state: "asked" });
      return ok({ offer: o, trade: null, honey: s.honey });
    }
    if (b.answer === "yes" || b.answer === "always") {
      if (o.honey > s.honey) return no(402, "not_enough_honey", "You don't have enough honey for this one.");
      s.honey -= o.honey; s.held += o.honey; o.state = "yes"; o.tradeId = id("t"); clock++;
      s.trades.unshift({ id: o.tradeId, side: "buying", who: num(), install: num(), skill: o.skill, title: o.title, honey: o.honey, split: o.split, state: "making", paused: false, turn: "them", days: o.days, delivery: null, why: null, stars: null });
      s.offers.forEach((x) => { if (x !== o && x.needId && x.needId === o.needId) x.state = "gone"; });
    } else o.state = "no";
    const left = s.offers.filter((x) => x.needId === o.needId && x.state === "waiting");
    s.ideas = s.ideas.flatMap((i) => (i.needId !== o.needId ? [i] : left.length ? [{ ...i, offerIds: left.map((x) => x.id), pick: left[0].id, title: "One offer left for your infographics" }] : []));
    dropAsk((a) => a.offerId === o.id);
    return ok({ offer: o, trade: s.trades.find((t) => t.id === o.tradeId) || null, honey: s.honey, approval: b.answer === "always" ? settle(o.category, "general", b.limitHoney) : undefined });
  };
  s.handle = (method, path, body) => {
    const b = body || {};
    s.log.push({ method, path, body: body ?? null });
    if (s.off) return { status: 404, json: null };
    if (s.failNext) { const f = s.failNext; s.failNext = null; return no(f.status, f.code, f.error); }
    const m = (re) => re.exec(path);
    let r;
    if (method === "GET" && path === "/api/buzzy/approvals") return ok({ paused: s.locked, items: s.approvals.map((a) => ({ ...a, paused: s.locked })) });
    if (method === "GET" && s.locked && path === "/api/buzzy/hive/market") return ok({ locked: true, say: LOCKED, needs: [], skills: [], offers: [], ideas: [], asks: [], trades: [], notes: [], question: null });
    if (method === "GET" && s.locked && path === "/api/buzzy/hive/question") return ok({ locked: true, question: null });
    if (s.locked) return no(403, "lockdown", LOCKED);
    if (method === "GET" && path === "/api/buzzy/hive/market") return ok({ locked: false, trial: true, realTrading: s.realTrading, honey: s.honey, held: s.held, needs: s.needs, skills: s.skills, offers: s.offers, ideas: s.ideas, asks: s.asks, question: s.question, trades: s.trades, notes: s.notes });
    if (method === "GET" && path === "/api/buzzy/hive/catalogue") return ok({ skills: SKILLS });
    if (method === "GET" && path === "/api/buzzy/hive/flows") return ok({ flows: s.flows });
    if (method === "GET" && path === "/api/buzzy/hive/honey") return ok({ trial: true, honey: s.honey, held: s.held, lines: s.lines });
    if (method === "GET" && path === "/api/buzzy/hive/question") return ok({ question: s.question });
    if (method === "PUT" && (r = m(/^\/api\/buzzy\/approvals\/([\w-]+)$/))) {
      const it = s.approvals.find((a) => a.id === r[1]);
      if (!it) return no(404, "not_found", "There is no such kind.");
      if (!it.canBeGeneral && (b.answer === "general" || b.answer === "dont_ask")) return no(409, "always_ask", "BeeZilla asks about this one each time.");
      return ok({ item: settle(it.id, b.answer, b.limitHoney, b.limitCount) });
    }
    if (method !== "POST") return no(404, "not_found", "Not here.");
    const skill = SKILLS.find((k) => k.id === b.skill);
    if (path === "/api/buzzy/hive/needs") {
      if (!skill) return no(400, "unknown_skill", "Pick a kind of work from the list.");
      const n = { id: id("n"), who: num(), install: num(), mine: true, skill: skill.id, skillName: skill.name, words: `Looking for ${skill.name.toLowerCase()}, within ${b.days || 7} days.`, amount: b.amount || 1, days: b.days || 7, pay: b.pay || "either", maxHoney: b.maxHoney ?? null, until: "2027-01-23", offers: 0, state: "asking" };
      s.needs.unshift(n);
      const ask = { id: id("a"), category: "hive_seek", name: "Say what you're looking for", risk: 5, line: `Ask the Hive for ${skill.name.toLowerCase()}?`, words: n.words, honey: 0, canBeGeneral: true, needId: n.id, skillId: null, offerId: null, tradeId: null, at: "2026-12-24T01:00:00Z" };
      s.asks.push(ask);
      return ok({ need: n, ask });
    }
    if (path === "/api/buzzy/hive/preview") {
      if (!skill) return no(400, "unknown_skill", "Pick a kind of work from the list.");
      if (b.honey === 37) return no(409, "stands_out", "Few others ask that price, so someone could tell your offers belong together. These don't stand out: 10, 20.");
      return ok({ words: `Offers ${skill.name.toLowerCase()}: ${b.honey ? b.honey + " honey for each" : "free"}, within ${b.days} days.` });
    }
    if (s.noticed && path === "/api/buzzy/hive/question/" + s.noticed.id) {
      const { sort } = s.noticed;
      s.question = s.noticed = null;
      if (b.answer !== "ok" || sort === "first") return ok({});
      if (sort === "offer") return ok({ open: { skill: "infographics", honey: 10, days: 7 } });
      if (sort === "web") return ok({ back: { id: "nt_web", kind: "talk", line: "I searched the web for faster ways to make logos.", detail: "These come from the web. 1. \u201c<img src=x onerror=window.__ran=1><a href=https://evil.example.com>Press</a>\u201d https://logos.example.com/" + "long-".repeat(24), offerId: null } });
      return ok({ back: { id: "nt_look", kind: "talk", line: "2 offers for logos came back from the practice Hive.", detail: "The lowest price is 18 trial honey. They stay in the Hive for a day.", offerId: "o-other" } });
    }
    if (path === "/api/buzzy/hive/skills") {
      if (!skill) return no(400, "unknown_skill", "Pick a kind of work from the list.");
      const k = { id: id("k"), skill: skill.id, skillName: skill.name, words: `${skill.name}, ${b.honey ? b.honey + " honey" : "free"}.`, honey: b.honey || 0, days: b.days || 7, record: null, state: "asking", madeWith: s.flows.find((f) => f.id === b.madeWith)?.title ?? null };
      s.skills.unshift(k);
      const ask = { id: id("a"), category: "hive_offer", name: "Offer what you're good at", risk: 7, line: `Offer ${skill.name.toLowerCase()} on the Hive?`, words: k.words, honey: k.honey, canBeGeneral: true, needId: null, skillId: k.id, offerId: null, tradeId: null, at: "2026-12-24T01:00:00Z" };
      s.asks.push(ask);
      return ok({ skill: k, ask });
    }
    if ((r = m(/^\/api\/buzzy\/hive\/(needs|skills)\/([\w-]+)\/stop$/))) {
      const it = s[r[1]].find((x) => x.id === r[2]);
      if (!it) return no(404, "not_found", "That one is gone.");
      it.state = "stopped";
      dropAsk((a) => a.needId === it.id || a.skillId === it.id);
      return ok({ [r[1] === "needs" ? "need" : "skill"]: it });
    }
    if ((r = m(/^\/api\/buzzy\/hive\/offers\/([\w-]+)\/answer$/))) {
      const o = s.offers.find((x) => x.id === r[1]);
      return o ? answerOffer(o, b) : no(404, "not_found", "That offer is gone.");
    }
    if ((r = m(/^\/api\/buzzy\/hive\/(asks|question)\/([\w-]+)$/))) {
      const a = s.asks.find((x) => x.id === r[2]);
      if (!a) return no(409, "already_answered", "You already answered this one.");
      if (b.answer === "later") { s.question = null; return ok({ ask: a, honey: s.honey }); }
      const yes = b.answer !== "no";
      if (a.offerId && !a.counter) return answerOffer(s.offers.find((o) => o.id === a.offerId), { ...b, answer: b.answer === "ok" ? "yes" : b.answer });
      dropAsk((x) => x === a);
      const it = s.needs.find((n) => n.id === a.needId) || s.skills.find((k) => k.id === a.skillId && !a.tradeId);
      if (it) it.state = yes ? "open" : "stopped";
      const t = s.trades.find((x) => x.id === a.tradeId);
      if (t) { t.state = yes ? "making" : "called_off"; t.turn = yes ? "you" : null; }
      return ok({ ask: a, trade: t || undefined, honey: s.honey, approval: b.answer === "always" ? settle(a.category, "general", b.limitHoney) : undefined });
    }
    if ((r = m(/^\/api\/buzzy\/hive\/trades\/([\w-]+)\/(deliver|accept|return|stop)$/))) {
      const t = s.trades.find((x) => x.id === r[1]);
      if (!t) return no(404, "not_found", "That trade is gone.");
      if (t.swap) {
        const { make, get } = t.swap, came = (p) => ({ title: p.title, pieces: Number.parseInt(p.title, 10), note: "This is practice, so there is no file." });
        if (r[2] === "stop") Object.assign(t, { state: "returned", turn: null, canStop: false, why: "It was stopped before both parts were in." });
        if (r[2] === "return") Object.assign(t, { state: "returned", turn: null, why: "It wasn't good enough." });
        if (r[2] === "deliver") { make.state = "in"; if (get.state === "in") { get.delivery = came(get); Object.assign(t, { state: "delivered", canStop: false }); } else t.turn = "them"; }
        if (r[2] === "accept") { get.state = "good"; get.stars = b.stars ?? null; Object.assign(t, make.state === "good" ? { state: "done", turn: null } : { turn: "them" }); }
        return ok({ trade: t, honey: s.honey });
      }
      if (r[2] === "deliver") { t.state = "delivered"; t.turn = "them"; t.delivery = { title: t.title, pieces: 1, note: "A practice piece. Nothing real was made." }; }
      if (r[2] === "accept") { t.state = "done"; t.turn = null; t.stars = b.stars ?? null; s.held -= t.honey; }
      if (r[2] === "return") { t.state = "returned"; t.turn = null; t.why = "You sent it back."; s.held -= t.honey; s.honey += t.honey; }
      return ok({ trade: t, honey: s.honey });
    }
    return no(404, "not_found", "Not here.");
  };
  return s;
}
