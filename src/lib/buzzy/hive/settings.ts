/**
 * The switch and the numbers of trading between installs. One place, so each is one line to change.
 *
 * HIVE_REAL_TRADING is off, in code and not in a setting: no environment variable, account or
 * request can turn it on. While it is off every account has a practice Hive of its own, the other
 * installs in it are made up, the honey is made up, and no account ever meets another. Turning it on
 * is not only this line: hiveOf() refuses, because a shared Hive and real honey are not built.
 */

export const HIVE_REAL_TRADING: boolean = false;

/** Which Hive an account is in. */
export function hiveOf(userId: string): string {
  if (HIVE_REAL_TRADING) throw new Error("Real trading in the Hive is not built.");
  return `practice:${userId}`;
}

/** Made-up honey each install starts with. */
export const START_HONEY = 100;

/** BeeZilla's part of a sale, in hundredths of a percent (2000 = 20 in 100, the store's own default). */
export const BEE_CUT_BP = 2000;

/** A kind of work is traded only when at least this many installs in the Hive offer it. */
export const CROWD_MIN = 20;

/** Terms and track records are shown only when at least this many installs show exactly the same. */
export const ALIKE_MIN = 5;

/**
 * How many offers for one kind of work an install makes in 30 days. Whoever offers a lot can be told
 * apart by that alone: with thousands of offers to compare, three for one kind already helped. Not
 * used in a practice Hive, where nobody is there to compare them.
 */
export const SAME_KIND_A_MONTH = 2;

/** How many made-up installs a practice Hive has. */
export const MADE_UP_INSTALLS = 60;

export const MAX_OPEN_NEEDS = 5;
export const MAX_OPEN_SKILLS = 5;
/** The most needs, skills and looks one install may start in a day. */
export const MAX_NEW_A_DAY = 40;
export const MAX_HONEY = 500;
/** A signal goes away by itself after this many days. */
export const SIGNAL_DAYS = 30;
/** An agreement nobody answers, and work nobody looks at. */
export const AGREE_DAYS = 3;
export const LOOK_AT_DAYS = 7;

/** How often a made-up buyer first asks a person for less, from 0 to 1. The app uses it; tests say their own. */
export const PRACTICE_COUNTERS = 0.3;

/**
 * Amounts, days and honey go out in these steps only. "37 honey" would be a fingerprint; "40 or
 * less" is something many people say.
 */
export const AMOUNTS = [1, 2, 3, 5, 10, 20, 50] as const;
export const DAYS = [1, 3, 7, 14, 30] as const;
export const HONEY_STEPS = [0, 5, 10, 20, 40, 80, 160, 320, 500] as const;

/** How fast a practice Hive moves, in seconds. The real one would take hours, at random moments. */
export interface Pace {
  /** A signal shows up at a random moment within this many seconds. */
  showWithin: number;
  /** How long offers are collected before BeeZilla suggests one. */
  gather: number;
  /** How long a made-up install takes to agree, to make something and to look at it. */
  work: number;
  /** The shortest time between two moves of one Hive. */
  moveEvery: number;
}
export const PRACTICE_PACE: Pace = { showWithin: 4, gather: 6, work: 5, moveEvery: 1 };
