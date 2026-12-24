/**
 * Everything under /api/buzzy/hive/ (the window's own GET /api/buzzy/hive, the agents' exchanges,
 * stays in chat.nitro.ts). In Lockdown a read shows an empty Hive that says why, and a write is
 * refused, both before anything else is looked at. A mode that can't be read stops both too, but it
 * isn't called Lockdown, and what the person has up stays up.
 */
import type { Sql } from "@/lib/db";
import { lockdownState } from "../lockdown";
import { CATALOGUE } from "./catalogue";
import { accept, deliver, giveItBack } from "./deals";
import { draftFlows, draftIn, noticeAnswer, noticeQuestion } from "../notice";
import { keepMadeWith, madeWith, myFlows } from "./madeWith";
import { addNeed, addSkill, answerAsk, answerOffer, askForLess, look, refuse, Refusal, skillPreview, stopPost, type Outcome } from "./market";
import { leaveHive, move } from "./move";
import { isId } from "./numbers";
import { myInstall, purseOf, type Actor, type HiveOptions, type PostRow } from "./store";
import { handIn, sayGood, sendBack, stopSwap } from "./swapDeals";
import type { Reply } from "./types";
import { askViews, emptyMarket, honeyLines, marketView, needView, offerView, questionFor, readOffer, readTrade, skillView } from "./views";
import { RETURN_REASONS, SAYS } from "./words";

const reply = (status: number, body: Record<string, unknown>): Reply => ({ status, body });
const mySkill = async (sql: Sql, me: Actor, p: PostRow) => skillView(p, (await madeWith(sql, me.userId, [p.id])).get(p.id) ?? null);

async function outcome(sql: Sql, me: Actor, did: Partial<Outcome>): Promise<Record<string, unknown>> {
  const purse = await purseOf(sql, me.id);
  return {
    ok: true, honey: purse.honey,
    ...(did.need ? { need: needView(did.need, true) } : {}),
    ...(did.skill ? { skill: await mySkill(sql, me, did.skill) } : {}),
    ...(did.offerId ? { offer: await readOffer(sql, me, did.offerId) } : {}),
    trade: did.trade ? await readTrade(sql, me, did.trade.id) : null,
    ...(did.found ? { found: did.found.map((f) => offerView(f, false, null)) } : {}),
    ...(did.approval ? { approval: did.approval } : {}),
  };
}

const wordOf = (body: unknown, key: string): unknown => (body && typeof body === "object" ? (body as Record<string, unknown>)[key] : undefined);

export async function hiveRoute(sql: Sql, userId: string, method: string, rest: string, body: unknown, o: HiveOptions = {}): Promise<Reply> {
  try {
    return await answer(sql, userId, method, rest.split("/").filter((p) => p !== ""), body, o);
  } catch (e) {
    if (e instanceof Refusal) return reply(e.status, { ok: false, code: e.code, error: e.message, ...e.extra });
    console.error("[buzzy] hive:", (e as Error)?.message ?? e);
    return reply(503, { ok: false, code: "unavailable", error: "The Hive can't be reached right now. Try again in a moment." });
  }
}

async function answer(sql: Sql, userId: string, method: string, parts: string[], body: unknown, o: HiveOptions): Promise<Reply> {
  const [what, id, act, ...more] = parts;
  const read = method === "GET";
  if (!read && method !== "POST") return reply(405, { ok: false, code: "method_not_allowed", error: "Use GET or POST." });
  if (more.length || (id !== undefined && !isId(id))) throw refuse.notFound();

  if (read && what === "catalogue" && !id) {
    return reply(200, { ok: true, skills: CATALOGUE.map(({ id: skill, name, field, about }) => ({ id: skill, name, field, about })) });
  }
  const lockdown = await lockdownState(sql, userId);
  if (lockdown === "unread") return reply(503, { ok: false, code: "mode_unread", error: SAYS.unread });
  if (lockdown !== "off") {
    // Once more here, in case Lockdown came on in a way that didn't clear up.
    await leaveHive(sql, userId).catch((e) => console.error("[buzzy] hive, leaving:", (e as Error)?.message ?? e));
    if (!read) throw refuse.lockdown();
    if (id) throw refuse.notFound();
    if (what === "market") return reply(200, { ...emptyMarket(SAYS.lockdown) });
    if (what === "honey") return reply(200, { ok: true, locked: true, say: SAYS.lockdown, trial: true, honey: 0, held: 0, lines: [] });
    if (what === "question") return reply(200, { ok: true, locked: true, say: SAYS.lockdown, question: null });
    throw refuse.notFound();
  }
  const me = await myInstall(sql, userId, o);

  if (read) {
    if (id) throw refuse.notFound();
    switch (what) {
      case "market": await move(sql, me, o); return reply(200, { ...(await marketView(sql, me, o)) });
      case "honey": { const p = await purseOf(sql, me.id); return reply(200, { ok: true, trial: true, ...p, lines: await honeyLines(sql, me) }); }
      // What waits in the Hive comes first. With nothing there, what BeeZilla noticed herself.
      case "question": return reply(200, { ok: true, question: (await questionFor(sql, me, o)) ?? (await noticeQuestion(sql, me, o)) });
      // The person's own flows, for the person: what an offer can be made with. Then BeeZilla's drafts.
      case "flows": { const flows = await myFlows(sql, userId); return reply(200, { ok: true, flows: [...flows, ...(await draftFlows(sql, me, flows))] }); }
      default: throw refuse.notFound();
    }
  }

  if (!id) {
    // The first thing somebody does may come before the first look, and then the Hive is still empty.
    await move(sql, me, o);
    if (what === "needs") {
      const r = await addNeed(sql, me, body, o);
      return reply(200, { ok: true, need: needView(r.need, true), ask: r.ask ? (await askViews(sql, me, [r.ask], o))[0] ?? null : null });
    }
    if (what === "skills") {
      // Picking BeeZilla's draft keeps it: it becomes one of their own recipes once the offer is made.
      const draft = await draftIn(sql, me, wordOf(body, "madeWith"));
      const r = await addSkill(sql, me, draft ? { ...(body as object), madeWith: null } : body, o);
      if (draft) await keepMadeWith(sql, userId, r.skill.id, await draft.keep());
      return reply(200, { ok: true, skill: await mySkill(sql, me, r.skill), ask: r.ask ? (await askViews(sql, me, [r.ask], o))[0] ?? null : null });
    }
    if (what === "preview") return reply(200, { ok: true, words: await skillPreview(sql, me, body, o) });
    if (what === "look") {
      const r = await look(sql, me, body, o);
      return reply(200, { ok: true, ask: r.ask ? (await askViews(sql, me, [r.ask], o))[0] ?? null : null, found: r.found?.map((f) => offerView(f, false, null)) ?? null });
    }
    throw refuse.notFound();
  }

  if (what === "asks" && !act) return reply(200, await answered(sql, me, id, body, o));
  if (what === "offers" && act === "answer") {
    // Not a yes and not a no: the offer stays, with a question to its maker.
    if (wordOf(body, "answer") === "less") {
      await askForLess(sql, me, id, wordOf(body, "to"), o);
      return reply(200, await outcome(sql, me, { offerId: id }));
    }
    return reply(200, await outcome(sql, me, await answerOffer(sql, me, id, body, o)));
  }
  if (what === "question" && !act) {
    const say = wordOf(body, "answer");
    const mine = await noticeAnswer(sql, me, id, say, o);
    if (mine) return reply(200, { ok: true, ...mine });
    if (say === "later") {
      const rows = await sql`UPDATE buzzy_hive_asks SET later_until = now() + interval '1 day' WHERE id = ${id} AND install_id = ${me.id} AND state = 'waiting' RETURNING id`;
      if (!rows.length) throw (await sql`SELECT 1 FROM buzzy_hive_asks WHERE id = ${id} AND install_id = ${me.id}`).length ? refuse.answered() : refuse.notFound();
      return reply(200, { ok: true });
    }
    if (say !== "ok" && say !== "no") throw refuse.bad();
    return reply(200, await answered(sql, me, id, { answer: say === "ok" ? "yes" : "no" }, o));
  }
  if (what === "needs" && act === "stop") return reply(200, { ok: true, need: needView(await stopPost(sql, me, "need", id), true) });
  if (what === "skills" && act === "stop") return reply(200, { ok: true, skill: await mySkill(sql, me, await stopPost(sql, me, "skill", id)) });
  if (what === "trades") {
    if (!(await readTrade(sql, me, id))) throw refuse.notFound();
    const done = async (t: unknown) => {
      if (!t) throw refuse.notNow();
      return reply(200, { ok: true, trade: await readTrade(sql, me, id), honey: (await purseOf(sql, me.id)).honey });
    };
    // A honey trade and a swap each have their own step, and each leaves the other's alone.
    if (act === "deliver") return done((await deliver(sql, me, id, o)) ?? (await handIn(sql, me, id, o)));
    if (act === "stop") return done(await stopSwap(sql, me, id));
    if (act === "accept") {
      const stars = wordOf(body, "stars") ?? null;
      if (stars !== null && !(typeof stars === "number" && Number.isInteger(stars) && stars >= 1 && stars <= 5)) throw refuse.bad();
      return done((await accept(sql, me, id, stars as number | null)) ?? (await sayGood(sql, me, id, stars as number | null)));
    }
    if (act === "return") {
      const reason = wordOf(body, "reason");
      if (!(RETURN_REASONS as readonly unknown[]).includes(reason)) throw refuse.bad();
      return done((await giveItBack(sql, me, id, reason as string)) ?? (await sendBack(sql, me, id, reason as string)));
    }
  }
  throw refuse.notFound();
}

async function answered(sql: Sql, me: Actor, id: string, body: unknown, o: HiveOptions): Promise<Record<string, unknown>> {
  const did = await answerAsk(sql, me, id, body, o);
  return { ...(await outcome(sql, me, did)), ask: { id: did.ask.id, category: did.ask.category, answer: did.ask.state } };
}
