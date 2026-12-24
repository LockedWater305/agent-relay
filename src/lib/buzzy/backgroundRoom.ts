/**
 * How much may BeeZilla spend between conversations, right now?
 *
 * In setup a person chooses a level: 0, 3, 7, 10, 15 or 20 percent of the AI use they pay for each
 * month. That level is a ceiling and never a target, and most of the time the answer is nothing.
 * Everything that would cost anything with nobody asking for it has to ask backgroundRoom() first,
 * and to record what it spent under BACKGROUND_SCOPE in the usage ledger, so that the next question
 * counts it. Today nothing does: scripts/test-sweep-background-room.ts fails as soon as something
 * starts, until the screens that say "nothing spends it yet" are changed with it.
 *
 * Pure: no database, no network, no clock of its own. Whatever can't be read is an answer of 0.
 */
import { isLevel } from "./setupSteps";

/** The scope of a model call that nobody asked for, in bz_usage_ledger. Nothing writes it yet. */
export const BACKGROUND_SCOPE = "background";
/** Under this a month there is too little to be worth anybody's while. */
export const WORTH_IT_CENTS = 2000;
/** What is left over is only known near the end of a plan: this many days before it renews. */
export const NEAR_END_DAYS = 5;

export interface RoomQuestion {
  /** The percentage they chose in setup, null when they haven't. */
  level: unknown;
  mode: unknown;
  /** "plan": paid by the month, and what isn't used is lost. "use": every call costs money. */
  billing: unknown;
  /** What the plan costs a month. For "use": what an ordinary month costs. In cents. */
  monthlyValueCents: unknown;
  /** Everything used since the plan last renewed, background work included. In cents. */
  usedCents: unknown;
  /** The part of it that was background work. In cents. */
  backgroundCents: unknown;
  /** When the plan starts again. Not asked for "use": nothing is left over there. */
  renewsAt?: unknown;
  /** For "use" only: the most dollars a month the person named themselves, in cents. */
  amountCents?: unknown;
  now: Date;
}

export type RoomWhy =
  | "lockdown" | "mode_unread" | "no_level" | "level_zero" | "level_unread" | "billing_unread" | "value_unread"
  | "small" | "use_unread" | "renewal_unread" | "too_early" | "nothing_left" | "level_used" | "no_amount" | "room";

export interface Room { cents: number; why: RoomWhy }

const amount = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : null);
const timeOf = (v: unknown): number | null => {
  const t = v instanceof Date ? v.getTime() : typeof v === "string" && v ? new Date(v).getTime() : NaN;
  return Number.isFinite(t) ? t : null;
};
const none = (why: RoomWhy): Room => ({ cents: 0, why });

export function backgroundRoom(q: RoomQuestion): Room {
  if (q.mode === "lockdown") return none("lockdown");
  if (q.mode !== "advocate" && q.mode !== "open") return none("mode_unread");
  if (q.level === null || q.level === undefined) return none("no_level");
  if (!isLevel(q.level)) return none("level_unread");
  if (q.level === 0) return none("level_zero");
  if (q.billing !== "plan" && q.billing !== "use") return none("billing_unread");

  const value = amount(q.monthlyValueCents);
  if (value === null) return none("value_unread");
  if (value < WORTH_IT_CENTS) return none("small");
  const used = amount(q.usedCents), background = amount(q.backgroundCents);
  if (used === null || background === null) return none("use_unread");

  let ceiling = (value * q.level) / 100;
  let left = Infinity;
  if (q.billing === "use") {
    // A percentage of a bill nobody has seen yet is no limit. The person names dollars, or it is nothing.
    const named = amount(q.amountCents);
    if (named === null || named === 0) return none("no_amount");
    ceiling = Math.min(ceiling, named);
  } else {
    const renews = timeOf(q.renewsAt), now = timeOf(q.now);
    if (renews === null || now === null || renews <= now) return none("renewal_unread");
    if (renews - now > NEAR_END_DAYS * 86_400_000) return none("too_early");
    left = value - used;
    if (left < 1) return none("nothing_left");
  }
  const room = Math.floor(Math.min(ceiling - background, left));
  return room >= 1 ? { cents: room, why: "room" } : none("level_used");
}

/** The same answer as one sentence for the person. */
export function roomSays(room: Room): string {
  switch (room.why) {
    case "room": return `Right now background work could use up to $${(room.cents / 100).toFixed(2)}.`;
    case "lockdown": return "Right now it could use nothing, because Lockdown is on.";
    case "no_level": return "Right now it could use nothing, because you haven't chosen an amount.";
    case "level_zero": return "Right now it could use nothing, because you chose 0.";
    case "small": return `Right now it could use nothing: under about $${WORTH_IT_CENTS / 100} a month it isn't worth it.`;
    case "too_early": return `Right now it could use nothing. It waits for the last ${NEAR_END_DAYS} days before your plan renews, to use only what is left over.`;
    case "nothing_left": return "Right now it could use nothing, because nothing is left of your plan.";
    case "level_used": return "Right now it could use nothing more: the amount you chose is used up.";
    case "no_amount": return "Right now it could use nothing: your own AI key is billed by use, and there is no amount in dollars for it.";
    case "renewal_unread": return "Right now it could use nothing, because BeeZilla can't see when your plan renews.";
    default: return "Right now it could use nothing, because BeeZilla can't see how much of your plan is used.";
  }
}
