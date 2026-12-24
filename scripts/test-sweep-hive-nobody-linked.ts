/**
 * Nothing another install sees in a Hive ties two needs, offers or trades of one person together, or
 * says anything private about them (src/lib/buzzy/hive/). The test plays the other side: it collects
 * what hiveRoute() answers to OTHER people, on a real database, and tries to work out who is who.
 *
 *   - every answer anybody got: no account, install, Hive or skill post of somebody else, no exact
 *     record, no most-they'd-pay, no moment finer than a day;
 *   - every need, offer and side of a trade has numbers of its own, and neither numbers, ids nor the
 *     order of a list say what came first;
 *   - a detective who sees every offer to everybody, and is told who made last month's, can't pair up
 *     this month's; the same for needs. Given exact terms or one number that stays the same, it can;
 *   - a swap has to tell one maker which skill is given in return; that maker, with every public
 *     offer in hand, can't tell whose it is any better than by picking between look-alikes;
 *   - Lockdown shows the other side of an agreed trade "paused" and nothing else;
 *   - in a practice Hive of made-up installs the person's own offers are blended too.
 *
 * What counts as too good for the detective: everything shown is shown by at least ALIKE_MIN (5)
 * installs, so whoever picks between look-alikes is right one time in five at best, and that is what
 * its 200 surest pairs should come to in the smallest groups. LUCK is on top of that: 200 guesses at
 * 20% spread by 2.8 points, so 10 points are more than three and a half times that.
 * A rating of "3 or below" is shown even when it stands out (blend.ts says why), so those offers are
 * counted apart and only printed.
 *
 * Not shown here: somebody who runs several installs inside one group, how long an answer takes, and
 * a number made from another by a secret formula, which looks just like a random one.
 *
 * "OPEN" lines are ways to tie things together that work today. They don't fail the run; once one is
 * closed, change its open() to ok().
 *
 * Set-up is seeded. Numbers, ids and choices in src are really random, so limits on those are at five
 * standard deviations or more.
 * Run: npx tsx scripts/test-sweep-hive-nobody-linked.ts   (run by run-sweep-tests.mjs)
 */
import { PGlite } from "@electric-sql/pglite";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { blend, trackRecord, type Terms } from "../src/lib/buzzy/hive/blend";
import { CATALOGUE } from "../src/lib/buzzy/hive/catalogue";
import { madeUpCrowd } from "../src/lib/buzzy/hive/madeUp";
import { freshId, oneTimeNumber } from "../src/lib/buzzy/hive/numbers";
import { hiveRoute } from "../src/lib/buzzy/hive/route";
import { swapFor } from "../src/lib/buzzy/hive/swap";
import { ALIKE_MIN, AMOUNTS, CROWD_MIN, DAYS, HONEY_STEPS, SAME_KIND_A_MONTH, hiveOf } from "../src/lib/buzzy/hive/settings";
import type { HiveOptions } from "../src/lib/buzzy/hive/store";
import type { Market, NeedView, OfferView, TradeView } from "../src/lib/buzzy/hive/types";
import { TRADE_WHY } from "../src/lib/buzzy/hive/words";
import { setMode } from "../src/lib/buzzy/openBoards";
import type { Sql } from "../src/lib/db";

let pass = 0;
let fail = 0;
let still = 0;
const ok = async (name: string, fn: () => Promise<void> | void) => {
  try { await fn(); pass++; console.log(`  ok   ${name}`); }
  catch (e) { fail++; console.log(`  FAIL ${name}: ${(e as Error).stack?.split("\n").slice(0, 4).join("\n         ")}`); }
};
/** Something that should hold and doesn't yet. */
const open = async (name: string, fn: () => Promise<void>) => {
  try { await fn(); pass++; console.log(`  ok   ${name} (was open: make it an ok() now)`); }
  catch (e) {
    if (!(e instanceof assert.AssertionError)) { fail++; console.log(`  FAIL ${name}: ${(e as Error).stack}`); return; }
    still++; console.log(`  OPEN ${name}\n         ${e.message.split("\n")[0]}`);
  }
};

const db = new PGlite();
const dir = join(process.cwd(), "migrations");
for (const f of readdirSync(dir).filter((n) => n.endsWith(".sql")).sort()) {
  try { await db.exec(readFileSync(join(dir, f), "utf8")); }
  catch (e) { console.error(`migration ${f} failed: ${(e as Error).message}`); process.exit(1); }
}
type Row = Record<string, any>;
const run = async (text: string, params: unknown[] = []): Promise<Row[]> => (await db.query(text, params)).rows as Row[];
const sql = ((strings: TemplateStringsArray, ...values: unknown[]) => {
  let text = "";
  strings.forEach((s, i) => { text += s + (i < values.length ? "$" + (i + 1) : ""); });
  return run(text, values);
}) as unknown as Sql;
(sql as unknown as { query: unknown }).query = (text: string, params?: unknown[]) => run(text, params ?? []);

/** Seeded numbers from 0 to 1 (mulberry32). */
function seeded(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const r = seeded(20261224);
const upTo = (n: number): number => Math.floor(r() * n);
const pick = <T>(list: readonly T[]): T => list[upTo(list.length)]!;
const times = <T>(n: number, make: (i: number) => T): T[] => Array.from({ length: n }, (_, i) => make(i));
const percent = (n: number): string => `${(n * 100).toFixed(1)}%`;
const KINDS = CATALOGUE.map((k) => k.id);
const POOR = "3 or below";

// ── people, and everything they were ever told ───────────────────────────
const FAST = { showWithin: 0, gather: 0, work: 0, moveEvery: 0 };
/** Several real accounts in one Hive, held to the rules a real one would have. */
const real = (hive: string): HiveOptions => ({ hive: `test:${hive}`, madeUp: 0, pace: FAST, crowdMin: CROWD_MIN, alikeMin: ALIKE_MIN, sameKind: SAME_KIND_A_MONTH });
interface Heard { by: string; what: string; status: number; body: Row }
const heard: Heard[] = [];
let n = 0;
class Person {
  readonly id = `account-${++n}-x`;
  constructor(readonly o: HiveOptions) {}
  async call(method: string, rest: string, body?: unknown): Promise<{ status: number; body: Row }> {
    const a = await hiveRoute(sql, this.id, method, rest, body, this.o) as { status: number; body: Row };
    heard.push({ by: this.id, what: `${method} ${rest}`, status: a.status, body: JSON.parse(JSON.stringify(a.body)) as Row });
    return a;
  }
  async post(rest: string, body: unknown = {}): Promise<Row> {
    const a = await this.call("POST", rest, body);
    assert.equal(a.status, 200, `POST ${rest}: ${JSON.stringify(a.body)}`);
    return a.body;
  }
  async market(): Promise<Market> {
    const a = await this.call("GET", "market");
    assert.equal(a.status, 200, JSON.stringify(a.body));
    return a.body as unknown as Market;
  }
  async need(body: Row): Promise<NeedView> {
    const a = await this.post("needs", body);
    return a.ask ? (await this.post(`asks/${a.ask.id}`, { answer: "yes" })).need : a.need;
  }
  /** The offers others made for one need. */
  async offersFor(need: NeedView): Promise<OfferView[]> { return (await this.market()).offers.filter((f) => f.needId === need.id); }
  async mode(mode: "advocate" | "lockdown") { assert.equal((await setMode(sql, this.id, { mode })).status, 200); }
}

interface Skill extends Terms { skill: string }
/** Installs put straight into the tables: one by one through the route would take minutes. */
async function moveIn(people: ReadonlyArray<{ p: Person; skills: readonly Skill[] }>): Promise<void> {
  const hive = people[0]!.p.o.hive!;
  await run(`INSERT INTO buzzy_hive_installs (id, user_id, hive, kind)
    SELECT x.id, x.u, $2::text, 'person' FROM jsonb_to_recordset($1::jsonb) AS x(id text, u text)`, [JSON.stringify(people.map(({ p }) => ({ id: freshId("in"), u: p.id }))), hive]);
  await run(`INSERT INTO buzzy_hive_purses (install_id, user_id, balance) SELECT id, user_id, 5000 FROM buzzy_hive_installs WHERE hive = $1 ON CONFLICT DO NOTHING`, [hive]);
  await putUp(hive, people);
}
/** Their skills go up, with new posts, as every 30 days. */
async function putUp(hive: string, people: ReadonlyArray<{ p: Person; skills: readonly Skill[] }>): Promise<void> {
  const rows = people.flatMap(({ p, skills }) => skills.map((s) => ({ ...s, id: freshId("sk"), u: p.id, a: oneTimeNumber(), b: oneTimeNumber() })));
  await run(`INSERT INTO buzzy_hive_posts (id, user_id, hive, install_id, kind, skill, user_number, install_number, days, honey, delivered, stars_sum, stars_count, state, shown_at, ends_at)
    SELECT x.id, x.u, $2::text, i.id, 'skill', x.skill, x.a, x.b, x.days, x.honey, x.delivered, x."starsSum", x."starsCount", 'open', now(), now() + interval '30 days'
      FROM jsonb_to_recordset($1::jsonb) AS x(id text, u text, skill text, a text, b text, days int, honey int, delivered int, "starsSum" int, "starsCount" int)
      JOIN buzzy_hive_installs i ON i.user_id = x.u AND i.hive = $2::text`, [JSON.stringify(rows), hive]);
  await db.exec("ANALYZE");
}
/** Days go by: everything in one Hive is that much older. */
async function daysPass(hive: string, days: number): Promise<void> {
  const by = "- make_interval(days => $2::int)";
  await run(`UPDATE buzzy_hive_posts SET created_at = created_at ${by}, updated_at = updated_at ${by}, shown_at = shown_at ${by}, ends_at = ends_at ${by} WHERE hive = $1`, [hive, days]);
  for (const t of ["offers", "trades"]) await run(`UPDATE buzzy_hive_${t} SET created_at = created_at ${by}, updated_at = updated_at ${by} WHERE hive = $1`, [hive, days]);
}

// ── counting ─────────────────────────────────────────────────────────────
const mean = (x: readonly number[]) => x.reduce((a, b) => a + b, 0) / x.length;
function correlation(x: readonly number[], y: readonly number[]): number {
  const mx = mean(x), my = mean(y);
  let xy = 0, xx = 0, yy = 0;
  x.forEach((v, i) => { xy += (v - mx) * (y[i]! - my); xx += (v - mx) ** 2; yy += (y[i]! - my) ** 2; });
  return xy / Math.sqrt(xx * yy);
}
function ranks(x: ReadonlyArray<number | string>): number[] {
  const out: number[] = [];
  x.map((v, i) => ({ v, i })).sort((a, b) => (a.v < b.v ? -1 : a.v > b.v ? 1 : 0)).forEach(({ i }, at) => { out[i] = at; });
  return out;
}
/** `x` says nothing about the order of `y`: the rank correlation is within five standard deviations of 0. */
function noOrder(what: string, x: ReadonlyArray<number | string>, y: ReadonlyArray<number | string>): string {
  const rho = correlation(ranks(x), ranks(y));
  assert.ok(Math.abs(rho) < 5 / Math.sqrt(x.length - 1), `${what}: rank correlation ${rho.toFixed(3)} over ${x.length}`);
  return `${what} ${rho.toFixed(2)}`;
}

// ── the audit of what was heard ──────────────────────────────────────────
const NUMBER = /^[1-9]\d{6}$/;
const RECORDS = ["5 or more", "20 or more", "100 or more"], RATINGS = [null, "above 4.5", "above 4", "above 3", POOR];
/** Somebody else's things: these keys and no others, with these values and no others. */
const THEIRS: Record<"need" | "offer" | "trade", Record<string, (v: any) => boolean>> = {
  need: {
    id: (v) => /^nd_/.test(v), who: (v) => NUMBER.test(v), install: (v) => NUMBER.test(v), mine: (v) => v === false, skill: (v) => KINDS.includes(v),
    skillName: (v) => typeof v === "string", words: (v) => typeof v === "string", amount: (v) => (AMOUNTS as readonly number[]).includes(v),
    days: (v) => (DAYS as readonly number[]).includes(v), pay: (v) => ["either", "free", "honey", "swap"].includes(v), swap: (v) => [null, "only", "also"].includes(v), maxHoney: (v) => v === null,
    until: (v) => /^\d{4}-\d\d-\d\d$/.test(v), state: (v) => v === "open",
  },
  offer: {
    id: (v) => /^of_/.test(v), needId: (v) => v === null || /^nd_/.test(v), who: (v) => NUMBER.test(v), install: (v) => NUMBER.test(v), mine: (v) => v === false,
    category: (v) => ["hive_buy", "hive_take_free", "hive_swap"].includes(v), pay: (v) => ["free", "honey", "swap"].includes(v),
    // To the one the offer is for: their own work, and what they may ask for instead.
    swap: (v) => v === null || (Object.keys(v).sort().join() === "days,skill,skillName,title,worth" && KINDS.includes(v.skill)),
    counter: (v) => Object.keys(v).sort().join() === "asked,choices,state", skill: (v) => KINDS.includes(v), title: (v) => typeof v === "string", does: (v) => typeof v === "string",
    honey: (v) => AMOUNTS.some((a) => (HONEY_STEPS as readonly number[]).includes(v / a)), split: (v) => v === null || Object.keys(v).sort().join() === "maker,platform",
    record: (v) => v === null || (Object.keys(v).sort().join() === "delivered,rating" && RECORDS.includes(v.delivered) && RATINGS.includes(v.rating)),
    days: (v) => (DAYS as readonly number[]).includes(v), state: (v) => ["waiting", "yes", "no", "gone"].includes(v), tradeId: (v) => v === null || /^tr_/.test(v), auto: (v) => v === false,
  },
  trade: {
    id: (v) => /^tr_/.test(v), side: (v) => v === "buying" || v === "selling", who: (v) => NUMBER.test(v), install: (v) => NUMBER.test(v), skill: (v) => KINDS.includes(v),
    title: (v) => typeof v === "string", honey: (v) => Number.isInteger(v), split: (v) => v === null || Object.keys(v).sort().join() === "maker,platform",
    state: (v) => ["agreeing", "making", "delivered", "done", "returned", "called_off"].includes(v), paused: (v) => typeof v === "boolean", turn: (v) => [null, "you", "them"].includes(v),
    days: (v) => (DAYS as readonly number[]).includes(v), delivery: (v) => v === null || Object.keys(v).sort().join() === "note,pieces,title",
    why: (v) => v === null || Object.values(TRADE_WHY).includes(v), canStop: (v) => typeof v === "boolean",
    swap: (v) => v === null || (Object.keys(v).sort().join() === "get,make" && [v.get, v.make].every((p) => Object.keys(p).sort().join() === "days,delivery,record,skill,stars,state,title"
      && (p.record === null || (RECORDS.includes(p.record.delivered) && RATINGS.includes(p.record.rating))) && (DAYS as readonly number[]).includes(p.days)) && v.make.record === null), stars: (v) => v === null || (v >= 1 && v <= 5),
  },
};
/** Their own questions, notes and purse say when, to the moment. That is about their own things. */
const OWN_MOMENTS = /^(asks\.\d+|ask|notes\.\d+|lines\.\d+)\.at$/;

/** Goes through everything `list` holds. Answers with how many things of others it looked at. */
async function audit(list: readonly Heard[]): Promise<{ answers: number; needs: number; offers: number; trades: number }> {
  const posts = await run("SELECT * FROM buzzy_hive_posts"), offers = await run("SELECT * FROM buzzy_hive_offers"), trades = await run("SELECT * FROM buzzy_hive_trades");
  const asks = await run("SELECT id, user_id FROM buzzy_hive_asks");
  const person = new Map((await run("SELECT id, user_id FROM buzzy_hive_installs")).map((i) => [i.id, i.user_id]));
  /** Who may see each id and each number. "*": whoever is in that Hive. */
  const may = new Map<string, Set<string>>();
  const allow = (what: string, ...who: string[]) => { const s = may.get(what) ?? new Set(); who.forEach((w) => s.add(w)); may.set(what, s); };
  for (const p of posts) for (const v of [p.id, p.user_number, p.install_number]) allow(v, p.user_id, ...(p.kind === "need" ? ["*"] : []));
  for (const f of offers) for (const v of [f.id, f.user_number, f.install_number]) allow(v, f.user_id, person.get(f.to_install));
  for (const a of asks) allow(a.id, a.user_id);
  for (const t of trades) {
    allow(t.id, t.from_user_id, t.to_user_id);
    for (const v of [t.buyer_user_number, t.buyer_install_number]) allow(v, t.from_user_id);
    for (const v of [t.seller_user_number, t.seller_install_number]) allow(v, t.to_user_id);
  }
  // Exact records and the most somebody would pay, where the test made them numbers nothing else has.
  const exact = new Map<number, string>();
  for (const p of posts) for (const v of [p.delivered, p.stars_sum, p.stars_count, p.max_honey]) if (Number(v) > 10_000) exact.set(Number(v), p.user_id);
  const count = { answers: 0, needs: 0, offers: 0, trades: 0 };
  for (const h of list) {
    const at = `${h.by}, ${h.what}`;
    count.answers++;
    const look = (v: any, path: string): void => {
      if (v === null || typeof v === "boolean") return;
      if (typeof v === "number") return void assert.ok(!exact.has(v) || exact.get(v) === h.by, `${at}: ${path} is somebody's exact number, ${v}`);
      if (typeof v === "string") {
        assert.ok(!/account-\d|test:|practice:|in_[0-9a-f]/.test(v), `${at}: ${path} says who or where: ${v}`);
        if (/T\d\d:\d\d/.test(v)) return void assert.match(path, OWN_MOMENTS, `${at}: ${path} is a moment, ${v}`);
        for (const [id] of v.matchAll(/[a-z]{2}_[0-9a-f]{24}|\d{4,}/g)) {
          if (/^\d{4}$/.test(id) && /^\d{4}-\d\d-\d\d$/.test(v)) continue;
          const who = may.get(id);
          assert.ok(who ? who.has(h.by) || who.has("*") : !/_|^\d{7}$/.test(id), `${at}: ${path} is not theirs to see: ${v}`);
          assert.ok(!exact.has(Number(id)) || exact.get(Number(id)) === h.by, `${at}: ${path} holds somebody's exact number: ${v}`);
        }
        return;
      }
      if (Array.isArray(v)) return v.forEach((x, i) => look(x, `${path}.${i}`));
      const theirs = "side" in v && "turn" in v ? "trade" : v.mine === false ? ("needId" in v ? "offer" : "need") : null;
      if (theirs) {
        count[`${theirs}s`]++;
        const shape = THEIRS[theirs];
        assert.deepEqual(Object.keys(v).sort(), Object.keys(shape).sort(), `${at}: ${path}, what is told about somebody else's ${theirs}`);
        for (const [k, good] of Object.entries(shape)) assert.ok(good(v[k]), `${at}: ${path}.${k} is ${JSON.stringify(v[k])}`);
      } else if ("matters" in v) assert.equal(v.mine, true, `${at}: ${path} says what matters to somebody`);
      for (const [k, x] of Object.entries(v)) look(x, path ? `${path}.${k}` : k);
    };
    look(h.body, "");
  }
  return count;
}

// ═════════════════════════════════════════════════════════════════════════
console.log("\nA busy Hive: 44 makers, 11 buyers, two months\n");

const BUSY = real("busy");
const makers = times(44, (i) => ({
  p: new Person(BUSY),
  skills: KINDS.map((skill, k): Skill => {
    // Exact numbers nobody else has, so that one of them anywhere in an answer is seen at once.
    const count = 11_000 + (i * 12 + k) * 5, liked = [4.7, 4.3, 3.6, 4.8][(i + k) % 4]!;
    const some = (i + k) % 3 > 0;
    return { skill, honey: [0, 10, 20][(i + k) % 3]!, days: [3, 7][(i >> 2) % 2]!, delivered: some ? 100_000 + i * 12 + k : i % 5, starsCount: some ? count : 0, starsSum: some ? Math.round(count * liked) : 0 };
  }),
}));
const buyers = times(11, () => new Person(BUSY));
const outsider = new Person(BUSY);
const offerLists: string[][] = [];

await ok("needs, offers, looks, trades, no's and refusals, between everybody", async () => {
  await moveIn([...makers, ...buyers.map((p) => ({ p, skills: [] }))]);
  const byNumber = new Map(makers.map((m) => [m.p.id, m.p]));
  const lookKind = KINDS[11]!, needKinds = KINDS.slice(0, 11);
  for (let month = 0; month < 2; month++) {
    if (month) { await run("UPDATE buzzy_hive_posts SET state = 'ended' WHERE hive = $1", [BUSY.hive]); await daysPass(BUSY.hive!, 31); await putUp(BUSY.hive!, makers); }
    const needs: Array<{ p: Person; need: NeedView }> = [];
    for (const [i, p] of buyers.entries()) for (const k of [i, i + 4]) {
      needs.push({ p, need: await p.need({ skill: needKinds[k % 11], amount: pick([1, 2, 3]), days: pick([7, 14, 30]), maxHoney: null, matters: pick(["best", "time", "honey"]) }) });
    }
    // A most-they'd-pay that isn't one of the steps can't be mistaken for something else.
    for (const [i, x] of needs.entries()) await run("UPDATE buzzy_hive_posts SET max_honey = $2 WHERE id = $1", [x.need.id, 70_001 + month * 100 + i]);
    for (const p of [makers[0]!.p, makers[23]!.p, outsider]) await p.market();
    const shown: OfferView[] = [];
    for (const p of buyers) {
      const list = (await p.market()).offers.filter((f) => !f.mine);
      offerLists.push(list.map((f) => f.id));
      shown.push(...list);
    }
    const l = await buyers[month]!.post("look", { skill: lookKind });
    assert.equal((await buyers[month]!.post(`asks/${l.ask.id}`, { answer: "yes" })).found.length, 5);
    for (const [i, { p, need }] of needs.entries()) {
      const offers = shown.filter((f) => f.needId === need.id);
      assert.equal(offers.length, 44, "not every maker answered");
      await p.post(`offers/${offers[1]!.id}/answer`, { answer: "no" });
      await outsider.call("POST", `offers/${offers[0]!.id}/answer`, { answer: "yes" });
      const t = (await p.post(`offers/${offers[0]!.id}/answer`, { answer: "yes" })).trade as TradeView;
      await p.call("POST", `offers/${offers[0]!.id}/answer`, { answer: "yes" });
      const [who] = await run("SELECT from_user_id FROM buzzy_hive_trades WHERE id = $1", [t.id]);
      const maker = byNumber.get(who!.from_user_id)!;
      const ask = (await maker.call("GET", "question")).body.question;
      const say = i % 6 === 5 ? "no" : "yes";
      await maker.post(`asks/${ask.id}`, { answer: say });
      if (say === "no") { await p.market(); await p.post(`needs/${need.id}/stop`); continue; }
      await p.call("POST", `trades/${t.id}/accept`, { stars: 5 });
      await maker.post(`trades/${t.id}/deliver`);
      if (i % 5 === 4) await p.post(`trades/${t.id}/return`, { reason: "too_late" });
      else await p.post(`trades/${t.id}/accept`, { stars: 1 + (i % 5) });
    }
    for (const p of [...buyers, ...makers.slice(0, 12).map((m) => m.p), outsider]) { await p.market(); await p.call("GET", "honey"); await p.call("GET", "question"); }
    const odd = await outsider.call("POST", "skills", { skill: "logos", honey: 320, days: 7 });
    assert.deepEqual([odd.status, odd.body.code], [409, "stands_out"]);
  }
});

await ok("nothing private in any answer, at any depth", async () => {
  const c = await audit(heard);
  console.log(`         ${c.answers} answers, in them ${c.needs} needs, ${c.offers} offers and ${c.trades} trades with somebody else`);
  assert.ok(c.answers > 400 && c.needs > 60 && c.offers > 3000 && c.trades > 200, "too little was looked at to mean anything");
  assert.ok(heard.some((h) => h.status === 409) && heard.some((h) => h.status === 404), "no refusals were looked at");
});

await ok("every number is used once, and none says where another one came from", async () => {
  const posts = await run("SELECT * FROM buzzy_hive_posts WHERE hive = $1", [BUSY.hive]), offers = await run("SELECT * FROM buzzy_hive_offers WHERE hive = $1", [BUSY.hive]);
  const trades = await run("SELECT * FROM buzzy_hive_trades WHERE hive = $1", [BUSY.hive]);
  const all: Array<{ who: string; v: number }> = [];
  const add = (who: string, ...vs: string[]) => vs.forEach((v) => all.push({ who, v: Number(v) }));
  for (const x of [...posts, ...offers]) add(x.user_id, x.user_number, x.install_number);
  for (const t of trades) { add(t.to_user_id, t.buyer_user_number, t.buyer_install_number); add(t.from_user_id, t.seller_user_number, t.seller_install_number); }
  // Two of nine million can be the same by chance: about one pair among all of these, and none of one person.
  const seen = new Map<number, string[]>();
  for (const { who, v } of all) seen.set(v, [...(seen.get(v) ?? []), who]);
  const twice = [...seen.values()].filter((w) => w.length > 1);
  const chance = all.length ** 2 / 2 / 9e6;
  assert.ok(twice.length <= chance + 5 * Math.sqrt(chance) + 5, `${twice.length} numbers were used more than once, ${chance.toFixed(1)} expected by chance`);
  const same = twice.filter((w) => new Set(w).size < w.length).length;
  assert.ok(same <= 1, `${same} numbers were used twice by one person`);
  // Nor close together, as when they are counted up.
  const mine = new Map<string, number[]>();
  for (const { who, v } of all) mine.set(who, [...(mine.get(who) ?? []), v]);
  let near = 0, pairs = 0;
  for (const vs of mine.values()) { vs.sort((a, b) => a - b); vs.forEach((v, i) => { pairs += i; for (let j = i - 1; j >= 0 && v - vs[j]! <= 100; j--) near++; }); }
  const expect = pairs * 200 / 9e6;
  assert.ok(near < expect + 6 * Math.sqrt(expect) + 6, `${near} pairs of one person's numbers are within 100 of each other, ${expect.toFixed(1)} expected`);
  // And the numbers of a thing don't follow those of the thing it came from.
  const post = new Map(posts.map((p) => [p.id, p])), offer = new Map(offers.map((f) => [f.id, f]));
  const said = [
    noOrder("offer/skill", offers.map((f) => Number(f.user_number)), offers.map((f) => Number(post.get(f.skill_id)!.user_number))),
    noOrder("offer/skill install", offers.map((f) => Number(f.install_number)), offers.map((f) => Number(post.get(f.skill_id)!.install_number))),
    noOrder("user/install", offers.map((f) => Number(f.user_number)), offers.map((f) => Number(f.install_number))),
    noOrder("trade/offer", trades.map((t) => Number(t.seller_user_number)), trades.map((t) => Number(offer.get(t.offer_id)!.user_number))),
    noOrder("trade/need", trades.map((t) => Number(t.buyer_user_number)), trades.map((t) => Number(post.get(t.need_id)!.user_number))),
  ];
  for (const t of trades) {
    const before = [post.get(t.need_id)!, offer.get(t.offer_id)!, post.get(t.skill_id)!].flatMap((x) => [x.user_number, x.install_number]);
    const now = [t.buyer_user_number, t.buyer_install_number, t.seller_user_number, t.seller_install_number];
    assert.equal(new Set([...before, ...now]).size, 10, "a trade goes by a number that was seen before");
  }
  console.log(`         ${all.length} numbers, ${twice.length} the same by chance (${chance.toFixed(1)} expected); ${trades.length} trades; ${said.join(", ")}`);
});

await ok("neither ids, numbers nor the order of a list say what came first", async () => {
  const offers = await run("SELECT * FROM buzzy_hive_offers WHERE hive = $1 ORDER BY created_at", [BUSY.hive]);
  const trades = await run("SELECT * FROM buzzy_hive_trades WHERE hive = $1 ORDER BY created_at", [BUSY.hive]);
  const place = (list: readonly unknown[]) => list.map((_, i) => i);
  const said = [
    noOrder("offer ids", offers.map((f) => f.id as string), place(offers)), noOrder("offer numbers", offers.map((f) => Number(f.user_number)), place(offers)),
    noOrder("offer install numbers", offers.map((f) => Number(f.install_number)), place(offers)), noOrder("trade ids", trades.map((t) => t.id as string), place(trades)),
    noOrder("trade numbers", trades.map((t) => Number(t.seller_install_number)), place(trades)),
  ];
  // Each list by itself, and then all of them together: a slight lean in every list counts too.
  const made = new Map(offers.map((f, i) => [f.id, i]));
  const z = offerLists.map((ids) => correlation(ranks(ids.map((id) => made.get(id)!)), place(ids)) * Math.sqrt(ids.length - 1));
  const together = z.reduce((a, b) => a + b, 0) / Math.sqrt(z.length);
  console.log(`         ${said.join(", ")}; ${z.length} lists of offers, ${together.toFixed(1)} standard deviations`);
  assert.ok(Math.abs(together) < 5 && z.every((x) => Math.abs(x) < 6), `the lists are in the order things happened: ${together.toFixed(1)}`);
});

// ═════════════════════════════════════════════════════════════════════════
console.log("\nThe detective\n");

/** One thing as the detective knows it. `by` is the answer: it only studies with last month's. */
interface Clued { by: string; group: string; day: number; at: number; numbers: number[]; terms: Array<string | number> }
/** What a clue says about two of a pile, as a small whole number. */
type Clue = (i: number, j: number) => number;
type Clues = (pile: readonly Clued[]) => Record<string, Clue>;
const near = (a: number, b: number) => Math.min(30, Math.floor(Math.log2(1 + Math.abs(a - b))));
/** Clues that aren't in what is offered or asked: when it was first seen, where it stood in the list, its numbers and id. */
const around: Clues = (pile) => {
  const of = (get: (c: Clued) => number) => pile.map(get);
  const day = of((c) => c.day), at = of((c) => c.at), [user, install, id] = [0, 1, 2].map((k) => of((c) => c.numbers[k]!)) as [number[], number[], number[]];
  return {
    "days apart": (i, j) => Math.min(29, Math.abs(day[i]! - day[j]!)), "place in the list": (i, j) => Math.floor(Math.abs(at[i]! - at[j]!) * 10),
    "user number": (i, j) => near(user[i]!, user[j]!), "install number": (i, j) => near(install[i]!, install[j]!), id: (i, j) => near(id[i]!, id[j]!),
  };
};
/** The same in one field, and how rare that is; which kinds of work go together; the same in everything, and how many in its list are. */
const terms: Clues = (pile) => {
  const coded = (key: (c: Clued) => string) => {
    const codes = new Map<string, number>(), many: number[] = [];
    const code = pile.map((c) => { const k = codes.get(key(c)) ?? codes.size; codes.set(key(c), k); many[k] = (many[k] ?? 0) + 1; return k; });
    return { code, many: code.map((k) => many[k]!) };
  };
  const out: Record<string, Clue> = {};
  pile[0]!.terms.forEach((_, f) => {
    const { code, many } = coded((c) => `${c.terms[f]}`), rare = many.map((m) => 1 + Math.floor(2 * Math.log2(m)));
    out[`field ${f}`] = (i, j) => (code[i] === code[j] ? rare[i]! : 0);
  });
  const kind = pile.map((c) => KINDS.indexOf(`${c.terms[0]}`));
  out.kinds = (i, j) => Math.min(kind[i]!, kind[j]!) * 12 + Math.max(kind[i]!, kind[j]!);
  const full = coded((c) => JSON.stringify(c.terms)).code, alike = coded((c) => JSON.stringify([c.group, c.terms])).many.map((m) => Math.min(9, m));
  out["all of it"] = (i, j) => (full[i] === full[j] ? Math.min(alike[i]!, alike[j]!) * 10 + Math.max(alike[i]!, alike[j]!) : 0);
  return out;
};
const everything: Clues = (pile) => ({ ...terms(pile), ...around(pile) });
const only = (name: string): Clues => (pile) => ({ [name]: around(pile)[name]! });
/** Two for one need are never from one install, and the detective knows that. */
function eachPair(list: readonly Clued[], see: (i: number, j: number) => void): void {
  for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) if (list[i]!.group !== list[j]!.group) see(i, j);
}
type Score = (i: number, j: number) => number;
/** How much each clue is worth, learned from last month's pairs. */
function byClues(told: readonly Clued[], now: readonly Clued[], clues: Clues): Score {
  const study = Object.values(clues(told)), use = Object.values(clues(now));
  const same = study.map(() => new Float64Array(160).fill(0.5)), other = study.map(() => new Float64Array(160).fill(0.5));
  let s = 80, o = 80;
  eachPair(told, (i, j) => {
    const it = told[i]!.by === told[j]!.by;
    if (it) s++; else o++;
    for (let c = 0; c < study.length; c++) (it ? same : other)[c]![study[c]!(i, j)]! += 1;
  });
  const worth = study.map((_, c) => same[c]!.map((v, k) => Math.log(v / s) - Math.log(other[c]![k]! / o)));
  return (i, j) => { let sum = 0; for (let c = 0; c < use.length; c++) sum += worth[c]![use[c]!(i, j)]!; return sum; };
}
/** Everybody's habits, learned by name; then how likely it is that one of them made both. */
function byHabits(told: readonly Clued[], now: readonly Clued[]): Score {
  const people = [...new Set(told.map((c) => c.by))], at = new Map(people.map((p, i) => [p, i]));
  const total = people.map(() => 0), had = new Map<string, number>(), often = new Map<string, number>();
  for (const c of told) {
    const p = at.get(c.by)!;
    total[p]!++;
    for (const k of [...c.terms.map((v, f) => `${f}|${v}`), JSON.stringify(c.terms)]) {
      had.set(`${p}|${k}`, (had.get(`${p}|${k}`) ?? 0) + 1);
      often.set(k, (often.get(k) ?? 0) + 1);
    }
  }
  const who = now.map((c) => {
    const like = Float64Array.from(people, (_, p) => {
      let v = had.has(`${p}|${JSON.stringify(c.terms)}`) ? 10 : 1;
      c.terms.forEach((t, f) => { v *= ((had.get(`${p}|${f}|${t}`) ?? 0) + (often.get(`${f}|${t}`) ?? 0.5) / told.length) / (total[p]! + 1); });
      return v;
    });
    const sum = like.reduce((a, b) => a + b, 0);
    return like.map((v) => v / sum);
  });
  return (i, j) => { const x = who[i]!, y = who[j]!; let sum = 0; for (let p = 0; p < x.length; p++) sum += x[p]! * y[p]!; return Math.log(sum + 1e-300); };
}
interface Found { surest: number; partner: number }
/** How many of its surest pairs are right, and how often it names a right partner. Equals count for their share. */
function judge(now: readonly Clued[], score: Score, surest: number): Found {
  const said = new Float64Array(now.length * (now.length - 1) / 2), right = new Uint8Array(said.length);
  const best = now.map(() => ({ s: -Infinity, n: 0, right: 0 }));
  let n = 0;
  eachPair(now, (i, j) => {
    const s = score(i, j), hit = now[i]!.by === now[j]!.by ? 1 : 0;
    said[n] = s; right[n++] = hit;
    for (const b of [best[i]!, best[j]!]) { if (s > b.s) { b.s = s; b.n = 1; b.right = hit; } else if (s === b.s) { b.n++; b.right += hit; } }
  });
  const edge = said.slice(0, n).sort()[n - surest]!;
  let above = 0, hits = 0, level = 0, levelHits = 0;
  for (let k = 0; k < n; k++) { if (said[k]! > edge) { above++; hits += right[k]!; } else if (said[k] === edge) { level++; levelHits += right[k]!; } }
  return { surest: (hits + (surest - above) * levelHits / level) / surest, partner: mean(best.map((b) => (b.n ? b.right / b.n : 0))) };
}
/** The best it does in any of three ways: by clues, by habits, and by both at once. */
function detective(told: readonly Clued[], now: readonly Clued[], surest: number): Found {
  const clues = byClues(told, now, everything), habits = byHabits(told, now);
  const tries = [clues, habits, (i: number, j: number) => clues(i, j) + habits(i, j)].map((s) => judge(now, s, surest));
  return { surest: Math.max(...tries.map((t) => t.surest)), partner: Math.max(...tries.map((t) => t.partner)) };
}

const SUREST = 200, LUCK = 0.1;
const CITY = real("city"), INSTALLS = 300;
interface Offered extends Clued { shown: OfferView; exact: Array<string | number> }
const months: Offered[][] = [];
let townspeople: Array<{ p: Person; skills: Skill[] }> = [];

await ok(`two months of ${INSTALLS} installs with habits, every offer to every buyer noted`, async () => {
  const full = new Map(KINDS.map((k) => [k, 0]));
  const people = times(INSTALLS, () => {
    // Habits: about one price and one speed whatever it is, favourite kinds, much or little finished, liked or not.
    const price = pick([0, 0, 5, 10, 10, 20, 20, 40, 80]), days = pick([1, 3, 3, 7, 7, 7, 14]), busy = r(), liked = r() < 0.06 ? 2.5 : 3.1 + r() * 1.8;
    const first = upTo(12), mine = new Set<number>(), many = 2 + upTo(2);
    for (let i = 0; mine.size < many && i < 50; i++) { const k = (first + Math.floor(r() * r() * 12)) % 12; if (full.get(KINDS[k]!)! < 95) mine.add(k); }
    return {
      p: new Person(CITY),
      skills: [...mine].map((k): Skill => {
        full.set(KINDS[k]!, full.get(KINDS[k]!)! + 1);
        const delivered = busy < 0.25 ? upTo(5) : Math.floor(5 + busy * busy * 200 * (0.7 + 0.6 * r())), starsCount = Math.floor(delivered * 0.6);
        return { skill: KINDS[k]!, honey: r() < 0.85 ? price : pick([0, 5, 10, 20, 40]), days: r() < 0.85 ? days : pick([3, 7]), delivered, starsCount, starsSum: Math.min(starsCount * 5, Math.round(liked * starsCount)) };
      }),
    };
  });
  townspeople = people;
  await moveIn(people);
  for (let month = 0; month < 2; month++) {
    if (month) { await run("UPDATE buzzy_hive_posts SET state = 'ended' WHERE hive = $1", [CITY.hive]); await daysPass(CITY.hive!, 31); await putUp(CITY.hive!, people); }
    const seen: Offered[] = [];
    const plan = KINDS.flatMap((skill, k) => (k % 3 ? [14, 30] : [7, 30, 30]).map((days, i) => ({ skill, days, pay: i === 1 && k % 2 ? "honey" : "either", amount: pick([1, 1, 2, 3]), day: 2 * upTo(14) }))).sort((a, b) => a.day - b.day);
    let today = 0;
    for (const { day, ...ask } of plan) {
      if (day > today) { await daysPass(CITY.hive!, day - today); today = day; }
      const buyer = new Person(CITY), need = await buyer.need(ask), offers = await buyer.offersFor(need);
      offers.forEach((f, i) => seen.push({
        by: f.id, group: need.id, day, at: i / offers.length, numbers: [Number(f.who), Number(f.install), parseInt(f.id.slice(3, 14), 16) % 9e6],
        terms: [f.skill, f.honey / ask.amount, f.days, f.record?.delivered ?? "", f.record?.rating ?? ""], shown: f, exact: [],
      }));
      // Seen and noted. It comes down, so the next looks don't go through it again.
      await run("UPDATE buzzy_hive_posts SET state = 'closed' WHERE id = $1", [need.id]);
    }
    await daysPass(CITY.hive!, 28 - today);
    const truth = new Map((await run(`SELECT f.id, f.from_install, p.honey, p.days, p.delivered, p.stars_sum, p.stars_count FROM buzzy_hive_offers f JOIN buzzy_hive_posts p ON p.id = f.skill_id WHERE f.hive = $1`, [CITY.hive])).map((t) => [t.id, t]));
    for (const c of seen) { const t = truth.get(c.shown.id)!; c.by = t.from_install; c.exact = [c.terms[0]!, t.honey, t.days, t.delivered, t.stars_sum, t.stars_count]; }
    months.push(seen);
  }
  const lists = new Map<string, Set<string>>();
  for (const c of months[1]!) lists.set(c.by, (lists.get(c.by) ?? new Set()).add(c.group));
  const several = [...lists.values()].filter((s) => s.size >= 3).length;
  console.log(`         ${months.map((m) => m.length).join(" and ")} offers, ${lists.size} makers this month, ${several} of them in at least three buyers' lists`);
  assert.ok(months.every((m) => m.length > 900) && several > 200, "too little trading to mean anything");
});

const good = (list: readonly Offered[]): Offered[] => list.filter((c) => c.shown.record?.rating !== POOR);
await ok(`every offer in a list looks exactly like those of at least ${ALIKE_MIN - 1} others in it`, () => {
  let smallest = Infinity, groups = 0;
  for (const month of months) {
    const by = new Map<string, Set<string>>();
    for (const c of good(month)) { const k = JSON.stringify([c.group, c.terms]); by.set(k, (by.get(k) ?? new Set()).add(c.by)); }
    for (const [k, who] of by) { groups++; smallest = Math.min(smallest, who.size); assert.ok(who.size >= ALIKE_MIN, `only ${who.size} look like ${k}`); }
  }
  console.log(`         ${groups} groups of look-alikes, the smallest has ${smallest}`);
});
await ok(`nobody makes more than ${SAME_KIND_A_MONTH} offers for one kind of work in a month`, () => {
  for (const month of months) {
    const many = new Map<string, number>();
    for (const c of month) { const k = `${c.by} ${c.terms[0]}`; many.set(k, (many.get(k) ?? 0) + 1); }
    assert.equal(Math.max(...many.values()), SAME_KIND_A_MONTH);
  }
});

await ok("the detective does no better than somebody picking between look-alikes", () => {
  const [told, now] = months.map(good) as [Offered[], Offered[]];
  const found = detective(told, now, SUREST), withPoor = detective(months[0]!, months[1]!, SUREST);
  console.log(`         offers: ${percent(found.surest)} of its ${SUREST} surest pairs are right, and ${percent(found.partner)} of the partners it names (at most ${percent(1 / ALIKE_MIN)} by picking)`);
  console.log(`         with the poorly rated, who are shown on purpose (${months[1]!.length - now.length} offers): ${percent(withPoor.surest)} and ${percent(withPoor.partner)}`);
  assert.ok(found.surest <= 1 / ALIKE_MIN + LUCK, `${percent(found.surest)} of the surest`);
  // More than a thousand partners are named, so there is less luck in this one.
  assert.ok(found.partner <= 1 / ALIKE_MIN + LUCK / 2, `${percent(found.partner)} of the partners`);
});
await ok("the day, the place in the list, the numbers and the id are worth nothing by themselves", () => {
  const [told, now] = months.map(good) as [Offered[], Offered[]];
  for (const name of Object.keys(around(now))) {
    const { surest } = judge(now, byClues(told, now, only(name)), SUREST);
    assert.ok(surest <= 0.05, `${name}: ${percent(surest)} of the surest are right`);
  }
});
await ok("the detective is no fool: with exact terms, or one number that stays the same, it finds them", () => {
  const [told, now] = months.map(good) as [Offered[], Offered[]];
  const exact = (l: readonly Offered[]): Clued[] => l.map((c) => ({ ...c, terms: c.exact }));
  const byThem = (a: readonly Clued[], b: readonly Clued[]) => judge(b, byClues(a, b, everything), SUREST);
  const raw = byThem(exact(told), exact(now));
  const fixed = new Map([...new Set(now.concat(told).map((c) => c.by))].map((by) => [by, 1e6 + upTo(9e6)]));
  const marked = (l: readonly Offered[]): Clued[] => l.map((c) => ({ ...c, numbers: [c.numbers[0]!, fixed.get(c.by)!, c.numbers[2]!] }));
  const leak = byThem(marked(told), marked(now));
  console.log(`         exact terms: ${percent(raw.surest)} and ${percent(raw.partner)}; one fixed install number: ${percent(leak.surest)} and ${percent(leak.partner)}`);
  assert.ok(raw.surest > 0.7 && raw.partner > 0.6, "exact terms");
  assert.ok(leak.surest > 0.95 && leak.partner > 0.9, "a fixed number");
});

await ok("a swap ties a need to the skill named in return no better than picking between look-alikes", async () => {
  // A new month in the same city. Everybody in it may be on the other side: one buyer for each kind notes
  // every offer for honey there is, and every maker notes what they are told about the swap they are in.
  await run("UPDATE buzzy_hive_posts SET state = 'ended' WHERE hive = $1", [CITY.hive]);
  await daysPass(CITY.hive!, 31);
  await putUp(CITY.hive!, townspeople);
  await run("UPDATE buzzy_hive_posts SET swap_ok = (abs(hashtext(id)) % 10 < 8) WHERE hive = $1 AND kind = 'skill' AND state = 'open' AND honey > 0", [CITY.hive]);
  const o: HiveOptions = { ...CITY, sameKind: undefined }, byAccount = new Map(townspeople.map((x) => [x.p.id, x]));
  const post = new Map((await run("SELECT * FROM buzzy_hive_posts WHERE hive = $1 AND kind = 'skill' AND state = 'open'", [CITY.hive])).map((x) => [x.id, x]));
  const listed = new Map<string, OfferView[]>();
  for (const skill of KINDS) {
    const buyer = new Person(o), need = await buyer.need({ skill, amount: 1, days: 30 });
    listed.set(skill, await buyer.offersFor(need));
    await run("UPDATE buzzy_hive_posts SET state = 'closed' WHERE id = $1", [need.id]);
  }
  const madeBy = new Map((await run("SELECT id, skill_id FROM buzzy_hive_offers WHERE hive = $1", [CITY.hive])).map((f) => [f.id, f.skill_id]));
  const guesses: number[] = [], poor: number[] = [], exact: number[] = [];
  let held = 0, smallest = Infinity;
  for (const { p, skills } of townspeople.filter((_, i) => i % 3 === 0)) {
    const give = skills.find((s) => s.honey > 0), want = KINDS[(KINDS.indexOf(give?.skill ?? "") + 1 + upTo(11)) % 12]!;
    if (!give) continue;
    const asker = new Person(o), amount = pick([1, 2, 3]);
    (asker as { id: string }).id = p.id;
    const asked = await asker.call("POST", "needs", { skill: want, amount, days: 30, pay: "swap", give: give.skill });
    // Terms that stand out are held back, here as everywhere.
    if (asked.body.code === "stands_out") { held++; continue; }
    const { need } = await asker.post(`asks/${asked.body.ask.id}`, { answer: "yes" }) as { need: NeedView };
    const offers = await asker.offersFor(need);
    const alike = new Map<string, number>();
    for (const f of offers) if (f.record?.rating !== POOR) { const k = JSON.stringify([f.swap!.title, f.days, f.record]); alike.set(k, (alike.get(k) ?? 0) + 1); }
    // Too few of them could be in the same range of a fair swap, so some lists are empty. None shows one alone.
    for (const [k, many] of alike) { smallest = Math.min(smallest, many); assert.ok(many >= ALIKE_MIN, `only ${many} who take work in return look like ${k}`); }
    if (offers.length) {
      const f = pick(offers), t = (await asker.post(`offers/${f.id}/answer`, { answer: "yes" })).trade as TradeView;
      const [row] = await run("SELECT from_user_id, skill_id, give_skill_id, amount FROM buzzy_hive_trades WHERE id = $1", [t.id]);
      const maker = new Person(o);
      (maker as { id: string }).id = byAccount.get(row!.from_user_id)!.p.id;
      const m = await maker.market(), told = m.trades.find((x) => x.id === t.id)!.swap!.get;
      assert.equal(told.skill, give.skill);
      assert.ok(m.offers.filter((x) => x.mine && x.pay === "swap").every((x) => x.swap === null), "a maker reads what is given in return before being picked");
      // Which offers for honey could be the same person's? The same days, the same record, and a price that makes the swap fair.
      const mine = post.get(row!.skill_id)!, pieces = Number(/^\d+/.exec(told.title)![0]);
      const could = listed.get(give.skill)!.filter((x) => x.days === told.days && JSON.stringify(x.record) === JSON.stringify(told.record)
        && swapFor({ honey: Number(mine.honey), amount: Number(row!.amount) }, x.honey)?.amount === pieces);
      const right = could.some((x) => madeBy.get(x.id) === row!.give_skill_id);
      assert.ok(right, "what the maker is told isn't what the same person shows in an offer, so it could be laid beside it");
      (told.record?.rating === POOR ? poor : guesses).push(1 / could.length);
      const real = post.get(row!.give_skill_id)!;
      exact.push(1 / [...post.values()].filter((x) => x.skill === real.skill && ["honey", "days", "delivered", "stars_sum", "stars_count"].every((k) => x[k] === real[k])).length);
    }
    await run("UPDATE buzzy_hive_posts SET state = 'closed' WHERE id = $1", [need.id]);
  }
  console.log(`         ${guesses.length} swaps: the maker names the right public offer ${percent(mean(guesses))} of the time, ${percent(Math.max(...guesses))} at best (at most ${percent(1 / ALIKE_MIN)} by picking); with exact terms it would be ${percent(mean(exact))}`);
  console.log(`         ${poor.length} by somebody with a poor rating, who is shown on purpose${poor.length ? `: ${percent(mean(poor))}` : ""}; ${held} held back because they'd stand out; the smallest group of swap offers has ${smallest}`);
  assert.ok(guesses.length > 25, `only ${guesses.length} swaps`);
  assert.ok(Math.max(...guesses) <= 1 / ALIKE_MIN + 1e-9, `one swap leaves ${percent(Math.max(...guesses))}`);
  assert.ok(mean(exact) > 0.7, "the detective would find nobody with exact terms either, so this showed nothing");
});

await ok("two needs of one person are tied by what they ask for, and by nothing else", async () => {
  // Nobody moves this Hive along: here it is only about what others read.
  const o: HiveOptions = { ...real("asking"), pace: { ...FAST, moveEvery: 86_400 } };
  const readers = times(3, (i) => ({ p: new Person(o), skills: KINDS.slice(i * 4, i * 4 + 4).map((skill): Skill => ({ skill, honey: 0, days: 1, delivered: 0, starsSum: 0, starsCount: 0 })) }));
  const askers = times(100, () => ({ p: new Person(o), amount: pick([1, 1, 2, 3, 5, 10]), days: pick([3, 7, 7, 14, 30]), pay: pick(["either", "free", "honey"]) }));
  await moveIn([...readers, ...askers.map(({ p }) => ({ p, skills: [] }))]);
  await run("UPDATE buzzy_hive_installs SET moved_at = now() WHERE hive = $1", [o.hive]);
  await run("INSERT INTO buzzy_approvals (user_id, category, answer) SELECT user_id, 'hive_seek', 'general' FROM buzzy_hive_installs WHERE hive = $1", [o.hive]);
  const halves: Clued[][] = [], z: number[] = [], made: string[] = [];
  for (let half = 0; half < 2; half++) {
    const seen: Clued[] = [];
    const plan = askers.flatMap((a) => {
      const first = upTo(12);
      return [0, 1, 2].map((i) => ({
        a, day: upTo(14), body: { skill: KINDS[(first + i * (1 + upTo(3))) % 12], amount: r() < 0.7 ? a.amount : pick([1, 2, 3]), days: r() < 0.7 ? a.days : 7, pay: r() < 0.7 ? a.pay : "either", matters: "time" },
      }));
    }).sort((x, y) => x.day - y.day);
    for (let day = 0; day < 14; day++) {
      const today = plan.filter((p) => p.day === day);
      const by = new Map<string, string>();
      // A list holds 20, so they go up a few at a time.
      for (let i = 0; i < today.length; i += 15) {
        for (const { a, body } of today.slice(i, i + 15)) { const need = await a.p.need(body); by.set(need.id, a.p.id); made.push(need.id); }
        for (const { p } of readers) {
          const list = (await p.market()).needs.filter((x) => !x.mine);
          const order = list.map((x) => made.indexOf(x.id));
          if (list.length > 2) z.push(correlation(ranks(order), order.map((_, k) => k)) * Math.sqrt(list.length - 1));
          list.forEach((x, k) => seen.push({
            by: by.get(x.id)!, group: x.id, day: Date.parse(x.until) / 864e5, at: k / list.length, numbers: [Number(x.who), Number(x.install), parseInt(x.id.slice(3, 14), 16) % 9e6], terms: [x.skill, x.amount, x.days, x.pay],
          }));
        }
        await run("UPDATE buzzy_hive_posts SET state = 'closed' WHERE hive = $1 AND kind = 'need'", [o.hive]);
      }
      await daysPass(o.hive!, 1);
    }
    assert.equal(seen.length, plan.length, "some needs were never read");
    halves.push(seen);
  }
  const [told, now] = halves as [Clued[], Clued[]], few = 100;
  const asked = judge(now, byClues(told, now, terms), few).surest, all = detective(told, now, few).surest, habits = judge(now, byHabits(told, now), few).surest;
  const together = z.reduce((a, b) => a + b, 0) / Math.sqrt(z.length);
  console.log(`         ${now.length} needs of ${askers.length} people: by what they ask for ${percent(Math.max(asked, habits))} of the ${few} surest, with everything else as well ${percent(all)}; order ${together.toFixed(1)} standard deviations`);
  assert.ok(all <= Math.max(asked, habits) + LUCK, "something besides what was asked for helps");
  for (const name of Object.keys(around(now))) {
    const { surest } = judge(now, byClues(told, now, only(name)), few);
    assert.ok(surest <= 0.07, `${name}: ${percent(surest)}`);
  }
  assert.ok(Math.abs(together) < 5, `needs are listed in the order they were made: ${together.toFixed(1)}`);
});

// ═════════════════════════════════════════════════════════════════════════
console.log("\nLockdown\n");

const alike = (skill: string): Skill => ({ skill, honey: 10, days: 3, delivered: 150, starsCount: 90, starsSum: 390 });
/** A Hive where 24 makers offer exactly the same: nobody could stand out less. */
async function plain(name: string, kinds: readonly string[] = ["logos"]): Promise<{ o: HiveOptions; makers: Person[]; makerOf: (what: { id: string }) => Promise<Person> }> {
  const o = real(name), people = times(24, () => ({ p: new Person(o), skills: kinds.map(alike) }));
  await moveIn(people);
  const makerOf = async (what: { id: string }) => {
    const [x] = await run("SELECT user_id AS u FROM buzzy_hive_offers WHERE id = $1 UNION ALL SELECT from_user_id FROM buzzy_hive_trades WHERE id = $1", [what.id]);
    return people.find(({ p }) => p.id === x!.u)!.p;
  };
  return { o, makers: people.map(({ p }) => p), makerOf };
}
const WISH = { skill: "logos", days: 30 };

await ok("the other side of an agreed trade sees \"paused\", whoever switched it on, and nothing else changes", async () => {
  const h = await plain("pause");
  for (const upTo of ["making", "delivered"] as const) {
    const buyer = new Person(h.o), need = await buyer.need(WISH), f = (await buyer.offersFor(need))[0]!;
    const t = (await buyer.post(`offers/${f.id}/answer`, { answer: "yes" })).trade as TradeView;
    const maker = await h.makerOf(t);
    await maker.post(`asks/${(await maker.market()).asks[0]!.id}`, { answer: "yes" });
    if (upTo === "delivered") await maker.post(`trades/${t.id}/deliver`);
    // The same words as for any step that comes at the wrong moment.
    const wrong = (await buyer.call("POST", `trades/${t.id}/deliver`)).body;
    for (const [locks, other] of [[maker, buyer], [buyer, maker]] as const) {
      const before = await other.market();
      await locks.mode("lockdown");
      const after = await other.market();
      const seen = after.trades.find((x) => x.id === t.id)!, was = before.trades.find((x) => x.id === t.id)!;
      assert.deepEqual(seen, { ...was, paused: true, turn: null });
      assert.deepEqual({ ...after, trades: after.trades.map((x) => ({ ...x, paused: false, turn: null })) }, { ...before, trades: before.trades.map((x) => ({ ...x, turn: null })) });
      assert.doesNotMatch(JSON.stringify(after).replace('"locked":false', ""), /lock/i);
      const step = other === buyer ? "accept" : "deliver";
      const no = await other.call("POST", `trades/${t.id}/${step}`, {});
      assert.deepEqual([no.status, no.body], [409, wrong]);
      await locks.mode("advocate");
      assert.deepEqual((await other.market()).trades.find((x) => x.id === t.id), was);
    }
  }
});

// ═════════════════════════════════════════════════════════════════════════
console.log("\nA practice Hive of made-up installs\n");

await ok(`the person's own offers there look like those of at least ${ALIKE_MIN - 1} made-up ones`, async () => {
  const o: HiveOptions = { pace: FAST };
  let seen = 0, vaguer = 0;
  for (let i = 0; i < 4; i++) {
    const p = new Person(o);
    const mine: Skill[] = KINDS.slice(i * 3, i * 3 + 3).map((skill, k) => ({ skill, honey: [0, 10, 20, 40][(i + k) % 4]!, days: 7, delivered: [102_311, 57, 12, 102_313][(i + k) % 4]!, starsCount: [12_001, 41, 9, 12_003][(i + k) % 4]!, starsSum: [59_000, 180, 33, 50_000][(i + k) % 4]! }));
    for (const s of mine) {
      const a = await p.post("skills", { skill: s.skill, honey: s.honey, days: s.days });
      await run("UPDATE buzzy_hive_posts SET delivered = $2, stars_sum = $3, stars_count = $4 WHERE id = $1", [a.skill.id, s.delivered, s.starsSum, s.starsCount]);
      await p.post(`asks/${a.ask.id}`, { answer: "yes" });
    }
    let offers: OfferView[] = [];
    for (let looks = 0; looks < 40 && new Set(offers.map((f) => f.skill)).size < mine.length; looks++) offers = (await p.market()).offers.filter((f) => f.mine);
    assert.equal(new Set(offers.map((f) => f.skill)).size, mine.length, "no made-up buyer came");
    for (const f of offers) {
      const [row] = await run("SELECT amount FROM buzzy_hive_offers WHERE id = $1", [f.id]);
      const s = mine.find((x) => x.skill === f.skill)!, others = madeUpCrowd().flat().filter((x) => x.skill === f.skill);
      const same = others.filter((x, k) => {
        const b = blend(x, [...others.filter((_, j) => j !== k), s]);
        return b.ok && b.honey * row!.amount === f.honey && b.days === f.days && b.record?.delivered === f.record?.delivered && b.record?.rating === f.record?.rating;
      }).length;
      assert.ok(same >= ALIKE_MIN - 1, `${f.skill}: ${JSON.stringify([f.honey, f.days, f.record])} is shown by ${same} others`);
      const own = trackRecord(s);
      if (own?.delivered !== f.record?.delivered || own?.rating !== f.record?.rating) vaguer++;
      seen++;
    }
    assert.equal((await run("SELECT 1 FROM buzzy_hive_installs WHERE hive = $1 AND kind = 'made_up'", [hiveOf(p.id)])).length, 60);
  }
  console.log(`         ${seen} offers, ${vaguer} of them with a vaguer record than the person's own`);
  assert.ok(vaguer > 0, "nothing had to be blended, so this showed nothing");
});

await ok("nothing private in any answer since, in the other Hives either", async () => {
  const c = await audit(heard);
  assert.ok(c.needs > 600 && c.offers > 5000, JSON.stringify(c));
});

// ═════════════════════════════════════════════════════════════════════════
console.log("\nSide doors: \"OPEN\" ones matter once real installs meet, which is switched off\n");

const who = async (f: OfferView): Promise<string> => (await run("SELECT from_install FROM buzzy_hive_offers WHERE id = $1", [f.id]))[0]!.from_install;
/** Nobody can say that these two, from two lists, are one install's: there are none, or look-alikes with them. */
async function notTied(one: readonly OfferView[], two: readonly OfferView[], how: string): Promise<void> {
  if (one.length !== 1 || two.length !== 1) return;
  assert.notEqual(await who(one[0]!), await who(two[0]!), how);
}

await open("somebody new, when the others have made their offers for the month, isn't the only one left to answer", async () => {
  const h = await plain("month");
  const buy = async () => { const p = new Person(h.o), need = await p.need(WISH), list = await p.offersFor(need); await p.post(`needs/${need.id}/stop`); return list; };
  assert.deepEqual([(await buy()).length, (await buy()).length], [24, 24]);
  await moveIn([{ p: new Person(h.o), skills: [alike("logos")] }]);
  await notTied(await buy(), await buy(), "25 installs look the same, the next two buyers each got one offer, and both are from the same install");
});

await open("somebody new doesn't show up in every open list at once", async () => {
  const h = await plain("arrive", ["logos", "icons"]);
  const p = new Person(h.o), a = await p.need(WISH), b = await p.need({ ...WISH, skill: "icons" });
  const before = new Set((await p.market()).offers.map((f) => f.id));
  await moveIn([{ p: new Person(h.o), skills: [alike("logos"), alike("icons")] }]);
  const fresh = (await p.market()).offers.filter((f) => !before.has(f.id));
  await notTied(fresh.filter((f) => f.needId === a.id), fresh.filter((f) => f.needId === b.id), "one new offer for logos and one for icons in the same look, both from the same install");
});

await open("somebody who goes into Lockdown doesn't vanish from every list at once", async () => {
  const h = await plain("leave", ["logos", "icons"]);
  const p = new Person(h.o), a = await p.need(WISH), b = await p.need({ ...WISH, skill: "icons" });
  await p.market();
  await h.makers[7]!.mode("lockdown");
  const gone = (await p.market()).offers.filter((f) => f.state === "gone");
  await notTied(gone.filter((f) => f.needId === a.id), gone.filter((f) => f.needId === b.id), "one offer for logos and one for icons are gone in the same look, both from the same install");
});

await ok("a trade that ends because of Lockdown doesn't say so", async () => {
  const h = await plain("why");
  const p = new Person(h.o), need = await p.need(WISH);
  const t = (await p.post(`offers/${(await p.offersFor(need))[0]!.id}/answer`, { answer: "yes" })).trade as TradeView;
  await (await h.makerOf(t)).mode("lockdown");
  const seen = (await p.market()).trades.find((x) => x.id === t.id)!;
  assert.equal(seen.state, "called_off");
  // Word for word what an ordinary no gives.
  assert.equal(seen.why, TRADE_WHY.seller_said_no);
});

await ok("makers can't work out the most somebody would pay", async () => {
  const o = real("most"), prices = [5, 10, 20, 40, 80];
  const crowd = prices.flatMap((honey) => times(6, () => ({ p: new Person(o), skills: [{ ...alike("logos"), honey }] })));
  await moveIn(crowd);
  await new Person(o).need({ ...WISH, maxHoney: 20 });
  // One install at each price sees the need, and whether BeeZilla made an offer for it.
  const could = [];
  for (const [i, honey] of prices.entries()) {
    const m = await crowd[i * 6]!.p.market(), need = m.needs.find((x) => !x.mine)!;
    if (m.offers.some((f) => f.mine && f.needId === need.id)) could.push(honey);
  }
  assert.notEqual(Math.max(...could), 20, "five installs, one at each price, read exactly 20 from who was let through");
});

await ok("a buyer's list of trades isn't in the order things happened", async () => {
  // Four random ids are in any one order one time in 24, so once proves nothing: three times over would.
  let said = "";
  for (let i = 0; i < 3; i++) { const same = await inOrder(`order${i}`); if (!same) return; said = same; }
  assert.fail(said);
});
/** Two makers' trades, as a buyer reads them. Says so when they stand in the order they were last touched. */
async function inOrder(name: string): Promise<string | null> {
  const h = await plain(name, ["logos", "icons"]);
  const p = new Person(h.o), jobs: Array<{ t: TradeView; maker: Person }> = [];
  // Two trades with each of two makers, begun crosswise.
  const lists = [await p.need(WISH), await p.need({ ...WISH, skill: "icons" }), await p.need(WISH), await p.need({ ...WISH, skill: "icons" })];
  const offers = (await p.market()).offers, by = new Map<string, string>();
  for (const f of offers) by.set(f.id, await who(f));
  const two = [...new Set(by.values())].slice(0, 2);
  for (const [need, install] of [[lists[0], two[0]], [lists[1], two[1]], [lists[2], two[1]], [lists[3], two[0]]] as const) {
    const f = offers.find((x) => x.needId === need!.id && by.get(x.id) === install)!;
    const t = (await p.post(`offers/${f.id}/answer`, { answer: "yes" })).trade as TradeView;
    jobs.push({ t, maker: await h.makerOf(t) });
  }
  // Each maker hands over both, one after the other. The buyer looks once, much later.
  for (const maker of new Set(jobs.map((j) => j.maker))) for (const j of jobs.filter((x) => x.maker === maker)) {
    await maker.post(`asks/${(await maker.market()).asks.find((a) => a.tradeId === j.t.id)!.id}`, { answer: "yes" });
    await maker.post(`trades/${j.t.id}/deliver`);
  }
  const order = (await p.market()).trades.map((t) => jobs.find((j) => j.t.id === t.id)!.maker);
  const [last] = await run("SELECT array_agg(id ORDER BY updated_at DESC) AS ids FROM buzzy_hive_trades WHERE hive = $1", [h.o.hive]);
  const inTurn = JSON.stringify((await p.market()).trades.map((t) => t.id)) === JSON.stringify(last!.ids);
  return inTurn ? `the last one touched is on top, so ${order[0] === order[1] && order[2] === order[3] ? "each maker's two trades stand together" : "it tells"}` : null;
}

console.log(`\n${pass} passed, ${fail} failed, ${still} still open`);
await db.close();
process.exit(fail ? 1 : 0);
