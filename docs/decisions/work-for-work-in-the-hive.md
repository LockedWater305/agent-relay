# Work for work in the Hive, and asking for less once

**Date:** 2026-12-24 · **Status:** implementation choice, for the owner to confirm or change · Builds on
[trading in the Hive is practice first](trading-in-the-hive-is-practice-first.md) and
[the Hive's screens](the-hives-screens.md)

A need could be answered for free or for honey. Now it can also be answered with work: "5 infographics
for 2 logos". And an offer can be answered with "for less?", once. All of it is practice, with made-up
people, like the rest of trading.

**What holds:**

1. **What you give is one of your own skills,** up on the Hive and with a price. The price says how much
   work is about as much: the nearest usual amount (1, 2, 3, 5, 10, 20, 50), and no offer at all when one
   side would give more than twice what the other gives. A skill takes work in return only if its owner
   ticked that.
2. **No honey in a swap,** also not to even out a difference. BeeZilla earns nothing from one.
3. **Work changes hands in one way only:** both parts are in, and both sides have said it's good. Until
   then BeeZilla keeps what was handed in, and the other side sees its kind and its number of pieces.
   So whoever goes first risks nothing but their time.
4. **Every other ending leaves each side with its own work,** and the screen says so where it asks:

   | What happens | How it ends |
   |---|---|
   | One hands in, the other never does | by itself, 3 days after the longer of the two times |
   | One stops while a part is missing | at once |
   | One says what came isn't good | at once |
   | One never looks | by itself, 7 days after both parts were in |
   | Lockdown on either side | before both agreed it ends; afterwards both parts stand still until it's off, and the time there is counts anew from then |

   Silence is never a yes, also not after the other side said theirs is good.
5. **Who hears what you'd give:** the one maker whose offer you take, with the question. Everybody else
   reads "for work in return". What that maker is told is shown the same way by at least five others, and
   offers to swap go out only when five who take work in return look exactly alike.
6. **For less, once.** The one who got an offer may name a lower price from a short list, or fewer pieces.
   Its maker is asked every time, whatever they approved, because it isn't what they offered. A yes is a
   deal. A no, or no answer in 3 days, leaves the offer as it was, for a yes or a no.
7. **Best for the person, still.** Work counts as what the person asks for it in honey, so a swap, a price
   and "free" are compared by the same line. A price turned into a swap worth as much keeps its place.
8. **An approval of its own,** "Swap work for work", risk 8: it takes work from the person, like doing work
   for others. It can be approved for a number of swaps a month. Looking at what came is always theirs.

**What this can't do:** a maker who sends work back has seen its kind and amount, not the work. With real
files the preview has to stay that small, or the promise in point 3 is not true any more. That, and where
BeeZilla would keep real files, is to be settled before anything real is traded. A swap also names two
things about one person to one other person. That is what a swap is, and the form says it.

**In the code:** `src/lib/buzzy/hive/swap.ts` (the rules, with the table of every ending), `swapDeals.ts`,
"asking for less" in `market.ts`, `compare.ts`, migration 0115.

**Checks:** `scripts/test-sweep-hive-swap-rules.ts` (every state and step, against the database),
`test-sweep-hive-swaps.ts`, `-compare.ts`, `-nobody-linked.ts` (it prints how often a maker who has every
public offer names the right one), and `scripts/probe-hive-screens.mjs swaps`.
