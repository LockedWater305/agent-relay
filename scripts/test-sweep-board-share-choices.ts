// Sharing one Idea Board: By link, My business, The world, in each privacy mode, cell by cell
// (docs/decisions/one-board-is-shared-on-its-own-yes.md). Pure rules, no database: what the
// server refuses and what the panel says come from the same function.
// Run: npx tsx scripts/test-sweep-board-share-choices.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  boardShareChoices, modeOf, SAYS, whoReads, whyStopped, worldIsOpen, yesCounts,
  type MadeShare, type ShareFacts, type ShareKey,
} from "../src/lib/buzzy/boardShareRules";

const board = [{ key: "board" as const, label: "Your Idea Board", detail: "2 cards" }];
const older = [{ key: "board" as const, label: "Your Idea Board", detail: "1 card" }];
const share = (key: ShareKey, over: Partial<MadeShare> = {}): MadeShare => ({
  id: "id-" + key, url: "/x/" + key, madeIn: "advocate", pausedAt: "", since: "2026-12-23T10:00:00.000Z", updatedAt: "2026-12-24T10:00:00.000Z", includes: older, ...over,
});
const all = (over: Partial<MadeShare> = {}) => ({ link: share("link", over), business: share("business", over), world: share("world", over) });
const facts = (over: Partial<ShareFacts> = {}): ShareFacts => ({
  mode: "advocate", local: false, worldOpen: false, teamSize: 2, openSince: "", includes: board, cannotCopy: "", made: {}, ...over,
});
const pick = (f: ShareFacts) => Object.fromEntries(boardShareChoices(f).map((c) => [c.key, c])) as Record<ShareKey, ReturnType<typeof boardShareChoices>[number]>;
const cell = (f: ShareFacts) => boardShareChoices(f).map((c) => `${c.key}:${c.on ? "on" : "off"}:${c.available ? "yes" : c.code}`);

assert.deepEqual(boardShareChoices(facts()).map((c) => c.name), ["By link", "My business", "The world"]);

// Nothing shared yet.
assert.deepEqual(cell(facts({ mode: "lockdown" })), ["link:off:privacy_lockdown", "business:off:privacy_lockdown", "world:off:privacy_lockdown"]);
assert.deepEqual(cell(facts({ mode: "advocate" })), ["link:off:yes", "business:off:yes", "world:off:not_open_yet"]);
assert.deepEqual(cell(facts({ mode: "open", openSince: "2026-12-20T00:00:00.000Z" })), ["link:off:yes", "business:off:yes", "world:on:open_shows_all"]);
// The world, once a deployment opens it.
assert.deepEqual(cell(facts({ worldOpen: true })), ["link:off:yes", "business:off:yes", "world:off:yes"]);
assert.deepEqual(cell(facts({ worldOpen: true, mode: "lockdown" }))[2], "world:off:privacy_lockdown");
assert.deepEqual(cell(facts({ worldOpen: true, mode: "open" }))[2], "world:off:open_shows_all", "Open that isn't sharing yet never claims to be");
assert.equal(worldIsOpen({}), false, "off by default");
for (const v of ["", "0", "true", "yes"]) assert.equal(worldIsOpen({ BZ_SHARE_WORLD: v }), false, v);
assert.equal(worldIsOpen({ BZ_SHARE_WORLD: "1" }), true);

// Shared in Advocate: works in Advocate and in Open, never in Lockdown.
assert.deepEqual(cell(facts({ made: all() })), ["link:on:yes", "business:on:yes", "world:off:not_open_yet"], "switching the world off stops what was shared with it");
assert.deepEqual(cell(facts({ made: all(), worldOpen: true })), ["link:on:yes", "business:on:yes", "world:on:yes"]);
assert.deepEqual(cell(facts({ made: all(), mode: "open" })).slice(0, 2), ["link:on:yes", "business:on:yes"]);
assert.deepEqual(cell(facts({ made: all(), mode: "lockdown", worldOpen: true })), ["link:off:privacy_lockdown", "business:off:privacy_lockdown", "world:off:privacy_lockdown"]);
// Shared in Open: works there only. A link from before this existed says 'open' too.
assert.deepEqual(cell(facts({ made: all({ madeIn: "open" }), mode: "open" })).slice(0, 2), ["link:on:yes", "business:on:yes"]);
assert.deepEqual(cell(facts({ made: all({ madeIn: "open" }), worldOpen: true })), ["link:off:yes", "business:off:yes", "world:off:yes"], "it never starts again by itself in Advocate");
// Stopped by Lockdown: off in every mode until a new yes.
for (const mode of ["advocate", "open"] as const) {
  assert.deepEqual(cell(facts({ made: all({ pausedAt: "2026-12-24T09:00:00.000Z" }), mode })).slice(0, 2), ["link:off:yes", "business:off:yes"], mode);
}

// The app on a computer, and a mode that can't be read, share nothing at all.
for (const mode of ["lockdown", "advocate", "open"] as const) {
  assert.deepEqual(cell(facts({ local: true, mode, made: all(), worldOpen: true, openSince: "x" })), ["link", "business", "world"].map((k) => `${k}:off:not_available_here`), mode);
}
assert.deepEqual(cell(facts({ mode: null, made: all(), worldOpen: true })), ["link", "business", "world"].map((k) => `${k}:off:mode_unread`));
assert.equal(modeOf(undefined), "advocate", "nobody who never chose is anything but Advocate");
assert.equal(modeOf("OPEN"), null);
assert.equal(modeOf(""), null);

// No team, and nothing to copy.
assert.deepEqual(cell(facts({ teamSize: 0 })), ["link:off:yes", "business:off:no_team", "world:off:not_open_yet"]);
assert.deepEqual(cell(facts({ cannotCopy: "Empty.", cannotCopyCode: "nothing_to_share", includes: [], made: { link: share("link") } })),
  ["link:on:nothing_to_share", "business:off:nothing_to_share", "world:off:not_open_yet"], "a link stays on while the board is empty, and can be stopped");

// Every refusal says why, in one of our own sentences, and never sends anyone to the Talk bar.
for (const f of [facts({ mode: "lockdown" }), facts({ local: true }), facts({ mode: null }), facts({ teamSize: 0 }), facts({ mode: "open" })]) {
  for (const c of boardShareChoices(f)) {
    assert.equal(c.available, c.reason === "", `${c.key} ${c.code}`);
    assert.ok(c.who.length > 20, "each says who will be able to read it");
  }
}
assert.match(SAYS.lockdown, /Settings/);
for (const s of [...Object.values(SAYS), whoReads("link"), whoReads("business", 1), whoReads("world")]) {
  assert.doesNotMatch(s, /Talk bar|—|always|guarantee|anonymous/i, s);
}
assert.match(whoReads("business", 1), /one person today/);
assert.match(whoReads("business", 3), /3 people today/);

// On: what is listed is the copy others read. Off: what a copy made now would hold.
{
  const c = pick(facts({ made: { link: share("link"), business: share("business", { pausedAt: "x" }) } }));
  assert.deepEqual(c.link.includes, older);
  assert.deepEqual(c.business.includes, board);
  assert.equal(c.link.since, "2026-12-23T10:00:00.000Z");
  assert.equal(c.business.since, "");
  assert.equal(c.link.share!.stopped, "");
  assert.match(c.business.share!.stopped, /Lockdown stopped it.*until you say yes again/);
  assert.equal(c.world.share, null);
}
assert.match(whyStopped("advocate", "open", null), /while you were in Open/);
assert.equal(yesCounts("lockdown", "advocate", null), false);
assert.equal(yesCounts("advocate", undefined, null), false, "a yes of unknown origin counts for nothing");

// The server uses these rules and nothing of its own beside them.
const src = (f: string) => readFileSync(new URL("../src/lib/buzzy/" + f, import.meta.url), "utf8");
const openBoards = src("openBoards.ts");
const setMode = openBoards.slice(openBoards.indexOf("export async function setMode"), openBoards.indexOf("/** GET /api/buzzy/privacy. */"));
const writes = [...setMode.matchAll(/INSERT INTO buzzy_privacy_mode/g)].map((m) => m.index!);
const pauses = [...setMode.matchAll(/await pauseShares/g)].map((m) => m.index!);
assert.equal(writes.length, 2);
assert.ok(pauses[0]! < writes[0]!, "leaving Lockdown for Open stops the shares before Open is written");
assert.ok(pauses[1]! > writes[0]! && pauses[2]! < writes[1]!, "and for every other mode before that mode is written");
assert.match(src("pageShare.ts"), /yesCounts\(modeOf\(r\.mode\), r\.made_in \?\? "open", r\.paused_at\)/, "the public link asks the same rule");
const routes = readFileSync(new URL("../vite.config.ts", import.meta.url), "utf8");
for (const [r, wild] of [["/api/buzzy/board-shares", "/api/buzzy/**"], ["/api/buzzy/board-shares/**", "/api/buzzy/**"], ["/buzzy/b/**", "/buzzy/**"]]) {
  const at = routes.indexOf(`route: "${r}"`);
  assert.ok(at > 0 && at < routes.indexOf(`route: "${wild}"`), `${r} is registered before ${wild}`);
}
console.log("board share choices: every cell of the table holds");
