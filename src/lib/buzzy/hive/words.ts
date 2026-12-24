/**
 * Every sentence trading in the Hive says, and what of a need or a skill goes out. All of it is put
 * together from the catalogue and from numbers, so there is no place where a person's own words, a
 * name or a client could slip in.
 */
import type { SkillKind } from "./catalogue";
import type { Pay, TrackRecord } from "./types";

const many = (s: SkillKind): string => `${s.piece}s`;
const oneOrMore = (n: number, one: string): string => (n === 1 ? `1 ${one}` : `${n} ${one}s`);
const inDays = (d: number): string => (d === 1 ? "within a day" : `within ${d} days`);

/** What others read. Not in it: the most this person would pay, or what matters to them. Makers aren't told either. */
export function needWords(s: SkillKind, n: { amount: number; days: number; pay: Pay; swap?: "only" | "also" | null }): string {
  // Which work somebody would give in return is not in here: only the maker they pick is told.
  const price = n.swap === "only" || n.pay === "swap" ? "For work in return."
    : n.swap ? (n.pay === "free" ? "Free or for work in return." : "Free, for honey or for work in return.")
    : n.pay === "free" ? "Free only." : n.pay === "honey" ? "For honey." : "Free or for honey.";
  return `Looking for ${s.name}: ${oneOrMore(n.amount, s.piece)}, ${inDays(n.days)}. ${price}`;
}

export function skillWords(s: SkillKind, t: { honey: number; days: number; record: TrackRecord | null; swaps?: boolean }): string {
  const price = t.honey === 0 ? "free" : `${t.honey} honey for each ${s.piece}${t.swaps ? ", or about as much work in return" : ""}`;
  return `Offers ${s.name}: ${price}, ${inDays(t.days)}.${recordWords(t.record)}`;
}

export function recordWords(r: TrackRecord | null): string {
  if (!r) return "";
  return ` ${r.delivered} finished${r.rating ? `, rated ${r.rating}` : ""}.`;
}

export const offerTitle = (s: SkillKind, amount: number): string => oneOrMore(amount, s.piece);

/** The kind somebody makes themselves in a swap: "Swap your logos for infographics". */
type Mine = SkillKind | null | undefined;

/** What the yes is for, in one line, for each category. Each says by itself that it is practice: the line is also read outside the Hive's window. */
export function askLine(category: string, s: SkillKind | null, honey: number, mine?: Mine): string {
  const what = s?.name ?? "work";
  switch (category) {
    case "hive_seek": return `Can I ask the practice Hive for ${what}?`;
    case "hive_look": return `Can I look on the practice Hive for ${what}, once?`;
    case "hive_offer": return `Can I offer your ${what} on the practice Hive?`;
    case "hive_take_free": return `Take free ${what} from a made-up maker?`;
    case "hive_buy": return `Buy ${what} from a made-up maker for ${honey} trial honey?`;
    case "hive_work": return honey > 0 ? `A made-up buyer wants your ${what} for ${honey} trial honey. Do it?` : `A made-up buyer wants your ${what}, for free. Do it?`;
    case "hive_swap": return `Swap your ${mine?.name ?? "work"} for ${what} with a made-up maker?`;
    default: return "Is this all right?";
  }
}

export const lookWords = (s: SkillKind): string => `Who offers ${s.name}? Asked once, and nothing stays behind.`;

/** Told afterwards, when an approval covered it. */
export function doneLine(category: string, s: SkillKind | null, honey: number, mine?: Mine): string {
  const what = s?.name ?? "work";
  switch (category) {
    case "hive_seek": return `Asked the practice Hive for ${what}.`;
    case "hive_look": return `Looked on the practice Hive for ${what}.`;
    case "hive_offer": return `Offered your ${what} on the practice Hive.`;
    case "hive_take_free": return `Took free ${what} from a made-up maker.`;
    case "hive_buy": return `Agreed to buy ${what} from a made-up maker for ${honey} trial honey.`;
    case "hive_work": return honey > 0 ? `Said yes to making ${what} for a made-up buyer, for ${honey} trial honey.` : `Said yes to making ${what} for a made-up buyer, for free.`;
    case "hive_swap": return `Agreed to swap your ${mine?.name ?? "work"} for ${what} with a made-up maker.`;
    default: return "Did something you approved.";
  }
}

/** The rules of a swap in two sentences, wherever somebody says yes to one. */
export const SWAP_KEPT = "BeeZilla keeps both parts until you've both looked and said it's good. If anything goes wrong before that, each keeps their own.";
/** "within 7 days" and who does it, for one part of a swap. */
export const partWords = (who: "You make" | "You get", title: string, days: number, record?: TrackRecord | null): string =>
  `${who} ${title}, ${inDays(days)}.${recordWords(record ?? null)}`;

/** Asking for less, once. `was` and `now` read as "50 trial honey" or "2 logos". */
export const counterLine = (s: SkillKind | null, was: string, now: string): string =>
  `Somebody made up offers ${now}, not ${was}, for your ${s?.name ?? "work"}. All right?`;
export const counterAnswer = (yes: boolean, title: string, was: string, now: string): string => (yes
  ? `They said yes to ${now} for ${title}.` : `They said no to ${now} for ${title}. Their offer of ${was} still stands, yes or no.`);
export const trialHoney = (n: number): string => `${n} trial honey`;
// ── what BeeZilla brings up herself (notice.ts) ──────────────────────────
// Only the person reads these. None of them says what somebody is bad at, and none of it goes out.

/** Asked once, before anything is looked through. */
export const LOOK_THROUGH = {
  line: "May I look through your work for things you could earn honey from, or get done for less?",
  detail: "I look at your finished work and at what you ask for often. What looks personal is left out first, though I can miss something. Nothing is sent anywhere, and I keep only the one idea I want to ask you about. You can change your answer in Approvals.",
};
export const offerIdea = (s: SkillKind): { line: string; detail: string; yes: string } => ({
  line: `You\u2019ve finished several ${many(s)}. Want to offer that on the practice Hive?`,
  detail: `I\u2019ll open the offer, filled in, so you can see what others would see and what it costs them. It says only that you make ${many(s)}, nothing else about you or your work, and it goes out only after your yes there. ${PRACTICE_ASK}`,
  yes: "Show me the offer",
});
export const lookIdea = (s: SkillKind): { line: string; detail: string } => ({
  line: `You often ask for ${many(s)}. May I look on the practice Hive for someone who does them faster or for less?`,
  detail: `What goes out: \u201c${lookWords(s)}\u201d It doesn\u2019t say why, or who asks. ${PRACTICE_ASK}`,
});
/** What a look brought back. `lowest` in trial honey for one piece. */
export const foundLine = (s: SkillKind, n: number): string =>
  (n ? `${n === 1 ? "1 offer" : `${n} offers`} for ${s.name} came back from the practice Hive.` : `Nobody offers ${s.name} on the practice Hive right now.`);
export const foundDetail = (n: number, lowest: number): string =>
  (n ? `The lowest price is ${lowest ? `${lowest} trial honey` : "free"}. ${n === 1 ? "It stays" : "They stay"} in the Hive for a day, and nothing is taken unless you say yes. ${PRACTICE_ASK}` : "You can say what you need in the Hive, and offers can come in later.");

// ── the web, on BeeZilla's own idea (webLook.ts) ──
const MADE_BY: Record<string, string> = { headlines: "write", product_text: "write", research: "do" };
/** Everything that goes out in such a search: fixed words, and none of them the person's. */
export const webWords = (s: SkillKind): string => `faster ways to ${MADE_BY[s.id] ?? "make"} ${s.name}`;
export const webIdea = (s: SkillKind): { line: string; detail: string } => ({
  line: `Search the web for ${webWords(s)}?`,
  detail: `You ask for ${s.name} often. Only these words go to the search service: \u201c${webWords(s)}\u201d. They\u2019re fixed words, and none of them are yours. I\u2019ll show you the first few results, and I do this once a day at most. Yes is for this one search; in Approvals you can say yes to all of them, or never. What you ask me to look up yourself doesn\u2019t wait for this.`,
});
export const webFoundLine = (s: SkillKind): string => `I searched the web for ${webWords(s)}.`;
/** `hits` is cleaned text from outside (webLook.ts). It is marked as that, and shown as plain text only. */
export const webFoundDetail = (hits: readonly { title: string; url: string }[]): string =>
  `These come from the web, and I haven\u2019t opened or checked the pages. Copy what you want to keep: I forget this within a day. ${hits.map((h, i) => `${i + 1}. \u201c${h.title}\u201d ${h.url}`).join(" ")}`;
export const webNothing = (s: SkillKind): { line: string; detail: string } => ({
  line: `I found nothing useful on the web about ${webWords(s)}.`, detail: "Nothing was kept.",
});
export const WEB_FAILED = { line: "The web search didn\u2019t work this time.", detail: "Nothing was kept. I\u2019ll ask you again another day." };

// ── a recipe from their own finished pieces (madeWith.ts) ──
export const recipeName = (s: SkillKind): string => (s.id === "research" ? "How I make market research pages" : `How I ${MADE_BY[s.id] ?? "make"} ${s.name}`);
const numbered = (steps: readonly string[]): string => steps.map((t, i) => `${i + 1}. ${t}.`).join(" ");
export const draftIdea = (s: SkillKind, steps: readonly string[]): { line: string; detail: string; yes: string } => ({
  line: `Keep the usual steps behind your ${many(s)} as a recipe?`,
  detail: `I put this together from the tools used for ${many(s)} you finished: ${numbered(steps)} It\u2019s only the kinds of steps, with no words, names or files of yours. If you keep it, it\u2019s one of your own recipes, to use, delete, or add to an offer. Nothing goes out.`,
  yes: "Keep",
});
export const draftKept = (s: SkillKind): { line: string; detail: string } => ({
  line: `It\u2019s with your recipes now: \u201c${recipeName(s)}\u201d.`, detail: "You can use it on a board, delete it, or pick it under \u201cMade with\u201d when you offer that work. Others never see it.",
});
/** How it reads in the offer's list of flows, where it isn't theirs yet. */
export const draftTitle = (s: SkillKind): string => `BeeZilla\u2019s draft: ${recipeName(s)}`;

/** Told to somebody whose offer a made-up buyer passed over. `why` only when it is true of the offer that was picked. */
export const passedOver = (s: SkillKind): string => `A made-up buyer looked at your offer for ${s.name} and picked another one.`;
export const passedOverWhy = (why: { less: boolean; rated: boolean }): string =>
  (why.less && why.rated ? " The other one asked for less, and is rated higher." : why.less ? " The other one asked for less." : why.rated ? " The other one is rated higher." : "");

export const PRACTICE_NOTE = "This is practice, so there is no file.";
/** After words that would go out, where a question shows them outside the Hive's window. */
export const PRACTICE_ASK = "This is practice: everybody else there is made up.";

export const HONEY_WHY: Record<string, string> = {
  start: "To start with", set_aside: "Set aside for a trade", paid: "Paid for a trade", back: "Came back from a trade", earned: "Earned",
};
export const TRADE_WHY: Record<string, string> = {
  not_what_was_asked: "It wasn't what was asked for.",
  not_good_enough: "It wasn't good enough.",
  too_late: "It came too late.",
  // A no and Lockdown read the same on purpose: nobody is told that somebody switched Lockdown on.
  seller_said_no: "It ended before anything moved.",
  no_answer: "Nobody answered in time.",
  not_looked_at: "Nobody looked at it in time.",
  not_enough_honey: "There wasn't enough honey.",
  stopped: "It ended before anything moved.",
  // The same whichever side let it run out.
  swap_late: "Both parts weren't in, in time.",
  swap_unseen: "Not both of you looked in time.",
  swap_stopped: "It was stopped before both parts were in.",
};
export const RETURN_REASONS = ["not_what_was_asked", "not_good_enough", "too_late"] as const;

export const SAYS = {
  lockdown: "Lockdown is on, so nothing goes to the Hive and nothing comes from it.",
  unread: "Your privacy mode couldn't be read, so nothing goes to the Hive right now. Try again in a moment.",
  bad: "BeeZilla couldn't read that. Nothing went out.",
  unknown: "BeeZilla doesn't trade that kind of work yet. Pick one from the list. Nothing went out.",
  private: "That may hold something private, so nothing went out. Pick the kind of work from the list instead.",
  notFound: "That isn't here any more.",
  answered: "That was already answered.",
  notNow: "That can't be done now.",
  tooMany: "That's as many as you can have open at once. Stop one first.",
  tooManyToday: "That's enough for one day. Try again tomorrow.",
  honey: "You don't have enough honey for that.",
  recipesFull: "You have 100 recipes. Delete one to make room, then try again.",
  flowGone: "That flow can't be used here. Pick another one, or none. Nothing went out.",
  never: "You chose \"never\" for this in Approvals. Change it there first.",
  always: "BeeZilla asks about this one each time.",
  counterOnce: "You can ask for less once. Now it's yes or no.",
  noSwapSkill: "First offer that on the Hive yourself, for honey. Then you can swap it.",
  sameSwap: "Pick something else to give than what you're looking for.",
  freeSwap: "Put in a price if you want work in return. It says how much work is fair.",
  swapCrowd: "Too few others take work in return for this, so an offer would stand out. Nothing went out.",
  crowd: "Too few others offer this kind of work, so an offer would stand out. Nothing went out.",
  price: (prices: readonly number[]) => (prices.length
    ? `Few others ask that price, so someone could tell your offers belong together. These don't stand out: ${prices.join(", ")}.`
    : "Few others offer that many days, so someone could tell your offers belong together. Try 7 days or fewer."),
} as const;
