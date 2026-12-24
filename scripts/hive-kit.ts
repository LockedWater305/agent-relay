/**
 * What the Hive's sweep tests share: a database with every migration, a person at a screen, the sums
 * that must hold after every step, and a database that breaks when it is told to.
 * Not a test itself: test-sweep-hive-*.ts use it.
 */
import { PGlite } from "@electric-sql/pglite";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { setApproval } from "../src/lib/buzzy/approvals";
import { hiveRoute } from "../src/lib/buzzy/hive/route";
import type { HiveOptions } from "../src/lib/buzzy/hive/store";
import type { Market } from "../src/lib/buzzy/hive/types";
import { setMode } from "../src/lib/buzzy/openBoards";
import type { Sql } from "../src/lib/db";

export type Row = Record<string, any>;
export type Run = (text: string, params?: unknown[]) => Promise<Row[]>;

export function sqlOver(run: Run): Sql {
  const sql = ((strings: TemplateStringsArray, ...values: unknown[]) => {
    let text = "";
    strings.forEach((s, i) => { text += s + (i < values.length ? "$" + (i + 1) : ""); });
    return run(text, values);
  }) as unknown as Sql;
  (sql as unknown as { query: unknown }).query = (text: string, params?: unknown[]) => run(text, params ?? []);
  return sql;
}

export async function freshDb(): Promise<{ db: PGlite; run: Run; sql: Sql }> {
  const db = new PGlite();
  const dir = join(process.cwd(), "migrations");
  for (const f of readdirSync(dir).filter((n) => n.endsWith(".sql")).sort()) {
    try { await db.exec(readFileSync(join(dir, f), "utf8")); }
    catch (e) { console.error(`migration ${f} failed: ${(e as Error).message}`); process.exit(1); }
  }
  const run: Run = async (text, params = []) => (await db.query(text, params)).rows as Row[];
  return { db, run, sql: sqlOver(run) };
}

/** Named steps that are counted. One that fails doesn't stop the others. */
export function steps() {
  const n = { pass: 0, fail: 0 };
  const ok = async (name: string, fn: () => Promise<void> | void) => {
    try { await fn(); n.pass++; console.log(`  ok   ${name}`); }
    catch (e) { n.fail++; console.log(`  FAIL ${name}: ${(e as Error).stack?.split("\n").slice(0, 7).join("\n         ")}`); }
  };
  const end = async (db: PGlite) => {
    console.log(`\n${n.pass} passed, ${n.fail} failed`);
    await db.close();
    process.exit(n.fail ? 1 : 0);
  };
  return { ok, end };
}

export const FAST = { showWithin: 0, gather: 0, work: 0, moveEvery: 0 };
/** Several accounts in one Hive, and nobody made up: what they do is all that happens. */
export const together = (hive: string): HiveOptions => ({ pace: FAST, hive: `test:${hive}`, madeUp: 0, crowdMin: 1, alikeMin: 1 });
export const PRACTICE: HiveOptions = { pace: FAST };

export interface Answer { status: number; body: Row }
let people = 0;
export class Person {
  readonly id: string;
  constructor(public sql: Sql, readonly o: HiveOptions = PRACTICE) { this.id = `person-${++people}`; }
  call(method: string, rest: string, body?: unknown, sql = this.sql): Promise<Answer> {
    return hiveRoute(sql, this.id, method, rest, body, this.o) as Promise<Answer>;
  }
  async post(rest: string, body: unknown = {}): Promise<Row> {
    const r = await this.call("POST", rest, body);
    assert.equal(r.status, 200, `POST ${rest}: ${JSON.stringify(r.body)}`);
    return r.body;
  }
  async refused(rest: string, body: unknown, status: number, code: string): Promise<Row> {
    const r = await this.call("POST", rest, body);
    assert.deepEqual([r.status, r.body.code, r.body.ok], [status, code, false], JSON.stringify(r.body));
    return r.body;
  }
  async market(): Promise<Market> {
    const r = await this.call("GET", "market");
    assert.equal(r.status, 200, JSON.stringify(r.body));
    return r.body as unknown as Market;
  }
  /** Look until it's there. */
  async until<T>(what: string, find: (m: Market) => T | undefined | null | false, looks = 60): Promise<T> {
    let last: Market | null = null;
    for (let i = 0; i < looks; i++) { last = await this.market(); const found = find(last); if (found) return found; }
    throw new Error(`never: ${what} ${JSON.stringify(last).slice(0, 1200)}`);
  }
  async mode(mode: "advocate" | "lockdown") { assert.equal((await setMode(this.sql, this.id, { mode })).status, 200); }
  async approve(category: string, body: unknown) { const r = await setApproval(this.sql, this.id, category, body); assert.equal(r.status, 200, JSON.stringify(r.body)); }
  /** Something this person offers, already up. */
  async skill(body: Row): Promise<Row> {
    const r = await this.post("skills", body);
    return r.ask ? (await this.post(`asks/${r.ask.id}`, { answer: "yes" })).skill : r.skill;
  }
  async need(body: Row): Promise<Row> {
    const r = await this.post("needs", body);
    return r.ask ? (await this.post(`asks/${r.ask.id}`, { answer: "yes" })).need : r.need;
  }
}

/** What each state of a trade must have in the honey lines, as [set_aside, back, earned]. */
const LINES: Record<string, [number, number, number]> = {
  agreeing: [0, 0, 0], called_off: [0, 0, 0], making: [1, 0, 0], delivered: [1, 0, 0], done: [1, 0, 1], returned: [1, 1, 0],
};
/**
 * Every drop, for one Hive: what is in the purses, set aside and BeeZilla's is what was handed out;
 * each purse is its own lines added up, line by line; and each trade paid what its state says, once.
 */
export async function addsUp(run: Run, hive: string): Promise<void> {
  const [r] = await run(`
    SELECT (SELECT coalesce(sum(p.balance + p.held), 0)::int FROM buzzy_hive_purses p JOIN buzzy_hive_installs i ON i.id = p.install_id WHERE i.hive = $1) AS purses,
           (SELECT coalesce(sum(bee_honey), 0)::int FROM buzzy_hive_trades WHERE hive = $1 AND state = 'done') AS bee,
           (SELECT coalesce(sum(h.delta), 0)::int FROM buzzy_hive_honey h JOIN buzzy_hive_installs i ON i.id = h.install_id WHERE i.hive = $1 AND h.why = 'start') AS started`, [hive]);
  assert.equal(r!.purses + r!.bee, r!.started, `honey is missing or extra: ${JSON.stringify(r)}`);
  const purses = await run(`
    SELECT p.install_id, p.balance, p.held,
           (SELECT coalesce(sum(t.honey), 0)::int FROM buzzy_hive_trades t WHERE t.buyer_install = p.install_id AND t.state IN ('making', 'delivered')) AS under_way,
           (SELECT coalesce(sum(delta), 0)::int FROM buzzy_hive_honey h WHERE h.install_id = p.install_id) AS lines,
           (SELECT after FROM buzzy_hive_honey h WHERE h.install_id = p.install_id ORDER BY id DESC LIMIT 1) AS last,
           (SELECT count(*)::int FROM (SELECT after, sum(delta) OVER (ORDER BY id) AS so_far FROM buzzy_hive_honey h WHERE h.install_id = p.install_id) x WHERE x.after <> x.so_far) AS off
      FROM buzzy_hive_purses p JOIN buzzy_hive_installs i ON i.id = p.install_id WHERE i.hive = $1`, [hive]);
  for (const p of purses) {
    const what = JSON.stringify(p);
    assert.ok(p.balance >= 0 && p.held >= 0, `a purse below nothing: ${what}`);
    assert.equal(p.held, p.under_way, `what is set aside isn't what the open trades cost: ${what}`);
    assert.equal(p.balance, p.lines, `a purse isn't its own lines added up: ${what}`);
    assert.equal(p.balance, p.last, `the last line doesn't say what is in the purse: ${what}`);
    assert.equal(p.off, 0, `a line in between says something else: ${what}`);
  }
  const trades = await run(`
    SELECT t.id, t.state, t.honey, t.maker_honey, t.bee_honey, t.stars, t.delivery IS NOT NULL AS there, o.state AS offer, n.state AS need,
           (SELECT count(*)::int FROM buzzy_hive_honey h WHERE h.trade_id = t.id AND h.why = 'set_aside' AND h.install_id = t.buyer_install AND h.delta = -t.honey) AS a,
           (SELECT count(*)::int FROM buzzy_hive_honey h WHERE h.trade_id = t.id AND h.why = 'back' AND h.install_id = t.buyer_install AND h.delta = t.honey) AS b,
           (SELECT count(*)::int FROM buzzy_hive_honey h WHERE h.trade_id = t.id AND h.why = 'earned' AND h.install_id = t.seller_install AND h.delta = t.maker_honey) AS c,
           (SELECT count(*)::int FROM buzzy_hive_honey h WHERE h.trade_id = t.id) AS all_lines
      FROM buzzy_hive_trades t JOIN buzzy_hive_offers o ON o.id = t.offer_id LEFT JOIN buzzy_hive_posts n ON n.id = t.need_id WHERE t.hive = $1`, [hive]);
  for (const t of trades) {
    const what = JSON.stringify(t), [a, b, c] = LINES[t.state]!;
    assert.equal(t.maker_honey + t.bee_honey, t.honey, what);
    assert.deepEqual([t.a, t.b, t.c, t.all_lines], t.honey ? [a, b, t.maker_honey ? c : 0, a + b + (t.maker_honey ? c : 0)] : [0, 0, 0, 0], `paid what its state doesn't say: ${what}`);
    if (["delivered", "done"].includes(t.state)) assert.ok(t.there, `finished without any work: ${what}`);
    if (t.stars !== null) assert.equal(t.state, "done", `stars on something else: ${what}`);
    if (t.state === "called_off") assert.equal(t.offer, "gone", what); else assert.equal(t.offer, "yes", what);
    if (t.need && ["agreeing", "making", "delivered", "done"].includes(t.state)) assert.equal(t.need, "closed", `its need is up again: ${what}`);
  }
}

/** Nothing about something that is over: no question, no offer that can never be taken. */
export async function nothingLeftHanging(run: Run, hive: string): Promise<void> {
  const asks = await run(`
    SELECT a.id, a.category FROM buzzy_hive_asks a WHERE a.hive = $1 AND a.state = 'waiting' AND (
      EXISTS (SELECT 1 FROM buzzy_hive_posts p WHERE p.id IN (a.need_id, a.skill_id) AND p.state NOT IN ('asking', 'open'))
      OR EXISTS (SELECT 1 FROM buzzy_hive_offers f WHERE f.id = a.offer_id AND f.state <> 'waiting')
      OR EXISTS (SELECT 1 FROM buzzy_hive_trades t WHERE t.id = a.trade_id AND t.state <> 'agreeing'))`, [hive]);
  assert.deepEqual(asks, [], "a question about something that is over");
  const offers = await run(`
    SELECT f.id, p.state FROM buzzy_hive_offers f JOIN buzzy_hive_posts p ON p.id = f.need_id WHERE f.hive = $1 AND f.state = 'waiting' AND p.state <> 'open'
       AND NOT EXISTS (SELECT 1 FROM buzzy_hive_trades t WHERE t.need_id = p.id AND t.state = 'agreeing')`, [hive]);
  assert.deepEqual(offers, [], "an offer that waits and can never be taken");
  const posts = await run(`
    SELECT p.id FROM buzzy_hive_posts p WHERE p.hive = $1 AND p.state = 'asking' AND NOT EXISTS (SELECT 1 FROM buzzy_hive_asks a WHERE a.state = 'waiting' AND p.id IN (a.need_id, a.skill_id))`, [hive]);
  assert.deepEqual(posts, [], "something that waits for a yes nobody is asked for");
}

/** The same Hive a while later. */
export async function later(run: Run, hive: string, seconds: number): Promise<void> {
  for (const t of ["posts", "offers", "trades"]) {
    await run(`UPDATE buzzy_hive_${t} SET created_at = created_at - make_interval(secs => $2::float8), updated_at = updated_at - make_interval(secs => $2::float8) WHERE hive = $1`, [hive, seconds]);
  }
  await run(`UPDATE buzzy_hive_trades SET next_at = next_at - make_interval(secs => $2::float8) WHERE hive = $1`, [hive, seconds]);
  await run(`UPDATE buzzy_privacy_mode SET updated_at = updated_at - make_interval(secs => $2::float8) WHERE user_id IN (SELECT user_id FROM buzzy_hive_installs WHERE hive = $1)`, [hive, seconds]);
  await run(`UPDATE buzzy_hive_posts SET ends_at = ends_at - make_interval(secs => $2::float8) WHERE hive = $1`, [hive, seconds]);
  await run(`UPDATE buzzy_hive_asks SET created_at = created_at - make_interval(secs => $2::float8), decided_at = decided_at - make_interval(secs => $2::float8) WHERE hive = $1`, [hive, seconds]);
}

/**
 * A database that is lost at one query. "before": the query never got there. "after": it was done, and
 * the answer never came back. `asked` are the queries so far, so a caller knows when to stop.
 */
export function breaksAt(run: Run, at: number, how: "before" | "after"): { sql: Sql; asked: string[] } {
  const asked: string[] = [];
  const sql = sqlOver(async (text, params) => {
    const mine = asked.push(text) === at;
    if (mine && how === "before") throw Object.assign(new Error("connection lost"), { code: "08006" });
    const rows = await run(text, params);
    if (mine) throw Object.assign(new Error("connection lost"), { code: "08006" });
    return rows;
  });
  return { sql, asked };
}

/** For a read it makes no difference whether it broke off before or after. */
export const writes = (text: string): boolean => /\b(?:INSERT INTO|UPDATE|DELETE FROM)\s+buzzy_/i.test(text);

/**
 * Tries `once` with every query broken off in turn. It gets the broken database, and says when it is
 * done which queries were asked (breaksAt().asked). A few at a time, each in a Hive of its own.
 */
export async function everyQuery(once: (at: number, how: "before" | "after") => Promise<string[]>): Promise<{ queries: number; tried: number }> {
  const whole = await once(1e9, "before");
  // A read that fails before anything was written has done nothing: the first of those stands for all.
  const first = whole.findIndex(writes);
  const plan = whole.flatMap((text, i) => i > 0 && i < first ? [] : [[i + 1, "before"] as const, ...(writes(text) ? [[i + 1, "after"] as const] : [])]);
  const left = [...plan];
  await Promise.all(Array.from({ length: 6 }, async () => {
    for (let next = left.shift(); next; next = left.shift()) {
      try { await once(next[0], next[1]); }
      catch (e) { left.length = 0; const at = `[query ${next[0]} of ${whole.length}, ${next[1]}: ${whole[next[0] - 1]!.replace(/\s+/g, " ").slice(0, 90)}…]`; (e as Error).stack = `${at}\n${(e as Error).stack}`; throw e; }
    }
  }));
  return { queries: whole.length, tried: plan.length };
}

/** Seeded numbers from 0 to 1 (mulberry32). */
export function seeded(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** What would have gone to the server's log while `fn` ran. */
export async function logged(fn: () => Promise<void>): Promise<string> {
  const said: string[] = [];
  const keep = { error: console.error, warn: console.warn, log: console.log };
  const take = (...a: unknown[]) => { said.push(a.map((x) => (x instanceof Error ? x.stack : typeof x === "string" ? x : JSON.stringify(x))).join(" ")); };
  Object.assign(console, { error: take, warn: take, log: take });
  try { await fn(); } finally { Object.assign(console, keep); }
  return said.join("\n");
}
