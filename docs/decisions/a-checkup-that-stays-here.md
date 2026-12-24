# A checkup that stays here

**Date:** 2026-12-24 · **Status:** implementation choice

**Why:** BeeZilla is meant to look out for people: keep them out of trouble, and not waste the AI use they
pay for. A list of somebody's weak spots is also exactly what a person who means them harm would like to
have. So the first version looks only at what BeeZilla itself holds, tells only the person, and keeps
almost nothing.

**Decision:** there is one page, **Checkup** (`/buzzy/checkup`), reached from the gear and from Approvals.

1. **Weak spots.** Rules, not an AI. It looks at this account and nothing else: how the saved AI key is
   locked and where it goes, keys written down in a flow, a recipe, an agent's notes or a repeating job, links
   and shared boards that are still open, the team, servers and linked computers that can get in and which
   of them nobody used for a while, standing yeses with a risk of 5 or more, Open, and repeating jobs that can go
   on the web. In the app on a computer also a newer version, if the app already knows of one.
2. **It asks first.** "Check now" is a yes for once. "Check every day" is a standing yes (`security_check`
   in Approvals): then it runs when BeeZilla is opened, at most once in 24 hours. Without a yes nothing is
   looked at.
3. **It stays here.** No AI, no Hive, no other server, not even a name looked up. That is why `security_check`
   and `cheaper_way` are the only two kinds in Approvals that Lockdown doesn't pause (`staysHere` in
   `approvals.ts`), and the page says so.
4. **Finding isn't fixing.** Each finding has its own button, and the button leads to the screen that was
   already there. `security_fix` still can't be given a standing yes, and nothing does it.
5. **What is kept** is a list of kinds and ids: no name, no word, never a key. The page looks the rest up again, so
   what was fixed is gone at the next look. After 30 days the list is over. It goes with the account, and the
   account's export says when and how many, but not which.
6. **Never on a board.** Everything else a person can see can be dragged to the Idea Board. A weak spot can't.
7. **What couldn't be read is said.** It never counts as "nothing found", and the page says that a check can
   miss things.
8. **How it tells.** A small number at the gear and a line in Settings, only for something new. It covers and
   moves nothing.

**Where AI use goes** is worked out from the numbers the usage ledger already keeps, compared with the same
part of the months before. A hint about a cheaper way needs a number that is true of those rows: short answers
from a dear model the person named with their own key, a repeating job whose last run failed, drafts of a
repeating job that nobody approved. Three at most. It says "could", never what somebody would save. That the
same picture was made again and again can't be told from the numbers, so there is no hint for it.

**What BeeZilla may spend by herself.** The level from setup is a ceiling in code (`backgroundRoom.ts`), and
the answer is nothing at level 0, in Lockdown, under about $20 a month, when use or renewal can't be read, and
before the last 5 days of a plan. It is never more than what is left, nor more than the level. A key billed by use has nothing left over,
so there it also takes an amount in dollars that the person named. **Nothing spends it yet**, and
`test-sweep-background-room.ts` fails when something starts, until the words change with it. What a BeeZilla
plan costs is written down nowhere in the code and other companies' plans can't be seen from here, so today
the answer is nothing for everybody, and the page says why.

**The numbers, each one constant:** 30 days kept, 90 days unused, 14 days for an invitation, risk 5 (`checkup.ts`); 120 tokens,
10 answers, 1 cent each, 3 drafts, 3 hints (`aiUse.ts`); $20 and 5 days (`backgroundRoom.ts`).

**In the code:** `src/lib/buzzy/checkup.ts`, `aiUse.ts`, `backgroundRoom.ts`, `checkup.nitro.ts`, migration 0114,
`public/buzzy/checkup.html` and `.js`. Guarded by `scripts/test-sweep-checkup.ts`,
`scripts/test-sweep-background-room.ts` and the real-browser `scripts/probe-checkup.mjs`.
