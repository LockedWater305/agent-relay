/**
 * Work for work: the rules of a swap, with no database in sight. swapDeals.ts carries them out, and
 * scripts/test-sweep-hive-swap-rules.ts walks every path there is and compares the two.
 *
 * A swap is one trade with two parts. BeeZilla keeps a part that is handed in, and the other side
 * gets nothing but its kind and its number of pieces, until both parts are in and both sides have
 * said that what came is good. So work changes hands in one way only, both parts in the same
 * moment, and whatever else happens each side keeps its own:
 *
 *   what happens                        the trade      what each side has       why it says
 *   ------------------------------------------------------------------------------------------------
 *   the maker says no, or doesn't answer
 *     within AGREE_DAYS                 called_off     nothing was made         seller_said_no, no_answer
 *   one hands in, the other never does  returned       its own, never shown     swap_late, AGREE_DAYS after
 *                                                                               the longer of the two times
 *   one stops while a part is missing   returned       its own, never shown     swap_stopped
 *   one says what came isn't good       returned       its own, not released    the reason it gave
 *   one never looks, or never answers   returned       its own, not released    swap_unseen, after LOOK_AT_DAYS
 *   both say it's good                  done           the other's part
 *   Lockdown on either side, agreeing   called_off     nothing was made         stopped
 *   Lockdown on either side, later      stands still   as it was: no part is handed in, looked at,
 *                                                      sent back or stopped, and no deadline ends it.
 *                                                      One that passed meanwhile ends it once Lockdown is off.
 *
 * Silence is never a yes. Nobody has to be trusted to go first, and nobody can hold on to the
 * other's work. What a swap can cost somebody is the time they put in; the screen says so.
 * There is no honey in a swap, so none can be stuck in one, and BeeZilla earns nothing from it.
 */
import { AMOUNTS, HONEY_STEPS } from "./settings";
import type { TradeState } from "./types";

export type Side = "seller" | "buyer";
/** One part: still being made, handed in and kept, or found good by the side that gets it. */
export type Half = "making" | "in" | "good";
export interface SwapNow { state: TradeState; seller: Half; buyer: Half; why: string | null }
export type SwapStep =
  | { do: "agree" | "decline" }
  | { do: "hand_in" | "good" | "send_back" | "stop"; by: Side }
  | { do: "time_up" | "lockdown" };

export const SWAP_START: SwapNow = { state: "agreeing", seller: "making", buyer: "making", why: null };
const other = (s: Side): Side => (s === "seller" ? "buyer" : "seller");

/** What one step makes of a swap, or null when it can't be taken now. `frozen`: either side is in Lockdown. */
export function swapStep(now: SwapNow, step: SwapStep, frozen = false): SwapNow | null {
  const ends = (state: TradeState, why: string): SwapNow => ({ ...now, state, why });
  if (step.do === "lockdown") return now.state === "agreeing" ? ends("called_off", "stopped") : null;
  // A no moves nothing, so nothing holds it back.
  if (step.do === "decline") return now.state === "agreeing" ? ends("called_off", "seller_said_no") : null;
  if (frozen) return null;
  switch (now.state) {
    case "agreeing":
      if (step.do === "agree") return { ...now, state: "making" };
      return step.do === "time_up" ? ends("called_off", "no_answer") : null;
    case "making":
      if (step.do === "hand_in" && now[step.by] === "making") {
        return { ...now, [step.by]: "in", state: now[other(step.by)] === "in" ? "delivered" : "making" };
      }
      if (step.do === "stop") return ends("returned", "swap_stopped");
      return step.do === "time_up" ? ends("returned", "swap_late") : null;
    case "delivered": {
      if (step.do === "time_up") return ends("returned", "swap_unseen");
      if (step.do !== "good" && step.do !== "send_back") return null;
      const got = other(step.by);
      if (now[got] !== "in") return null; // already said it's good, and that stands
      if (step.do === "send_back") return ends("returned", "not_good_enough");
      return { ...now, [got]: "good", state: now[step.by] === "good" ? "done" : "delivered" };
    }
    default: return null;
  }
}

/** Has this side got the other's part? Both have, or neither. */
export const hasTheirs = (now: SwapNow): boolean => now.state === "done";

/** Whose move it is, as `me` sees it. While both are making, it's mine first: I can only do my own part. */
export function swapTurn(now: Pick<SwapNow, "state" | "seller" | "buyer">, me: Side): "you" | "them" | null {
  if (now.state === "agreeing") return me === "seller" ? "you" : "them";
  if (now.state === "making") return now[me] === "making" ? "you" : "them";
  if (now.state === "delivered") return now[other(me)] === "in" ? "you" : "them";
  return null;
}

/**
 * How many pieces are worth about as much, going by what each side asks in honey for one piece. In
 * the same steps as every amount. Null when one side is free, or when even the nearest step would
 * give one side more than twice what the other gives.
 */
export function swapFor(get: { honey: number; amount: number }, giveHoney: number): { amount: number; worth: number } | null {
  const asked = get.honey * get.amount;
  if (!(asked > 0) || !(giveHoney > 0)) return null;
  let amount: number = AMOUNTS[0];
  for (const a of AMOUNTS) if (Math.abs(a * giveHoney - asked) < Math.abs(amount * giveHoney - asked)) amount = a;
  const worth = amount * giveHoney;
  return worth > asked * 2 || asked > worth * 2 ? null : { amount, worth };
}

/**
 * What somebody may ask for instead, once: a lower price in the usual steps, or fewer pieces in
 * return. The nearest first. Anything in between would be a number nobody else says.
 */
export const lessHoney = (honey: number, amount: number): number[] =>
  HONEY_STEPS.filter((h) => h > 0 && h * amount < honey).map((h) => h * amount).reverse();
export const fewerPieces = (pieces: number): number[] => AMOUNTS.filter((a) => a < pieces).reverse();

/** A made-up maker takes less down to half of what it asked. A person decides for themselves. */
export const madeUpTakes = (asked: number, less: number): boolean => less * 2 >= asked;
