/**
 * What BeeZilla may do without asking (src/lib/buzzy/approvals.ts): the deciding itself, with no
 * database. Every stored answer against every category, in Lockdown and out of it; the kinds that
 * are always asked; limits; a new month; stored values that make no sense; and the words.
 *
 * Run: npx tsx scripts/test-sweep-approvals.ts   (run by run-sweep-tests.mjs)
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  ANSWERS, CATEGORIES, MAX_LIMIT_HONEY, SAFEST_RISK, categoryOf, mayDo,
  type ApprovalRow, type Category, type Verdict,
} from "../src/lib/buzzy/approvals";

let pass = 0;
let fail = 0;
const ok = (name: string, fn: () => void) => {
  try { fn(); pass++; console.log(`  ok   ${name}`); }
  catch (e) { fail++; console.log(`  FAIL ${name}: ${(e as Error).message}`); }
};

const NOW = new Date("2027-01-15T12:00:00Z");
const row = (answer: unknown, extra: Partial<ApprovalRow> = {}): ApprovalRow =>
  ({ answer, limit_honey: null, limit_count: null, used_month: null, used_honey: 0, used_count: 0, ...extra });
const cat = (id: string): Category => { const c = categoryOf(id); assert.ok(c, id); return c; };
const goes = (v: Verdict) => v === "go" || v === "go_and_tell";
const free = { locked: false, now: NOW };

console.log("\nApprovals: the deciding\n");

ok("the categories, their risks and what is possible for each", () => {
  const want: [string, number, boolean, boolean, string | null][] = [
    ["cheaper_way", 1, true, true, null], ["hive_look", 2, true, true, null], ["look_through", 3, true, true, null], ["web_search", 3, false, true, null],
    ["hive_take_free", 4, true, true, null], ["security_check", 4, true, true, null], ["hive_seek", 5, true, true, null],
    ["hive_buy", 6, true, true, "honey"], ["hive_offer", 7, true, true, null], ["hive_work", 8, true, true, "count"], ["hive_swap", 8, true, true, "count"],
    ["security_fix", 8, false, false, null], ["cloud_push", 9, false, false, null], ["share_board", 9, false, false, null],
    ["send_file", 9, false, false, null], ["open_mode", 10, false, false, null], ["real_money", 10, false, false, null],
    ["anything_private", 10, false, false, null],
  ];
  assert.deepEqual(CATEGORIES.map((c) => [c.id, c.risk, c.here, c.canBeGeneral, c.limited]), want);
  assert.equal(SAFEST_RISK, 1);
  // The only two that Lockdown doesn't pause. Both read this account and nothing else (test-sweep-checkup.ts).
  assert.deepEqual(CATEGORIES.filter((c) => c.staysHere).map((c) => c.id), ["cheaper_way", "security_check"]);
});

ok("every answer in every category, in Lockdown and out of it", () => {
  let n = 0;
  for (const c of CATEGORIES) for (const answer of [undefined, ...ANSWERS]) for (const locked of [false, true]) {
    const stored = answer === undefined ? null : row(answer, c.limited === "honey" ? { limit_honey: 100 } : {});
    const want: Verdict =
      locked && !["cheaper_way", "security_check"].includes(c.id) ? "paused"
      : answer === "never" ? "no"
      : !c.canBeGeneral ? "ask"
      : answer === "general" ? "go_and_tell"
      : answer === "dont_ask" ? "go"
      : "ask";
    assert.equal(mayDo(c, stored, { locked, honey: 10, now: NOW }), want, `${c.id} ${answer} locked=${locked}`);
    assert.equal(mayDo(c.id, stored, { locked, honey: 10, now: NOW }), want, `${c.id} by its id`);
    n++;
  }
  assert.equal(n, 18 * 5 * 2);
});

ok("real money, sending things out and anything private can never go, whatever is stored", () => {
  const always = CATEGORIES.filter((c) => !c.canBeGeneral);
  assert.equal(always.length, 7);
  for (const c of always) for (const answer of ["general", "dont_ask", "yes", true]) {
    const stored = row(answer, { limit_honey: MAX_LIMIT_HONEY, limit_count: 1000 });
    assert.equal(mayDo(c, stored, { ...free, honey: 0 }), "ask", c.id);
    // Nor by handing in a category that claims otherwise: the list here is what counts.
    assert.equal(mayDo({ ...c, canBeGeneral: true }, stored, { ...free, honey: 0 }), "ask", c.id);
  }
});

ok("Lockdown wins over everything, and not knowing counts as Lockdown", () => {
  assert.equal(mayDo("no_such_thing", null, { locked: true }), "paused");
  assert.equal(mayDo("hive_look", row("never"), { locked: true }), "paused");
  assert.equal(mayDo("hive_look", row("dont_ask"), { locked: undefined as unknown as boolean }), "paused");
  // Nor by handing in a category that says it stays here: the list is what counts.
  assert.equal(mayDo({ ...cat("hive_look"), staysHere: true }, row("dont_ask"), { locked: true }), "paused");
});

ok("a kind nobody knows is asked", () => {
  for (const id of ["no_such_thing", "", "__proto__", "constructor", null, undefined]) {
    assert.equal(mayDo(id, row("dont_ask"), free), "ask", String(id));
  }
});

ok("buying: no amount set, or no price said, is asked", () => {
  const c = cat("hive_buy");
  for (const answer of ["general", "dont_ask"]) {
    assert.equal(mayDo(c, row(answer), { ...free, honey: 1 }), "ask");
    assert.equal(mayDo(c, row(answer), { ...free, honey: 0 }), "ask");
    for (const honey of [undefined, -1, 1.5, Number.NaN, Infinity, "5" as unknown as number, MAX_LIMIT_HONEY + 1]) {
      assert.equal(mayDo(c, row(answer, { limit_honey: MAX_LIMIT_HONEY }), { ...free, honey }), "ask", String(honey));
    }
  }
});

ok("buying: up to the limit and not one drop over", () => {
  const c = cat("hive_buy");
  const used = (n: number) => row("dont_ask", { limit_honey: 50, used_month: "2027-01-01", used_honey: n, used_count: 1 });
  assert.equal(mayDo(c, used(0), { ...free, honey: 50 }), "go");
  assert.equal(mayDo(c, used(0), { ...free, honey: 51 }), "ask");
  assert.equal(mayDo(c, used(40), { ...free, honey: 10 }), "go");
  assert.equal(mayDo(c, used(40), { ...free, honey: 11 }), "ask");
  // A limit that was lowered under what is already used.
  assert.equal(mayDo(c, used(60), { ...free, honey: 0 }), "ask");
});

ok("work: as many as the limit, and no limit means no limit", () => {
  const c = cat("hive_work");
  const used = (n: number, limit: number | null) => row("general", { limit_count: limit, used_month: "2027-01-01", used_count: n });
  assert.equal(mayDo(c, used(2, 3), free), "go_and_tell");
  assert.equal(mayDo(c, used(3, 3), free), "ask");
  assert.equal(mayDo(c, used(0, 0), free), "ask");
  assert.equal(mayDo(c, used(999_999, null), free), "go_and_tell");
});

ok("a count limit holds wherever one is stored", () => {
  assert.equal(mayDo("hive_look", row("dont_ask", { limit_count: 2, used_month: "2027-01-01", used_count: 2 }), free), "ask");
  assert.equal(mayDo("hive_buy", row("dont_ask", { limit_honey: 100, limit_count: 2, used_month: "2027-01-01", used_count: 2 }), { ...free, honey: 1 }), "ask");
});

ok("a new month starts from nothing, by the clock in UTC", () => {
  const c = cat("hive_buy");
  const full = (month: unknown) => row("dont_ask", { limit_honey: 50, used_month: month, used_honey: 50, used_count: 9 });
  const at = (iso: string) => ({ locked: false, honey: 50, now: new Date(iso) });
  assert.equal(mayDo(c, full("2027-01-01"), at("2027-01-31T23:59:59Z")), "ask");
  assert.equal(mayDo(c, full("2027-01-01"), at("2027-02-01T00:00:00Z")), "go");
  assert.equal(mayDo(c, full("2027-01-01"), at("2027-01-31T20:00:00-06:00")), "go", "already February in UTC");
  assert.equal(mayDo(c, full("2026-12-01"), at("2027-01-01T00:00:00Z")), "go", "across a year");
  assert.equal(mayDo(c, full(new Date("2027-01-01T00:00:00Z")), at("2027-01-15T00:00:00Z")), "ask", "a Date from the driver");
  assert.equal(mayDo(c, full(new Date("2026-12-01T00:00:00Z")), at("2027-01-15T00:00:00Z")), "go", "a Date from the driver");
  // A month that is missing, unreadable or still to come doesn't wipe the counts.
  for (const month of [null, "", "soon", 5, new Date("nope"), "2027-02-01"]) {
    assert.equal(mayDo(c, full(month), at("2027-01-15T00:00:00Z")), "ask", String(month));
  }
});

ok("stored values that make no sense are asked", () => {
  for (const c of CATEGORIES) {
    for (const answer of ["yes", "GENERAL", "general ", "", null, undefined, 1, true, {}, ["general"]]) {
      assert.equal(mayDo(c, row(answer, { limit_honey: 100 }), { ...free, honey: 1 }), "ask", `${c.id} ${JSON.stringify(answer)}`);
    }
  }
  for (const bad of [-1, 1.5, Number.NaN, Infinity, "5", undefined, {}]) {
    for (const field of ["limit_honey", "limit_count", "used_honey", "used_count"] as const) {
      const stored = row("dont_ask", { limit_honey: 100, limit_count: 100, used_month: "2027-01-01", [field]: bad });
      assert.ok(!goes(mayDo("hive_buy", stored, { ...free, honey: 1 })), `${field} ${String(bad)}`);
    }
  }
});

ok("the words: one plain sentence each, and nothing from the inside", () => {
  assert.equal(new Set(CATEGORIES.map((c) => c.id)).size, CATEGORIES.length);
  assert.equal(new Set(CATEGORIES.map((c) => c.name)).size, CATEGORIES.length);
  for (const c of CATEGORIES) {
    assert.match(c.does, /^BeeZilla [^.]+\.$/, `${c.id}: one sentence that starts with BeeZilla`);
    assert.match(c.name, /^[A-Z][^.]+$/, c.id);
    for (const words of [c.name, c.does]) {
      assert.doesNotMatch(words, /[_{}<>`$]|\bid\b|general|dont|category|risk|install|lockdownNow|sql|table|server|api\b|practice|approval/i, `${c.id}: ${words}`);
      for (const other of CATEGORIES) if (other.id.includes("_")) assert.ok(!words.includes(other.id), `${c.id} names ${other.id}`);
    }
    assert.ok(Number.isInteger(c.risk) && c.risk >= 1 && c.risk <= 10, c.id);
  }
});

ok("the two routes are registered before the one that catches the rest", () => {
  const config = readFileSync(join(process.cwd(), "vite.config.ts"), "utf8");
  const at = (route: string) => config.indexOf(`route: "${route}"`);
  const rest = at("/api/buzzy/**");
  assert.ok(rest > 0);
  for (const route of ["/api/buzzy/approvals", "/api/buzzy/approvals/**"]) {
    assert.ok(at(route) > 0 && at(route) < rest, route);
    assert.match(config.slice(at(route), at(route) + 160), /handler: "\.\/src\/lib\/buzzy\/approvals\.nitro\.ts"/);
  }
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
