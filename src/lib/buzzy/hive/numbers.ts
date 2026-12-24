/**
 * The numbers a need, an offer and a trade go by. Each is drawn at random when the thing is made and
 * belongs to that thing, never to a person: nothing is counted up, derived or reused.
 */
import { randomBytes, randomInt } from "node:crypto";

/** "7402913": seven digits, so it reads as a number and says nothing. */
export const oneTimeNumber = (): string => String(randomInt(1_000_000, 10_000_000));

/** An id that can be handed out: "of_4f1c…". Random, so two of them can't be put in order. */
export const freshId = (kind: "in" | "nd" | "sk" | "of" | "tr" | "ak" | "nt"): string => `${kind}_${randomBytes(12).toString("hex")}`;

export const isId = (v: unknown): v is string => typeof v === "string" && /^[a-z]{2}_[0-9a-f]{24}$/.test(v);

/** The nearest step that isn't lower, or the highest there is. */
export function stepUp(steps: readonly number[], n: number): number {
  return steps.find((s) => s >= n) ?? steps[steps.length - 1]!;
}
/** The nearest step that isn't higher. */
export function stepDown(steps: readonly number[], n: number): number {
  let out = steps[0]!;
  for (const s of steps) if (s <= n) out = s;
  return out;
}
