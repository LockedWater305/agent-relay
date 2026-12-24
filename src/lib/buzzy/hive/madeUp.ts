/**
 * The made-up installs a practice Hive is filled with. Every skill, price and record in here is
 * invented, the same in every practice Hive, and none of it stands for anyone.
 *
 * Sixty of them, each good at ten of the twelve kinds of work, so fifty offer each kind: enough for
 * nobody to stand out (settings.ts).
 */
import type { Terms } from "./blend";
import { CATALOGUE } from "./catalogue";
import { MADE_UP_INSTALLS } from "./settings";

const PRICES = [0, 5, 10, 20, 40, 80] as const;
/** How much was finished, and how well it was liked (in tenths of a star, over how many ratings). */
const RECORDS = [
  { delivered: 130, stars: 48, ratings: 60 },
  { delivered: 34, stars: 47, ratings: 20 },
  { delivered: 26, stars: 43, ratings: 20 },
  { delivered: 9, stars: 46, ratings: 10 },
  { delivered: 2, stars: 50, ratings: 1 },
  { delivered: 12, stars: 36, ratings: 10 },
  { delivered: 45, stars: 42, ratings: 30 },
  { delivered: 28, stars: 27, ratings: 10 },
] as const;

export type MadeUpSkill = Terms & { skill: string };

export function madeUpCrowd(installs = MADE_UP_INSTALLS): MadeUpSkill[][] {
  return Array.from({ length: installs }, (_, seat) =>
    CATALOGUE.flatMap((kind, i) => {
      if ((seat + i) % 6 === 0) return [];
      const turn = Math.floor(seat / PRICES.length);
      const r = RECORDS[(seat + i * 3 + turn) % RECORDS.length]!;
      return [{
        skill: kind.id,
        honey: PRICES[(seat + turn + i) % PRICES.length]!,
        days: turn % 2 === 0 ? 3 : 7,
        delivered: r.delivered, starsCount: r.ratings, starsSum: Math.round((r.stars * r.ratings) / 10),
      }];
    }));
}
