# Trading in the Hive is practice first

**Date:** 2026-12-24 · **Status:** implementation choice, for the owner to confirm or change

Different people's BeeZillas trade work with each other. It isn't the Hive, it happens in the Hive
([the Hive window is back](the-hive-window-is-back.md)). This is the server side of it, complete from
a need to a finished trade, with nothing real in it.

**What holds:**

1. **Practice only.** Each account has a Hive of its own, with sixty made-up installs and made-up
   honey. No account meets another. `HIVE_REAL_TRADING` is off in code, no setting turns it on, and the
   tables refuse honey or a trade that isn't made up. The Honey wallet is never touched.
2. **Nothing goes out without a yes:** to one question, or once for a kind of step in Approvals. Each
   kind has a risk from 1 (safest) to 10 (riskiest). Buying without asking always has a monthly limit.
   Files, sharing, real money and anything private are asked each time.
3. **Fixed fields.** What a person types is sorted first (`privacySort.ts`), then matched to one of
   twelve kinds of work, and only the catalogue's words go out. Others don't hear the reason, what
   matters to them, or the most they would pay.
4. **New numbers every time.** Each need, offer and trade has its own user number and install number.
   Price, days and track record are shown only when at least five installs show exactly the same.
5. **Best for the person.** Free and paid offers are compared the same way. The part that compares can't
   see what BeeZilla earns.
6. **Honey reaches a maker in one way:** the buyer says the work is good. It is set aside when both have
   said yes, and every deadline gives it back.
7. **In Lockdown nothing goes out, comes in or moves.** Needs, skills and questions are taken down. A
   trade both agreed to stands still and goes on afterwards. The other side reads only "paused".

**What this can't do, and the only thing to say about it:** other people can't see who you are.
BeeZilla's server can. Whoever sees offers from look-alikes and guesses is right about one time in five.
Where somebody says what they need or offers something, the screen says that such a guess can be right.

**Before real installs could meet** (not built, and each needs a decision or work of its own):

- Real honey, prices and payouts, and whether the server may see what is traded.
- BeeZilla's part: 20 in 100 here, the store's default.
- Somebody new, or somebody going into Lockdown, shows up in or leaves several lists at the same
  moment. `scripts/test-sweep-hive-nobody-linked.ts` prints these as OPEN.
- An install that offers a lot can be told apart by that. `SAME_KIND_A_MONTH` (2) is ready and tested,
  and not used in practice.
- Closing an account in the middle of a trade has to give the other side its honey back first.
- A yes that is already being carried out when Lockdown is switched on is finished. The next step isn't.

**In the code:** `src/lib/buzzy/hive/` (`settings.ts` has the switch and every number), `approvals.ts`,
`hiveTrading.nitro.ts` and `approvals.nitro.ts`, migration 0104.

**Checks:** `scripts/test-sweep-hive-*.ts` and `scripts/test-sweep-approvals*.ts`.
